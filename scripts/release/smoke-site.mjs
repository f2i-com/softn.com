#!/usr/bin/env node
/**
 * Serve a built site the way a host would and ask it what a browser asks.
 *
 *   node scripts/release/smoke-site.mjs --root dist
 *   node scripts/release/smoke-site.mjs --root smoke-root     (an unpacked release archive)
 *
 * The release workflow proves the archive's bytes match dist/ and that the
 * archive opens. Neither proves the site inside it works: that the landing
 * page and the runtime are served at their paths, that a nested route such
 * as /web/app/Notes reaches the runtime's shell rather than the landing
 * page's, that the PHP directory API answers and seeds itself from the
 * bundles beside it, that a bundle and a hashed asset come back with the
 * cross-origin isolation headers the runtime's worker mode depends on. This
 * script starts PHP's built-in server on the root with the API's router in
 * front of it — the same arrangement the README gives for a local preview,
 * and the stand-in for the deployed .htaccess — and checks each of those.
 *
 * The API's state goes to a temporary directory (SOFTN_DATA_DIR), so the
 * root is not written to: dist/ can be smoke-tested and then packaged.
 *
 * Needs `php` on PATH with pdo_sqlite and zip. Without it the script fails:
 * a release gate that quietly passes when its tool is missing is not one.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import starters from '../../examples/offline-web-apps/catalog.json' with { type: 'json' };
import flashExamples from '../../examples/flash-arcade/catalog.json' with { type: 'json' };

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
const root = path.resolve(opt('--root') ?? 'dist');

function fail(message) {
  console.error(`smoke: ${message}`);
  process.exit(1);
}

for (const required of ['index.html', 'web/index.html', 'play/index.html', 'api/index.php', 'api/router.php', '.htaccess', 'BUILD-INFO.json']) {
  if (!fs.existsSync(path.join(root, required))) fail(`${root} has no ${required}; is it a built site?`);
}
// Landing-page starters ship in every build. The optional /demos catalogue
// supplies directory listings when the build uses --with-demos.
const buildInfo = JSON.parse(fs.readFileSync(path.join(root, 'BUILD-INFO.json'), 'utf8'));
const bundled = Number(buildInfo?.examples?.bundled ?? 0);
if (bundled > 0 && !fs.existsSync(path.join(root, 'demos/index.json'))) fail(`${root} claims ${bundled} example bundles but has no demos/index.json`);
if (bundled === 0 && fs.existsSync(path.join(root, 'demos'))) fail(`${root} claims no example bundles but has a demos/ directory`);

const php = spawnSync('php', ['-v'], { encoding: 'utf8' });
if (php.status !== 0) fail('php is not on PATH. The smoke test serves the site through PHP, as a host does.');

const FETCH_BAD_PORTS = new Set([
  1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061,
  6000, 6566, 6665, 6666, 6667, 6668, 6669, 6697, 10080,
]);

async function freePort() {
  const held = [];
  try {
    for (let i = 0; i < 32; i++) {
      const probe = net.createServer();
      probe.unref();
      await new Promise((resolve, reject) => {
        probe.once('error', reject);
        probe.listen(0, '127.0.0.1', resolve);
      });
      const { port } = probe.address();
      if (!FETCH_BAD_PORTS.has(port)) {
        await new Promise((resolve) => probe.close(resolve));
        return port;
      }
      held.push(probe);
    }
    throw new Error('could not allocate a fetch-safe ephemeral port');
  } finally {
    await Promise.all(held.map((p) => new Promise((resolve) => p.close(resolve))));
  }
}

const port = await freePort();
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'softn-smoke-'));
const base = `http://127.0.0.1:${port}`;
const server = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', root, path.join(root, 'api/router.php')], {
  env: { ...process.env, SOFTN_DATA_DIR: dataDir },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.on('error', (err) => { serverLog += `spawn error: ${err.message}\n`; });
server.stdout.on('data', (d) => (serverLog += d));
server.stderr.on('data', (d) => (serverLog += d));

function cleanup() {
  if (server.exitCode === null && server.pid) {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
    } else if (!server.killed) {
      server.kill();
    }
  }
  try {
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } catch {
    /* ignore cleanup contention on exit */
  }
}
process.on('exit', cleanup);
process.on('SIGINT', () => { cleanup(); process.exit(130); });
process.on('SIGTERM', () => { cleanup(); process.exit(143); });

