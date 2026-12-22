<?php
/**
 * What the directory learns from a .softn before it agrees to keep it.
 *
 * A bundle is a zip: manifest.json with a name, a version and an entry file;
 * optionally permission.json, which is the app's own declaration of what it
 * will ask the runtime for, and an icon. The archive is read in place and
 * never extracted here. It is read the way the runtime's reader reads it
 * (see inspect), so that what the directory lists is what the browser runs;
 * the rest of the checks are about what the directory is willing to store
 * and show, not about what the bundle can do.
 */
declare(strict_types=1);

final class Bundle
{
    public const MAX_ENTRIES = 4000;
    public const MAX_UNCOMPRESSED = 128 * 1024 * 1024;
    public const MAX_ICON_BYTES = 512 * 1024;
    /**
     * The two JSON files are decoded whole, so they are capped before they
     * are read: the 128 MB expansion limit alone let a 122 KB upload carry
     * a 120 MB manifest, and decoding it exhausted memory — a fatal no
     * catch sees — on every request that inspected the bundle.
     */
    public const MAX_MANIFEST_BYTES = 256 * 1024;
    public const MAX_PERMISSION_BYTES = 64 * 1024;
    /**
     * The capability schema, as the runtime has it: one name for each thing a
     * bundle's permission.json may ask for, in the order the app page lists
     * them. This is a copy of packages/@softn/core/src/runtime/capabilities.ts
     * — PHP cannot import it — and apps/softn-web/test/capability-schema.test.ts
     * fails when the two disagree. It once did: this list lacked `accel` for
     * months, so an app asking for host acceleration was listed as asking for
     * nothing of the kind.
     */
    public const CAPABILITY_SCHEMA_VERSION = 5;
    public const CAPABILITIES = ['net', 'camera', 'mic', 'files', 'qr', 'ai', 'gpu', 'sync', 'storage', 'accel', 'bluetooth', 'location', 'haptics', 'notifications', 'sqlite-workspace', 'app-preview', 'app-deploy'];
    /**
     * A storage collection name, or `*` for every collection not named. `D`
     * because `$` alone also matches before a final line break: "scores\n"
     * was a name, listed beside the collection it only looked like.
     */
    private const COLLECTION_NAME = '/^(?:\*|[a-z][a-z0-9_]{0,31})$/D';

    /**
     * The runtime's own limits (packages/@softn/bundle-format/src/zip.ts). A
     * bundle past one of them does not open in the browser, so it is not
     * taken here either; where the directory's limits above are tighter,
     * they are met first.
     */
    private const RUNTIME_MAX_INPUT = 200 * 1024 * 1024;
    private const RUNTIME_MAX_ENTRIES = 10000;
    private const RUNTIME_MAX_FILE = 64 * 1024 * 1024;
    private const RUNTIME_MAX_TOTAL = 500 * 1024 * 1024;
    /**
     * How much of a compressed entry is fed to the inflater at a time while
     * it is checked. Deflate expands at most 1032 to 1, so this is also the
     * most one step can produce (about 17 MB) before the running total is
     * compared with what the entry declared.
     */
    private const INFLATE_SLICE = 16 * 1024;

