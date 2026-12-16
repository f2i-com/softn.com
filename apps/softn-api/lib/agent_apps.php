<?php
/**
 * Temporary editing, called under AgentAccess's per-session lock. The catalogue
 * lock then covers selection of the exact row, verification and commit. No
 * credential accepted here is ever used as an Apps edit key or admin key.
 */
declare(strict_types=1);

require_once __DIR__ . '/agent_bundles.php';

final class AgentApps
{
    use AgentBundles;

    private const MAX_DRAFTS = 4;
    private const MAX_CHANGES = 128;
    private const DRAFT_BYTES = 16 * 1024 * 1024;
    private const DIFF_BYTES = 48 * 1024;
    private const READ_BYTES = 48 * 1024;

    /** The same closed schemas describe and validate the tools. */
    public static function tools(array $session = []): array
    {
        $object = static fn(array $properties, array $required): array => [
            'type' => 'object', 'properties' => $properties, 'required' => $required, 'additionalProperties' => false,
        ];
        $text = static fn(int $max): array => ['type' => 'string', 'maxLength' => $max];
        $hex = $text(64) + ['pattern' => '^[a-f0-9]{64}$'];
        $target = ['slug' => $text(64) + ['pattern' => '^[a-z0-9][a-z0-9-]{0,63}$']];
        $version = $target + ['expectedVersion' => ['type' => 'integer', 'minimum' => 0]];
        $listing = $version + ['revision' => $hex];
        $offset = ['offset' => ['type' => 'integer', 'minimum' => 0, 'maximum' => Bundle::MAX_UNCOMPRESSED]];
        $read = $target + ['draft' => ['type' => 'boolean']] + $offset;
        $path = $text(240) + ['minLength' => 1];
        $files = ['files' => [
            'type' => 'array', 'minItems' => 1, 'maxItems' => 64,
            'items' => $object([
                'path' => $path, 'text' => $text(262144), 'base64' => $text(262144),
                'remove' => ['type' => 'boolean', 'enum' => [true]],
            ], ['path']) + ['description' => 'Exact bundle-relative path and exactly one of text, base64 or remove:true.'],
        ]];
        $metadata = [
            'name' => $text(64) + ['minLength' => 1], 'description' => $text(600), 'author' => $text(40),
            'category' => $text(80), 'subcategory' => $text(40),
        ];
        $fields = $metadata + [
            'tags' => ['type' => 'array', 'maxItems' => 8, 'items' => $text(24)],
            'primary' => $text(7) + ['pattern' => '^#[0-9a-fA-F]{6}$'],
        ];
        $tool = static fn(string $scope, string $description, array $properties, ?array $required = null): array => [
            'scope' => $scope, 'description' => $description, 'inputSchema' => $object($properties, $required ?? array_keys($properties)),
        ];
        // A paired Studio never gets the general file editor, even though
        // creating its reviewed listing requires create and publish scopes.
        if (AgentAccess::studioGrant($session)) {
            $version['expectedVersion']['maximum'] = 0;
            return ['publish_version' => $tool('publish', 'Request owner review of this Studio draft. Repeat only after approval.',
                $version + ['digest' => $hex])];
        }
        return [
            'list_apps' => $tool('read', 'List authorised local apps with current version and listing revision. Follow nextOffset.', $offset, []),
            'list_files' => $tool('read', 'List public bundle files. Set draft to inspect this session’s draft. Follow nextOffset.', $read, ['slug']),
            'read_file' => $tool('read', 'Read one file as UTF-8 text or base64. Offset and nextOffset are byte positions.', $read + ['path' => $path], ['slug', 'path']),
            'edit_files' => $tool('draft', 'Stage additions, replacements or removals atomically. Edits accumulate. replaceDraft starts again from the live bundle.', $version + $files + ['replaceDraft' => ['type' => 'boolean']], ['slug', 'expectedVersion', 'files']),
            'create_app' => $tool('create', 'Stage a new browser app under an unused slug. Include a valid SoftN bundle or index.html. Publish separately with expectedVersion 0.', $target + $metadata + $files, ['slug', 'name', 'files']),
            'review_changes' => $tool('draft', 'Review the staged diff and digest. Use Git for Git-managed apps.', $target),
            'publish_version' => $tool('publish', 'Publish this draft digest. If approvalRequired, ask the owner to review and retry identical arguments with a fresh request ID.', $version + ['digest' => $hex, 'notes' => $text(400)], ['slug', 'expectedVersion', 'digest']),
            'update_listing' => $tool('listing', 'Update only the specified listing fields using the revision from list_apps.', $listing + ['fields' => $object($fields, []) + ['minProperties' => 1]]),
            'set_thumbnail' => $tool('listing', 'Set a validated PNG, JPEG, GIF or WebP thumbnail from raw base64.', $listing + ['base64' => $text(262144)]),
            'unpublish_app' => $tool('unpublish', 'Hide the listing, keeping files, versions and saved data.', $listing),
            'restore_app' => $tool('unpublish', 'Restore a hidden listing.', $listing),
        ];
    }

    private static function validate(mixed $value, array $schema): void
    {
        $valid = match ($schema['type']) {
            'object' => is_array($value) && count($value) >= ($schema['minProperties'] ?? 0)
                && !array_diff_key($value, $schema['properties']) && !array_diff($schema['required'], array_keys($value)),
            'array' => is_array($value) && array_is_list($value)
                && count($value) >= ($schema['minItems'] ?? 0) && count($value) <= $schema['maxItems'],
            'string' => is_string($value) && mb_check_encoding($value, 'UTF-8')
                && mb_strlen($value) >= ($schema['minLength'] ?? 0) && mb_strlen($value) <= $schema['maxLength']
                && (!isset($schema['pattern']) || preg_match('/' . $schema['pattern'] . '/D', $value) === 1),
            'integer' => is_int($value) && $value >= $schema['minimum'] && $value <= ($schema['maximum'] ?? PHP_INT_MAX),
            'boolean' => is_bool($value) && (!isset($schema['enum']) || in_array($value, $schema['enum'], true)),
        };
        if (!$valid) throw new ApiError(400, 'Arguments do not match the tool schema.');
        if (is_array($value)) {
            foreach ($value as $key => $child) self::validate($child, $schema['items'] ?? $schema['properties'][$key]);
        }
    }

