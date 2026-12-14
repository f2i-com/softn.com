<?php
/**
 * Optional scheduled updates for a deployed, extended SoftN site.
 * The build owns config.json and the original runtime tree. This command
 * appends verified versions and atomically switches the public catalogue.
 */
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

final class ZippUpdater
{
    private const REPO = 'https://github.com/f2i-com/zipp-extensions';
    private const RAW = 'https://raw.githubusercontent.com/f2i-com/zipp-extensions/main/';
    private const LICENSE = 'LicenseRef-ZIPP-Runtime-Proprietary';
    private const IDS = ['zipp-dotnet', 'zipp-flash', 'zipp-android', 'zipp-ios', 'zipp-bi', 'zipp-office'];
    private const VERSION = '/^(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})$/D';
    private const SHA = '/^[a-f0-9]{64}$/D';
    private const REGISTRY_LIMIT = 2097152;
    private array $config;
    private string $public;
    private string $private;

    // Only offline tests inject a transport. No endpoint, trust root or host
    // override is accepted from command-line options or the online registry.
    public function __construct(string $root, private readonly ?Closure $transport = null)
    {
        $this->public = "$root/zipp-updates";
        $this->private = "$root/data/.zipp-updater";
        self::ensure(is_dir($this->public) && !is_link($this->public), 'No extended site update directory');
        $this->config = self::json(self::read("$this->public/config.json", 1048576));
        $r = $this->config['registry'] ?? [];
        self::ensure(($this->config['schemaVersion'] ?? null) === 1
            && ($r['repository'] ?? '') === self::REPO && is_int($r['minSequence'] ?? null) && $r['minSequence'] > 0
            && preg_match(self::SHA, $r['registrySha256'] ?? '')
            && ($this->config['license'] ?? '') === self::LICENSE && preg_match(self::SHA, $this->config['licenseSha256'] ?? '')
            && !empty($this->config['licenseVersion']) && !empty($this->config['trustedKeys'])
            && !empty($this->config['runtimes']) && is_array($this->config['runtimes']), 'Invalid site update configuration');
    }

    private static function ensure(bool $ok, string $error): void
    {
        if (!$ok) throw new RuntimeException($error);
    }

    private static function json(string $bytes): array
    {
        $value = json_decode($bytes, true, 48, JSON_THROW_ON_ERROR);
        self::ensure(is_array($value), 'Expected a JSON object');
        return $value;
    }

    private static function read(string $file, int $limit): string
    {
        self::ensure(!is_link($file) && is_file($file), "Missing or unsafe file $file");
        $bytes = file_get_contents($file, false, null, 0, $limit + 1);
        self::ensure($bytes !== false && strlen($bytes) <= $limit, "Unreadable or oversized file $file");
        return $bytes;
    }

    private static function directory(string $path, int $permissions = 0755): void
    {
        self::ensure(!is_link($path) && (is_dir($path) || @mkdir($path, $permissions)), "Unavailable or unsafe directory $path");
    }

    private static function publish(string $path, string $bytes): void
    {
        if (is_file($path) && !is_link($path) && hash_file('sha256', $path) === hash('sha256', $bytes)) return;
        $tmp = $path . '.' . bin2hex(random_bytes(10)) . '.tmp';
        try {
            self::ensure(!is_link($path) && file_put_contents($tmp, $bytes) === strlen($bytes)
                && rename($tmp, $path), "Could not publish $path");
        } finally {
            if (is_file($tmp)) unlink($tmp);
        }
    }

    private static function cleanup(string $dir): void
    {
        foreach (new FilesystemIterator($dir) as $item) {
            if ($item->isDir() && !$item->isLink()) self::cleanup($item->getPathname());
            else unlink($item->getPathname());
        }
        rmdir($dir);
    }

