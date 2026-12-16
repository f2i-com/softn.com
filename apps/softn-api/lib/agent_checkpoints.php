<?php
declare(strict_types=1);

/**
 * Called inside AgentAccess::locked(). A session may access one owner-selected
 * source history. Neither a session nor an uploaded bundle is stored here.
 * Publish the immutable snapshot before replacing the index, so readers always
 * see complete files. Virtual source names never become filesystem paths.
 */
final class AgentCheckpoints
{
    private const MODES = ['studio', 'studio-game', 'studio-app'];
    private const MAX_PROJECTS = 32;
    private const KEEP = 10;
    private const MAX_SOURCE = 16 * 1024 * 1024;
    private const MAX_STORAGE = 256 * 1024 * 1024;
    private const FILE_PATH = '#^[A-Za-z0-9_@-][A-Za-z0-9_@.-]*(?:/[A-Za-z0-9_@-][A-Za-z0-9_@.-]*){0,7}$#D';
    private const FORBIDDEN = '/^(?:constructor|prototype|__proto__|node_modules|credentials(?:\..*)?|secrets?(?:\..*)?|id_rsa|id_ed25519|(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?)$/iD';

    private static function directory(): string
    {
        $dir = Config::dataDir() . '/studio-projects';
        if (is_link($dir) || (!is_dir($dir) && !@mkdir($dir, 0700) && !is_dir($dir)))
            throw new ApiError(503, 'Private Studio storage is unavailable.');
        return $dir;
    }

    private static function label(mixed $value): string
    {
        if (!is_string($value) || !preg_match('/\A[^\p{C}\p{Zl}\p{Zp}]{1,64}\z/u', $value) || !preg_match('/\S/u', $value))
            throw new ApiError(400, 'Use a visible name or checkpoint label up to 64 characters.');
        return trim($value);
    }

    private static function descriptor(string $id, array $project): array
    {
        return ['id' => $id, 'name' => $project['name'], 'mode' => $project['mode'], 'latest' => $project['history'][0]['id'] ?? ''];
    }

    /** Only the owner can choose a project. A new name never silently reopens an old history. */
    public static function projects(): array
    {
        $result = [];
        foreach (Catalog::readJson(self::directory() . '/index.json') as $id => $project)
            $result[] = self::descriptor($id, $project);
        return $result;
    }

    public static function grant(array $body, string $mode): array
    {
        if (!in_array($mode, self::MODES, true) || array_key_exists('projectId', $body) === array_key_exists('projectName', $body))
            throw new ApiError(400, 'Select one Studio project or give the new project a name.');
        $path = self::directory() . '/index.json';
        $all = Catalog::readJson($path);
        if (array_key_exists('projectId', $body)) {
            $id = $body['projectId'];
            if (!is_string($id) || ($all[$id]['mode'] ?? null) !== $mode)
                throw new ApiError(404, 'No project for this Studio mode.');
            return self::descriptor($id, $all[$id]);
        }
        $name = self::label($body['projectName']);
        foreach ($all as $item) {
            if ($item['mode'] === $mode && mb_strtolower($item['name'], 'UTF-8') === mb_strtolower($name, 'UTF-8'))
                throw new ApiError(409, 'This name is in use. Choose the existing project or a different name.');
        }
        if (count($all) >= self::MAX_PROJECTS) throw new ApiError(409, 'The site has reached its limit of 32 Studio projects.');
        $id = bin2hex(random_bytes(16));
        $all[$id] = ['name' => $name, 'mode' => $mode, 'history' => []];
        Catalog::boot(); // Coordinate writes with backup.php, after acquiring grants.lock.
        Catalog::writeJson($path, $all);
        return self::descriptor($id, $all[$id]);
    }

    /** Shared with the Studio source archive inspector. */
    public static function validPath(string $path): bool
    {
        if (strlen($path) > 180 || !preg_match(self::FILE_PATH, $path)
            || preg_match('/\.(?:key|pem|pfx|env|sqlite|db|softn|zip)(?:\.base64)?$/iD', $path)
            || Secrets::named($path) !== null) return false;
        foreach (explode('/', $path) as $part)
            if (str_ends_with($part, '.') || preg_match(self::FORBIDDEN, $part)) return false;
        return true;
    }