    private static function directory(string $id): string
    {
        if (!preg_match('/^[a-f0-9]{16,128}$/D', $id)) throw new ApiError(403, 'Invalid editing session.');
        return AgentAccess::directory() . '/draft-' . $id;
    }

    public static function cleanup(string $id): void
    {
        $dir = self::directory($id);
        if (is_link($dir) || !is_dir($dir)) return;
        foreach (@scandir($dir) ?: [] as $name) {
            if ($name !== '.' && $name !== '..') @unlink("$dir/$name");
        }
        @rmdir($dir);
    }

    private static function digest(array $data): string
    {
        return hash('sha256', json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR));
    }

    private static function allowed(array $session, string $slug): bool
    {
        return $session['apps'] === '*' || in_array($slug, $session['apps'], true);
    }

    /** Deliberately check stored policy, even if hosting is disabled today. */
    public static function eligible(array $row): bool
    {
        return !Apps::isTrusted($row) && Apps::playUrl($row) === null
            && ($row['hosting'] ?? 'browser') === 'browser'
            && empty($row['withhold_backend']) && empty($row['backend_url']);
    }

    /** Explicit allowlist. No credentials, filesystem paths, private records or statistics. */
    private static function listing(array $row): array
    {
        $slug = (string) $row['slug'];
        $v = Apps::version($slug);
        $app = [
            'slug' => $slug, 'name' => $row['name'], 'version' => (int) $v['version'], 'sha256' => $v['sha256'],
            'description' => $row['description'], 'author' => $row['author'],
            'category' => $row['category'], 'subcategory' => $row['subcategory'],
            'tags' => Text::tags($row['tags']), 'primary' => $row['primary_color'], 'hidden' => (bool) $row['hidden'],
            'git' => isset($row['pushed']) || isset($v['commit']), 'url' => "/app/$slug",
        ];
        $app['revision'] = self::digest([$app, $row['updated_at'], $row['thumb'], $row['thumb_revision'] ?? null]);
        return $app;
    }

    private static function listings(array $session, int $offset): array
    {
        $start = $offset;
        $rows = Catalog::all();
        ksort($rows, SORT_STRING);
        $apps = [];
        foreach ($rows as $slug => $row) {
            if (!self::allowed($session, (string) $slug) || !self::eligible($row)) continue;
            if ($offset-- > 0) continue;
            if (count($apps) === 20) return ['apps' => $apps, 'nextOffset' => $start + 20];
            $apps[] = self::listing($row);
        }
        return ['apps' => $apps];
    }

    /** Mirror Apps::uniqueSlug's admission test. Automatic suffixes cannot be authorised. */
    private static function available(array $fields): void
    {
        $slug = $fields['slug'];
        [$cat, $sub] = Categories::resolvePair(
            Text::clean($fields['category'] ?? '', 80),
            Text::clean($fields['subcategory'] ?? '', 40)
        );
        if (Apps::slugOf($slug) !== $slug || isset(Catalog::all()[$slug]) || Catalog::hasFolder($slug)
            || isset(Catalog::retiredSlugs()[$slug]) || !Catalog::roomFor($slug, $cat, $sub, Categories::subcategorySlugs($cat))) {
            throw new ApiError(409, 'Choose an unused canonical slug of at most 48 characters.');
        }
    }

    private static function bundle(array $app): string
    {
        $slug = $app['slug'];
        $file = Apps::version($slug)['file'];
        if (!preg_match('/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.softn$/D', $file)) throw new ApiError(409, 'Invalid catalogue entry.');
        $path = Catalog::path($slug) . '/' . $file;
        self::verify($path, $app['sha256']);
        return $path;
    }

    private static function verify(string $path, string $sha): void
    {
        if (!is_file($path) || is_link($path) || !hash_equals($sha, (string) @hash_file('sha256', $path))) {
            throw new ApiError(409, 'Bundle missing or changed. Refresh the app before editing.');
        }
    }

    private static function draftPath(array $session, array $draft): string
    {
        $path = self::directory($session['id']) . '/' . $draft['digest'] . '.zip';
        self::verify($path, $draft['sha256']);
        if (filesize($path) !== $draft['size'] || $draft['size'] > Limits::bundle()) throw new ApiError(409, 'Draft size changed.');
        return $path;
    }

    /** For the authenticated owner only, while the grants lock is held.
     * The caller sends this as an attachment, never as active site content. */
    public static function download(array $session, string $digest): string
    {
        AgentAccess::checkLive($session);
        $pending = $session['pending'][$digest] ?? null;
        if (!$pending || $pending['operation'] !== 'publish_version' || !in_array('publish', $session['scopes'], true)) {
            throw new ApiError(409, 'No pending publication for this digest.');
        }
        $slug = $pending['slug'];
        $draft = $session['drafts'][$slug] ?? null;
        if (!$draft || $draft['version'] !== $pending['version'] || $draft['digest'] !== $pending['draftDigest']
            || !hash_equals($digest, self::digest([$session['id'], $slug, $draft['version'], $draft['revision'],
                'publish_version', [$draft['digest'], $pending['notes']]]))) {
            throw new ApiError(409, 'The draft has changed.');
        }
        if ($draft['version'] === 0) {
            if (!in_array('create', $session['scopes'], true)) throw new ApiError(403, 'Creation not granted.');
            self::available($draft['listing']);
        } else {
            if (!self::allowed($session, $slug)) throw new ApiError(403, 'App not granted.');
            $row = Apps::row($slug, true);
            if (!self::eligible($row)) throw new ApiError(403, 'Protected listing.');
            $app = self::listing($row);
            if ($app['git'] || $app['revision'] !== $draft['revision']) throw new ApiError(409, 'Stale draft.');
            self::bundle($app);
        }
        $path = self::draftPath($session, $draft);
        AgentAccess::checkLive($session);
        return $path;
    }

    public static function call(string $name, array $args, array &$session, #[SensitiveParameter] string $token = ''): array
    {
        $tool = self::tools($session)[$name] ?? null;
        if (!$tool || !in_array($tool['scope'], $session['scopes'], true)) throw new ApiError(403, 'Tool not granted.');
        self::validate($args, $tool['inputSchema']);
        AgentAccess::checkLive($session);
        if ($name === 'list_apps') return self::listings($session, $args['offset'] ?? 0);
        $slug = $args['slug'];
        $draft = $session['drafts'][$slug] ?? null;
        if (AgentAccess::studioGrant($session) && (!$draft || $draft['version'] !== 0 || $session['autonomous']))
            throw new ApiError(403, 'Only the staged new project can be submitted for review.');
        $creating = $name === 'create_app';
        $new = $creating || ($draft !== null && $draft['version'] === 0);
        if ($creating && $draft !== null) throw new ApiError(409, 'A draft already exists. Use edit_files instead.');
        if ($new) {
            if (!in_array('create', $session['scopes'], true)) throw new ApiError(403, 'Creation not granted.');
            $fields = $creating ? array_diff_key($args, ['files' => true]) : $draft['listing'];
            if (Text::clean($fields['name'], 64) === '') throw new ApiError(400, 'An app name is required.');
            self::available($fields);
            $app = ['slug' => $slug, 'version' => 0, 'revision' => self::digest($fields), 'git' => false];
            $live = null;
        } else {
            if (!self::allowed($session, $slug)) throw new ApiError(403, 'App not granted.');
            $row = Apps::row($slug, true);
            if (!self::eligible($row)) throw new ApiError(403, 'This listing is protected from delegated editing.');
            $app = self::listing($row);
            $live = self::bundle($app);
            $fields = [];
        }
        if (isset($args['expectedVersion']) && $args['expectedVersion'] !== $app['version']
            || isset($args['revision']) && $args['revision'] !== $app['revision']) {
            throw new ApiError(409, 'Listing or version changed. Refresh the app before editing.');
        }
        $credentials = ['agent' => $token];
        $reading = $name === 'list_files' || $name === 'read_file';
        if ($reading && empty($args['draft'])) {
            if (!$live) throw new ApiError(404, 'Use draft:true to read this unpublished app.');
            // Folder imports need not have gone through upload screening.
            // Scan before serving even a partial page, then cache just the
            // checked digest. bundle() still hashes the file on every read.
            $checked = $session['inspected'] ?? [];
            if (!in_array($app['sha256'], $checked, true)) {
                self::inspect($live, $credentials);
                $session['inspected'] = array_slice([...$checked, $app['sha256']], -16);
            }
            return self::read($live, $app, $args);
        }
        if (in_array($name, ['update_listing', 'set_thumbnail', 'unpublish_app', 'restore_app'], true)) {
            if ($new) throw new ApiError(409, 'Publish the app first.');
            return self::changeListing($name, $args, $app, $session, $credentials);
        }
        if ($draft && $draft['revision'] !== $app['revision'] && empty($args['replaceDraft'])) {
            throw new ApiError(409, 'Stale draft. Refresh the app and use edit_files with replaceDraft:true.');
        }
        $previous = $draft && empty($args['replaceDraft']) ? self::draftPath($session, $draft) : null;
        if ($creating || $name === 'edit_files') {
            if (!$new && !in_array('read', $session['scopes'], true)) throw new ApiError(403, 'Editing requires read access.');
            return self::stage($args, $app, $fields, $live, $previous, $session, $credentials);
        }
        if (!$previous) throw new ApiError(404, 'This session has no draft for the app.');
        if ($reading) return self::read($previous, $draft, $args);
        if ($name === 'review_changes') return self::review($draft, $live, $previous, $credentials);
        if ($name !== 'publish_version') throw new ApiError(403, 'Unknown operation.');
        if ($app['git']) throw new ApiError(409, 'Git-managed app. Apply the reviewed patch to the source repository and use git push.');
        if (!hash_equals($draft['digest'], $args['digest'])) throw new ApiError(409, 'Draft changed. Review the current digest.');
        return self::publish($args, $draft, $live, $previous, $session, $credentials);
    }

    private static function path(string $path): string
    {
        if ($path === '' || strlen($path) > 240 || Bundle::unsafeName($path) || Secrets::named($path) !== null
            || preg_match('#(?:^|/)private(?:/|$)|\.(?:db|sqlite|sqlite3)-(?:wal|shm|journal)$#i', $path)
            || preg_match('/[\p{C}:%?#]|(?:^|\/)[ .]|[. ](?:$|\/)|\/$/u', $path) !== 0
            || (class_exists('Normalizer') ? !Normalizer::isNormalized($path) : preg_match('/\p{M}/u', $path))) {
            throw new ApiError(400, 'Unsafe, protected or ambiguous bundle path.');
        }
        return mb_convert_case($path, MB_CASE_FOLD, 'UTF-8');
    }

    /** Reject duplicate, case-aliased and file-as-directory names before using libzip's name lookup. */
    private static function entries(ZipArchive $zip): array
    {
        $files = $seen = [];
        if ($zip->numFiles > Bundle::MAX_ENTRIES) throw new ApiError(413, 'Too many entries.');
        for ($i = 0; $i < $zip->numFiles; $i++) {
            $stat = $zip->statIndex($i);
            if (!$stat || !$zip->getExternalAttributesIndex($i, $os, $attr)) throw new ApiError(400, 'Unreadable bundle entry.');
            $directory = str_ends_with($stat['name'], '/');
            $path = $directory ? substr($stat['name'], 0, -1) : $stat['name'];
            $type = ($attr >> 16) & 0170000;
            if ($type !== 0 && $type !== ($directory ? 0040000 : 0100000)) throw new ApiError(400, 'Links and special files are forbidden.');
            $key = self::path($path);
            if (isset($seen[$key])) throw new ApiError(400, 'Duplicate or ambiguous bundle path.');
            $seen[$key] = $directory;
            if (!$directory) $files[$path] = ['path' => $path, 'size' => $stat['size']] + Bundle::classifySourceEntry($path);
        }
        foreach ($seen as $key => $_) {
            $key = (string) $key;
            while (($pos = strrpos($key, '/')) !== false) {
                $key = substr($key, 0, $pos);
                if (isset($seen[$key]) && !$seen[$key]) throw new ApiError(400, 'File conflicts with directory.');
            }
        }
        ksort($files, SORT_STRING);
        return $files;
    }

    private static function open(string $path): ZipArchive
    {
        $zip = new ZipArchive();
        if ($zip->open($path, ZipArchive::RDONLY) !== true) throw new ApiError(409, 'Cannot open the bundle.');
        return $zip;
    }

    /** Apps checks these again at commit. Never show a key in a draft diff or listing change. */
    public static function refuseKeys(array $matches): void
    {
        if (!$matches) return;
        $keys = [];
        foreach (Catalog::all() as $row) {
            if (!empty($row['edit_key_hash'])) $keys[strtolower($row['edit_key_hash'])] = true;
        }
        foreach ($matches as $bytes) {
            for ($i = 0; $i < strlen($bytes); $i += 32) {
                if (isset($keys[bin2hex(substr($bytes, $i, 32))])) throw new ApiError(400, 'Remove directory credentials before editing.');
            }
        }
    }

    private static function checkText(string $bytes, array $credentials): void
    {
        $secrets = new Secrets($credentials);
        try {
            $secrets->open('content');
            $secrets->feed($bytes);
            $secrets->close();
        } catch (SecretFound) {
            throw new ApiError(400, 'Remove private credentials before editing.');
        }
        self::refuseKeys($secrets->keyLike());
    }

    private static function inspect(string $path, array $credentials): array
    {
        if (filesize($path) > Limits::bundle()) throw new ApiError(413, 'Bundle exceeds the directory upload limit.');
        $info = Bundle::inspectUpload($path, $credentials);
        self::refuseKeys($info['keyLike']);
        return $info;
    }

    private static function read(string $path, array $app, array $args): array
    {
        $offset = $args['offset'] ?? 0;
        $result = array_intersect_key($app, array_flip(['slug', 'version', 'revision', 'digest', 'sha256']));
        $zip = self::open($path);
        try {
            $files = self::entries($zip);
            if (!isset($args['path'])) {
                $result['files'] = array_values(array_slice($files, $offset, 64));
                if (count($files) > $offset + 64) $result['nextOffset'] = $offset + 64;
                return $result;
            }
            $name = $args['path'];
            self::path($name);
            $file = $files[$name] ?? throw new ApiError(404, 'File not found.');
            if ($offset > $file['size']) throw new ApiError(400, 'Offset past end of file.');
            $stream = $zip->getStream($name);
            if (!$stream) throw new ApiError(409, 'Cannot read file.');
            // Compressed entries need not be seekable. Bound memory even for a late page.
            try {
                for ($left = $offset; $left > 0; $left -= strlen($chunk)) {
                    $chunk = fread($stream, min(65536, $left));
                    if ($chunk === false || $chunk === '') throw new ApiError(409, 'Incomplete file.');
                }
                $size = min(self::READ_BYTES, $file['size'] - $offset);
                $bytes = stream_get_contents($stream, $size);
                if (!is_string($bytes) || strlen($bytes) !== $size) throw new ApiError(409, 'Incomplete file.');
            } finally {
                fclose($stream);
            }
            $text = $file['kind'] === 'text' || $file['mime'] === 'image/svg+xml';
            if ($text && $offset + $size < $file['size'] && !mb_check_encoding($bytes, 'UTF-8')) {
                // A UTF-8 code point may straddle the end of a page. Keep
                // partial bytes for the next page rather than losing them.
                for ($n = 1; $n <= 3; $n++) {
                    if (mb_check_encoding(substr($bytes, 0, -$n), 'UTF-8')) {
                        $bytes = substr($bytes, 0, -$n);
                        $size -= $n;
                        break;
                    }
                }
            }
            if ($text && !str_contains($bytes, "\0") && mb_check_encoding($bytes, 'UTF-8')) {
                $result['text'] = $bytes;
            } else {
                $result['base64'] = base64_encode($bytes);
            }
            if ($offset + $size < $file['size']) $result['nextOffset'] = $offset + $size;
            return $result + $file;
        } finally {
            $zip->close();
        }
    }

    private static function decode(string $encoded): string
    {
        $bytes = base64_decode($encoded, true);
        if ($bytes === false || base64_encode($bytes) !== $encoded) throw new ApiError(400, 'Use canonical base64 without a data URL prefix.');
        return $bytes;
    }

    /** Work on a private copy. No archive entries are extracted or used as filesystem paths. */
    private static function patch(string $dest, ?string $source, array $files): array
    {
        if ($source && !copy($source, $dest)) throw new ApiError(503, 'Cannot copy draft.');
        $zip = new ZipArchive();
        if ($zip->open($dest, $source ? 0 : ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) throw new ApiError(503, 'Cannot open draft.');
        $changes = [];
        try {
            $entries = self::entries($zip);
            foreach ($files as $file) {
                $path = $file['path'];
                $key = self::path($path);
                if (isset($changes[$key]) || count($file) !== 2) throw new ApiError(400, 'Supply one change per path and one of text, base64 or remove:true.');
                $changes[$key] = $path;
                if (isset($file['remove'])) {
                    if (!isset($entries[$path]) || !$zip->deleteName($path)) throw new ApiError(400, 'Cannot remove a missing file.');
                } else {
                    $bytes = $file['text'] ?? self::decode($file['base64']);
                    if (!$zip->addFromString($path, $bytes)) throw new ApiError(503, 'Cannot stage file.');
                }
            }
        } finally {
            if (!$zip->close()) throw new ApiError(503, 'Cannot save draft.');
        }
        clearstatcache(true, $dest);
        if (!is_file($dest)) throw new ApiError(400, 'Cannot remove all files.');
        return array_values($changes);
    }

    /** Studio sends the archive it tested. Preserve its bytes through
     * inspection, owner download and publication. */
    public static function stageStudio(string $path, array $listing, array &$session, #[SensitiveParameter] string $token): array
    {
        if (!AgentAccess::studioGrant($session) || $session['autonomous']
            || array_diff(['create', 'publish'], $session['scopes'])) throw new ApiError(403, 'Studio submission not granted.');
        AgentAccess::checkLive($session);
        $schema = self::tools()['create_app']['inputSchema'];
        $schema['required'] = ['slug', 'name'];
        if ($session['purpose'] === 'studio-app') $schema['required'][] = 'category';
        $schema['properties'] = array_intersect_key($schema['properties'], array_flip([...$schema['required'], 'author', 'description']));
        self::validate($listing, $schema);
        if (Text::clean($listing['name'], 64) === '') throw new ApiError(400, 'A project name is required.');
        $listing['category'] ??= 'games';
        ksort($listing);
        $revision = self::digest($listing);
        // Repeated delivery cannot replace a pending or rejected project, or
        // create another listing once the original draft has been published.
        if (isset($session['studioDraft'])) {
            $receipt = $session['studioDraft'];
            if ($receipt['revision'] !== $revision || $receipt['sha256'] !== hash_file('sha256', $path))
                throw new ApiError(409, 'This grant is already bound to one project and listing.');
            return $receipt + ['replayed' => true];
        }
        self::available($listing);
        $app = ['slug' => $listing['slug'], 'version' => 0, 'revision' => $revision, 'git' => false];
        $review = self::stage([], $app, $listing, null, null, $session, ['agent' => $token], $path);
        return $session['studioDraft'] = array_intersect_key($review, array_flip(['slug', 'digest', 'sha256', 'revision']));
    }

    /** This constrains the shape of the export. The owner must still
     * review the scripts in the exact untrusted bundle. */
    private static function studioFiles(string $path, string $name): array
    {
        $zip = self::open($path);
        try {
            $files = self::entries($zip);
            $expected = ['game.js', 'index.html', 'main.js', 'manifest.json', 'scene.json', 'sdk.js', 'studio-render.json'];
            if (isset($files['cover.jpg'])) array_unshift($expected, 'cover.jpg');
            if (array_keys($files) !== $expected || $zip->numFiles !== count($files) || min(array_column($files, 'size')) === 0)
                throw new ApiError(400, 'Submit a single Game Studio scene without extra files.');
            if (array_sum(array_column($files, 'size')) > 8 * 1024 * 1024)
                throw new ApiError(413, 'The game expands to more than 8 MiB.');
            $scene = json_decode(Bundle::readEntryBounded($zip, $zip->locateName('scene.json'), 512 * 1024) ?? '', true, 32);
            if (($scene['version'] ?? null) !== 1 || ($scene['name'] ?? null) !== $name || ($scene['agent'] ?? null) !== true
                || !is_array($scene['nodes'] ?? null) || !array_is_list($scene['nodes']) || !$scene['nodes'])
                throw new ApiError(400, 'Expected an agent-enabled scene matching the game name.');
            return $expected;
        } finally {
            $zip->close();
        }
    }

    private static function studioManifest(array $info, string $name, bool $cover, bool $backend = false): void
    {
        $manifest = $info['manifest'];
        $agent = $manifest['agent'] ?? null;
        $allowed = ['name', 'version', 'engine', 'main', 'theme', 'thumbnail', 'agent'];
        if ($backend) array_push($allowed, 'backend', 'databases');
        if (($manifest['name'] ?? null) !== $name || ($manifest['engine'] ?? null) !== 2 || ($manifest['main'] ?? null) !== 'index.html'
            || array_diff(array_keys($manifest), $allowed)
            || ($manifest['thumbnail'] ?? null) !== ($cover ? 'cover.jpg' : null)
            || ($cover && ($info['thumbnail'][1] ?? null) !== 'image/jpeg') || $info['capabilities'] || (!$backend && $info['backendRuntime']))
            throw new ApiError(400, 'Expected a Game Studio export matching this listing and grant.');
        if (!is_array($agent) || array_diff(array_keys($agent), ['version', 'mode', 'scopes', 'actions', 'fields'], $backend ? ['backend'] : [])
            || ($agent['version'] ?? null) !== 1 || ($agent['mode'] ?? null) !== 'headless'
            || ($agent['scopes'] ?? null) !== ['observe', 'act', 'simulate', 'reset'] || ($agent['actions'] ?? null) !== ['game.interact']
            || !is_array($agent['fields'] ?? null) || !array_is_list($agent['fields']) || count($agent['fields']) > 100
            || !in_array('terminal', $agent['fields'], true))
            throw new ApiError(400, 'Expected the headless Game Studio agent declaration.');
        self::agentIds($agent['fields']);
    }

    private static function stage(array $args, array $app, array $listing, ?string $live, ?string $previous, array &$session,
        array $credentials, ?string $studio = null): array
    {
        $slug = $app['slug'];
        $other = $session['drafts'] ?? [];
        unset($other[$slug]);
        if (count($other) >= self::MAX_DRAFTS) throw new ApiError(413, 'Too many open drafts.');
        if ($listing) self::checkText(json_encode($listing, JSON_THROW_ON_ERROR), $credentials);
        $source = $studio ?? $previous ?? $live;
        $dir = self::directory($session['id']);
        if (is_link($dir) || !is_dir($dir) && !@mkdir($dir, 0700)) throw new ApiError(503, 'Cannot open draft directory.');
        Config::requireRoom(2 * ($source ? filesize($source) : 0) + 1024 * 1024, $dir);
        $tmp = $dir . '/' . bin2hex(random_bytes(16)) . '.tmp';
        $old = $session['drafts'][$slug] ?? null;
        try {
            if ($studio !== null) {
                if (!copy($studio, $tmp)) throw new ApiError(503, 'Cannot copy the Studio draft.');
                if (AgentAccess::projectGrant($session)) {
                    [$changed, $info] = self::inspectProject($tmp, $listing, $session['purpose'], $credentials);
                } else {
                    $changed = self::studioFiles($tmp, $listing['name']);
                    $info = self::inspect($tmp, $credentials);
                    self::studioManifest($info, $listing['name'], in_array('cover.jpg', $changed, true));
                }
            } else {
                $changed = self::patch($tmp, $source, $args['files']);
            }
            if ($previous) $changed = array_values(array_unique(array_merge($old['changed'], $changed)));
            if (count($changed) > self::MAX_CHANGES) throw new ApiError(413, 'Too many changed files in the draft.');
            sort($changed, SORT_STRING);
            $info ??= self::inspect($tmp, $credentials);
            // One large existing app may be edited in place. All additional
            // draft copies together have a 16 MiB budget, including new apps.
            $size = $info['size'];
            $base = $live ? min($size, filesize($live)) : 0;
            $largest = max([$base, ...array_column($other, 'base')]);
            if (array_sum(array_column($other, 'size')) + $size > self::DRAFT_BYTES + $largest) throw new ApiError(413, 'Draft storage limit exceeded.');
            $draft = [
                'slug' => $slug, 'version' => $app['version'], 'revision' => $app['revision'],
                'listing' => $listing, 'sha256' => $info['sha256'], 'size' => $size,
                'base' => $base, 'changed' => $changed, 'git' => $app['git'],
            ];
            $digest = self::digest([$session['id'], $draft]);
            $draft['digest'] = $digest;
            $review = self::review($draft, $live, $tmp, $credentials, $info);
            AgentAccess::checkLive($session);
            if (!rename($tmp, "$dir/$digest.zip")) throw new ApiError(503, 'Cannot save draft.');
            if ($old && $old['digest'] !== $digest) @unlink($dir . '/' . $old['digest'] . '.zip');
            $session['drafts'][$slug] = $draft;
            self::forget($session, $slug, 'publish_version');
            return $review;
        } finally {
            if (is_file($tmp)) @unlink($tmp);
        }
    }

    /** Hash large files incrementally. Keep only reviewable UTF-8 in memory. */
    private static function material(?ZipArchive $zip, string $path): ?array
    {
        if (!$zip || ($index = $zip->locateName($path)) === false) return null;
        $stream = $zip->getStream($path);
        if (!$stream) throw new ApiError(409, 'Cannot compare draft file.');
        $hash = hash_init('sha256');
        try {
            $size = hash_update_stream($hash, $stream);
        } finally {
            fclose($stream);
        }
        if ($size !== $zip->statIndex($index)['size']) throw new ApiError(409, 'Incomplete draft file.');
        $text = $size <= 262144 ? Bundle::readEntryBounded($zip, $index, 262144) : null;
        if ($text !== null && (!mb_check_encoding($text, 'UTF-8') || str_contains($text, "\0") || substr_count($text, "\n") > 8192)) $text = null;
        return ['sha256' => hash_final($hash), 'size' => $size, 'text' => $text];
    }

    /** A single unified hunk spanning all changes with three lines of context. */
    private static function diff(string $path, ?array $before, ?array $after): string
    {
        $out = '--- ' . ($before ? "a/$path" : '/dev/null') . "\n+++ " . ($after ? "b/$path" : '/dev/null') . "\n";
        if (($before && $before['text'] === null) || ($after && $after['text'] === null)) {
            foreach (['-' => $before, '+' => $after] as $sign => $file) {
                if ($file) $out .= "{$sign}[large or binary] " . $file['size'] . ' bytes, SHA-256 ' . $file['sha256'] . "\n";
            }
            return $out;
        }
        $lines = static fn(?array $file): array => preg_split('/(?<=\n)/', $file['text'] ?? '', -1, PREG_SPLIT_NO_EMPTY);
        $a = $lines($before);
        $b = $lines($after);
        $n = count($a);
        $m = count($b);
        $lo = 0;
        while ($lo < min($n, $m) && $a[$lo] === $b[$lo]) $lo++;
        $tail = 0;
        while ($tail < min($n, $m) - $lo && $a[$n - $tail - 1] === $b[$m - $tail - 1]) $tail++;
        $from = max(0, $lo - 3);
        $skip = max(0, $tail - 3);
        $out .= sprintf("@@ -%d,%d +%d,%d @@\n", $n ? $from + 1 : 0, $n - $skip - $from, $m ? $from + 1 : 0, $m - $skip - $from);
        foreach ([[' ', $a, $from, $lo], ['-', $a, $lo, $n - $tail], ['+', $b, $lo, $m - $tail], [' ', $b, $m - $tail, $m - $skip]] as [$sign, $lines, $start, $end]) {
            for ($i = $start; $i < $end; $i++) {
                $out .= $sign . $lines[$i];
                if (!str_ends_with($lines[$i], "\n")) $out .= "\n\\ No newline at end of file\n";
            }
        }
        return $out;
    }

    private static function review(array $draft, ?string $live, string $path, array $credentials, ?array $info = null): array
    {
        $info ??= self::inspect($path, $credentials);
        $original = $live ? self::inspect($live, $credentials) : null;
        $before = $live ? self::open($live) : null;
        $after = self::open($path);
        $diff = '';
        $attention = $warnings = [];
        if ($draft['listing']) $diff = "New listing\n" . self::json($draft['listing']) . "\n";
        if (($original['capabilities'] ?? []) !== $info['capabilities']
            || ($original['manifest']['permissions'] ?? null) !== ($info['manifest']['permissions'] ?? null)
            || ($original['manifest']['agent'] ?? null) !== ($info['manifest']['agent'] ?? null)) {
            $attention[] = 'Permissions or agent access changed';
        }
        // Backend entry points may import helpers anywhere in a browser bundle.
        foreach (['backend', 'server', 'databases', 'ssrEntry', 'backendRouting'] as $key) {
            if (isset($original['manifest'][$key]) || isset($info['manifest'][$key])) $attention[] = 'Bundle includes or changes a backend';
        }
        try {
            self::entries($after);
            if ($before) self::entries($before);
            $changes = [];
            foreach ($draft['changed'] as $name) {
                $a = self::material($before, $name);
                $b = self::material($after, $name);
                if (($a['sha256'] ?? null) === ($b['sha256'] ?? null)) continue;
                $changes[] = $name;
                if (preg_match('#(?:^|/)permission\.json$#i', $name)) $attention[] = 'Permission declaration changed';
                if (preg_match('#(?:^|/)(?:backend|server|db|database|migrations)(?:/|$)|\.(?:db|sqlite|sqlite3|sql)$#i', $name)) $attention[] = 'Backend files changed';
                if (($a && $a['text'] === null) || ($b && $b['text'] === null)) $warnings[] = 'Large or binary files are represented by size and SHA-256 only.';
                if (strlen($diff) <= self::DIFF_BYTES) $diff .= self::diff($name, $a, $b);
            }
        } finally {
            $before?->close();
            $after->close();
        }
        if (!$changes) throw new ApiError(409, 'No file changes to review.');
        $attention = array_values(array_unique($attention));
        if ($attention) $diff = implode("\n", $attention) . "\n" . $diff;
        $truncated = strlen($diff) > self::DIFF_BYTES;
        if ($truncated) {
            $diff = mb_strcut($diff, 0, self::DIFF_BYTES, 'UTF-8') . "\n[Diff truncated. Use read_file with draft:true to inspect the changes.]\n";
            $warnings[] = 'The full diff does not fit. Inspect the remaining changes before approval.';
        }
        return array_intersect_key($draft, array_flip(['slug', 'version', 'digest', 'revision', 'git', 'sha256'])) + [
            'diff' => $diff, 'truncated' => $truncated, 'files' => $changes, 'reviewReasons' => $attention,
            'warnings' => array_values(array_unique($warnings)), 'capabilities' => $info['capabilities'], 'publishable' => !$draft['git'],
            'thumbnailChanged' => ($original['thumbnail'] ?? null) !== $info['thumbnail'],
        ];
    }

    private static function json(array $value): string
    {
        return json_encode($value, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
    }

    /** Changing a draft or live listing retires its old approvals. */
    private static function forget(array &$session, string $slug, ?string $operation = null): void
    {
        foreach ($session['proposals'][$slug] ?? [] as $hash => $name) {
            if ($operation !== null && $operation !== $name) continue;
            unset($session['pending'][$hash], $session['proposals'][$slug][$hash]);
            $session['approved'] = array_values(array_diff($session['approved'], [$hash]));
        }
        if (empty($session['proposals'][$slug])) unset($session['proposals'][$slug]);
    }

    /** The operation digest also binds the base listing and notes, not just bundle bytes. */
    private static function approval(array &$session, string $name, array $app, array $payload, string $diff, bool $force = false, array $warnings = [], ?array $image = null): ?array
    {
        $slug = $app['slug'];
        $version = $app['version'];
        $digest = self::digest([$session['id'], $slug, $version, $app['revision'], $name, $payload]);
        if (in_array($digest, $session['rejected'] ?? [], true)) throw new ApiError(409, 'The owner declined this change.');
        if ((!$force && $session['autonomous'] === true) || in_array($digest, $session['approved'], true)) return null;
        // A source file is untrusted. Expose invisible direction overrides
        // and control characters instead of letting them rearrange review text.
        $diff = preg_replace_callback('/(?![\n\t\r])[\p{Cc}\p{Cf}]/u', static fn($m) => trim(json_encode($m[0]), '"'), $diff);
        if ($diff === null) throw new ApiError(400, 'Invalid review text.');
        $proposal = ['operation' => $name, 'slug' => $slug, 'version' => $version, 'digest' => $digest, 'diff' => $diff];
        if ($name === 'publish_version') [$proposal['draftDigest'], $proposal['notes']] = $payload;
        if ($image && in_array($image[1], ['image/png', 'image/jpeg', 'image/webp', 'image/gif'], true)) {
            if (strlen($image[0]) <= 48 * 1024) $proposal['thumbnail'] = 'data:' . $image[1] . ';base64,' . base64_encode($image[0]);
            else $warnings[] = 'Thumbnail exceeds the inline preview limit. Verify the image against its SHA-256.';
        }
        if ($warnings) $proposal['warnings'] = $warnings;
        $pending = $session['pending'];
        $pending[$digest] = $proposal;
        if (count($pending) > 8 || strlen(self::json($pending)) > 131072) throw new ApiError(429, 'Review the pending proposals before adding more.');
        $session['pending'] = $pending;
        $session['proposals'][$slug][$digest] = $name;
        return [
            'approvalRequired' => true, 'operation' => $name, 'slug' => $slug, 'version' => $version, 'digest' => $digest,
            'message' => 'Ask the owner to approve this operation, then repeat the same arguments with a fresh request ID.',
        ];
    }

    private static function result(string $slug, array &$session): array
    {
        self::forget($session, $slug);
        $app = self::listing(Apps::row($slug, true));
        return ['app' => $app] + array_intersect_key($app, array_flip(['slug', 'version', 'revision', 'hidden', 'url']));
    }

    private static function publish(array $args, array $draft, ?string $live, string $path, array &$session, array $credentials): array
    {
        $slug = $draft['slug'];
        $notes = $args['notes'] ?? '';
        self::checkText($notes, $credentials);
        if (AgentAccess::projectGrant($session)) {
            [, $info] = self::inspectProject($path, $draft['listing'], $session['purpose'], $credentials);
        } else {
            $info = self::inspect($path, $credentials);
        }
        $review = self::review($draft, $live, $path, $credentials, $info);
        if (AgentAccess::projectGrant($session)) {
            $review['warnings'][] = 'Untrusted custom code. Download the exact draft and inspect every script and embedded level before approval. The server does not run or test this project.';
            if ($info['backendRuntime']) {
                $language = $info['backendRuntime'] === 'typescript' ? 'TypeScript' : 'JavaScript';
                $review['warnings'][] = "Untrusted local $language backend. Review its code and any SQLite schema. Normal users may save persistent data outside temporary agent sessions.";
            }
        }
        if (($session['purpose'] ?? null) === 'studio')
            $review['warnings'][] = 'Game Studio submission. Inspect the scripts before approval. The server checks the format and cannot verify a playthrough.';
        $diff = "Bundle SHA-256 " . $info['sha256'] . "\nNotes: " . self::json([$notes]) . "\n";
        if ($live && !in_array('listing', $session['scopes'], true)) {
            // addVersion also refreshes listing artwork. Without that
            // separate grant, retain even an explicitly uploaded override.
            if ($info['thumbnail'] && $review['thumbnailChanged']) {
                throw new ApiError(403, 'Changing a listing thumbnail requires the listing grant.');
            }
            $info['thumbnail'] = $info['icon'] = null;
        }
        if ($info['thumbnail'] !== null) {
            $thumb = hash('sha256', $info['thumbnail'][0]);
            $diff .= "Thumbnail SHA-256 $thumb\n";
        }
        $proposal = self::approval($session, 'publish_version', $draft, [$draft['digest'], $notes], $diff . $review['diff'],
            (bool) $review['reviewReasons'], array_merge($review['reviewReasons'], $review['warnings']), $info['thumbnail']);
        if ($proposal) return $proposal + ['draftDigest' => $draft['digest'], 'reviewReasons' => $review['reviewReasons']];

        Config::requireRoom($info['size']);
        Db::rateLimit($live ? 'version' : 'publish', Config::publishKey(Request::fromGlobals()->ip));
        $warning = null;
        if ($live) {
            $current = self::listing(Apps::row($slug, true));
            if ($current['revision'] !== $draft['revision'] || $current['git']) throw new ApiError(409, 'Refresh this draft before publishing.');
            self::verify($live, $current['sha256']);
            AgentAccess::checkLive($session);
            Apps::addVersion($slug, $path, $notes, false, $info);
        } else {
            self::available($draft['listing']);
            AgentAccess::checkLive($session);
            // The edit key is intentionally discarded, never stored or handed to the agent.
            Apps::create($path, $draft['listing'] + ['notes' => $notes], 'api', null, $info, false);
            if ($session['apps'] !== '*' && !AgentAccess::studioGrant($session)) $session['apps'][] = $slug;
            if ($info['thumbnail']) {
                try {
                    Apps::setThumbnail($slug, $info['thumbnail']);
                } catch (Throwable) {
                    $warning = 'Published successfully but the thumbnail could not be saved.';
                }
            }
        }
        unset($session['drafts'][$slug]);
        @unlink($path);
        $result = self::result($slug, $session) + ['published' => true, 'digest' => $draft['digest']];
        if ($warning) $result['warning'] = $warning;
        return $result;
    }

    private static function changeListing(string $name, array $args, array $app, array &$session, array $credentials): array
    {
        $slug = $app['slug'];
        $image = null;
        if ($name === 'set_thumbnail') {
            $bytes = self::decode($args['base64']);
            if (strlen($bytes) > Limits::thumbnail()) throw new ApiError(413, 'Thumbnail too large.');
            $mime = Images::sniff($bytes);
            if (!$mime) throw new ApiError(400, 'Use a PNG, JPEG, WebP or GIF.');
            $header = @getimagesizefromstring($bytes);
            Images::checkBudget($header);
            self::checkText($bytes, $credentials);
            $image = [$bytes, $mime];
            $payload = ['mime' => $mime, 'width' => $header[0], 'height' => $header[1], 'sha256' => hash('sha256', $bytes)];
            $diff = "New thumbnail\n" . self::json($payload);
        } else {
            if ($name === 'update_listing') {
                $payload = $args['fields'];
                if (isset($payload['name']) && Text::clean($payload['name'], 64) === '') throw new ApiError(400, 'An app name is required.');
                self::checkText(self::json($payload), $credentials);
            } else {
                $payload = ['hidden' => $name === 'unpublish_app'];
                if ($app['hidden'] === $payload['hidden']) throw new ApiError(409, 'The listing already has this visibility.');
            }
            ksort($payload);
            $diff = "Before\n" . self::json(array_intersect_key($app, $payload)) . "\nAfter\n" . self::json($payload);
        }
        $proposal = self::approval($session, $name, $app, $payload, $diff, image: $image);
        if ($proposal) return $proposal;
        AgentAccess::checkLive($session);
        if ($image) {
            Config::requireRoom(strlen($image[0]));
            Apps::setThumbnail($slug, $image);
        } else {
            Apps::patch($slug, $payload, false);
        }
        return self::result($slug, $session);
    }
}
