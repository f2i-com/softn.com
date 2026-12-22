<?php
/**
 * Which files of an app whose backend stays on the server go to its visitors.
 *
 * One rule for the three hosts that keep a backend: this directory, the
 * private PHP host and the Rust host (client_files.rs). It is written
 * out, with the cases the tests of all three read, in
 * test/withheld-files.json: change it there first. The private host is one
 * file, so the rule stands in it a second time (SoftnClientFiles in
 * softn-serve.php), word for word: its tests compare the two.
 */
declare(strict_types=1);

final class ClientFiles
{
    // ── The rule ──

    /** Goes to visitors. */
    public const FRONT = 'front';
    /** Stays on the server. */
    public const BACK = 'back';
    /** Nothing says which: a new publish is refused, and an app that is live already goes on sending it. (The Rust host refuses the file.) */
    public const UNPLACED = 'unplaced';

    /** Folders a bundle keeps its pages and their files in. A backend's entry in one of them does not make it the backend's. */
    private const FRONT_FOLDERS = ['assets', 'css', 'dist', 'fonts', 'frontend', 'images', 'js', 'public', 'static'];

    /** Pictures, fonts, style sheets, sounds, videos and models: what the runtime knows as such (asset-classification.ts), but `.bin`, which can be anything. */
    private const PAGE_ASSET = '/\.(?:png|jpe?g|gif|webp|avif|svg|ico|bmp|tiff?|hdr|exr|woff2?|ttf|otf|eot|css|mp3|wav|ogg|opus|aac|flac|m4a|mp4|webm|glb|gltf|obj|fbx|stl)$/';

    /** A project's own papers. They say nothing of the app, so nobody is asked where they belong. */
    private const PAPERS = '/^(?:package(?:-lock)?\.json|[jt]sconfig\.json|(?:readme|licen[cs]e|changelog|notice)(?:\.(?:md|txt))?)$/';

    private const PAGE = '/\.html?$/';
    private const SCRIPT = '/\.(?:[mc]?[jt]s|[jt]sx)$/';
    /** Pages a server fills in, whose address cannot be told from here: what they name is looked for beside them and from the top. */
    private const SERVER_PAGE = '/\.(?:php|phtml|tpl|twig|ejs|hbs|jinja2?|j2)$/';
    /** What the runtime tries after an import that names no file (esm-linker.ts). */
    private const IMPORT_ENDINGS = ['', '.js', '.mjs', '.ts', '.tsx', '.jsx', '/index.js', '/index.ts', '/index.tsx', '/index.jsx', '.vue', '/index.vue'];

    /** How much page and script text is read for the names in it, and how many names are looked up. */
    private const MAX_TEXT = 8 * 1024 * 1024;
    private const MAX_NAMES = 100000;

    /** @var array<int, string> Each file's index in the bundle => its path as the bundle has it. */
    private array $names = [];
    /** @var array<int, string> Each file's index => its path as it is compared: lower case, no `.` or `..`. */
    private array $paths = [];
    /** @var array<string, int> */
    private array $at = [];
    /** @var array<int, string|null>|null Each file's index => where it goes, once somebody asks for all of them. */
    private ?array $places = null;
    private Closure $read;

    private string $frontendRoot = '';
    /** @var list<string>|null */
    private ?array $withhold = null;
    private string $backendRoot = '';
    /** @var array<string, true> */
    private array $exactPrivate = [];
    /** @var array<string, true> */
    private array $named = ['permission.json' => true];
    /** The page the app opens on, or ''. */
    private string $main = '';
    /** That page's own folder, where it is a front folder by its name (`app/dist`). */
    private string $mainFolder = '';
    /** The backend is declared and has no folder of its own, so what lies beside it may be its files or the pages'. */
    private bool $mixed = false;
    /** It starts at the top of the bundle, and the main page is in a front folder: the top is the backend's own. */
    private bool $topIsBackend = false;
    /** The app has more text than is read: a file no page was found to load may still be a page's. */
    private bool $stopped = false;

