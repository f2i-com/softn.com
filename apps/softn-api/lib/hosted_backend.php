<?php
/**
 * Multi-user server-hosted container backends for apps in `data/`.
 *
 * When an app's `app.json` has `hosting: "server"` or `hosting: "hybrid"` (without
 * an external `backend_url` override), `/api/apps/{slug}/backend/...` executes the
 * bundle's embedded backend strictly inside ZIPP WebAssembly `safe-sandbox` engines
 * via `hosted-backend-runner.mjs` (Node 24 + WAL SQLite in `data/apps/<slug>/backend-data/`).
 *
 * Never executes app code on native OS PHP, Python, or a shell.
 */
declare(strict_types=1);

final class HostedBackend
{
    private const STRIP_RESPONSE_HEADERS = [
        'transfer-encoding' => true,
        'connection' => true,
        'keep-alive' => true,
        'upgrade' => true,
        'proxy-authenticate' => true,
        'proxy-authorization' => true,
        'te' => true,
        'trailers' => true,
        'content-length' => true,
        'status' => true,
        'refresh' => true,
        'clear-site-data' => true,
        'service-worker-allowed' => true,
        'strict-transport-security' => true,
        'content-security-policy' => true,
        'content-security-policy-report-only' => true,
        'x-frame-options' => true,
        'x-content-type-options' => true,
        'cross-origin-opener-policy' => true,
        'cross-origin-embedder-policy' => true,
        'cross-origin-resource-policy' => true,
        'cross-origin-opener-policy-report-only' => true,
        'cross-origin-embedder-policy-report-only' => true,
        'referrer-policy' => true,
        // What a browser keeps for the whole origin once one response has said
        // it, the directory's pages and every other app's with it: where its
        // network errors and policy reports are sent, another server to reach
        // the origin at, which client hints go with every request, how the
        // origin is keyed, and the pins an older browser still honours.
        'nel' => true,
        'report-to' => true,
        'reporting-endpoints' => true,
        'alt-svc' => true,
        'accept-ch' => true,
        'critical-ch' => true,
        'origin-agent-cluster' => true,
        'expect-ct' => true,
        'public-key-pins' => true,
        'public-key-pins-report-only' => true,
        // The browser's own sign-in dialog. It names the directory's host and
        // not the app, and what is typed into it comes back as Authorization,
        // which is passed on to the app's backend: any hosted app could ask a
        // visitor for a password as the directory, and be sent it. The 401 is
        // the app's to answer and stays; the challenge that raises the dialog
        // does not (nor a proxy's, `proxy-authenticate` above).
        'www-authenticate' => true,
        'access-control-allow-origin' => true,
        'access-control-allow-methods' => true,
        'access-control-allow-headers' => true,
        'access-control-expose-headers' => true,
        'access-control-allow-credentials' => true,
        'access-control-max-age' => true,
        'x-powered-by' => true,
    ];

    private const STRIP_REQUEST_HEADERS = [
        'x-admin-key' => true,
        'x-edit-key' => true,
        'x-visitor-token' => true,
        'proxy-authorization' => true,
        'forwarded' => true,
        'x-real-ip' => true,
        'x-original-url' => true,
        'x-rewrite-url' => true,
        'x-http-method-override' => true,
        'x-method-override' => true,
    ];

    private const MAX_RESPONSE_HEADERS = 128;
    private const MAX_SET_COOKIE_HEADERS = 8;
    private const MAX_RESPONSE_HEADER_LEN = 8192;
    private const MAX_RESPONSE_BODY_BYTES = 16 * 1024 * 1024;
    private const MAX_STDOUT_BYTES = 24 * 1024 * 1024;
    private const MAX_STDERR_BYTES = 65536;

    private static function isBlockedResponseHeader(string $lower): bool
    {
        if (isset(self::STRIP_RESPONSE_HEADERS[$lower])) return true;
        return str_starts_with($lower, 'access-control-')
            || str_starts_with($lower, 'x-accel-')
            || str_starts_with($lower, 'x-sendfile')
            || str_starts_with($lower, 'x-litespeed-')
            || str_starts_with($lower, 'x-lighttpd-');
    }

