<?php
/**
 * What an app will ask the runtime for, read from its files without running it: the engine its
 * pages start on and the parts of the runtime a Worker loads only for the apps that use them.
 *
 * The play page says it to the player, which fetches and starts all of that beside the app's
 * file instead of after it. The app's files still decide what it runs on, in the browser: what
 * is said wrongly here costs a download, or a wait, and nothing else. It is worth being right
 * about all the same, so the rules are the container's own (`selectEngineTier` in
 * engine-tier.ts, `classifyScriptLanguage` in sanitize.ts, the `USES_…` rules of
 * worker-runtime.ts), and test/bundle-agreement.test.mjs puts the same apps to both.
 */
declare(strict_types=1);

final class RuntimeNeeds
{
    /** The engines, each able to do what the one before it does; `full` is the one with Intl, and Python's. */
    public const TIERS = ['none', 'lite', 'full', 'typescript', 'python'];
    public const PARTS = ['extras', 'legacy', 'webgl', 'three', 'webgpu', 'idb', 'jsx', 'react', 'vendors'];

    /** An app with more text than this is not read through: nothing is said of it, and the player finds out for itself. */
    private const MAX_FILE_BYTES = 16 * 1024 * 1024;
    private const MAX_TOTAL_BYTES = 48 * 1024 * 1024;
    /** As far as a page's scripts are read, many times what a page has. A file of nothing else holds up the server and no more. */
    private const MAX_SCRIPTS = 2000;
    /** The renderer's own limit on what is asked of it (three-worker-host.ts). */
    private const MAX_STUDIO_BYTES = 256;

    private const JS_TYPES = [
        '', 'text/javascript', 'application/javascript', 'application/ecmascript', 'application/x-ecmascript', 'application/x-javascript',
        'text/ecmascript', 'text/javascript1.0', 'text/javascript1.1', 'text/javascript1.2', 'text/javascript1.3', 'text/javascript1.4',
        'text/javascript1.5', 'text/jscript', 'text/livescript', 'text/x-ecmascript', 'text/x-javascript',
        'module', 'text/jsx', 'module/jsx',
    ];
    private const TS_TYPES = ['text/typescript', 'module/ts', 'text/tsx', 'module/tsx'];
    private const PYTHON_TYPES = ['text/python', 'python'];

    private const NEEDS_FULL = '/\b(?:Intl|Temporal)\b|\.(?:toLocale(?:String|DateString|TimeString|UpperCase|LowerCase)|localeCompare)\b/';
    private const USES_WEBGL = '/\b(?:webgl2?|experimental-webgl|WebGLRenderingContext|WebGL2RenderingContext|WebGLRenderer|OrbitControls|GLTFLoader)\b|\bTHREE\s*\.\s*[A-Z]|[\'"](?:three(?:\/[^\'"]*)?|softn-vendor:three|babylonjs|@babylonjs\/core|pixi\.js|regl|twgl\.js|playcanvas)[\'"]|getContext\s*\(\s*(?![\'"]2d[\'"])/';
    private const USES_IDB = '/\b(?:indexedDB|webkitIndexedDB|mozIndexedDB|IDBKeyRange|IDBDatabase|IDBRequest|IDBTransaction|IDBObjectStore|IDBIndex|IDBCursor|Dexie|localforage|openDB)\b|\bnew\s+(?:Worker|SharedWorker)\s*\(|\bSharedWorker\b|[\'"](?:idb|dexie|localforage)[\'"]/';
    private const USES_REACT = '/[\'"](?:react|react-dom(?:\/client)?|react\/jsx(?:-dev)?-runtime|softn-vendor:react[^\'"]*)[\'"]/';
    private const USES_LEGACY = '/__softnUiH|__softnV1|__legacy_ui_entry|[\'"]softn:v1[\'"]/';
    private const USES_VENDORS = '/[\'"](?:preact(?:\/[^\'"]*)?|htm|marked|softn-vendor:(?:preact|htm|marked|three)[^\'"]*)[\'"]/';
    private const IMPORTS_THREE = '/\bfrom\s*[\'"]three(?:\/[^\'"]*)?[\'"]|\bimport\s*\(\s*[\'"]three(?:\/[^\'"]*)?[\'"]\s*\)|\bimport\s*[\'"]three(?:\/[^\'"]*)?[\'"]/';

    /** The tier of two that does what both do. */
    public static function stronger(string $a, string $b): string
    {
        return array_search($a, self::TIERS, true) >= array_search($b, self::TIERS, true) ? $a : $b;
    }

