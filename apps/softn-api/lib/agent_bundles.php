<?php
/**
 * The two custom-code Studio grants accept complete, reviewable archives.
 * Reuse AgentApps' path, upload and credential checks at each level. The
 * directory never executes a submitted script, database seed or build step.
 */
declare(strict_types=1);

trait AgentBundles
{
    private static function inspectProject(string $path, array $listing, string $purpose, array $credentials): array
    {
        $category = $listing['category'];
        if (!in_array($category, array_column(Categories::all(), 'id'), true)
            || Categories::resolvePair($category) !== [$category, null])
            throw new ApiError(400, 'Select a visible top-level category by its exact ID.');
        $remaining = 48 * 1024 * 1024;
        return self::projectArchive($path, $listing['name'], $purpose === 'studio-game', $credentials, $remaining);
    }

    /** Charge both the compressed child files in the parent and their full
     * contents to one expansion budget. No child can declare further links. */
    private static function projectArchive(string $path, string $name, bool $game, array $credentials, int &$remaining, bool $child = false): array
    {
        $zip = self::open($path);
        try {
            if ($zip->numFiles > self::MAX_CHANGES) throw new ApiError(413, 'A Studio archive may contain at most 128 files.');
            $files = self::entries($zip);
            if (!isset($files['manifest.json']) || count($files) !== $zip->numFiles)
                throw new ApiError(400, 'Include a root manifest.json and regular files only.');
            foreach ($files as $file => $entry) {
                if (!is_string($file)) throw new ApiError(400, 'Expected a file extension.');
                if ($entry['size'] < 0 || $entry['size'] > $remaining)
                    throw new ApiError(413, 'The project including embedded levels expands to more than 48 MiB.');
                $remaining -= $entry['size'];
            }
            self::checkText(implode("\n", array_keys($files)), $credentials);
            $info = self::inspect($path, $credentials);
            $manifest = $info['manifest'];
            // Associative PHP decoding can turn {"0": ...} into a list.
            // Require actual arrays for the declarations consumed by JS.
            $raw = json_decode(Bundle::jsonText(self::projectBytes($zip, 'manifest.json', 65536)), false, 32);
            if (!is_array($raw->agent->scopes ?? null) || !is_array($raw->agent->actions ?? null)
                || !is_array($raw->agent->fields ?? null)
                || (isset($raw->backend) && !is_array($raw->backend->routes ?? null))
                || (isset($raw->databases) && !is_array($raw->databases)))
                throw new ApiError(400, 'Expected arrays for agent scopes, actions, fields and any routes or databases.');
            $agent = json_encode($manifest['agent'], JSON_UNESCAPED_SLASHES);
            if ($info['capabilities'] || ($manifest['engine'] ?? null) !== 2 || ($manifest['name'] ?? null) !== $name
                || $agent === false || strlen($agent) > 16384
                || (array_key_exists('theme', $manifest) && !in_array($manifest['theme'], ['light', 'dark'], true)))
                throw new ApiError(400, 'Expected an agent-enabled engine 2 project with matching name and no extra permissions.');
            $backend = self::projectBackend($manifest, $files, $game, $child);
            if ($game) {
                self::studioManifest($info, $name, isset($files['cover.jpg']), $backend);
                $levels = self::gameFiles($zip, $files, $name, $child);
                foreach ($levels as $file => $title) {
                    $tmp = TempFiles::spill(self::projectBytes($zip, $file, 16 * 1024 * 1024));
                    try {
                        self::projectArchive($tmp, $title, true, $credentials, $remaining, true);
                    } finally {
                        TempFiles::discard($tmp);
                    }
                }
            } else {
                self::appFiles($info, $files);
            }
            return [array_keys($files), $info];
        } finally {
            $zip->close();
        }
    }

    private static function projectBytes(ZipArchive $zip, string $path, int $limit): string
    {
        $index = $zip->locateName($path);
        if ($index === false) throw new ApiError(400, 'Missing Studio project file.');
        $exceeded = false;
        $bytes = Bundle::readEntryBounded($zip, $index, $limit, $exceeded);
        if ($bytes === null) throw new ApiError($exceeded ? 413 : 400, 'Oversized or unreadable Studio project file.');
        return $bytes;
    }

    // Mirror the public action and field ID grammar in @softn/bundle-format/agent.
    private static function agentIds(mixed $ids): void
    {
        if (!is_array($ids) || !array_is_list($ids) || !$ids || count($ids) > 100)
            throw new ApiError(400, 'Declare between one and 100 agent actions and fields.');
        $seen = ['constructor' => true, 'prototype' => true];
        foreach ($ids as $id) {
            if (!is_string($id) || !preg_match('/^[A-Za-z][A-Za-z0-9_.-]{0,95}$/D', $id) || isset($seen[$id]))
                throw new ApiError(400, 'Invalid or duplicate agent action or field.');
            $seen[$id] = true;
        }
    }

