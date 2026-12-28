<?php
/**
 * The request/response plumbing the directory API is built on.
 *
 * One PHP script answers everything under /api/. It was written for the
 * hosting softn.com actually deploys to — a document root on Apache, uploaded
 * as a zip — so it needs nothing beyond PHP with pdo_sqlite and zip, and it
 * keeps every piece of state in files under data/. There are no accounts and
 * no session: a publisher is whoever holds the edit key handed out at publish
 * time, and everyone else is a visitor identified only by a salted hash of
 * their address, kept just long enough to rate-limit and to count one rating
 * per person.
 */
declare(strict_types=1);

final class ApiError extends RuntimeException
{
    public int $status;
    /** @var array<string, mixed> */
    public array $extra;

    /** @param array<string, mixed> $extra */
    public function __construct(int $status, string $message, array $extra = [])
    {
        parent::__construct($message);
        $this->status = $status;
        $this->extra = $extra;
    }
}

/**
 * How much of a request the API is willing to take, in one place.
 *
 * The byte limits live in data/config.json (`maxJsonBytes`, `maxBundleBytes`,
 * `maxThumbnailBytes`, `maxThumbnailSide`, `maxThumbnailPixels`); what is
 * decided here is which limit a route gets, before a byte of its body is
 * read. A route that carries no file — a comment, a storage operation, a
 * PATCH — gets the JSON limit, which is small. A route that takes a bundle
 * gets an envelope wide enough for the bundle and a thumbnail in base64
 * plus the fields; the thumbnail route, the same for one image. The raw
 * bundle body and the decoded bundle are held to `maxBundleBytes` itself,
 * whatever they arrived wrapped in.
 *
 * These are the API's own limits. PHP's `post_max_size` and
 * `upload_max_filesize`, and whatever the web server in front sets, have to
 * be at least the bundle envelope or the host refuses (or silently drops)
 * an upload the API would have taken; api/.user.ini asks for 64 MB and
 * `GET /api/health` reports whether the host agrees (`limits.hostAligned`).
 */
final class Limits
{
    /** Game Studio submits a single generated scene with a bundled SDK and optional cover. */
    public const STUDIO_BUNDLE = 2 * 1024 * 1024;
    public const PROJECT_BUNDLE = 12 * 1024 * 1024;

    /** Overhead of base64 on `$bytes`, with room for a data: URL prefix. */
    public static function base64Of(int $bytes): int
    {
        return intdiv($bytes + 2, 3) * 4 + 128;
    }

    public static function json(): int
    {
        return max(1024, (int) Config::get('maxJsonBytes', 256 * 1024));
    }

    public static function bundle(): int
    {
        return max(1024, (int) Config::get('maxBundleBytes', 64 * 1024 * 1024));
    }

    public static function thumbnail(): int
    {
        return max(1024, (int) Config::get('maxThumbnailBytes', 2 * 1024 * 1024));
    }

    /** The longest side an uploaded image may declare, in pixels. */
    public static function imageSide(): int
    {
        return max(1, (int) Config::get('maxThumbnailSide', 8192));
    }

    /** The most pixels an uploaded image may declare (width × height). */
    public static function imagePixels(): int
    {
        return max(1, (int) Config::get('maxThumbnailPixels', 16 * 1000 * 1000));
    }

    /** The JSON body of a route that takes a bundle: bundle and thumbnail in base64, and the fields. */
    public static function bundleEnvelope(): int
    {
        return self::base64Of(self::bundle()) + self::base64Of(self::thumbnail()) + self::json();
    }

    /** The JSON body of the thumbnail route: the image in base64 and the fields. */
    public static function imageEnvelope(): int
    {
        return self::base64Of(self::thumbnail()) + self::json();
    }

    /** The body limit of a hosted container backend route. */
    public static function backend(): int
    {
        return max(64 * 1024, (int) Config::get('maxBackendBodyBytes', 10 * 1024 * 1024));
    }

    /**
     * The body limit of a route, from the method and path alone. The routes
     * are matched the way index.php matches them; a route not named here is
     * one that carries fields at most.
     */
    public static function bodyLimit(string $method, string $path): int
    {
        if ($method === 'POST' && $path === '/admin/agent/studio') return min(self::PROJECT_BUNDLE, self::bundle()) + 16384;
        if ($method === 'POST' && $path === '/admin/agent/checkpoint') return min(24 * 1024 * 1024, self::bundleEnvelope());
        if (preg_match('#^/apps/[^/]+/backend(?:/.*)?$#', $path)) return self::backend();
        if ($method === 'POST' && preg_match('#^/apps(?:/[^/]+/(?:versions|remix))?$#', $path)) return self::bundleEnvelope();
        if ($method === 'POST' && preg_match('#^/git/[^/]+/git-receive-pack$#', $path)) return self::bundleEnvelope();
        if ($method === 'POST' && preg_match('#^/apps/[^/]+/thumbnail$#', $path)) return self::imageEnvelope();
        return self::json();
    }

    /** An ini size ("64M", "2G", "8388608") in bytes; null when unset or unlimited. */
    public static function iniBytes(string $key): ?int
    {
        $raw = ini_get($key);
        if (!is_string($raw)) return null;
        $raw = trim($raw);
        if ($raw === '' || $raw === '-1') return null;
        if (!preg_match('/^(\d+)\s*([kmgKMG]?)$/', $raw, $m)) return null;
        $n = (int) $m[1];
        $n *= match (strtolower($m[2])) { 'k' => 1024, 'm' => 1024 * 1024, 'g' => 1024 * 1024 * 1024, default => 1 };
        return $n > 0 ? $n : null;
    }

    /** Whether PHP's own upload limits cover the widest body the API accepts. */
    public static function hostAligned(): bool
    {
        $post = self::iniBytes('post_max_size');
        $upload = self::iniBytes('upload_max_filesize');
        return ($post === null || $post >= self::bundleEnvelope()) && ($upload === null || $upload >= self::bundle());
    }

    /** The limits as /api/health reports them. @return array<string, mixed> */
    public static function describe(): array
    {
        return [
            'json' => self::json(),
            'bundle' => self::bundle(),
            'thumbnail' => self::thumbnail(),
            'bundleEnvelope' => self::bundleEnvelope(),
            'imageEnvelope' => self::imageEnvelope(),
            'imageSide' => self::imageSide(),
            'imagePixels' => self::imagePixels(),
            'hostAligned' => self::hostAligned(),
        ];
    }

    public static function human(int $bytes): string
    {
        if ($bytes >= 1024 * 1024) return rtrim(rtrim(number_format($bytes / 1048576, 1, '.', ''), '0'), '.') . ' MB';
        if ($bytes >= 1024) return rtrim(rtrim(number_format($bytes / 1024, 1, '.', ''), '0'), '.') . ' KB';
        return "$bytes bytes";
    }
}

/**
 * Temporary files the request makes for itself: a raw bundle spooled from
 * the body, a decoded base64 bundle. PHP removes a multipart upload's file
 * when the request ends; these it does not know about, so every one is
 * recorded here and removed at shutdown whatever the request went on to do
 * — a refusal that throws out of a handler, a fatal, a bundle that turned
 * out not to be one. A caller that is done with one sooner discards it.
 */
/**
 * Which origins may use which routes.
 *
 * Every route anyone may call answers any origin: the runtime under /web/,
 * a page elsewhere revalidating a bundle, a script publishing from anywhere.
 * The routes that take an edit key or the admin key do not: a page on
 * another origin must not be able to drive them with a key a visitor pasted
 * into it, nor read what they answer. Those routes answer the site's own
 * origin — `siteOrigin` in data/config.json, or failing that the origin
 * this request was addressed to, so a site with no configuration keeps
 * working from its own pages — and the origins `allowedOrigins` lists. A site
 * that also answers at `www.` in front of its name, or without it, answers
 * its own pages there as well.
 */