    /**
     * The scripts of a page that a browser would run, each with the engine it asks for by
     * itself. One read of the text from front to back, and one script held at a time, whatever
     * is in it: running out of memory is not an error that PHP lets anybody catch.
     *
     * @return Generator<int, array{tier: string, jsx: bool}>
     */
    public static function pageScripts(string $html): Generator
    {
        $at = 0;
        $read = 0;
        while ($read < self::MAX_SCRIPTS && preg_match('/<!--|<script\b/i', $html, $m, PREG_OFFSET_CAPTURE, $at) === 1) {
            $start = $m[0][1];
            if ($m[0][0] === '<!--') {
                $end = strpos($html, '-->', $start + 4);
                if ($end === false) break;
                $at = $end + 3;
                continue;
            }
            $read++;
            // Its attributes, up to the `>` that is not inside a quoted value.
            if (preg_match('/\G(?:[^>"\']++|"[^"]*+"|\'[^\']*+\'|["\'])*+>/', $html, $tag, 0, $start + 7) !== 1) break;
            $attrs = substr($tag[0], 0, -1);
            $from = $start + 7 + strlen($tag[0]);
            // Not stripos, which before PHP 8.2 copies the whole text each time it is asked.
            $end = preg_match('/<\/script/i', $html, $m, PREG_OFFSET_CAPTURE, $from) === 1 ? $m[0][1] : false;
            $code = $end === false ? substr($html, $from) : substr($html, $from, $end - $from);
            $at = $end === false ? strlen($html) : $end + 8;

            $type = self::attr($attrs, 'type');
            $language = self::attr($attrs, 'language');
            $t = $type ?? ($language !== null && $language !== '' ? 'text/' . $language : '');
            $t = strtolower(trim(explode(';', $t)[0]));
            $src = trim(self::attr($attrs, 'src') ?? '');
            $python = in_array($t, self::PYTHON_TYPES, true);
            $ts = in_array($t, self::TS_TYPES, true);
            if (!$python && !$ts && !in_array($t, self::JS_TYPES, true)) continue;
            $module = $t === 'module' || preg_match('/(?:jsx|tsx|\/ts)$/', $t) === 1 || preg_match('/\.(?:mjs|mts|tsx|jsx)$/i', $src) === 1;
            if (!$module && !$python && preg_match('/(?:^|\s)nomodule(?:[\s=\/]|$)/i', $attrs) === 1) continue;
            if ($src !== '') {
                // One of the app's files, which is read as one.
                yield ['tier' => $python || preg_match('/\.py$/i', $src) === 1 ? 'python' : ($ts ? 'typescript' : 'lite'), 'jsx' => false];
                continue;
            }
            if (trim($code) === '') continue;
            yield [
                'tier' => $python ? 'python' : ($ts ? 'typescript' : (preg_match(self::NEEDS_FULL, $code) === 1 ? 'full' : 'lite')),
                'jsx' => str_ends_with($t, 'sx'),
            ];
        }
    }

    /** The engine one page of an app starts on, from what the app's files ask for and what is written in the page. */
    public static function pageTier(string $filesTier, string $html): string
    {
        $tier = self::stronger($filesTier, 'lite');
        foreach (self::pageScripts($html) as $script) $tier = self::stronger($tier, $script['tier']);
        return $tier;
    }

