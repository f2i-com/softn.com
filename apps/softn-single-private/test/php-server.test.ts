/**
 * The host, end to end: PHP's built-in server over a temporary deployment
 * laid out the way the archive is — webroot/ beside private/ — with a bundle
 * that has text, an icon, a small image, a withheld file and a large binary.
 * Skipped where `php` is not on PATH; CI installs php-cli for the other
 * PHP host's checks.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync, strToU8 } from 'fflate';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { shellTemplate } from '../scripts/shell.mjs';

const php = process.env.PHP || 'php';
const available = (() => {
  const probe = spawnSync(php, ['-r', 'echo class_exists("ZipArchive") ? "zip" : "nozip";'], {
    encoding: 'utf8',
  });
  return probe.status === 0 && probe.stdout.trim() === 'zip';
})();

const pixel = new Uint8Array(300).map((_, i) => (i * 7) % 256);
const big = new Uint8Array(9 * 1024 * 1024).map((_, i) => (i * 31 + (i >> 8)) % 256);
const icon = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
const manifest = {
  name: 'Served <example>',
  version: '1.0.0',
  description: 'A "quoted" description',
  main: 'ui/main.ui',
  icon: 'images/icon.png',
  files: { ui: ['ui/main.ui'], logic: ['logic/main.logic'], xdb: [], assets: ['images/pixel.png'] },
  config: { execution: 'worker', server: { url: 'https://sync.example', token: 'SECRET-TOKEN' } },
};
const bundle = zipSync(
  {
    'manifest.json': strToU8(JSON.stringify(manifest)),
    'permission.json': strToU8('{"permissions":{}}'),
    'ui/main.ui': strToU8('<logic src="../logic/main.logic" />\n<App><Text>Hi</Text></App>'),
    'logic/main.logic': strToU8('let n = 0'),
    'data/levels.json': strToU8('{"levels":[1]}'),
    'README.md': strToU8('# private notes'),
    // Withheld by `*.md` in another case: its kind is read from the extension in any case.
    'docs/NOTES.MD': strToU8('# more private notes'),
    'images/icon.png': icon,
    'images/pixel.png': pixel,
    'media/big.bin': [big, { level: 0 }],
    // What a private server bundle carries, deployed here by mistake as the
    // public client: its source must never reach a browser.
    'server/routes.logic': strToU8('route("/secret", () => DB_PASSWORD)'),
    'server/migrations/001.sql': strToU8('CREATE TABLE secrets (value TEXT);'),
  },
  { level: 6 }
);
const bundleDigest = createHash('sha256').update(bundle).digest('hex');

function config(extra = '') {
  return `<?php
return [
  'id' => 'served-test',
  'title' => 'Served <Title> & "Co"',
  'bundle' => __DIR__ . '/app.softn',
  'theme' => 'light',
  'loadingText' => 'One moment…',
  'withhold' => ['README.md', '*.md'],
  'cacheSeconds' => 60,
  ${extra}
];
`;
}

/**
 * The tests rewrite `serve.config.php` and ask again at once. PHP's opcache
 * keeps a compiled file for `opcache.revalidate_freq` seconds (two by
 * default) once the file is two seconds old, so a run that took longer than
 * that was answered from the settings of the test before: five tests failed
 * on a busy machine and none on an idle one. The servers here run without
 * it; what the host does with its settings is the same either way.
 */
const FRESH = ['-d', 'opcache.enable=0'];
const previewRouter = fileURLToPath(new URL('../scripts/preview-router.php', import.meta.url));

let root: string;
let server: ChildProcess | undefined;
let origin: string;
let cookie = '';

const FETCH_BAD_PORTS = new Set([
  1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061,
  6000, 6566, 6665, 6666, 6667, 6668, 6669, 6697, 10080,
]);

async function freePort(): Promise<number> {
  const held: net.Server[] = [];
  try {
    for (let i = 0; i < 32; i++) {
      const probe = net.createServer();
      await new Promise<void>((resolve, reject) => {
        probe.once('error', reject);
        probe.listen(0, '127.0.0.1', () => resolve());
      });
      const addr = probe.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      if (port > 0 && !FETCH_BAD_PORTS.has(port)) {
        await new Promise<void>((resolve) => probe.close(() => resolve()));
        return port;
      }
      held.push(probe);
    }
    throw new Error('could not allocate a fetch-safe ephemeral port');
  } finally {
    await Promise.all(held.map((p) => new Promise<void>((resolve) => p.close(() => resolve()))));
  }
}

function stopChild(child: ChildProcess | undefined): Promise<void> {
  if (!child || child.exitCode !== null || child.killed) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, 2000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill();
  });
}

async function start(): Promise<void> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const port = await freePort();
    const child = spawn(php, [...FRESH, '-S', `127.0.0.1:${port}`, '-t', join(root, 'webroot'), previewRouter], {
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    // Always drain stderr so php -S access logs never fill the OS pipe buffer and deadlock.
    child.stderr?.resume();
    let exited = false;
    child.on('exit', () => (exited = true));
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline && !exited) {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/index.php`, {
          headers: { 'Sec-Fetch-Mode': 'navigate' },
        });
        if (response.status > 0 && !exited && child.exitCode === null) {
          server = child;
          origin = `http://127.0.0.1:${port}`;
          return;
        }
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    await stopChild(child);
  }
  throw Error('PHP built-in server did not start');
}

const withCookie = (headers: Record<string, string> = {}) => ({ Cookie: cookie, ...headers });

/** A request with headers exactly as given, which fetch would not send. */
function rawStatus(path: string, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = new URL(origin);
    const request = http.request(
      { host: url.hostname, port: url.port, path, headers },
      (response) => {
        response.resume();
        response.on('end', () => resolve(response.statusCode ?? 0));
      }
    );
    request.on('error', reject);
    request.end();
  });
}