    /**
     * @param array<int, string> $names every file in the bundle but its manifest, by index
     * @param callable(int, int): ?string $read a file's text by index, or null when it is longer than the second argument
     */
    public function __construct(array $names, ?array $manifest, callable $read)
    {
        $this->names = $names;
        $this->read = Closure::fromCallable($read);
        foreach ($names as $i => $name) {
            $this->paths[$i] = self::path($name);
            $this->at[$this->paths[$i]] ??= $i;
        }
        $this->readManifest($manifest ?? []);
    }

    /** Where one file goes. The pages are read only for a file that nothing else places. */
    public function place(string $name): string
    {
        $path = self::path($name);
        return $this->settled($path) ?? (isset($this->at[$path]) ? $this->all()[$this->at[$path]] : self::BACK);
    }

    /** @return array<int, string> each file's index => FRONT, BACK or UNPLACED */
    private function all(): array
    {
        if ($this->places !== null) return $this->places;
        $this->places = [];
        $open = [];
        foreach ($this->paths as $i => $path) {
            $this->places[$i] = $this->settled($path);
            if ($this->places[$i] === null) $open[$i] = true;
        }
        $left = $open;
        if ($open !== []) $this->follow($left);
        foreach ($open as $i => $_) {
            $path = $this->paths[$i];
            $this->places[$i] = match (true) {
                $this->places[$this->at[$path]] === self::FRONT => self::FRONT,
                preg_match('#(?:^|/)\.#', $path) === 1 => self::BACK,
                $this->topIsBackend && !$this->stopped => self::BACK,
                preg_match(self::PAPERS, $path) === 1 => self::FRONT,
                default => self::UNPLACED,
            };
        }
        return $this->places;
    }

    /** Whether the file at this index goes to visitors of an app that is live: all but what is known to be the backend's. */
    public function goes(int $index): bool
    {
        return ($this->all()[$index] ?? self::BACK) !== self::BACK;
    }

    /** @return array<string, string> each file's path => FRONT, BACK or UNPLACED */
    public function places(): array
    {
        $out = [];
        foreach ($this->all() as $i => $place) $out[$this->names[$i]] = $place;
        return $out;
    }

    /** @return list<string> */
    public function unplaced(): array
    {
        return $this->placed(self::UNPLACED);
    }

    /**
     * The files that stay because the backend starts at the top of the bundle
     * and the pages in a folder of their own, and for no other reason.
     *
     * @return list<string>
     */
    public function keptAtTop(): array
    {
        $back = $this->placed(self::BACK);
        return $this->topIsBackend && !$this->stopped ? array_values(array_filter($back, fn($name) => $this->settled(self::path($name)) === null)) : [];
    }

    /** @return list<string> */
    private function placed(string $place): array
    {
        $names = array_values(array_intersect_key($this->names, array_filter($this->all(), static fn($p) => $p === $place)));
        sort($names);
        return $names;
    }

    /** @param list<string> $names */
    public static function some(array $names): string
    {
        return implode(', ', array_slice($names, 0, 8)) . (count($names) > 8 ? ' and ' . (count($names) - 8) . ' more' : '');
    }

    /**
     * A path as the runtimes read one the manifest names (the container's
     * normalizeManifestPath): no empty or `.` segment, `..` taking the one
     * before it. In lower case, as they are compared.
     */
    public static function path(mixed $value): string
    {
        if (!is_string($value)) return '';
        $parts = [];
        foreach (explode('/', str_replace('\\', '/', trim($value))) as $part) {
            if ($part === '' || $part === '.') continue;
            if ($part === '..') array_pop($parts);
            else $parts[] = $part;
        }
        return strtolower(implode('/', $parts));
    }

    private static function folder(string $path): string
    {
        $cut = strrpos($path, '/');
        return $cut === false ? '' : substr($path, 0, $cut);
    }