    /**
     * @param array<string, mixed>|null $manifest
     * @return array{tier: ?string, filesTier: ?string, parts: array<int, string>, sqlite: bool}
     *         `tier` is that of any page of the app, `filesTier` what its files ask for whatever
     *         the page; null when the app was too large to read.
     */
    public static function of(ZipArchive $zip, ?array $manifest, string $prefix, bool $legacyUi): array
    {
        $folder = static function (mixed $v): string {
            if (!is_string($v)) return '';
            $s = trim(str_replace('\\', '/', $v), '/');
            return $s === '' ? '' : $s . '/';
        };
        $backend = is_array($manifest['backend'] ?? null) ? $manifest['backend'] : null;
        $frontendRoot = $folder($manifest['frontendRoot'] ?? null);
        $backendRoot = strtolower($folder($backend['root'] ?? null));
        $backendEntry = strtolower(rtrim($folder($backend['entry'] ?? null), '/'));

        $filesTier = 'none';
        $pagesTier = 'none';
        $uses = [];
        $made = [];
        $total = 0;
        $studio = null;
        for ($i = 0; $i < $zip->numFiles; $i++) {
            $name = $zip->getNameIndex($i);
            if (!is_string($name) || str_ends_with($name, '/')) continue;
            if ($prefix !== '' && str_starts_with($name, $prefix)) $name = substr($name, strlen($prefix));
            $rel = ltrim(str_replace('\\', '/', $name), '/');
            $lower = strtolower($rel);
            if (preg_match('#^(?:__softn_generated__/)?(?:backend|server|private)/#', $lower) === 1) continue;
            if ($backendRoot !== '' && str_starts_with($lower, $backendRoot)) continue;
            if ($backendEntry !== '' && $lower === $backendEntry) continue;
            if ($frontendRoot !== '') {
                if (!str_starts_with($rel, $frontendRoot)) continue;
                $rel = substr($rel, strlen($frontendRoot));
                $lower = strtolower($rel);
            }
            if (in_array($rel, ['sdk.js', 'scene.json', 'game.js', 'game.ts'], true)) $made[$rel] = true;
            if (preg_match('/\.(html?|ui|logic|m?js|jsx|tsx?|mts|vue|py)$/', $lower, $m) !== 1 && $rel !== 'studio-render.json') continue;
            $ext = $m[1] ?? '';
            if ($ext === 'py') {
                $filesTier = 'python';
                continue;
            }
            $size = (int) (($zip->statIndex($i) ?: [])['size'] ?? 0);
            if ($rel === 'studio-render.json') {
                $studio = $size <= self::MAX_STUDIO_BYTES ? (string) $zip->getFromIndex($i) : '';
                continue;
            }
            $total += $size;
            if ($size > self::MAX_FILE_BYTES || $total > self::MAX_TOTAL_BYTES) {
                return ['tier' => null, 'filesTier' => null, 'parts' => [], 'sqlite' => false];
            }
            $text = $zip->getFromIndex($i);
            if (!is_string($text)) continue;

            if ($legacyUi) {
                // Compiled in the browser into one script, with everything written in these.
                $filesTier = self::stronger($filesTier, preg_match(self::NEEDS_FULL, $text) === 1 ? 'full' : 'lite');
            }
            if ($ext === 'ts' || $ext === 'tsx' || $ext === 'mts') {
                $filesTier = self::stronger($filesTier, 'typescript');
            } elseif ($ext === 'js' || $ext === 'mjs' || $ext === 'jsx') {
                $filesTier = self::stronger($filesTier, preg_match(self::NEEDS_FULL, $text) === 1 ? 'full' : 'lite');
            } elseif ($ext === 'htm' || $ext === 'html') {
                foreach (self::pageScripts($text) as $script) {
                    $pagesTier = self::stronger($pagesTier, $script['tier']);
                    if ($script['jsx']) $uses['jsx'] = true;
                }
            }

            if ($ext === 'jsx' || $ext === 'tsx') $uses['jsx'] = true;
            $bundledThree = str_contains($text, 'THREE.WebGLRenderer') && str_contains($text, 'isWebGLRenderer');
            if ($bundledThree || preg_match(self::IMPORTS_THREE, $text) === 1) $uses['three'] = true;
            foreach (['webgl' => self::USES_WEBGL, 'idb' => self::USES_IDB, 'react' => self::USES_REACT, 'legacy' => self::USES_LEGACY, 'vendors' => self::USES_VENDORS] as $part => $rule) {
                if (!isset($uses[$part]) && preg_match($rule, $text) === 1) $uses[$part] = true;
            }
        }
        if ($legacyUi) $uses['legacy'] = true;
        if (isset($uses['jsx'])) $uses['react'] = true;
        if (isset($uses['three'])) {
            $uses['webgl'] = $uses['vendors'] = true;
            // A game of the Game Studio's draws with WebGPU where there is one, unless it says not to.
            $asked = $studio !== null ? json_decode($studio, true) : null;
            $whole = isset($made['sdk.js'], $made['scene.json']) && (isset($made['game.js']) || isset($made['game.ts']));
            if ($studio !== null ? is_array($asked) && ($asked['api'] ?? null) === 'auto' : $whole) $uses['webgpu'] = true;
        }
        $tier = self::stronger($filesTier, $pagesTier);
        // Nearly every app with a script names something of the browser's that is kept apart.
        if ($tier !== 'none') $uses['extras'] = true;
        return [
            'tier' => $tier,
            'filesTier' => $filesTier,
            'parts' => $tier === 'none' ? [] : array_values(array_filter(self::PARTS, static fn(string $part): bool => isset($uses[$part]))),
            'sqlite' => is_array($manifest['databases'] ?? null) && $manifest['databases'] !== [],
        ];
    }

    private static function attr(string $attrs, string $name): ?string
    {
        if (preg_match('/(?:^|[\s"\'\/])' . $name . '(?:\s*=\s*(?:"([^"]*)"|\'([^\']*)\'|([^\s"\'=<>`]+)))?(?=[\s\/"\']|$)/i', $attrs, $m) !== 1) return null;
        foreach ([1, 2, 3] as $i) if (($m[$i] ?? '') !== '') return $m[$i];
        return '';
    }
}