    /** Only the local container API. No SSR, server routing, external
     * origins, real databases or access to normal user data in agent mode. */
    private static function projectBackend(array $manifest, array $files, bool $game, bool $child): bool
    {
        $agent = $manifest['agent'];
        $enabled = array_key_exists('backend', $manifest);
        $database = array_key_exists('databases', $manifest);
        $allowed = [];
        $seed = 'backend/schema.sql';
        if (!$enabled) {
            if ($database || array_key_exists('backend', $agent))
                throw new ApiError(400, 'Unexpected backend access or database declaration.');
        } else {
            $backend = $manifest['backend'];
            $runtime = $backend['runtime'] ?? null;
            $entry = $runtime === 'typescript' ? 'backend/index.ts' : 'backend/index.js';
            if ($child || !in_array($runtime, ['javascript', 'typescript'], true) || ($agent['backend'] ?? null) !== 'temporary'
                || array_diff(array_keys($backend), ['runtime', 'entry', 'mode', 'routes'])
                || ($backend['entry'] ?? null) !== $entry || ($backend['mode'] ?? null) !== 'api'
                || ($backend['routes'] ?? null) !== ['/api/'] || empty($files[$entry]['size']))
                throw new ApiError(400, 'Only a root local JavaScript or TypeScript API with a temporary agent backend is allowed.');
            $allowed[] = $entry;
            if ($game || $database) {
                $name = $game ? 'game' : 'app';
                $db = $manifest['databases'][0] ?? null;
                if (!is_array($db) || $manifest['databases'] !== [$db] || empty($files[$seed]['size'])
                    || array_diff(array_keys($db), ['name', 'engine', 'file', 'seedSql', 'persist'])
                    || ($db['name'] ?? null) !== $name || ($db['engine'] ?? null) !== 'sqlite'
                    || ($db['file'] ?? null) !== $name . '.db' || ($db['seedSql'] ?? null) !== $seed || ($db['persist'] ?? null) !== true)
                    throw new ApiError(400, 'Expected one local SQLite database with a bundled backend/schema.sql seed.');
                $allowed[] = $seed;
            }
        }
        foreach ($files as $path => $_) {
            if (!preg_match('#^backend/#i', $path)) continue;
            if (!in_array($path, $allowed, true))
                throw new ApiError(400, 'Undeclared or unsupported backend file.');
        }
        return $enabled;
    }

    private static function appFiles(array $info, array $files): void
    {
        $manifest = $info['manifest'];
        $main = $manifest['main'] ?? null;
        if (array_diff(array_keys($manifest), ['name', 'version', 'engine', 'main', 'theme', 'description', 'icon', 'thumbnail', 'agent', 'backend', 'databases'])
            || !is_string($main) || !str_ends_with($main, '.html') || empty($files[$main]['size'])
            || (array_key_exists('description', $manifest) && (!is_string($manifest['description']) || mb_strlen($manifest['description']) > 600)))
            throw new ApiError(400, 'Expected a Studio app manifest with an existing HTML entry.');
        foreach (['icon', 'thumbnail'] as $key) {
            if (!array_key_exists($key, $manifest)) continue;
            $file = $manifest[$key];
            if (!is_string($file) || !isset($files[$file]) || !$info[$key] || !preg_match('/\.(?:png|jpe?g|webp|gif)$/iD', $file))
                throw new ApiError(400, 'Use a bundled PNG, JPEG, GIF or WebP for app artwork.');
        }
        $agent = $manifest['agent'];
        $scopes = $agent['scopes'];
        if (array_diff(array_keys($agent), ['version', 'mode', 'scopes', 'actions', 'fields', 'backend'])
            || ($agent['version'] ?? null) !== 1 || ($agent['mode'] ?? null) !== 'app'
            || !in_array('observe', $scopes, true)
            || in_array('act', $scopes, true) !== (bool) $agent['actions']
            || count($scopes) !== 1 + (int) (bool) $agent['actions'] + (int) in_array('reset', $scopes, true))
            throw new ApiError(400, 'Expected observe, act for interactive apps, and optional reset.');
        if ($agent['actions']) self::agentIds($agent['actions']);
        self::agentIds($agent['fields'] ?? null);
        foreach ($files as $path => $_) {
            if (!AgentCheckpoints::validPath($path) || strcasecmp($path, 'STUDIO.md') === 0
                || preg_match('#(?:^|/)(?:server|private|db|database|migrations|__softn_generated__|levels)/#i', $path)
                || preg_match('#(?:^|/)(?:permission|studio-levels|studio-render|studio-edit|package|composer|seed)\.json$#iD', $path)
                || (!str_starts_with($path, 'backend/') && !preg_match('/\.(?:html|css|json|js|mjs|ts|txt|csv|md|svg|xml|png|jpe?g|webp|gif|ico|woff2?|mp3|wav|ogg|mp4|webm)$/D', $path)))
                throw new ApiError(400, 'Unsupported or reserved Studio app file.');
        }
    }