    /** Take from the manifest what it says of the files. */
    private function readManifest(array $manifest): void
    {
        // `frontend.root` is the other way the container lets a manifest say it.
        $this->frontendRoot = is_string($manifest['frontendRoot'] ?? null)
            ? self::path($manifest['frontendRoot'])
            : (is_array($manifest['frontend'] ?? null) ? self::path($manifest['frontend']['root'] ?? null) : '');
        if (is_array($manifest['withhold'] ?? null) && array_is_list($manifest['withhold'])) {
            $this->withhold = [];
            foreach ($manifest['withhold'] as $pattern) {
                $path = self::path($pattern);
                if ($path !== '') $this->withhold[] = $path . (preg_match('#[/\\\\]\s*$#', $pattern) === 1 ? '/' : '');
            }
        }
        $runtime = is_array($manifest['applicationRuntime'] ?? null) ? $manifest['applicationRuntime'] : [];
        foreach ([$manifest['icon'] ?? null, $manifest['thumbnail'] ?? null, $runtime['entry'] ?? null] as $value) {
            if (self::path($value) !== '') $this->named[self::path($value)] = true;
        }

        $backend = is_array($manifest['backend'] ?? null) ? $manifest['backend'] : [];
        $entry = self::path($backend['entry'] ?? null);
        $this->backendRoot = self::path($backend['root'] ?? null);
        if ($this->backendRoot === '' && !is_string($backend['root'] ?? null)) {
            $folder = self::folder($entry);
            if ($folder !== $this->frontendRoot && !in_array($folder, self::FRONT_FOLDERS, true)) $this->backendRoot = $folder;
        }
        $private = [$entry, self::path(is_array($manifest['server'] ?? null) ? $manifest['server']['entry'] ?? null : null), self::path($manifest['ssrEntry'] ?? null)];
        foreach (is_array($manifest['databases'] ?? null) ? $manifest['databases'] : [] as $database) {
            if (!is_array($database)) continue;
            $file = self::path($database['file'] ?? null);
            if ($file !== '') array_push($private, $file, "$file-wal", "$file-shm", "$file-journal");
            $private[] = self::path($database['seedSql'] ?? null);
            $private[] = self::path($database['seedJson'] ?? null);
            foreach (is_array($database['migrations'] ?? null) ? $database['migrations'] : [] as $migration) {
                if (is_array($migration)) $private[] = self::path($migration['file'] ?? null);
            }
        }
        foreach ($private as $path) if ($path !== '') $this->exactPrivate[$path] = true;

        $this->main = $this->mainPage(self::path($manifest['main'] ?? null), $backend);
        $folder = self::folder($this->main);
        $ownFolder = in_array(substr(strrchr("/$folder", '/'), 1), self::FRONT_FOLDERS, true);
        if ($ownFolder) $this->mainFolder = $folder;
        $this->mixed = $entry !== '' && $this->backendRoot === '';
        $this->topIsBackend = $this->mixed && !str_contains($entry, '/')
            && ($ownFolder || in_array(strstr($folder . '/', '/', true), self::FRONT_FOLDERS, true));
    }

    /** The page the app opens on, found as the container finds it when the manifest names none that is there. */
    private function mainPage(string $main, array $backend): string
    {
        foreach ([$main, 'index.html', 'app.html'] as $path) if (isset($this->at[$path]) && !isset($this->exactPrivate[$path])) return $path;
        if (($backend['mode'] ?? null) === 'ssr' || ($backend['runtime'] ?? null) === 'php') return '';
        $pages = preg_grep(self::PAGE, array_keys($this->at));
        usort($pages, static fn($a, $b) => [str_contains($a, '/'), $a] <=> [str_contains($b, '/'), $b]);
        return $pages[0] ?? '';
    }