    /**
     * Read a bundle the way the runtime reads it, and refuse what it refuses.
     *
     * The directory lists what PHP reads (the name, the capabilities, the
     * storage policies) and the browser runs what the runtime's reader reads.
     * PHP's ZipArchive is libzip, and libzip and that reader used to disagree
     * about some archives: a second end record or a ZIP64 one, a gap before
     * the end record, a count the directory's size does not hold, an entry
     * renamed by an Info-ZIP Unicode Path field, an entry flagged encrypted
     * in one header only, a stream longer than its entry declares. Each
     * could make the directory list one app while the browser ran another,
     * or ran nothing. So the archive is first walked here exactly
     * as the runtime walks it (centralDirectory below is a port of its
     * readCentralDirectory), with the same refusals; libzip must then see the
     * same entries under the same names, because the source viewer and the
     * pages still read stored bundles through it; and every file's bytes are
     * inflated and checked against its declared size and checksum, as the
     * runtime does when it reads them. The manifest, the declaration and the
     * icon are read from those checked bytes.
     *
     * `$secrets` is given for a bundle a person is publishing, and not for
     * one already in the directory: every file's name and bytes pass it on
     * this one reading, and it throws SecretFound for what must not be
     * public (see Secrets).
     *
     * @return array{
     *   manifest: array<string, mixed>, name: string, version: string, description: string,
     *   capabilities: string[], storagePolicies: array<string, string>, execution: string, icon: array{0: string, 1: string}|null,
     *   size: int, sha256: string, entries: int, keyLike?: array<string, string>, thumbnail?: array{0: string, 1: string}|null
     * }
     */
    public static function inspect(string $path, ?Secrets $secrets = null): array
    {
        if (!class_exists('ZipArchive')) throw new ApiError(503, 'This server\'s PHP has no zip extension, which the directory needs to read bundles.');
        if (!function_exists('inflate_init')) throw new ApiError(503, 'This server\'s PHP has no zlib extension, which the directory needs to check bundles.');
        $size = (int) filesize($path);
        if ($size < 22) throw new ApiError(400, 'That is not a .softn bundle.');
        if ($size > self::RUNTIME_MAX_INPUT) throw new ApiError(400, 'The bundle is larger than 200 MB, which the runtime does not open.');
        $handle = fopen($path, 'rb');
        if ($handle === false) throw new ApiError(500, 'The bundle could not be read.');
        $zip = null;
        try {
            // The runtime's reading first, so a refusal names what the
            // runtime would refuse rather than what libzip made of it.
            $entries = self::centralDirectory($handle, $size);
            $zip = new ZipArchive();
            if ($zip->open($path, ZipArchive::RDONLY) !== true) {
                $zip = null;
                throw new ApiError(400, 'That is not a .softn bundle: the archive does not open.');
            }
            $count = $zip->numFiles;
            if ($count === 0) throw new ApiError(400, 'The bundle is empty.');
            if ($count > self::MAX_ENTRIES) throw new ApiError(400, 'The bundle has more than ' . self::MAX_ENTRIES . ' files.');
            if (count($entries) !== $count) {
                throw new ApiError(400, 'ZIP readers disagree about how many files the bundle holds (' . count($entries) . " or $count). Zip it again with an ordinary tool.");
            }
            $total = 0;
            /** @var array<string, array{name: string, crc: int, method: int, compressed: int, size: int, offset: int}> $files */
            $files = [];
            foreach ($entries as $i => $entry) {
                $name = $entry['name'];
                if (!mb_check_encoding($name, 'UTF-8')) throw new ApiError(400, 'The bundle has an entry whose name is not UTF-8 text. Zip it with a tool that writes UTF-8 names.');
                // The runtime reads a backslash as a slash; the directory has
                // always refused such names rather than store a bundle whose
                // paths read one way here and another in every other reader.
                if (str_contains($name, '\\')) throw new ApiError(400, "The bundle has an entry whose path is written with backslashes: $name. Zip the bundle with forward slashes.");
                if (self::unsafeName($name)) throw new ApiError(400, "The bundle has an entry with an unsafe path: $name");
                $stat = $zip->statIndex($i);
                if ($stat === false || (string) $stat['name'] !== $name) {
                    throw new ApiError(400, "ZIP readers disagree about the name of the bundle's entry $name. Zip it again with an ordinary tool.");
                }
                if ((int) ($stat['crc'] & 0xffffffff) !== ($entry['crc'] & 0xffffffff) || (int) $stat['size'] !== $entry['size']) {
                    throw new ApiError(400, "ZIP readers disagree about the contents of the bundle's entry $name. Zip it again with an ordinary tool.");
                }
                if ((int) $stat['encryption_method'] !== ZipArchive::EM_NONE) throw new ApiError(400, 'The bundle has an encrypted entry.');
                $total += $entry['size'];
                if ($total > self::MAX_UNCOMPRESSED) throw new ApiError(400, 'The bundle expands to more than 128 MB.');
                if (str_ends_with($name, '/')) continue;
                $files[$name] = $entry;
                // By its name, before a byte of anything is inflated.
                if ($secrets !== null && ($kind = Secrets::named($name)) !== null) throw new SecretFound($name, $kind);
            }
            // Normalize a single top-level wrapper folder (e.g. `dist/index.html`) when root lacks manifest/entry.
            // Not ui/: with a main.ui in it that is a SoftN bundle's own folder of pages, as the runtime reads it.
            if (!isset($files['manifest.json']) && !isset($files['index.html']) && !isset($files['app.html']) && !isset($files['ui/main.ui']) && $files !== []) {
                // As strings: PHP makes an all-digit name ("2024") an integer key, and this
                // file is strict about types, so such a bundle was answered with a 500.
                $fileNames = array_map('strval', array_keys($files));
                $slash = strpos($fileNames[0], '/');
                if ($slash !== false && $slash > 0) {
                    $prefix = substr($fileNames[0], 0, $slash + 1);
                    $allUnderPrefix = true;
                    foreach ($fileNames as $fn) {
                        if (!str_starts_with($fn, $prefix) || strlen($fn) <= strlen($prefix)) {
                            $allUnderPrefix = false;
                            break;
                        }
                    }
                    if ($allUnderPrefix && (isset($files[$prefix . 'manifest.json']) || isset($files[$prefix . 'index.html']) || isset($files[$prefix . 'app.html']))) {
                        $unwrapped = [];
                        foreach ($files as $fn => $entry) {
                            $unwrapped[substr((string) $fn, strlen($prefix))] = $entry;
                        }
                        $files = $unwrapped;
                    }
                }
            }
            $inferredHtmlEntry = null;
            if (!isset($files['manifest.json'])) {
                if (isset($files['index.html'])) $inferredHtmlEntry = 'index.html';
                elseif (isset($files['app.html'])) $inferredHtmlEntry = 'app.html';
                else {
                    // The first page at the root by name, as the runtime and the inspector
                    // choose it (@softn/bundle-format's zeroConfigEntry): by the archive's
                    // own order, "b.html, a.html" was listed as page B and ran page A.
                    $rootPages = [];
                    foreach (array_map('strval', array_keys($files)) as $fn) {
                        if (!str_contains($fn, '/') && preg_match('/\.html?$/i', $fn) === 1) $rootPages[] = $fn;
                    }
                    sort($rootPages, SORT_STRING);
                    if ($rootPages !== []) $inferredHtmlEntry = $rootPages[0];
                }
                if ($inferredHtmlEntry === null) throw new ApiError(400, 'The bundle has no manifest.json.');
            }
            // The JSON files (and any zero-config HTML entry) are decoded whole, so they are capped before reading.
            $caps = ['manifest.json' => self::MAX_MANIFEST_BYTES, 'permission.json' => self::MAX_PERMISSION_BYTES];
            if ($inferredHtmlEntry !== null && $files[$inferredHtmlEntry]['size'] <= self::MAX_MANIFEST_BYTES) {
                $caps[$inferredHtmlEntry] = self::MAX_MANIFEST_BYTES;
            }
            foreach ($caps as $file => $max) {
                if (isset($files[$file]) && $files[$file]['size'] > $max) throw new ApiError(400, "The bundle's $file is larger than " . intdiv($max, 1024) . ' KB.');
            }
            $kept = [];
            foreach ($files as $name => $entry) {
                $bytes = self::readEntry($handle, $entry, isset($caps[$name]), $secrets);
                if ($bytes !== null) $kept[$name] = $bytes;
            }
            if ($inferredHtmlEntry !== null) {
                $htmlText = $kept[$inferredHtmlEntry] ?? '';
                $inferredTitle = 'Web App';
                if ($htmlText !== '' && preg_match('/<title[^>]*>([\s\S]*?)<\/title>/i', $htmlText, $tm) === 1) {
                    $cleaned = trim((string) preg_replace('/\s+/', ' ', strip_tags($tm[1])));
                    if ($cleaned !== '') $inferredTitle = $cleaned;
                }
                $manifest = [
                    'name' => $inferredTitle,
                    'version' => '1.0.0',
                    'description' => '',
                    'main' => $inferredHtmlEntry,
                    'config' => ['execution' => 'worker'],
                ];
            } else {
                $manifest = json_decode(self::jsonText($kept['manifest.json']), true, 32);
                if (!is_array($manifest)) throw new ApiError(400, 'The bundle\'s manifest.json is not valid JSON.');
            }
            $name = Text::clean(is_string($manifest['name'] ?? null) ? $manifest['name'] : '', 64);
            if ($name === '') throw new ApiError(400, 'The manifest has no name.');
            $version = Text::clean(is_string($manifest['version'] ?? null) ? $manifest['version'] : '', 32);
            if ($version === '') throw new ApiError(400, 'The manifest has no version.');
            $backendRuntime = null;
            if (is_array($manifest['backend'] ?? null) && is_string($manifest['backend']['runtime'] ?? null)) {
                $rt = strtolower(trim($manifest['backend']['runtime']));
                if ($rt !== '') $backendRuntime = $rt;
            }
            $appRuntimeEntry = null;
            $appRuntimeMeta = null;
            if (array_key_exists('applicationRuntime', $manifest)) {
                $ar = $manifest['applicationRuntime'];
                if (!is_array($ar) || array_is_list($ar)) {
                    throw new ApiError(400, 'manifest.applicationRuntime must be an object.');
                }
                $allowedArKeys = [
                    'id', 'runtimeVersion', 'adapterApiVersion', 'entry', 'format',
                    'optionalModules', 'args', 'display', 'experimentalAcknowledged',
                ];
                foreach (array_keys($ar) as $ark) {
                    if (!in_array($ark, $allowedArKeys, true)) {
                        throw new ApiError(400, "manifest.applicationRuntime contains disallowed field: $ark");
                    }
                }
                $allowedArIds = ['zipp-dotnet', 'zipp-flash', 'zipp-android', 'zipp-ios', 'zipp-bi', 'zipp-office'];
                if (!is_string($ar['id'] ?? null) || !in_array($ar['id'], $allowedArIds, true)) {
                    throw new ApiError(400, 'manifest.applicationRuntime.id is not an allowlisted runtime.');
                }
                $apiVer = $ar['adapterApiVersion'] ?? null;
                if (!(is_int($apiVer) || is_float($apiVer)) || !is_finite((float)$apiVer) || (float)$apiVer !== 1.0) {
                    throw new ApiError(400, 'manifest.applicationRuntime.adapterApiVersion must be 1.');
                }
                $arEntryRaw = $ar['entry'] ?? null;
                $arEntry = is_string($arEntryRaw) ? trim($arEntryRaw) : '';
                if (
                    !is_string($arEntryRaw) || $arEntry === '' || strlen($arEntry) > 1024
                    || str_starts_with($arEntry, '/') || str_contains($arEntry, '\\')
                    || preg_match('/^[a-z][a-z0-9+.-]*:/i', $arEntry)
                    || preg_match('/[\x00-\x1f\x7f]/', $arEntry)
                    || preg_match('#(?:^|/)\.\.?(?:/|$)#', $arEntry)
                    || self::unsafeName($arEntry)
                ) {
                    throw new ApiError(400, 'manifest.applicationRuntime.entry must be a safe relative bundle path.');
                }
                if (!isset($files[$arEntry])) {
                    throw new ApiError(400, "manifest.applicationRuntime.entry is not in the bundle: $arEntry");
                }
                if (array_key_exists('format', $ar) && (!is_string($ar['format']) || !in_array($ar['format'], ['pe-managed', 'vb6', 'swf', 'zbc', 'apk', 'dex', 'jar', 'ipa', 'macho-arm64', 'pbip-zip', 'bi-native', 'pbix', 'pbit', 'vba-source', 'vba-project', 'vba-project-bin', 'access-bundle', 'mdb', 'accdb', 'xlsx', 'xlsm', 'xlsb', 'xls'], true))) {
                    throw new ApiError(400, 'manifest.applicationRuntime.format is invalid.');
                }
                if (array_key_exists('runtimeVersion', $ar) && (!is_string($ar['runtimeVersion']) || !preg_match('/^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/D', $ar['runtimeVersion']))) {
                    throw new ApiError(400, 'manifest.applicationRuntime.runtimeVersion must be a valid SemVer string.');
                }
                if (array_key_exists('args', $ar)) {
                    if (!is_array($ar['args']) || !array_is_list($ar['args']) || count($ar['args']) > 64) {
                        throw new ApiError(400, 'manifest.applicationRuntime.args must be an array of at most 64 strings.');
                    }
                    foreach ($ar['args'] as $argItem) {
                        if (!is_string($argItem) || strlen($argItem) > 1024) {
                            throw new ApiError(400, 'manifest.applicationRuntime.args entries must be strings of at most 1024 bytes.');
                        }
                    }
                }
                if (array_key_exists('optionalModules', $ar)) {
                    if (!is_array($ar['optionalModules']) || !array_is_list($ar['optionalModules']) || count($ar['optionalModules']) > 16) {
                        throw new ApiError(400, 'manifest.applicationRuntime.optionalModules must be an array of at most 16 lowercase module identifiers.');
                    }
                    foreach ($ar['optionalModules'] as $modItem) {
                        if (!is_string($modItem) || !preg_match('/^[a-z0-9][a-z0-9-]{0,31}$/D', $modItem)) {
                            throw new ApiError(400, 'manifest.applicationRuntime.optionalModules must be an array of at most 16 lowercase module identifiers.');
                        }
                    }
                }
                if (array_key_exists('experimentalAcknowledged', $ar) && !is_bool($ar['experimentalAcknowledged'])) {
                    throw new ApiError(400, 'manifest.applicationRuntime.experimentalAcknowledged must be a boolean.');
                }
                if (array_key_exists('display', $ar)) {
                    $disp = $ar['display'];
                    if (!is_array($disp) || ($disp !== [] && array_is_list($disp))) {
                        throw new ApiError(400, 'manifest.applicationRuntime.display must be an object.');
                    }
                    $allowedDisplayKeys = ['width', 'height', 'scale', 'density', 'darkMode', 'fitViewport'];
                    foreach (array_keys($disp) as $dk) {
                        if (!in_array($dk, $allowedDisplayKeys, true)) {
                            throw new ApiError(400, "manifest.applicationRuntime.display contains unknown key: $dk");
                        }
                    }
                    foreach (['width', 'height'] as $dimKey) {
                        if (array_key_exists($dimKey, $disp)) {
                            $dv = $disp[$dimKey];
                            if (!(is_int($dv) || is_float($dv)) || !is_finite((float)$dv) || (float)$dv < 1.0 || (float)$dv > 8192.0) {
                                throw new ApiError(400, "manifest.applicationRuntime.display.$dimKey must be a number between 1 and 8192.");
                            }
                        }
                    }
                    foreach (['scale', 'density'] as $ratioKey) {
                        if (array_key_exists($ratioKey, $disp)) {
                            $rv = $disp[$ratioKey];
                            if (!(is_int($rv) || is_float($rv)) || !is_finite((float)$rv) || (float)$rv <= 0.0 || (float)$rv > 8.0) {
                                throw new ApiError(400, "manifest.applicationRuntime.display.$ratioKey must be a number in (0, 8].");
                            }
                        }
                    }
                    foreach (['darkMode', 'fitViewport'] as $boolKey) {
                        if (array_key_exists($boolKey, $disp) && !is_bool($disp[$boolKey])) {
                            throw new ApiError(400, "manifest.applicationRuntime.display.$boolKey must be a boolean.");
                        }
                    }
                }
                $appRuntimeEntry = $arEntry;
                $appRuntimeMeta = [
                    'id' => $ar['id'],
                    'entry' => $arEntry,
                    'adapterApiVersion' => 1,
                ];
                if (isset($ar['format'])) $appRuntimeMeta['format'] = $ar['format'];
                if (isset($ar['runtimeVersion'])) $appRuntimeMeta['runtimeVersion'] = $ar['runtimeVersion'];
                if (isset($ar['optionalModules'])) $appRuntimeMeta['optionalModules'] = array_values(array_unique($ar['optionalModules']));
                if (isset($ar['experimentalAcknowledged'])) $appRuntimeMeta['experimentalAcknowledged'] = $ar['experimentalAcknowledged'];
            }
            $engineVal = $manifest['engine'] ?? null;
            $engineIsV2 = (is_int($engineVal) || is_float($engineVal)) && is_finite((float)$engineVal) && (float)$engineVal === 2.0;
            $isV2 = ($engineIsV2 || ($manifest['container'] ?? null) === true || $inferredHtmlEntry !== null || $backendRuntime !== null || $appRuntimeEntry !== null);
            $frontendRoot = is_string($manifest['frontendRoot'] ?? null) ? trim(str_replace('\\', '/', $manifest['frontendRoot']), '/') : '';
            $main = is_string($manifest['main'] ?? null) ? $manifest['main'] : '';
            if ($main === '' && $isV2) {
                if ($appRuntimeEntry !== null) $main = $appRuntimeEntry;
                elseif ($frontendRoot !== '' && isset($files[$frontendRoot . '/index.html'])) $main = $frontendRoot . '/index.html';
                elseif (isset($files['index.html'])) $main = 'index.html';
                elseif (is_array($manifest['backend'] ?? null) && is_string($manifest['backend']['entry'] ?? null)) $main = $manifest['backend']['entry'];
            }
            if ($main === '') throw new ApiError(400, 'The manifest names no entry file (main).');
            if (!isset($files[$main])) {
                if ($frontendRoot !== '' && isset($files[$frontendRoot . '/' . ltrim($main, '/')])) {
                    $main = $frontendRoot . '/' . ltrim($main, '/');
                } else {
                    throw new ApiError(400, "The manifest's entry file is not in the bundle: $main");
                }
            }
            $description = Text::clean(is_string($manifest['description'] ?? null) ? $manifest['description'] : '', 600, true);

            $capabilities = [];
            $storagePolicies = [];
            if (isset($kept['permission.json'])) ['capabilities' => $capabilities, 'storagePolicies' => $storagePolicies] = self::readDeclaration($kept['permission.json']);
            else $capabilities = self::legacyCapabilities($manifest['permissions'] ?? null);
            $execution = 'main';
            $config = is_array($manifest['config'] ?? null) ? $manifest['config'] : [];
            if (($config['execution'] ?? null) === 'worker' || $isV2) $execution = 'worker';

            // Only submissions (including Git) opt in. Re-indexing a folder
            // must neither change its listing nor cache raw thumbnail bytes.
            // The complete archive has already passed the credential scan.
            $thumbnail = null;
            if ($secrets !== null && array_key_exists('thumbnail', $manifest)) {
                $pathInBundle = $manifest['thumbnail'];
                if (!is_string($pathInBundle) || self::unsafeName($pathInBundle) || str_ends_with($pathInBundle, '/')
                    || preg_match('/[:?#\p{Cc}]/u', $pathInBundle)) {
                    throw new ApiError(400, 'manifest.thumbnail must be a relative path to a picture in the bundle.');
                }
                if (!isset($files[$pathInBundle])) throw new ApiError(400, 'The picture named in manifest.thumbnail is missing from the bundle.');
                $entry = $files[$pathInBundle];
                if ($entry['size'] > Limits::thumbnail()) throw new ApiError(413, 'The picture named in manifest.thumbnail exceeds the thumbnail byte limit.');
                $bytes = (string) self::readEntry($handle, $entry, true);
                $mime = Images::sniff($bytes);
                if ($mime === null) throw new ApiError(400, 'The picture named in manifest.thumbnail must be a PNG, JPEG, WebP or GIF.');
                Images::checkBudget(@getimagesizefromstring($bytes));
                $thumbnail = [$bytes, $mime];
            }

            $icon = null;
            $iconCandidates = [];
            $declaredIcon = is_string($manifest['icon'] ?? null) ? trim(str_replace('\\', '/', $manifest['icon']), '/') : '';
            if ($declaredIcon !== '') {
                $iconCandidates[] = $declaredIcon;
                if ($frontendRoot !== '' && !str_starts_with($declaredIcon, $frontendRoot . '/')) {
                    $iconCandidates[] = $frontendRoot . '/' . $declaredIcon;
                }
            }
            // Auto-discover standard icon paths inside dropped/bundled apps when manifest.icon is omitted.
            foreach (['icon.svg', 'icon.png', 'icon.webp', 'assets/icon.svg', 'assets/icon.png', 'assets/icon.webp', 'favicon.svg', 'favicon.png'] as $fallbackIcon) {
                if ($frontendRoot !== '') $iconCandidates[] = $frontendRoot . '/' . $fallbackIcon;
                $iconCandidates[] = $fallbackIcon;
            }
            foreach (array_unique($iconCandidates) as $iconPath) {
                if ($iconPath === '' || !isset($files[$iconPath]) || $files[$iconPath]['size'] > self::MAX_ICON_BYTES) continue;
                $bytes = (string) self::readEntry($handle, $files[$iconPath], true);
                $mime = Images::sniff($bytes);
                // The icon is the card's picture when there is no
                // thumbnail, so it is held to the thumbnail's budget:
                // a few hundred bytes of PNG can claim ten gigapixels
                // to every browser that lists the app. One past it is
                // left out, as an icon that is not an image is.
                if ($mime !== null) {
                    try {
                        Images::checkBudget(@getimagesizefromstring($bytes));
                    } catch (ApiError) {
                        $mime = null;
                    }
                } elseif (preg_match('/\.svg$/i', $iconPath) && self::safeSvg($bytes)) {
                    $mime = 'image/svg+xml';
                }
                if ($mime !== null) {
                    $icon = [$bytes, $mime];
                    break;
                }
                // If an explicitly declared icon failed security/budget checks, do not silently fall back to another file.
                if ($declaredIcon !== '' && ($iconPath === $declaredIcon || ($frontendRoot !== '' && $iconPath === $frontendRoot . '/' . $declaredIcon))) {
                    break;
                }
            }
        } finally {
            fclose($handle);
            $zip?->close();
        }
        return [
            'manifest' => $manifest,
            'name' => $name,
            'version' => $version,
            'description' => $description,
            'capabilities' => $capabilities,
            'storagePolicies' => $storagePolicies,
            'execution' => $execution,
            'engine' => $isV2 ? 2 : 1,
            'backendRuntime' => $backendRuntime,
            'applicationRuntime' => $appRuntimeMeta,
            'icon' => $icon,
            'size' => $size,
            'sha256' => hash_file('sha256', $path) ?: '',
            'entries' => $count,
            // For a bundle a person is publishing: what in it is shaped like an edit key, hashed, by file. Compared
            // with the keys the directory knows once the catalogue is open (Apps::refuseKeysOf).
        ] + ($secrets !== null ? ['keyLike' => $secrets->keyLike(), 'thumbnail' => $thumbnail] : []);
    }