    private function download(string $url, int $limit, ?string $dest = null): string
    {
        if ($this->transport) {
            $bytes = ($this->transport)($url);
            self::ensure(is_string($bytes) && strlen($bytes) <= $limit, 'Invalid offline response');
            if ($dest === null) return $bytes;
            self::ensure(file_put_contents($dest, $bytes) === strlen($bytes), 'Could not save archive');
            return '';
        }
        // Do not enable automatic redirects. Only GitHub's fixed hosts can
        // receive requests, and a signed release URL never appears in logs.
        for ($hop = 0; $hop < 4; ++$hop) {
            self::ensure((bool)preg_match('~^https://(?:github\.com|(?:raw|objects|release-assets)\.githubusercontent\.com)/[^\s\\\\]+$~D', $url),
                'Refusing unexpected download host');
            $curl = curl_init($url);
            $out = $dest === null ? null : fopen($dest, 'wb');
            self::ensure($out !== false, 'Could not open temporary archive');
            $bytes = '';
            $size = 0;
            try {
                // Windows PHP distributions using OpenSSL often ship without
                // a CA bundle. Prefer the configured file, then the OS store.
                if (PHP_OS_FAMILY === 'Windows' && defined('CURLSSLOPT_NATIVE_CA') && !ini_get('curl.cainfo')) {
                    curl_setopt($curl, CURLOPT_SSL_OPTIONS, CURLSSLOPT_NATIVE_CA);
                }
                curl_setopt_array($curl, [
                    CURLOPT_USERAGENT => 'SoftN-ZIPP-Updater/1', CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
                    CURLOPT_SSL_VERIFYPEER => true, CURLOPT_SSL_VERIFYHOST => 2,
                    CURLOPT_CONNECTTIMEOUT => 15, CURLOPT_TIMEOUT => 120, CURLOPT_FOLLOWLOCATION => false,
                    CURLOPT_WRITEFUNCTION => static function ($handle, string $chunk) use (&$size, $limit, &$bytes, $out): int {
                        if (($size += strlen($chunk)) > $limit) return 0;
                        if ($out) return (int)fwrite($out, $chunk);
                        $bytes .= $chunk;
                        return strlen($chunk);
                    },
                ]);
                if (curl_exec($curl) === false) {
                    $errno = curl_errno($curl);
                    if (in_array($errno, [60, 77], true)) {
                        throw new RuntimeException("TLS verification failed (cURL $errno). Check the system trust store or set curl.cainfo to a current CA bundle in the CLI php.ini.");
                    }
                    throw new RuntimeException("GitHub download failed or exceeded its size limit (cURL $errno)");
                }
                $status = curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
                if ($status === 200) return $bytes;
                self::ensure(in_array($status, [301, 302, 303, 307, 308], true), "GitHub HTTP $status");
                $url = (string)curl_getinfo($curl, CURLINFO_REDIRECT_URL);
            } finally {
                if ($out) fclose($out);
            }
        }
        throw new RuntimeException('Too many GitHub redirects');
    }

    private function verify(string $bytes, array $sig, ?string $expectedKey = null): void
    {
        $id = $sig['keyId'] ?? '';
        self::ensure(($sig['formatVersion'] ?? null) === 1 && ($sig['algorithm'] ?? '') === 'Ed25519'
            && ($sig['encoding'] ?? '') === 'base64url-nopad' && ($sig['payloadSha256'] ?? '') === hash('sha256', $bytes)
            && $id !== '' && (!$expectedKey || $expectedKey === $id) && !in_array($id, $this->config['revokedKeyIds'] ?? [], true),
            'Signature header, digest or key rejected');
        $key = $this->releaseKey($id);
        $decode = static fn(string $value) => sodium_base642bin($value, SODIUM_BASE64_VARIANT_URLSAFE_NO_PADDING);
        self::ensure(sodium_crypto_sign_verify_detached($decode($sig['signature']), $bytes, $decode($key['publicKeyBase64Url'])),
            'Ed25519 signature mismatch');
    }

    private function releaseKey(string $id): array
    {
        foreach ($this->config['trustedKeys'] as $key) {
            if (($key['keyId'] ?? '') === $id && ($key['status'] ?? '') === 'active'
                && ($key['purpose'] ?? '') === 'release-signing' && ($key['algorithm'] ?? '') === 'Ed25519'
                && !in_array($id, $this->config['revokedKeyIds'] ?? [], true)) return $key;
        }
        throw new RuntimeException('Unknown or inactive release key. Deploy a build with current trusted keys.');
    }

    /** JSON property order is immaterial. Array order and scalar types are not. */
    private static function canonical(mixed $value): mixed
    {
        if (!is_array($value)) return $value;
        if (!array_is_list($value)) ksort($value, SORT_STRING);
        foreach ($value as $key => $part) $value[$key] = self::canonical($part);
        return $value;
    }

    private function licence(array $record): bool
    {
        return ($record['license'] ?? '') === self::LICENSE
            && ($record['licenseVersion'] ?? '') === $this->config['licenseVersion']
            && ($record['licenseSha256'] ?? '') === $this->config['licenseSha256']
            && ($record['licensing']['commercialLicenseRequired'] ?? null) === true
            && ($record['licensing']['publicHostingRequiresLicense'] ?? null) === true
            && ($record['licensing']['sourceAvailable'] ?? null) === false;
    }