    /**
     * Reconstruct a bounded RFC 7578 multipart/form-data payload when PHP has already
     * parsed php://input into $_POST / $_FILES under enable_post_data_reading=On.
     *
     * @return array{body: string, contentType: string}
     */
    private static function rebuildMultipartBody(int $limit): array
    {
        $boundary = 'softn-mp-' . bin2hex(random_bytes(12));
        $buf = '';
        $append = static function (string $chunk) use (&$buf, $limit): void {
            if (strlen($buf) + strlen($chunk) > $limit) {
                throw new ApiError(413, 'The request body exceeds the maximum allowed size.');
            }
            $buf .= $chunk;
        };
        $escapeParam = static fn(string $s): string => strtr($s, ["\r" => '', "\n" => '', "\0" => '', '\\' => '\\\\', '"' => '\"']);
        $emitField = static function (string $name, mixed $val) use (&$emitField, $append, $boundary, $escapeParam): void {
            if (is_array($val)) {
                foreach ($val as $k => $sub) {
                    $emitField($name . '[' . (string) $k . ']', $sub);
                }
                return;
            }
            $append("--$boundary\r\nContent-Disposition: form-data; name=\"" . $escapeParam($name) . "\"\r\n\r\n" . (string) $val . "\r\n");
        };
        foreach ($_POST as $k => $v) {
            $emitField((string) $k, $v);
        }
        $emitFile = static function (string $field, mixed $name, mixed $type, mixed $tmp, mixed $err) use (&$emitFile, $append, $boundary, $escapeParam, $limit, &$buf): void {
            if (is_array($tmp)) {
                foreach ($tmp as $k => $subTmp) {
                    $emitFile(
                        $field . '[' . (string) $k . ']',
                        is_array($name) ? ($name[$k] ?? '') : '',
                        is_array($type) ? ($type[$k] ?? 'application/octet-stream') : 'application/octet-stream',
                        $subTmp,
                        is_array($err) ? ($err[$k] ?? UPLOAD_ERR_NO_FILE) : UPLOAD_ERR_NO_FILE
                    );
                }
                return;
            }
            $errCode = (int) $err;
            if ($errCode === UPLOAD_ERR_NO_FILE) return;
            if ($errCode === UPLOAD_ERR_INI_SIZE || $errCode === UPLOAD_ERR_FORM_SIZE) {
                throw new ApiError(413, 'The uploaded file exceeds the maximum allowed size.');
            }
            if ($errCode !== UPLOAD_ERR_OK || !is_string($tmp) || $tmp === '' || !is_uploaded_file($tmp)) {
                throw new ApiError(400, 'File upload failed.');
            }
            $sz = @filesize($tmp);
            if ($sz === false || $sz < 0 || strlen($buf) + $sz > $limit) {
                throw new ApiError(413, 'The uploaded file exceeds the maximum allowed size.');
            }
            $bytes = @file_get_contents($tmp);
            if (!is_string($bytes)) {
                throw new ApiError(400, 'Could not read uploaded file.');
            }
            $safeName = $escapeParam((string) $name);
            $safeType = trim((string) preg_replace('/[\r\n\0]+/', '', (string) ($type ?: 'application/octet-stream')));
            if ($safeType === '') $safeType = 'application/octet-stream';
            $append("--$boundary\r\nContent-Disposition: form-data; name=\"" . $escapeParam($field) . "\"; filename=\"$safeName\"\r\nContent-Type: $safeType\r\n\r\n");
            $append($bytes);
            $append("\r\n");
        };
        foreach ($_FILES as $field => $info) {
            if (!is_array($info)) continue;
            $emitFile(
                (string) $field,
                $info['name'] ?? '',
                $info['type'] ?? 'application/octet-stream',
                $info['tmp_name'] ?? '',
                $info['error'] ?? UPLOAD_ERR_NO_FILE
            );
        }
        $append("--$boundary--\r\n");
        return ['body' => $buf, 'contentType' => "multipart/form-data; boundary=$boundary"];
    }

    /** Per-app cookie name prefix isolating hosted app cookies from ambient origin/parent-domain cookies. */
    private static function cookiePrefixFor(string $slug): string
    {
        return 'softn_app_' . substr(hash('sha256', $slug), 0, 8) . '_';
    }

    /**
     * Scope a guest backend's Set-Cookie header strictly to `/api/apps/{slug}/backend`
     * with a per-app name prefix so one hosted app can never overwrite directory cookies
     * or sibling apps' cookies, and ambient site cookies are never forwarded to guests.
     */
    private static function scopeSetCookie(string $raw, string $slug, bool $https): ?string
    {
        $raw = str_replace(["\r", "\n", "\0"], '', $raw);
        if ($raw === '' || strlen($raw) > 4096) return null;
        $parts = explode(';', $raw);
        $nv = trim($parts[0]);
        $eq = strpos($nv, '=');
        if ($eq === false || $eq === 0) return null;
        $name = trim(substr($nv, 0, $eq));
        $value = trim(substr($nv, $eq + 1));
        if ($name === '' || !preg_match('/^[!#$%&\'*+\-.^_`|~0-9A-Za-z]+$/', $name)) return null;
        // __Host- cookies require Path=/; never allow a guest backend to claim root path.
        if (stripos($name, '__Host-') === 0) return null;
        if (stripos($name, '__Secure-') === 0 && !$https) return null;

        $scopedName = self::cookiePrefixFor($slug) . $name;
        $attrs = ["$scopedName=$value"];
        $hasHttpOnly = false;
        for ($i = 1; $i < count($parts); $i++) {
            $attr = trim($parts[$i]);
            if ($attr === '') continue;
            $aEq = strpos($attr, '=');
            $aKey = strtolower(trim($aEq === false ? $attr : substr($attr, 0, $aEq)));
            $aVal = $aEq === false ? '' : trim(substr($attr, $aEq + 1));
            if ($aKey === 'httponly') {
                $hasHttpOnly = true;
                continue;
            }
            // Strict attribute allowlist: permit only validated Max-Age and Expires from guests.
            if ($aKey === 'max-age' && preg_match('/^-?\d{1,12}$/', $aVal) === 1) {
                $attrs[] = "Max-Age=$aVal";
                continue;
            }
            if ($aKey === 'expires' && $aVal !== '' && strlen($aVal) <= 64 && preg_match('/^[A-Za-z0-9,:\- ]+$/', $aVal) === 1) {
                $attrs[] = "Expires=$aVal";
                continue;
            }
        }
        $attrs[] = "Path=/api/apps/$slug/backend";
        $attrs[] = 'SameSite=Lax';
        if ($https) $attrs[] = 'Secure';
        if ($hasHttpOnly) $attrs[] = 'HttpOnly';
        return implode('; ', $attrs);
    }