    /** Match the browser's checkedFiles, including case and directory aliases. */
    private static function check(array $files, string $mode, string $label, #[SensitiveParameter] string $token): int
    {
        if (!$files || count($files) > 128) throw new ApiError(400, 'A checkpoint requires 1–128 source files.');
        if ($mode === 'studio' && array_keys($files) !== ['design.json'])
            throw new ApiError(400, 'This grant covers only design.json.');
        $seen = [];
        $size = 0;
        $secrets = new Secrets(['agent' => $token]);
        try {
            $secrets->open('label');
            $secrets->feed($label);
            $secrets->close();
            foreach ($files as $path => $text) {
                if (!is_string($path) || !self::validPath($path) || isset($seen[strtolower($path)]))
                    throw new ApiError(400, 'Unsafe or duplicate Studio file path.');
                $seen[strtolower($path)] = true;
                if (!is_string($text) || str_contains($text, "\0") || !mb_check_encoding($text, 'UTF-8'))
                    throw new ApiError(400, 'Checkpoints contain only UTF-8 source files.');
                if (($size += strlen($text)) > self::MAX_SOURCE) throw new ApiError(413, 'Use at most 16 MiB of source text.');
                // The file name and the contents both appear in an eventual restore.
                $secrets->open('path');
                $secrets->feed($path);
                $secrets->close();
                $secrets->open($path);
                $secrets->feed($text);
                $secrets->close();
            }
        } catch (SecretFound) {
            throw new ApiError(400, 'Remove private credentials before saving a checkpoint.');
        }
        AgentApps::refuseKeys($secrets->keyLike());
        foreach ($seen as $key => $_) {
            while (($pos = strrpos($key, '/')) !== false) {
                $key = substr($key, 0, $pos);
                if (isset($seen[$key])) throw new ApiError(400, 'A Studio file cannot also be a directory.');
            }
        }
        return $size;
    }

    /** Include the parent so restoring old text cannot make an old base current again. */
    private static function digest(string $project, string $base, string $label, array $files): string
    {
        $hash = hash_init('sha256');
        hash_update($hash, $project . "\0" . $base . "\0" . $label . "\0");
        foreach ($files as $path => $text) {
            hash_update($hash, $path . "\0");
            hash_update($hash, $text);
            hash_update($hash, "\0");
        }
        return hash_final($hash);
    }

    private static function listing(array $history): array
    {
        $entries = [];
        foreach ($history as $item)
            $entries[] = array_intersect_key($item, array_flip(['id', 'label', 'time', 'size']));
        return ['latest' => $entries[0]['id'] ?? '', 'checkpoints' => $entries];
    }

    public static function run(array $project, array $body, #[SensitiveParameter] string $token): array
    {
        $dir = self::directory();
        $all = Catalog::readJson($dir . '/index.json');
        $id = $project['id'];
        if (!isset($all[$id]) || $project['mode'] !== $all[$id]['mode']) throw new ApiError(403, 'Project access denied.');
        $history = $all[$id]['history'];
        $list = self::listing($history);
        $op = $body['op'] ?? null;
        if ($op === 'list' && count($body) === 1) return $list;
        if ($op === 'restore' && count($body) === 2 && is_string($body['id'] ?? null)) {
            foreach ($history as $item) {
                if ($item['id'] !== $body['id'] || !preg_match('/^[0-9a-f]{64}$/D', $item['id'])) continue;
                $files = Catalog::readJson($dir . '/' . $item['id'] . '.json');
                if (!$files || count(array_filter($files, 'is_string')) !== count($files)
                    || self::digest($id, $item['base'], $item['label'], $files) !== $item['id'])
                    throw new ApiError(503, 'Cannot verify this checkpoint. Its files were preserved.');
                self::check($files, $project['mode'], $item['label'], $token);
                return $list + ['files' => $files, 'restored' => $item['id']];
            }
            throw new ApiError(404, 'Checkpoint not found for this project.');
        }

        if ($op !== 'save' || count($body) !== 4 || !is_string($body['base'] ?? null)
            || ($body['base'] !== '' && !preg_match('/^[a-f0-9]{64}$/D', $body['base'])) || !is_array($body['files'] ?? null))
            throw new ApiError(400, 'Use list, restore with id, or save with base, label and files.');
        $base = $body['base'];
        $label = self::label($body['label'] ?? null);
        $files = $body['files'];
        $size = self::check($files, $project['mode'], $label, $token);
        ksort($files, SORT_STRING);
        $snapshot = self::digest($id, $base, $label, $files);
        if ($snapshot === $list['latest']) return $list + ['saved' => $snapshot];
        if ($base !== $list['latest']) throw new ApiError(409, 'Another save changed this project. List the checkpoints and reconcile before saving.');

        $drop = count($history) >= self::KEEP ? array_pop($history) : null;
        $all[$id]['history'] = $history;
        $used = 0;
        foreach ($all as $record) $used += array_sum(array_column($record['history'], 'bytes'));
        if ($used + $size > self::MAX_STORAGE) throw new ApiError(413, 'The site checkpoint quota is 256 MiB.');
        Catalog::boot(); // Keep the snapshot, index replacement and retention together across backups.
        $path = $dir . '/' . $snapshot . '.json';
        Catalog::writeJson($path, $files);
        try {
            clearstatcache(true, $path);
            $bytes = filesize($path);
            if ($bytes === false || $used + $bytes > self::MAX_STORAGE) throw new ApiError(413, 'The site checkpoint quota is 256 MiB.');
            array_unshift($all[$id]['history'], ['id' => $snapshot, 'base' => $base, 'time' => time(),
                'label' => $label, 'size' => $size, 'bytes' => $bytes]);
            Catalog::writeJson($dir . '/index.json', $all);
        } catch (Throwable $error) {
            @unlink($path);
            throw $error;
        }
        if ($drop && preg_match('/^[0-9a-f]{64}$/D', $drop['id'])) @unlink($dir . '/' . $drop['id'] . '.json');
        return self::listing($all[$id]['history']) + ['saved' => $snapshot];
    }
}