    private static function safeFile(string $name): bool
    {
        // A narrow static asset allowlist also excludes server-side scripts,
        // double extensions, URI escapes, dot files, devices and ZIP traversal.
        return strlen($name) <= 512
            && !preg_match('~(?:^|/)(?:aux|con|prn|nul|com[1-9]|lpt[1-9]|__proto__|constructor|prototype)(?:[./]|$)~i', $name)
            && preg_match('~^(?:[A-Za-z0-9_-]{1,100}/){0,12}[A-Za-z0-9_-]{1,128}\.(?:js|mjs|json|css|txt|d\.ts|wasm(?:\.(?:gz|br|d\.ts))?)$~D', $name);
    }

    private function manifest(string $id, array $record, string $raw): array
    {
        self::ensure(hash('sha256', $raw) === $record['manifestSha256'], "$id manifest digest mismatch");
        $m = self::json($raw);
        $modules = array_keys($m['optionalModules'] ?? []);
        sort($modules);
        self::ensure(($m['manifestSchemaVersion'] ?? null) === 1 && ($m['runtimeId'] ?? '') === $id
            && ($m['runtimeVersion'] ?? '') === $record['version'] && ($m['adapterApiVersion'] ?? null) === 1
            && ($m['entry'] ?? '') === 'adapters/softn-adapter.js' && ($m['capabilities']['defaultGranted'] ?? null) === []
            && ($m['experimental'] ?? null) === $record['experimental'] && $this->licence($m)
            && in_array($m['executionModel'] ?? null, ['dedicated-worker', 'worker-with-canvas-host'], true)
            && !empty($m['supportedInputKinds']) && $m['supportedInputKinds'] === $record['formats']
            && $modules === ($record['optionalModules'] ?? [])
            && self::canonical($m['licensing']) === self::canonical($record['licensing'])
            && is_array($m['files'] ?? null), "$id manifest policy mismatch");
        $files = [];
        $seen = ['runtime-manifest.json' => true];
        $total = 0;
        foreach ($m['files'] as $item) {
            $name = $item['path'] ?? '';
            self::ensure(self::safeFile($name) && !isset($seen[strtolower($name)]) && is_int($item['bytes'] ?? null)
                && $item['bytes'] >= 0 && $item['bytes'] <= 67108864 && ($total += $item['bytes']) <= 134217728
                && preg_match(self::SHA, $item['sha256'] ?? ''), "$id unsafe manifest inventory");
            $seen[strtolower($name)] = true;
            $files[$name] = $item;
        }
        self::ensure(count($files) < 256 && isset($files[$m['entry']], $files['THIRD-PARTY-NOTICES.txt'])
            && ($files['LICENSE.txt']['sha256'] ?? null) === $m['licenseSha256'], "$id missing adapter, notices or licence");
        return [$m, $files];
    }