final class Cors
{
    /**
     * The routes a page elsewhere may not use: the ones that take an edit key
     * or the admin key, and the ones the site's own pages use to speak for a
     * visitor (publish, remix, comment, rate, count a play, suggest a
     * category). Open to every origin, any page on the web could have its
     * visitors' browsers rate an app, comment on it, count plays or publish,
     * each visitor a new voter and a new rate-limit bucket: one busy page
     * elsewhere filled an app's average, its trending place or its comments.
     * A script with no Origin header still uses them all.
     */
    public static function restricted(string $method, string $path): bool
    {
        if (str_starts_with($path, '/admin/')) return true;
        if ($method === 'PATCH' || $method === 'DELETE' || $method === 'PUT') return true;
        if ($method === 'POST' && ($path === '/apps' || $path === '/categories')) return true;
        if ($method === 'POST' && str_starts_with($path, '/git/')) return true;
        if (preg_match('#^/apps/[^/]+/backend(?:/.*)?$#', $path)) return true;
        return $method === 'POST' && (bool) preg_match('#^/apps/[^/]+/(versions|thumbnail|key|remix|comments|rating|runs)$#', $path);
    }

    /**
     * Whether `$origin` may use a restricted route. `$requestOrigin` is the
     * origin this request was addressed to (scheme and Host): a page of the
     * site itself, whatever the site is called. A configuration that cannot
     * be read allows the configured origins to be nobody; the request's own
     * origin still counts, so the reply that explains the configuration
     * problem can be read by the page that asked.
     */
    public static function allowed(string $origin, ?string $requestOrigin): bool
    {
        $origin = rtrim($origin, '/');
        if ($origin === '' || $origin === 'null') return false;
        $hasSiteOrigin = false;
        try {
            $site = Config::get('siteOrigin');
            if (is_string($site) && trim($site) !== '') {
                $hasSiteOrigin = true;
                if (strcasecmp($origin, rtrim($site, '/')) === 0) return true;
                if (self::isWwwTwin($origin, trim($site)) && self::isAddressed($origin)) return true;
            }
            $listed = Config::get('allowedOrigins', []);
            foreach (is_array($listed) ? $listed : [] as $o) {
                if (is_string($o) && strcasecmp($origin, rtrim($o, '/')) === 0) return true;
            }
        } catch (Throwable) {
            // The configuration is the 503 the request is about to send: fall back to requestOrigin.
            $hasSiteOrigin = false;
        }
        if (!$hasSiteOrigin && $requestOrigin !== null && strcasecmp($origin, rtrim($requestOrigin, '/')) === 0) return true;
        return false;
    }

    /**
     * Whether two origins are one site with and without `www.`: the same scheme
     * and port, and names that differ in that alone. Both are the site owner's,
     * and people arrive at either.
     */
    public static function isWwwTwin(string $a, string $b): bool
    {
        $a = parse_url(strtolower($a));
        $b = parse_url(strtolower($b));
        if (!is_array($a) || !is_array($b) || !isset($a['scheme'], $a['host'], $b['scheme'], $b['host'])) return false;
        if ($a['scheme'] !== $b['scheme'] || ($a['port'] ?? null) !== ($b['port'] ?? null)) return false;
        return $a['host'] === 'www.' . $b['host'] || $b['host'] === 'www.' . $a['host'];
    }

    /**
     * Whether this request was sent to the name `$origin` has. A page of the
     * site asks the address it was opened at; where the `www.` name is somebody
     * else's server, a page there asks this one by its own name and stays a
     * stranger. Only the name is compared: a proxy may end TLS in front.
     */
    private static function isAddressed(string $origin): bool
    {
        $asked = self::requestOrigin();
        $host = parse_url($origin, PHP_URL_HOST);
        return $asked !== null && is_string($host) && strcasecmp((string) parse_url($asked, PHP_URL_HOST), $host) === 0;
    }

    /** The origin this request was addressed to, from its Host and scheme, or null when it has no Host. */
    public static function requestOrigin(): ?string
    {
        $host = $_SERVER['HTTP_HOST'] ?? null;
        if (!is_string($host) || $host === '' || !preg_match('/^[A-Za-z0-9.\-\[\]:]+$/', $host)) return null;
        return (Request::isHttps() ? 'https' : 'http') . '://' . strtolower($host);
    }
}

final class TempFiles
{
    /** @var array<string, true> */
    private static array $paths = [];
    private static bool $registered = false;

    public static function create(): string
    {
        $tmp = tempnam(sys_get_temp_dir(), 'softn-');
        if ($tmp === false) throw new ApiError(500, 'Could not create a temporary file.');
        self::$paths[$tmp] = true;
        if (!self::$registered) {
            self::$registered = true;
            register_shutdown_function([self::class, 'cleanup']);
        }
        return $tmp;
    }

    public static function spill(string $bytes): string
    {
        $tmp = self::create();
        if (file_put_contents($tmp, $bytes) !== strlen($bytes)) {
            self::discard($tmp);
            throw new ApiError(500, 'Could not write a temporary file.');
        }
        return $tmp;
    }

    public static function discard(string $path): void
    {
        unset(self::$paths[$path]);
        if (is_file($path)) @unlink($path);
    }

    public static function cleanup(): void
    {
        foreach (array_keys(self::$paths) as $p) @unlink($p);
        self::$paths = [];
    }
}

final class Request
{
    /** The most X-Forwarded-For hops that are looked at, from the right. */
    private const MAX_FORWARDED_HOPS = 16;
    /** How much of the body is read at a time. */
    private const CHUNK = 65536;

    public string $method;
    /** The path below /api, always starting with a slash and never ending in one. */
    public string $path;
    /** @var array<string, string> */
    public array $query;
    /** @var array<string, string> lower-cased header names */
    public array $headers;
    public string $ip;
    /** The body limit of this route, settled before the body is touched. */
    private int $bodyLimit = 0;
    private ?string $rawBody = null;
    /** Whether php://input has been read, by whichever reader got there first. */
    private bool $bodyConsumed = false;
    /** @var array<string, mixed>|null */
    private ?array $jsonBody = null;
    private bool $jsonParsed = false;
    /** Whether that decoding kept each field's objects as objects (see Json). */
    private bool $jsonKeepsObjects = false;

    /**
     * Decode the raw request path from REQUEST_URI without PHP parse_url(),
     * collapsing multiple leading slashes so `//admin/stats` cannot bypass
     * route/CORS prefix checks.
     */
    public static function rawDecodedPath(?string $uri = null): string
    {
        $uri ??= (string) ($_SERVER['REQUEST_URI'] ?? '/');
        $rawPath = explode('#', explode('?', $uri, 2)[0], 2)[0];
        if (str_starts_with($rawPath, '//')) {
            // Avoid PHP parse_url('//host/path') scheme-relative confusion: keep leading slash literal.
            $rawPath = '/' . ltrim($rawPath, '/');
        }
        return $rawPath !== '' ? rawurldecode($rawPath) : '/';
    }

    /** Normalized API path matching Request::$path (with optional `/api` prefix stripped). */
    public static function normalizedApiPath(?string $uri = null): string
    {
        $path = self::rawDecodedPath($uri);
        $path = preg_replace('#^/api(?=/|$)#', '', $path) ?? $path;
        return '/' . trim($path, '/');
    }

    public static function fromGlobals(): self
    {
        $r = new self();
        $r->method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
        // Served as /api/... on the site and as /... when the script is the
        // document root of its own host; both are accepted.
        $r->path = self::normalizedApiPath();
        $r->query = [];
        foreach ($_GET as $k => $v) {
            if (is_string($k) && is_string($v)) $r->query[$k] = $v;
        }
        $r->headers = [];
        foreach ($_SERVER as $k => $v) {
            if (str_starts_with($k, 'HTTP_') && is_string($v)) {
                $name = strtolower(str_replace('_', '-', substr($k, 5)));
                $r->headers[$name] = $v;
            }
        }
        if (isset($_SERVER['CONTENT_TYPE']) && is_string($_SERVER['CONTENT_TYPE'])) {
            $r->headers['content-type'] = $_SERVER['CONTENT_TYPE'];
        }
        if (isset($_SERVER['CONTENT_LENGTH']) && is_string($_SERVER['CONTENT_LENGTH'])) {
            $r->headers['content-length'] = $_SERVER['CONTENT_LENGTH'];
        }
        if (in_array($r->path, ['/admin/mcp', '/admin/oauth/token'], true)
            && !isset($r->headers['authorization']) && is_string($_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? null)) {
            $r->headers['authorization'] = $_SERVER['REDIRECT_HTTP_AUTHORIZATION'];
        }
        $r->ip = self::clientIp();
        $r->bodyLimit = Limits::bodyLimit($r->method, $r->path);
        return $r;
    }