    /**
     * A bundle's JSON file as the text to decode. An editor may put a UTF-8
     * byte order mark in front of it; the runtime's TextDecoder drops one,
     * and json_decode refused the file for it, so the directory refused a
     * bundle every browser runs. One is dropped here too, and only one, as
     * there.
     */
    /**
     * The name of an archive's manifest.json as it is in the archive: at the top, or inside the one folder the whole
     * archive was zipped as, which is the folder inspect() reads through. Null when it has none. For a reader that
     * opens a stored bundle for its manifest alone: asked for by the bare name, a bundle zipped as its folder had no
     * manifest to such a reader, though it was published and runs.
     */
    public static function manifestName(ZipArchive $zip): ?string
    {
        if ($zip->locateName('manifest.json') !== false) return 'manifest.json';
        foreach (['index.html', 'app.html', 'ui/main.ui'] as $entry) if ($zip->locateName($entry) !== false) return null;
        $prefix = null;
        $count = min($zip->numFiles, 20000);
        for ($i = 0; $i < $count; $i++) {
            $name = (string) $zip->getNameIndex($i);
            // A folder's own entry is not a file of the archive.
            if ($name === '' || str_ends_with($name, '/')) continue;
            $slash = strpos($name, '/');
            if ($slash === false || $slash === 0) return null;
            $head = substr($name, 0, $slash + 1);
            if ($prefix === null) $prefix = $head;
            elseif ($prefix !== $head) return null;
        }
        return $prefix !== null && $zip->locateName($prefix . 'manifest.json') !== false ? $prefix . 'manifest.json' : null;
    }

    public static function jsonText(string $bytes): string
    {
        return str_starts_with($bytes, "\xEF\xBB\xBF") ? substr($bytes, 3) : $bytes;
    }

    /**
     * Whether a bundle path belongs to the server-side backend or database and
     * must be omitted from a client-only bundle when an operator withholds the
     * backend source on a server-hosted app.
     *
     * @param array<string, true> $exactPrivate
     */
    private static function normRelPath(mixed $value): string
    {
        if (!is_string($value)) return '';
        // As the runtimes read a path the manifest names (the container's
        // normalizeManifestPath): no empty or `.` segment, `..` taking the one before it.
        $parts = [];
        foreach (explode('/', str_replace('\\', '/', trim($value))) as $part) {
            if ($part === '' || $part === '.') continue;
            if ($part === '..') array_pop($parts);
            else $parts[] = $part;
        }
        return strtolower(implode('/', $parts));
    }

    private static function isBackendPrivatePath(string $name, string $backendRoot = '', array $exactPrivate = []): bool
    {
        $lower = self::normRelPath($name);
        if ($lower === '') return true;
        if (isset($exactPrivate[$lower])) return true;
        $rootLower = self::normRelPath($backendRoot);
        if ($rootLower !== '' && ($lower === $rootLower || str_starts_with($lower, $rootLower . '/'))) return true;
        if (preg_match('#^(?:__softn_generated__/)?(?:server|backend|private|db|database|migrations)/#', $lower) === 1) return true;
        if (preg_match('#(?:^|/)\.git(?:/|$)#', $lower) === 1) return true;
        return preg_match('#(?:^|/)(?:\.htaccess|\.htpasswd|\.env(?:\.[^/]*)?|\.npmrc|\.yarnrc|\.pypirc|\.netrc|cargo\.toml|cargo\.lock|composer\.json|composer\.lock|(?:database\.)?seed\.json)$|\.(?:php|phtml|php5|php7|php8|pht|phps|phar|inc|tpl|rs|py|logic|db|sqlite|sqlite3|sql|ini|bak|log|sh|pem|key|secret|toml|yaml|yml)$|\.(?:db|sqlite|sqlite3)-(?:wal|shm|journal)$#i', $lower) === 1;
    }

    /**
     * What decides which files a client bundle holds, by number. It is in the
     * bundle's name, so one made under an earlier rule is not served again
     * (pruneClientBundles takes it away): raise it with any change to what
     * clientBundlePath leaves out.
     */
    private const CLIENT_BUNDLE_RULES = 2;

    /** Where an app's `backend-cache/` keeps the client bundle of a version, given the version's own digest. */
    public static function clientBundleFile(string $appDir, int $version, string $sha256): string
    {
        return $appDir . '/backend-cache/client-r' . self::CLIENT_BUNDLE_RULES . "-v$version-" . substr($sha256, 0, 12) . '.softn';
    }