    /** Match the native game exporter and the container's embedded level loader. */
    private static function gameFiles(ZipArchive $zip, array $files, string $name, bool $child): array
    {
        $required = ['manifest.json', 'index.html', 'main.js', 'sdk.js', 'scene.json', 'studio-render.json'];
        $levels = [];
        if (isset($files['studio-levels.json'])) {
            if ($child) throw new ApiError(400, 'Embedded levels cannot declare links.');
            $levels = self::levelFiles(self::projectBytes($zip, 'studio-levels.json', 65536));
            array_push($required, 'studio-levels.json', 'level-game.js', 'level-game.ts', ...array_keys($levels));
        }
        foreach ($required as $file) if (empty($files[$file]['size'])) throw new ApiError(400, 'Incomplete Game Studio export.');
        if (isset($files['game.js']) === isset($files['game.ts'])) throw new ApiError(400, 'Supply one game.js or game.ts per scene.');
        foreach (array_diff(array_keys($files), $required) as $path) {
            if (in_array($path, ['game.js', 'game.ts', 'studio-edit.json'], true) || str_starts_with($path, 'backend/')) continue;
            if (!$child && $path === 'cover.jpg') continue;
            if (!preg_match('#^(?:models/[\w-]+\.gltf|textures/\d{1,4}\.rgba|world/-?\d+_-?\d+\.json|environment\.rgbe)$#D', $path))
                throw new ApiError(400, 'Unsupported game file or undeclared level.');
            if (str_starts_with($path, 'models/')) {
                $model = self::sceneJson(self::projectBytes($zip, $path, 16 * 1024 * 1024));
                if (!is_object($model->asset ?? null)) throw new ApiError(400, 'Expected a glTF asset.');
                self::modelUris($model);
                unset($model);
            }
        }
        $scene = self::sceneJson(self::projectBytes($zip, 'scene.json', 8 * 1024 * 1024));
        if (($scene->version ?? null) !== 1 || ($scene->name ?? null) !== $name || ($scene->agent ?? null) !== true
            || !is_array($scene->nodes ?? null) || !$scene->nodes
            || array_intersect(['backend', 'levels', 'code', 'permissions'], array_keys((array) $scene)))
            throw new ApiError(400, 'Expected an agent-enabled scene matching its declared name.');
        return $levels;
    }

    /** Mirror the renderer URL policy, including nested glTF extensions. */
    private static function modelUris(object|array $data): void
    {
        foreach ($data as $key => $value) {
            if ($key === 'uri' && (!is_string($value) || !preg_match(
                '#^data:(?:application/(?:octet-stream|gltf-buffer)|image/(?:png|jpeg|webp));base64,[A-Za-z0-9+/]+={0,2}$#iD', $value
            ))) throw new ApiError(400, 'Embed model buffers and images inside the project.');
            if (is_object($value) || is_array($value)) self::modelUris($value);
        }
    }

    /** Bound JSON allocation as well as bytes, while allowing large inline media. */
    private static function sceneJson(string $bytes): object
    {
        if (substr_count($bytes, ',') + substr_count($bytes, '[') + substr_count($bytes, '{') > 250000)
            throw new ApiError(413, 'Studio scene is too complex to inspect.');
        $data = json_decode($bytes, false, 64);
        if (!is_object($data)) throw new ApiError(400, 'Expected a JSON scene or model.');
        return $data;
    }

    private static function levelFiles(string $bytes): array
    {
        $links = json_decode($bytes, false, 8);
        $levels = $links->levels ?? null;
        if (($links->version ?? null) !== 1 || ($links->id ?? null) !== 'home'
            || array_diff(array_keys((array) $links), ['version', 'id', 'levels', 'menu'])
            || (property_exists($links, 'menu') && !is_bool($links->menu)) || !is_array($levels) || !$levels || count($levels) > 24)
            throw new ApiError(400, 'Declare up to 24 embedded levels in the home scene.');
        $files = [];
        foreach ($levels as $level) {
            $id = $level->id ?? null;
            $title = $level->name ?? null;
            if (!is_string($id) || !preg_match('/^[a-z][a-z0-9_-]{0,39}$/D', $id) || $id === 'home'
                || !is_string($title) || trim($title) === '' || count((array) $level) !== 2 || isset($files["levels/$id.softn"]))
                throw new ApiError(400, 'Each embedded level needs a unique ID, name and no external link.');
            $files["levels/$id.softn"] = $title;
        }
        return $files;
    }
}