    /**
     * The visitor's address, as the configuration says it may be learned.
     *
     * `trustedProxies` in data/config.json lists the peers (addresses or
     * CIDR ranges, IPv4 and IPv6) allowed to say who a request is from; the
     * older `trustProxy: true` means "trust the peer this request came in
     * on, whoever it is", for a host that only its own edge can reach. See
     * resolveClientIp for the walk.
     */
    private static function clientIp(): string
    {
        $socket = $_SERVER['REMOTE_ADDR'] ?? '';
        $xff = $_SERVER['HTTP_X_FORWARDED_FOR'] ?? null;
        $trusted = Config::get('trustedProxies', []);
        return self::resolveClientIp(is_string($socket) ? $socket : '', is_string($xff) ? $xff : null, is_array($trusted) ? $trusted : [], Config::get('trustProxy', false) === true);
    }

    /**
     * Who a request is from, given the peer it arrived on and what it says.
     *
     * X-Forwarded-For is a list every proxy appends to, so the rightmost
     * entry is what the last proxy saw and everything to its left is what
     * the request already carried — which a client may have written itself.
     * The header is believed only when the peer is trusted: `$trustedProxies`
     * names the addresses and ranges that are, and `$trustImmediatePeer`
     * (the old boolean) counts whatever peer this request came in on as
     * trusted. The chain is then walked from the right, skipping every
     * address that is itself a trusted proxy (a hop, not a client), and the
     * first address that is not one is the client. A malformed entry met on
     * the walk, an empty header, a chain of nothing but trusted hops longer
     * than a chain has any business being: the peer's own address, which is
     * always a real one. When every hop is trusted the leftmost is the
     * client — one of our own, but the only answer there is.
     *
     * A client on an untrusted peer therefore cannot pick its identity: its
     * header is not read. A client behind a trusted edge cannot either: what
     * it prepends sits to the left of the entry the edge appended, and the
     * walk stops at that entry. A REMOTE_ADDR that is not an address at
     * all is nobody (0.0.0.0), and nobody is trusted.
     *
     * @param string[] $trustedProxies addresses and CIDR ranges; malformed entries are ignored
     */
    public static function resolveClientIp(string $remoteAddr, ?string $forwardedFor, array $trustedProxies, bool $trustImmediatePeer = false): string
    {
        $peer = Net::normalize($remoteAddr);
        if ($peer === null) return '0.0.0.0';
        $ranges = Net::ranges($trustedProxies);
        $isTrusted = static fn(string $ip): bool => Net::inRanges($ip, $ranges) || ($trustImmediatePeer && $ip === $peer);
        if (!$isTrusted($peer)) return $peer;
        if (!is_string($forwardedFor) || trim($forwardedFor) === '') return $peer;
        $hops = array_map('trim', explode(',', $forwardedFor));
        $seen = 0;
        $leftmost = null;
        for ($i = count($hops) - 1; $i >= 0; $i--) {
            if (++$seen > self::MAX_FORWARDED_HOPS) return $peer;
            $ip = Net::normalize(Net::stripPort($hops[$i]));
            if ($ip === null) return $peer;
            if (!$isTrusted($ip)) return $ip;
            $leftmost = $ip;
        }
        return $leftmost ?? $peer;
    }

