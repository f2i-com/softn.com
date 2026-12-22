#!/usr/bin/env node
/**
 * Preview the assembled softn.com build from one origin.
 *
 * `npm run preview:site` builds first, then serves `dist/` with the same
 * app-specific SPA fallbacks a deployment needs. A generic static server would
 * send the landing page shell for `/web/app/Notes`; that looks successful at
 * the HTTP layer but boots the wrong React app.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import process from 'node:process';
import { repoRoot as root } from '../lib/paths.mjs';

const distDir = path.join(root, 'dist');
const port = Number(process.env.SOFTN_SITE_PORT || 1420);
const host = process.env.SOFTN_SITE_HOST || '127.0.0.1';

const MIME_TYPES = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.gif', 'image/gif'],
  ['.html', 'text/html; charset=utf-8'],
  ['.ico', 'image/x-icon'],
  ['.jpeg', 'image/jpeg'],
  ['.jpg', 'image/jpeg'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.map', 'application/json; charset=utf-8'],
  ['.md', 'text/markdown; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.mp3', 'audio/mpeg'],
  ['.mp4', 'video/mp4'],
  ['.ogg', 'audio/ogg'],
  ['.png', 'image/png'],
  ['.softn', 'application/octet-stream'],
  ['.svg', 'image/svg+xml'],
  ['.ttf', 'font/ttf'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.wasm', 'application/wasm'],
  ['.wav', 'audio/wav'],
  ['.webm', 'video/webm'],
  ['.webmanifest', 'application/manifest+json; charset=utf-8'],
  ['.webp', 'image/webp'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
  ['.xml', 'application/xml; charset=utf-8'],
]);

function fallbackFor(pathname) {
  if (pathname === '/web' || pathname.startsWith('/web/')) return 'web/index.html';
  if (pathname === '/builder' || pathname.startsWith('/builder/')) return 'builder/index.html';
  if (pathname === '/studio' || pathname.startsWith('/studio/')) return 'studio/index.html';
  if (pathname === '/game' || pathname.startsWith('/game/')) return 'game/index.html';
  return 'index.html';
}

// The site's own pages, and only those: the front door, the directory, an
// app's page, the publish form and the page of other formats. The same allowlist the Apache rules, the
// nginx map and the PHP router apply (scripts/release/package-site.test.mjs checks
// those three agree); the preview must not be more generous than the hosts
// it previews for, or a broken link looks fine here and 404s in production.
const SITE_PAGE = /^\/(?:apps|app\/[^/]+|publish|runtimes)?\/?$/;

function mayUseSpaFallback(pathname) {
  // A missing static asset must stay a 404 even when a browser sends
  // `Accept: text/html` (for example, when an asset URL is pasted in a tab).
  // Returning an SPA shell with status 200 hides broken builds and produces
  // confusing MIME errors instead of the real missing-file response. Not under
  // /web/app/, as on the hosts: an address in the runtime is no file, whatever it says.
  if (/\/[^/]*\.[^/]+$/.test(pathname) && !pathname.startsWith('/web/app/')) return false;
  if (/^\/(?:assets|demos|softn-files|shared)(?:\/|$)/.test(pathname)) return false;
  if (/^\/(?:web|builder|studio|game)\/(?:assets|demos)(?:\/|$)/.test(pathname)) return false;
  return true;
}

function safePath(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return null;
  const candidate = path.resolve(distDir, decoded.replace(/^\/+/, ''));
  if (candidate !== distDir && !candidate.startsWith(`${distDir}${path.sep}`)) return null;
  return candidate;
}

/**
 * What no host serves: the directory's state under data/ (its config holds
 * the admin key), the API's PHP under api/ (a host executes one script there
 * and this preview runs no PHP), and dotfiles other than .well-known. The
 * shipped Apache rules, the nginx config and the PHP router refuse all three,
 * and a preview that served them would show a private file as reachable.
 * Compared in lower case: a file system that ignores case opens /DATA/ too.
 */
function isWithheld(candidate) {
  const segments = path.relative(distDir, candidate).split(path.sep).map((segment) => segment.toLowerCase());
  if (segments[0] === 'data' || segments[0] === 'api') return true;
  return segments.some((segment) => segment.startsWith('.') && segment !== '.well-known');
}