    /** Where a file belongs by the manifest, its folder or its ending, or null when only what the pages load can tell. */
    private function settled(string $path): ?string
    {
        if ($path === '' || $this->alwaysPrivate($path)) return self::BACK;
        foreach ($this->withhold ?? [] as $pattern) if (self::covers($pattern, $path)) return self::BACK;
        // What the manifest says is the whole answer: which files are the pages', which stay, or which folder the backend is in.
        if ($this->frontendRoot !== '') return str_starts_with($path, $this->frontendRoot . '/') || isset($this->named[$path]) ? self::FRONT : self::BACK;
        if ($this->withhold !== null || !$this->mixed || isset($this->named[$path]) || $path === $this->main) return self::FRONT;
        if (in_array(strstr($path, '/', true), self::FRONT_FOLDERS, true)) return self::FRONT;
        if ($this->mainFolder !== '' && str_starts_with($path, $this->mainFolder . '/')) return self::FRONT;
        return preg_match(self::PAGE_ASSET, $path) === 1 ? self::FRONT : null;
    }

    /** The backend's own folders and files, and what no visitor of any app is sent. */
    private function alwaysPrivate(string $path): bool
    {
        if (isset($this->exactPrivate[$path])) return true;
        if ($this->backendRoot !== '' && ($path === $this->backendRoot || str_starts_with($path, $this->backendRoot . '/'))) return true;
        if (preg_match('#^(?:__softn_generated__/)?(?:server|backend|private|db|database|migrations)/#', $path) === 1) return true;
        if (preg_match('#(?:^|/)\.git(?:/|$)#', $path) === 1) return true;
        return preg_match('#(?:^|/)(?:\.htaccess|\.htpasswd|\.env(?:\.[^/]*)?|\.npmrc|\.yarnrc|\.pypirc|\.netrc|cargo\.toml|cargo\.lock|composer\.json|composer\.lock|(?:database\.)?seed\.json)$|\.(?:php|phtml|php5|php7|php8|pht|phps|phar|inc|tpl|rs|py|logic|db|sqlite|sqlite3|sql|ini|bak|log|sh|pem|key|secret|toml|yaml|yml)$|\.(?:db|sqlite|sqlite3)-(?:wal|shm|journal)$#', $path) === 1;
    }

    /** `withhold` as the private host reads its own: a path, a folder (`notes/`), or a name with `*` and `?` in it. */
    private static function covers(string $pattern, string $path): bool
    {
        if (str_ends_with($pattern, '/')) return str_starts_with($path, $pattern);
        if (strpbrk($pattern, '*?') === false) return $pattern === $path;
        return preg_match('#^' . strtr(preg_quote($pattern, '#'), ['\*' => '.*', '\?' => '.']) . '$#Ds', $path) === 1;
    }

    // What the pages load.