    private function unpack(string $id, array $record, string $dir): array
    {
        $name = $record['archiveFile'];
        $url = self::REPO . '/releases/download/' . $record['tag'] . '/';
        $sums = $this->download($url . 'SHA256SUMS', 1048576);
        $sig = $this->download($url . 'runtime-manifest.sig', 65536);
        self::ensure(hash('sha256', $sums) === $record['sumsSha256'], "$id SHA256SUMS mismatch");
        $expected = [$name => $record['archiveSha256'], 'runtime-manifest.json' => $record['manifestSha256'],
            'runtime-manifest.sig' => hash('sha256', $sig)];
        foreach ($expected as $file => $hash) {
            self::ensure(preg_match('/^' . $hash . ' +\*?' . preg_quote($file, '/') . '\r?$/m', $sums) === 1, "$id checksum mismatch for $file");
        }
        $path = $dir . '.zip';
        $this->download($url . $name, $record['archiveBytes'], $path);
        self::ensure(filesize($path) === $record['archiveBytes'] && hash_file('sha256', $path) === $record['archiveSha256'],
            "$id archive size or digest mismatch");
        $zip = new ZipArchive();
        self::ensure($zip->open($path, ZipArchive::RDONLY | ZipArchive::CHECKCONS) === true, "$id invalid ZIP");
        // The extracted files will be moved as-is to the web server. Their
        // private staging parent stays 0700 until verification is complete.
        $mask = umask(0022);
        try {
            self::ensure($zip->numFiles > 1 && $zip->numFiles <= 256, "$id invalid ZIP count");
            $listed = [];
            for ($i = 0; $i < $zip->numFiles; ++$i) {
                $f = $zip->statIndex($i);
                $n = $f['name'] ?? '';
                self::ensure(self::safeFile($n) && !isset($listed[$n]) && $f['size'] <= 67108864
                    && $f['size'] <= 200 * max(1, $f['comp_size']) && ($f['encryption_method'] ?? 0) === 0
                    && in_array($f['comp_method'], [0, 8], true) && $zip->getExternalAttributesIndex($i, $os, $attr)
                    && in_array(($attr >> 16) & 0170000, [0, 0100000], true), "$id unsafe ZIP entry");
                $listed[$n] = $f;
            }
            self::ensure(($listed['runtime-manifest.json']['size'] ?? PHP_INT_MAX) <= 1048576, "$id missing or oversized manifest");
            $raw = $zip->getFromName('runtime-manifest.json', 1048577);
            $this->verify($raw, self::json($sig), $record['signatureKeyId']);
            [$m, $files] = $this->manifest($id, $record, $raw);
            self::ensure(count($files) + 1 === count($listed), "$id unexpected archive files");
            self::directory($dir);
            self::ensure(file_put_contents("$dir/runtime-manifest.json", $raw) === strlen($raw), 'Manifest write failed');
            foreach ($files as $n => $file) {
                self::ensure(($listed[$n]['size'] ?? null) === $file['bytes'], "$id file size mismatch for $n");
                $dest = "$dir/$n";
                self::ensure(is_dir(dirname($dest)) || mkdir(dirname($dest), 0755, true), 'Pack directory creation failed');
                $in = $zip->getStream($n);
                $out = fopen($dest, 'xb');
                self::ensure($in && $out, "Cannot extract $n");
                try {
                    self::ensure(stream_copy_to_stream($in, $out, $file['bytes'] + 1) === $file['bytes'], "Short write for $n");
                } finally {
                    fclose($in);
                    fclose($out);
                }
                self::ensure(hash_file('sha256', $dest) === $file['sha256'], "$id bad asset digest for $n");
            }
            return $m;
        } finally {
            umask($mask);
            $zip->close();
        }
    }