    /**
     * Whether this request arrived over HTTPS, honoring X-Forwarded-Proto ONLY when the
     * immediate connecting peer is configured in `trustedProxies` or legacy `trustProxy`.
     */
    public static function isHttps(): bool
    {
        if (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') return true;
        $proto = $_SERVER['HTTP_X_FORWARDED_PROTO'] ?? null;
        if (!is_string($proto) || trim($proto) === '') return false;
        try {
            $peer = Net::normalize((string) ($_SERVER['REMOTE_ADDR'] ?? ''));
            if ($peer === null) return false;
            $trusted = Config::get('trustedProxies', []);
            $trustPeer = Config::get('trustProxy', false) === true;
            if (!$trustPeer && !Net::inRanges($peer, Net::ranges(is_array($trusted) ? $trusted : []))) {
                return false;
            }
        } catch (Throwable) {
            return false;
        }
        $parts = array_values(array_filter(array_map('trim', explode(',', $proto)), static fn(string $v): bool => $v !== ''));
        return $parts !== [] && strcasecmp($parts[count($parts) - 1], 'https') === 0;
    }

    public function header(string $name): ?string
    {
        return $this->headers[strtolower($name)] ?? null;
    }

    public function contentType(): string
    {
        $ct = $this->header('content-type') ?? '';
        return strtolower(trim(explode(';', $ct)[0]));
    }

    /**
     * Whether If-None-Match names this entity tag, so a GET or HEAD can answer
     * 304 instead of sending the representation again (RFC 9110 §13.1.2).
     * The comparison is the weak one the RFC prescribes for this header: a
     * W/ prefix on either side is ignored and only the opaque tags have to be
     * identical, and `*` matches whatever the current representation is. The
     * tags are picked out by their quotes rather than split on commas, since
     * a comma is a legal character inside one.
     */
    public function ifNoneMatch(string $etag): bool
    {
        $raw = $this->header('if-none-match');
        if ($raw === null) return false;
        if (trim($raw) === '*') return true;
        $want = preg_replace('#^W/#', '', trim($etag)) ?? $etag;
        preg_match_all('#"[^"]*"#', $raw, $m);
        foreach ($m[0] as $cand) {
            $norm = preg_replace('/-(?:gzip|br|zstd|deflate)"$/i', '"', $cand) ?? $cand;
            if ($cand === $want || $norm === $want) return true;
        }
        return false;
    }

    /** The body limit this route was given; what a 413 from here names. */
    public function bodyLimit(): int
    {
        return $this->bodyLimit;
    }

    /** The Content-Length the client declared, or null when it declared none (or nonsense). */
    public function declaredLength(): ?int
    {
        $raw = $this->header('content-length');
        if ($raw === null || !preg_match('/^\d{1,18}$/', trim($raw))) return null;
        return (int) trim($raw);
    }

    private static function tooLarge(int $limit, string $what = 'The request body'): ApiError
    {
        return new ApiError(413, "$what is larger than this route accepts (" . Limits::human($limit) . ').', ['limit' => $limit]);
    }

    /**
     * Refuse from the declared length alone, before a byte is read: a
     * Content-Length past the route's limit, or past what PHP itself will
     * pass on. The second is the host's limit, not the API's, and the reply
     * says where to raise it — otherwise the body arrives empty and the
     * publish fails with "no bundle was sent", which is not what happened.
     */
    private function admitDeclared(int $limit, string $what): void
    {
        $declared = $this->declaredLength();
        if ($declared === null) return;
        if ($declared > $limit) throw self::tooLarge($limit, $what);
        $post = Limits::iniBytes('post_max_size');
        if ($post !== null && $declared > $post) {
            throw new ApiError(413, "The request body ($declared bytes) is larger than this host's post_max_size (" . ini_get('post_max_size') . '). Raise post_max_size and upload_max_filesize to at least ' . Limits::human(Limits::bundleEnvelope()) . ' where this host reads them (api/.user.ini, .htaccess or php.ini; see README, Limits).', ['limit' => $post]);
        }
    }

    /**
     * A form body (urlencoded or multipart) held to this route's limit. PHP
     * has read it before the script starts, so this cannot spare the reading;
     * it refuses what was read past the limit, by the length declared or, with
     * none declared, by what the form held.
     */
    public function admitForm(): void
    {
        $this->admitDeclared($this->bodyLimit, 'The request body');
        $size = 0;
        array_walk_recursive($_POST, static function ($value, $key) use (&$size): void {
            $size += strlen((string) $key) + strlen(is_scalar($value) ? (string) $value : '');
        });
        if ($size > $this->bodyLimit) throw self::tooLarge($this->bodyLimit);
    }

    /**
     * php://input in bounded pieces, stopping one byte past `$limit` and
     * refusing there — the rest of an oversized body is never read, whatever
     * the client declared. With `$sink`, each piece goes to the callback
     * instead of a string (a bundle spooled to a file) and the byte count
     * comes back. The count is the bytes actually read: a declared length
     * that does not match it is refused as well, since one of the two is a
     * lie and the reader cannot know which. `$what` names the thing in a
     * refusal. On the command line — the tests drive the reader there, it
     * being the one place a body can be longer than its Content-Length —
     * the body is stdin, which this PHP does not put behind php://input.
     *
     * @param callable(string): void|null $sink
     */
    private function readBounded(int $limit, ?callable $sink = null, string $what = 'The request body'): string|int
    {
        $this->admitDeclared($limit, $what);
        $declared = $this->declaredLength();
        $in = @fopen(PHP_SAPI === 'cli' ? 'php://stdin' : 'php://input', 'rb');
        if ($in === false) return $sink === null ? '' : 0;
        $total = 0;
        $buf = '';
        try {
            while (!feof($in)) {
                $chunk = fread($in, min(self::CHUNK, $limit + 1 - $total));
                if ($chunk === false || $chunk === '') break;
                $total += strlen($chunk);
                if ($total > $limit) throw self::tooLarge($limit, $what);
                if ($sink === null) $buf .= $chunk;
                else $sink($chunk);
            }
        } finally {
            fclose($in);
        }
        if ($declared !== null && $declared !== $total) {
            throw new ApiError(400, "The request body is $total bytes; its Content-Length said $declared.");
        }
        return $sink === null ? $buf : $total;
    }

    /**
     * The body as a string, within the route's limit. A JSON body that has
     * already been decoded, or a raw bundle already spooled to a file, has
     * been consumed: this returns '' rather than reading php://input twice.
     */
    public function body(): string
    {
        if ($this->rawBody === null) {
            if ($this->bodyConsumed) return '';
            $this->bodyConsumed = true;
            $this->rawBody = $this->readBounded($this->bodyLimit);
        }
        return $this->rawBody;
    }

    /**
     * The JSON body, decoded once. The text is not kept after decoding: on a
     * bundle route it is tens of megabytes of base64 that json_decode has
     * already copied into the array, and holding both is what brought the
     * peak close to memory_limit.
     *
     * `$keepObjects` is for a body whose values are stored and handed back
     * (see Json): the body's own fields are an array as ever, and inside
     * each of them an object stays an object, whatever its keys.
     *
     * @return array<string, mixed>
     */
    public function json(bool $keepObjects = false): array
    {
        if (!$this->jsonParsed) {
            $this->jsonParsed = true;
            $this->jsonKeepsObjects = $keepObjects;
            if ($this->contentType() === 'application/json') {
                if ($this->bodyConsumed && $this->rawBody === null) throw new ApiError(400, 'The request body was already read as a bundle.');
                $body = $this->body();
                $this->rawBody = null;
                $decoded = $keepObjects ? Json::decode($body, 64) : json_decode($body, true, 64);
                unset($body);
                // The body itself is its fields by name; `{}` is a body with none.
                if ($decoded instanceof stdClass) $decoded = get_object_vars($decoded);
                if (!is_array($decoded)) throw new ApiError(400, 'The request body is not valid JSON.');
                $this->jsonBody = $decoded;
            } else {
                $this->jsonBody = [];
            }
        }
        // The text is gone by now, so a body decoded the plain way cannot be
        // decoded again: say so, rather than hand back a list for a stored object.
        if ($keepObjects && !$this->jsonKeepsObjects) throw new LogicException('The body was decoded before its handler asked for objects to be kept.');
        return $this->jsonBody ?? [];
    }

    /**
     * A field from wherever it was sent: a JSON body, a form body or the query
     * string, in that order. Publishing from a browser is a multipart form;
     * publishing from a script is usually JSON or a raw bundle with the fields
     * in the query, and none of the handlers should have to know which.
     */
    public function field(string $name): ?string
    {
        $json = $this->json();
        if (array_key_exists($name, $json)) {
            $v = $json[$name];
            if (is_string($v)) return $v;
            if (is_int($v) || is_float($v)) return (string) $v;
            if (is_bool($v)) return $v ? '1' : '0';
            if (is_array($v)) return json_encode($v, JSON_UNESCAPED_UNICODE) ?: null;
            return null;
        }
        if (isset($_POST[$name]) && is_string($_POST[$name])) return $_POST[$name];
        if (isset($this->query[$name])) return $this->query[$name];
        return null;
    }

    /**
     * A key — the edit key or the admin key — from its header or from the
     * body, and never from the query string, unlike field(): a URL is what
     * ends up in access logs, browser history and Referer headers.
     */
    public function credential(string $header, string $field): ?string
    {
        $v = $this->header($header);
        if ($v !== null) return $v;
        // A GET has no body to carry one. The app's listing asks who is
        // reading it (the storage summary depends on that), and must not
        // answer "not valid JSON" to a client that names a content type on a
        // request that sends nothing.
        if ($this->method === 'GET' || $this->method === 'HEAD') return null;
        $json = $this->json();
        if (is_string($json[$field] ?? null)) return $json[$field];
        if (isset($_POST[$field]) && is_string($_POST[$field])) return $_POST[$field];
        return null;
    }

    /**
     * The password of an HTTP Basic sign-in, which is how git presents a key. It never comes from the address. A
     * server in front may hand the header on under another name, or as PHP's own variables, or (Apache to FastCGI or
     * CGI) not at all unless api/.htaccess passes it on.
     */
    public function basicPassword(): ?string
    {
        foreach ([$this->header('authorization'), $_SERVER['HTTP_AUTHORIZATION'] ?? null, $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? null] as $value) {
            if (!is_string($value) || stripos($value, 'basic ') !== 0) continue;
            $decoded = base64_decode(trim(substr($value, 6)), true);
            if (is_string($decoded) && str_contains($decoded, ':')) return substr($decoded, strpos($decoded, ':') + 1);
        }
        $password = $_SERVER['PHP_AUTH_PW'] ?? null;
        return is_string($password) ? $password : null;
    }

    /**
     * The raw body in a temporary file, held to `$limit` as it is written. A body with no declared length (git sends
     * a large push in chunks) is held the same way: readBounded counts what arrives.
     */
    public function bodyFile(int $limit, string $what = 'The request body'): string
    {
        $this->bodyConsumed = true;
        $tmp = TempFiles::create();
        try {
            $out = fopen($tmp, 'wb');
            if ($out === false) throw new ApiError(500, 'Could not write a temporary file.');
            try {
                $this->readBounded($limit, static function (string $chunk) use ($out): void {
                    if (fwrite($out, $chunk) !== strlen($chunk)) throw new ApiError(500, 'Could not write a temporary file.');
                }, $what);
            } finally {
                fclose($out);
            }
        } catch (Throwable $e) {
            TempFiles::discard($tmp);
            throw $e;
        }
        clearstatcache(true, $tmp);
        return $tmp;
    }

    /**
     * The uploaded bundle, as a path to a temporary file. Three ways in: a
     * multipart field named `bundle`, a raw zip as the whole body, or a JSON
     * body with the bytes in `bundleBase64`. Returns null when none was sent.
     * Each way is held to `maxBundleBytes` before the bytes exist in full: a
     * multipart file by its size on disk, a raw body as it is spooled to a
     * file, chunk by chunk, and a base64 field by what its length would
     * decode to, before it is decoded.
     */
    public function bundleFile(): ?string
    {
        $max = Limits::bundle();
        // A multipart body PHP would not read — past post_max_size — arrives
        // here with no file at all, and "no bundle was sent" would be the
        // wrong story. The declared length tells it.
        if ($this->contentType() === 'multipart/form-data' && !isset($_FILES['bundle'])) $this->admitDeclared(Limits::bundleEnvelope(), 'The upload');
        if (isset($_FILES['bundle']) && is_array($_FILES['bundle'])) {
            $f = $_FILES['bundle'];
            $err = (int) ($f['error'] ?? UPLOAD_ERR_NO_FILE);
            if ($err === UPLOAD_ERR_INI_SIZE || $err === UPLOAD_ERR_FORM_SIZE) {
                throw new ApiError(413, 'The bundle is larger than this host accepts (upload_max_filesize is ' . ini_get('upload_max_filesize') . '). Raise it in api/.user.ini or wherever this host reads it; see README, Limits.', ['limit' => Limits::iniBytes('upload_max_filesize')]);
            }
            if ($err !== UPLOAD_ERR_OK) throw new ApiError(400, 'The bundle upload did not complete.');
            $tmp = $f['tmp_name'] ?? '';
            if (!is_string($tmp) || !is_uploaded_file($tmp)) throw new ApiError(400, 'The bundle upload is not readable.');
            if (filesize($tmp) > $max) throw self::tooLarge($max, 'The bundle');
            return $tmp;
        }
        $ct = $this->contentType();
        if ($ct === 'application/octet-stream' || $ct === 'application/zip' || $ct === 'application/x-softn') {
            if ($this->bodyConsumed) return null;
            $tmp = $this->bodyFile($max, 'The bundle');
            if ((int) filesize($tmp) === 0) {
                TempFiles::discard($tmp);
                return null;
            }
            return $tmp;
        }
        if ($ct === 'application/json') {
            $json = $this->json();
            $b64 = $json['bundleBase64'] ?? null;
            if (is_string($b64) && $b64 !== '') {
                // The array's copy goes as soon as this one exists; the
                // decoded bytes are on their way and nothing needs it again.
                unset($this->jsonBody['bundleBase64'], $json);
                // A data: URL prefix is tolerated; a browser hands one over.
                $b64 = preg_replace('#^data:[^,]*,#', '', $b64) ?? $b64;
                if (self::decodedUpperBound($b64) > $max) throw self::tooLarge($max, 'The bundle');
                $bytes = base64_decode($b64, true);
                unset($b64);
                if ($bytes === false) throw new ApiError(400, 'bundleBase64 is not valid base64.');
                if (strlen($bytes) > $max) throw self::tooLarge($max, 'The bundle');
                return TempFiles::spill($bytes);
            }
        }
        return null;
    }

    /** The most bytes a base64 text can decode to, from its length alone. */
    private static function decodedUpperBound(string $b64): int
    {
        return intdiv(strlen(rtrim($b64, "=\r\n\t ")) * 3, 4);
    }

    /**
     * An uploaded image: the multipart field `thumbnail`, or `thumbnailBase64`
     * in a JSON body. Returns [bytes, mime] once validated, or null. The bytes
     * are held to `maxThumbnailBytes` before they exist in full, the same
     * three ways as a bundle; then the header is read for the dimensions the
     * image declares, and one past the side or pixel budget is refused
     * before anything would decode it: Images::shrink does, and so does every
     * browser that lists the app, and a header claiming ten gigapixels is
     * not a picture.
     *
     * @return array{0: string, 1: string}|null
     */
    public function imageUpload(string $field = 'thumbnail'): ?array
    {
        $max = Limits::thumbnail();
        $bytes = null;
        if ($this->contentType() === 'multipart/form-data' && !isset($_FILES[$field]) && $_FILES === [] && $_POST === []) $this->admitDeclared(Limits::imageEnvelope(), 'The upload');
        if (isset($_FILES[$field]) && is_array($_FILES[$field])) {
            $f = $_FILES[$field];
            $err = (int) ($f['error'] ?? UPLOAD_ERR_NO_FILE);
            if ($err === UPLOAD_ERR_NO_FILE) return null;
            if ($err === UPLOAD_ERR_INI_SIZE || $err === UPLOAD_ERR_FORM_SIZE) throw self::tooLarge($max, 'The image');
            if ($err !== UPLOAD_ERR_OK) throw new ApiError(400, 'The image upload did not complete.');
            $tmp = $f['tmp_name'] ?? '';
            if (!is_string($tmp) || !is_uploaded_file($tmp)) throw new ApiError(400, 'The image upload is not readable.');
            if (filesize($tmp) > $max) throw self::tooLarge($max, 'The image');
            // The header first, from the file, before its bytes are in memory.
            $head = (string) file_get_contents($tmp, false, null, 0, 4096);
            $mime = Images::sniff($head);
            if ($mime === null) throw new ApiError(400, 'The image must be a PNG, JPEG, WebP or GIF.');
            Images::checkBudget(@getimagesize($tmp));
            $bytes = (string) file_get_contents($tmp);
        } else {
            $b64 = $this->json()[$field . 'Base64'] ?? null;
            if (!is_string($b64) || $b64 === '') return null;
            unset($this->jsonBody[$field . 'Base64']);
            $b64 = preg_replace('#^data:[^,]*,#', '', $b64) ?? $b64;
            if (self::decodedUpperBound($b64) > $max) throw self::tooLarge($max, 'The image');
            $decoded = base64_decode($b64, true);
            unset($b64);
            if ($decoded === false) throw new ApiError(400, "{$field}Base64 is not valid base64.");
            if (strlen($decoded) > $max) throw self::tooLarge($max, 'The image');
            $mime = Images::sniff($decoded);
            if ($mime === null) throw new ApiError(400, 'The image must be a PNG, JPEG, WebP or GIF.');
            Images::checkBudget(@getimagesizefromstring($decoded));
            $bytes = $decoded;
        }
        return [$bytes, $mime];
    }
}

/**
 * Addresses and ranges, for the trusted-proxy policy: IPv4 and IPv6 alike,
 * compared as the bytes inet_pton gives.
 */
/**
 * JSON for what an app stores, where an object is an object and a list is a
 * list.
 *
 * `json_decode($text, true)` makes one PHP array of both, and an array is
 * written back as a list whenever its keys run 0, 1, 2 and so on, which
 * they do when there are none. An app that stored `{"prefs":{}}` therefore
 * read `{"prefs":[]}`, and one that stored `{"votes":{"0":3,"1":5}}` read
 * `{"votes":[3,5]}`; each then set a named property on what was now a
 * JavaScript array and saved it, and JSON.stringify drops a named property
 * of an array, so the setting was never kept. A record whose own fields
 * were numbered was refused as "not an object".
 */
final class Json
{
    /** JSON text as PHP values in which every object is an object, whatever its keys, and every list a list. */
    public static function decode(string $json, int $depth = 64): mixed
    {
        $value = json_decode($json, false, $depth);
        // A member name PHP cannot hold on an object (one starting with NUL)
        // is still a key an array can have: such text is read as it was.
        if ($value === null && json_last_error() !== JSON_ERROR_NONE) return json_decode($json, true, $depth);
        return $value;
    }