    /** @param array<string, string> $headers @return array<string, string> */
    private static function scrubRequestHeaders(array $headers, string $slug): array
    {
        $cookiePrefix = self::cookiePrefixFor($slug);
        $prefixLen = strlen($cookiePrefix);
        $safe = [];
        foreach ($headers as $k => $v) {
            $lower = strtolower((string) $k);
            if ($lower === '' || isset(self::STRIP_REQUEST_HEADERS[$lower])) continue;
            if (str_starts_with($lower, 'x-forwarded-') || str_starts_with($lower, 'x-formlogic')) continue;
            if ($lower === 'authorization' && self::isBrowserSignIn((string) $v)) continue;
            if ($lower === 'cookie') {
                // Forward ONLY cookies minted for this exact hosted app (stripping its prefix),
                // discarding all ambient site, SSO, WAF, and parent-domain cookies.
                $kept = [];
                foreach (explode(';', (string) $v) as $pair) {
                    $trimmed = trim($pair);
                    if ($trimmed === '') continue;
                    $eq = strpos($trimmed, '=');
                    if ($eq === false || $eq === 0) continue;
                    $cName = trim(substr($trimmed, 0, $eq));
                    if (str_starts_with($cName, $cookiePrefix)) {
                        $origName = substr($cName, $prefixLen);
                        if ($origName !== '') {
                            $kept[] = $origName . '=' . substr($trimmed, $eq + 1);
                        }
                    }
                }
                if ($kept !== []) {
                    $safe['cookie'] = implode('; ', $kept);
                }
                continue;
            }
            $safe[$lower] = (string) $v;
        }
        return $safe;
    }

    /**
     * Whether an Authorization header is HTTP Basic or Digest: the sign-in a
     * browser keeps for an origin and sends, unasked, with every request to
     * it. A directory behind a password of its own (Basic or Digest auth on
     * the whole site) had that password handed to every hosted app's backend
     * with each request. No hosted app can ask for one of these (its
     * WWW-Authenticate is withheld, above), so one that arrives is the
     * site's and never the app's. Any other scheme is the app's own, a
     * bearer token its frontend sends, and is passed on. Read
     * case-insensitively, as the scheme is (RFC 9110 §11.1), and in every
     * value of a header that was sent more than once.
     */
    private static function isBrowserSignIn(string $value): bool
    {
        return preg_match('/(?:^|,)\s*(?:basic|digest)(?:\s|,|$)/i', $value) === 1;
    }

    /** Acquire a bounded concurrency slot (flock) for hosted sandbox workers. @return resource */
    private static function acquireSlot(string $dataDirRoot)
    {
        $maxSlots = max(1, min(16, (int) Config::get('hostedBackend.maxConcurrent', 4)));
        $slotDir = $dataDirRoot . '/hosted-slots';
        if (!is_dir($slotDir) && !@mkdir($slotDir, 0700, true) && !is_dir($slotDir)) {
            throw new ApiError(503, 'Could not prepare hosted backend slot folder.');
        }
        for ($i = 0; $i < $maxSlots; $i++) {
            $fh = @fopen("$slotDir/slot-$i.lock", 'c');
            if ($fh === false) continue;
            if (@flock($fh, LOCK_EX | LOCK_NB)) {
                return $fh;
            }
            fclose($fh);
        }
        throw new ApiError(503, 'The hosted app backend is busy. Please try again in a moment.', ['retryAfter' => 2]);
    }

