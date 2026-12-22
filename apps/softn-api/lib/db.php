<?php
/**
 * Where the directory keeps its state: folder JSON metadata, one SQLite file
 * per published app for that app's own data, the uploaded bundles, and a JSON
 * config — all under data/ next to the site, which the web server is told
 * never to serve. Nothing else is required of the host.
 */
declare(strict_types=1);

final class Config
{
    /** @var array<string, mixed>|null */
    private static ?array $values = null;

    /** The data directory, created on first use. */
    public static function dataDir(): string
    {
        static $dir = null;
        if ($dir !== null) return $dir;
        $env = getenv('SOFTN_DATA_DIR');
        $dir = is_string($env) && $env !== '' ? $env : dirname(__DIR__, 2) . '/data';
        // The reply names no path: it goes to anyone who asks, and where the
        // site keeps its private data is not theirs to learn. The operator
        // finds the path in the error log.
        if (!is_dir($dir) && !@mkdir($dir, 0775, true)) {
            error_log("softn-api: the data directory cannot be created: $dir");
            throw new ApiError(503, 'The data directory cannot be created. The server error log names it: create it and let PHP write to it.');
        }
        if (!is_writable($dir)) {
            error_log("softn-api: the data directory is not writable: $dir");
            throw new ApiError(503, 'The data directory is not writable. The server error log names it: let PHP write to it.');
        }
        return $dir;
    }

    /** @return array<string, mixed> */
    private static function defaults(bool $withSecrets): array
    {
        $d = [
            // Who may say where a request came from: the addresses and
            // CIDR ranges (IPv4 and IPv6) of the proxies in front of this
            // host, whose X-Forwarded-For is believed. Empty trusts nobody.
            // `trustProxy: true` is the older switch and means the peer
            // this request came in on, whoever it is; see README.
            'trustedProxies' => [],
            'trustProxy' => false,
            'siteName' => 'SoftN',
            // The request limits, in bytes; how each route gets one is
            // Limits in http.php and the Limits section of the README.
            // A config.json written by an earlier version carries the old
            // 48 MB maxJsonBytes; lower it to this by hand.
            'maxBundleBytes' => 64 * 1024 * 1024,
            'maxThumbnailBytes' => 2 * 1024 * 1024,
            'maxThumbnailSide' => 8192,
            'maxThumbnailPixels' => 16 * 1000 * 1000,
            'maxJsonBytes' => 256 * 1024,
            'maxBackendBodyBytes' => 10 * 1024 * 1024,
            // Whether the server executes ZIPP safe-sandbox backends for apps whose
            // data/apps/.../<slug>/app.json sets hosting to "server" or "hybrid".
            'allowServerHosting' => true,
            // Whether public publishers (/publish, AI Studio, Builder, POST/PATCH /api/apps)
            // may opt into server/hybrid hosting. Off by default for security: published apps
            // always download to and run locally inside the visitor's browser sandbox unless
            // the site owner explicitly sets "hosting" in the app's data JSON (app.json) or
            // enables this setting in data/config.json.
            'allowPublicServerHosting' => false,
            // How apps are stored on disk under data/apps/:
            //   'categorized' -> data/apps/<category>/[<subcategory>/]<slug>/
            //   'flat'        -> data/apps/<slug>/
            //   'auto'        -> categorized whenever category folders exist, else flat.
            'folderLayout' => 'auto',
            // When true (or SOFTN_AUTO_THUMB=1), apps missing a thumb.* image
            // schedule a background headless browser capture via scripts/demos/auto-thumb.mjs.
            'autoThumbnail' => false,
            'autoThumbnailBaseUrl' => null,
            // A Server-Timing header on every response with the catalogue's
            // lock wait and hold, boot, cache rebuild and commit times —
            // what scripts/bench/catalog-bench.mjs reads. Off unless asked.
            'debugTimings' => false,
            'maxVersionsPerApp' => 50,
            // Past that number the oldest after version 1 goes to make room. False refuses the new one instead.
            'dropOldVersions' => true,
            'storage' => [
                'maxCollections' => 32,
                'maxRecordsPerCollection' => 20000,
                'maxRecordBytes' => 16 * 1024,
                'maxDatabaseBytes' => 64 * 1024 * 1024,
                'maxQueryLimit' => 200,
            ],
            'limits' => [
                // [count, seconds] per visitor
                'publish' => [10, 3600],
                'version' => [30, 3600],
                // A wrong edit key given to git. A key cannot be guessed;
                // this is for what a run of them costs.
                'gitKey' => [30, 3600],
                // Replacing an edit key (POST /apps/{slug}/key); an owner
                // replacing the key of every app they hold, at once.
                'rekey' => [30, 3600],
                'comment' => [10, 600],
                'rate' => [60, 600],
                'run' => [120, 60],
                'suggest' => [5, 3600],
                'storageRead' => [600, 60],
                'storageWrite' => [120, 60],
                'hostedBackend' => [240, 60],
            ],
            // Empty data/ folder by default: demos are optional and only seeded when
            // explicitly opted in via `seedDemos: true`, `npm run install:demos`, or a
            // `--with-demos` site build that places demos/index.json beside api/.
            'seedDemos' => is_file(dirname(__DIR__, 2) . '/demos/index.json'),
        ];
        if ($withSecrets) {
            // Both are generated once. The salt keys the visitor hashes; the
            // admin key is what the site owner presents to moderate.
            $d = ['salt' => bin2hex(random_bytes(16)), 'adminKey' => bin2hex(random_bytes(20))] + $d;
        }
        return $d;
    }