    /** The same value as plain arrays throughout, which is what the request checks expect of everything that is not stored. */
    public static function plain(mixed $value): mixed
    {
        if ($value instanceof stdClass) $value = get_object_vars($value);
        if (is_array($value)) foreach ($value as $k => $v) $value[$k] = self::plain($v);
        return $value;
    }

    /**
     * An object's fields by name, or null for a value that is not an object.
     * A map built in PHP is one, and so is `[]`: an object with no fields,
     * as PHP spells it and as records stored before objects were kept have it.
     *
     * @return array<int|string, mixed>|null
     */
    public static function fields(mixed $value): ?array
    {
        if ($value instanceof stdClass) return get_object_vars($value);
        return is_array($value) && ($value === [] || !array_is_list($value)) ? $value : null;
    }

    /**
     * Fields as the object they are, whatever they are called:
     * `{"0":"a","1":"b"}` is written back as that, not as a list.
     *
     * @param array<int|string, mixed> $fields
     */
    public static function object(array $fields): stdClass|array
    {
        // A name starting with NUL cannot be put on a PHP object; a map
        // holding one is not a list either, and is written as it is.
        foreach ($fields as $name => $_) if (is_string($name) && str_starts_with($name, "\0")) return $fields;
        return (object) $fields;
    }
}

final class Net
{
    /**
     * An address in canonical form, or null for anything that is not one.
     * An IPv4 address carried inside IPv6 (::ffff:10.0.0.7, what a
     * dual-stack listener reports) is folded to the IPv4 it is, so a range
     * written for IPv4 matches it.
     */
    public static function normalize(string $ip): ?string
    {
        $ip = trim($ip);
        if ($ip === '') return null;
        if (str_starts_with($ip, '[') && str_ends_with($ip, ']')) $ip = substr($ip, 1, -1);
        $packed = @inet_pton($ip);
        if ($packed === false) return null;
        if (strlen($packed) === 16 && substr($packed, 0, 12) === "\0\0\0\0\0\0\0\0\0\0\xff\xff") $packed = substr($packed, 12);
        $text = inet_ntop($packed);
        return is_string($text) ? strtolower($text) : null;
    }

