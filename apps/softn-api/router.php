<?php
/**
 * The site on PHP's built-in server, for a local preview with the API alive:
 *
 *   php -S 127.0.0.1:1420 -t dist apps/softn-api/router.php
 *
 * It does what the deployed .htaccess does — /api/ to the API, /data/ to
 * nowhere, an app's share page and its play page through the API, real files
 * as they are, every navigation inside /web/, /builder/, /studio/ and /game/ to the
 * shell that owns it, the site's own pages to the site, and any other path
 * to the site with a 404 status. Production does not use this file; Apache
 * reads the rules from .htaccess.
 */
declare(strict_types=1);

// A router for `php -S` and nothing else. Uploaded with the API, a request
// for /api/router.php would otherwise run it under the real server.
if (PHP_SAPI !== 'cli-server') {
    if (PHP_SAPI !== 'cli') http_response_code(404);
    exit;
}

$root = rtrim(str_replace('\\', '/', $_SERVER['DOCUMENT_ROOT'] ?? getcwd()), '/');
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
$path = is_string($path) ? rawurldecode($path) : '/';

// Dotfiles (.htaccess, .user.ini, .env) are configuration, never content:
// the deployed .htaccess and nginx config refuse them, and so does this.
// The `.` and `..` segments are not names; realpath() folds them below.
if (preg_match('#(^|/)\.(?!\.?(/|$))(?!well-known(/|$))#', $path)) {
    http_response_code(404);
    header('Content-Type: text/plain');
    echo 'Not found';
    return true;
}

// Nothing the site serves has a colon in its path, and on NTFS a colon names
// a stream: `data::$INDEX_ALLOCATION` is the data folder itself. That
// spelling is not `/data/` to the refusals below and realpath() leaves it as
// it was sent, so config.json and every app's database were served as files
// of the site. No such path gets as far as the filesystem.
if (str_contains($path, ':')) {
    http_response_code(404);
    header('Content-Type: text/plain');
    echo 'Not found';
    return true;
}

// /apps, /publish, /runtimes, /app/<slug>, /sitemap-apps.xml and /play/<slug>[/<subpath>]
// are rendered by the API with full per-page SEO metadata and View-Source SSR HTML
// — unless /play/<name> names a real file in the shell's directory (/play/GLTFLoader-….js).
if (preg_match('#^/api(/|$)#', $path) || preg_match('#^/(?:apps|publish|runtimes|agent)/?$#', $path)
    || preg_match('#^/\.well-known/(?:oauth-authorization-server|oauth-protected-resource(?:/api/admin/mcp)?)$#D', $path)
    || preg_match('#^/app/[^/]+/?$#', $path)
    || $path === '/sitemap-apps.xml'
    || (preg_match('#^/play/(?!assets(?:/|$))[^/]+(?:/.*)?$#', $path)
        && !str_contains($path, '..')
        && !is_file($root . rtrim($path, '/')))) {
    // The API leaves these to the server (Response::html), and here the server is this file.
    header('Cross-Origin-Opener-Policy: same-origin');
    header('Cross-Origin-Embedder-Policy: credentialless');
    require "$root/api/index.php";
    return true;
}
// Raw /play/index.html is the unconfigured shell template, never a public page.
if ($path === '/play/index.html') {
    header('Location: /apps', true, 301);
    return true;
}
// The shell's directory itself is nothing to look at: the directory is.
if (preg_match('#^/play/?$#', $path)) {
    header('Location: /apps', true, 302);
    return true;
}
if (preg_match('#^/data(/|$)#', $path)) {
    http_response_code(404);
    header('Content-Type: text/plain');
    echo 'Not found';
    return true;
}