async function waitForServer(ms = 20000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (server.exitCode !== null) {
      fail(`php -S exited early with code ${server.exitCode}\n${serverLog}`);
    }
    try {
      const r = await fetch(`${base}/api/health`);
      if (r.ok || r.status === 503) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  fail(`the server did not come up on ${base}\n${serverLog}`);
}

const failures = [];
let passed = 0;

/**
 * One request and what it must come back as. `html: true` accepts text/html
 * (the SPA shells); `isolated: true` requires the two cross-origin isolation
 * headers, which must be on every response a worker-mode app fetches.
 */
async function check(name, url, { accept = 'text/html', status = 200, type, isolated = false, body } = {}) {
  let res;
  let text;
  try {
    res = await fetch(base + url, { headers: { Accept: accept }, redirect: 'manual' });
    text = await res.text();
  } catch (err) {
    failures.push(`${name}: ${url} -> ${err.message}`);
    return null;
  }
  const problems = [];
  if (res.status !== status) problems.push(`status ${res.status}, wanted ${status}`);
  const contentType = res.headers.get('content-type') ?? '';
  if (type && !contentType.startsWith(type)) problems.push(`content-type "${contentType}", wanted ${type}`);
  if (isolated) {
    if (res.headers.get('cross-origin-opener-policy') !== 'same-origin') problems.push('no Cross-Origin-Opener-Policy: same-origin');
    const coep = res.headers.get('cross-origin-embedder-policy');
    if (coep !== 'credentialless' && coep !== 'require-corp') problems.push('no Cross-Origin-Embedder-Policy');
  }
  if (body) {
    try {
      const verdict = body(text, res);
      if (typeof verdict === 'string') problems.push(verdict);
    } catch (err) {
      problems.push(`body check threw: ${err.message}`);
    }
  }
  if (problems.length > 0) failures.push(`${name}: ${url} -> ${problems.join('; ')}`);
  else passed += 1;
  return text;
}

const json = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/**
 * Where the builds put what they emit: one folder for the site and each of its apps. (Each
 * had a folder of its own, `/assets/`, `/web/assets/`, `/play/assets/`, and this looked in
 * those: once the builds shared a folder, a sound archive failed here for having nothing
 * where nothing is written any more.)
 */
const BUILT = '/shared/assets/';
/** The first built file of one of `kinds` (`js`, `js|css`) a page names. */
const builtFile = (page, kinds) => page.match(new RegExp(`(?:src|href)="(${BUILT}[^"]+\\.(?:${kinds}))"`))?.[1];

await waitForServer();

// ── The pages ──────────────────────────────────────────────────────────
const landing = await check('landing page', '/', { type: 'text/html', isolated: true, body: (t) => (t.includes('id="root"') ? true : 'no #root in index.html') });
const runtime = await check('runtime shell', '/web/', { type: 'text/html', isolated: true, body: (t) => (t.includes('id="root"') ? true : 'no #root in web/index.html') });
if (landing !== null && runtime !== null && landing === runtime) failures.push('runtime shell: /web/ served the landing page, not the runtime');

// A nested route inside each app must reach that app's shell, not the
// landing page's: a generic static server sends index.html for everything,
// which looks fine at the HTTP layer and boots the wrong React app.
const landingScript = landing ? builtFile(landing, 'js') : null;
const isSiteShell = (t) => {
  if (t === landing) return true;
  if (!t.includes('id="root"')) return 'no #root in directory page';
  if (landingScript && !t.includes(landingScript)) return 'not the site shell';
  if (!t.includes('data-softn-ssr="directory"')) return 'missing directory SSR markup';
  return true;
};
await check('directory page route', '/apps', { type: 'text/html', body: isSiteShell });
await check('directory page route with a query', '/apps?category=games', { type: 'text/html', body: isSiteShell });
await check('runtime nested route', '/web/app/Notes', { type: 'text/html', isolated: true, body: (t) => (t === runtime ? true : 'not the runtime shell') });
await check('runtime deeper route', '/web/app/Notes/page/settings', { type: 'text/html', isolated: true, body: (t) => (t === runtime ? true : 'not the runtime shell') });
await check('runtime route with a dot in it', '/web/app/~Notes%20v1.2', { type: 'text/html', isolated: true, body: (t) => (t === runtime ? true : 'not the runtime shell') });
await check('runtime without trailing slash redirects', '/web', { status: 308 });
for (const app of ['builder', 'studio', 'game']) {
  if (fs.existsSync(path.join(root, app, 'index.html'))) {
    await check(`${app} shell`, `/${app}/`, { type: 'text/html', isolated: true, body: (t) => (t.includes('id="root"') ? true : 'no #root') });
  }
}

// ── The API ────────────────────────────────────────────────────────────
await check('api health', '/api/health', {
  accept: 'application/json',
  type: 'application/json',
  body: (t) => {
    const j = json(t);
    if (!j || j.ok !== true) return `not ok: ${t.slice(0, 200)}`;
    if (j.dataWritable !== true) return 'data dir not writable';
    if (j.zip !== true) return 'PHP has no zip extension';
    return true;
  },
});
let firstSlug = null;
await check(bundled > 0 ? 'api lists the seeded examples' : 'api answers with an empty directory', '/api/apps?perPage=48', {
  accept: 'application/json',
  type: 'application/json',
  body: (t) => {
    const j = json(t);
    if (!j || j.ok !== true) return `not ok: ${t.slice(0, 200)}`;
    if (!Array.isArray(j.apps)) return 'no apps array';
    if (bundled > 0 && j.apps.length === 0) return 'no apps: the examples beside the API did not seed';
    if (bundled === 0 && j.apps.length !== 0) return `${j.apps.length} apps in a build that ships none`;
    firstSlug = j.apps.find((a) => a.slug === 'notes')?.slug ?? j.apps[0]?.slug ?? null;
    return true;
  },
});
await check('api categories', '/api/categories', {
  accept: 'application/json',
  type: 'application/json',
  body: (t) => {
    const j = json(t);
    return j && j.ok === true && Array.isArray(j.categories) && j.categories.length > 0 ? true : 'no categories';
  },
});
if (firstSlug) {
  await check('api one app', `/api/apps/${firstSlug}`, {
    accept: 'application/json',
    type: 'application/json',
    body: (t) => {
      const j = json(t);
      if (!j || j.ok !== true || j.app?.slug !== firstSlug) return `wrong app: ${t.slice(0, 200)}`;
      if (!Array.isArray(j.app.capabilities)) return 'no capabilities array';
      return true;
    },
  });
  await check('api serves the bundle', `/api/apps/${firstSlug}/bundle.softn`, {
    accept: '*/*',
    type: 'application/octet-stream',
    body: (t) => (t.length > 100 && t.startsWith('PK') ? true : 'not a zip'),
  });
  await check('share page', `/app/${firstSlug}`, { type: 'text/html', body: (t) => (t.includes('og:title') ? true : 'no Open Graph tags') });
  // The play page: the shell with this app's configuration written in, and
  // isolated, since a worker-mode app runs in this document.
  const play = await check('play page', `/play/${firstSlug}`, {
    type: 'text/html',
    isolated: true,
    body: (t) => {
      const m = t.match(/<script type="application\/json" id="softn-runtime-config">(.*?)<\/script>/s);
      if (!m) return 'no runtime config in the page';
      const cfg = json(m[1]);
      if (!cfg || cfg.id !== firstSlug) return `config is for ${cfg?.id}, not ${firstSlug}`;
      if (!/^[a-f0-9]{64}$/.test(cfg.sha256 ?? '')) return 'no digest';
      // Addressed by version and digest, so a cached copy is never other bytes.
      const address = (cfg.bundle ?? '').match(/^\/api\/apps\/[^/]+\/bundle\.softn\?v=\d+&sha256=([a-f0-9]{64})$/);
      if (!address || address[1] !== cfg.sha256) return `bundle is ${cfg.bundle}`;
      if (cfg.permissionMode !== 'prompt') return 'a fresh directory trusts nothing';
      return true;
    },
  });
  if (play) {
    const asset = builtFile(play, 'js');
    if (asset) await check('play shell asset', asset, { accept: '*/*', isolated: true, type: 'text/javascript' });
    else failures.push(`play shell asset: the play page references nothing under ${BUILT}`);
  }
}
await check('play page for an unknown app is a 404', '/play/no-such-app-here', { status: 404, type: 'text/html' });
await check('the bare play directory goes to the directory', '/play/', { status: 302 });
await check('api 404 is JSON', '/api/apps/no-such-app-here', {
  accept: 'application/json',
  status: 404,
  type: 'application/json',
  body: (t) => (json(t)?.ok === false ? true : 'not an error envelope'),
});

// ── Static files, with the isolation headers ───────────────────────────
for (const starter of starters) {
  await check(starter.name + ' starter', '/examples/' + starter.file + '.softn', {
    accept: '*/*', type: 'application/octet-stream', isolated: true,
    body: (t) => (t.startsWith('PK') ? true : 'not a zip'),
  });
}
for (const flashEx of flashExamples) {
  await check(flashEx.name + ' Flash example', '/examples/' + flashEx.file + '.softn', {
    accept: '*/*', type: 'application/octet-stream', isolated: true,
    body: (t) => (t.startsWith('PK') ? true : 'not a zip'),
  });
}
const demoIndex = bundled > 0 ? json(fs.readFileSync(path.join(root, 'demos/index.json'), 'utf8')) : null;
const firstDemo = Array.isArray(demoIndex) && demoIndex.length > 0 ? demoIndex[0].file : null;
if (bundled > 0) await check('demo index', '/demos/index.json', { accept: 'application/json', type: 'application/json', isolated: true });
else await check('no demo index', '/demos/index.json', { status: 404 });
if (firstDemo) {
  await check('demo bundle', `/demos/${firstDemo}`, {
    accept: '*/*',
    type: 'application/octet-stream',
    isolated: true,
    body: (t) => (t.startsWith('PK') ? true : 'not a zip'),
  });
}
if (landing) {
  const asset = builtFile(landing, 'js|css');
  if (asset) {
    await check('hashed asset', asset, { accept: '*/*', isolated: true, type: asset.endsWith('.css') ? 'text/css' : 'text/javascript' });
  } else {
    failures.push(`hashed asset: index.html references nothing under ${BUILT}`);
  }
}
if (runtime) {
  const asset = builtFile(runtime, 'js');
  if (asset) await check('runtime asset', asset, { accept: '*/*', isolated: true, type: 'text/javascript' });
  else failures.push(`runtime asset: /web/ references nothing under ${BUILT}`);
}
await check('missing asset is a 404, not a shell', `${BUILT}does-not-exist.js`, { status: 404 });
// Where the builds wrote before they shared a folder: nothing is there, and nothing answers for it.
await check('the folders the builds no longer write are not served', '/assets/does-not-exist.js', { status: 404 });
// A file that is there: every built root has data/README.txt (package-site.mjs
// refuses to package one without it). Asking for data/directory.sqlite, which
// the root never holds, was a 404 from any server at all, refusing or not.
await check('data directory is refused', '/data/README.txt', { accept: '*/*', status: 404 });
await check('api library is refused', '/api/lib/db.php', { accept: '*/*', status: 404 });

cleanup();
if (failures.length > 0) {
  console.error(`smoke: ${failures.length} check(s) failed, ${passed} passed:`);
  for (const f of failures) console.error(`  - ${f}`);
  if (serverLog.trim()) console.error(`\nserver log:\n${serverLog}`);
  process.exit(1);
}
console.log(`smoke: ${passed} checks passed against ${root}`);