    /**
     * What a rate limit counts an address as: an IPv4 address itself, an
     * IPv6 address as its /64 (`2001:db8:1:2::/64`), or as the shorter prefix
     * `$v6Bits` names (a whole number of bytes). Anything that is not an
     * address is returned as it was.
     */
    public static function limitBucket(string $ip, int $v6Bits = 64): string
    {
        $normal = self::normalize($ip);
        if ($normal === null) return $ip;
        $packed = inet_pton($normal);
        if ($packed === false || strlen($packed) !== 16) return $normal;
        $bytes = intdiv(max(8, min(128, $v6Bits)), 8);
        $prefix = inet_ntop(substr($packed, 0, $bytes) . str_repeat("\0", 16 - $bytes));
        return (is_string($prefix) ? $prefix : $normal) . '/' . ($bytes * 8);
    }

    /**
     * The network an address is in, wider than what a rate limit counts it as:
     * the /24 of an IPv4 address, the /48 of an IPv6 one. A site is given a
     * whole /48, and so 65,536 of limitBucket's /64s.
     */
    public static function network(string $ip): string
    {
        $bucket = self::limitBucket($ip, 48);
        return preg_match('/^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}$/D', $bucket, $m) === 1 ? $m[1] . '.0/24' : $bucket;
    }

    /** `1.2.3.4:5678` and `[2001:db8::1]:443` without their ports; anything else as it was. */
    public static function stripPort(string $entry): string
    {
        $entry = trim($entry);
        if (preg_match('/^(\[[0-9a-fA-F:.]+\]):\d{1,5}$/', $entry, $m)) return $m[1];
        if (preg_match('/^(\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}$/', $entry, $m)) return $m[1];
        return $entry;
    }

    /**
     * Ranges as [packed network, prefix bits], from addresses and CIDR
     * strings. An entry that is not one is skipped: a typo in the list must
     * not open the policy, and must not close the rest of it either.
     *
     * @param mixed[] $list
     * @return array<int, array{0: string, 1: int}>
     */
    public static function ranges(array $list): array
    {
        $out = [];
        foreach ($list as $entry) {
            if (!is_string($entry)) continue;
            $entry = trim($entry);
            $bits = null;
            if (str_contains($entry, '/')) {
                [$entry, $suffix] = explode('/', $entry, 2);
                if (!preg_match('/^\d{1,3}$/', $suffix)) continue;
                $bits = (int) $suffix;
            }
            $ip = self::normalize($entry);
            if ($ip === null) continue;
            $packed = inet_pton($ip);
            if ($packed === false) continue;
            $width = strlen($packed) * 8;
            if ($bits === null) $bits = $width;
            if ($bits < 0 || $bits > $width) continue;
            $out[] = [$packed, $bits];
        }
        return $out;
    }

    /** @param array<int, array{0: string, 1: int}> $ranges */
    public static function inRanges(string $ip, array $ranges): bool
    {
        $packed = @inet_pton($ip);
        if ($packed === false) return false;
        foreach ($ranges as [$net, $bits]) {
            if (strlen($net) !== strlen($packed)) continue;
            if (self::prefixMatches($packed, $net, $bits)) return true;
        }
        return false;
    }

    private static function prefixMatches(string $a, string $b, int $bits): bool
    {
        $bytes = intdiv($bits, 8);
        if ($bytes > 0 && substr($a, 0, $bytes) !== substr($b, 0, $bytes)) return false;
        $rest = $bits % 8;
        if ($rest === 0) return true;
        $mask = (0xff << (8 - $rest)) & 0xff;
        return (ord($a[$bytes]) & $mask) === (ord($b[$bytes]) & $mask);
    }
}

final class Response
{
    public int $status;
    /** @var array<string, string> */
    public array $headers;
    public string $body;
    /**
     * The headers every reply carrying bytes a publisher chose goes out with:
     * an icon, a thumbnail, a bundle. They are served from the site's own
     * origin, and an SVG opened as a document runs its scripts there — where
     * the site keeps every edit key the visitor holds. `sandbox` gives such a
     * document an opaque origin and no script; `default-src 'none'` stops it
     * loading anything; nosniff keeps a browser from deciding a bundle is a
     * page. None of it changes an <img>, a download or a fetch. The same
     * policy softn-single-private's softn-serve.php puts on bundle entries.
     */
    public const USER_CONTENT = [
        'Content-Security-Policy' => "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        'X-Content-Type-Options' => 'nosniff',
    ];

    /** When set, the body is streamed from this file instead. */
    public ?string $file = null;
    /** The file, open since the response was built. @var resource|null */
    private $handle = null;
    /** Repeated header pairs (such as multiple Set-Cookie headers) sent verbatim with replace=false. @var list<array{0: string, 1: string}> */
    private array $rawHeaders = [];

    /** @param array<string, string> $headers */
    private function __construct(int $status, array $headers, string $body)
    {
        $this->status = $status;
        $this->headers = $headers;
        $this->body = $body;
    }

    /**
     * A raw HTTP response with explicit header pairs (supporting repeated headers like Set-Cookie).
     *
     * @param list<array{0: string, 1: string}> $headerPairs
     */
    public static function raw(int $status, array $headerPairs, string $body): self
    {
        $r = new self($status, [], $body);
        foreach ($headerPairs as $pair) {
            if (!is_array($pair) || count($pair) < 2) continue;
            $name = (string) $pair[0];
            $value = str_replace(["\r", "\n", "\0"], '', (string) $pair[1]);
            // Never strip NUL bytes from header names (doing so would allow callers' blocklists to be bypassed).
            if ($name === '' || !preg_match('/^[A-Za-z0-9!#$%&\'*+\-.^_`|~]+$/D', $name)) continue;
            $r->rawHeaders[] = [$name, $value];
        }
        return $r;
    }

    /** @param array<string, string> $headers */
    public static function json(mixed $data, int $status = 200, array $headers = []): self
    {
        $encoded = json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
        if ($encoded === false) $encoded = '{"ok":false,"error":"The response could not be encoded."}';
        return new self($status, $headers + [
            'Content-Type' => 'application/json; charset=utf-8',
            'Cache-Control' => 'no-store',
            'X-Robots-Tag' => 'noindex',
        ], $encoded);
    }

    public static function noContent(): self
    {
        return new self(204, ['Cache-Control' => 'no-store'], '');
    }

    /** @param array<string, string> $headers */
    public static function html(string $html, int $status = 200, array $headers = []): self
    {
        // The cross-origin isolation headers are the server's alone: .htaccess and the
        // nginx config set them on every response, and router.php for `php -S`. Sent
        // here as well they arrived twice, and a browser ignores a policy given twice.
        return new self($status, $headers + ['Content-Type' => 'text/html; charset=utf-8'], $html);
    }

    /** @param array<string, string> $headers */
    public static function bytes(string $bytes, string $contentType, array $headers = []): self
    {
        return new self(200, $headers + ['Content-Type' => $contentType], $bytes);
    }

    /** @param array<string, string> $headers */
    public static function file(string $path, string $contentType, array $headers = []): self
    {
        // Opened now, under the catalogue lock, not in send() after it is
        // released: an unpublish or a seed replacing the file in between
        // would otherwise send a body that does not match the length, or
        // none. What the handle is open on is what the length was taken from.
        $fh = @fopen($path, 'rb');
        if ($fh === false) throw new ApiError(404, 'The file is missing.');
        $size = fstat($fh)['size'] ?? filesize($path);
        $r = new self(200, $headers + ['Content-Type' => $contentType, 'Content-Length' => (string) $size], '');
        $r->file = $path;
        $r->handle = $fh;
        return $r;
    }

    /**
     * A 304 for a conditional GET whose validator matched: the headers a
     * cache refreshes its stored copy from and no content, so no
     * Content-Length either — the cache keeps the length it stored. The
     * representation's Content-Type belongs among the headers: PHP adds its
     * text/html default to any response that names none, header_remove()
     * does not stop it, and a cache replaces the headers it holds with the
     * ones a 304 carries (RFC 9111 §4.3.4), so a 304 without one would
     * relabel a stored archive as HTML.
     *
     * @param array<string, string> $headers
     */
    public static function notModified(array $headers): self
    {
        return new self(304, $headers, '');
    }