$real = realpath($root . $path);
$rootReal = realpath($root);
if ($real !== false && $rootReal !== false) {
    $real = str_replace('\\', '/', $real);
    $rootReal = rtrim(str_replace('\\', '/', $rootReal), '/');
}
// The refusals above ran on the path as sent; realpath() has since folded
// `.` and `..`, so /./data/config.json arrives here as the data folder
// itself, and /./api/lib/x.php as a file the API never serves directly.
// The root is compared with its separator, so a sibling that shares its
// name as a prefix is not inside it.
if ($real !== false && $rootReal !== false && (str_starts_with("$real/", "$rootReal/data/") || str_starts_with("$real/", "$rootReal/api/"))) {
    http_response_code(404);
    header('Content-Type: text/plain');
    echo 'Not found';
    return true;
}
if ($real !== false && $rootReal !== false && ($real === $rootReal || str_starts_with($real, "$rootReal/"))) {
    if (is_file($real)) {
        $ext = strtolower(pathinfo($real, PATHINFO_EXTENSION));
        // Match the static-only update folder used by Apache and nginx.
        if (str_starts_with($real, "$rootReal/zipp-updates/")) {
            if (preg_match('#(?:/config\.json|\.(?:php[0-9]*|phtml|phar|cgi|pl|shtml)(?:[./]|$))#i', $real)) {
                http_response_code(404);
                echo 'Not found';
                return true;
            }
            if ($real === "$rootReal/zipp-updates/catalogue.json") header('Cache-Control: no-store');
        }
        // Every static type the site ships is served from here rather than by
        // the built-in server's own handler, for two reasons: that handler
        // guesses text/plain for types it does not know, and it sends none of
        // the isolation headers. Those have to be on every response, not only
        // documents — a page that is cross-origin isolated refuses to start a
        // dedicated worker whose script arrives without the embedder policy,
        // which is exactly how the worker-mode apps (Pocket, WarbleWire) load.
        // The deployed .htaccess and nginx configs set the headers site-wide.
        $types = [
            'softn' => 'application/octet-stream', 'wasm' => 'application/wasm', 'webmanifest' => 'application/manifest+json',
            'mjs' => 'text/javascript', 'js' => 'text/javascript', 'css' => 'text/css', 'json' => 'application/json',
            'map' => 'application/json', 'html' => 'text/html; charset=utf-8', 'txt' => 'text/plain; charset=utf-8',
            'xml' => 'application/xml; charset=utf-8', 'md' => 'text/markdown; charset=utf-8',
            'glb' => 'model/gltf-binary', 'gltf' => 'model/gltf+json', 'bin' => 'application/octet-stream',
            'svg' => 'image/svg+xml', 'png' => 'image/png', 'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'webp' => 'image/webp',
            'gif' => 'image/gif', 'ico' => 'image/x-icon', 'woff' => 'font/woff', 'woff2' => 'font/woff2', 'ttf' => 'font/ttf',
            'wav' => 'audio/wav', 'mp3' => 'audio/mpeg', 'ogg' => 'audio/ogg', 'mp4' => 'video/mp4', 'webm' => 'video/webm',
        ];
        if (isset($types[$ext])) {
            header('Content-Type: ' . $types[$ext]);
            header('Cross-Origin-Opener-Policy: same-origin');
            header('Cross-Origin-Embedder-Policy: credentialless');
            if (preg_match('#^/shared/assets/core-runtime/#', $path) === 1) {
                header('Cache-Control: public, max-age=3600');
            } elseif (preg_match('#^/shared/container-runtime/[0-9a-f]{12}/#', $path) === 1
                || preg_match('#-(?:[A-Za-z0-9_-]{8}|[0-9a-f]{12})\.(?:css|js|mjs|wasm|woff2?|ttf|png|jpe?g|gif|webp|svg)$#', $path) === 1) {
                header('Cache-Control: public, max-age=31536000, immutable');
            }
            header('Content-Length: ' . (string) filesize($real));
            readfile($real);
            return true;
        }
        return false;
    }
    if (is_dir($real) && is_file("$real/index.html")) {
        if (!str_ends_with($path, '/')) {
            // One leading slash: `//evil.example/..`, which Windows' realpath()
            // folds into a folder here, is a link to another site in Location.
            $qs = (string) ($_SERVER['QUERY_STRING'] ?? '');
            header('Location: /' . ltrim($path, '/\\') . '/' . ($qs !== '' ? '?' . $qs : ''), true, 308);
            return true;
        }
        header('Content-Type: text/html; charset=utf-8');
        header('Cross-Origin-Opener-Policy: same-origin');
        header('Cross-Origin-Embedder-Policy: credentialless');
        readfile("$real/index.html");
        return true;
    }
}

// The single-page shells for every route inside them. These carry the
// isolation headers too: /web/app/Pocket is the document a worker-mode app
// runs in, and a document without them is not isolated whatever its scripts
// were served with. The deployed configs set the headers on
// every response; this file has to say so for each branch it answers from,
// and the release smoke test (scripts/release/smoke-site.mjs) checks that it does.
foreach (['web', 'builder', 'studio', 'game'] as $app) {
    if (preg_match("#^/$app(/|$)#", $path) && is_file("$root/$app/index.html")) {
        // As the deployed rules have it: a file that is not there is a 404, never
        // the app's page. Under assets/ or demos/ whatever it is called, and
        // anywhere else when the path ends in an extension; not under /web/app/,
        // where an app opened from a file is at ~<its name> ("Notes v1.2").
        // This server used to answer all of them with the page at 200, so what
        // asked for a script or a .wasm that no build ships was told it had one:
        // the runtime's offline install passed here and failed on every host.
        $asset = (bool) preg_match("#^/$app/(?:assets|demos)(?:/|$)#", $path);
        $file = !str_starts_with($path, '/web/app/') && preg_match('#/[^/]*\.[^/]+$#', $path);
        if ($asset || $file) {
            http_response_code(404);
            header('Content-Type: text/plain');
            echo 'Not found';
            return true;
        }
        header('Content-Type: text/html; charset=utf-8');
        header('Cross-Origin-Opener-Policy: same-origin');
        header('Cross-Origin-Embedder-Policy: credentialless');
        readfile("$root/$app/index.html");
        return true;
    }
}
if (preg_match('#\.[a-z0-9]+$#i', $path)) {
    http_response_code(404);
    header('Content-Type: text/plain');
    echo 'Not found';
    return true;
}
// The site's own pages — the front door, the directory, an app's page, the
// publish form and the page of other formats, a trailing slash allowed — are the single-page app at
// 200. Any other path is a 404 with the site as its body, so the visitor
// sees its not-found page and the response says not found: the same
// arrangement as the deployed .htaccess (ErrorDocument 404 /index.html)
// and nginx config (error_page 404 /index.html).
if (!preg_match('#^/(?:apps|app/[^/]+|publish|runtimes)?/?$#', $path)) {
    http_response_code(404);
}
header('Content-Type: text/html; charset=utf-8');
header('Cross-Origin-Opener-Policy: same-origin');
header('Cross-Origin-Embedder-Policy: credentialless');
readfile("$root/index.html");
return true;