    /**
     * Build (or reuse) a client-only `.softn` bundle stripped of backend code,
     * databases, and server secrets, for a server-hosted app with
     * `withhold_backend: true`. Cached at `$cachePath` with its SHA-256 cached
     * at `$cachePath . '.sha256'` so repeated requests avoid re-hashing the ZIP.
     */
    public static function clientBundlePath(string $bundlePath, string $cachePath): string
    {
        if (is_file($cachePath) && @filemtime($cachePath) >= @filemtime($bundlePath) && self::clientBundleInUse($cachePath)) {
            return $cachePath;
        }
        Config::requireRoom((int) (@filesize($bundlePath) ?: 0));
        $src = new ZipArchive();
        if ($src->open($bundlePath, ZipArchive::RDONLY) !== true) {
            throw new ApiError(500, 'Could not read bundle to build client package.');
        }
        $manifestEntry = self::manifestName($src);
        $prefix = $manifestEntry !== null && str_contains($manifestEntry, '/') ? substr($manifestEntry, 0, strrpos($manifestEntry, '/') + 1) : '';
        $manifest = null;
        if ($manifestEntry !== null) {
            $raw = $src->getFromName($manifestEntry, self::MAX_MANIFEST_BYTES);
            if (is_string($raw)) {
                $decoded = json_decode(self::jsonText($raw), true, 32);
                if (is_array($decoded)) $manifest = $decoded;
            }
        }
        $backendRoot = '';
        $exactPrivate = [];
        $normRel = static fn(mixed $v): string => self::normRelPath($v);
        // `frontend.root` is the other way the container lets a manifest say it.
        $frontendRoot = is_string($manifest['frontendRoot'] ?? null)
            ? $normRel($manifest['frontendRoot'])
            : (is_array($manifest['frontend'] ?? null) ? $normRel($manifest['frontend']['root'] ?? null) : '');
        $allowedRootFiles = ['permission.json' => true];
        foreach (['icon', 'thumbnail'] as $metaKey) {
            $metaVal = $normRel($manifest[$metaKey] ?? null);
            if ($metaVal !== '') $allowedRootFiles[$metaVal] = true;
        }
        if (is_array($manifest['applicationRuntime'] ?? null)) {
            $rtEntry = $normRel($manifest['applicationRuntime']['entry'] ?? null);
            if ($rtEntry !== '') $allowedRootFiles[$rtEntry] = true;
        }
        if (is_array($manifest['backend'] ?? null)) {
            if (is_string($manifest['backend']['root'] ?? null)) {
                $backendRoot = $normRel($manifest['backend']['root']);
            } elseif (is_string($manifest['backend']['entry'] ?? null)) {
                $entryClean = $normRel($manifest['backend']['entry']);
                $lastSlash = strrpos($entryClean, '/');
                if ($lastSlash !== false) {
                    $entryDir = substr($entryClean, 0, $lastSlash);
                    $feRoots = ['assets', 'css', 'js', 'public', 'static', 'dist', 'frontend'];
                    if ($entryDir !== '' && $entryDir !== $frontendRoot && !in_array($entryDir, $feRoots, true)) {
                        $backendRoot = $entryDir;
                    }
                }
            }
            $entryRel = $normRel($manifest['backend']['entry'] ?? null);
            if ($entryRel !== '') $exactPrivate[$entryRel] = true;
        }
        if (is_array($manifest['server'] ?? null)) {
            $srvEntry = $normRel($manifest['server']['entry'] ?? null);
            if ($srvEntry !== '') $exactPrivate[$srvEntry] = true;
        }
        $ssrEntry = $normRel($manifest['ssrEntry'] ?? null);
        if ($ssrEntry !== '') $exactPrivate[$ssrEntry] = true;
        if (is_array($manifest['databases'] ?? null)) {
            foreach ($manifest['databases'] as $dbCfg) {
                if (!is_array($dbCfg)) continue;
                $dbFile = $normRel($dbCfg['file'] ?? null);
                if ($dbFile !== '') {
                    $exactPrivate[$dbFile] = true;
                    $exactPrivate[$dbFile . '-wal'] = true;
                    $exactPrivate[$dbFile . '-shm'] = true;
                    $exactPrivate[$dbFile . '-journal'] = true;
                }
                $seedSql = $normRel($dbCfg['seedSql'] ?? null);
                if ($seedSql !== '') $exactPrivate[$seedSql] = true;
                $seedJson = $normRel($dbCfg['seedJson'] ?? null);
                if ($seedJson !== '') $exactPrivate[$seedJson] = true;
                foreach (is_array($dbCfg['migrations'] ?? null) ? $dbCfg['migrations'] : [] as $migration) {
                    $file = is_array($migration) ? $normRel($migration['file'] ?? null) : '';
                    if ($file !== '') $exactPrivate[$file] = true;
                }
            }
        }
        $dir = dirname($cachePath);
        if (!is_dir($dir) && !@mkdir($dir, 0775, true) && !is_dir($dir)) {
            $src->close();
            throw new ApiError(503, 'Cannot create client bundle cache folder.');
        }
        $tmp = $dir . '/.client-' . bin2hex(random_bytes(6)) . '.softn';
        $dst = new ZipArchive();
        if ($dst->open($tmp, ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) {
            $src->close();
            throw new ApiError(503, 'Cannot create client bundle archive.');
        }
        try {
            $hasHtmlEntry = false;
            $hasZeroConfigSsr = false;
            for ($i = 0; $i < $src->numFiles; $i++) {
                $scanName = (string) $src->getNameIndex($i);
                if ($scanName === '' || str_ends_with($scanName, '/')) continue;
                $scanRel = $prefix !== '' && str_starts_with($scanName, $prefix) ? substr($scanName, strlen($prefix)) : $scanName;
                $scanLower = $normRel($scanRel);
                if (str_ends_with($scanLower, '.html') || str_ends_with($scanLower, '.htm')) {
                    $hasHtmlEntry = true;
                }
                if (
                    $scanLower === 'index.php' ||
                    $scanLower === 'public/index.php' ||
                    preg_match('#^[^/]+\.php$#', $scanLower) === 1 ||
                    in_array($scanLower, ['src/main.rs', 'server/src/main.rs', 'backend/src/main.rs'], true)
                ) {
                    $hasZeroConfigSsr = true;
                }
            }
            $written = 0;
            $clientTotal = 0;
            $hasSetMtime = method_exists($dst, 'setMtimeIndex');
            $hasExtAttr = method_exists($src, 'getExternalAttributesIndex');
            for ($i = 0; $i < $src->numFiles; $i++) {
                $name = (string) $src->getNameIndex($i);
                if ($name === '' || str_ends_with($name, '/')) continue;
                $rel = $prefix !== '' && str_starts_with($name, $prefix) ? substr($name, strlen($prefix)) : $name;
                if (self::unsafeName($name) || self::unsafeName($rel)) continue;
                if ($hasExtAttr) {
                    $opsys = 0;
                    $attr = 0;
                    if ($src->getExternalAttributesIndex($i, $opsys, $attr) && $opsys === ZipArchive::OPSYS_UNIX && ((($attr >> 16) & 0xF000) === 0xA000)) {
                        continue;
                    }
                }
                if ($manifestEntry !== null && $name === $manifestEntry) {
                    $cleanManifest = is_array($manifest) ? $manifest : [];
                    $origBackend = is_array($cleanManifest['backend'] ?? null) ? $cleanManifest['backend'] : null;
                    $origSsrEntry = ($cleanManifest['ssrEntry'] ?? false) === true
                        || (is_string($cleanManifest['ssrEntry'] ?? null) && trim($cleanManifest['ssrEntry']) !== '');
                    $origMain = is_string($cleanManifest['main'] ?? null) ? strtolower(trim($cleanManifest['main'])) : '';
                    unset($cleanManifest['backend'], $cleanManifest['server'], $cleanManifest['databases'], $cleanManifest['ssrEntry']);
                    if ($origBackend !== null) {
                        $clientRouting = [];
                        if (isset($origBackend['mode']) && in_array($origBackend['mode'], ['api', 'ssr'], true)) {
                            $clientRouting['mode'] = $origBackend['mode'];
                        } else {
                            $bRuntime = is_string($origBackend['runtime'] ?? null) ? strtolower(trim($origBackend['runtime'])) : '';
                            $bEntry = is_string($origBackend['entry'] ?? null) ? strtolower(trim($origBackend['entry'])) : '';
                            if (
                                $origSsrEntry ||
                                ($origMain !== '' && ($origMain === $bEntry || str_ends_with($origMain, '.php') || str_ends_with($origMain, '.phtml'))) ||
                                ($bRuntime === 'php' && !$hasHtmlEntry)
                            ) {
                                $clientRouting['mode'] = 'ssr';
                            }
                        }
                        if (is_array($origBackend['routes'] ?? null)) {
                            $routes = array_values(array_filter($origBackend['routes'], 'is_string'));
                            if ($routes !== []) $clientRouting['routes'] = $routes;
                        }
                        if (is_array($origBackend['interceptOrigins'] ?? null)) {
                            $origins = array_values(array_filter($origBackend['interceptOrigins'], 'is_string'));
                            if ($origins !== []) $clientRouting['interceptOrigins'] = $origins;
                        }
                        if ($clientRouting !== []) {
                            $cleanManifest['backendRouting'] = $clientRouting;
                        }
                    } elseif (!$hasHtmlEntry && $hasZeroConfigSsr) {
                        $cleanManifest['backendRouting'] = [
                            'mode' => 'ssr',
                            'routes' => ['/'],
                        ];
                    }
                    $cleanManifest['engine'] = 2;
                    $dst->addFromString($rel, json_encode($cleanManifest, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . "\n");
                    if ($hasSetMtime) $dst->setMtimeIndex($written, 315532800);
                    $written++;
                    continue;
                }
                if (self::isBackendPrivatePath($rel, $backendRoot, $exactPrivate)) continue;
                // When the manifest declares an explicit frontendRoot, allowlist only files
                // inside frontendRoot plus root metadata/icons so sibling backend JS/TS modules
                // outside frontendRoot can never leak into a withheld client bundle.
                if ($frontendRoot !== '') {
                    $relLower = $normRel($rel);
                    if (!str_starts_with($relLower, $frontendRoot . '/') && !isset($allowedRootFiles[$relLower])) {
                        continue;
                    }
                }
                $stat = $src->statIndex($i);
                if (!is_array($stat)) continue;
                $declared = (int) ($stat['size'] ?? -1);
                if ($declared < 0 || $clientTotal + $declared > self::MAX_UNCOMPRESSED) {
                    throw new ApiError(413, 'Client bundle exceeds the uncompressed size limit.');
                }
                $remaining = self::MAX_UNCOMPRESSED - $clientTotal;
                $exceeded = false;
                $bytes = self::readEntryBounded($src, $i, $remaining, $exceeded);
                if ($exceeded) {
                    throw new ApiError(413, 'Client bundle exceeds the uncompressed size limit.');
                }
                if (!is_string($bytes)) continue;
                $clientTotal += strlen($bytes);
                $dst->addFromString($rel, $bytes);
                if ($hasSetMtime) $dst->setMtimeIndex($written, 315532800);
                $written++;
            }
            if ($manifestEntry === null && !$hasHtmlEntry && $hasZeroConfigSsr) {
                $syntheticManifest = [
                    'engine' => 2,
                    'backendRouting' => [
                        'mode' => 'ssr',
                        'routes' => ['/'],
                    ],
                ];
                $dst->addFromString('manifest.json', json_encode($syntheticManifest, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . "\n");
                if ($hasSetMtime) $dst->setMtimeIndex($written, 315532800);
                $written++;
            }
            if ($written === 0) {
                throw new ApiError(400, 'This server-hosted app has no separate client frontend to package.');
            }
            $dst->close();
            $src->close();
            $sha = hash_file('sha256', $tmp);
            if (!@rename($tmp, $cachePath)) {
                @unlink($tmp);
                // Another concurrent reader may have already written the identical cached client bundle.
                if (is_file($cachePath)) {
                    return $cachePath;
                }
                throw new ApiError(503, 'Cannot store client bundle archive.');
            }
            if (is_string($sha) && strlen($sha) === 64) {
                self::writeShaFileAtomically($cachePath . '.sha256', $sha);
            }
            return $cachePath;
        } catch (Throwable $e) {
            @$dst->close();
            @$src->close();
            if (is_file($tmp)) @unlink($tmp);
            throw $e;
        }
    }

    /** How long a superseded client bundle no request has used is kept: as long as an extracted backend (HostedBackend::ensureExtracted). */
    private const CLIENT_BUNDLE_GRACE_SECONDS = 120;

    /**
     * Mark a cached client bundle as in use now, which is what pruning goes
     * by (pruneClientBundles), as an extracted backend's folder is marked on
     * each use: its time was when it was built and nothing later. The digest
     * beside it is marked with it while it is the bundle's (as new as the
     * bundle), so it stays the bundle's. False when the bundle was pruned in
     * between: the mark made an empty file of the name, which goes, and the
     * bundle is built again.
     *
     * A mark is a write, and the app's page uses the client bundle of every
     * version it lists, so one marked within the last half of the grace
     * period is not marked again: pruning only asks whether it was used
     * within the grace period.
     */
    private static function clientBundleInUse(string $cachePath): bool
    {
        $now = time();
        $mtime = @filemtime($cachePath);
        if ($mtime !== false && $mtime >= $now - intdiv(self::CLIENT_BUNDLE_GRACE_SECONDS, 2)) return true;
        $shaFile = $cachePath . '.sha256';
        $shaCurrent = is_file($shaFile) && @filemtime($shaFile) >= $mtime;
        @touch($cachePath, $now);
        clearstatcache(true, $cachePath);
        if ((int) @filesize($cachePath) === 0) {
            @unlink($cachePath);
            return false;
        }
        if ($shaCurrent) @touch($shaFile, $now);
        clearstatcache(true, $shaFile);
        return true;
    }

    /**
     * Remove from an app's `backend-cache/` (`$dir`) the client bundles its
     * versions no longer name, each with its digest, once no request has
     * used one for the grace period; and a digest whose bundle is gone.
     * `$live` holds the file names the app's listed versions have now
     * (clientBundleFile), while it
     * withholds its backend, and is empty when it does not.
     *
     * A client bundle is superseded when no version names it: the version
     * was dropped at maxVersionsPerApp or taken out of the folder, its bytes
     * were replaced (the seed writes a demo's v1 again), or the app no longer
     * withholds its backend. None was ever removed, so every one of those was
     * kept for good. One a version still names is in use as an extracted
     * backend is, and stays: the app's page lists every version with the
     * digest and size of its client bundle (Apps::detail), and a pruned one
     * would only be built again for the next view of it.
     *
     * @param array<string, true> $live
     */
    public static function pruneClientBundles(string $dir, array $live): void
    {
        if (!is_dir($dir) || is_link($dir)) return;
        $cutoff = time() - self::CLIENT_BUNDLE_GRACE_SECONDS;
        foreach (@scandir($dir) ?: [] as $entry) {
            if (preg_match('/^(client-(?:r[0-9]+-)?v[0-9]+-[0-9a-f]{12}\.softn)(\.sha256)?$/D', $entry, $m) !== 1 || isset($live[$m[1]])) continue;
            $path = "$dir/$entry";
            if (is_link($path) || !is_file($path)) continue;
            $digest = ($m[2] ?? '') !== '';
            // A digest goes with its bundle, by the bundle's time.
            if ($digest && is_file("$dir/{$m[1]}")) continue;
            $mtime = @filemtime($path);
            if ($mtime === false || $mtime >= $cutoff) continue;
            if (@unlink($path) && !$digest) @unlink("$path.sha256");
        }
    }

    private static function writeShaFileAtomically(string $shaFile, string $sha): void
    {
        $tmp = $shaFile . '.tmp.' . bin2hex(random_bytes(4));
        if (@file_put_contents($tmp, $sha) === strlen($sha)) {
            if (!@rename($tmp, $shaFile)) @unlink($tmp);
        } else {
            @unlink($tmp);
        }
    }

    /**
     * Return cached SHA-256 of a client-only bundle (avoiding repeated 32 MiB `hash_file`
     * calls on every play page / bundle GET request).
     */
    public static function clientBundleSha256(string $bundlePath, string $cachePath, string $fallbackSha = ''): string
    {
        $path = self::clientBundlePath($bundlePath, $cachePath);
        $shaFile = $path . '.sha256';
        if (is_file($shaFile) && @filemtime($shaFile) >= @filemtime($path)) {
            $cached = trim((string) @file_get_contents($shaFile));
            if (preg_match('/^[a-f0-9]{64}$/', $cached) === 1) {
                return $cached;
            }
        }
        $sha = hash_file('sha256', $path);
        if (is_string($sha) && strlen($sha) === 64) {
            self::writeShaFileAtomically($shaFile, $sha);
            return $sha;
        }
        return $fallbackSha;
    }

    /**
     * What a bundle with no permission.json asks for in the older
     * `permissions` block of its manifest, read as the runtime reads it
     * (extractPermissions in packages/@softn/core/src/bundle/manifest.ts):
     * `network` is net and `filesystem` is files, each when its value is
     * one JavaScript counts as true; the other names there gated nothing and
     * are dropped. The directory read none of it, and listed such an app as
     * asking for nothing while its play page asked for the network.
     *
     * @return string[]
     */
    private static function legacyCapabilities(mixed $legacy): array
    {
        if (!is_array($legacy)) return [];
        $truthy = static fn(mixed $v): bool => $v !== null && $v !== false && $v !== 0 && $v !== 0.0 && $v !== '';
        $capabilities = [];
        if ($truthy($legacy['network'] ?? null)) $capabilities[] = 'net';
        if ($truthy($legacy['filesystem'] ?? null)) $capabilities[] = 'files';
        return $capabilities;
    }

    /**
     * The archive's entries, walked as the runtime's reader walks them
     * (readCentralDirectory in packages/@softn/bundle-format/src/zip.ts), and
     * refused where it refuses, in the same order, with the reason in words.
     * Keep the two together: a check added there needs its line here.
     *
     * @param resource $handle
     * @return list<array{name: string, crc: int, method: int, compressed: int, size: int, offset: int}>
     *   in central-directory order; `name` as written, `offset` where the entry's bytes begin
     */
    private static function centralDirectory($handle, int $fileSize): array
    {
        // The end record is the last signature in the final 64 KB whose
        // directory fits in front of it. The scan goes on past it, because
        // libzip weighs every record there and may take another: two records
        // that each name a directory with entries are two archives in one.
        $tailStart = max(0, $fileSize - (22 + 0xffff));
        $tail = self::bytesAt($handle, $tailStart, $fileSize - $tailStart);
        $end = -1;
        for ($i = strlen($tail) - 22; $i >= 0; $i--) {
            if ($tail[$i] !== 'P' || substr_compare($tail, "PK\x05\x06", $i, 4) !== 0) continue;
            $at = $tailStart + $i;
            $entriesDisk = self::u16($tail, $i + 8);
            $entriesTotal = self::u16($tail, $i + 10);
            $dirSize = self::u32($tail, $i + 12);
            $dirOffset = self::u32($tail, $i + 16);
            $commentLen = self::u16($tail, $i + 20);
            if (($at + 22 + $commentLen) > $fileSize) continue;
            $commentMatchesEof = ($at + 22 + $commentLen) === $fileSize;
            $hasZip64Locator = $at >= 20 && self::bytesAt($handle, $at - 20, 4) === "PK\x06\x07";
            if (
                $hasZip64Locator ||
                ($commentMatchesEof &&
                    ($entriesDisk === 0xffff ||
                        $entriesTotal === 0xffff ||
                        $dirSize === 0xffffffff ||
                        $dirOffset === 0xffffffff))
            ) {
                throw new ApiError(400, 'The bundle carries a ZIP64 end record, which the runtime does not read, and readers that do take their directory from it. Zip it without ZIP64.');
            }
            if ($dirOffset + $dirSize > $at) continue;
            if ($end < 0) {
                $end = $at;
                continue;
            }
            if ($entriesTotal > 0 && $dirOffset + 4 <= $at && self::bytesAt($handle, $dirOffset, 4) === "PK\x01\x02") {
                throw new ApiError(400, 'The bundle has more than one end record naming a central directory, so ZIP readers differ on which files it holds.');
            }
        }
        if ($end < 0) throw new ApiError(400, 'That is not a .softn bundle: the archive has no end record.');
        if ($end >= 20 && self::bytesAt($handle, $end - 20, 4) === "PK\x06\x07") {
            throw new ApiError(400, 'The bundle carries a ZIP64 end record, which the runtime does not read, and readers that do take their directory from it. Zip it without ZIP64.');
        }
        $record = self::bytesAt($handle, $end, 22);
        if (self::u16($record, 4) !== 0 || self::u16($record, 6) !== 0) {
            throw new ApiError(400, 'The bundle is a multi-disk ZIP archive, which the runtime does not read.');
        }
        $count = self::u16($record, 8);
        if ($count !== self::u16($record, 10)) throw new ApiError(400, 'The bundle\'s end record gives two different counts of its entries.');
        $dirOffset = self::u32($record, 16);
        $dirEnd = $dirOffset + self::u32($record, 12);
        if ($dirEnd !== $end) {
            throw new ApiError(400, 'The bundle\'s central directory does not end where its end record begins. Some ZIP readers move every entry by the gap, so they read other files from it.');
        }
        if ($count > self::RUNTIME_MAX_ENTRIES) throw new ApiError(400, 'The bundle has more than ' . self::RUNTIME_MAX_ENTRIES . ' entries, which the runtime does not open.');
        $dir = self::bytesAt($handle, $dirOffset, $dirEnd - $dirOffset);
        $length = strlen($dir);
        $countAndSize = 'The bundle\'s central directory does not hold the number of entries its end record gives.';
        $entries = [];
        $localHeaders = [];
        $spans = [];
        $names = [];
        $totalCompressed = 0;
        $totalSize = 0;
        $at = 0;
        for ($n = 0; $n < $count; $n++) {
            if ($at + 46 > $length) throw new ApiError(400, $countAndSize);
            if (substr_compare($dir, "PK\x01\x02", $at, 4) !== 0) throw new ApiError(400, 'The bundle\'s central directory is damaged.');
            $flags = self::u16($dir, $at + 8);
            $method = self::u16($dir, $at + 10);
            $crc = self::u32($dir, $at + 16);
            $compressed = self::u32($dir, $at + 20);
            $declared = self::u32($dir, $at + 24);
            $nameLength = self::u16($dir, $at + 28);
            $extraLength = self::u16($dir, $at + 30);
            $recordEnd = $at + 46 + $nameLength + $extraLength + self::u16($dir, $at + 32);
            $local = self::u32($dir, $at + 42);
            if ($recordEnd > $length) throw new ApiError(400, $countAndSize);
            $written = substr($dir, $at + 46, $nameLength);
            if ($compressed === 0xffffffff || $declared === 0xffffffff) throw new ApiError(400, 'The bundle is a ZIP64 archive, which the runtime does not read. Zip it without ZIP64.');
            if ($flags & 1) throw new ApiError(400, 'The bundle has an encrypted entry.');
            if ($method !== 0 && $method !== 8) throw new ApiError(400, "The bundle's entry $written is compressed with method $method; the runtime reads stored and deflated entries only.");
            if ($method === 0 && $compressed !== $declared) throw new ApiError(400, "The bundle's entry $written is stored, but declares two different sizes.");
            if ($declared > self::RUNTIME_MAX_FILE) throw new ApiError(400, "The bundle's entry $written is larger than 64 MB, which the runtime does not read.");
            if (isset($localHeaders[$local])) throw new ApiError(400, 'Two of the bundle\'s entries point at the same bytes.');
            $localHeaders[$local] = true;
            $totalCompressed += $compressed;
            if ($totalCompressed > $fileSize) throw new ApiError(400, 'The bundle\'s entries claim more data than the file holds.');
            $totalSize += $declared;
            if ($totalSize > self::RUNTIME_MAX_TOTAL) throw new ApiError(400, 'The bundle expands to more than 500 MB, which the runtime does not open.');
            if ($local + 30 > $dirOffset) throw new ApiError(400, "The bundle's entry $written has no local header.");
            $header = self::bytesAt($handle, $local, 30);
            if (substr($header, 0, 4) !== "PK\x03\x04") throw new ApiError(400, "The bundle's entry $written has no local header.");
            $localFlags = self::u16($header, 6);
            if ($localFlags & 1) throw new ApiError(400, 'The bundle has an encrypted entry.');
            $localMethod = self::u16($header, 8);
            if ($localMethod !== $method) throw new ApiError(400, "The bundle's entry $written disagrees between its central and local compression methods.");
            $localNameLen = self::u16($header, 26);
            $localExtraLen = self::u16($header, 28);
            $data = $local + 30 + $localNameLen + $localExtraLen;
            if ($data + $compressed > $dirOffset) throw new ApiError(400, "The bundle's entry $written runs past the end of the file.");
            $localName = $localNameLen > 0 ? self::bytesAt($handle, $local + 30, $localNameLen) : '';
            if ($localName !== $written) throw new ApiError(400, "The bundle's entry $written disagrees with its local header name.");
            if (($localFlags & 8) === 0) {
                $localCrc = self::u32($header, 14);
                $localCompressed = self::u32($header, 18);
                $localSize = self::u32($header, 22);
                if ($localCrc !== $crc || $localCompressed !== $compressed || $localSize !== $declared) {
                    throw new ApiError(400, "The bundle's entry $written disagrees between its central and local headers.");
                }
            }
            $name = str_replace('\\', '/', $written);
            $unicode = self::unicodePath(substr($dir, $at + 46 + $nameLength, $extraLength), $written);
            if ($unicode !== null && $unicode !== $name) {
                throw new ApiError(400, "The bundle's entry $name is also named $unicode, in an Info-ZIP Unicode Path field, and ZIP readers differ on which name it has.");
            }
            if ($localExtraLen > 0) {
                $localExtra = self::bytesAt($handle, $local + 30 + $localNameLen, $localExtraLen);
                $localUnicode = self::unicodePath($localExtra, $localName);
                if ($localUnicode !== null && $localUnicode !== $name) {
                    throw new ApiError(400, "The bundle's entry $name is also named $localUnicode, in an Info-ZIP Unicode Path field, and ZIP readers differ on which name it has.");
                }
            }
            // Two records under one name are two answers to "what is in this
            // file": readers differ on which they take. The runtime refuses
            // such an archive, and so does this.
            if (isset($names[$name])) throw new ApiError(400, "The bundle has more than one entry named $name.");
            $names[$name] = true;
            $spans[] = [$local, $data + $compressed];
            $entries[] = ['name' => $written, 'crc' => $crc, 'method' => $method, 'compressed' => $compressed, 'size' => $declared, 'offset' => $data];
            $at = $recordEnd;
        }
        if ($at !== $length) throw new ApiError(400, $countAndSize);
        if (count($spans) > 1) {
            usort($spans, static fn(array $a, array $b): int => $a[0] <=> $b[0]);
            for ($i = 0; $i < count($spans) - 1; $i++) {
                if ($spans[$i][1] > $spans[$i + 1][0]) {
                    throw new ApiError(400, 'Two of the bundle\'s entries overlap in the archive.');
                }
            }
        }
        return $entries;
    }

    /**
     * The name an Info-ZIP Unicode Path extra field (0x7075) gives an entry,
     * or null when there is none a reader would act on: libzip takes the
     * field's path only when its version is 1 and its CRC is the CRC of the
     * header name in front of it, and the runtime reads it the same way.
     */
    private static function unicodePath(string $extra, string $headerName): ?string
    {
        $length = strlen($extra);
        for ($at = 0; $at + 4 <= $length;) {
            $id = self::u16($extra, $at);
            $size = self::u16($extra, $at + 2);
            if ($at + 4 + $size > $length) return null;
            if ($id === 0x7075 && $size >= 5) {
                if (ord($extra[$at + 4]) === 1 && self::u32($extra, $at + 5) === crc32($headerName)) {
                    return str_replace('\\', '/', substr($extra, $at + 9, $size - 5));
                }
            }
            $at += 4 + $size;
        }
        return null;
    }

    /**
     * A name that cannot be a file inside a bundle, by the runtime's rules:
     * absolute, climbing (`..` anywhere in it), cut short by a NUL, on a
     * drive, or, for a file, with an empty, `.`, or `__proto__` segment.
     * The runtime drops such an entry and runs the rest; the directory refuses
     * the bundle. A folder entry is held to the first four only.
     */
    public static function unsafeName(string $name): bool
    {
        $escapes = str_starts_with($name, '/') || str_contains($name, '\\') || str_contains($name, '..') || str_contains($name, "\0") || preg_match('/^[a-zA-Z]:/', $name) === 1;
        if ($escapes || str_ends_with($name, '/')) return $escapes;
        foreach (explode('/', $name) as $segment) {
            if ($segment === '' || $segment === '.' || $segment === '__proto__') return true;
        }
        return false;
    }

    /**
     * One entry's bytes, checked as the runtime checks them on reading: a
     * deflate stream is inflated a slice at a time and refused the moment it
     * produces more than the entry declares (the size and the checksum are
     * both the archive's to declare, so a stream could declare its first
     * bytes and their checksum and be read here as those bytes alone), a
     * stream that does not reach its end is refused, bytes after its end are
     * ignored, and what came out must be the declared size with the declared
     * CRC-32. The bytes are returned when `$keep`, and otherwise only counted.
     * They pass `$secrets` as they are read, when a person is publishing them.
     *
     * @param resource $handle
     * @param array{name: string, crc: int, method: int, compressed: int, size: int, offset: int} $entry
     */
    private static function readEntry($handle, array $entry, bool $keep, ?Secrets $secrets = null): ?string
    {
        $name = $entry['name'];
        $crc = hash_init('crc32b');
        $out = '';
        $produced = 0;
        $left = $entry['compressed'];
        if (fseek($handle, $entry['offset']) !== 0) throw new ApiError(400, "The bundle's entry $name runs past the end of the file.");
        $secrets?->open($name);
        $take = static function (string $bytes) use (&$produced, &$out, $crc, $keep, $secrets): void {
            $produced += strlen($bytes);
            hash_update($crc, $bytes);
            if ($keep) $out .= $bytes;
            $secrets?->feed($bytes);
        };
        if ($entry['method'] === 0) {
            while ($left > 0) {
                $piece = fread($handle, min($left, 1024 * 1024));
                if ($piece === false || $piece === '') throw new ApiError(400, "The bundle's entry $name runs past the end of the file.");
                $left -= strlen($piece);
                $take($piece);
            }
        } else {
            $inflater = inflate_init(ZLIB_ENCODING_RAW);
            $ended = false;
            while ($left > 0 && !$ended) {
                $piece = fread($handle, min($left, self::INFLATE_SLICE));
                if ($piece === false || $piece === '') throw new ApiError(400, "The bundle's entry $name runs past the end of the file.");
                $left -= strlen($piece);
                $chunk = @inflate_add($inflater, $piece, ZLIB_SYNC_FLUSH);
                if ($chunk === false) throw new ApiError(400, "The bundle's entry $name does not decompress.");
                if ($produced + strlen($chunk) > $entry['size']) throw new ApiError(400, "The bundle's entry $name inflates to more than the size it declares.");
                $take($chunk);
                $ended = inflate_get_status($inflater) === ZLIB_STREAM_END;
            }
            if (!$ended) throw new ApiError(400, "The bundle's entry $name does not decompress: its stream stops short.");
        }
        if ($produced !== $entry['size']) throw new ApiError(400, "The bundle's entry $name is not the size it declares.");
        if (hash_final($crc) !== sprintf('%08x', $entry['crc'])) throw new ApiError(400, "The bundle's entry $name does not match its checksum.");
        $secrets?->close();
        return $keep ? $out : null;
    }

    /**
     * `inspect`, for a bundle someone is uploading to be published: a file
     * that holds secrets is refused as a push refuses it, with what to do.
     * `$presented` is the keys that came with the request, the edit key and
     * the admin key, either of which may be missing: a file that holds one of
     * them would hand the app, or the directory, to whoever reads it.
     *
     * @param list<string|null> $presented
     * @return array<string, mixed>
     */
    public static function inspectUpload(string $path, array $presented = []): array
    {
        try {
            return self::inspect($path, new Secrets($presented));
        } catch (SecretFound $e) {
            throw new ApiError(400, $e->words('bundle'));
        }
    }

    /**
     * Whether two bundles hold the same files: the same names with the same
     * bytes, whatever zipped them, in whatever order, with whatever dates and
     * folder entries. The directory zips a pushed commit one way and a
     * browser, `git archive` or a zip tool another, so the archives' own
     * digests say nothing about it.
     *
     * Names, sizes and checksums are compared first, from the two indexes,
     * which settles every pair that differs without inflating anything. A
     * checksum is 32 bits, so a pair that agrees is then compared byte for
     * byte. Both are bundles the directory has inspected, so neither expands
     * past what a bundle may; and the reading stops at the first difference.
     */
    public static function sameFiles(string $one, string $other): bool
    {
        $list = static function (ZipArchive $zip): ?array {
            $files = [];
            for ($i = 0; $i < $zip->numFiles; $i++) {
                $stat = $zip->statIndex($i);
                if ($stat === false) return null;
                $name = (string) $stat['name'];
                if (str_ends_with($name, '/')) continue;
                if (isset($files[$name])) return null;
                $files[$name] = [(int) $stat['size'], (int) $stat['crc']];
            }
            return $files;
        };
        $a = new ZipArchive();
        if ($a->open($one, ZipArchive::RDONLY) !== true) return false;
        try {
            $b = new ZipArchive();
            if ($b->open($other, ZipArchive::RDONLY) !== true) return false;
            try {
                $x = $list($a);
                $y = $list($b);
                if ($x === null || $y === null || count($x) !== count($y)) return false;
                foreach ($x as $name => $about) {
                    if (($y[$name] ?? null) !== $about) return false;
                }
                foreach (array_keys($x) as $name) {
                    if (!self::sameBytes($a->getStream((string) $name), $b->getStream((string) $name))) return false;
                }
                return true;
            } finally {
                $b->close();
            }
        } finally {
            $a->close();
        }
    }

    /**
     * @param resource|false $one
     * @param resource|false $other
     */
    private static function sameBytes($one, $other): bool
    {
        try {
            if (!is_resource($one) || !is_resource($other)) return false;
            // A zip stream hands back less than it is asked for, so each side is filled to the same length.
            $fill = static function ($stream): string {
                $bytes = '';
                while (strlen($bytes) < 65536 && !feof($stream)) {
                    $piece = fread($stream, 65536 - strlen($bytes));
                    if ($piece === false || $piece === '') break;
                    $bytes .= $piece;
                }
                return $bytes;
            };
            while (true) {
                $p = $fill($one);
                if ($p !== $fill($other)) return false;
                if ($p === '') return true;
            }
        } finally {
            if (is_resource($one)) fclose($one);
            if (is_resource($other)) fclose($other);
        }
    }

    /** @param resource $handle */
    private static function bytesAt($handle, int $offset, int $length): string
    {
        if ($length === 0) return '';
        if (fseek($handle, $offset) !== 0) return '';
        $bytes = '';
        while (strlen($bytes) < $length) {
            $piece = fread($handle, $length - strlen($bytes));
            if ($piece === false || $piece === '') break;
            $bytes .= $piece;
        }
        return $bytes;
    }

    private static function u16(string $bytes, int $at): int
    {
        return strlen($bytes) >= $at + 2 ? unpack('v', $bytes, $at)[1] : -1;
    }

    private static function u32(string $bytes, int $at): int
    {
        return strlen($bytes) >= $at + 4 ? unpack('V', $bytes, $at)[1] : -1;
    }

    /**
     * What a permission.json asks for, held to the schema.
     *
     * The declaration is what the listing shows a visitor before they press
     * Play, so it has to be read the way the runtime reads it. A name the
     * runtime would never enforce (`network` for `net`), an entry that is not
     * an object, or an `enabled` that is not a boolean used to fall out of the
     * loop silently and publish as an app that asks for nothing. Each is now
     * refused at publication with the name in the message, which is the one
     * moment the author is there to fix it.
     *
     * The storage entry may name a policy per collection (`collections`), the
     * same five as the runtime's STORAGE_POLICIES; a collection or a policy the
     * schema does not know is refused the same way.
     *
     * @return array{capabilities: string[], storagePolicies: array<string, string>}
     *   the capabilities declared with `enabled: true`, in schema order, and the policies by collection
     */
    public static function readDeclaration(string $permText): array
    {
        $perm = json_decode(self::jsonText($permText), true, 16);
        if (!is_array($perm) || (array_is_list($perm) && $perm !== [])) {
            throw new ApiError(400, "The bundle's permission.json is not a JSON object.");
        }
        $declared = $perm['permissions'] ?? null;
        if ($declared === null) return ['capabilities' => [], 'storagePolicies' => []];
        if (!is_array($declared) || (array_is_list($declared) && $declared !== [])) {
            throw new ApiError(400, "The bundle's permission.json: \"permissions\" must be an object.");
        }
        $unknown = [];
        $malformed = [];
        foreach ($declared as $name => $entry) {
            $name = (string) $name;
            if (!in_array($name, self::CAPABILITIES, true)) {
                $unknown[] = $name;
                continue;
            }
            if (!is_array($entry) || (array_is_list($entry) && $entry !== [])) {
                $malformed[] = $name;
                continue;
            }
            if (array_key_exists('enabled', $entry) && !is_bool($entry['enabled'])) $malformed[] = $name;
        }
        if ($unknown !== []) {
            throw new ApiError(400, "The bundle's permission.json names capabilities the runtime does not have: " . implode(', ', $unknown)
                . '. The capabilities are ' . implode(', ', self::CAPABILITIES) . '.');
        }
        if ($malformed !== []) {
            throw new ApiError(400, "The bundle's permission.json: a capability is an object with a boolean \"enabled\". Not so for: " . implode(', ', $malformed) . '.');
        }
        $capabilities = [];
        foreach (self::CAPABILITIES as $cap) {
            $entry = $declared[$cap] ?? null;
            if (is_array($entry) && ($entry['enabled'] ?? null) === true) $capabilities[] = $cap;
        }
        // Decoded again with objects kept as objects: decoded as arrays,
        // `"roomCollections": {}` is `[]`, which the runtime does not take.
        self::readRoomCollections(json_decode(self::jsonText($permText), false, 16)->permissions->sync ?? null);
        return ['capabilities' => $capabilities, 'storagePolicies' => self::readStoragePolicies($declared['storage'] ?? null)];
    }

    /**
     * `sync.roomCollections`, the collections a peer-to-peer room carries: a
     * list of names the runtime's database accepts (not empty, no ":"), none
     * starting with "_", which no room carries. The runtime does not start a
     * room whose list is not one (bundle-format's capabilities.ts reads it
     * the same way), so such a declaration is refused here, while the author
     * is there to fix it.
     */
    private static function readRoomCollections(mixed $sync): void
    {
        if (!$sync instanceof \stdClass || !property_exists($sync, 'roomCollections')) return;
        $list = $sync->roomCollections;
        $ok = is_array($list) && array_is_list($list);
        foreach ($ok ? $list : [] as $name) {
            if (!is_string($name) || $name === '' || str_contains($name, ':') || str_starts_with($name, '_')) $ok = false;
        }
        if (!$ok) {
            throw new ApiError(400, "The bundle's permission.json: sync.roomCollections must be a list of collection names, none empty, none with \":\" and none starting with \"_\".");
        }
    }

    /** @return array<string, string> */
    private static function readStoragePolicies(mixed $storage): array
    {
        if (!is_array($storage) || !array_key_exists('collections', $storage)) return [];
        $collections = $storage['collections'];
        if (!is_array($collections) || (array_is_list($collections) && $collections !== [])) {
            throw new ApiError(400, "The bundle's permission.json: storage.collections must be an object of collection name to policy.");
        }
        if (count($collections) > 64) throw new ApiError(400, "The bundle's permission.json: storage.collections names more than 64 collections.");
        $bad = [];
        $policies = [];
        foreach ($collections as $name => $policy) {
            $name = (string) $name;
            if (!preg_match(self::COLLECTION_NAME, $name) || !is_string($policy) || !in_array($policy, Storage::POLICIES, true)) {
                $bad[] = $name . '=' . (is_string($policy) ? $policy : gettype($policy));
                continue;
            }
            $policies[$name] = $policy;
        }
        if ($bad !== []) {
            throw new ApiError(400, "The bundle's permission.json: storage.collections names a collection or a policy the directory does not accept: " . implode(', ', $bad)
                . '. A collection is lowercase letters, digits and underscores (or * for the rest); the policies are ' . implode(', ', Storage::POLICIES) . '.');
        }
        return $policies;
    }

    /** SVG elements an icon may use: shapes, text, paint servers, filters. */
    private const SVG_ELEMENTS = [
        'svg', 'g', 'defs', 'title', 'desc', 'metadata', 'symbol', 'use', 'switch', 'style',
        'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'image', 'marker',
        'text', 'tspan', 'textpath', 'lineargradient', 'radialgradient', 'stop', 'pattern', 'clippath', 'mask',
        'filter', 'feblend', 'fecolormatrix', 'fecomponenttransfer', 'fecomposite', 'feconvolvematrix',
        'fediffuselighting', 'fedisplacementmap', 'fedistantlight', 'fedropshadow', 'feflood', 'fefunca',
        'fefuncb', 'fefuncg', 'fefuncr', 'fegaussianblur', 'feimage', 'femerge', 'femergenode', 'femorphology',
        'feoffset', 'fepointlight', 'fespecularlighting', 'fespotlight', 'fetile', 'feturbulence',
    ];

    /**
     * An SVG is served back as an image from the directory's own origin, so it
     * has to be one, and one that can do nothing but be drawn.
     *
     * This used to be a list of words to look for, and a list is always one
     * spelling short: `<x:script xmlns:x="http://www.w3.org/2000/svg">` is a
     * script element that `<script` never matches, and `&#106;avascript:` is
     * a `javascript:` link that the pattern never saw. Now the file is parsed
     * the way a browser parses it and judged by what the parse produced:
     *
     * - it must be well-formed XML with an `<svg>` root in the SVG namespace,
     *   with no DOCTYPE (so no entities of its own) and no processing
     *   instructions (so no stylesheet or transform pulled in);
     * - every element in the SVG namespace must be one of SVG_ELEMENTS, and
     *   none may be in the XHTML or MathML namespace, whatever its prefix;
     *   elements in other namespaces (an editor's metadata) are inert and kept;
     * - no attribute may be an event handler (`on…`), and no attribute value,
     *   entity-decoded as the parser gives it, may name a `javascript:`,
     *   `vbscript:` or non-image `data:` URL once whitespace is taken out;
     * - a `<style>` may not import or name a script URL.
     *
     * An icon that fails is not an error: the app is published without it and
     * shows the placeholder. The served response carries a sandboxing CSP as
     * well (Response::USER_CONTENT), so this is the first of two walls.
     */
    public static function safeSvg(string $bytes): bool
    {
        if ($bytes === '' || strlen($bytes) > self::MAX_ICON_BYTES) return false;
        if (!preg_match('/<svg[\s>]/i', substr($bytes, 0, 2048))) return false;
        if (preg_match('/<!DOCTYPE|<!ENTITY/i', $bytes)) return false;
        if (!class_exists('DOMDocument')) return false;
        $previous = libxml_use_internal_errors(true);
        try {
            $doc = new DOMDocument();
            $parsed = $doc->loadXML($bytes, LIBXML_NONET | LIBXML_COMPACT);
            libxml_clear_errors();
        } finally {
            libxml_use_internal_errors($previous);
        }
        if (!$parsed || $doc->doctype !== null) return false;
        $root = $doc->documentElement;
        if ($root === null || $root->localName !== 'svg' || $root->namespaceURI !== 'http://www.w3.org/2000/svg') return false;
        $pending = [$doc];
        while ($pending !== []) {
            $node = array_pop($pending);
            foreach ($node->childNodes ?? [] as $child) {
                if ($child->nodeType === XML_PI_NODE || $child->nodeType === XML_ENTITY_REF_NODE || $child->nodeType === XML_DOCUMENT_TYPE_NODE) return false;
                if ($child->nodeType !== XML_ELEMENT_NODE) continue;
                /** @var DOMElement $child */
                if (!self::safeSvgElement($child)) return false;
                $pending[] = $child;
            }
        }
        return true;
    }

    private static function safeSvgElement(DOMElement $el): bool
    {
        $ns = $el->namespaceURI;
        $name = strtolower((string) $el->localName);
        if ($ns === 'http://www.w3.org/1999/xhtml' || $ns === 'http://www.w3.org/1998/Math/MathML') return false;
        if ($ns === 'http://www.w3.org/2000/svg' && !in_array($name, self::SVG_ELEMENTS, true)) return false;
        // An element with no namespace inside an SVG document is inert XML, as
        // is an editor's own vocabulary; neither needs a name check, but their
        // attributes are read like any other.
        foreach ($el->attributes ?? [] as $attr) {
            if (str_starts_with(strtolower((string) $attr->localName), 'on')) return false;
            if (self::scriptUrl((string) $attr->value)) return false;
        }
        if ($name === 'style') {
            $css = strtolower((string) $el->textContent);
            if (str_contains($css, '@import') || self::scriptUrl($css)) return false;
        }
        return true;
    }

    /** Whether text names a URL that runs or embeds something other than an image. */
    private static function scriptUrl(string $value): bool
    {
        // The browser ignores whitespace and control characters inside a
        // scheme (`java\tscript:`), so they are taken out before looking.
        $flat = strtolower((string) preg_replace('/[\x00-\x20\x7f]+/', '', $value));
        if (str_contains($flat, 'javascript:') || str_contains($flat, 'vbscript:')) return true;
        if (preg_match_all('/data:([^,;)\'"]*)/', $flat, $m)) {
            foreach ($m[1] as $type) {
                if (!str_starts_with($type, 'image/') || str_starts_with($type, 'image/svg')) return true;
            }
        }
        return false;
    }

    /**
     * Classify a bundle entry path into a viewer kind + safe MIME type.
     *
     * @return array{kind: 'text'|'image'|'audio'|'video'|'binary', mime: string}
     */
    public static function classifySourceEntry(string $name): array
    {
        $ext = strtolower(pathinfo($name, PATHINFO_EXTENSION));
        return match ($ext) {
            'png' => ['kind' => 'image', 'mime' => 'image/png'],
            'jpg', 'jpeg' => ['kind' => 'image', 'mime' => 'image/jpeg'],
            'gif' => ['kind' => 'image', 'mime' => 'image/gif'],
            'webp' => ['kind' => 'image', 'mime' => 'image/webp'],
            'svg' => ['kind' => 'image', 'mime' => 'image/svg+xml'],
            'ico' => ['kind' => 'image', 'mime' => 'image/x-icon'],
            'bmp' => ['kind' => 'image', 'mime' => 'image/bmp'],
            'avif' => ['kind' => 'image', 'mime' => 'image/avif'],
            'mp3' => ['kind' => 'audio', 'mime' => 'audio/mpeg'],
            'wav' => ['kind' => 'audio', 'mime' => 'audio/wav'],
            'ogg', 'oga' => ['kind' => 'audio', 'mime' => 'audio/ogg'],
            'flac' => ['kind' => 'audio', 'mime' => 'audio/flac'],
            'm4a' => ['kind' => 'audio', 'mime' => 'audio/mp4'],
            'aac' => ['kind' => 'audio', 'mime' => 'audio/aac'],
            'opus' => ['kind' => 'audio', 'mime' => 'audio/opus'],
            'mp4', 'm4v' => ['kind' => 'video', 'mime' => 'video/mp4'],
            'webm' => ['kind' => 'video', 'mime' => 'video/webm'],
            'ogv' => ['kind' => 'video', 'mime' => 'video/ogg'],
            'mov' => ['kind' => 'video', 'mime' => 'video/quicktime'],
            'woff', 'woff2', 'ttf', 'otf', 'eot', 'wasm', 'db', 'sqlite', 'sqlite3',
            'zip', 'gz', 'tar', '7z', 'rar', 'pdf', 'bin', 'dat', 'glb', 'exe', 'dll', 'so', 'dylib', 'pyc', 'o', 'a',
            'swf', 'zbc', 'apk', 'dex', 'jar', 'ipa'
                => ['kind' => 'binary', 'mime' => 'application/octet-stream'],
            default => ['kind' => 'text', 'mime' => 'text/plain; charset=utf-8'],
        };
    }

    /**
     * The bundle's files, for reading on the app page: every path, with the
     * text of every UTF-8 source/config file (PHP, Rust, Python, JS/TS, SQL,
     * UI, logic, TOML, YAML, .htaccess, SVG, etc.) and rich media metadata
     * for images, audio, and video so the viewer can render or play them inline.
     *
     * @return array{files: array<int, array{path: string, size: int, text: string|null, kind: string, mime: string}>, truncated: bool}
     */
    public static function readEntryBounded(ZipArchive $zip, int $index, int $maxBytes, bool &$exceeded = false): ?string
    {
        $exceeded = false;
        if ($maxBytes < 0) {
            $exceeded = true;
            return null;
        }
        $stream = method_exists($zip, 'getStreamIndex')
            ? @$zip->getStreamIndex($index)
            : @$zip->getStream((string) $zip->getNameIndex($index));
        if (!is_resource($stream)) {
            return null;
        }
        $buf = '';
        $len = 0;
        try {
            while (!feof($stream)) {
                $chunk = fread($stream, 65536);
                if (!is_string($chunk)) {
                    return null;
                }
                if ($chunk === '') {
                    continue;
                }
                $len += strlen($chunk);
                if ($len > $maxBytes) {
                    $exceeded = true;
                    return null;
                }
                $buf .= $chunk;
            }
        } finally {
            fclose($stream);
        }
        return $buf;
    }

    public static function listSource(string $path): array
    {
        $zip = new ZipArchive();
        if ($zip->open($path, ZipArchive::RDONLY) !== true) throw new ApiError(500, 'The stored bundle does not open.');
        $files = [];
        $budget = 6 * 1024 * 1024;
        $maxFileBytes = 512 * 1024;
        $truncated = false;
        try {
            for ($i = 0; $i < $zip->numFiles; $i++) {
                $stat = $zip->statIndex($i);
                if ($stat === false) continue;
                $name = (string) $stat['name'];
                if ($name === '' || str_ends_with($name, '/')) continue;
                $size = (int) $stat['size'];
                if ($size < 0) continue;
                $classified = self::classifySourceEntry($name);
                $kind = $classified['kind'];
                $mime = $classified['mime'];
                $text = null;
                $isSvg = $mime === 'image/svg+xml';
                $wantsText = $kind === 'text' || $isSvg;
                if ($wantsText && $size <= $maxFileBytes && $budget > 0) {
                    $cap = min($maxFileBytes, $budget);
                    $exceeded = false;
                    $bytes = self::readEntryBounded($zip, $i, $cap, $exceeded);
                    if ($exceeded) {
                        $truncated = true;
                    } elseif (is_string($bytes) && !str_contains($bytes, "\0") && mb_check_encoding($bytes, 'UTF-8')) {
                        $text = $bytes;
                        $budget -= strlen($bytes);
                    } elseif (!$isSvg) {
                        $kind = 'binary';
                        $mime = 'application/octet-stream';
                    }
                } elseif ($wantsText && ($size > $maxFileBytes || $budget <= 0)) {
                    $truncated = true;
                }
                $files[] = ['path' => $name, 'size' => $size, 'text' => $text, 'kind' => $kind, 'mime' => $mime];
            }
        } finally {
            $zip->close();
        }
        usort($files, fn($a, $b) => strcmp($a['path'], $b['path']));
        return ['files' => $files, 'truncated' => $truncated];
    }

    /**
     * Read one entry from a stored bundle for safe inline media playback or
     * on-demand inspection in the View Source panel.
     *
     * @return array{bytes: string, mime: string, kind: string, size: int}
     */
    public static function readSourceFile(string $bundlePath, string $entryPath): array
    {
        $entryPath = ltrim($entryPath, '/');
        if ($entryPath === '' || str_contains($entryPath, '\\') || str_contains($entryPath, "\0") || preg_match('#(^|/)\.\.(/|$)#', $entryPath)) {
            throw new ApiError(400, 'Invalid source file path.');
        }
        $zip = new ZipArchive();
        if ($zip->open($bundlePath, ZipArchive::RDONLY) !== true) {
            throw new ApiError(500, 'The stored bundle does not open.');
        }
        try {
            $idx = $zip->locateName($entryPath);
            if ($idx === false) {
                throw new ApiError(404, 'File not found in bundle.');
            }
            $stat = $zip->statIndex($idx);
            if (!is_array($stat)) {
                throw new ApiError(500, 'Could not read entry metadata from bundle.');
            }
            $size = (int) ($stat['size'] ?? -1);
            // Cap single streamed source/media preview at 25 MB to keep memory bounded.
            $maxPreview = 25 * 1024 * 1024;
            if ($size < 0 || $size > $maxPreview) {
                throw new ApiError(413, 'This file is too large to preview inline; download the bundle to open it.');
            }
            $exceeded = false;
            $bytes = self::readEntryBounded($zip, $idx, $maxPreview, $exceeded);
            if ($exceeded) {
                throw new ApiError(413, 'This file is too large to preview inline; download the bundle to open it.');
            }
            if (!is_string($bytes)) {
                throw new ApiError(500, 'Could not read entry from bundle.');
            }
        } finally {
            $zip->close();
        }
        $classified = self::classifySourceEntry($entryPath);
        $kind = $classified['kind'];
        $mime = $classified['mime'];
        if ($mime === 'image/svg+xml' && !self::safeSvg($bytes)) {
            // Unsafe SVG is never served as image/svg+xml; fall back to plain text.
            $mime = 'text/plain; charset=utf-8';
        } elseif ($kind === 'text') {
            $mime = !str_contains($bytes, "\0") && mb_check_encoding($bytes, 'UTF-8')
                ? 'text/plain; charset=utf-8'
                : 'application/octet-stream';
            if ($mime === 'application/octet-stream') $kind = 'binary';
        }
        return ['bytes' => $bytes, 'mime' => $mime, 'kind' => $kind, 'size' => strlen($bytes)];
    }
}

/** A file that must not be published, as Secrets found it: which one, and what it is. */
final class SecretFound extends RuntimeException
{
    /** @param string $kind 'backup', 'key', 'admin-key', 'other-key' or 'secret' */
    public function __construct(public readonly string $path, public readonly string $kind)
    {
        parent::__construct('A file that holds secrets was about to be published.');
    }

    /**
     * What to tell the person: which file, why, and what to do about it.
     * `$from` is where the file is: 'commit' for a push, 'bundle' for an
     * upload. A path can be thousands of bytes, and the line a terminal is
     * given is not, so a long one is cut and what to do is still said.
     */
    public function words(string $from): string
    {
        $path = strlen($this->path) > 200 ? mb_scrub(mb_strcut($this->path, 0, 200), 'UTF-8') . '…' : $this->path;
        $commit = $from === 'commit';
        $out = $commit ? 'Take it out of the commit, with git rm --cached if you need to keep the file.' : 'Take it out of the app\'s files and publish again.';
        $ever = 'If it was ever published, here or anywhere else,';
        return match ($this->kind) {
            'backup' => ($commit ? "$path is a backup of edit keys" : "The bundle has a backup of edit keys in it, $path") . ", and everything published is public: whoever reads it could change or unpublish every app it names. $out $ever replace those keys on the Publish page.",
            'key' => ($commit ? "$path holds this app's edit key" : "The bundle has a file that holds the edit key sent with it, $path") . ", and everything published is public: whoever reads it could change or unpublish the app. Take the key out of the file, or the file out of the " . ($commit ? 'commit with git rm --cached' : 'app\'s files') . ". $ever replace the key on the Publish page.",
            'admin-key' => ($commit ? "$path holds the directory's admin key" : "The bundle has a file that holds the admin key sent with it, $path") . ', and everything published is public. Take the key out of the file. ' . "$ever change adminKey in data/config.json.",
            // Which app, and the key itself, are not said: the answer goes to whoever sent the file.
            'other-key' => ($commit ? "$path holds an edit key of a published app" : "The bundle has a file that holds an edit key of a published app, $path") . ", and everything published is public: whoever reads it could change or unpublish that app. Take the key out of the file, or the file out of the " . ($commit ? 'commit with git rm --cached' : 'app\'s files') . ". $ever replace that key on the Publish page.",
            default => ($commit ? "$path looks like it holds secrets" : "The bundle has a file that looks like it holds secrets, $path") . ", and everything published is public. $out",
        };
    }
}

/**
 * What must not be in a bundle a person publishes, because everything
 * published can be read by anyone, through `GET /apps/{slug}/source` and the
 * bundle itself:
 *
 * - a backup of edit keys, which the site's "Download backup" writes as
 *   `softn-edit-keys-<date>.json`: by that name, and under any name by the
 *   `"format": "softn-edit-keys"` it begins with. Saved into the project and
 *   committed, it was published, and with it every app it named was anyone's;
 * - a file that holds a key that came with the request itself, the edit key
 *   or the admin key, wherever in the file and whatever the file is called.
 *   The key is 40 random characters, so no other file has them;
 * - a file that is someone's credentials by its name (`named`), or a private
 *   key by how it begins;
 * - a file that holds the edit key of any app in the directory, which need
 *   not be the app being published: a list of one's keys pasted into a note
 *   has no marker and holds none of the keys the request came with. A key
 *   is forty hex characters, so every run of exactly forty in a file is
 *   hashed as a key is, and the digests are handed on (`keyLike`) to be
 *   compared with the hashes the directory keeps (Apps::refuseKeysOf), once
 *   the catalogue is open. See `look` for what that costs and where it
 *   stops.
 *
 * The same for a push and for an upload: `GitRemote` asks `named` of each
 * path as it walks a commit, and `Bundle::inspect` passes every file's name
 * and bytes through one of these as it reads them, which is the one reading
 * a bundle gets either way. Nothing here is asked of a bundle already in
 * the directory, which would take an app off the list for a file it has
 * always had.
 *
 * What it does not see: a key inside an archive inside the bundle, or
 * written some other way than as its own characters.
 */
final class Secrets
{
    /** How much of a file's start is looked at for what kind of file it is. */
    private const HEAD = 4096;
    /** A key shorter than this is not looked for: an operator's short admin key would be found in ordinary files. */
    private const SHORTEST = 16;
    /** Files that are credentials under these names, in any folder. */
    private const NAMES = ['.git-credentials', '.npmrc', '.netrc', '_netrc', '.pgpass', '.pypirc', '.htpasswd'];
    /** The characters an edit key is written in, and the same as a lookup. Apps::create makes a key: 20 bytes as hex. */
    private const HEX = '0123456789abcdefABCDEF';
    private const IS_HEX = ['0' => 1, '1' => 1, '2' => 1, '3' => 1, '4' => 1, '5' => 1, '6' => 1, '7' => 1, '8' => 1, '9' => 1, 'a' => 1, 'b' => 1, 'c' => 1, 'd' => 1, 'e' => 1, 'f' => 1, 'A' => 1, 'B' => 1, 'C' => 1, 'D' => 1, 'E' => 1, 'F' => 1];
    private const KEY_LENGTH = 40;
    /**
     * The most runs shaped like an edit key that are hashed in one file, and in one bundle. A git commit id is the
     * same forty characters, so a lock file or a list of checksums can hold tens of thousands that are no key. Past
     * the first number the rest of that file's are not looked at, and past the second the rest of the bundle's are
     * not: the files are published all the same. One file cannot use up the bundle's share, and a key someone pasted
     * into a note or a config file is among the first few there.
     *
     * What they hold: a run costs a SHA-256 and 32 bytes kept until the catalogue is open, and then one lookup under
     * it. Measured on PHP 8.4 with no debugger, 20,000 runs are 3 ms of hashing, 640 KB and 2 ms of lookups. Finding
     * the runs is the larger cost, and is by the bundle's size, not by these: see `look`.
     */
    public const MAX_KEY_LIKE_IN_FILE = 2000;
    public const MAX_KEY_LIKE = 20000;

    /** @var list<array{0: string, 1: string}> what to look for in every file, and the kind it is */
    private array $needles = [];
    private int $longest = 0;
    private string $path = '';
    private string $head = '';
    private string $tail = '';
    /** @var array<string, string> by file, the SHA-256 of each run in it shaped like an edit key, 32 bytes after 32 */
    private array $keyLike = [];
    private int $inFile = 0;
    private int $inAll = 0;
    /** The last bytes of the file so far, which a run can begin in. */
    private string $before = '';

    /** @param array<string, string|null> $presented the keys that came with the request: 'edit' and 'admin' */
    public function __construct(array $presented = [])
    {
        foreach ($presented as $whose => $key) {
            if (!is_string($key) || strlen($key) < self::SHORTEST) continue;
            // As it is and in the other case, which is still the key to anyone who reads it; and each with a zero
            // byte between its characters, which is how a file written by PowerShell's `>` holds text (UTF-16).
            foreach (array_unique([$key, strtolower($key), strtoupper($key)]) as $form) {
                foreach ([$form, implode("\0", str_split($form))] as $needle) {
                    $this->needles[] = [$needle, $whose === 'admin' ? 'admin-key' : 'key'];
                    $this->longest = max($this->longest, strlen($needle));
                }
            }
        }
    }

    /**
     * What a file is by its name alone: 'backup' for a backup of edit keys,
     * 'secret' for a file that holds credentials, null for any other. The
     * names are the ones such files have by convention, and no ordinary file
     * of an app: `.env` and its kin (not `.env.example`), SSH private keys
     * (not their `.pub` halves), key and certificate stores, and the files
     * tools keep passwords in.
     */
    public static function named(string $path): ?string
    {
        $lower = strtolower($path);
        $slash = strrpos($lower, '/');
        $name = $slash === false ? $lower : substr($lower, $slash + 1);
        if (preg_match('/^softn-edit-keys.*\.json$/D', $name)) return 'backup';
        if (preg_match('/^\.env(?:rc)?(?:$|[._-])/D', $name) && !preg_match('/[._-](?:example|sample|template|dist)$/D', $name)) return 'secret';
        if (preg_match('/^id_(?:rsa|dsa|ecdsa|ed25519|xmss)(?:_sk)?$/D', $name)) return 'secret';
        if (in_array($name, self::NAMES, true)) return 'secret';
        if (preg_match('/\.(?:pem|key|ppk|p12|pfx|jks|keystore|kdbx)$/D', $name)) return 'secret';
        if (preg_match('#(?:^|/)\.aws/credentials$#D', $lower)) return 'secret';
        return null;
    }

    /**
     * What a file is by how it begins: a backup of edit keys under another
     * name, or a private key (PEM's first line, or PuTTY's). Only at its
     * start: a library that reads keys has the same words further in.
     */
    public static function begins(string $head): ?string
    {
        // Text in UTF-16 has a zero byte beside each character.
        $text = str_replace("\0", '', $head);
        if (preg_match('/"format"\s*:\s*"softn-edit-keys"/', $text)) return 'backup';
        $text = ltrim((string) preg_replace('/^(?:\xEF\xBB\xBF|\xFF\xFE|\xFE\xFF)/', '', $text));
        if (preg_match('/^-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/', $text) || str_starts_with($text, 'PuTTY-User-Key-File-')) return 'secret';
        return null;
    }

    /** A file's bytes are about to be fed. */
    public function open(string $path): void
    {
        $this->path = $path;
        $this->head = '';
        $this->tail = '';
        $this->before = '';
        $this->inFile = 0;
    }

    /** The next piece of the file. A key that lies across two pieces is found by the end of the one kept for the next. */
    public function feed(string $bytes): void
    {
        if ($bytes === '') return;
        if (strlen($this->head) < self::HEAD) $this->head .= substr($bytes, 0, self::HEAD - strlen($this->head));
        if ($this->needles !== []) {
            $reach = $this->longest - 1;
            $edge = $this->tail . substr($bytes, 0, $reach);
            foreach ($this->needles as [$needle, $kind]) {
                if (!str_contains($bytes, $needle) && !str_contains($edge, $needle)) continue;
                // A backup that names this app among others is said to be a backup: every key in it is to be replaced.
                throw new SecretFound($this->path, self::begins($this->head) === 'backup' ? 'backup' : $kind);
            }
            $this->tail = substr($this->tail . substr($bytes, -$reach), -$reach);
        }
        $this->look($bytes);
    }

    /** The file has ended. */
    public function close(): void
    {
        $kind = self::begins($this->head);
        $this->head = '';
        $this->tail = '';
        $this->before = '';
        if ($kind !== null) throw new SecretFound($this->path, $kind);
    }

    /**
     * By file, the SHA-256 of each run shaped like an edit key that was found, 32 bytes after 32: what
     * Apps::refuseKeysOf compares with the hashes the directory keeps. Digests and not the runs themselves, so
     * that nothing that may be a key is held longer than it takes to hash it, or can reach a log.
     *
     * @return array<string, string>
     */
    public function keyLike(): array
    {
        return $this->keyLike;
    }

    /**
     * The runs of exactly forty hex characters in the next piece of a file, each hashed as a key is. A run is taken
     * as it stands between two characters that are not hex, all in one case: longer is not a key, and a key in the
     * other case is one `strtolower` from being used. A file that begins with UTF-16's byte order mark, as one
     * PowerShell's `>` wrote does, is read without its zero bytes.
     *
     * No pattern is used: without PCRE's JIT, which a host may have switched off, one took 4 seconds over the 128 MB
     * a bundle can expand to. Any forty characters in a row hold exactly one whose place is a multiple of forty, so
     * only those places are looked at, and a run is measured only around one that is a hex character. That is the
     * same work with or without the JIT. Measured on PHP 8.4 with no debugger, in the time it adds to reading a
     * bundle: 45 ms for 4,000 files and 31 MB that do not compress, 0.25 s for 127 MB of source text, and 0.55 s for
     * the worst there is, 127 MB of runs one character short of a key.
     *
     * A run that ends where a piece ends is taken although it may go on in the next: it is then hashed for nothing,
     * and no run is missed.
     */
    private function look(string $bytes): void
    {
        if ($this->inFile >= self::MAX_KEY_LIKE_IN_FILE || $this->inAll >= self::MAX_KEY_LIKE) return;
        if (strncmp($this->head, "\xFF\xFE", 2) === 0 || strncmp($this->head, "\xFE\xFF", 2) === 0) $bytes = str_replace("\0", '', $bytes);
        // With the end of what came before, where a run in this piece may have begun. A run wholly inside that end
        // was taken with the piece it came in.
        $seen = strlen($this->before);
        $buffer = $this->before . $bytes;
        $length = strlen($buffer);
        $digests = '';
        for ($at = 0; $at < $length; $at += self::KEY_LENGTH) {
            if (!isset(self::IS_HEX[$buffer[$at]])) continue;
            $ahead = strspn($buffer, self::HEX, $at, self::KEY_LENGTH + 1);
            if ($ahead > self::KEY_LENGTH) continue;
            $from = max(0, $at - self::KEY_LENGTH);
            $behind = $at === $from ? 0 : strspn(strrev(substr($buffer, $from, $at - $from)), self::HEX);
            if ($behind + $ahead !== self::KEY_LENGTH) continue;
            $start = $at - $behind;
            if ($start + self::KEY_LENGTH <= $seen) continue;
            $run = substr($buffer, $start, self::KEY_LENGTH);
            $lower = strtolower($run);
            if ($run !== $lower && $run !== strtoupper($run)) continue;
            $digests .= hash('sha256', $lower, true);
            $this->inAll++;
            if (++$this->inFile >= self::MAX_KEY_LIKE_IN_FILE || $this->inAll >= self::MAX_KEY_LIKE) break;
        }
        if ($digests !== '') $this->keyLike[$this->path] = ($this->keyLike[$this->path] ?? '') . $digests;
        $this->before = substr($buffer, -self::KEY_LENGTH);
    }
}