    public function send(): void
    {
        http_response_code($this->status);
        foreach ($this->headers as $k => $v) header("$k: $v");
        foreach ($this->rawHeaders as [$k, $v]) {
            $multi = in_array(strtolower($k), ['set-cookie', 'link', 'vary', 'www-authenticate'], true);
            header("$k: $v", !$multi);
        }
        if ($this->status === 204 || $this->status === 304) return;
        // HEAD is GET without the content: the same status and headers,
        // Content-Length included, since the length is what HEAD is usually
        // asked for. Apache and nginx would discard the content themselves;
        // PHP's built-in server passes through whatever is printed, so the
        // content is simply never printed. A file response already carries its
        // length; a string body gets one here, where it is known.
        $head = ($_SERVER['REQUEST_METHOD'] ?? '') === 'HEAD';
        if ($this->file !== null) {
            if (!$head && is_resource($this->handle)) fpassthru($this->handle);
            if (is_resource($this->handle)) fclose($this->handle);
            $this->handle = null;
            return;
        }
        if ($head) {
            $hasLen = in_array('content-length', array_map('strtolower', array_keys($this->headers)), true);
            if (!$hasLen) {
                foreach ($this->rawHeaders as [$k, $_]) {
                    if (strtolower($k) === 'content-length') { $hasLen = true; break; }
                }
            }
            if (!$hasLen) {
                header('Content-Length: ' . strlen($this->body));
            }
            return;
        }
        echo $this->body;
    }
}

final class Images
{
    /** The image's MIME type from its bytes, for the four types a thumbnail may be. */
    public static function sniff(string $bytes): ?string
    {
        if (str_starts_with($bytes, "\x89PNG\r\n\x1a\n")) return 'image/png';
        if (str_starts_with($bytes, "\xFF\xD8\xFF")) return 'image/jpeg';
        if (str_starts_with($bytes, 'GIF87a') || str_starts_with($bytes, 'GIF89a')) return 'image/gif';
        if (str_starts_with($bytes, 'RIFF') && substr($bytes, 8, 4) === 'WEBP') return 'image/webp';
        return null;
    }

    /**
     * Refuse an image whose header declares more than the budget: more
     * pixels on a side than `maxThumbnailSide`, or more in all than
     * `maxThumbnailPixels`. `$info` is what getimagesize read from the
     * header — a few bytes, before any decoder would have allocated the
     * width × height × 4 the picture claims. A header getimagesize cannot
     * read is refused too: a file that is not a picture to PHP is not one
     * to the browsers that would show it.
     *
     * @param array<int|string, mixed>|false $info
     */
    public static function checkBudget(array|false $info): void
    {
        if (!is_array($info) || !isset($info[0], $info[1]) || !is_int($info[0]) || !is_int($info[1]) || $info[0] < 1 || $info[1] < 1) {
            throw new ApiError(400, 'The image cannot be read: its header does not say what size it is.');
        }
        [$w, $h] = [$info[0], $info[1]];
        $side = Limits::imageSide();
        $pixels = Limits::imagePixels();
        if ($w > $side || $h > $side || $w * $h > $pixels) {
            throw new ApiError(422, "The image declares itself $w × $h pixels; the directory accepts up to $side on a side and " . number_format($pixels / 1000000, 1) . ' megapixels.', ['width' => $w, 'height' => $h, 'maxSide' => $side, 'maxPixels' => $pixels]);
        }
    }

    /** The widths a picture is copied to: any other would be one more file to make and keep for every app. */
    public const WIDTHS = [200, 320, 640, 960];
    /** How good the copies are, of 100. Beside the picture itself it does not show; 80 took half as much again. */
    public const QUALITY = 60;

    /** Whether this host can make smaller copies of pictures: PHP's GD with WebP, neither function disabled. */
    public static function canShrink(): bool
    {
        return function_exists('imagecreatefromstring') && function_exists('imagewebp');
    }

    /**
     * The most scans a JPEG may have and be decoded here. GD goes over the whole
     * picture once for each. A progressive file has ten, or eighteen in four
     * colours; 120 KB can hold 4,000, and those took a minute.
     */
    private const SCANS = 20;

    /**
     * What GD is to decode for a copy `$width` pixels wide, and how large it is.
     * Empty when the picture itself is the one to send: it is no wider, it moves,
     * it is turned by its Exif, or it is not one whose own header says what the
     * decoding costs. Null when this host has not the memory for it, or its budget
     * is for smaller pictures.
     *
     * The bytes are anybody's, and the decoders take time and memory that PHP
     * neither counts nor limits. So the parts of the file are read here first, and
     * a file with anything in it but an ordinary picture is not handed over.
     *
     * @return array{bytes: string, width: int, height: int}|string|null
     */
    public static function shrinkable(string $bytes, int $width): array|string|null
    {
        $plain = match (self::sniff($bytes)) {
            'image/png' => self::plainPng($bytes),
            'image/jpeg' => self::turned($bytes) ? null : self::plainJpeg($bytes),
            'image/webp' => self::plainWebp($bytes),
            default => null,
        };
        if ($plain === null || $plain['width'] <= $width) return '';
        ['width' => $w, 'height' => $h] = $plain;
        try {
            self::checkBudget([$w, $h]);
        } catch (ApiError) {
            return null;
        }
        // Past memory_limit PHP stops with a fatal error, so the room is worked out
        // first, with what the decoders take beside it. The small picture is held as
        // well as its file.
        $limit = Limits::iniBytes('memory_limit');
        $need = $plain['perPixel'] * $w * $h + 8 * $width * self::heightAt($width, $w, $h) + 3 * strlen($bytes) + 8 * 1024 * 1024;
        if ($limit !== null && memory_get_usage(true) + $need > $limit) return null;
        return isset($plain['data']) && !self::inflatesTo($plain['data'], $plain['rows']) ? '' : $plain;
    }

    /**
     * A picture `shrinkable` gave, as a WebP `$width` pixels wide. Empty when it
     * does not decode.
     *
     * @param array{bytes: string, width: int, height: int} $plain
     */
    public static function shrink(array $plain, int $width): string
    {
        $from = @imagecreatefromstring($plain['bytes']);
        if ($from === false) return '';
        $height = self::heightAt($width, $plain['width'], $plain['height']);
        $to = imagecreatetruecolor($width, $height);
        imagealphablending($to, false);
        imagesavealpha($to, true);
        imagecopyresampled($to, $from, 0, 0, 0, 0, $width, $height, imagesx($from), imagesy($from));
        unset($from);
        ob_start();
        $made = @imagewebp($to, null, self::QUALITY);
        $out = (string) ob_get_clean();
        return $made ? $out : '';
    }

    private static function heightAt(int $width, int $w, int $h): int
    {
        return max(1, (int) round($h * $width / $w));
    }

    /**
     * A PNG with only the chunks that draw it. libpng inflates the text and the
     * colour profile as well, into memory PHP does not count: 1.8 MB of them took
     * 1.8 GB. It also inflates the picture's data to its end, however much more
     * than the picture that is: `rows` is the most it may come to (inflatesTo).
     * Null for one that moves, that is cut short or that needs a chunk not known
     * here.
     *
     * @return array{bytes: string, width: int, height: int, perPixel: int, data: string, rows: int|float}|null
     */
    private static function plainPng(string $bytes): ?array
    {
        if (substr($bytes, 8, 8) !== "\0\0\0\x0dIHDR" || strlen($bytes) < 33) return null;
        [, $w, $h] = unpack('N2', $bytes, 16);
        $kept = substr($bytes, 0, 33);
        $data = '';
        for ($at = 33, $end = strlen($bytes); $at + 12 <= $end; $at += 12 + $length) {
            $length = unpack('N', $bytes, $at)[1];
            if ($length < 0 || $length > $end - $at - 12) return null;
            $type = substr($bytes, $at + 4, 4);
            if ($type === 'acTL') return null;
            if (in_array($type, ['PLTE', 'tRNS', 'IDAT', 'IEND'], true)) $kept .= substr($bytes, $at, 12 + $length);
            // A capital first letter says the picture cannot be drawn without it.
            elseif ($type[0] >= 'A' && $type[0] <= 'Z') return null;
            if ($type === 'IDAT') $data .= substr($bytes, $at + 8, $length);
            if ($type !== 'IEND') continue;
            $bits = ord($bytes[24]) * ([2 => 3, 4 => 2, 6 => 4][ord($bytes[25])] ?? 1);
            return [
                'bytes' => $kept, 'width' => $w, 'height' => $h,
                // The most GD took, with an alpha channel.
                'perPixel' => 8,
                'data' => $data,
                // A byte before each row. Sent in passes there are more rows, all shorter.
                'rows' => 2 * $h * (1 + $w * $bits / 8),
            ];
        }
        return null;
    }