    public static function dispatch(Request $req, string $slugGiven, string $subpath): Response
    {
        if (Config::get('allowServerHosting', true) !== true) {
            throw new ApiError(503, 'Server-hosted backends are disabled on this SoftN directory.');
        }

        // Read the raw request body BEFORE acquiring catalog.lock (LOCK_EX) so a slow-POST
        // client trickling up to 10 MiB over the network cannot stall the entire directory.
        $rebuiltMultipartContentType = null;
        if ($req->method === 'GET' || $req->method === 'HEAD') {
            $rawBody = '';
        } else {
            $reqCt = strtolower((string) ($req->header('content-type') ?? ''));
            if (str_starts_with($reqCt, 'multipart/form-data')) {
                $contentLen = (int) ($_SERVER['CONTENT_LENGTH'] ?? 0);
                if ($contentLen > $req->bodyLimit()) {
                    throw new ApiError(413, 'The request body exceeds the maximum allowed size.');
                }
                if ($_POST !== [] || $_FILES !== []) {
                    $rebuilt = self::rebuildMultipartBody($req->bodyLimit());
                    $rawBody = $rebuilt['body'];
                    $rebuiltMultipartContentType = $rebuilt['contentType'];
                } else {
                    $rawBody = $req->body();
                    if ($rawBody === '') {
                        $emptyBoundary = 'softn-mp-' . bin2hex(random_bytes(12));
                        $rawBody = "--$emptyBoundary--\r\n";
                        $rebuiltMultipartContentType = "multipart/form-data; boundary=$emptyBoundary";
                    }
                }
            } else {
                $rawBody = $req->body();
            }
        }

        $slug = Apps::resolveSlug($slugGiven);
        $row = Apps::requireBundle($slug);
        $hosting = Apps::hostingInfo($row);

        if (!$hosting['serverHosted']) {
            throw new ApiError(404, 'This app is configured to run locally in your browser sandbox rather than hosted on SoftN.');
        }
        // Served here is the backend hostingInfo points the app's frontend at when
        // that is the app's own, which a backendUrl naming it (however written)
        // is too; any other the app names is not this route's to answer.
        if ($hosting['backendUrl'] !== "/api/apps/$slug/backend") {
            throw new ApiError(400, 'This app routes its backend to a custom URL rather than the SoftN hosted sandbox.');
        }
        if (!is_string($row['backend_runtime'] ?? null) || $row['backend_runtime'] === '') {
            throw new ApiError(404, 'This app bundle does not include an embedded backend.');
        }

        $ver = Apps::version($slug);
        $dataDirRoot = Config::dataDir();
        $appDir = Catalog::path($slug);
        $bundlePath = $appDir . '/' . (string) $ver['file'];
        if (!is_file($bundlePath)) {
            throw new ApiError(404, 'The bundle file is missing.');
        }
        $versionNum = (int) $ver['version'];
        $shaPrefix = substr((string) $ver['sha256'], 0, 12);

        // Acquire storage.lock (LOCK_SH) BEFORE releasing catalog.lock so a concurrent retire()
        // or moveAppFolder() cannot delete or move `$appDir` between release and lock acquisition.
        $storageLock = @fopen($dataDirRoot . '/storage.lock', 'c');
        if ($storageLock !== false) {
            flock($storageLock, LOCK_SH);
        }
        Catalog::release();

        $slot = null;
        try {
            $rateKey = Config::limitKey($req->ip) . "|$slug";
            Db::rateLimit('hostedBackend', $rateKey);
            $slot = self::acquireSlot($dataDirRoot);
            if (!is_file($bundlePath)) {
                throw new ApiError(404, 'The bundle file is missing.');
            }
            $bundleDir = self::ensureExtracted($appDir, $bundlePath, $versionNum, $shaPrefix);
            $backendDataDir = $appDir . '/backend-data';
            if (!is_dir($backendDataDir) && !@mkdir($backendDataDir, 0700, true) && !is_dir($backendDataDir)) {
                throw new ApiError(503, 'Could not prepare hosted backend data folder.');
            }

            $rawReqUri = (string) ($_SERVER['REQUEST_URI'] ?? '');
            $rawReqPath = explode('?', $rawReqUri, 2)[0];
            if (
                str_starts_with($rawReqPath, '//')
                || preg_match('/%(?![0-9a-f]{2})/i', $rawReqPath)
                || preg_match('/%(?:[01][0-9a-f]|7f|2e|2f|5c|3f|23)/i', $rawReqPath)
            ) {
                throw new ApiError(400, 'Invalid encoded path characters in backend request.');
            }
            if (
                strlen($subpath) > 2048
                || str_contains($subpath, '\\')
                || str_contains($subpath, '?')
                || str_contains($subpath, '#')
                || preg_match('/[\x00-\x1f\x7f]/', $subpath)
                || !preg_match('//u', $subpath)
                || preg_match('/(?:^|\/)\.\.(?:\/|$)/', $subpath)
            ) {
                throw new ApiError(400, 'Invalid path in backend request.');
            }
            $hadTrailingSlash = $subpath !== '' && str_ends_with($rawReqPath, '/');
            $cleanSubpath = '/' . ltrim($subpath, '/');
            if ($hadTrailingSlash && !str_ends_with($cleanSubpath, '/')) {
                $cleanSubpath .= '/';
            }
            $queryString = (string) ($_SERVER['QUERY_STRING'] ?? '');
            $host = (string) ($_SERVER['HTTP_HOST'] ?? 'localhost');
            $https = Request::isHttps();
            $reqHeaders = self::scrubRequestHeaders($req->headers, $slug);
            if ($rebuiltMultipartContentType !== null) {
                $reqHeaders['content-type'] = $rebuiltMultipartContentType;
                $reqHeaders['content-length'] = (string) strlen($rawBody);
            }

            $payload = [
                'slug' => $slug,
                'bundleDir' => $bundleDir,
                'dataDir' => $backendDataDir,
                'request' => [
                    'method' => $req->method,
                    'path' => $cleanSubpath,
                    'queryString' => $queryString,
                    'headers' => $reqHeaders,
                    'bodyBase64' => $rawBody !== '' ? base64_encode($rawBody) : '',
                    'client_ip' => $req->ip,
                    'rate_key' => $rateKey,
                    'host' => $host,
                    'https' => $https,
                ],
            ];

            $result = self::runZippSandbox($payload);
            $status = is_int($result['status'] ?? null) ? $result['status'] : 200;
            if ($status < 200 || $status > 599) $status = 502;
            $rawHeaders = is_array($result['headers'] ?? null) ? $result['headers'] : [];
            $outHeaders = [];
            $hasCacheControl = false;
            $hasContentType = false;
            $headerCount = 0;
            $setCookieCount = 0;
            foreach ($rawHeaders as $pair) {
                if ($headerCount >= self::MAX_RESPONSE_HEADERS) break;
                if (!is_array($pair) || count($pair) < 2) continue;
                $rawName = (string) $pair[0];
                // Validate raw header name BEFORE trimming/lowercasing/blocklist check so interior NUL bytes
                // (e.g. `Set\0-Cookie`, `X-Accel\0-Redirect`) can never slip past blocklists and be reconstructed later.
                if ($rawName === '' || !preg_match('/^[A-Za-z0-9!#$%&\'*+\-.^_`|~]+$/D', $rawName)) continue;
                $name = $rawName;
                $lower = strtolower($name);
                if (self::isBlockedResponseHeader($lower)) continue;
                $val = (string) preg_replace('/[\x00-\x1F\x7F]+/', '', (string) $pair[1]);
                if (strlen($val) > self::MAX_RESPONSE_HEADER_LEN) continue;
                if ($lower === 'location') {
                    // Preserve safe relative/same-origin redirects on 201 and 3xx so SSR PRG flows work,
                    // while blocking 200 CGI local-redirect tricks and open/external/script redirects.
                    if ($status !== 201 && ($status < 300 || $status > 399)) continue;
                    $trimmedLoc = trim($val);
                    $locBeforeQuery = explode('#', explode('?', $trimmedLoc, 2)[0], 2)[0];
                    if (
                        $trimmedLoc === '' ||
                        str_starts_with($trimmedLoc, '//') ||
                        str_starts_with($trimmedLoc, '/\\') ||
                        str_starts_with($trimmedLoc, '\\') ||
                        str_contains($locBeforeQuery, '\\')
                    ) {
                        continue;
                    }
                    if (preg_match('/^[a-z][a-z0-9+.-]*:/i', $trimmedLoc)) {
                        // Only permit absolute http(s) redirects matching this directory's own origin.
                        if (!preg_match('#^https?://#i', $trimmedLoc)) continue;
                        $locParsed = parse_url($trimmedLoc);
                        $configuredSite = Config::get('siteOrigin');
                        $reqOrigin = is_string($configuredSite) && trim($configuredSite) !== ''
                            ? trim($configuredSite)
                            : Cors::requestOrigin();
                        $reqParsed = is_string($reqOrigin) ? parse_url($reqOrigin) : null;
                        if (
                            !is_array($locParsed) || !isset($locParsed['scheme'], $locParsed['host'])
                            || isset($locParsed['user']) || isset($locParsed['pass'])
                            || !is_array($reqParsed) || !isset($reqParsed['scheme'], $reqParsed['host'])
                        ) {
                            continue;
                        }
                        $ls = strtolower((string) $locParsed['scheme']);
                        $rs = strtolower((string) $reqParsed['scheme']);
                        $lp = isset($locParsed['port']) ? (int) $locParsed['port'] : ($ls === 'https' ? 443 : 80);
                        $rp = isset($reqParsed['port']) ? (int) $reqParsed['port'] : ($rs === 'https' ? 443 : 80);
                        if ($ls !== $rs || strtolower((string) $locParsed['host']) !== strtolower((string) $reqParsed['host']) || $lp !== $rp) {
                            continue;
                        }
                    }
                    $outHeaders[] = ['Location', $trimmedLoc];
                    $headerCount++;
                    continue;
                }
                if ($lower === 'set-cookie') {
                    if ($setCookieCount >= self::MAX_SET_COOKIE_HEADERS) continue;
                    $scoped = self::scopeSetCookie($val, $slug, $https);
                    if ($scoped === null) continue;
                    $outHeaders[] = ['Set-Cookie', $scoped];
                    $setCookieCount++;
                    $headerCount++;
                    continue;
                }
                if ($lower === 'cache-control') $hasCacheControl = true;
                if ($lower === 'content-type') {
                    $hasContentType = true;
                    // Never serve executable JavaScript MIME types (all 16 WHATWG §4.3 types)
                    // from an untrusted guest backend on the directory's origin.
                    $mediaType = strtolower(trim(explode(';', $val, 2)[0]));
                    if (preg_match('/^(?:text|application)\/(?:x-)?(?:java|ecma)script(?:1\.[0-5])?$|^text\/(?:j|live)script$/', $mediaType) === 1) {
                        $val = 'text/plain; charset=utf-8';
                    }
                }
                $outHeaders[] = [$name, $val];
                $headerCount++;
            }
            if (!$hasContentType && $status !== 204 && $status !== 304) {
                $outHeaders[] = ['Content-Type', 'application/octet-stream'];
            }
            if (!$hasCacheControl) {
                $outHeaders[] = ['Cache-Control', 'no-store'];
            }
            // Enforce user-content sandboxing so HTML/SVG responses served on the directory's
            // origin can never execute scripts in the directory origin or read edit keys.
            $outHeaders[] = ['Content-Security-Policy', Response::USER_CONTENT['Content-Security-Policy']];
            $outHeaders[] = ['X-Content-Type-Options', 'nosniff'];
            $outHeaders[] = ['X-Frame-Options', 'DENY'];
            $outHeaders[] = ['X-SoftN-Sandbox', 'zipp-safe-sandbox'];
            $body = base64_decode((string) ($result['bodyBase64'] ?? ''), true);
            if ($body === false) $body = '';
            if (strlen($body) > self::MAX_RESPONSE_BODY_BYTES) {
                throw new ApiError(502, 'The hosted app backend response exceeded the maximum allowed size.');
            }
            return Response::raw($status, $outHeaders, $body);
        } finally {
            if (is_resource($slot)) {
                flock($slot, LOCK_UN);
                fclose($slot);
            }
            if ($storageLock !== false) {
                flock($storageLock, LOCK_UN);
                fclose($storageLock);
            }
        }
    }