describe.skipIf(!available)('softn-serve over php -S', () => {
  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'softn-serve-'));
    mkdirSync(join(root, 'webroot'));
    mkdirSync(join(root, 'webroot/assets'));
    writeFileSync(join(root, 'webroot/assets/worker.js'), 'self.postMessage("ready")');
    mkdirSync(join(root, 'private'));
    const pub = fileURLToPath(new URL('../php/', import.meta.url));
    for (const name of ['index.php', 'softn-serve.php'])
      cpSync(join(pub, name), join(root, 'webroot', name));
    writeFileSync(join(root, 'private/app.softn'), bundle);
    writeFileSync(join(root, 'private/serve.config.php'), config());
    writeFileSync(
      join(root, 'private/shell.html'),
      shellTemplate('<script type="module" crossorigin src="./assets/index-test.js"></script>')
    );
    await start();
  });
  afterAll(async () => {
    await stopChild(server);
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  it('serves the preview worker with the isolation policy of its parent page', async () => {
    const worker = await fetch(`${origin}/assets/worker.js`);
    expect(worker.headers.get('cross-origin-embedder-policy')).toBe('credentialless');
    expect(worker.headers.get('content-type')).toMatch(/javascript/);
    expect(await worker.text()).toBe('self.postMessage("ready")');
  });

  it('renders the shell on the server with escaped settings, the icon link and the boot JSON', async () => {
    const response = await fetch(`${origin}/`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/text\/html/);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const html = await response.text();
    expect(html).toContain('<title>Served &lt;Title&gt; &amp; &quot;Co&quot;</title>');
    expect(html).toContain('<html lang="en" data-theme="light">');
    expect(html).toContain('background: #f5f5f8;');
    expect(html).toContain('<meta name="description" content="A &quot;quoted&quot; description">');
    expect(html).toContain('<link rel="icon" href="/index.php?icon" type="image/png">');
    expect(html).toContain('<span>One moment…</span>');
    expect(html).toContain(
      '<script type="module" crossorigin src="./assets/index-test.js"></script>'
    );
    const boot = html.match(/<script id="softn-boot" type="application\/json">(.*?)<\/script>/);
    expect(boot).not.toBeNull();
    expect(JSON.parse(boot![1])).toEqual({
      version: 1,
      endpoint: '/index.php',
      loadingText: 'One moment…',
    });
    const set = response.headers.get('set-cookie') ?? '';
    expect(set).toMatch(/^softn_viewer=1\.\d+\.[a-f0-9]{16}\.[a-f0-9]{32};/);
    expect(set).toMatch(/HttpOnly/i);
    expect(set).toMatch(/SameSite=Strict/i);
    expect(set).toMatch(/path=\//i);
    cookie = set.split(';')[0];
  });

  it('makes the page installable and gives links a card, with the manifest served without a cookie', async () => {
    const html = await (await fetch(`${origin}/`)).text();
    expect(html).toContain('<meta name="theme-color" content="#f5f5f8" />');
    expect(html).toContain('<link rel="manifest" href="/index.php?manifest">');
    expect(html).toContain('<meta name="application-name" content="Served &lt;Title&gt; &amp; &quot;Co&quot;">');
    expect(html).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png">');
    expect(html).toContain('<meta property="og:title" content="Served &lt;Title&gt; &amp; &quot;Co&quot;">');
    expect(html).toContain('<meta property="og:description" content="A &quot;quoted&quot; description">');
    expect(html).toContain(`<meta property="og:url" content="${origin}/">`);
    expect(html).toContain(`<meta property="og:image" content="${origin}/share.png">`);
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image">');
    expect(html).toContain('navigator.serviceWorker.register("/sw.js")');
    const response = await fetch(`${origin}/index.php?manifest`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/application\/manifest\+json/);
    const manifest = await response.json();
    expect(manifest).toMatchObject({
      id: '/',
      name: 'Served <Title> & "Co"',
      short_name: 'Served <Title> & "Co"',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      orientation: 'any',
      theme_color: '#f5f5f8',
      background_color: '#f5f5f8',
      lang: 'en',
      description: 'A "quoted" description',
    });
    expect(manifest.icons).toEqual([
      { src: '/pwa-icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/pwa-icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/pwa-icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ]);
    expect((await fetch(`${origin}/index.php?manifest`, { method: 'HEAD' })).status).toBe(200);
  });

  it('lets the operator tune the installable app, point previews at the public address, or turn it off', async () => {
    writeFileSync(
      join(root, 'private/serve.config.php'),
      config(
        `'pwa' => ['shortName' => 'Served', 'themeColor' => '#123456', 'orientation' => 'landscape', 'siteUrl' => 'https://example.test/app/', 'icons' => [['src' => 'my/icon.png', 'sizes' => '512x512', 'type' => 'image/png']], 'shareImage' => 'https://cdn.example.test/card.png', 'serviceWorker' => false],`
      )
    );
    let html = await (await fetch(`${origin}/`)).text();
    expect(html).toContain('<meta name="theme-color" content="#123456" />');
    expect(html).toContain('<meta name="application-name" content="Served">');
    expect(html).toContain('<meta property="og:url" content="https://example.test/app/">');
    expect(html).toContain('<meta property="og:image" content="https://cdn.example.test/card.png">');
    expect(html).not.toContain('serviceWorker.register');
    const manifest = await (await fetch(`${origin}/index.php?manifest`)).json();
    expect(manifest.short_name).toBe('Served');
    expect(manifest.orientation).toBe('landscape');
    expect(manifest.icons).toEqual([{ src: '/my/icon.png', sizes: '512x512', type: 'image/png' }]);
    writeFileSync(join(root, 'private/serve.config.php'), config(`'pwa' => false,`));
    html = await (await fetch(`${origin}/`)).text();
    expect(html).not.toContain('rel="manifest"');
    expect(html).not.toContain('og:title');
    expect(html).toContain('<meta name="theme-color" content="#f5f5f8" />');
    expect((await fetch(`${origin}/index.php?manifest`)).status).toBe(404);
    writeFileSync(join(root, 'private/serve.config.php'), config(`'pwa' => ['icons' => [['src' => '../evil.png', 'sizes' => '512x512']]],`));
    expect((await fetch(`${origin}/`)).status).toBe(503);
    writeFileSync(join(root, 'private/serve.config.php'), config());
  });

  it('draws the boot screen and the browser colours in the side the bundle declares, over the deployment theme', async () => {
    // A project that declares light or dark is drawn in that side whatever
    // the deployment's theme (components, theme/app-theme.ts). The page
    // before the app and the browser's colours around it follow it, so a
    // light app on a dark deployment does not open on a dark screen. The
    // document itself keeps the deployment's side: the permission bar is
    // drawn by it.
    const declaring = (theme: unknown) =>
      zipSync({
        'manifest.json': strToU8(JSON.stringify({ ...manifest, config: { theme } })),
        'ui/main.ui': strToU8('<App><Text>Hi</Text></App>'),
        'logic/main.logic': strToU8('let n = 0'),
      });
    const ground = { light: '#f5f5f8', dark: '#171821' };
    const ink = { light: '#171821', dark: '#f5f5f8' };
    const cases: [string, unknown, 'light' | 'dark'][] = [
      ['dark', { mode: 'light' }, 'light'],
      ['dark', { mode: 'dark' }, 'dark'],
      ['dark', { mode: 'system' }, 'dark'],
      ['dark', { primary: '#ff0000' }, 'dark'],
      ['dark', { mode: 'Light' }, 'dark'],
      ['dark', { mode: 1 }, 'dark'],
      ['dark', 'light', 'dark'],
      ['light', { mode: 'dark' }, 'dark'],
      ['light', { mode: 'system' }, 'light'],
    ];
    try {
      for (const [deployment, theme, side] of cases) {
        writeFileSync(join(root, 'private/declared.softn'), declaring(theme));
        writeFileSync(
          join(root, 'private/serve.config.php'),
          config(`'bundle' => __DIR__ . '/declared.softn', 'theme' => '${deployment}',`)
        );
        const label = `${deployment} deployment, theme ${JSON.stringify(theme)}`;
        const html = await (await fetch(`${origin}/`)).text();
        expect(html, label).toContain(`<html lang="en" data-theme="${deployment}">`);
        expect(html, label).toContain(`background: ${ground[side]};`);
        expect(html, label).toContain(`color: ${ink[side]};`);
        expect(html, label).toContain(`<meta name="theme-color" content="${ground[side]}" />`);
        expect(html, label).toContain(
          `<meta name="apple-mobile-web-app-status-bar-style" content="${side === 'dark' ? 'black-translucent' : 'default'}">`
        );
        const installed = await (await fetch(`${origin}/index.php?manifest`)).json();
        expect(installed.theme_color, label).toBe(ground[side]);
        expect(installed.background_color, label).toBe(ground[side]);
        // The deployment's theme is still what the runtime falls back to.
        const pack = await (
          await fetch(`${origin}/index.php?source`, { headers: withCookie() })
        ).json();
        expect(pack.theme, label).toBe(deployment);
      }
      // Colours the operator chose are kept; only the defaults follow the app.
      writeFileSync(join(root, 'private/declared.softn'), declaring({ mode: 'light' }));
      writeFileSync(
        join(root, 'private/serve.config.php'),
        config(
          `'bundle' => __DIR__ . '/declared.softn', 'theme' => 'dark', 'pwa' => ['themeColor' => '#123456', 'backgroundColor' => '#654321'],`
        )
      );
      let html = await (await fetch(`${origin}/`)).text();
      expect(html).toContain('<meta name="theme-color" content="#123456" />');
      expect(html).toContain('background: #f5f5f8;');
      const installed = await (await fetch(`${origin}/index.php?manifest`)).json();
      expect(installed.theme_color).toBe('#123456');
      expect(installed.background_color).toBe('#654321');
      writeFileSync(
        join(root, 'private/serve.config.php'),
        config(`'bundle' => __DIR__ . '/declared.softn', 'theme' => 'dark', 'pwa' => false,`)
      );
      html = await (await fetch(`${origin}/`)).text();
      expect(html).toContain('<meta name="theme-color" content="#f5f5f8" />');
    } finally {
      writeFileSync(join(root, 'private/serve.config.php'), config());
    }
  });

  it('cannot be framed by another site unless the operator lists it', async () => {
    // A page another site can frame can have its permission bar covered with a
    // look-alike and its Allow clicked for the visitor.
    let response = await fetch(`${origin}/`);
    const defaultCsp = response.headers.get('content-security-policy') ?? '';
    expect(defaultCsp).toMatch(/^base-uri 'self'; object-src 'none'; script-src 'self' 'wasm-unsafe-eval'/);
    expect(defaultCsp).toContain("worker-src 'self' blob:");
    expect(defaultCsp).toMatch(/; frame-ancestors 'self'$/);
    expect(response.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    writeFileSync(join(root, 'private/serve.config.php'), config(`'frameAncestors' => ['https://portal.example.com'],`));
    response = await fetch(`${origin}/`);
    const customCsp = response.headers.get('content-security-policy') ?? '';
    expect(customCsp).toMatch(/^base-uri 'self'; object-src 'none'; script-src 'self' 'wasm-unsafe-eval'/);
    expect(customCsp).toMatch(/; frame-ancestors 'self' https:\/\/portal\.example\.com$/);
    expect(response.headers.get('x-frame-options')).toBeNull();
    writeFileSync(join(root, 'private/serve.config.php'), config(`'frameAncestors' => ["https://x.example.com; script-src *"],`));
    expect((await fetch(`${origin}/`)).status).toBe(503);
    writeFileSync(join(root, 'private/serve.config.php'), config());
  });

  it('answers HEAD for the page without a body', async () => {
    const response = await fetch(`${origin}/index.php`, { method: 'HEAD' });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('');
  });

  it('refuses the source pack without the viewer cookie', async () => {
    const response = await fetch(`${origin}/index.php?source`);
    expect(response.status).toBe(403);
  });

  it('refuses a forged or expired cookie', async () => {
    const forged = cookie.replace(/\.[a-f0-9]{32}$/, '.' + '0'.repeat(32));
    expect(
      (await fetch(`${origin}/index.php?source`, { headers: { Cookie: forged } })).status
    ).toBe(403);
    const expired = cookie.replace(/=1\.\d+\./, '=1.1000.');
    expect(
      (await fetch(`${origin}/index.php?source`, { headers: { Cookie: expired } })).status
    ).toBe(403);
  });

  it('serves the source pack: text entries, entry names and a sanitized manifest', async () => {
    const response = await fetch(`${origin}/index.php?source`, { headers: withCookie() });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/application\/json/);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const pack = await response.json();
    expect(pack.version).toBe(1);
    expect(pack.id).toBe('served-test');
    expect(pack.title).toBe('Served <Title> & "Co"');
    expect(pack.theme).toBe('light');
    expect(pack.permissionMode).toBe('prompt');
    expect(pack.digest).toBe(bundleDigest);
    expect(pack.declared).toBeNull();
    expect(Object.keys(pack.text).sort()).toEqual([
      'data/levels.json',
      'logic/main.logic',
      'permission.json',
      'ui/main.ui',
    ]);
    expect(pack.text['logic/main.logic']).toBe('let n = 0');
    expect(pack.entries).toEqual({
      'images/icon.png': icon.length,
      'images/pixel.png': pixel.length,
      'media/big.bin': big.length,
    });
    expect(pack.manifest).toEqual({
      name: 'Served <example>',
      version: '1.0.0',
      description: 'A "quoted" description',
      main: 'ui/main.ui',
      icon: 'images/icon.png',
      files: manifest.files,
      config: { execution: 'worker' },
    });
    expect(JSON.stringify(pack)).not.toContain('SECRET-TOKEN');
    expect(JSON.stringify(pack)).not.toContain('private notes');
    expect(JSON.stringify(pack)).not.toContain('NOTES.MD');
    expect(JSON.stringify(pack)).not.toContain('server/');
  });

  it('serves a binary entry with its MIME type, an ETag and a private cache policy', async () => {
    const response = await fetch(`${origin}/index.php?entry=images/pixel.png`, {
      headers: withCookie(),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('content-length')).toBe(String(pixel.length));
    expect(response.headers.get('cache-control')).toBe('private, max-age=60');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-security-policy')).toBe("default-src 'none'; style-src 'unsafe-inline'; sandbox");
    expect(response.headers.get('accept-ranges')).toBe('bytes');
    const etag = response.headers.get('etag');
    expect(etag).toMatch(/^"[a-f0-9]+-300"$/);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(pixel);
    const cached = await fetch(`${origin}/index.php?entry=images/pixel.png`, {
      headers: withCookie({ 'If-None-Match': etag! }),
    });
    expect(cached.status).toBe(304);
  });

  it('answers byte ranges for media', async () => {
    const response = await fetch(`${origin}/index.php?entry=images/pixel.png`, {
      headers: withCookie({ Range: 'bytes=10-19' }),
    });
    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe('bytes 10-19/300');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(pixel.slice(10, 20));
    const tail = await fetch(`${origin}/index.php?entry=images/pixel.png`, {
      headers: withCookie({ Range: 'bytes=-5' }),
    });
    expect(tail.status).toBe(206);
    expect(new Uint8Array(await tail.arrayBuffer())).toEqual(pixel.slice(295));
    const bad = await fetch(`${origin}/index.php?entry=images/pixel.png`, {
      headers: withCookie({ Range: 'bytes=400-500' }),
    });
    expect(bad.status).toBe(416);
  });

  it('answers byte ranges inside a large entry, which is streamed rather than inflated into memory whole', async () => {
    const size = big.length;
    for (const [range, from, to] of [
      ['bytes=0-99', 0, 99],
      [`bytes=${5 * 1024 * 1024 + 7}-${5 * 1024 * 1024 + 70006}`, 5 * 1024 * 1024 + 7, 5 * 1024 * 1024 + 70006],
      [`bytes=${size - 1000}-`, size - 1000, size - 1],
      ['bytes=-4096', size - 4096, size - 1],
      [`bytes=${size - 10}-${size + 500}`, size - 10, size - 1],
    ] as const) {
      const response = await fetch(`${origin}/index.php?entry=media/big.bin`, {
        headers: withCookie({ Range: range }),
      });
      expect(response.status, range).toBe(206);
      expect(response.headers.get('content-range'), range).toBe(`bytes ${from}-${to}/${size}`);
      expect(response.headers.get('content-length'), range).toBe(String(to - from + 1));
      expect(new Uint8Array(await response.arrayBuffer()), range).toEqual(big.slice(from, to + 1));
    }
    const head = await fetch(`${origin}/index.php?entry=media/big.bin`, {
      method: 'HEAD',
      headers: withCookie({ Range: 'bytes=100-199' }),
    });
    expect(head.status).toBe(206);
    expect(head.headers.get('content-length')).toBe('100');
  });

  it('honours a range only when If-Range names the entry being served', async () => {
    const whole = await fetch(`${origin}/index.php?entry=images/pixel.png`, {
      headers: withCookie(),
    });
    const etag = whole.headers.get('etag')!;
    const current = await fetch(`${origin}/index.php?entry=images/pixel.png`, {
      headers: withCookie({ Range: 'bytes=10-19', 'If-Range': etag }),
    });
    expect(current.status).toBe(206);
    expect(new Uint8Array(await current.arrayBuffer())).toEqual(pixel.slice(10, 20));
    // A validator for some earlier build of the entry: the range is ignored
    // and the whole entry comes back, so the client does not splice bytes
    // of two different files together.
    const stale = await fetch(`${origin}/index.php?entry=images/pixel.png`, {
      headers: withCookie({ Range: 'bytes=10-19', 'If-Range': '"deadbeef-300"' }),
    });
    expect(stale.status).toBe(200);
    expect(stale.headers.get('content-range')).toBeNull();
    expect(new Uint8Array(await stale.arrayBuffer())).toEqual(pixel);
  });

  it('streams a large entry intact', async () => {
    const response = await fetch(`${origin}/index.php?entry=media/big.bin`, {
      headers: withCookie(),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/octet-stream');
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(bytes.length).toBe(big.length);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(
      createHash('sha256').update(big).digest('hex')
    );
  });

  it('serves the manifest icon', async () => {
    const response = await fetch(`${origin}/index.php?icon`, { headers: withCookie() });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(icon);
  });

  it.each([
    ['ui/main.ui', 'a text entry, which travels in the pack'],
    ['manifest.json', 'the raw manifest'],
    ['README.md', 'a withheld entry'],
    ['docs/NOTES.MD', 'an entry withheld by a pattern in another case'],
    ['server/migrations/001.sql', "a private server bundle's file"],
    ['./server/migrations/001.sql', 'the same, spelled with ./'],
    ['../private/app.softn', 'a traversal'],
    ['/etc/passwd', 'an absolute path'],
    ['images/missing.png', 'a missing entry'],
    ['images/', 'a directory'],
  ])('answers 404 for %s (%s)', async (name) => {
    const response = await fetch(`${origin}/index.php?entry=${encodeURIComponent(name)}`, {
      headers: withCookie(),
    });
    expect(response.status).toBe(404);
  });

  it('refuses a browser navigation and a fetch from another site, a sibling subdomain too, even with the cookie', async () => {
    // Node's fetch rewrites Sec-Fetch-* itself (they are forbidden request
    // headers), so these go out as raw HTTP requests. `same-site` is a sibling
    // subdomain, which SameSite=Strict sends the cookie to.
    const cases: Record<string, string>[] = [
      { 'Sec-Fetch-Mode': 'navigate' },
      { 'Sec-Fetch-Site': 'cross-site' },
      { 'Sec-Fetch-Site': 'same-site' },
    ];
    for (const headers of cases) {
      for (const query of ['source', 'entry=images/pixel.png', 'icon']) {
        const status = await rawStatus(`/index.php?${query}`, withCookie(headers));
        expect(status, `${query} ${JSON.stringify(headers)}`).toBe(403);
      }
    }
    // A request the browser starts itself (`none`, a favicon) and one from the page pass.
    for (const site of ['none', 'same-origin']) {
      expect(await rawStatus('/index.php?icon', withCookie({ 'Sec-Fetch-Site': site })), site).toBe(200);
    }
  });

  it('puts nothing of the archive on a URL', async () => {
    // Apache answers 404 for a path that is not a file; PHP's built-in server
    // hands every unknown path to index.php, which must answer 404 itself.
    for (const path of [
      '/app.softn',
      '/private/app.softn',
      '/../private/app.softn',
      '/serve.config.php',
      '/secret.key',
    ]) {
      const response = await fetch(`${origin}${path}`, { headers: withCookie() });
      expect(response.status, path).toBe(404);
      expect((await response.text()).startsWith('PK'), path).toBe(false);
    }
  });

  it('refuses methods other than GET and HEAD', async () => {
    const response = await fetch(`${origin}/index.php?source`, {
      method: 'POST',
      headers: withCookie(),
    });
    expect(response.status).toBe(405);
  });

  it('serves without a cookie when the operator turns the viewer token off', async () => {
    writeFileSync(join(root, 'private/serve.config.php'), config(`'viewerToken' => false,`));
    try {
      const response = await fetch(`${origin}/index.php?source`);
      expect(response.status).toBe(200);
    } finally {
      writeFileSync(join(root, 'private/serve.config.php'), config());
    }
  });

  it('pins the bundle digest and requires it for preapproved permissions', async () => {
    writeFileSync(
      join(root, 'private/serve.config.php'),
      config(`'permissionMode' => 'preapproved',`)
    );
    try {
      expect((await fetch(`${origin}/index.php?source`, { headers: withCookie() })).status).toBe(
        503
      );
      writeFileSync(
        join(root, 'private/serve.config.php'),
        config(`'permissionMode' => 'preapproved', 'sha256' => '${'0'.repeat(64)}',`)
      );
      expect((await fetch(`${origin}/index.php?source`, { headers: withCookie() })).status).toBe(
        503
      );
      writeFileSync(
        join(root, 'private/serve.config.php'),
        config(`'permissionMode' => 'preapproved', 'sha256' => '${bundleDigest}',`)
      );
      const response = await fetch(`${origin}/index.php?source`, { headers: withCookie() });
      expect(response.status).toBe(200);
      expect((await response.json()).permissionMode).toBe('preapproved');
    } finally {
      writeFileSync(join(root, 'private/serve.config.php'), config());
    }
  });

  it('identifies a new release when a deployment preserves its size and modification time', async () => {
    const app = join(root, 'private/app.softn');
    const fixedTime = new Date('2025-01-10T12:00:00Z');
    const build = (title: string) => zipSync({ 'index.html': strToU8(`<h1>${title}</h1>`) }, { level: 0, mtime: fixedTime });
    const releases = [build('Spring'), build('Summer')];
    expect(releases[1].length).toBe(releases[0].length);
    try {
      for (const bytes of releases) {
        writeFileSync(app, bytes);
        utimesSync(app, fixedTime, fixedTime);
        const response = await fetch(`${origin}/index.php?source`, { headers: withCookie() });
        expect(response.status).toBe(200);
        expect((await response.json()).digest).toBe(createHash('sha256').update(bytes).digest('hex'));
      }
    } finally {
      writeFileSync(app, bundle);
    }
  });

  it('sends an operator sidecar as the declaration', async () => {
    writeFileSync(
      join(root, 'private/permission.json'),
      '{"permissions":{"camera":{"enabled":true}}}'
    );
    writeFileSync(
      join(root, 'private/serve.config.php'),
      config(`'permissions' => __DIR__ . '/permission.json',`)
    );
    try {
      const response = await fetch(`${origin}/index.php?source`, { headers: withCookie() });
      expect((await response.json()).declared).toEqual({
        permissions: { camera: { enabled: true } },
      });
    } finally {
      writeFileSync(join(root, 'private/serve.config.php'), config());
    }
  });

  it('decides the engine, the page and the names of an archive as every other host does', async () => {
    const page = (title: string) => `<!doctype html><html><head><title>${title}</title></head><body><script src="./app.js"></script></body></html>`;
    const source = async (files: Record<string, Uint8Array>) => {
      writeFileSync(join(root, 'private/app.softn'), zipSync(files, { level: 6 }));
      const response = await fetch(`${origin}/index.php?source`);
      const body = await response.text();
      return { status: response.status, text: body, pack: response.status === 200 ? JSON.parse(body) : null };
    };
    writeFileSync(join(root, 'private/serve.config.php'), config(`'viewerToken' => false,`));
    try {
      // `"engine": 2.0` is 2: PHP reads it as a float, which was taken for a SoftN bundle.
      // With it, what the container reads of the manifest and nothing it does not.
      const typed = await source({
        'manifest.json': strToU8(
          '{"name":"Typed","version":"1","main":"index.html","engine":2.0,"id":"someone-else","imports":{"lib":"./lib.js","bad":7},"theme":"dark","config":{"python":{"packages":["numpy",3]},"server":{"token":"SECRET"}}}'
        ),
        'index.html': strToU8(page('Typed')),
        'lib.js': strToU8('export const a = 1;'),
      });
      expect(typed.status).toBe(200);
      expect(typed.pack.manifest).toEqual({
        name: 'Typed',
        version: '1',
        main: 'index.html',
        files: {},
        engine: 2,
        imports: { lib: './lib.js' },
        theme: 'dark',
        config: { python: { packages: ['numpy'] } },
      });
      expect(typed.text).not.toContain('SECRET');
      expect((await source({ 'manifest.json': strToU8('{"name":"E","version":"1","main":"index.html","engine":2e0}'), 'index.html': strToU8(page('E')) })).pack.manifest.engine).toBe(2);

      // A byte order mark ahead of the JSON is read past, as the browser's readers do.
      const marked = await source({
        'manifest.json': new Uint8Array([0xef, 0xbb, 0xbf, ...strToU8('{"name":"Marked","version":"1","main":"index.html","engine":2}')]),
        'index.html': strToU8(page('Marked')),
      });
      expect(marked.status).toBe(200);
      expect(marked.pack.manifest).toMatchObject({ name: 'Marked', engine: 2 });

      // Text that only looks like the number is not the container's, and a SoftN manifest gets none of its fields.
      const worded = await source({
        'manifest.json': strToU8('{"name":"Worded","version":"1","main":"ui/main.ui","engine":"2","imports":{"lib":"./lib.js"},"files":{"ui":["ui/main.ui"]}}'),
        'ui/main.ui': strToU8('<App><Text>Hi</Text></App>'),
      });
      expect(worded.status).toBe(200);
      expect(worded.pack.manifest.engine).toBeUndefined();
      expect(worded.pack.manifest.imports).toBeUndefined();

      // No manifest: the first page at the root by name, whatever it is called.
      const home = await source({ 'home.html': strToU8(page('Home Page')), 'about.html': strToU8(page('About')), 'app.js': strToU8('document.title = "x";') });
      expect(home.status).toBe(200);
      expect(home.pack.manifest).toMatchObject({ engine: 2, name: 'About', main: 'about.html' });
      expect(Object.keys(home.pack.text).sort()).toEqual(['about.html', 'app.js', 'home.html']);
      // index.html before app.html before the rest.
      expect((await source({ 'a.html': strToU8(page('A')), 'app.html': strToU8(page('App')) })).pack.manifest.main).toBe('app.html');
      expect((await source({ 'a.html': strToU8(page('A')), 'app.html': strToU8(page('App')), 'index.html': strToU8(page('Index')) })).pack.manifest.main).toBe('index.html');

      // A file whose name is all digits is a file: `?source` was a blank 500.
      const numbered = await source({ 'index.html': strToU8(page('Numbered')), '2024': strToU8('a year'), '-5': strToU8('minus five') });
      expect(numbered.status).toBe(200);
      expect(Object.keys(numbered.pack.entries).sort()).toEqual(['-5', '2024']);

      // The folder was zipped, not its files: said so, with the folder's name.
      const wrapped = await source({ 'dist/index.html': strToU8(page('Wrapped')), 'dist/app.js': strToU8('1') });
      expect(wrapped.status).toBe(503);
      expect(wrapped.text).toContain('inside a folder ("dist")');
      expect(wrapped.text).toContain('Zip the files themselves');
      // Nothing to open at all is still the plain refusal.
      const notes = await source({ 'readme.md': strToU8('# notes'), 'docs/a.md': strToU8('a') });
      expect(notes.status).toBe(503);
      expect(notes.text).toBe('Invalid application manifest.');
    } finally {
      writeFileSync(join(root, 'private/app.softn'), bundle);
      writeFileSync(join(root, 'private/serve.config.php'), config());
    }
  });

  describe('backend delivery policy', () => {
    const app = {
      engine: 2, name: 'BrewDesk', main: 'public/index.html', frontendRoot: 'public',
      icon: 'public/logo.png',
      backend: {
        runtime: 'php', entry: 'server/public/index.php', mode: 'api', routes: ['/api/'],
        env: { APP_LABEL: 'private-backend-setting' },
      },
      databases: [{
        name: 'app', engine: 'sqlite', file: 'app.db', persist: true,
        seedSql: 'server/migrations/001.sql', seedJson: 'public/initial.json',
      }],
    };
    const page = '<!doctype html><title>BrewDesk</title><p>Public workspace</p>';
    const files = {
      'manifest.json': strToU8(JSON.stringify(app)),
      'public/index.html': strToU8(page),
      'public/logo.png': icon,
      'server/public/index.php': strToU8('<?php echo json_encode(["ok" => true]);'),
      'server/public/.htaccess': strToU8('RewriteEngine On'),
      'server/migrations/001.sql': strToU8('CREATE TABLE items (id INTEGER PRIMARY KEY);'),
      'data/seed.db': strToU8('SQLite'),
      'private/notes.txt': strToU8('private-notes'),
      'server/README.md': strToU8('operator-withheld'),
      // Even inside frontendRoot, backend source and declared database seeds stay private remotely.
      'public/initial.json': strToU8('{"items":[]}'),
      'public/worker.rs': strToU8('fn main() {}'),
      'public/app.db-wal': strToU8('database-journal'),
      'public/addon.softn': zipSync({ 'index.php': strToU8('<?php echo "nested";') }),
    };
    function install(extra = '', archive = zipSync(files)) {
      writeFileSync(join(root, 'private/policy.softn'), archive);
      // Test the deployment policy independently of the viewer cookie guard.
      writeFileSync(join(root, 'private/serve.config.php'),
        config(`'bundle' => __DIR__ . '/policy.softn', 'viewerToken' => false, ${extra}`));
    }
    const request = (query = '') => fetch(`${origin}/index.php${query}`);
    afterEach(() => {
      writeFileSync(join(root, 'private/serve.config.php'), config());
    });

    it.each([
      ['absent', ''],
      ['false', "'allowBrowserBackend' => false,"],
    ])('refuses all app delivery when allowBrowserBackend is %s and no remote host is set', async (_, setting) => {
      install(setting);
      for (const query of ['', '?source', '?entry=data/seed.db', '?entry=public/logo.png', '?manifest', '?icon']) {
        const response = await request(query);
        expect(response.status, query || 'page').toBe(503);
        expect(response.headers.get('cache-control')).toBe('no-store');
        expect(await response.text()).not.toMatch(/BrewDesk|Public workspace|private-backend-setting|SQLite|json_encode/);
      }
    });

    it('only sends the embedded backend to the browser after explicit opt-in', async () => {
      install("'allowBrowserBackend' => true,");
      expect((await request()).status).toBe(200);
      const response = await request('?source');
      expect(response.status).toBe(200);
      const pack = await response.json();
      expect(pack.backendUrl).toBeUndefined();
      expect(pack.manifest).toMatchObject(app);
      expect(pack.text['server/public/index.php']).toContain('json_encode');
      expect(pack.text['server/public/.htaccess']).toContain('RewriteEngine');
      expect(pack.entries['data/seed.db']).toBe(6);
      expect(await (await request('?entry=data/seed.db')).text()).toBe('SQLite');
      expect(JSON.stringify(pack)).not.toMatch(/private-notes|operator-withheld/);
    });

    it('honours operator exclusions for backend source and binary entries even with browser opt-in', async () => {
      install("'allowBrowserBackend' => true, 'withhold' => ['server/public/', 'data/*.db'],");
      const response = await request('?source');
      expect(response.status).toBe(200);
      const pack = await response.json();
      expect(pack.text['public/index.html']).toBe(page);
      expect(pack.text['server/public/index.php']).toBeUndefined();
      expect(pack.text['server/public/.htaccess']).toBeUndefined();
      expect(pack.entries['data/seed.db']).toBeUndefined();
      expect((await request('?entry=data/seed.db')).status).toBe(404);
    });

    it.each([
      ['unset', ''],
      ['enabled', "'allowBrowserBackend' => true,"],
    ])('keeps the remote backend private with allowBrowserBackend %s', async (_, setting) => {
      install(`'backendUrl' => '/multi/', ${setting}`);
      expect((await request()).status).toBe(200);
      const response = await request('?source');
      expect(response.status).toBe(200);
      const pack = await response.json();
      expect(pack.backendUrl).toBe('/multi/');
      expect(pack.manifest.frontendRoot).toBe('public');
      expect(pack.manifest.backendRouting).toEqual({ mode: 'api', routes: ['/api/'] });
      expect(pack.manifest.backend).toBeUndefined();
      expect(pack.manifest.databases).toBeUndefined();
      expect(pack.text).toEqual({ 'public/index.html': page });
      expect(pack.entries).toEqual({ 'public/logo.png': icon.length });
      expect(JSON.stringify(pack)).not.toContain('private-backend-setting');
      expect((await request('?entry=public/logo.png')).status).toBe(200);
      for (const entry of ['data/seed.db', 'server/public/index.php', 'public/app.db-wal', 'public/initial.json', 'public/addon.softn']) {
        expect((await request('?entry=' + entry)).status, entry).toBe(404);
      }
    });

    // The container takes each of these for the folder `public`. This host
    // dropped the ones it did not recognise, and the list of what may leave
    // the server went with them: the backend's own modules were in the pack.
    it.each([
      ['public', { frontendRoot: 'public' }],
      ['./public', { frontendRoot: './public' }],
      ['public/.', { frontendRoot: 'public/.' }],
      ['/public//', { frontendRoot: '/public//' }],
      ['x/../public', { frontendRoot: 'x/../public' }],
      ['.\\public', { frontendRoot: '.\\public' }],
      ['frontend.root', { frontend: { root: './public' } }],
    ])('sends only the front end\'s folder when it is written as %s', async (_, declared) => {
      const archive = zipSync({
        'manifest.json': strToU8(JSON.stringify({
          engine: 2, name: 'Notes', main: 'public/index.html', ...declared,
          backend: { runtime: 'javascript', entry: 'server.js', mode: 'api', routes: ['/api/'] },
        })),
        'public/index.html': strToU8(page),
        'server.js': strToU8('import { check } from "./lib/auth.js";'),
        'lib/auth.js': strToU8('export const check = "private-rule";'),
        'config/settings.json': strToU8('{"note":"private-setting"}'),
        'data/ledger.bin': strToU8('private-bytes'),
      });
      install("'backendUrl' => '/',", archive);
      const pack = await (await request('?source')).json();
      expect(pack.text).toEqual({ 'public/index.html': page });
      expect(pack.entries).toEqual({});
      expect(pack.manifest.frontendRoot).toBe('public');
      expect((await request('?entry=data/ledger.bin')).status).toBe(404);
    });

    // An entry at the root names no folder, so only the entry itself stayed: its modules were in the pack.
    it.each(['public', 'dist', 'static', 'frontend'])('takes %s/ for the front end when the main page is in it and the backend starts at the root', async (folder) => {
      install("'backendUrl' => '/',", zipSync({
        'manifest.json': strToU8(JSON.stringify({
          engine: 2, name: 'Notes', main: `${folder}/index.html`,
          backend: { runtime: 'javascript', entry: 'server.js', mode: 'api', routes: ['/api/'] },
        })),
        [`${folder}/index.html`]: strToU8(page),
        'server.js': strToU8('import { check } from "./auth.js";'),
        'auth.js': strToU8('export const check = "private-rule";'),
        'routes/users.js': strToU8('export default {};'),
        'data/ledger.bin': strToU8('private-bytes'),
      }));
      const pack = await (await request('?source')).json();
      expect(pack.text).toEqual({ [`${folder}/index.html`]: page });
      expect(pack.entries).toEqual({});
      // It decides what leaves the server, and changes nothing about where the app finds its files.
      expect(pack.manifest.frontendRoot).toBeUndefined();
      expect((await request('?entry=data/ledger.bin')).status).toBe(404);
    });

    it('sends the files the shared cases say, and no other', async () => {
      const shared = JSON.parse(readFileSync(new URL('../../softn-api/test/withheld-files.json', import.meta.url), 'utf8')) as {
        cases: { name: string; manifest: object; files: Record<string, [string, string]> }[];
      };
      expect(shared.cases.length).toBeGreaterThan(20);
      for (const { name, manifest: said, files: given } of shared.cases) {
        const contents = Object.entries(given).map(([path, [, text]]) => [path, strToU8(text)]);
        install("'backendUrl' => '/', 'withhold' => [],", zipSync({ 'manifest.json': strToU8(JSON.stringify({ engine: 2, name: 'Ledger', ...said })), ...Object.fromEntries(contents) }));
        const response = await request('?source');
        expect(response.status, name).toBe(200);
        const pack = await response.json();
        // Nothing is published here, so a file that has no place is sent, as the app has it.
        const wanted = Object.keys(given).filter((path) => given[path][0] !== 'back');
        expect([...Object.keys(pack.text), ...Object.keys(pack.entries)].sort(), name).toEqual(wanted.sort());
        for (const key of ['backend', 'databases', 'withhold']) expect(pack.manifest, name).not.toHaveProperty(key);
        for (const path of Object.keys(given).filter((path) => given[path][0] === 'back').slice(0, 4)) {
          expect((await request('?entry=' + encodeURIComponent(path))).status, `${name}: ${path}`).toBe(404);
        }
      }
      // The last of them has files with no place, and the operator has been told.
      const last = createHash('sha256').update(readFileSync(join(root, 'private/policy.softn'))).digest('hex');
      expect(readFileSync(join(root, 'private/files.noted'), 'utf8').trim()).toBe(last);
    }, 60_000);

    it('has the rule for those files word for word as the directory has it', () => {
      const rule = (file: string) => {
        const text = readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
        const [from, to] = [text.indexOf('    // ── The rule ──\n'), text.indexOf('    // ── The end of the rule ──\n')];
        expect(to, file).toBeGreaterThan(from);
        expect(from, file).toBeGreaterThan(0);
        return text.slice(from, to);
      };
      expect(rule('../php/softn-serve.php')).toBe(rule('../../softn-api/lib/client_files.php'));
    });

    it('keeps the files of declared migrations on the server, whatever they are called', async () => {
      install("'backendUrl' => '/',", zipSync({
        'manifest.json': strToU8(JSON.stringify({
          engine: 2, name: 'Notes', main: 'index.html',
          databases: [{ name: 'app', file: 'app.db', seedSql: 'db/001.txt', migrations: [{ version: 2, file: '/db/./002.txt' }, null, { version: 3, sql: 'SELECT 1' }] }],
        })),
        'index.html': strToU8(page),
        'db/001.txt': strToU8('CREATE TABLE a (x)'),
        'db/002.txt': strToU8('CREATE TABLE b (x)'),
      }));
      const pack = await (await request('?source')).json();
      expect([...Object.keys(pack.text), ...Object.keys(pack.entries)]).toEqual(['index.html']);
      expect((await request('?entry=db/002.txt')).status).toBe(404);
    });

    it('refuses an archive whose front end folder is not one it could have', async () => {
      install("'backendUrl' => '/',", zipSync({
        'manifest.json': strToU8(JSON.stringify({ engine: 2, name: 'Notes', main: 'index.html', frontendRoot: 'C:/public' })),
        'index.html': strToU8(page),
        'lib/auth.js': strToU8('export const check = "private-rule";'),
      }));
      const response = await request('?source');
      expect(response.status).toBe(503);
      expect(await response.text()).not.toContain('private-rule');
    });

    it('never delivers the files tools keep passwords in, nor a backend\'s logs and seeds', async () => {
      const secrets = ['.npmrc', '.yarnrc', '.pypirc', '.netrc', 'config/.npmrc'];
      const served = ['app.log', 'database.seed.json'];
      const archive = zipSync({
        'manifest.json': strToU8('{"engine":2,"name":"Static","main":"index.html"}'),
        'index.html': strToU8(page),
        ...Object.fromEntries([...secrets, ...served].map((name) => [name, strToU8('private-' + name)])),
      });
      for (const [setting, hidden] of [['', secrets], ["'backendUrl' => '/',", [...secrets, ...served]]] as const) {
        install(setting, archive);
        const pack = await (await request('?source')).json();
        const names = [...Object.keys(pack.text), ...Object.keys(pack.entries)];
        expect(names.filter((name) => hidden.includes(name)), setting || 'static').toEqual([]);
        for (const name of hidden) expect((await request('?entry=' + name)).status, name).toBe(404);
      }
    });

    it.each(["'true'", '1', 'null'])('rejects non-boolean allowBrowserBackend value %s', async value => {
      // A static bundle would otherwise load, so a 503 must be a configuration error.
      install(`'allowBrowserBackend' => ${value},`, zipSync({ 'index.html': strToU8(page) }));
      const response = await request();
      expect(response.status).toBe(503);
      expect(await response.text()).toContain('allowBrowserBackend');
    });

    it.each(['https://example.invalid/api', '../backend'])('rejects non-local backendUrl %s', async value => {
      install(`'backendUrl' => '${value}',`);
      const response = await request();
      expect(response.status).toBe(503);
      expect(await response.text()).toContain('backendUrl');
    });

    it.each([true, 'render.js'])('protects an SSR entry declared with ssrEntry=%s', async ssrEntry => {
      const ssr = zipSync({
        'manifest.json': strToU8(JSON.stringify({ name: 'SSR', engine: 2, main: 'render.js', ssrEntry })),
        'render.js': strToU8('export const render = () => "server-only";'),
      });
      install('', ssr);
      expect((await request('?source')).status).toBe(503);
      install("'backendUrl' => '/',", ssr);
      const pack = await (await request('?source')).json();
      expect(pack.manifest.ssrEntry).toBeUndefined();
      expect(pack.manifest.backendRouting).toEqual({ mode: 'ssr' });
      expect(pack.text).toEqual({});
      expect((await request('?entry=render.js')).status).toBe(404);
    });

    it.each(['v1', 'v2'])('still serves a static %s bundle without its stray server files', async version => {
      const staticApp = version === 'v1' ? manifest : { name: 'Static', engine: 2, main: 'index.html' };
      install('', zipSync({
        'manifest.json': strToU8(JSON.stringify(staticApp)),
        [staticApp.main]: strToU8(version === 'v1' ? '<App />' : page),
        'server/logic.js': strToU8('server-code'),
        'server/storage.bin': strToU8('server-storage'),
      }));
      expect((await request()).status).toBe(200);
      const response = await request('?source');
      expect(response.status).toBe(200);
      const pack = await response.json();
      expect(Object.keys(pack.text)).toEqual([staticApp.main]);
      expect(pack.entries).toEqual({});
      expect((await request('?entry=server/storage.bin')).status).toBe(404);
    });

    it.each(['v2', 'manifestless'])('serves only the public files of a %s HTML app with undeclared backends', async kind => {
      const hidden = {
        'backend/index.ts': strToU8('export const handler = 1;'),
        'api/test.php': strToU8('<?php echo "test";'),
        'src/main.rs': strToU8('fn main() {}'),
        'nested.softn': zipSync(files),
      };
      install('', zipSync({
        ...(kind === 'v2' && { 'manifest.json': strToU8('{"engine":2,"name":"Static","main":"index.html"}') }),
        'index.html': strToU8(page),
        'assets/icon.png': icon,
        ...hidden,
      }));
      const response = await request('?source');
      expect(response.status).toBe(200);
      const pack = await response.json();
      expect(pack.text).toEqual({ 'index.html': page });
      expect(pack.entries).toEqual({ 'assets/icon.png': icon.length });
      for (const entry of Object.keys(hidden)) {
        expect((await request('?entry=' + entry)).status, entry).toBe(404);
      }
    });

    it.each([
      ['index.php', '<?php echo "backend-only";'],
      ['src/main.rs', 'fn main() { println!("backend-only"); }'],
    ])('refuses an inferred backend with only %s and no HTML entry', async (entry, code) => {
      install('', zipSync({ [entry]: strToU8(code) }));
      for (const query of ['', '?source', '?entry=' + entry]) {
        const response = await request(query);
        expect(response.status, query || 'page').toBe(503);
        expect(await response.text()).not.toContain('backend-only');
      }
    });
  });

  it('reports an unknown setting instead of guessing', async () => {
    writeFileSync(join(root, 'private/serve.config.php'), config(`'downloadable' => true,`));
    try {
      const response = await fetch(`${origin}/`);
      expect(response.status).toBe(503);
      expect(await response.text()).toContain('downloadable');
    } finally {
      writeFileSync(join(root, 'private/serve.config.php'), config());
    }
  });

  it('keeps the generated secret in the private directory', () => {
    expect(readFileSync(join(root, 'private/secret.key'), 'utf8').trim()).toMatch(/^[a-f0-9]{64}$/);
  });

  it('cuts the short name and the description by characters, whatever bytes they take', async () => {
    // Twenty two-byte and twenty four-byte characters: forty characters in
    // the 120 bytes a title may be. The short name is its first thirty.
    const title = 'é'.repeat(20) + '😀'.repeat(20);
    // A bundle whose own description runs past the 300 characters a page
    // carries, in characters of three bytes.
    const described = zipSync({
      'manifest.json': strToU8(JSON.stringify({ ...manifest, icon: undefined, description: '☃'.repeat(400) })),
      'ui/main.ui': strToU8('<App><Text>Hi</Text></App>'),
    });
    writeFileSync(join(root, 'private/long.softn'), described);
    const settings = (lines: string) =>
      `<?php\nreturn [\n  'id' => 'served-test',\n  'bundle' => __DIR__ . '/long.softn',\n  ${lines}\n];\n`;
    try {
      writeFileSync(join(root, 'private/serve.config.php'), settings(`'title' => '${title}',`));
      let response = await fetch(`${origin}/index.php?manifest`);
      expect(response.status).toBe(200);
      let served = await response.json();
      expect(served.name).toBe(title);
      expect(served.short_name).toBe('é'.repeat(20) + '😀'.repeat(10));
      expect([...served.description]).toHaveLength(300);
      expect(served.description).toBe('☃'.repeat(300));
      expect(await (await fetch(`${origin}/`)).text()).toContain(
        `<meta name="description" content="${'☃'.repeat(300)}">`
      );
      // A short name of thirty characters is taken, however many bytes; one more is refused.
      writeFileSync(
        join(root, 'private/serve.config.php'),
        settings(`'title' => 'T', 'pwa' => ['shortName' => '${'😀'.repeat(30)}'],`)
      );
      expect((await (await fetch(`${origin}/index.php?manifest`)).json()).short_name).toBe('😀'.repeat(30));
      writeFileSync(
        join(root, 'private/serve.config.php'),
        settings(`'title' => 'T', 'pwa' => ['shortName' => '${'😀'.repeat(31)}'],`)
      );
      response = await fetch(`${origin}/`);
      expect(response.status).toBe(503);
      expect(await response.text()).toBe('pwa.shortName must be 1 to 30 characters.');
      // Bytes that are no text become U+FFFD, on the page and in the manifest
      // alike, and are cut as the one character each then is.
      writeFileSync(
        join(root, 'private/serve.config.php'),
        settings(`'title' => "Caf\\xC3\\xA9 \\xFF\\xFE " . str_repeat("\\xE2\\x98\\x83", 30),`)
      );
      served = await (await fetch(`${origin}/index.php?manifest`)).json();
      expect(served.name).toBe('Café \uFFFD\uFFFD ' + '☃'.repeat(30));
      expect(served.short_name).toBe('Café \uFFFD\uFFFD ' + '☃'.repeat(22));
      expect(await (await fetch(`${origin}/`)).text()).toContain(
        `<meta name="application-name" content="${'Café \uFFFD\uFFFD ' + '☃'.repeat(22)}">`
      );
    } finally {
      writeFileSync(join(root, 'private/serve.config.php'), config());
      rmSync(join(root, 'private/long.softn'), { force: true });
    }
  });

  /**
   * A second PHP over the same deployment, started with settings of its own:
   * `-n` reads no php.ini, so it has only what is built in and what is named.
   */
  async function serve(args: string[]): Promise<{ origin: string; stop: () => void }> {
    for (let attempt = 0; attempt < 8; attempt++) {
      const port = await freePort();
      const child = spawn(php, [...args, ...FRESH, '-S', `127.0.0.1:${port}`, '-t', join(root, 'webroot')], {
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      child.stderr?.resume();
      let exited = false;
      child.on('exit', () => (exited = true));
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline && !exited) {
        try {
          await fetch(`http://127.0.0.1:${port}/no-such-page`);
          if (!exited && child.exitCode === null) {
            return { origin: `http://127.0.0.1:${port}`, stop: () => child.kill() };
          }
        } catch {
          await new Promise((r) => setTimeout(r, 100));
        }
      }
      await stopChild(child);
    }
    throw Error('PHP built-in server did not start');
  }
  /** What a PHP started with `args` has, of the things this host has ever asked for. */
  const has = (args: string[]) =>
    spawnSync(
      php,
      [...args, '-r', 'echo json_encode(["zip"=>class_exists("ZipArchive"),"mbstring"=>function_exists("mb_substr")]);'],
      { encoding: 'utf8' }
    );
  // zip alone, added to a PHP that reads no php.ini. Where zip is a shared
  // extension it has to be named (and found: Windows builds look in C:\php\ext
  // unless told); where it is built in, `-n` leaves it there.
  const extensionDir = spawnSync(php, ['-r', 'echo ini_get("extension_dir");'], { encoding: 'utf8' }).stdout.trim();
  const zipOnly = [['-n'], ['-n', '-d', `extension_dir=${extensionDir}`, '-d', 'extension=zip']].find((args) => {
    const probe = has(args);
    return probe.status === 0 && probe.stdout.includes('"zip":true');
  });

  it.skipIf(!zipOnly)(
    'serves on a PHP with the zip extension and no other, where the host disables ini_set, set_time_limit and ctype',
    async () => {
      // A stock Debian or Ubuntu PHP has no mbstring: this host answered every
      // request "503 Enable the PHP mbstring extension" there, for a short name
      // and a description. A shared host that disables ini_set or
      // set_time_limit got a blank 500 from the unguarded calls at the top of
      // the file, and one without ctype a fatal error wherever the viewer
      // cookie was read.
      const bare = await serve([...zipOnly!, '-d', 'disable_functions=ini_set,set_time_limit,ctype_digit']);
      try {
        const page = await fetch(`${bare.origin}/`);
        expect(page.status).toBe(200);
        expect(await page.text()).toContain('<title>Served &lt;Title&gt; &amp; &quot;Co&quot;</title>');
        const viewer = (page.headers.get('set-cookie') ?? '').split(';')[0];
        expect(viewer).toMatch(/^softn_viewer=1\./);
        const installable = await fetch(`${bare.origin}/index.php?manifest`);
        expect(installable.status).toBe(200);
        expect((await installable.json()).short_name).toBe('Served <Title> & "Co"');
        // The cookie is read here: its expiry was checked with ctype_digit().
        const pack = await fetch(`${bare.origin}/index.php?source`, { headers: { Cookie: viewer } });
        expect(pack.status).toBe(200);
        expect(Object.keys((await pack.json()).text)).toContain('ui/main.ui');
        const image = await fetch(`${bare.origin}/index.php?entry=images/pixel.png`, { headers: { Cookie: viewer } });
        expect(image.status).toBe(200);
        expect(new Uint8Array(await image.arrayBuffer())).toEqual(pixel);
        // A cookie whose expiry is no number is still refused, by the same check.
        const forged = viewer.replace(/^softn_viewer=1\.\d+\./, 'softn_viewer=1.12x4.');
        expect((await fetch(`${bare.origin}/index.php?source`, { headers: { Cookie: forged } })).status).toBe(403);
      } finally {
        bare.stop();
      }
    }
  );

  const noZip = has(['-n']);
  it.skipIf(noZip.status !== 0 || !noZip.stdout.includes('"zip":false'))(
    'says which extension is missing, and which package has it, on a PHP without zip',
    async () => {
      // The one extension this host cannot do without. The message named the
      // extension; on the stock PHP that lacks it the operator needs the package.
      const bare = await serve(['-n']);
      try {
        const response = await fetch(`${bare.origin}/`);
        expect(response.status).toBe(503);
        const said = await response.text();
        expect(said).toMatch(/^Enable the PHP zip extension/);
        expect(said).toContain('php-zip');
      } finally {
        bare.stop();
      }
    }
  );

  // php-cgi, the SAPI a web server hands requests to, takes what the server
  // says of the request from its environment; `php -S` decides it all itself.
  const cgiAvailable = (() => {
    const probe = spawnSync('php-cgi', ['-m'], { encoding: 'utf8' });
    return probe.status === 0 && /^zip$/m.test(probe.stdout.replace(/\r/g, ''));
  })();
  it.skipIf(!cgiAvailable)(
    'refuses a private directory beside the page whatever the server calls its document root',
    () => {
      // A site mounted with Alias, or a user directory: DOCUMENT_ROOT is the
      // main site's, somewhere else. Only DOCUMENT_ROOT was looked at, so a
      // private directory put beside index.php passed the check, with the
      // archive and the cookie secret on a URL wherever .htaccess is not read.
      const site = mkdtempSync(join(tmpdir(), 'softn-serve-mounted-'));
      try {
        mkdirSync(join(site, 'elsewhere'));
        mkdirSync(join(site, 'mounted/private'), { recursive: true });
        cpSync(fileURLToPath(new URL('../php/softn-serve.php', import.meta.url)), join(site, 'mounted/softn-serve.php'));
        writeFileSync(
          join(site, 'mounted/index.php'),
          "<?php\n$private = __DIR__ . '/private';\nrequire __DIR__ . '/softn-serve.php';\n"
        );
        writeFileSync(join(site, 'mounted/private/app.softn'), bundle);
        writeFileSync(
          join(site, 'mounted/private/shell.html'),
          shellTemplate('<script type="module" crossorigin src="./assets/index-test.js"></script>')
        );
        const ask = (extra = '') => {
          writeFileSync(join(site, 'mounted/private/serve.config.php'), config(extra));
          const r = spawnSync('php-cgi', [], {
            encoding: 'utf8',
            env: {
              ...process.env,
              REQUEST_METHOD: 'GET',
              REQUEST_URI: '/~someone/index.php',
              SCRIPT_NAME: '/~someone/index.php',
              SCRIPT_FILENAME: join(site, 'mounted/index.php'),
              DOCUMENT_ROOT: join(site, 'elsewhere'),
              REDIRECT_STATUS: '200',
              GATEWAY_INTERFACE: 'CGI/1.1',
              SERVER_PROTOCOL: 'HTTP/1.1',
              HTTP_HOST: 'site.example',
            },
          });
          const [head, body = ''] = r.stdout.split(/\r?\n\r?\n/, 2);
          return { status: Number(head.match(/^Status: (\d+)/m)?.[1] ?? '200'), body };
        };
        const refused = ask();
        expect(refused.status).toBe(503);
        expect(refused.body).toBe('The private directory must be outside the public document root.');
        // The operator who means it says so, as before.
        expect(ask(`'allowPrivateInWebroot' => true,`).status).toBe(200);
      } finally {
        rmSync(site, { recursive: true, force: true });
      }
    }
  );

  /**
   * softn-serve.php's own functions, called in a PHP of their own. The file
   * answers a request and exits as it is loaded (here: 404, for a request
   * that is no page of its); what was registered to run at shutdown runs
   * after that, with every function of the file defined. `body` is the body
   * of a PHP function that is handed `$argv` and returns what to report.
   */
  function inServe(body: string, ...args: string[]): unknown {
    const file = fileURLToPath(new URL('../php/softn-serve.php', import.meta.url));
    const script =
      `register_shutdown_function(function () use ($argv) { ob_start(); $result = (function () use ($argv) { ${body} })(); ob_end_clean(); echo "\\n@@" . json_encode($result); });` +
      `$private = $argv[1]; require ${JSON.stringify(file)};`;
    const r = spawnSync(php, ['-r', script, ...args], { encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    const [, reported] = r.stdout.split('\n@@');
    expect(reported, r.stdout + r.stderr).toBeDefined();
    return JSON.parse(reported);
  }

  it('tells the operator what the rule for a backend\'s files left open, once for each bundle', () => {
    const dir = mkdtempSync(join(tmpdir(), 'softn-serve-note-'));
    try {
      const lines = inServe(
        `ini_set('error_log', $argv[1] . '/log'); ini_set('log_errors', '1');
         foreach (['index.html', 'public/index.html'] as $main) {
           $files = [$main, 'server.js', 'db.js', 'customers.csv'];
           $rule = new SoftnClientFiles($files, ['main' => $main, 'backend' => ['entry' => 'server.js']], fn() => '');
           for ($i = 0; $i < 3; $i++) softn_note_files($rule, hash('sha256', $main), $argv[1]);
         }
         softn_note_files(new SoftnClientFiles(['index.html', 'server.js'], ['main' => 'index.html', 'backend' => ['entry' => 'server.js']], fn() => ''), 'c', $argv[1]);
         return file($argv[1] . '/log');`,
        dir
      ) as string[];
      expect(lines).toHaveLength(2);
      expect(lines[0]).toMatch(/they go to visitors: customers\.csv, db\.js\./);
      expect(lines[1]).toMatch(/stay on the server: customers\.csv, db\.js\./);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('gives every first visitor the same secret, whichever of them wrote it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'softn-serve-secret-'));
    const first = 'a'.repeat(64);
    const second = 'b'.repeat(64);
    try {
      // Two first requests that both found no secret.key, in the order they
      // come to write. The second used to write over the first's: the first
      // visitor then held a cookie signed with a secret that was gone, and
      // the application answered "Open the application page first" to its
      // own page. The second is now given the first's.
      mkdirSync(join(dir, 'raced'));
      expect(
        inServe(
          `$file = $argv[1] . '/raced/secret.key';
           $one = softn_secret_claim($file, $argv[2]);
           $two = softn_secret_claim($file, $argv[3]);
           return ['one' => $one, 'two' => $two, 'disk' => file_get_contents($file), 'read' => softn_secret_read($file),
             'left' => array_map('basename', glob($argv[1] . '/raced/*'))];`,
          dir,
          first,
          second
        )
      ).toEqual({ one: first, two: first, disk: first + '\n', read: first, left: ['secret.key'] });
      // A file that is there and is no whole secret is never taken for one:
      // not an empty one (a writer that has the name and has not written),
      // not one cut short.
      mkdirSync(join(dir, 'cut'));
      for (const content of ['', 'only-the-start-of-a-secret\n']) {
        writeFileSync(join(dir, 'cut/secret.key'), content);
        expect(inServe(`return softn_secret_read($argv[1] . '/cut/secret.key');`, dir)).toBeNull();
      }
      // Nobody finishes writing it (it was damaged, not being written): the
      // request waits half a second for a writer, then puts a whole secret
      // in its place in one step, and the next request is given that one.
      const began = Date.now();
      expect(
        inServe(
          `$file = $argv[1] . '/cut/secret.key';
           $mine = softn_secret_claim($file, $argv[2]);
           return ['mine' => $mine, 'disk' => file_get_contents($file), 'next' => softn_secret_claim($file, $argv[3]),
             'left' => array_map('basename', glob($argv[1] . '/cut/*'))];`,
          dir,
          first,
          second
        )
      ).toEqual({ mine: first, disk: first + '\n', next: first, left: ['secret.key'] });
      expect(Date.now() - began).toBeGreaterThanOrEqual(450);
      // Nowhere to write is nothing claimed, which the page answers as 503.
      expect(inServe(`return softn_secret_claim($argv[1] . '/no-such-directory/secret.key', $argv[2]);`, dir, first)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(!cgiAvailable)('sixteen first visitors arriving together all hold a cookie that works', async () => {
    // The same thing with nothing arranged: a deployment with no secret.key
    // yet and sixteen page requests at once, each a PHP process of its own.
    // Overwritten, the secret left one visitor in a few dozen such starts
    // with a cookie it did not sign (measured: 1 round in 20 to 30).
    const site = mkdtempSync(join(tmpdir(), 'softn-serve-first-'));
    try {
      mkdirSync(join(site, 'webroot'));
      mkdirSync(join(site, 'private'));
      const source = fileURLToPath(new URL('../php/', import.meta.url));
      for (const name of ['index.php', 'softn-serve.php']) cpSync(join(source, name), join(site, 'webroot', name));
      writeFileSync(join(site, 'private/app.softn'), bundle);
      writeFileSync(join(site, 'private/serve.config.php'), config());
      writeFileSync(
        join(site, 'private/shell.html'),
        shellTemplate('<script type="module" crossorigin src="./assets/index-test.js"></script>')
      );
      const visit = () =>
        new Promise<string>((resolve) => {
          const child = spawn('php-cgi', FRESH, {
            stdio: ['ignore', 'pipe', 'ignore'],
            env: {
              ...process.env,
              REQUEST_METHOD: 'GET',
              REQUEST_URI: '/index.php',
              SCRIPT_NAME: '/index.php',
              SCRIPT_FILENAME: join(site, 'webroot/index.php'),
              DOCUMENT_ROOT: join(site, 'webroot'),
              REDIRECT_STATUS: '200',
              GATEWAY_INTERFACE: 'CGI/1.1',
              SERVER_PROTOCOL: 'HTTP/1.1',
              HTTP_HOST: 'site.example',
            },
          });
          let out = '';
          child.stdout.on('data', (chunk) => (out += chunk));
          child.on('close', () => resolve(out));
        });
      const pages = await Promise.all(Array.from({ length: 16 }, visit));
      const secret = readFileSync(join(site, 'private/secret.key'), 'utf8').trim();
      expect(secret).toMatch(/^[a-f0-9]{64}$/);
      for (const page of pages) {
        expect(page).not.toMatch(/^Status: [45]/m);
        const token = page.match(/^Set-Cookie: softn_viewer=([^;\r\n]+)/im)?.[1] ?? '';
        const parts = token.split('.');
        expect(parts).toHaveLength(4);
        // The cookie softn_token_valid() will be shown: signed with the one secret on disk.
        expect(parts[3]).toBe(createHmac('sha256', secret).update(parts.slice(0, 3).join('.')).digest('hex').slice(0, 32));
      }
    } finally {
      rmSync(site, { recursive: true, force: true });
    }
  });

  it('supports opt-in prerender View-Source HTML, JSON-LD under CSP, and ETag/304 when viewerToken is false', async () => {
    const richBundle = zipSync({
      'manifest.json': strToU8(JSON.stringify({ ...manifest, description: 'Public dashboard app' })),
      'ui/main.ui': strToU8(
        '<logic src="../logic/main.logic" />\n' +
          '<App><Heading>Status Board</Heading><Text>All systems green.</Text>' +
          '<Link href="https://status.example.test">Live Status</Link>' +
          '<Link href="javascript:alert(1)">Blocked</Link></App>'
      ),
      'logic/main.logic': strToU8('let privateToken = "NEVER_IN_HTML";'),
    });
    const richPath = join(root, 'private/prerender.softn');
    writeFileSync(richPath, richBundle);
    try {
      // Default prerender=false keeps private bundle UI out of initial HTML
      writeFileSync(join(root, 'private/serve.config.php'), config(`'bundle' => __DIR__ . '/prerender.softn',`));
      const privHtml = await (await fetch(`${origin}/`)).text();
      expect(privHtml).not.toContain('data-softn-ssr="single"');
      expect(privHtml).not.toContain('All systems green.');
      expect(privHtml).toContain('application/ld+json');

      // Opt-in prerender=true + viewerToken=false emits sanitized HTML, JSON-LD, ETag & 304
      writeFileSync(
        join(root, 'private/serve.config.php'),
        config(`'bundle' => __DIR__ . '/prerender.softn', 'prerender' => true, 'viewerToken' => false,`)
      );
      const res = await fetch(`${origin}/`);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-cache');
      const etag = res.headers.get('etag');
      expect(etag).toBeTruthy();
      const csp = res.headers.get('content-security-policy') ?? '';
      expect(csp).toMatch(/^base-uri 'self'; object-src 'none'; script-src 'self' 'wasm-unsafe-eval'/);
      const html = await res.text();
      expect(html).toContain('data-softn-ssr="single"');
      expect(html).toContain('<h2>Status Board</h2>');
      expect(html).toContain('<p>All systems green.</p>');
      expect(html).toContain('<a href="https://status.example.test" rel="nofollow ugc noopener noreferrer">Live Status</a>');
      expect(res.headers.get('vary')).toBe('Host, X-Forwarded-Proto');
      expect(html).not.toContain('javascript:alert');
      expect(html).not.toContain('NEVER_IN_HTML');

      const notMod = await fetch(`${origin}/`, { headers: { 'If-None-Match': etag! } });
      expect(notMod.status).toBe(304);
      const notModGzip = await fetch(`${origin}/`, { headers: { 'If-None-Match': etag!.replace(/"$/, '-gzip"') } });
      expect(notModGzip.status).toBe(304);

      // Invalid non-boolean prerender fails closed with 503
      writeFileSync(join(root, 'private/serve.config.php'), config(`'prerender' => 'yes',`));
      expect((await fetch(`${origin}/`)).status).toBe(503);
    } finally {
      writeFileSync(join(root, 'private/serve.config.php'), config());
    }
  });
});