    /** Whether a PNG's data is no more than `$most` bytes when it is inflated. */
    private static function inflatesTo(string $data, int|float $most): bool
    {
        $inflate = inflate_init(ZLIB_ENCODING_DEFLATE);
        // 4 KB of it is 4 MB at the most.
        for ($at = 0; $inflate !== false && $at < strlen($data); $at += 4096) {
            $rows = @inflate_add($inflate, substr($data, $at, 4096), ZLIB_SYNC_FLUSH);
            if ($rows === false || ($most -= strlen($rows)) < 0) return false;
            if (inflate_get_status($inflate) === ZLIB_STREAM_END) return true;
        }
        return $inflate !== false;
    }

    /**
     * A JPEG as it is, when it is whole, of one of the ordinary kinds and has no
     * more scans than those have. The markers are read as libjpeg reads them.
     *
     * @return array{bytes: string, width: int, height: int, perPixel: int}|null
     */
    private static function plainJpeg(string $bytes): ?array
    {
        $frame = null;
        $parts = 0;
        $scans = 0;
        for ($at = 2, $end = strlen($bytes); $at < $end; ) {
            $fill = strspn($bytes, "\xFF", $at);
            $at += $fill;
            if ($fill === 0 || $at >= $end) return null;
            $marker = ord($bytes[$at++]);
            if ($marker === 0xD9) return $frame === null || $scans === 0 ? null : ['bytes' => $bytes] + $frame;
            if ($at + 2 > $end) return null;
            $length = unpack('n', $bytes, $at)[1];
            if ($length < 2 || $at + $length > $end) return null;
            if ($marker >= 0xC0 && $marker <= 0xC2) {
                if ($frame !== null || $length < 8) return null;
                $parts = ord($bytes[$at + 7]);
                if (!in_array($parts, [1, 3, 4], true)) return null;
                // Four bytes a pixel is GD's own picture.
                $frame = ['width' => unpack('n', $bytes, $at + 5)[1], 'height' => unpack('n', $bytes, $at + 3)[1], 'perPixel' => 4];
            } elseif ($marker === 0xDA) {
                if ($frame === null || ++$scans > self::SCANS) return null;
                // A file of several scans is held beside it until the last is read, at two for each colour.
                if ($scans > 1 || ord($bytes[$at + 2]) < $parts) $frame['perPixel'] = 4 + 2 * $parts;
            } elseif (!in_array($marker, [0xC4, 0xDB, 0xDD, 0xFE], true) && ($marker < 0xE0 || $marker > 0xEF)) {
                return null;
            }
            $at += $length;
            if ($marker !== 0xDA) continue;
            // The scan's data, up to the next marker that is not part of it.
            do {
                $at = strpos($bytes, "\xFF", $at);
                if ($at === false) return null;
                $next = $at + strspn($bytes, "\xFF", $at);
                if ($next >= $end) return null;
                $inside = $bytes[$next] === "\0" || ($bytes[$next] >= "\xD0" && $bytes[$next] <= "\xD7");
                if ($inside) $at = $next + 1;
            } while ($inside);
        }
        return null;
    }

    /**
     * A WebP with its lossy picture alone. The lossless kind, which is also how one
     * keeps what is see-through, says nothing of its cost where it can be read:
     * 300 KB of it can ask for hundreds of megabytes of tables.
     *
     * @return array{bytes: string, width: int, height: int, perPixel: int}|null
     */
    private static function plainWebp(string $bytes): ?array
    {
        for ($at = 12, $end = strlen($bytes); $at + 8 <= $end; $at += 8 + $length + ($length & 1)) {
            $length = unpack('V', $bytes, $at + 4)[1];
            if ($length < 0 || $length > $end - $at - 8) return null;
            $type = substr($bytes, $at, 4);
            if (in_array($type, ['VP8X', 'ICCP', 'EXIF', 'XMP '], true)) continue;
            if ($type !== 'VP8 ' || $length < 10 || substr($bytes, $at + 11, 3) !== "\x9d\x01\x2a") return null;
            [, $w, $h] = unpack('v2', $bytes, $at + 14);
            $chunk = substr($bytes, $at, 8 + $length) . ($length & 1 ? "\0" : '');
            return ['bytes' => 'RIFF' . pack('V', 4 + strlen($chunk)) . 'WEBP' . $chunk, 'width' => $w & 0x3fff, 'height' => $h & 0x3fff, 'perPixel' => 8];
        }
        return null;
    }

    /** Whether a JPEG's Exif has it shown turned or mirrored. GD reads the picture without that, and it would lie on its side. */
    private static function turned(string $jpeg): bool
    {
        if (preg_match('/Exif\0\0(?=II\*\0|MM\0\*)/', substr($jpeg, 0, 131072), $m, PREG_OFFSET_CAPTURE) !== 1) return false;
        $tiff = substr($jpeg, $m[0][1] + 6, 65536);
        [$short, $long] = $tiff[0] === 'I' ? ['v', 'V'] : ['n', 'N'];
        $read = static fn(string $as, int $at): int => $at + ($as === $long ? 4 : 2) <= strlen($tiff) ? unpack($as, $tiff, $at)[1] : 0;
        $directory = $read($long, 4);
        for ($i = 0, $n = $read($short, $directory); $i < $n; $i++) {
            $entry = $directory + 2 + 12 * $i;
            if ($read($short, $entry) === 0x0112) return $read($short, $entry + 8) > 1;
        }
        return false;
    }

    public static function extension(string $mime): string
    {
        return match ($mime) {
            'image/png' => 'png',
            'image/jpeg' => 'jpg',
            'image/gif' => 'gif',
            'image/webp' => 'webp',
            'image/svg+xml' => 'svg',
            default => 'bin',
        };
    }

    public static function mimeForExtension(string $ext): string
    {
        return match (strtolower($ext)) {
            'png' => 'image/png',
            'jpg', 'jpeg' => 'image/jpeg',
            'gif' => 'image/gif',
            'webp' => 'image/webp',
            'svg' => 'image/svg+xml',
            default => 'application/octet-stream',
        };
    }
}

/**
 * Plain text as the API keeps it: trimmed, control characters removed, cut to
 * a length. Everything a visitor types passes through here before it is
 * stored, and everything stored is returned as JSON for a client that renders
 * it as text — nothing here is ever interpolated into HTML.
 */
final class Text
{
    public static function clean(?string $value, int $max, bool $multiline = false): string
    {
        if ($value === null) return '';
        $value = str_replace(["\r\n", "\r"], "\n", $value);
        // Made valid UTF-8 first: the pattern below gives null for any invalid
        // byte, and one `%FF` in a name emptied the whole field.
        if (!mb_check_encoding($value, 'UTF-8')) $value = mb_convert_encoding($value, 'UTF-8', 'UTF-8');
        $value = preg_replace($multiline ? '/[^\P{C}\n\t]/u' : '/\p{C}/u', '', $value) ?? '';
        $value = trim($value);
        if (mb_strlen($value) > $max) $value = mb_substr($value, 0, $max);
        return $value;
    }

    /** @return string[] */
    public static function tags(?string $raw, int $maxTags = 8, int $maxLen = 24): array
    {
        if ($raw === null || $raw === '') return [];
        $list = null;
        if (str_starts_with(trim($raw), '[')) {
            $decoded = json_decode($raw, true);
            if (is_array($decoded)) $list = $decoded;
        }
        if ($list === null) $list = explode(',', $raw);
        $out = [];
        foreach ($list as $t) {
            if (!is_string($t)) continue;
            $t = strtolower(self::clean($t, $maxLen));
            $t = preg_replace('/[^a-z0-9][^a-z0-9-]*/', '-', $t) ?? '';
            $t = trim($t, '-');
            if ($t === '' || in_array($t, $out, true)) continue;
            $out[] = $t;
            if (count($out) >= $maxTags) break;
        }
        return $out;
    }
}