    /** An interrupted publish can leave complete, unused version folders.
     * Recheck every byte before reusing one. Never overwrite a version. */
    private function installed(string $id, array $record, string $dir): array
    {
        self::ensure(!is_link($dir) && is_dir($dir), "$id unsafe installed path");
        [$m, $files] = $this->manifest($id, $record, self::read("$dir/runtime-manifest.json", 1048576));
        $tree = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS));
        foreach ($tree as $item) {
            $name = str_replace('\\', '/', substr($item->getPathname(), strlen($dir) + 1));
            self::ensure(!$item->isLink() && $item->isFile(), "$id unsafe file type");
            if ($name === 'runtime-manifest.json') continue;
            self::ensure(isset($files[$name]) && $files[$name]['bytes'] === $item->getSize()
                && hash_file('sha256', $item->getPathname()) === $files[$name]['sha256'], "$id damaged or unexpected file $name");
            unset($files[$name]);
        }
        self::ensure(!$files, "$id incomplete version directory");
        return $m;
    }

    private static function entry(array $m, array $record): array
    {
        $base = $m['runtimeId'] . '/' . $m['runtimeVersion'] . '/';
        $modules = array_keys($m['optionalModules'] ?? []);
        sort($modules);
        $copy = ['runtimeId', 'displayName', 'adapterApiVersion', 'entry', 'experimental', 'experimentalNotice',
            'executionModel', 'capabilities', 'resourceDefaults', 'sizes', 'license', 'licenseVersion', 'licenseSha256', 'licensing'];
        return array_intersect_key($m, array_flip($copy)) + [
            'version' => $record['version'], 'tag' => $record['tag'], 'basePath' => $base,
            'manifestPath' => $base . 'runtime-manifest.json', 'licensePath' => $base . 'LICENSE.txt',
            'noticesPath' => $base . 'THIRD-PARTY-NOTICES.txt', 'archiveSha256' => $record['archiveSha256'],
            'manifestSha256' => $record['manifestSha256'], 'signed' => true, 'formats' => $m['supportedInputKinds'],
            'optionalModules' => $modules, 'experimentalNotice' => null,
        ];
    }

    /** Check both the public catalogue and the private high-water mark.
     * Restoring an older web root must not lower the accepted sequence. */
    private static function checkFloor(array $current, int $sequence, string $hash): void
    {
        $min = $current['registrySequence'] ?? null;
        self::ensure(is_int($min) && ($sequence > $min ||
            ($sequence === $min && $hash === ($current['registrySha256'] ?? null))),
            'Registry rollback or changed bytes at the same sequence');
    }

    private function update(bool $apply, string $work): array
    {
        $raw = $this->download(self::RAW . 'registry.json', self::REGISTRY_LIMIT);
        $sig = self::json($this->download(self::RAW . 'registry.sig', 65536));
        // A new release can reach the two CDN cache entries at different
        // times. Retry the pair once, then enforce the same trust checks.
        if (($sig['payloadSha256'] ?? '') !== hash('sha256', $raw)) {
            $refresh = '?refresh=' . bin2hex(random_bytes(12));
            $raw = $this->download(self::RAW . 'registry.json' . $refresh, self::REGISTRY_LIMIT);
            $sig = self::json($this->download(self::RAW . 'registry.sig' . $refresh, 65536));
        }
        $this->verify($raw, $sig);
        $registry = self::json($raw);
        $sequence = $registry['sequence'] ?? null;
        $hash = $sig['payloadSha256'];
        self::ensure(($registry['schemaVersion'] ?? null) === 1 && ($registry['repository'] ?? '') === self::REPO
            && ($registry['license'] ?? '') === self::LICENSE && is_int($sequence) && $sequence <= 9007199254740991
            && is_array($registry['runtimes'] ?? null) && is_array($registry['revokedReleases'] ?? null)
            && array_is_list($registry['revokedReleases']),
            'Invalid signed registry');
        $floors = [[
            'registrySequence' => $this->config['registry']['minSequence'],
            'registrySha256' => $this->config['registry']['registrySha256'],
            'runtimes' => $this->config['runtimes'],
        ]];
        $catalogue = "$this->public/catalogue.json";
        $state = "$this->private/accepted.json";
        foreach ([$catalogue, $state] as $file) {
            if (file_exists($file)) $floors[] = self::json(self::read($file, 8388608));
        }
        foreach ($floors as $floor) self::checkFloor($floor, $sequence, $hash);
        // Sequence 18's header refers to older terms. Only the exact pinned
        // registry may keep a legacy header. Each release is checked as well.
        if ($sequence > $this->config['registry']['minSequence']) {
            self::ensure(($registry['licenseVersion'] ?? '') === $this->config['licenseVersion']
                && ($registry['licenseSha256'] ?? '') === $this->config['licenseSha256'],
                'Registry licence changed. Review and deploy a new site build.');
        }
        $revoked = [];
        foreach ($registry['revokedReleases'] ?? [] as $revocation) {
            $revoked[$revocation['runtimeId']][$revocation['version']] = true;
        }
        $updates = $moves = $entries = $versions = [];
        foreach ($this->config['runtimes'] as $id => $pin) {
            $record = $registry['runtimes'][$id] ?? [];
            $v = $record['version'] ?? '';
            self::ensure(in_array($id, self::IDS, true) && ($pin['enabled'] ?? false) === true
                && preg_match(self::VERSION, $v) && !isset($revoked[$id][$v])
                && ($record['adapterApiVersion'] ?? null) === 1 && ($record['experimental'] ?? null) === ($id === 'zipp-ios')
                && ($record['archiveFile'] ?? '') === "$id-$v.zip" && ($record['tag'] ?? '') === substr($id, 5) . "-v$v"
                && is_int($record['archiveBytes'] ?? null) && $record['archiveBytes'] > 0 && $record['archiveBytes'] <= 67108864
                && !empty($record['signatureKeyId']) && $this->licence($record), "$id release is incompatible, missing or revoked");
            $this->releaseKey($record['signatureKeyId']);
            foreach (['adapterApiVersion', 'license', 'licenseVersion', 'licenseSha256', 'licensing', 'experimental', 'formats', 'optionalModules'] as $key) {
                self::ensure(self::canonical($pin[$key] ?? null) === self::canonical($record[$key] ?? null),
                    "$id changed $key. Review and deploy a new site build.");
            }
            foreach (['archiveSha256', 'manifestSha256', 'sumsSha256'] as $digest) {
                self::ensure((bool)preg_match(self::SHA, $record[$digest] ?? ''), "$id invalid $digest");
            }
            foreach ($floors as $floor) {
                if (!isset($floor['runtimes'][$id])) continue;
                $old = $floor['runtimes'][$id];
                self::ensure(preg_match(self::VERSION, $old['version'] ?? '') && (version_compare($v, $old['version'], '>') ||
                    ($v === $old['version'] && $record['archiveSha256'] === ($old['archiveSha256'] ?? '')
                    && $record['manifestSha256'] === ($old['manifestSha256'] ?? ''))), "$id rollback or republished version");
            }
            $versions[$id] = array_intersect_key($record, array_flip(['version', 'archiveSha256', 'manifestSha256']));
            if ($v === $pin['version']) continue;
            self::ensure($sequence > $this->config['registry']['minSequence'], "$id registry sequence did not advance");
            $parent = "$this->public/$id";
            $dest = "$parent/$v";
            self::ensure(!is_link($parent) && !is_link($dest), "$id unsafe destination");
            if (is_dir($dest)) {
                $m = $this->installed($id, $record, $dest);
            } else {
                $updates[] = "$id $v";
                if (!$apply) continue;
                $m = $this->unpack($id, $record, "$work/$id");
                $moves["$work/$id"] = $dest;
            }
            $entries[$id] = self::entry($m, $record);
        }

        if ($apply) {
            $next = [
                'catalogueSchemaVersion' => 1, 'repository' => self::REPO, 'license' => self::LICENSE,
                'registrySequence' => $sequence, 'registrySha256' => $hash, 'registryPayload' => $raw,
                'registrySignature' => $sig, 'runtimes' => (object)$entries,
            ];
            $encode = static fn(array $v) => json_encode($v, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES) . "\n";
            $publicBytes = $encode($next);
            self::ensure(strlen($publicBytes) <= 4194304, 'Update catalogue exceeds the player download limit');
            umask(0022);
            foreach ($moves as $staged => $dest) {
                self::directory(dirname($dest));
                self::ensure(!file_exists($dest) && !is_link($dest) && rename($staged, $dest), "Cannot install $dest");
            }
            umask(0077);
            self::publish($state, $encode(['registrySequence' => $sequence, 'registrySha256' => $hash, 'runtimes' => $versions]));
            umask(0022);
            self::publish($catalogue, $publicBytes);
        }
        return ['sequence' => $sequence, 'versions' => $updates];
    }

    public function run(bool $apply): array
    {
        // A cron user often has a restrictive mask. Keep downloads, the
        // checkpoint and the lock private, but serve public files as 0644
        // under 0755 directories, regardless of who launches this CLI job.
        $previous = umask(0077);
        try {
            return $this->withLock($apply);
        } finally {
            umask($previous);
        }
    }

    private function withLock(bool $apply): array
    {
        self::ensure(is_dir(dirname($this->private)), 'Site data directory missing');
        self::directory($this->private, 0700);
        $lockFile = "$this->private/update.lock";
        self::ensure(!is_link($lockFile), 'Invalid lock file');
        $lock = fopen($lockFile, 'cb');
        self::ensure($lock && flock($lock, LOCK_EX | LOCK_NB), 'Another extension update is running');
        $work = "$this->private/work-" . bin2hex(random_bytes(10));
        try {
            if ($apply) self::directory($work, 0700);
            return $this->update($apply, $work);
        } finally {
            if (is_dir($work)) self::cleanup($work);
            fclose($lock);
        }
    }
}

if (realpath($_SERVER['SCRIPT_FILENAME']) === __FILE__) {
    $mode = $argv[1] ?? '--check';
    if (!in_array($mode, ['--apply', '--check'], true) || $argc > 2) {
        fwrite(STDERR, "Usage: php api/update-zipp.php [--check|--apply]\n");
        exit($mode === '--help' ? 0 : 1);
    }
    try {
        foreach (['curl', 'zip', 'sodium'] as $ext) {
            if (!extension_loaded($ext)) throw new RuntimeException("Enable PHP $ext for extension updates");
        }
        $result = (new ZippUpdater(dirname(__DIR__)))->run($mode === '--apply');
        $summary = implode(', ', $result['versions']) ?: 'No new downloads';
        printf("%s signed registry %d. %s.\n", $mode === '--apply' ? 'Applied' : 'Checked', $result['sequence'], $summary);
    } catch (Throwable $e) {
        fwrite(STDERR, 'Extension update stopped. ' . $e->getMessage() . "\n");
        exit(1);
    }
}