    /**
     * Take from `$open` the files a page loads: named by a `src` or `href` in
     * its markup, or by an import, a fetch, a Worker or a `new URL` in a script
     * reached that way. Nothing is run, so a name a script puts together is not
     * found; and a name that is only text, in a page or in a string, is none.
     *
     * @param array<int, true> $open
     */
    private function follow(array &$open): void
    {
        $queue = [];
        $seen = [];
        // Each with the folder its addresses are read from, which a script takes from the page that loads it.
        $add = function (int $i, array $folders) use (&$queue, &$seen): void {
            if (isset($seen[$i])) return;
            $seen[$i] = true;
            $queue[] = [$i, $folders];
        };
        if (preg_match(self::PAGE, $this->main) === 1) $add($this->at[$this->main], [self::folder($this->main)]);
        foreach ($this->paths as $i => $path) {
            if ($this->places[$i] === self::FRONT && preg_match(self::PAGE, $path) === 1) $add($i, [self::folder($path)]);
        }
        $serverPages = array_keys(preg_grep(self::SERVER_PAGE, $this->paths));
        $left = self::MAX_TEXT;
        $names = 0;
        for ($next = 0; $open !== []; $next++) {
            if (!isset($queue[$next])) {
                // The pages themselves are done. What a server fills in comes last: a library of its own can hold a great deal.
                if ($serverPages === []) return;
                $i = array_shift($serverPages);
                $add($i, [self::folder($this->paths[$i]), '']);
                if (!isset($queue[$next])) { $next--; continue; }
            }
            [$i, $folders] = $queue[$next];
            $queue[$next] = null;
            $text = ($this->read)($i, $left);
            if ($text === null) { $this->stopped = true; continue; }
            $left -= strlen($text);
            $script = preg_match(self::SCRIPT, $this->paths[$i]) === 1;
            foreach ($script ? self::namesInScript($text) : self::namesInPage($text) as [$how, $name]) {
                if (++$names > self::MAX_NAMES) { $this->stopped = true; return; }
                $own = $script && ($how === 'import' || $how === 'url');
                $found = $this->find($how, $name, $own ? [self::folder($this->paths[$i])] : $folders);
                if ($found === null || $this->places[$found] === self::BACK) continue;
                $this->places[$found] = self::FRONT;
                unset($open[$found]);
                $path = $this->paths[$found];
                if (preg_match(self::PAGE, $path) === 1) $add($found, [self::folder($path)]);
                // A worker is a page of its own: what it fetches is beside it.
                elseif (preg_match(self::SCRIPT, $path) === 1) $add($found, $how === 'worker' || $how === 'url' ? [self::folder($path)] : $folders);
            }
        }
    }

    /**
     * The file an address names, seen from the first of these folders that has it.
     *
     * @param list<string> $folders
     */
    private function find(string $how, string $name, array $folders): ?int
    {
        $name = trim(substr($name, 0, strcspn($name, '?#')));
        if ($name === '' || strlen($name) > 1024 || preg_match('#^(?:[a-z][a-z0-9+.-]*:|//)#i', $name) === 1) return null;
        // `react` is a package, not a file.
        if ($how === 'import' && preg_match('#^\.{0,2}/#', $name) !== 1) return null;
        if (str_contains($name, '%')) $name = rawurldecode($name);
        foreach ($name[0] === '/' ? [''] : $folders as $folder) {
            $path = self::path("$folder/$name");
            foreach ($how === 'import' ? self::IMPORT_ENDINGS : ($how === 'link' ? ['', '/index.html'] : ['']) as $ending) {
                if (isset($this->at[$path . $ending])) return $this->at[$path . $ending];
            }
        }
        return null;
    }

    /**
     * What a page's markup names in a `src` or `href`, and what the scripts
     * written in it load. A comment, a style sheet and the text between tags
     * name nothing. One pass, however the page is broken.
     *
     * @return Generator<int, array{0: string, 1: string}>
     */
    private static function namesInPage(string $html): Generator
    {
        for ($at = 0; ($at = strpos($html, '<', $at)) !== false;) {
            if (substr($html, $at, 4) === '<!--') {
                $at = strpos($html, '-->', $at + 4);
                if ($at === false) return;
                continue;
            }
            if (preg_match('/\G<([a-z][a-z0-9:-]*+)/i', $html, $m, 0, $at) !== 1) { $at++; continue; }
            $at += strlen($m[0]);
            $tag = strtolower($m[1]);
            $type = '';
            while (preg_match('~\G[\s/]*+([^\s/>=]++|=)(?:\s*+=\s*+(?|"([^"]*+)"|\'([^\']*+)\'|([^\s>"\']++)))?+~', $html, $m, 0, $at) === 1) {
                $at += strlen($m[0]);
                $attribute = strtolower($m[1]);
                if (!isset($m[2])) continue;
                if ($attribute === 'src' || $attribute === 'href') yield ['link', $m[2]];
                elseif ($attribute === 'type') $type = strtolower(trim($m[2]));
            }
            if (!in_array($tag, ['script', 'style', 'title', 'textarea', 'xmp'], true)) continue;
            $end = preg_match("~</$tag~i", $html, $m, PREG_OFFSET_CAPTURE, $at) === 1 ? $m[0][1] : strlen($html);
            if ($tag === 'script' && ($type === '' || $type === 'module' || str_ends_with($type, 'javascript'))) yield from self::namesInScript(substr($html, $at, $end - $at));
            $at = $end;
        }
    }