    /** @return array<string, mixed> */
    private static function load(): array
    {
        if (self::$values !== null) return self::$values;
        $path = self::dataDir() . '/config.json';
        // Fast path: config.json is atomically replaced by rename(), so once salt & adminKey
        // are initialized we can read it lock-free without contending on config.lock every request.
        if (is_file($path)) {
            $decoded = Catalog::readJson($path);
            if (is_array($decoded) && isset($decoded['salt'], $decoded['adminKey'])) {
                self::$values = array_replace_recursive(self::defaults(false), $decoded);
                return self::$values;
            }
        }
        $lock = fopen(self::dataDir() . '/config.lock', 'c');
        if (!$lock || !flock($lock, LOCK_EX)) throw new ApiError(503, 'Cannot lock configuration.');
        try {
            $defaults = self::defaults(true);
            $values = $defaults;
            $decoded = null;
            if (is_file($path)) {
                $decoded = Catalog::readJson($path);
                if (is_array($decoded)) $values = array_replace_recursive($defaults, $decoded);
            }
            if (!is_file($path) || !is_array($decoded) || !isset($decoded['salt'], $decoded['adminKey'])) {
                Catalog::writeJson($path, $values);
            }
            self::$values = $values;
            return $values;
        } finally {
            flock($lock, LOCK_UN);
            fclose($lock);
        }
    }

    public static function get(string $key, mixed $default = null): mixed
    {
        $values = self::load();
        $cur = $values;
        foreach (explode('.', $key) as $part) {
            if (!is_array($cur) || !array_key_exists($part, $cur)) return $default;
            $cur = $cur[$part];
        }
        return $cur;
    }

    /** A visitor's identity for limits and one-rating-per-person: a salted hash, never the address. */
    public static function visitorHash(string $ip): string
    {
        return substr(hash('sha256', self::get('salt') . '|' . $ip), 0, 32);
    }

    /**
     * The key a visitor's rate limits count under. An IPv4 address is one
     * visitor; an IPv6 address is counted by its /64, because one subscriber
     * is handed a whole /64 (often more) and picks a fresh address in it at
     * will — keyed by the full address, every request could come from a new
     * "visitor" and no limit held. A rating is counted the same way (one
     * vote per /64); a storage owner is the visitor token, not an address.
     */
    public static function limitKey(string $ip): string
    {
        return self::visitorHash(Net::limitBucket($ip));
    }

    /**
     * The key publishing counts under: an IPv6 address by its /56. A
     * subscriber is often handed a /56 (256 /64s), and counted by the /64 one
     * could publish 256 times the limit's bundles and versions an hour. Votes,
     * runs and comments stay per /64, where a neighbour's limit is not yours.
     */
    public static function publishKey(string $ip): string
    {
        return self::visitorHash(Net::limitBucket($ip, 56));
    }

    /** The network a visitor is in (Net::network), as limitKey has the visitor. */
    public static function networkKey(string $ip): string
    {
        return self::visitorHash(Net::network($ip));
    }

    /**
     * Refuse a write of `$bytes` that would leave the data directory's disk
     * with less than `minFreeBytes` free (256 MiB unless config.json says;
     * 0 turns the check off). The limits are per visitor and per app, and
     * nothing bounded the whole: enough addresses publishing bundles,
     * versions and store writes at the limits' pace filled the disk, and a
     * full disk fails every write the directory makes, its own metadata's
     * among them. A disk whose free space cannot be read is not refused.
     */
    public static function requireRoom(int $bytes = 0, ?string $dir = null): void
    {
        $short = self::shortOfRoom($bytes, $dir);
        if ($short === null) return;
        error_log(sprintf('softn-api: refused a write of %d bytes: %d bytes free, below minFreeBytes (%d)', $bytes, $short[0], $short[1]));
        throw new ApiError(507, 'The directory has no room for this right now. Try again later.');
    }

    /**
     * requireRoom's question without its refusal, for a write the request
     * can go without: a cache's. Those went past the floor (a page rendered
     * for a visitor, the sitemap), so on a disk already below it every page
     * asked for took a little more of what was left. Nothing is logged: the
     * page is served either way, and one line a page view is no use to anyone.
     */
    public static function hasRoom(int $bytes = 0, ?string $dir = null): bool
    {
        return self::shortOfRoom($bytes, $dir) === null;
    }