    /** Extract a verified `.softn` bundle once into `backend-cache/v<N>-<sha>/` atomically. */
    private static function ensureExtracted(string $appDir, string $bundlePath, int $versionNum, string $shaPrefix): string
    {
        $cacheRoot = $appDir . '/backend-cache';
        $target = $cacheRoot . '/v' . $versionNum . '-' . $shaPrefix;
        if (is_dir($target) && is_file($target . '/manifest.json')) {
            // In use now, which is what the pruning below goes by. The folder's
            // time was when it was extracted and nothing later, so a request
            // still running version N answered 502 when the first request for
            // N+1 pruned the folder its runner was reading.
            @touch($target);
            clearstatcache(true, $target);
            if (is_dir($target)) return $target;
            // Pruned in between: touch made a file of the name, which would be
            // in the way of the folder. It goes, and the bundle is extracted again.
            @unlink($target);
        }
        Config::requireRoom();
        if (!is_dir($cacheRoot) && !@mkdir($cacheRoot, 0775, true) && !is_dir($cacheRoot)) {
            throw new ApiError(503, 'Could not create hosted backend cache folder.');
        }
        $staging = $cacheRoot . '/.extract-' . bin2hex(random_bytes(6));
        if (!@mkdir($staging, 0775, true)) {
            throw new ApiError(503, 'Could not stage hosted backend bundle.');
        }
        $zip = new ZipArchive();
        if ($zip->open($bundlePath, ZipArchive::RDONLY) !== true) {
            self::removeTree($staging);
            throw new ApiError(500, 'Could not open hosted bundle archive.');
        }
        try {
            if ($zip->numFiles > Bundle::MAX_ENTRIES) {
                throw new ApiError(400, 'Hosted bundle exceeds the maximum entry count.');
            }
            $stagingReal = realpath($staging);
            if ($stagingReal === false) {
                throw new ApiError(503, 'Could not resolve hosted backend staging folder.');
            }
            $manifestEntry = Bundle::manifestName($zip);
            $prefix = $manifestEntry !== null && str_contains($manifestEntry, '/')
                ? substr($manifestEntry, 0, strrpos($manifestEntry, '/') + 1)
                : '';
            $totalBytes = 0;
            for ($i = 0; $i < $zip->numFiles; $i++) {
                $name = (string) $zip->getNameIndex($i);
                if ($name === '' || str_ends_with($name, '/') || Bundle::unsafeName($name)) continue;
                if (preg_match('/[\x00-\x1f\x7f]/', $name) === 1) continue;
                $opsys = 0;
                $extAttr = 0;
                if ($zip->getExternalAttributesIndex($i, $opsys, $extAttr)
                    && $opsys === ZipArchive::OPSYS_UNIX
                    && ((($extAttr >> 16) & 0o170000) === 0o120000)) {
                    continue;
                }
                $stat = $zip->statIndex($i);
                if ($stat === false || (int) ($stat['encryption_method'] ?? 0) !== ZipArchive::EM_NONE) {
                    continue;
                }
                $declaredSize = (int) ($stat['size'] ?? 0);
                if ($declaredSize < 0 || $totalBytes + $declaredSize > Bundle::MAX_UNCOMPRESSED) {
                    throw new ApiError(400, 'Hosted bundle expands beyond the maximum allowed size.');
                }
                $rel = $prefix !== '' && str_starts_with($name, $prefix) ? substr($name, strlen($prefix)) : $name;
                if ($rel === '' || Bundle::unsafeName($rel) || preg_match('/[\x00-\x1f\x7f]/', $rel) === 1) continue;
                $dest = $staging . '/' . $rel;
                $parent = dirname($dest);
                if (!is_dir($parent) && !@mkdir($parent, 0775, true) && !is_dir($parent)) {
                    throw new ApiError(503, 'Could not extract hosted backend file.');
                }
                if (is_link($parent) || is_link($dest)) {
                    throw new ApiError(400, 'Refused symbolic link while extracting hosted bundle.');
                }
                $parentReal = realpath($parent);
                if ($parentReal === false
                    || ($parentReal !== $stagingReal && !str_starts_with($parentReal, $stagingReal . DIRECTORY_SEPARATOR))) {
                    throw new ApiError(400, 'Hosted bundle entry escaped extraction root.');
                }
                $inStream = method_exists($zip, 'getStreamIndex')
                    ? @$zip->getStreamIndex($i)
                    : @$zip->getStream($name);
                if (!is_resource($inStream)) continue;
                $outStream = @fopen($dest, 'wb');
                if (!is_resource($outStream)) {
                    fclose($inStream);
                    throw new ApiError(503, 'Could not write hosted backend file.');
                }
                try {
                    while (!feof($inStream)) {
                        $chunk = fread($inStream, 65536);
                        if (!is_string($chunk)) {
                            throw new ApiError(503, 'Could not read hosted backend file.');
                        }
                        if ($chunk === '') continue;
                        $totalBytes += strlen($chunk);
                        if ($totalBytes > Bundle::MAX_UNCOMPRESSED) {
                            throw new ApiError(400, 'Hosted bundle expands beyond the maximum allowed size.');
                        }
                        $written = fwrite($outStream, $chunk);
                        if ($written !== strlen($chunk)) {
                            throw new ApiError(503, 'Could not write hosted backend file.');
                        }
                    }
                } catch (Throwable $ioErr) {
                    fclose($outStream);
                    fclose($inStream);
                    @unlink($dest);
                    throw $ioErr;
                }
                fclose($outStream);
                fclose($inStream);
            }
        } catch (Throwable $e) {
            $zip->close();
            self::removeTree($staging);
            throw $e;
        }
        $zip->close();

        if (is_dir($target)) {
            self::removeTree($staging);
            return $target;
        }
        if (!@rename($staging, $target)) {
            self::removeTree($staging);
            if (is_dir($target) && is_file($target . '/manifest.json')) return $target;
            throw new ApiError(503, 'Could not finalize hosted backend bundle cache.');
        }
        // Prune superseded version caches unused for longer than the max request timeout + grace window
        // (each use touches its folder, above) so concurrent requests executing against the previous
        // version are never deleted mid-flight.
        $activeName = basename($target);
        $pruneCutoff = time() - 120;
        foreach (@scandir($cacheRoot) ?: [] as $entry) {
            if ($entry === '.' || $entry === '..' || $entry === $activeName) continue;
            if (!str_starts_with($entry, 'v')) continue;
            $stale = $cacheRoot . '/' . $entry;
            if (!is_dir($stale) || is_link($stale)) continue;
            $mtime = @filemtime($stale);
            if ($mtime !== false && $mtime < $pruneCutoff) {
                self::removeTree($stale);
            }
        }
        return $target;
    }