    /**
     * What a script loads: `import … from 'x'`, `import 'x'`, `export … from
     * 'x'`, `import('x')`, `fetch('x')`, `new Worker('x')` and
     * `new URL('x', import.meta.url)`, each with the address written out. A
     * comment or a string that shows such a line is none. One pass: each of the
     * searches starts where the last one ended.
     *
     * @return Generator<int, array{0: string, 1: string}>
     */
    private static function namesInScript(string $js): Generator
    {
        $text = '(?|"([^"\\\\\n]{1,1024}+)"|\'([^\'\\\\\n]{1,1024}+)\'|`([^`\\\\$\n]{1,1024}+)`)';
        $gap = '(?:\s|/\*[^*]{0,300}+\*/)*+';
        $loads = "~\\G(?:import$gap(?:\\($gap$text$gap(?=[,)])|$text)|from$gap$text|(fetch)$gap\\($gap$text$gap(?=[,)])"
            . "|new\\s++(?:(Worker)$gap\\($gap$text$gap(?=[,)])|(URL)$gap\\($gap$text$gap,{$gap}import\\.meta\\.url))~";
        $alone = '(?<![\w$.\x80-\xff])';
        $code = "~[\"'`/]|(?:$alone(?:import|from|new|fetch)|(?<=\\bwindow\\.|\\bself\\.|\\bglobalThis\\.)fetch)(?![\\w$\\x80-\\xff])~";
        $end = strlen($js);
        // For each `${` that is open, the braces open inside it.
        $inserts = [];
        for ($at = 0; preg_match($inserts === [] ? $code : '~[{}]|' . substr($code, 1), $js, $m, PREG_OFFSET_CAPTURE, $at) === 1;) {
            [$found, $at] = $m[0];
            switch ($found) {
                case '"':
                case "'":
                    // To its end, or the line's: an apostrophe in the text of a tag opens no string.
                    for ($at++; ($at += strcspn($js, "$found\\\n", $at)) < $end && $js[$at] === '\\'; $at = min($end, $at + 2));
                    $at++;
                    break;
                case '{':
                    $inserts[count($inserts) - 1]++;
                    $at++;
                    break;
                case '}':
                    if (--$inserts[count($inserts) - 1] >= 0) { $at++; break; }
                    // The insert ends, and the template it is in goes on.
                    array_pop($inserts);
                case '`':
                    for ($at++; ($at += strcspn($js, '`\\$', $at)) < $end; $at = min($end, $at + 1)) {
                        if ($js[$at] === '`') break;
                        if ($js[$at] === '\\') $at++;
                        elseif (substr($js, $at, 2) === '${') { $inserts[] = 0; $at++; break; }
                    }
                    $at++;
                    break;
                case '/':
                    $at = self::pastSlash($js, $at, $end);
                    break;
                default:
                    if (preg_match($loads, $js, $m, PREG_UNMATCHED_AS_NULL, $at) !== 1) { $at += strlen($found); break; }
                    $at += strlen($m[0]);
                    if (isset($m[4])) yield ['fetch', $m[5]];
                    elseif (isset($m[6])) yield ['worker', $m[7]];
                    elseif (isset($m[8])) yield ['url', $m[9]];
                    else yield ['import', $m[1] ?? $m[2] ?? $m[3]];
            }
            if ($at >= $end) return;
        }
    }