/**
 * An NTFS stream name: `config.json::$DATA` is config.json to Windows and
 * `data::$INDEX_ALLOCATION` is the data folder, while to every check above
 * each is some other name. Nothing the build writes has a colon in its name,
 * so such a path is never answered with a file; a route inside an app that
 * is spelt with one still gets its shell.
 */
function namesStream(candidate) {
  return path.relative(distDir, candidate).includes(':');
}

function existingFile(candidate) {
  if (!fs.existsSync(candidate)) return null;
  const stat = fs.statSync(candidate);
  if (stat.isFile()) return candidate;
  if (!stat.isDirectory()) return null;
  const index = path.join(candidate, 'index.html');
  return fs.existsSync(index) && fs.statSync(index).isFile() ? index : null;
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Cache-Control': 'no-cache',
    'Content-Length': Buffer.byteLength(body),
    ...headers,
  });
  res.end(body);
}

function handleRequest(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    send(res, 405, 'Method not allowed\n', {
      Allow: 'GET, HEAD',
      'Content-Type': 'text/plain; charset=utf-8',
    });
    return;
  }

  let url;
  try {
    url = new URL(req.url || '/', 'http://localhost');
  } catch {
    // `//` and the like are not a URL. Thrown out of this listener it would
    // be an uncaught exception, and one such request ended the preview.
    send(res, 400, 'Bad request\n', { 'Content-Type': 'text/plain; charset=utf-8' });
    return;
  }
  const pathname = url.pathname;
  if (['/web', '/builder', '/studio', '/game'].includes(pathname)) {
    res.writeHead(308, { Location: `${pathname}/${url.search}` });
    res.end();
    return;
  }

  const candidate = safePath(pathname);
  if (!candidate) {
    send(res, 400, 'Bad request\n', { 'Content-Type': 'text/plain; charset=utf-8' });
    return;
  }
  if (isWithheld(candidate)) {
    send(res, 404, 'Not found\n', { 'Content-Type': 'text/plain; charset=utf-8' });
    return;
  }

  // A directory asked for without its trailing slash (a guide under /docs/,
  // say) goes to its canonical URL, as Apache's DirectorySlash and the nginx
  // rule do; relative links inside the page depend on it.
  const onDisk = !namesStream(candidate);
  if (onDisk && !pathname.endsWith('/') && fs.existsSync(candidate) && fs.statSync(candidate).isDirectory() && fs.existsSync(path.join(candidate, 'index.html'))) {
    res.writeHead(301, { Location: `${pathname}/${url.search}` });
    res.end();
    return;
  }

  if (pathname === '/play/index.html') {
    res.writeHead(301, { Location: '/apps' });
    res.end();
    return;
  }

  let file = onDisk ? existingFile(candidate) : null;
  let status = 200;
  const acceptsHtml = String(req.headers.accept || '').includes('text/html');
  if (!file && acceptsHtml && mayUseSpaFallback(pathname)) {
    const fallback = fallbackFor(pathname);
    file = existingFile(path.join(distDir, fallback));
    // A path the site has no page for is a 404 that carries the site as its
    // body (ErrorDocument 404 /index.html in the shipped .htaccess): the
    // visitor sees the not-found page and the status says not found.
    if (fallback === 'index.html' && !SITE_PAGE.test(pathname)) status = 404;
  }
  if (!file) {
    send(res, 404, 'Not found\n', { 'Content-Type': 'text/plain; charset=utf-8' });
    return;
  }

  const stat = fs.statSync(file);
  res.writeHead(status, {
    'Cache-Control': 'no-cache',
    'Content-Length': stat.size,
    'Content-Type': MIME_TYPES.get(path.extname(file).toLowerCase()) || 'application/octet-stream',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'credentialless',
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(file).pipe(res);
}

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error('dist/ is missing. Run npm run build:site before starting the preview.');
  process.exit(1);
}

const server = http.createServer(handleRequest);
server.on('error', (error) => {
  if (error && error.code === 'EADDRINUSE') {
    console.error(`Port ${port} is already in use. Set SOFTN_SITE_PORT to choose another one.`);
  } else {
    console.error(error);
  }
  process.exit(1);
});
server.listen(port, host, () => {
  console.log(`\n  softn.com preview  http://localhost:${port}`);
  console.log('  /web/              runtime');
  console.log('  /builder/           visual builder');
  console.log('  /studio/            AI studio');
  console.log('  /game/              3D game editor\n');
});