    /**
     * Spawn `hosted-backend-runner.mjs` under Node 24 with an explicit argv array (no shell),
     * minimal whitelisted environment, memory/prototype hardening, and a strict wall-clock timeout.
     *
     * @param array<string, mixed> $payload
     * @return array<string, mixed>
     */
    private static function runZippSandbox(array $payload): array
    {
        $runner = __DIR__ . '/hosted-backend-runner.mjs';
        if (!is_file($runner)) {
            throw new ApiError(503, 'ZIPP hosted backend runner is not installed.');
        }
        $nodeBin = (string) Config::get('hostedBackend.nodeBin', getenv('SOFTN_NODE_BIN') ?: 'node');
        $timeout = max(2, min(60, (int) Config::get('hostedBackend.timeoutSeconds', 15)));

        // Minimal clean environment whitelist: never forward parent credentials/secrets to guest worker.
        $env = [];
        foreach (['PATH', 'Path', 'SYSTEMROOT', 'SystemRoot', 'COMSPEC', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'TZ', 'LC_ALL', 'LANG', 'SOFTN_HOST_RUNTIME_DIR', 'SOFTN_CONTAINER_ENGINES_DIR', 'SOFTN_CORE_WASM_DIR', 'SOFTN_CONTAINER_BACKEND_MODULE'] as $key) {
            $val = getenv($key);
            if (is_string($val) && $val !== '') $env[$key] = $val;
        }
        foreach ([
            'hostedBackend.runtimeDir' => 'SOFTN_HOST_RUNTIME_DIR',
            'hostedBackend.enginesDir' => 'SOFTN_CONTAINER_ENGINES_DIR',
            'hostedBackend.coreWasmDir' => 'SOFTN_CORE_WASM_DIR',
        ] as $cfgKey => $envKey) {
            $val = Config::get($cfgKey);
            if (is_string($val) && $val !== '') $env[$envKey] = $val;
        }

        $descriptors = [
            0 => ['pipe', 'r'],
            1 => ['pipe', 'w'],
            2 => ['pipe', 'w'],
        ];
        $inputJson = json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
        if ($inputJson === false) $inputJson = '{}';

        $isWindows = PHP_OS_FAMILY === 'Windows';
        $argv = [$nodeBin, '--max-old-space-size=128', '--disable-proto=throw', $runner];
        $stdout = '';
        $stderr = '';
        $deadline = microtime(true) + $timeout;
        $timedOut = false;
        $overflowed = false;
        $aborted = false;

        if ($isWindows) {
            // PHP's `stream_set_blocking(..., false)` is a no-op on Windows `proc_open` pipes,
            // so `fread()` can block past `$deadline`. Redirect stdin/stdout/stderr to private
            // temp files and poll `proc_get_status()` + output size against the deadline.
            $privateTmp = Config::dataDir() . DIRECTORY_SEPARATOR . 'tmp';
            if (!is_dir($privateTmp)) {
                @mkdir($privateTmp, 0700, true);
            }
            $tmpDir = is_dir($privateTmp) && is_writable($privateTmp) ? $privateTmp : sys_get_temp_dir();
            $tok = bin2hex(random_bytes(8));
            $inTmp = $tmpDir . DIRECTORY_SEPARATOR . "softn-zipp-in-$tok.tmp";
            $outTmp = $tmpDir . DIRECTORY_SEPARATOR . "softn-zipp-out-$tok.tmp";
            $errTmp = $tmpDir . DIRECTORY_SEPARATOR . "softn-zipp-err-$tok.tmp";
            if (@file_put_contents($inTmp, $inputJson) === false) {
                throw new ApiError(503, 'The hosted ZIPP sandbox runtime could not prepare its input.');
            }
            $winDescriptors = [
                0 => ['file', $inTmp, 'r'],
                1 => ['file', $outTmp, 'w'],
                2 => ['file', $errTmp, 'w'],
            ];
            $proc = @proc_open($argv, $winDescriptors, $pipes, __DIR__, $env, ['bypass_shell' => true]);
            if (!is_resource($proc)) {
                @unlink($inTmp);
                @unlink($outTmp);
                @unlink($errTmp);
                error_log("softn-api: failed to spawn ZIPP hosted backend runner via $nodeBin");
                throw new ApiError(503, 'The hosted ZIPP sandbox runtime could not be started.');
            }
            try {
                while (true) {
                    $st = proc_get_status($proc);
                    clearstatcache(true, $outTmp);
                    clearstatcache(true, $errTmp);
                    $outSize = @filesize($outTmp);
                    $errSize = @filesize($errTmp);
                    if (
                        (is_int($outSize) && $outSize > self::MAX_STDOUT_BYTES)
                        || (is_int($errSize) && $errSize > 1024 * 1024)
                    ) {
                        $overflowed = true;
                        break;
                    }
                    if (!$st['running']) {
                        break;
                    }
                    if (microtime(true) >= $deadline) {
                        $timedOut = true;
                        break;
                    }
                    usleep(5000);
                }
                $st = proc_get_status($proc);
                if ($timedOut || $overflowed || $st['running']) {
                    @proc_terminate($proc, 15);
                    // Brief wait so Windows releases handles before reading/unlinking temp files.
                    $killWait = microtime(true) + 0.25;
                    while (proc_get_status($proc)['running'] && microtime(true) < $killWait) {
                        usleep(5000);
                    }
                }
                $exitCode = proc_close($proc);
                if (!$overflowed && is_file($outTmp)) {
                    clearstatcache(true, $outTmp);
                    $finalSize = @filesize($outTmp);
                    if (is_int($finalSize) && $finalSize > self::MAX_STDOUT_BYTES) {
                        $overflowed = true;
                    } else {
                        $readOut = @file_get_contents($outTmp, false, null, 0, self::MAX_STDOUT_BYTES + 1);
                        if (is_string($readOut)) {
                            if (strlen($readOut) > self::MAX_STDOUT_BYTES) $overflowed = true;
                            else $stdout = $readOut;
                        }
                    }
                }
                if (is_file($errTmp)) {
                    $readErr = @file_get_contents($errTmp, false, null, 0, self::MAX_STDERR_BYTES);
                    if (is_string($readErr)) $stderr = $readErr;
                }
            } finally {
                @unlink($inTmp);
                @unlink($outTmp);
                @unlink($errTmp);
            }
        } else {
            $proc = @proc_open($argv, $descriptors, $pipes, __DIR__, $env, ['bypass_shell' => true]);
            if (!is_resource($proc)) {
                error_log("softn-api: failed to spawn ZIPP hosted backend runner via $nodeBin");
                throw new ApiError(503, 'The hosted ZIPP sandbox runtime could not be started.');
            }

            stream_set_blocking($pipes[0], false);
            stream_set_blocking($pipes[1], false);
            stream_set_blocking($pipes[2], false);

            $stdinOpen = true;
            $stdinOffset = 0;
            $stdinLen = strlen($inputJson);
            if ($stdinLen === 0) {
                fclose($pipes[0]);
                $stdinOpen = false;
            }

            while (true) {
                $read = [];
                if (!feof($pipes[1])) $read[] = $pipes[1];
                if (!feof($pipes[2])) $read[] = $pipes[2];
                $write = $stdinOpen ? [$pipes[0]] : null;
                if ($read === [] && !$stdinOpen) break;

                $remaining = $deadline - microtime(true);
                if ($remaining <= 0) {
                    $timedOut = true;
                    break;
                }
                $sec = (int) floor($remaining);
                $usec = (int) (($remaining - $sec) * 1_000_000);
                $except = null;
                $ready = @stream_select($read, $write, $except, $sec, $usec);
                if ($ready === false) {
                    // Retry transient EINTR while budget remains; avoid unbounded proc_close hang.
                    usleep(5000);
                    continue;
                }

                if ($stdinOpen && is_array($write) && in_array($pipes[0], $write, true)) {
                    $chunk = substr($inputJson, $stdinOffset, 65536);
                    $written = @fwrite($pipes[0], $chunk);
                    if ($written === false) {
                        @fclose($pipes[0]);
                        $stdinOpen = false;
                    } else {
                        $stdinOffset += $written;
                        if ($stdinOffset >= $stdinLen) {
                            @fclose($pipes[0]);
                            $stdinOpen = false;
                        }
                    }
                }
                foreach ($read as $pipe) {
                    $chunk = fread($pipe, 65536);
                    if ($chunk === false) {
                        $aborted = true;
                        break 2;
                    }
                    if ($chunk === '') continue;
                    if ($pipe === $pipes[1]) {
                        if (strlen($stdout) + strlen($chunk) > self::MAX_STDOUT_BYTES) {
                            $overflowed = true;
                            break 2;
                        }
                        $stdout .= $chunk;
                    } elseif (strlen($stderr) < self::MAX_STDERR_BYTES) {
                        $stderr .= substr($chunk, 0, self::MAX_STDERR_BYTES - strlen($stderr));
                    }
                }
            }

            if ($stdinOpen) {
                @fclose($pipes[0]);
            }
            $st = proc_get_status($proc);
            if ($timedOut || $overflowed || $aborted || $st['running']) {
                @proc_terminate($proc, 9);
            }
            @fclose($pipes[1]);
            @fclose($pipes[2]);
            $exitCode = proc_close($proc);
        }

        if ($overflowed) {
            error_log('softn-api: hosted backend stdout exceeded limit for ' . (string) ($payload['slug'] ?? 'unknown'));
            throw new ApiError(502, 'The hosted app backend response exceeded the maximum allowed size.');
        }
        if ($timedOut) {
            error_log('softn-api: hosted backend timed out for ' . (string) ($payload['slug'] ?? 'unknown'));
            throw new ApiError(504, 'The hosted app backend took too long to respond.');
        }

        $decoded = json_decode($stdout, true);
        if (!is_array($decoded)) {
            error_log('softn-api: hosted backend invalid output (exit ' . $exitCode . '): ' . trim($stderr ?: $stdout));
            throw new ApiError(502, 'The hosted app backend returned an invalid response.');
        }
        if (($decoded['ok'] ?? false) !== true) {
            $errMsg = is_string($decoded['error'] ?? null) ? $decoded['error'] : 'Hosted backend execution failed.';
            error_log('softn-api: hosted backend error for ' . (string) ($payload['slug'] ?? 'unknown') . ': ' . $errMsg . ($stderr !== '' ? ' | ' . trim($stderr) : ''));
            throw new ApiError(502, 'The hosted app backend encountered an error.');
        }
        return $decoded;
    }

    private static function removeTree(string $dir): void
    {
        if (!is_dir($dir)) return;
        foreach (scandir($dir) ?: [] as $name) {
            if ($name === '.' || $name === '..') continue;
            $p = "$dir/$name";
            if (is_dir($p) && !is_link($p)) self::removeTree($p);
            else @unlink($p);
        }
        @rmdir($dir);
    }
}