    /** Past the comment, the regular expression or the division that the `/` at `$at` begins. */
    private static function pastSlash(string $js, int $at, int $end): int
    {
        $next = $js[$at + 1] ?? '';
        if ($next === '/') return $at + strcspn($js, "\n", $at);
        if ($next === '*') return ($close = strpos($js, '*/', $at + 2)) === false ? $end : $close + 2;
        // After a value it divides. `</` ends a tag.
        for ($i = $at - 1; $i >= 0 && ctype_space($js[$i]); $i--);
        $before = $i < 0 ? '' : $js[$i];
        $word = $before !== '' && (ctype_alnum($before) || $before === '_' || $before === '$' || ord($before) > 127);
        if ($word && preg_match('/(?<![\w$.])(?:return|typeof|case|in|of|delete|void|throw|new|else|do|instanceof|yield|await)$/D', substr($js, max(0, $i - 11), min($i + 1, 12))) === 1) $word = false;
        if ($word || ($before !== '' && str_contains(')]}"\'`<', $before)) || in_array(substr($js, max(0, $i - 1), 2), ['++', '--'], true)) return $at + 1;
        $class = false;
        for ($at++; ($at += strcspn($js, $class ? "]\\\n" : "/[\\\n", $at)) < $end; $at = min($end, $at + 1)) {
            if ($js[$at] === '/') return $at + 1;
            // None is written over two lines, so this was not one.
            if ($js[$at] === "\n") return $at;
            if ($js[$at] === '\\') $at++;
            else $class = $js[$at] === '[';
        }
        return $end;
    }

    // ── The end of the rule ──

    /** The files of an open bundle. `$prefix` is the folder it was zipped as, or ''. */
    public static function inBundle(ZipArchive $zip, string $prefix, ?array $manifest): self
    {
        $names = [];
        for ($i = 0; $i < $zip->numFiles; $i++) {
            $name = (string) $zip->getNameIndex($i);
            if ($name === '' || str_ends_with($name, '/')) continue;
            $rel = $prefix !== '' && str_starts_with($name, $prefix) ? substr($name, strlen($prefix)) : $name;
            if ($rel !== 'manifest.json') $names[$i] = $rel;
        }
        return new self($names, $manifest, static function (int $i, int $max) use ($zip): ?string {
            return (int) ($zip->statIndex($i)['size'] ?? 0) > $max ? null : (Bundle::readEntryBounded($zip, $i, $max) ?? '');
        });
    }

    /**
     * Why a publish is refused, with the line of manifest.json that settles
     * it, or null when every file has its place.
     */
    public function refusal(): ?string
    {
        $names = $this->unplaced();
        if ($names === []) return null;
        // A folder stands for its files where none of them is the pages'.
        $front = [];
        foreach ($this->all() as $i => $place) {
            if ($place !== self::FRONT) continue;
            for ($dir = $this->paths[$i]; ($cut = strrpos($dir, '/')) !== false;) $front[$dir = substr($dir, 0, $cut)] = true;
        }
        $patterns = [];
        foreach ($names as $name) {
            $pattern = $name;
            for ($cut = 0; ($cut = strpos($name, '/', $cut)) !== false; $cut++) {
                if (isset($front[self::path(substr($name, 0, $cut))])) continue;
                $pattern = substr($name, 0, $cut + 1);
                break;
            }
            $patterns[$pattern] = true;
        }
        $line = (string) json_encode(array_map('strval', array_keys($patterns)), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
        [$these, $them] = count($names) === 1 ? ['this file is', 'it'] : ['these files are', 'them'];
        $root = str_contains($this->main, '/') ? self::folder($this->names[$this->at[$this->main]]) : 'public';
        return "With the backend kept on the server, nothing says who $these for: " . self::some($names) . '. '
            . ($this->stopped ? 'The app has more script than is read to find what its pages load. ' : "No page was found to load $them. ")
            // A line too long to be read is no help: such an app wants a folder.
            . (strlen($line) <= 2000 ? "Say so in manifest.json: \"withhold\": $line keeps $them on the server. Leave out what visitors may have; \"withhold\": [] sends them everything named here. Or, with" : 'Say so in manifest.json: with')
            . " the pages in a folder of their own, \"frontendRoot\": \"$root\" sends that folder alone.";
    }
}