    /** Null when a write of `$bytes` leaves the floor free; otherwise what is free and the floor. @return array{0: int, 1: int}|null */
    private static function shortOfRoom(int $bytes, ?string $dir): ?array
    {
        $floor = (int) self::get('minFreeBytes', 256 * 1024 * 1024);
        if ($floor <= 0) return null;
        $free = @disk_free_space($dir ?? self::dataDir());
        if ($free === false) return null;
        return $free - max(0, $bytes) < $floor ? [(int) $free, $floor] : null;
    }

    public static function isAdmin(?string $presented): bool
    {
        $key = self::get('adminKey');
        return is_string($presented) && is_string($key) && $presented !== '' && hash_equals($key, $presented);
    }
}

final class Db
{
    public static function open(string $path): PDO
    {
        if (!extension_loaded('pdo_sqlite')) {
            error_log('softn-api: the pdo_sqlite extension is not loaded; per-app storage needs it');
            throw new ApiError(503, "This server's PHP has no pdo_sqlite extension, which server-side storage needs.");
        }
        try {
            $pdo = new PDO('sqlite:' . $path, null, null, [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            ]);
            // Inside the same try: opening a SQLite file reads nothing, so a
            // file that is not a database (truncated, half restored) is only
            // found out by the first statement, and that used to be one of
            // these, outside it — a 500 from the generic handler instead of
            // the answer written below. The timeout comes first, so the
            // switch to WAL waits for another connection instead of failing
            // at once while one is closing.
            $pdo->exec('PRAGMA busy_timeout=5000');
            $pdo->exec('PRAGMA journal_mode=WAL');
            $pdo->exec('PRAGMA synchronous=NORMAL');
            $pdo->exec('PRAGMA foreign_keys=ON');
        } catch (PDOException $e) {
            // PDO's message carries the file's path; it goes to the log only.
            error_log('softn-api: the database cannot be opened: ' . $e->getMessage());
            throw new ApiError(503, 'The database cannot be opened.');
        }
        return $pdo;
    }
    /**
     * Count one use of `$bucket` by `$key` and refuse it past the limit.
     *
     * The counters have a lock of their own, held for this read-modify-write
     * alone. They used to be kept under the catalogue lock, which a request
     * then held until it ended — through the upload that follows a publish
     * or a new version. One client trickling a bundle in held every other
     * request, including every read, for the duration of its upload. Nothing
     * else touches the counters, so nothing else waits on them now.
     *
     * They are kept in 256 small files (`ratelimits/<xx>.json`, by the first
     * byte of the counter's id), each held to RATE_ROWS_PER_FILE. One file
     * for every visitor had no size limit: a run, a rating or a new category
     * counts before anything is checked, keyed by IPv4 address or IPv6 /64,
     * and 65,000 counters were 8.6 MB read, pruned, written and fsynced for
     * every count, a quarter of a second each, and the routes that count
     * after resolving an app's slug do it holding the catalogue lock, so the
     * whole directory waited. A full file drops the counter that ends first:
     * refusing new counters would let one address range lock everyone out,
     * and an address range wide enough to fill one already counts as many
     * visitors.
     */
    private const RATE_ROWS_PER_FILE = 1024;

    public static function rateLimit(string $bucket, string $key): void {
        $limit=Config::get("limits.$bucket");if(!is_array($limit)||count($limit)!==2)return;
        [$max,$window]=array_map('intval',$limit);
        $id=hash('sha256',$bucket.'|'.$key);
        $dir=Config::dataDir().'/ratelimits';
        if(!is_dir($dir)&&!@mkdir($dir,0775,true)&&!is_dir($dir))throw new ApiError(503,'The directory is busy.');
        $file=$dir.'/'.substr($id,0,2);
        $lock=fopen("$file.lock",'c');
        if(!$lock||!flock($lock,LOCK_EX))throw new ApiError(503,'The directory is busy.');
        try {
            $path="$file.json";$rows=Catalog::readJson($path);$now=time();
            foreach($rows as $k=>$r)if($now>=$r['expires'])unset($rows[$k]);
            $r=$rows[$id]??null;
            if($r===null){
                while(count($rows)>=self::RATE_ROWS_PER_FILE){
                    $first=null;foreach($rows as $k=>$row)if($first===null||$row['expires']<$rows[$first]['expires'])$first=$k;
                    unset($rows[$first]);
                }
                $r=['count'=>0,'expires'=>$now+$window];
            }
            if($r['count']>=$max)throw new ApiError(429,'Too many requests; try again in a little while.',['retryAfter'=>max(1,$r['expires']-$now)]);
            $r['count']++;$rows[$id]=$r;Catalog::writeJson($path,$rows);
        } finally {flock($lock,LOCK_UN);fclose($lock);}
    }
}
