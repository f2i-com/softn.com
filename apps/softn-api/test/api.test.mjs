/**
 * The directory API, driven the way its clients drive it.
 *
 * A site root is assembled in a temporary directory — the API, the demo
 * bundles, an index.html with the tags the share page rewrites — and PHP's
 * built-in server is started on it through router.php. Everything below then
 * goes over HTTP: a real multipart upload, a raw-body upload, JSON with
 * base64, the storage operations an app makes, the limits a visitor hits.
 *
 * Needs `php` on PATH with pdo_sqlite and zip; without it the suite is
 * skipped with a note rather than failed, since the site itself does not
 * need PHP to build.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
// The one PHP probe and skip reason every suite shares: a machine without
// PHP skips these tests with the reason on each, and a warning on stderr.
import { HAVE_PHP, skip, freePort, waitFor } from './helpers/harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const apiDir = path.resolve(here, '..');
const repo = path.resolve(apiDir, '../..');
const require = createRequire(import.meta.url);

/** The per-app storage quota the test server runs with; see `before`. */
const STORAGE_QUOTA_BYTES = 256 * 1024;

let root = '';
let server = null;
let base = '';
let adminKey = '';

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (entry.name === 'test' || entry.name === 'node_modules' || entry.name === 'data') continue;
    const src = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(src, dest);
    else fs.copyFileSync(src, dest);
  }
}

async function api(method, route, { body, headers = {}, raw, query } = {}) {
  const init = { method, headers: { ...headers } };
  if (raw !== undefined) init.body = raw;
  else if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  if (query) route += (route.includes('?') ? '&' : '?') + query;
  const res = await fetch(base + route, init);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not json */
  }
  return { status: res.status, json, text, headers: res.headers };
}

/** A small valid bundle built in memory, with whatever permission.json is asked for. */
function makeBundle(name, { permissions, version = '1.0.0', icon = false } = {}) {
  const { zipSync, strToU8 } = require('fflate');
  const files = {
    'manifest.json': strToU8(
      JSON.stringify({
        name,
        version,
        description: `${name}, made by the test`,
        main: 'ui/main.ui',
        icon: icon ? 'assets/icon.svg' : undefined,
        files: { ui: ['ui/main.ui'], logic: ['logic/main.logic'] },
        config: { theme: { primary: '#3366ff' } },
      })
    ),
    'ui/main.ui': strToU8('<App><Text>hello</Text></App>\n'),
    'logic/main.logic': strToU8('let x = 1\n'),
  };
  if (permissions) files['permission.json'] = strToU8(JSON.stringify({ permissions }));
  if (icon) files['assets/icon.svg'] = strToU8('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#36f"/></svg>');
  return zipSync(files);
}

before(async () => {
  if (!HAVE_PHP) return;
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'softn-api-'));
  copyDir(apiDir, path.join(root, 'api'));
  copyDir(path.join(repo, 'apps/softn-web/public/demos'), path.join(root, 'demos'));
  // API tests are self-contained: source checkouts need not fetch release demos.
  for (const entry of JSON.parse(fs.readFileSync(path.join(root, 'demos/index.json'), 'utf8'))) {
    const target = path.join(root, 'demos', entry.file);
    if (!fs.existsSync(target)) fs.writeFileSync(target, makeBundle(entry.name));
  }
  fs.mkdirSync(path.join(root, 'demos/thumbs'), {recursive:true});
  const showcaseThumb=path.join(root,'demos/thumbs/Showcase.png');
  if(!fs.existsSync(showcaseThumb) && !fs.existsSync(path.join(root,'demos/thumbs/Showcase.webp')))fs.writeFileSync(showcaseThumb,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8XcAAAAASUVORK5CYII=','base64'));
  // A storage quota small enough to reach in a test. The server fills in the
  // rest of the configuration around it on first use.
  fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  // The play shell, as the site build lands it under /play/: the API writes
  // an app's configuration into this document. A chunk file beside it stands
  // for the shell's own scripts, which the router must serve as files.
  fs.mkdirSync(path.join(root, 'play'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'play/index.html'),
    `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>Application</title>
<script type="module" src="/play/assets/index-abc123.js"></script>
</head><body><div id="root"></div></body></html>`
  );
  fs.writeFileSync(path.join(root, 'play/GLTFLoader-abc123.js'), 'export const chunk = 1;\n');
  fs.writeFileSync(
    path.join(root, 'index.html'),
    `<!doctype html><html><head><title>SoftN — a UI language and its runtime</title>
<link rel="canonical" href="https://softn.com/" />
<meta name="description" content="site description" />
<meta property="og:title" content="SoftN — a UI language and its runtime" />
<meta property="og:description" content="site og description" />
<meta property="og:type" content="website" />
<meta property="og:url" content="https://softn.com/" />
<meta property="og:image" content="https://softn.com/og.png" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:image:alt" content="SoftN" />
</head><body><div id="root"></div></body></html>`
  );
  for (let attempt = 1; ; attempt++) {
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    // siteOrigin is what a deployed site sets; the share and play pages carry
    // no absolute address without it (hardening.test.mjs covers that case).
    fs.writeFileSync(path.join(root, 'data/config.json'), JSON.stringify({ storage: { maxDatabaseBytes: STORAGE_QUOTA_BYTES }, siteOrigin: base, seedDemos: true }));
    server = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', root, path.join(root, 'api/router.php')], {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: { ...process.env },
    });
    let bindFailure = '';
    server.stderr.on('data', (d) => {
      const s = String(d);
      if (/Failed to listen|Address already in use/i.test(s)) bindFailure = s.trim();
      // The built-in server logs every request to stderr; only PHP's own
      // complaints are worth seeing.
      if (/PHP (Warning|Fatal|Parse|Notice)|softn-api:/.test(s)) process.stderr.write(s);
    });
    const probeAbort = new AbortController();
    const exited = new Promise((resolve) => server.once('exit', (code) => {
      probeAbort.abort();
      resolve(code ?? -1);
    }));
    const outcome = await Promise.race([
      waitFor(`${base}/api/health`, 15000, probeAbort.signal).then(() => 'up', () => 'down'),
      exited.then((code) => `exited ${code}`),
    ]);
    probeAbort.abort();
    if (outcome === 'up' && server.exitCode === null) break;
    server.kill();
    if (attempt >= 5) throw new Error(`php -S could not bind after ${attempt} attempts (${bindFailure || outcome})`);
  }
  const cfg = JSON.parse(fs.readFileSync(path.join(root, 'data/config.json'), 'utf8'));
  adminKey = cfg.adminKey;
});

after(() => {
  if (server) server.kill();
  if (root) fs.rmSync(root, { recursive: true, force: true });
});


test('health reports a folder catalogue and writable data dir', skip, async () => {
  const { status, json } = await api('GET', '/api/health');
  assert.equal(status, 200);
  assert.equal(json.ok, true);
  assert.equal(json.dataWritable, true);
  assert.equal(json.zip, true);
  assert.equal(json.catalog, "folder-json");
  assert.equal(json.sqlite, null);
});

test('the demos are seeded on first use, into their categories', skip, async () => {
  const { json } = await api('GET', '/api/apps?perPage=48');
  assert.equal(json.ok, true);
  assert.ok(json.total >= 10, `seeded ${json.total} apps`);
  const potato = json.apps.find((a) => a.slug === 'potato-peeler');
  assert.ok(potato, 'potato-peeler is listed');
  assert.equal(potato.category, 'games');
  assert.equal(potato.author, 'SoftN');
  assert.equal(potato.source, 'seed');
  assert.equal(potato.urls.run, '/play/potato-peeler', 'an app plays on its play page');
  assert.equal(potato.urls.play, '/play/potato-peeler');
  assert.equal(potato.urls.runtime, '/web/app/potato-peeler', 'the full runtime is still addressable');
  assert.equal(potato.trusted, false, 'nothing is trusted until the operator says so');
  const cats = (await api('GET', '/api/categories')).json.categories;
  assert.ok(cats.find((c) => c.id === 'games' && c.apps >= 1));
  assert.ok(cats.length >= 9);
});

test('search finds by name and description, category filters, pages paginate', skip, async () => {
  const potato = (await api('GET', '/api/apps?q=potato')).json;
  assert.ok(potato.apps.some((a) => a.slug === 'potato-peeler'));
  // "drinks" is in what it says of itself; "espresso" is only among its tags.
  for (const word of ['drinks', 'espresso']) {
    const cafe = (await api('GET', '/api/apps?q=' + word)).json;
    assert.ok(cafe.apps.some((a) => a.slug === 'brewdesk-cafe-ops'), word + ' finds the café');
  }
  const games = (await api('GET', '/api/apps?category=games')).json;
  assert.ok(games.apps.every((a) => a.category === 'games'));
  const p1 = (await api('GET', '/api/apps?perPage=2&page=1&sort=name')).json;
  const p2 = (await api('GET', '/api/apps?perPage=2&page=2&sort=name')).json;
  assert.equal(p1.apps.length, 2);
  assert.notEqual(p1.apps[0].slug, p2.apps[0].slug);
  assert.equal(p1.pages, Math.ceil(p1.total / 2));
  // Apps asked for by name stand before the ranking, on the page they then belong to; the rest keep their order.
  const slugs = async (query) => (await api('GET', '/api/apps?sort=name&' + query)).json.apps.map((a) => a.slug);
  const byName = await slugs('perPage=48');
  const wanted = [byName.at(-1), byName.at(-3)];
  assert.deepEqual(await slugs('perPage=48&first=' + encodeURIComponent([...wanted, 'nobody-has-this', wanted[0]].join(','))), [...wanted, ...byName.filter((s) => !wanted.includes(s))]);
  assert.deepEqual(await slugs('perPage=2&first=' + wanted.join(',')), wanted);
  assert.ok(!(await slugs('perPage=48&category=games&first=brewdesk-cafe-ops')).includes('brewdesk-cafe-ops'), 'a filter still leaves it out');
  const none = (await api('GET', '/api/apps?q=zzqqxx')).json;
  assert.equal(none.total, 0);
});

test('an app has a detail, a bundle, a thumbnail and readable source', skip, async () => {
  const { json } = await api('GET', '/api/apps/potato-peeler');
  assert.equal(json.app.name, 'Potato Peeler');
  assert.equal(json.app.versions.length, 1);
  assert.deepEqual(json.app.ratingBreakdown, { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 });
  const bundle = await fetch(`${base}/api/apps/potato-peeler/bundle.softn`);
  assert.equal(bundle.status, 200);
  assert.equal(bundle.headers.get('content-type'), 'application/octet-stream');
  const bytes = new Uint8Array(await bundle.arrayBuffer());
  const onDisk = fs.readFileSync(path.join(root, 'demos', JSON.parse(fs.readFileSync(path.join(root, 'demos/index.json'), 'utf8')).find((e) => e.id === 'potato-peeler').file));
  assert.equal(bytes.length, onDisk.length);
  assert.ok(Buffer.from(bytes).equals(onDisk), 'the bundle is byte for byte the file');
  const dl = await fetch(`${base}/api/apps/potato-peeler/bundle.softn?download=1`);
  assert.match(dl.headers.get('content-disposition') || '', /potato-peeler\.softn/);
  assert.ok(Buffer.from(await dl.arrayBuffer()).equals(onDisk));
  const thumb = await fetch(`${base}/api/apps/potato-peeler/thumbnail`);
  assert.equal(thumb.status, 200);
  assert.match(thumb.headers.get('content-type') || '', /^image\//);
  assert.ok((await thumb.arrayBuffer()).byteLength > 0);
  const src = (await api('GET', '/api/apps/potato-peeler/source')).json;
  assert.ok(src.files.some((f) => (f.path === 'index.html' || f.path === 'ui/main.ui') && typeof f.text === 'string' && f.text.length > 10));
  assert.ok(src.files.some((f) => f.path === 'manifest.json'));
  // The manifest name works in a URL as well as the slug.
  const byName = (await api('GET', '/api/apps/Potato%20Peeler')).json;
  assert.equal(byName.app.slug, 'potato-peeler');
});

let editKey = '';

test('publishing by multipart form returns an edit key and a unique slug', skip, async () => {
  const fd = new FormData();
  fd.append('bundle', new Blob([makeBundle('Test Snake', { icon: true })]), 'test.softn');
  fd.append('category', 'Games');
  fd.append('tags', 'arcade, test, Arcade');
  fd.append('author', 'Tester');
  fd.append('description', 'A bundle the test made');
  const { status, json } = await api('POST', '/api/apps', { body: fd });
  assert.equal(status, 201, JSON.stringify(json));
  assert.equal(json.app.slug, 'test-snake');
  assert.equal(json.app.category, 'games');
  assert.deepEqual(json.app.tags, ['arcade', 'test']);
  assert.equal(json.app.author, 'Tester');
  assert.equal(json.app.primary, '#3366ff');
  assert.equal(json.app.thumbnailKind, 'icon');
  assert.match(json.editKey, /^[0-9a-f]{40}$/);
  editKey = json.editKey;

  const again = await api('POST', '/api/apps', { raw: makeBundle('Test Snake'), headers: { 'Content-Type': 'application/octet-stream' } });
  assert.equal(again.status, 201);
  assert.equal(again.json.app.slug, 'test-snake-2', 'a second app of the same name gets a numbered slug');
  assert.equal(again.json.app.source, 'api');
});

test('publishing as JSON with base64 works, and a non-bundle is refused', skip, async () => {
  const b64 = Buffer.from(makeBundle('JSON Published')).toString('base64');
  const { status, json } = await api('POST', '/api/apps', { body: { bundleBase64: b64, category: 'tools', author: 'A bot' } });
  assert.equal(status, 201, JSON.stringify(json));
  assert.equal(json.app.slug, 'json-published');
  assert.equal(json.app.category, 'tools');
  const bad = await api('POST', '/api/apps', { raw: Buffer.from('not a zip at all, but long enough to be looked at'), headers: { 'Content-Type': 'application/octet-stream' } });
  assert.equal(bad.status, 400);
  assert.match(bad.json.error, /not a \.softn/);
  const { zipSync, strToU8 } = require('fflate');
  const noManifest = zipSync({ 'ui/main.ui': strToU8('<App/>') });
  const nm = await api('POST', '/api/apps', { raw: noManifest, headers: { 'Content-Type': 'application/octet-stream' } });
  assert.equal(nm.status, 400);
  assert.match(nm.json.error, /manifest/);
  const honeypot = new FormData();
  honeypot.append('bundle', new Blob([makeBundle('Spam')]), 'spam.softn');
  honeypot.append('website', 'http://spam.example');
  assert.equal((await api('POST', '/api/apps', { body: honeypot })).status, 400);
});

test('metadata, versions and the thumbnail need the edit key', skip, async () => {
  const noKey = await api('PATCH', '/api/apps/test-snake', { body: { description: 'changed' } });
  assert.equal(noKey.status, 403);
  const wrong = await api('PATCH', '/api/apps/test-snake', { body: { description: 'changed' }, headers: { 'X-Edit-Key': 'nope' } });
  assert.equal(wrong.status, 403);
  const ok = await api('PATCH', '/api/apps/test-snake', { body: { description: 'changed', tags: ['one', 'two'], category: 'experiments' }, headers: { 'X-Edit-Key': editKey } });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.app.description, 'changed');
  assert.deepEqual(ok.json.app.tags, ['one', 'two']);
  assert.equal(ok.json.app.category, 'experiments');
  // hidden is the admin's alone
  const hide = await api('PATCH', '/api/apps/test-snake', { body: { hidden: true }, headers: { 'X-Edit-Key': editKey } });
  assert.equal(hide.status, 200);
  assert.equal((await api('GET', '/api/apps/test-snake')).status, 200, 'still visible');

  const fd = new FormData();
  fd.append('bundle', new Blob([makeBundle('Test Snake', { version: '1.1.0' })]), 'v2.softn');
  fd.append('editKey', editKey);
  fd.append('notes', 'Second version');
  const v2 = await api('POST', '/api/apps/test-snake/versions', { body: fd });
  assert.equal(v2.status, 201, JSON.stringify(v2.json));
  assert.equal(v2.json.app.version, 2);
  assert.equal(v2.json.app.versions[0].manifestVersion, '1.1.0');
  assert.equal(v2.json.app.versions[0].notes, 'Second version');
  const v1 = await fetch(`${base}/api/apps/test-snake/bundle.softn?v=1`);
  assert.equal(v1.status, 200);
  const latest = await fetch(`${base}/api/apps/test-snake/bundle.softn`);
  assert.notEqual((await v1.arrayBuffer()).byteLength, (await latest.arrayBuffer()).byteLength);

  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const tfd = new FormData();
  tfd.append('thumbnail', new Blob([png], { type: 'image/png' }), 'thumb.png');
  const t = await api('POST', '/api/apps/test-snake/thumbnail', { body: tfd, headers: { 'X-Edit-Key': editKey } });
  assert.equal(t.status, 200, JSON.stringify(t.json));
  assert.equal(t.json.app.thumbnailKind, 'image');
  const thumb = await fetch(`${base}/api/apps/test-snake/thumbnail`);
  assert.equal(thumb.headers.get('content-type'), 'image/png');
  const notImage = await api('POST', '/api/apps/test-snake/thumbnail', { body: { thumbnailBase64: Buffer.from('hello').toString('base64') }, headers: { 'X-Edit-Key': editKey } });
  assert.equal(notImage.status, 400);
});

test('a bundle says the address it is at, to a request that only spelt its slug', skip, async () => {
  const url = `${base}/api/apps/Test%20Snake/bundle.softn`;
  const spelt = await fetch(url, { redirect: 'manual' });
  assert.equal(spelt.status, 200);
  assert.equal(spelt.headers.get('content-location'), '/api/apps/test-snake/bundle.softn');
  await spelt.arrayBuffer();
  const same = await fetch(url, { redirect: 'manual', headers: { 'If-None-Match': spelt.headers.get('etag') } });
  assert.equal(same.status, 304);
  assert.equal(same.headers.get('content-location'), '/api/apps/test-snake/bundle.softn');
});

test('a bundle revalidates by ETag, answers HEAD, and holds a digest-addressed URL for a day', skip, async () => {
  // test-snake has two versions by now; the bare URL is v2.
  const url = `${base}/api/apps/test-snake/bundle.softn`;
  const full = await fetch(url, { redirect: 'manual' });
  assert.equal(full.status, 200);
  const etag = full.headers.get('etag');
  assert.match(etag || '', /^"[0-9a-f]{64}"$/, 'the ETag is the quoted sha256');
  assert.equal(full.headers.get('cache-control'), 'no-cache, must-revalidate');
  const body = Buffer.from(await full.arrayBuffer());
  const onDisk = fs.readFileSync(path.join(root, 'data/apps/test-snake/v2.softn'));
  assert.ok(body.equals(onDisk), 'the body is the published archive');
  assert.equal(full.headers.get('content-length'), String(body.length));
  assert.equal(full.headers.get('accept-ranges'), 'none');
  const ranged = await fetch(url, { redirect: 'manual', headers: { Range: 'bytes=0-9' } });
  assert.equal(ranged.status, 200, 'a Range is ignored, not served');
  assert.equal((await ranged.arrayBuffer()).byteLength, body.length);

  const same = await fetch(url, { redirect: 'manual', headers: { 'If-None-Match': etag } });
  assert.equal(same.status, 304);
  assert.equal((await same.arrayBuffer()).byteLength, 0, 'a 304 has no body');
  assert.equal(same.headers.get('etag'), etag);
  assert.equal(same.headers.get('cache-control'), 'no-cache, must-revalidate');
  assert.equal(same.headers.get('content-type'), 'application/octet-stream');
  assert.equal(same.headers.get('content-length'), null, 'no Content-Length of a body that was not sent');
  const weak = await fetch(url, { redirect: 'manual', headers: { 'If-None-Match': `W/${etag}` } });
  assert.equal(weak.status, 304, 'a weak tag compares by its opaque part');
  const listed = await fetch(url, { redirect: 'manual', headers: { 'If-None-Match': `"stale", ${etag}` } });
  assert.equal(listed.status, 304, 'the tag may be one of several');
  const any = await fetch(url, { redirect: 'manual', headers: { 'If-None-Match': '*' } });
  assert.equal(any.status, 304);
  const other = await fetch(url, { redirect: 'manual', headers: { 'If-None-Match': '"0123456789abcdef"' } });
  assert.equal(other.status, 200);
  assert.equal((await other.arrayBuffer()).byteLength, body.length);
  const dl = await fetch(`${url}?download=1`, { redirect: 'manual', headers: { 'If-None-Match': etag } });
  assert.equal(dl.status, 304);
  assert.equal(dl.headers.get('content-disposition'), null, 'the attachment disposition goes with a 200 only');

  const head = await fetch(url, { method: 'HEAD', redirect: 'manual' });
  assert.equal(head.status, 200);
  assert.equal((await head.arrayBuffer()).byteLength, 0);
  assert.equal(head.headers.get('content-length'), String(body.length));
  assert.equal(head.headers.get('etag'), etag);
  assert.equal(head.headers.get('content-type'), 'application/octet-stream');
  const headSame = await fetch(url, { method: 'HEAD', redirect: 'manual', headers: { 'If-None-Match': etag } });
  assert.equal(headSame.status, 304);
  // Every GET route answers HEAD, not only the bundle's.
  const headJson = await fetch(`${base}/api/apps/test-snake`, { method: 'HEAD', redirect: 'manual' });
  assert.equal(headJson.status, 200);
  assert.equal((await headJson.arrayBuffer()).byteLength, 0);
  assert.ok(Number(headJson.headers.get('content-length')) > 2, 'the length of the JSON a GET would send');

  // A version is held for a day under the address the API hands out for it,
  // which carries its digest. By its number alone it is asked for each time,
  // since the bytes behind a number can change.
  const v1Address = (await (await fetch(`${base}/api/apps/test-snake`)).json()).app.versions.find((v) => v.version === 1).bundle;
  assert.match(v1Address, /^\/api\/apps\/test-snake\/bundle\.softn\?v=1&sha256=[0-9a-f]{64}$/);
  const v1 = await fetch(base + v1Address, { redirect: 'manual' });
  assert.equal(v1.status, 200);
  assert.equal(v1.headers.get('cache-control'), 'public, max-age=86400');
  const v1Tag = v1.headers.get('etag');
  assert.notEqual(v1Tag, etag);
  assert.ok(Buffer.from(await v1.arrayBuffer()).equals(fs.readFileSync(path.join(root, 'data/apps/test-snake/v1.softn'))));
  const v1Same = await fetch(base + v1Address, { redirect: 'manual', headers: { 'If-None-Match': v1Tag } });
  assert.equal(v1Same.status, 304);
  assert.equal(v1Same.headers.get('cache-control'), 'public, max-age=86400');
  const v1Latest = await fetch(base + v1Address, { redirect: 'manual', headers: { 'If-None-Match': etag } });
  assert.equal(v1Latest.status, 200, "the latest version's tag does not stand for v1");
  const v1Bare = await fetch(`${url}?v=1`, { redirect: 'manual' });
  assert.equal(v1Bare.status, 200);
  assert.equal(v1Bare.headers.get('etag'), v1Tag);
  assert.equal(v1Bare.headers.get('cache-control'), 'no-cache, must-revalidate');
});

test('a page on another origin can revalidate a bundle and read its ETag', skip, async () => {
  // The headers a browser sends before a cross-origin conditional GET. Node's
  // fetch enforces none of this; the assertions are on what a browser would
  // be told.
  const url = `${base}/api/apps/test-snake/bundle.softn`;
  const preflight = await fetch(url, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://elsewhere.example',
      'Access-Control-Request-Method': 'GET',
      'Access-Control-Request-Headers': 'if-none-match',
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
  const allowed = (preflight.headers.get('access-control-allow-headers') || '')
    .split(',')
    .map((h) => h.trim().toLowerCase());
  assert.ok(allowed.includes('if-none-match'), 'If-None-Match is not CORS-safelisted, so it has to be allowed');
  const exposed = (preflight.headers.get('access-control-expose-headers') || '')
    .split(',')
    .map((h) => h.trim().toLowerCase());
  assert.ok(exposed.includes('etag'), 'the tag a page revalidates with');
  assert.ok(exposed.includes('content-disposition'), 'the filename a download carries');

  const full = await fetch(url, { redirect: 'manual', headers: { Origin: 'https://elsewhere.example' } });
  assert.equal(full.status, 200);
  assert.equal(full.headers.get('access-control-allow-origin'), '*');
  const exposedOnGet = (full.headers.get('access-control-expose-headers') || '')
    .split(',')
    .map((h) => h.trim().toLowerCase());
  assert.ok(exposedOnGet.includes('etag'));
  assert.ok(exposedOnGet.includes('content-disposition'));
  const etag = full.headers.get('etag');
  const same = await fetch(url, {
    redirect: 'manual',
    headers: { Origin: 'https://elsewhere.example', 'If-None-Match': etag },
  });
  assert.equal(same.status, 304);
  assert.equal(same.headers.get('access-control-allow-origin'), '*', 'the 304 is a CORS response too');
  assert.ok((same.headers.get('access-control-expose-headers') || '').toLowerCase().includes('etag'));
});

test('comments, ratings and runs', skip, async () => {
  const c1 = await api('POST', '/api/apps/test-snake/comments', { body: { name: 'Ann', body: 'Lovely little game.' } });
  assert.equal(c1.status, 201, JSON.stringify(c1.json));
  assert.equal(c1.json.comment.name, 'Ann');
  const c2 = await api('POST', '/api/apps/test-snake/comments', { body: { body: 'Second, anonymous' } });
  assert.equal(c2.json.comment.name, 'Anonymous');
  const spam = await api('POST', '/api/apps/test-snake/comments', { body: { body: 'buy now', website: 'x' } });
  assert.equal(spam.status, 400);
  const short = await api('POST', '/api/apps/test-snake/comments', { body: { body: 'x' } });
  assert.equal(short.status, 400);
  const list = (await api('GET', '/api/apps/test-snake/comments')).json;
  assert.equal(list.total, 2);
  assert.equal(list.comments[0].body, 'Second, anonymous', 'newest first');
  assert.equal((await api('GET', '/api/apps/test-snake')).json.app.comments, 2);

  const r0 = (await api('GET', '/api/apps/test-snake/rating')).json.rating;
  assert.equal(r0.mine, null);
  const r1 = await api('POST', '/api/apps/test-snake/rating', { body: { stars: 4 } });
  assert.equal(r1.status, 200, JSON.stringify(r1.json));
  assert.equal(r1.json.rating.average, 4);
  assert.equal(r1.json.rating.count, 1);
  const r2 = (await api('POST', '/api/apps/test-snake/rating', { body: { stars: 5 } })).json.rating;
  assert.equal(r2.count, 1, 'one rating per visitor, changed not added');
  assert.equal(r2.average, 5);
  assert.equal(r2.mine, 5);
  assert.equal((await api('POST', '/api/apps/test-snake/rating', { body: { stars: 9 } })).status, 400);
  const detail = (await api('GET', '/api/apps/test-snake')).json.app;
  assert.equal(detail.rating.count, 1);
  assert.equal(detail.ratingBreakdown[5], 1);

  const before = detail.runs;
  const run = await api('POST', '/api/apps/test-snake/runs');
  assert.equal(run.status, 204);
  assert.equal((await api('GET', '/api/apps/test-snake')).json.app.runs, before + 1);
  // Runs feed the trending sort.
  const trending = (await api('GET', '/api/apps?sort=trending')).json;
  assert.ok(trending.apps.length > 0);
});

test('a remix is a new app that remembers its parent', skip, async () => {
  const rm = await api('POST', '/api/apps/test-snake/remix', { body: { author: 'Remixer' } });
  assert.equal(rm.status, 201, JSON.stringify(rm.json));
  assert.equal(rm.json.app.slug, 'test-snake-remix');
  assert.equal(rm.json.app.parent.slug, 'test-snake');
  assert.equal(rm.json.app.source, 'remix');
  assert.match(rm.json.editKey, /^[0-9a-f]{40}$/);
  const parent = (await api('GET', '/api/apps/test-snake')).json.app;
  assert.equal(parent.remixes, 1);
  assert.ok(parent.remixList.some((r) => r.slug === 'test-snake-remix'));
  const child = (await api('GET', '/api/apps/test-snake-remix')).json.app;
  assert.deepEqual(child.lineage.map((l) => l.slug), ['test-snake']);
  // A remix carrying its own bundle, through the publish route with `parent`.
  const fd = new FormData();
  fd.append('bundle', new Blob([makeBundle('Test Snake Deluxe')]), 'deluxe.softn');
  fd.append('parent', 'test-snake-remix');
  const grand = await api('POST', '/api/apps', { body: fd });
  assert.equal(grand.status, 201);
  const gc = (await api('GET', '/api/apps/test-snake-deluxe')).json.app;
  assert.deepEqual(gc.lineage.map((l) => l.slug), ['test-snake-remix', 'test-snake']);
  const remixed = (await api('GET', '/api/apps?sort=remixed')).json;
  assert.equal(remixed.apps[0].slug, 'test-snake');
});

test('per-app storage: records, queries, the key-value store, and the limits', skip, async () => {
  const noCap = await api('POST', '/api/apps/test-snake/storage', { body: { op: 'insert', collection: 'scores', data: { n: 1 } } });
  assert.equal(noCap.status, 403, 'an app that did not declare storage has none');
  // The GET routes make the same check: a listing used to create the
  // database in any app's folder.
  assert.equal((await api('GET', '/api/apps/test-snake/storage')).status, 403);
  assert.equal((await api('GET', '/api/apps/test-snake/storage/scores')).status, 403);
  assert.ok(!fs.existsSync(path.join(root, 'data/apps/test-snake/storage.sqlite')), 'no database was created by asking');

  const fd = new FormData();
  fd.append('bundle', new Blob([makeBundle('Score Board', { permissions: { storage: { enabled: true } } })]), 'scores.softn');
  const pub = await api('POST', '/api/apps', { body: fd });
  assert.equal(pub.status, 201);
  assert.deepEqual(pub.json.app.capabilities, ['storage']);
  const key = pub.json.editKey;
  const S = (body, headers) => api('POST', '/api/apps/score-board/storage', { body, headers });

  const a = await S({ op: 'insert', collection: 'scores', data: { player: 'Ann', score: 120, level: 2 } });
  assert.equal(a.status, 200, JSON.stringify(a.json));
  assert.match(a.json.result.id, /^[A-Za-z0-9_-]{12}$/);
  await S({ op: 'insert', collection: 'scores', data: { player: 'Bob', score: 300, level: 3 } });
  await S({ op: 'insert', collection: 'scores', data: { player: 'Cy', score: 80, level: 1 } });
  const withId = await S({ op: 'insert', collection: 'scores', id: 'ann-2', data: { player: 'Ann', score: 200, level: 2 } });
  assert.equal(withId.json.result.id, 'ann-2');
  assert.equal((await S({ op: 'insert', collection: 'scores', id: 'ann-2', data: { player: 'dup' } })).status, 409);

  const top = (await S({ op: 'query', collection: 'scores', orderBy: ['score', 'desc'], limit: 2 })).json.result;
  assert.equal(top.total, 4);
  assert.deepEqual(top.records.map((r) => r.data.player), ['Bob', 'Ann']);
  const ann = (await S({ op: 'query', collection: 'scores', where: { player: 'Ann' }, orderBy: 'score' })).json.result;
  assert.deepEqual(ann.records.map((r) => r.data.score), [120, 200]);
  const big = (await S({ op: 'query', collection: 'scores', where: { score: { gte: 120 } } })).json.result;
  assert.equal(big.total, 3);
  const levels = (await S({ op: 'query', collection: 'scores', where: { level: { in: [1, 3] } } })).json.result;
  assert.equal(levels.total, 2);
  const like = (await S({ op: 'query', collection: 'scores', where: { player: { contains: 'b' } } })).json.result;
  assert.equal(like.total, 1);
  assert.equal((await S({ op: 'count', collection: 'scores', where: { level: 2 } })).json.result.count, 2);

  const got = (await S({ op: 'get', collection: 'scores', id: 'ann-2' })).json.result;
  assert.equal(got.data.score, 200);
  const upd = (await S({ op: 'update', collection: 'scores', id: 'ann-2', data: { score: 250 } })).json.result;
  assert.equal(upd.data.score, 250);
  assert.equal(upd.data.player, 'Ann', 'update merges');
  const set = (await S({ op: 'set', collection: 'profile', id: 'ann', data: { colour: 'green' } })).json.result;
  assert.equal(set.data.colour, 'green');
  assert.equal((await S({ op: 'get', collection: 'scores', id: 'missing' })).json.result, null);
  assert.equal((await S({ op: 'remove', collection: 'scores', id: 'ann-2' })).json.result.removed, 1);
  assert.equal((await S({ op: 'count', collection: 'scores' })).json.result.count, 3);
  const cols = (await S({ op: 'collections' })).json.result.collections;
  assert.deepEqual(cols.map((c) => c.name), ['profile', 'scores']);

  assert.equal((await S({ op: 'kvSet', key: 'theme', value: { dark: true } })).status, 200);
  assert.deepEqual((await S({ op: 'kvGet', key: 'theme' })).json.result.value, { dark: true });
  assert.equal((await S({ op: 'kvGet', key: 'nothing' })).json.result.value, null);
  assert.equal((await S({ op: 'kvRemove', key: 'theme' })).json.result.removed, 1);

  // What the API refuses.
  assert.equal((await S({ op: 'insert', collection: 'Bad Name', data: {} })).status, 400);
  assert.equal((await S({ op: 'insert', collection: 'scores', data: 'not an object' })).status, 400);
  assert.equal((await S({ op: 'insert', collection: 'scores', data: { blob: 'x'.repeat(17000) } })).status, 413);
  assert.equal((await S({ op: 'query', collection: 'scores', where: { 'drop table': 1 } })).status, 400);
  assert.equal((await S({ op: 'query', collection: 'scores', where: { score: { like: 1 } } })).status, 400);
  assert.equal((await S({ op: 'explode' })).status, 400);
  // A name with a line break after it is not that name. `$` alone matches
  // before a final line break, so "scores\n" was a collection of its own,
  // listed beside the one it only looked like and held to the `*` policy
  // rather than to the one "scores" declares; ids, keys and fields likewise.
  for (const body of [
    { op: 'insert', collection: 'scores\n', data: {} },
    { op: 'set', collection: 'scores', id: 'ann\n', data: {} },
    { op: 'kvSet', key: 'theme\n', value: 1 },
    { op: 'query', collection: 'scores', where: { 'score\n': 1 } },
  ]) assert.equal((await S(body)).status, 400, JSON.stringify(body));
  const empty = (await S({ op: 'insert', collection: 'blank', data: {} })).json.result;
  assert.equal(JSON.stringify(empty.data), '{}', 'an empty record is an object');

  // Clearing is the publisher's.
  assert.equal((await S({ op: 'clear', collection: 'scores' })).status, 403);
  assert.equal((await S({ op: 'clear', collection: 'scores' }, { 'X-Edit-Key': key })).json.result.removed, 3);

  const summary = (await api('GET', '/api/apps/score-board')).json.app.storage;
  assert.equal(summary.collections, 2);
  const listed = (await api('GET', '/api/apps/score-board/storage/profile')).json.result;
  assert.equal(listed.total, 1);
});

test('a query offset past its bound is refused, as too many conditions are', skip, async () => {
  // An offset past 10,000 was quietly read as 10,000: the reply was that
  // page again, under an `offset` the caller had not asked for, and a client
  // paging until a short page never reached one.
  const S = (body) => api('POST', '/api/apps/score-board/storage', { body });
  const last = await S({ op: 'query', collection: 'profile', offset: 10000 });
  assert.equal(last.status, 200, last.text);
  assert.equal(last.json.result.offset, 10000);
  const past = await S({ op: 'query', collection: 'profile', offset: 10001 });
  assert.equal(past.status, 400, past.text);
  assert.match(past.json.error, /offset/);
  assert.match(past.json.error, /10,000/);
  assert.equal((await api('GET', '/api/apps/score-board/storage/profile?offset=20000')).status, 400);
});

test('a JSON value of the wrong type is refused by name, never a 500', skip, async () => {
  // Text was made of whatever arrived. A list where a direction or a name
  // belongs is "Array to string conversion" to PHP, which the API answers
  // as a 500 with nothing to say what was wrong.
  const S = (body) => api('POST', '/api/apps/score-board/storage', { body });
  for (const direction of [['desc'], { desc: true }, 1]) {
    const order = await S({ op: 'query', collection: 'profile', orderBy: [['colour', direction]] });
    assert.equal(order.status, 400, order.text);
    assert.match(order.json.error, /orderBy/);
  }
  const admin = { 'X-Admin-Key': adminKey };
  for (const field of ['name', 'description', 'author', 'category', 'primary']) {
    for (const value of [['x'], { a: 1 }]) {
      const r = await api('PATCH', '/api/apps/score-board', { body: { [field]: value }, headers: admin });
      assert.equal(r.status, 400, `${field}: ${r.text}`);
      assert.match(r.json.error, new RegExp(`\\b${field}\\b`));
    }
  }
  const card = (await api('GET', '/api/apps/score-board')).json.app;
  assert.deepEqual([card.name, card.author, card.category], ['Score Board', 'Anonymous', 'other'], 'a refused change changed nothing');
  // The operator's own route for a category makes its text the same way.
  const renamed = await api('POST', '/api/admin/categories/games', { body: { name: ['x'] }, headers: admin });
  assert.equal(renamed.status, 400, renamed.text);
  assert.match(renamed.json.error, /\bname\b/);
});

test('a visitor can suggest a category and use it at once; the admin approves it', skip, async () => {
  const s = await api('POST', '/api/categories', { body: { name: 'Music Toys', description: 'Things that make noise', emoji: '🎵' } });
  assert.equal(s.status, 201, JSON.stringify(s.json));
  assert.equal(s.json.category.id, 'music-toys');
  assert.equal(s.json.category.suggested, true);
  const dup = await api('POST', '/api/categories', { body: { name: 'music toys' } });
  assert.equal(dup.json.category.id, 'music-toys');
  const fd = new FormData();
  fd.append('bundle', new Blob([makeBundle('Beeper')]), 'beeper.softn');
  fd.append('category', 'music-toys');
  const pub = await api('POST', '/api/apps', { body: fd });
  assert.equal(pub.json.app.category, 'music-toys');
  const noAdmin = await api('POST', '/api/admin/categories/music-toys', { body: { status: 'approved' } });
  assert.equal(noAdmin.status, 403);
  const approved = await api('POST', '/api/admin/categories/music-toys', { body: { status: 'approved' }, headers: { 'X-Admin-Key': adminKey } });
  assert.equal(approved.status, 200, JSON.stringify(approved.json));
  assert.equal(approved.json.category.suggested, false);
  const stats = await api('GET', '/api/admin/stats', { headers: { 'X-Admin-Key': adminKey } });
  assert.equal(stats.status, 200);
  assert.ok(stats.json.apps >= 15);
});

test('an owner can bring back an app they unpublished, and not one the site\'s owner took down', skip, async () => {
  // The route answered 200 to `{"hidden": false}` and left the app hidden, so an unpublish could not be undone.
  const admin = { 'X-Admin-Key': adminKey };
  const pub = await api('POST', '/api/apps', { raw: makeBundle('Back Again'), headers: { ...admin, 'Content-Type': 'application/octet-stream' } });
  assert.equal(pub.status, 201, JSON.stringify(pub.json));
  const at = `/api/apps/${pub.json.app.slug}`;
  const owner = { 'X-Edit-Key': pub.json.editKey };
  const patch = (body, headers) => api('PATCH', at, { body, headers });
  const shown = async () => (await api('GET', at)).status;

  assert.equal((await api('DELETE', at, { headers: owner })).status, 204);
  assert.equal(await shown(), 404);
  assert.equal((await patch({ hidden: false }, { 'X-Edit-Key': 'wrong' })).status, 403);
  const back = await patch({ hidden: false }, owner);
  assert.equal(back.status, 200, JSON.stringify(back.json));
  assert.equal(await shown(), 200);

  // Taken down by the site's owner: neither asking for it nor unpublishing it first brings it back.
  assert.equal((await patch({ hidden: true }, admin)).status, 200);
  const refused = await patch({ hidden: false, name: 'Renamed' }, owner);
  assert.equal(refused.status, 403, JSON.stringify(refused.json));
  assert.match(refused.json.error, /site owner/);
  assert.equal((await api('DELETE', at, { headers: owner })).status, 204);
  assert.equal((await patch({ hidden: false, hidden_by: 'owner', hiddenBy: 'owner' }, owner)).status, 403);
  assert.equal(await shown(), 404);
  assert.equal((await patch({ hidden: false }, admin)).json.app.name, 'Back Again', 'a refused change changes nothing');
  assert.equal(await shown(), 200);

  // One the owner unpublished and the site's owner then takes down as well is theirs to bring back.
  assert.equal((await api('DELETE', at, { headers: owner })).status, 204);
  assert.equal((await patch({ hidden: true }, admin)).status, 200);
  assert.equal((await patch({ hidden: false }, owner)).status, 403);
  assert.equal((await api('DELETE', at, { headers: admin, query: 'purge=1' })).status, 204);
});

test('hiding an app takes it out of the directory; the admin can purge it', skip, async () => {
  const del = await api('DELETE', '/api/apps/test-snake-2', { headers: { 'X-Edit-Key': 'wrong' } });
  assert.equal(del.status, 403);
  const rm = await api('POST', '/api/apps/test-snake-2/remix', { body: {} });
  assert.equal(rm.status, 201, JSON.stringify(rm.json));
  const child = rm.json.app.slug;
  const childKey = rm.json.editKey;
  assert.equal((await api('DELETE', `/api/apps/${child}`, { headers: { 'X-Edit-Key': childKey } })).status, 204);
  assert.equal((await api('GET', `/api/apps/${child}`)).status, 404);
  assert.ok(!(await api('GET', '/api/apps?q=snake&perPage=48')).json.apps.some((a) => a.slug === child));
  // What hangs off a hidden app is hidden with it: its comments cannot be
  // read, it cannot be rated, and it cannot be remixed.
  assert.equal((await api('GET', `/api/apps/${child}/comments`)).status, 404);
  assert.equal((await api('POST', `/api/apps/${child}/rating`, { body: { stars: 5 } })).status, 404);
  resetRateLimits();
  const orphan = await api('POST', '/api/apps', { raw: makeBundle('Orphan Of Hidden'), headers: { 'Content-Type': 'application/octet-stream' }, query: `parent=${child}` });
  assert.equal(orphan.status, 404, JSON.stringify(orphan.json));
  assert.ok(!fs.existsSync(path.join(root, 'data/apps/orphan-of-hidden')), 'a refused publish leaves no folder to be discovered');
  assert.equal((await api('GET', '/api/apps/orphan-of-hidden')).status, 404);
  const purge = await api('DELETE', `/api/apps/${child}?purge=1`, { headers: { 'X-Admin-Key': adminKey } });
  assert.equal(purge.status, 204);
  assert.ok(!fs.existsSync(path.join(root, 'data/apps', child)), 'the files are gone');
  // A seeded app has no edit key; the admin key manages it.
  assert.equal((await api('PATCH', '/api/apps/potato-peeler', { body: { description: 'x' }, headers: { 'X-Edit-Key': editKey } })).status, 403);
  assert.equal((await api('PATCH', '/api/apps/potato-peeler', { body: { tags: ['3d', 'arcade', 'seeded'] }, headers: { 'X-Admin-Key': adminKey } })).status, 200);
});

test('remix counts and lineage count and name only apps a visitor can open', skip, async () => {
  // Every folder naming an app as its parent was counted, unpublished ones
  // too, beside a list that left them out; a remix went on naming a parent
  // its owner had unpublished; and an app given the slug of one that was
  // purged was handed the purged app's remixes.
  resetRateLimits();
  const publish = async (name) => {
    const r = await api('POST', '/api/apps', { raw: makeBundle(name), headers: { 'Content-Type': 'application/octet-stream' } });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    return r.json;
  };
  const remix = async (slug, name) => {
    const r = await api('POST', `/api/apps/${slug}/remix`, { body: { name, author: `${name} Author` } });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    return r.json;
  };
  const detail = async (slug) => (await api('GET', `/api/apps/${slug}`)).json.app;
  await publish('Lineage Root');
  const middle = await remix('lineage-root', 'Lineage Middle');
  await remix('lineage-middle', 'Lineage Leaf');
  assert.equal((await detail('lineage-root')).remixes, 1);
  assert.deepEqual((await detail('lineage-leaf')).lineage.map((l) => l.slug), ['lineage-middle', 'lineage-root']);

  // The one in the middle is unpublished by its owner.
  assert.equal((await api('DELETE', '/api/apps/lineage-middle', { headers: { 'X-Edit-Key': middle.editKey } })).status, 204);
  const root = await detail('lineage-root');
  assert.equal(root.remixes, root.remixList.length, 'a remix nobody can open is still counted');
  assert.equal(root.remixes, 0);
  const leaf = await detail('lineage-leaf');
  assert.equal(leaf.parent, null, 'a parent nobody can open is still named');
  assert.deepEqual(leaf.lineage.map((l) => l.slug), ['lineage-root'], 'the lineage names what can be opened, and goes on past what cannot');
  const listed = (await api('GET', '/api/apps?q=Lineage&perPage=48')).json.apps;
  assert.equal(listed.find((a) => a.slug === 'lineage-leaf').parent, null);
  assert.equal(listed.find((a) => a.slug === 'lineage-root').remixes, 0);

  // The root is purged with a remix still pointing at it, and somebody else
  // publishes under its name.
  await remix('lineage-root', 'Lineage Twig');
  assert.equal((await detail('lineage-root')).remixes, 1);
  assert.equal((await api('DELETE', '/api/apps/lineage-root?purge=1', { headers: { 'X-Admin-Key': adminKey } })).status, 204);
  // A purged app's slug is not handed out again (hardening.test.mjs says why),
  // and the newcomer under its name is given none of what it left either.
  const newcomerSlug = (await publish('Lineage Root')).app.slug;
  assert.equal(newcomerSlug, 'lineage-root-2');
  assert.equal((await api('GET', '/api/apps/lineage-root')).status, 404);
  const newcomer = await detail(newcomerSlug);
  assert.equal(newcomer.remixes, 0, 'the purged app\'s remixes passed to the app that took its slug');
  assert.deepEqual(newcomer.remixList, []);
  assert.equal((await detail('lineage-twig')).parent, null, 'a remix of the purged app names the newcomer as its parent');
  assert.deepEqual((await detail('lineage-leaf')).lineage, []);
  resetRateLimits();
});

test('the share page carries the app into its meta tags', skip, async () => {
  const res = await fetch(`${base}/app/potato-peeler`, { headers: { Accept: 'text/html' } });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<title>Potato Peeler — SoftN<\/title>/);
  assert.match(html, /property="og:image" content="http:\/\/127\.0\.0\.1:\d+\/api\/apps\/potato-peeler\/thumbnail\?v=\d+"/);
  assert.match(html, /property="og:url" content="http:\/\/127\.0\.0\.1:\d+\/app\/potato-peeler"/);
  assert.match(html, /name="softn:app" content="potato-peeler"/);
  assert.doesNotMatch(html, /og:image:width/);
  const missing = await fetch(`${base}/app/no-such-app`);
  assert.equal(missing.status, 200);
  assert.match(await missing.text(), /<title>SoftN — a UI language and its runtime<\/title>/, 'an unknown app gets the plain site');
});

test('the play page is the shell with the app written in; app.json is what makes it trusted', skip, async () => {
  const detail = (await api('GET', '/api/apps/potato-peeler')).json.app;
  const latest = detail.versions[0];
  const res = await fetch(`${base}/play/potato-peeler`, { headers: { Accept: 'text/html' } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/html/);
  assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin', 'the play page is cross-origin isolated, for worker-mode apps');
  assert.equal(res.headers.get('cache-control'), 'no-cache', 'the page names the latest version, which a publish moves');
  const html = await res.text();
  assert.match(html, /<title>Potato Peeler<\/title>/);
  assert.match(html, /name="softn:app" content="potato-peeler"/);
  assert.match(html, /<script type="module" src="\/play\/assets\/index-abc123\.js"><\/script>/, 'the shell is served as built');
  const config = JSON.parse(html.match(/<script type="application\/json" id="softn-runtime-config">(.*?)<\/script>/s)[1]);
  assert.deepEqual(config, {
    version: 1,
    id: 'potato-peeler',
    title: 'Potato Peeler',
    bundle: `/api/apps/potato-peeler/bundle.softn?v=${latest.version}&sha256=${latest.sha256}`,
    sha256: latest.sha256,
    loadingText: 'Loading Potato Peeler…',
    theme: 'dark',
    permissionMode: 'prompt',
    directory: detail.capabilities.includes('storage')
      ? { runs: '/api/apps/potato-peeler/runs', storage: '/api/apps/potato-peeler/storage' }
      : { runs: '/api/apps/potato-peeler/runs' },
    // A .ui app with logic: what the player starts beside the download.
    needs: { engine: 'lite', parts: ['extras', 'legacy'] },
  });
  // The bundle the page names is the one the API serves, byte for byte.
  const bundle = await fetch(base + config.bundle);
  assert.equal(bundle.status, 200);
  assert.equal(bundle.headers.get('etag'), `"${config.sha256}"`);
  assert.equal(bundle.headers.get('cache-control'), 'public, max-age=86400');
  assert.ok(Buffer.from(await bundle.arrayBuffer()).equals(
    fs.readFileSync(path.join(root, 'demos', JSON.parse(fs.readFileSync(path.join(root, 'demos/index.json'), 'utf8')).find((e) => e.id === 'potato-peeler').file))
  ), 'the play page bundle matches the installed app');

  // An app declaring storage gets a storage endpoint; one without gets none.
  const stored = await api('POST', '/api/apps', {
    raw: makeBundle('Storage Play Check', { permissions: { storage: { enabled: true } } }),
    headers: { 'Content-Type': 'application/octet-stream' },
  });
  assert.equal(stored.status, 201, JSON.stringify(stored.json));
  const storedSlug = stored.json.app.slug;
  const storedHtml = await (await fetch(`${base}/play/${storedSlug}`, { headers: { Accept: 'text/html' } })).text();
  const storedCfg = JSON.parse(storedHtml.match(/id="softn-runtime-config">(.*?)<\/script>/s)[1]);
  assert.equal(storedCfg.directory.storage, `/api/apps/${storedSlug}/storage`);
  await api('DELETE', `/api/apps/${storedSlug}?purge=1`, { headers: { 'X-Admin-Key': adminKey } });

  const showcaseRes = await fetch(`${base}/play/showcase`, { headers: { Accept: 'text/html' } });
  const showcaseHtml = await showcaseRes.text();
  const showcase = (await api('GET', '/api/apps/showcase')).json.app;
  const showcaseConfig = JSON.parse(showcaseHtml.match(/id="softn-runtime-config">(.*?)<\/script>/s)[1]);
  assert.equal(showcase.capabilities.includes('storage'), 'storage' in showcaseConfig.directory);

  // The operator's word: "trusted" in the app object of the app's own
  // app.json, and only the JSON true counts. Written the way an operator
  // would, with the API stopped between edits — here, between requests.
  const appJson = path.join(root, 'data/apps/potato-peeler/app.json');
  const setTrusted = (value) => {
    const doc = JSON.parse(fs.readFileSync(appJson, 'utf8'));
    if (value === undefined) delete doc.app.trusted;
    else doc.app.trusted = value;
    fs.writeFileSync(appJson, JSON.stringify(doc, null, 2));
  };
  for (const [value, expected] of [
    [true, true],
    ['true', false],
    [1, false],
    [false, false],
    [undefined, false],
    [true, true],
  ]) {
    setTrusted(value);
    const page = await (await fetch(`${base}/play/potato-peeler`, { headers: { Accept: 'text/html' } })).text();
    const cfg = JSON.parse(page.match(/id="softn-runtime-config">(.*?)<\/script>/s)[1]);
    assert.equal(cfg.permissionMode, expected ? 'preapproved' : 'prompt', `trusted ${JSON.stringify(value)} → ${cfg.permissionMode}`);
    assert.equal(cfg.sha256, latest.sha256, 'the pin a preapproved page needs is always there');
    const card = (await api('GET', '/api/apps/potato-peeler')).json.app;
    assert.equal(card.trusted, expected, `the listing says the same for ${JSON.stringify(value)}`);
  }
  // The catalogue rewrites app.json on its own (a run count, a comment) and
  // must carry the setting along rather than drop it.
  assert.equal((await api('POST', '/api/apps/potato-peeler/runs')).status, 204);
  assert.equal(JSON.parse(fs.readFileSync(appJson, 'utf8')).app.trusted, true, 'a rewrite by the API keeps the operator\'s setting');
  assert.equal((await api('GET', '/api/apps/potato-peeler')).json.app.trusted, true);
  setTrusted(undefined);
  assert.equal((await api('GET', '/api/apps/potato-peeler')).json.app.trusted, false, 'removing the key removes the trust');

  // A linked app has no page to play here: its play link goes where it plays.
  fs.mkdirSync(path.join(root, 'data/apps/linked-elsewhere'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'data/apps/linked-elsewhere/app.json'),
    JSON.stringify({ schemaVersion: 1, app: { slug: 'linked-elsewhere', name: 'Linked Elsewhere', play_url: 'https://elsewhere.test/play' } })
  );
  const linked = await fetch(`${base}/play/linked-elsewhere`, { headers: { Accept: 'text/html' }, redirect: 'manual' });
  assert.equal(linked.status, 302);
  assert.equal(linked.headers.get('location'), 'https://elsewhere.test/play');
  const linkedCard = (await api('GET', '/api/apps/linked-elsewhere')).json.app;
  assert.equal(linkedCard.urls.run, 'https://elsewhere.test/play');
  assert.equal(linkedCard.urls.play, null);
  assert.equal(linkedCard.urls.runtime, null);
  fs.rmSync(path.join(root, 'data/apps/linked-elsewhere'), { recursive: true, force: true });

  // A name is not an address: names are not unique and are the publisher's
  // to choose, so only a slug finds an app (a remix `parent` may name one;
  // see hardening.test.mjs). A name nobody published is the same real 404.
  const byName = await fetch(`${base}/play/BrewDesk`, { headers: { Accept: 'text/html' } });
  assert.equal(byName.status, 404);
  const missing = await fetch(`${base}/play/no-such-app`, { headers: { Accept: 'text/html' } });
  assert.equal(missing.status, 404);
  assert.match(await missing.text(), /No app is published under that name/);
  // The shell's own files beside the page are files, and the bare directory is nowhere to be.
  const chunk = await fetch(`${base}/play/GLTFLoader-abc123.js`);
  assert.equal(chunk.status, 200);
  assert.match(chunk.headers.get('content-type'), /javascript/);
  const bare = await fetch(`${base}/play/`, { redirect: 'manual' });
  assert.equal(bare.status, 302);
  assert.equal(bare.headers.get('location'), '/apps');
  // The same page as JSON-free API route, for a client that wants it by path.
  const viaApi = await fetch(`${base}/api/page/play/potato-peeler`);
  assert.equal(viaApi.status, 200);
  assert.match(await viaApi.text(), /id="softn-runtime-config"/);
});

test('a name with markup in it cannot break out of the play page', skip, async () => {
  resetRateLimits();
  const form = new FormData();
  form.set('bundle', new Blob([makeBundle('Play <script>alert(1)</script> & co')]), 'x.softn');
  form.set('name', 'Play <script>alert(1)</script> & co');
  const { status, json } = await api('POST', '/api/apps', { body: form });
  assert.equal(status, 201);
  const html = await (await fetch(`${base}/play/${json.app.slug}`, { headers: { Accept: 'text/html' } })).text();
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /<title>Play &lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; co<\/title>/);
  const cfg = JSON.parse(html.match(/id="softn-runtime-config">(.*?)<\/script>/s)[1]);
  assert.equal(cfg.title, 'Play <script>alert(1)</script> & co', 'the JSON still says the real name');
  await api('DELETE', `/api/apps/${json.app.slug}`, { headers: { 'X-Edit-Key': json.editKey } });
});

test('the play page opens in the side the app declares: a light app does not boot on a dark screen', skip, async () => {
  resetRateLimits();
  // The shell draws its boot screen dark, as the `theme` it is given; the
  // runtime draws a project that declares light or dark in that side
  // whatever the theme (components, theme/app-theme.ts). Only the two words
  // count, and an app that declares neither gets the page it always got.
  const { zipSync, strToU8 } = require('fflate');
  const declaring = (name, theme) =>
    zipSync({
      'manifest.json': strToU8(JSON.stringify({ name, version: '1.0.0', main: 'ui/main.ui', files: { ui: ['ui/main.ui'] }, config: { theme } })),
      'ui/main.ui': strToU8('<App><Text>hello</Text></App>\n'),
    });
  const published = [];
  try {
    const cases = [
      ['Side Light', { mode: 'light' }, true],
      ['Side Dark', { mode: 'dark' }, false],
      ['Side System', { mode: 'system' }, false],
      ['Side None', { primary: '#336699' }, false],
      ['Side Capital', { mode: 'Light' }, false],
      ['Side Word', 'light', false],
    ];
    for (const [name, theme, light] of cases) {
      const form = new FormData();
      form.set('bundle', new Blob([declaring(name, theme)]), 'x.softn');
      form.set('name', name);
      const { status, json } = await api('POST', '/api/apps', { body: form });
      assert.equal(status, 201, `${name}: ${JSON.stringify(json)}`);
      published.push(json);
      const html = await (await fetch(`${base}/play/${json.app.slug}`, { headers: { Accept: 'text/html' } })).text();
      const config = JSON.parse(html.match(/id="softn-runtime-config">(.*?)<\/script>/s)[1]);
      assert.equal(config.theme, 'dark', `${name}: the deployment's theme is still the runtime's fallback`);
      if (light) {
        assert.match(html, /<style>html,body\{background:#f5f5f8;color:#171821\}/, `${name}: the boot screen is light`);
        assert.match(html, /\.wheel\{border-color:color-mix\(in srgb,currentColor 20%,transparent\);border-top-color:currentColor\}/);
        assert.ok(html.indexOf('<style>') < html.indexOf('</head>'), 'in the head, after the shell\'s own style');
      } else {
        // The test shell has no style of its own, so anything added would show.
        assert.doesNotMatch(html, /<style|color-scheme|theme-color/, `${name}: the page is the one it always was`);
      }
    }
  } finally {
    for (const json of published) await api('DELETE', `/api/apps/${json.app.slug}`, { headers: { 'X-Edit-Key': json.editKey } });
  }
});

/**
 * Empty the rate-limit windows. The publish window is ten an hour per
 * visitor and every test here is the same visitor; a test that publishes
 * several bundles of its own starts from a clean window rather than from
 * whatever the tests before it left.
 */
function resetRateLimits() { fs.rmSync(path.join(root, 'data/ratelimits'), { recursive: true, force: true });
}

test("a bundle's declaration is held to the capability schema", skip, async () => {
  resetRateLimits();
  const { zipSync, strToU8 } = require('fflate');
  const withPermissionJson = (name, text) => {
    const files = {
      'manifest.json': strToU8(JSON.stringify({ name, version: '1.0.0', main: 'ui/main.ui', files: { ui: ['ui/main.ui'] } })),
      'ui/main.ui': strToU8('<App><Text>hello</Text></App>'),
      'permission.json': strToU8(text),
    };
    return zipSync(files);
  };
  const publish = async (bytes) => {
    const fd = new FormData();
    fd.append('bundle', new Blob([bytes]), 'app.softn');
    return api('POST', '/api/apps', { body: fd });
  };

  // accel is a capability the runtime enforces; the directory used to list
  // nine names and describe an app asking only for it as asking for nothing.
  const accel = await publish(makeBundle('Accelerated', { permissions: { accel: { enabled: true } } }));
  assert.equal(accel.status, 201, JSON.stringify(accel.json));
  assert.deepEqual(accel.json.app.capabilities, ['accel']);
  const page = await api('GET', '/api/apps/accelerated');
  assert.deepEqual(page.json.app.capabilities, ['accel']);

  const every = await publish(makeBundle('Everything', { permissions: Object.fromEntries(['net', 'camera', 'mic', 'files', 'qr', 'ai', 'gpu', 'sync', 'storage', 'accel'].map((c) => [c, { enabled: true }])) }));
  assert.equal(every.status, 201, JSON.stringify(every.json));
  assert.deepEqual(every.json.app.capabilities, ['net', 'camera', 'mic', 'files', 'qr', 'ai', 'gpu', 'sync', 'storage', 'accel']);

  // A declaration the runtime could not honour is refused with the name in
  // the message, not published as an app that asks for nothing.
  const unknown = await publish(withPermissionJson('Typo', JSON.stringify({ permissions: { network: { enabled: true } } })));
  assert.equal(unknown.status, 400, JSON.stringify(unknown.json));
  assert.match(unknown.json.error, /network/);
  assert.match(unknown.json.error, /accel/);

  const malformed = await publish(withPermissionJson('Malformed', JSON.stringify({ permissions: { net: { enabled: 'yes' }, camera: true } })));
  assert.equal(malformed.status, 400, JSON.stringify(malformed.json));
  assert.match(malformed.json.error, /net, camera/);

  const notJson = await publish(withPermissionJson('Broken', '{ "permissions": { "net": { "enabled": true }, } }'));
  assert.equal(notJson.status, 400, JSON.stringify(notJson.json));
  assert.match(notJson.json.error, /permission\.json/);

  const listNotObject = await publish(withPermissionJson('Listed', JSON.stringify({ permissions: ['net'] })));
  assert.equal(listNotObject.status, 400);

  // Disabled and absent are both "not requested"; an empty file is an empty declaration.
  const disabled = await publish(withPermissionJson('Quiet', JSON.stringify({ permissions: { net: { enabled: false }, files: {} } })));
  assert.equal(disabled.status, 201, JSON.stringify(disabled.json));
  assert.deepEqual(disabled.json.app.capabilities, []);
  const empty = await publish(withPermissionJson('Empty', '{}'));
  assert.equal(empty.status, 201, JSON.stringify(empty.json));
  assert.deepEqual(empty.json.app.capabilities, []);
});

test('storage collection policies: who may do what, per collection', skip, async () => {
  resetRateLimits();
  const fd = new FormData();
  const permissions = {
    storage: {
      enabled: true,
      collections: { scores: 'append-only', posts: 'owner-write', notes: 'private', config: 'publisher', '*': 'public' },
    },
  };
  fd.append('bundle', new Blob([makeBundle('Policy Board', { permissions })]), 'policy.softn');
  const pub = await api('POST', '/api/apps', { body: fd });
  assert.equal(pub.status, 201, JSON.stringify(pub.json));
  assert.deepEqual(pub.json.app.storagePolicies, permissions.storage.collections);
  const editKey = pub.json.editKey;
  const page = await api('GET', '/api/apps/policy-board');
  assert.deepEqual(page.json.app.storagePolicies, permissions.storage.collections);

  // Two visitors, told apart by the token their runtimes keep; and the publisher.
  const ann = { 'X-Visitor-Token': 'ann-token-0123456789abcdef' };
  const bob = { 'X-Visitor-Token': 'bob-token-0123456789abcdef' };
  const owner = { 'X-Edit-Key': editKey };
  const S = (body, headers = {}) => api('POST', '/api/apps/policy-board/storage', { body, headers });

  // append-only: anyone adds and reads; changing or removing needs the edit key.
  const s1 = await S({ op: 'insert', collection: 'scores', data: { player: 'Ann', score: 10 } }, ann);
  assert.equal(s1.status, 200, JSON.stringify(s1.json));
  const s2 = await S({ op: 'insert', collection: 'scores', data: { player: 'Anon', score: 5 } });
  assert.equal(s2.status, 200, 'no token needed to append');
  assert.equal((await S({ op: 'update', collection: 'scores', id: s1.json.result.id, data: { score: 999 } }, ann)).status, 403, 'not even by whoever added it');
  assert.equal((await S({ op: 'remove', collection: 'scores', id: s1.json.result.id }, bob)).status, 403);
  assert.equal((await S({ op: 'set', collection: 'scores', id: s1.json.result.id, data: { score: 1 } }, bob)).status, 403);
  const readBack = await S({ op: 'query', collection: 'scores' }, bob);
  assert.equal(readBack.json.result.total, 2, 'everyone reads');
  assert.equal((await S({ op: 'update', collection: 'scores', id: s1.json.result.id, data: { score: 11 } }, owner)).status, 200, 'the edit key can');
  assert.equal((await S({ op: 'remove', collection: 'scores', id: s2.json.result.id }, owner)).json.result.removed, 1);

  // owner-write: anyone reads; a record is changed or removed by whoever added it, or the publisher.
  const p1 = await S({ op: 'insert', collection: 'posts', data: { text: 'hello' } }, ann);
  assert.equal(p1.status, 200);
  assert.equal(p1.json.result.mine, true);
  assert.equal((await S({ op: 'insert', collection: 'posts', data: { text: 'anon' } })).status, 403, 'adding needs a token');
  const bobSees = await S({ op: 'query', collection: 'posts' }, bob);
  assert.equal(bobSees.json.result.total, 1);
  assert.equal(bobSees.json.result.records[0].mine, false);
  assert.equal((await S({ op: 'update', collection: 'posts', id: p1.json.result.id, data: { text: 'hijacked' } }, bob)).status, 403);
  assert.equal((await S({ op: 'remove', collection: 'posts', id: p1.json.result.id }, bob)).status, 403);
  const annEdit = await S({ op: 'update', collection: 'posts', id: p1.json.result.id, data: { text: 'edited' } }, ann);
  assert.equal(annEdit.status, 200, JSON.stringify(annEdit.json));
  assert.equal(annEdit.json.result.data.text, 'edited');
  assert.equal(annEdit.json.result.mine, true);
  assert.equal((await S({ op: 'set', collection: 'posts', id: p1.json.result.id, data: { text: 'replaced' } }, owner)).status, 200, 'the publisher can');
  assert.equal((await S({ op: 'get', collection: 'posts', id: p1.json.result.id }, ann)).json.result.mine, true, 'replacing does not adopt');
  assert.equal((await S({ op: 'remove', collection: 'posts', id: p1.json.result.id }, ann)).json.result.removed, 1);

  // private: each visitor sees only their own; nobody else, the publisher included.
  const n1 = await S({ op: 'insert', collection: 'notes', data: { text: "Ann's" } }, ann);
  assert.equal(n1.status, 200, JSON.stringify(n1.json));
  await S({ op: 'insert', collection: 'notes', data: { text: "Bob's" } }, bob);
  assert.equal((await S({ op: 'insert', collection: 'notes', data: { text: 'anon' } })).status, 403);
  assert.equal((await S({ op: 'query', collection: 'notes' })).status, 403, 'reading needs a token');
  const annNotes = await S({ op: 'query', collection: 'notes' }, ann);
  assert.equal(annNotes.json.result.total, 1);
  assert.equal(annNotes.json.result.records[0].data.text, "Ann's");
  assert.equal((await S({ op: 'count', collection: 'notes' }, bob)).json.result.count, 1);
  assert.equal((await S({ op: 'get', collection: 'notes', id: n1.json.result.id }, bob)).json.result, null, "Bob cannot see Ann's");
  assert.equal((await S({ op: 'update', collection: 'notes', id: n1.json.result.id, data: { text: 'x' } }, bob)).status, 404);
  // An id is each visitor's own under `private`: removing one Bob has no
  // record under is what removing any absent record is, and no longer says
  // (with a 404) that someone else holds it.
  assert.deepEqual((await S({ op: 'remove', collection: 'notes', id: n1.json.result.id }, bob)).json.result, { removed: 0 });
  assert.equal((await S({ op: 'get', collection: 'notes', id: n1.json.result.id }, ann)).json.result.data.text, "Ann's");
  const ownerReads = await S({ op: 'query', collection: 'notes' }, owner);
  assert.equal(ownerReads.status, 403, 'the edit key is not a visitor');
  const browse = await api('GET', '/api/apps/policy-board/storage/notes');
  assert.equal(browse.status, 403, 'nor is the browse route without a token');
  assert.equal((await S({ op: 'clear', collection: 'notes' }, owner)).json.result.removed, 2, 'clearing is still the publisher');

  // publisher: reading and writing need the edit key.
  assert.equal((await S({ op: 'insert', collection: 'config', data: { theme: 'dark' } }, ann)).status, 403);
  assert.equal((await S({ op: 'query', collection: 'config' }, ann)).status, 403);
  const cfg = await S({ op: 'set', collection: 'config', id: 'main', data: { theme: 'dark' } }, owner);
  assert.equal(cfg.status, 200, JSON.stringify(cfg.json));
  assert.equal((await S({ op: 'get', collection: 'config', id: 'main' }, owner)).json.result.data.theme, 'dark');

  // The default, spelled out as public: as it always was.
  const g = await S({ op: 'insert', collection: 'guestbook', data: { text: 'hi' } });
  assert.equal(g.status, 200);
  assert.equal((await S({ op: 'update', collection: 'guestbook', id: g.json.result.id, data: { text: 'bye' } }, bob)).status, 200);

  // A policy the directory does not know is refused at publication, by name.
  const badFd = new FormData();
  badFd.append('bundle', new Blob([makeBundle('Bad Policy', { permissions: { storage: { enabled: true, collections: { notes: 'readonly' } } } })]), 'bad.softn');
  const bad = await api('POST', '/api/apps', { body: badFd });
  assert.equal(bad.status, 400, JSON.stringify(bad.json));
  assert.match(bad.json.error, /notes=readonly/);
  assert.match(bad.json.error, /append-only/);
});

test('a room\'s collections are a list of names, or the publication is refused', skip, async () => {
  resetRateLimits();
  // The runtime does not start a room whose list is not one.
  for (const roomCollections of [['_prefs'], 'scores', ['a:b'], [''], [7], {}, { 0: 'scores' }]) {
    const fd = new FormData();
    fd.append('bundle', new Blob([makeBundle('Bad Rooms', { permissions: { sync: { enabled: true, roomCollections } } })]), 'rooms.softn');
    const r = await api('POST', '/api/apps', { body: fd });
    assert.equal(r.status, 400, `${JSON.stringify(roomCollections)}: ${JSON.stringify(r.json)}`);
    assert.match(r.json.error, /sync\.roomCollections/);
  }
  const fd = new FormData();
  fd.append('bundle', new Blob([makeBundle('Score Rooms', { permissions: { sync: { enabled: true, roomCollections: ['scores', 'players'] } } })]), 'rooms.softn');
  const ok = await api('POST', '/api/apps', { body: fd });
  assert.equal(ok.status, 201, JSON.stringify(ok.json));
});

test('a collection listing shows each visitor what they may read', skip, async () => {
  // The policy board from the test above: scores (append-only), posts
  // (owner-write), notes (private), config (publisher), guestbook (public).
  const ann = { 'X-Visitor-Token': 'ann-token-0123456789abcdef' };
  const bob = { 'X-Visitor-Token': 'bob-token-0123456789abcdef' };
  const S = (body, headers = {}) => api('POST', '/api/apps/policy-board/storage', { body, headers });
  await S({ op: 'insert', collection: 'notes', data: { text: 'ann 1' } }, ann);
  await S({ op: 'insert', collection: 'notes', data: { text: 'ann 2' } }, ann);
  await S({ op: 'insert', collection: 'notes', data: { text: 'bob 1' } }, bob);
  const names = (r) => r.json.result.collections.map((c) => c.name);
  const count = (r, name) => r.json.result.collections.find((c) => c.name === name)?.records;

  const anon = await S({ op: 'collections' });
  assert.ok(!names(anon).includes('config'), "a visitor is not told about the publisher's collection");
  assert.ok(!names(anon).includes('notes'), 'nor about private notes without a token');
  assert.ok(names(anon).includes('scores'));

  const annSees = await S({ op: 'collections' }, ann);
  assert.equal(count(annSees, 'notes'), 2, 'a visitor sees the count of their own private records');
  assert.equal(count(await S({ op: 'collections' }, bob), 'notes'), 1);
  assert.ok(!names(annSees).includes('config'));
});

test('the storage summary counts for each caller what the collection listing shows them', skip, async () => {
  // The summary, on its own route and on the app's page, counted the whole
  // store for everyone: beside a listing that names two collections it said
  // four, and so how many records the ones a visitor may not read hold.
  const ann = { 'X-Visitor-Token': 'ann-token-0123456789abcdef' };
  const S = (body, headers = {}) => api('POST', '/api/apps/policy-board/storage', { body, headers });
  const summary = async (headers) => (await api('GET', '/api/apps/policy-board/storage', { headers })).json.storage;
  const seen = {};
  for (const [who, headers] of Object.entries({ anon: {}, ann })) {
    const listed = (await S({ op: 'collections' }, headers)).json.result.collections;
    const shown = { collections: listed.length, records: listed.reduce((n, c) => n + c.records, 0) };
    seen[who] = await summary(headers);
    const page = (await api('GET', '/api/apps/policy-board', { headers })).json.app.storage;
    assert.deepEqual({ collections: seen[who].collections, records: seen[who].records }, shown, `${who}, on the storage route`);
    assert.deepEqual({ collections: page.collections, records: page.records }, shown, `${who}, on the app's page`);
  }
  assert.equal(seen.ann.records, seen.anon.records + 2, 'her own two notes, and nobody else\'s');
  assert.ok(seen.ann.bytes > seen.anon.bytes && seen.anon.bytes > 0, 'the bytes are of what was counted');
  // The operator, like the publisher, is shown the whole store; the reply has the same fields either way.
  const whole = await summary({ 'X-Admin-Key': adminKey });
  assert.deepEqual([whole.collections, whole.records], [4, 6], 'scores, notes, config and the guestbook');
  assert.ok(whole.bytes > seen.ann.bytes && whole.diskBytes > 0);
  assert.deepEqual(Object.keys(seen.anon).sort(), Object.keys(whole).sort());
  // Asking who is reading does not read a body: a GET that names a content type and sends nothing is still answered.
  assert.equal((await api('GET', '/api/apps/policy-board', { headers: { 'Content-Type': 'application/json' } })).status, 200);
});

test('a write lands on the record the check saw, or not at all', skip, async () => {
  const ann = { 'X-Visitor-Token': 'ann-token-0123456789abcdef' };
  const bob = { 'X-Visitor-Token': 'bob-token-0123456789abcdef' };
  const S = (body, headers = {}) => api('POST', '/api/apps/policy-board/storage', { body, headers });
  // Ann adds a post, removes it, and Bob re-adds one under the same id. Ann's
  // authorization on the old record does not carry to Bob's new one.
  const p = await S({ op: 'insert', collection: 'posts', id: 'reused', data: { text: 'ann' } }, ann);
  assert.equal(p.status, 200, JSON.stringify(p.json));
  assert.equal((await S({ op: 'remove', collection: 'posts', id: 'reused' }, ann)).json.result.removed, 1);
  assert.equal((await S({ op: 'insert', collection: 'posts', id: 'reused', data: { text: 'bob' } }, bob)).status, 200);
  assert.equal((await S({ op: 'set', collection: 'posts', id: 'reused', data: { text: 'ann again' } }, ann)).status, 403);
  assert.equal((await S({ op: 'update', collection: 'posts', id: 'reused', data: { text: 'ann again' } }, ann)).status, 403);
  assert.equal((await S({ op: 'remove', collection: 'posts', id: 'reused' }, ann)).status, 403);
  assert.equal((await S({ op: 'get', collection: 'posts', id: 'reused' }, bob)).json.result.data.text, 'bob');
});

test('the storage quota is the data itself, and is enforced as it is written', skip, async () => {
  resetRateLimits();
  const fd = new FormData();
  fd.append('bundle', new Blob([makeBundle('Quota Board', { permissions: { storage: { enabled: true } } })]), 'quota.softn');
  const pub = await api('POST', '/api/apps', { body: fd });
  assert.equal(pub.status, 201, JSON.stringify(pub.json));
  const S = (body, headers = {}) => api('POST', '/api/apps/quota-board/storage', { body, headers });
  const blob = 'x'.repeat(15 * 1024);
  let full = null;
  for (let i = 0; i < 40 && full === null; i++) {
    const r = await S({ op: 'insert', collection: 'blobs', id: `b${i}`, data: { blob } });
    if (r.status === 507) full = i;
    else assert.equal(r.status, 200, JSON.stringify(r.json));
  }
  assert.ok(full !== null && full > 5, `the quota was reached after ${full} records`);
  const summary = (await api('GET', '/api/apps/quota-board')).json.app.storage;
  assert.ok(summary.bytes <= STORAGE_QUOTA_BYTES, `${summary.bytes} bytes of data is within the quota`);
  assert.ok(summary.bytes > STORAGE_QUOTA_BYTES - 16 * 1024, 'and close to it');
  assert.equal(typeof summary.diskBytes, 'number', 'what the files take on disk is reported separately');
  // Removing makes room; the key-value store shares the same quota.
  assert.equal((await S({ op: 'remove', collection: 'blobs', id: 'b0' })).json.result.removed, 1);
  assert.equal((await S({ op: 'insert', collection: 'blobs', id: 'again', data: { blob } })).status, 200);
  assert.equal((await S({ op: 'kvSet', key: 'big', value: blob })).status, 507);
  assert.equal((await S({ op: 'kvSet', key: 'small', value: 'ok' })).status, 200);
});

test('a launch and a run are counted apart', skip, async () => {
  const before = (await api('GET', '/api/apps/test-snake')).json.app;
  assert.equal((await api('POST', '/api/apps/test-snake/runs', { body: { stage: 'launch' } })).status, 204);
  assert.equal((await api('POST', '/api/apps/test-snake/runs', { body: { stage: 'open' } })).status, 204);
  let after = (await api('GET', '/api/apps/test-snake')).json.app;
  assert.equal(after.launches, before.launches + 1);
  assert.equal(after.runs, before.runs + 1);
  // The same visitor's next run counts too, as a refresh or a second play does.
  assert.equal((await api('POST', '/api/apps/test-snake/runs')).status, 204);
  after = (await api('GET', '/api/apps/test-snake')).json.app;
  assert.equal(after.runs, before.runs + 2, 'no stage is an open');
});

test('rate limits refuse a flood', skip, async () => {
  // The publish window is ten an hour; the tests above used some of it.
  let refused = false;
  for (let i = 0; i < 12; i++) {
    const r = await api('POST', '/api/apps', { raw: makeBundle(`Flood ${i}`), headers: { 'Content-Type': 'application/octet-stream' } });
    if (r.status === 429) {
      refused = true;
      assert.ok(Number(r.headers.get('retry-after')) > 0);
      assert.ok(r.json.retryAfter > 0);
      break;
    }
    assert.equal(r.status, 201);
  }
  assert.ok(refused, 'the eleventh publish in an hour is refused');
});

test('the admin key is not held to the publish limit; a wrong key is', skip, async () => {
  // The flood above left this visitor at the limit.
  const visitor = await api('POST', '/api/apps', { raw: makeBundle('Owner Batch 0'), headers: { 'Content-Type': 'application/octet-stream' } });
  assert.equal(visitor.status, 429, 'the visitor is still refused');
  const wrong = await api('POST', '/api/apps', {
    raw: makeBundle('Owner Batch 0'),
    headers: { 'Content-Type': 'application/octet-stream', 'X-Admin-Key': 'not-the-key' },
  });
  assert.equal(wrong.status, 429, 'a wrong admin key is a visitor');
  for (let i = 1; i <= 3; i++) {
    const owner = await api('POST', '/api/apps', {
      raw: makeBundle(`Owner Batch ${i}`),
      headers: { 'Content-Type': 'application/octet-stream', 'X-Admin-Key': adminKey },
    });
    assert.equal(owner.status, 201, JSON.stringify(owner.json));
    assert.equal(owner.json.app.slug, `owner-batch-${i}`);
  }
  resetRateLimits();
});

// The counters were one file for every visitor, read, pruned and rewritten for every count,
// with no size limit: 65,000 visitors were 8.6 MB a count, under the catalogue lock.
test('the rate-limit counters stay small however many visitors there are', skip, async () => {
  resetRateLimits();
  const dir = path.join(root, 'data/ratelimits');
  fs.mkdirSync(dir, { recursive: true });
  const later = Math.floor(Date.now() / 1000) + 3600;
  for (let shard = 0; shard < 256; shard++) {
    const prefix = shard.toString(16).padStart(2, '0');
    const rows = {};
    for (let i = 0; i < 1024; i++) rows[prefix + i.toString(16).padStart(62, '0')] = { count: 1, expires: later + i };
    fs.writeFileSync(path.join(dir, `${prefix}.json`), JSON.stringify(rows));
  }
  // A visitor new to every file is still counted, and every file is still at its limit.
  assert.equal((await api('POST', '/api/apps/test-snake/runs')).status, 204);
  for (const name of fs.readdirSync(dir).filter((n) => n.endsWith('.json'))) {
    assert.ok(Object.keys(JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))).length <= 1024, name);
  }
  resetRateLimits();
});

test('the offline seed writes a complete data/ from a folder of apps', skip, () => {
  // The temporary site laid out above: its api/ is the deployed shape, and its
  // demos/ is a folder of apps in the seeder's format.
  const folder = path.join(root, 'demos');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'softn-seed-'));
  const seedFolder = path.join(root, 'api', 'seed-folder.php');
  const r = spawnSync('php', [seedFolder, '--from', folder, '--out', out], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const expected = JSON.parse(fs.readFileSync(path.join(folder, 'index.json'), 'utf8')).length;
  assert.match(r.stdout, new RegExp(`^${expected} apps seeded into `), r.stdout);
  assert.match(r.stdout, /admin key: [0-9a-f]{40}/, 'the admin key is reported once');
  const cfg = JSON.parse(fs.readFileSync(path.join(out, 'config.json'), 'utf8'));
  assert.match(cfg.adminKey, /^[0-9a-f]{40}$/);
  assert.ok(!fs.existsSync(path.join(out, 'directory.sqlite')), 'no directory database');
  assert.ok(fs.existsSync(path.join(out,'apps','showcase','app.json')), 'per-app metadata');
  assert.ok(fs.existsSync(path.join(out, '.htaccess')), 'the rules that keep data/ unserved');
  assert.ok(fs.existsSync(path.join(out, 'apps', 'showcase', 'v1.softn')), 'the bundle laid down as v1');
  assert.ok(fs.readdirSync(path.join(out, 'apps', 'showcase')).some((f) => f.startsWith('thumb.')), 'the picture attached');
  assert.equal(fs.readdirSync(path.join(out,'apps')).filter(slug=>fs.existsSync(path.join(out,'apps',slug,'app.json'))).length,expected);
  // A second run over the same output changes nothing: the folder is the truth.
  const again = spawnSync('php', [seedFolder, '--from', folder, '--out', out], { encoding: 'utf8' });
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, new RegExp(`^${expected} apps seeded into `));
  fs.rmSync(out, { recursive: true, force: true });
});

test('the api root describes itself and unknown routes are 404 JSON', skip, async () => {
  const idx = await api('GET', '/api');
  assert.equal(idx.status, 200);
  assert.ok(Array.isArray(idx.json.routes));
  const nope = await api('GET', '/api/nothing/here');
  assert.equal(nope.status, 404);
  assert.equal(nope.json.ok, false);
  const opt = await fetch(`${base}/api/apps`, { method: 'OPTIONS' });
  assert.equal(opt.status, 204);
  assert.equal(opt.headers.get('access-control-allow-origin'), '*');
  assert.match(opt.headers.get('access-control-allow-headers') || '', /\bIf-None-Match\b/);
  assert.match(opt.headers.get('access-control-expose-headers') || '', /\bETag\b/);
});

test("a bundle's manifest.json and permission.json are refused by size before they are read", skip, async () => {
  resetRateLimits();
  const { zipSync, strToU8 } = require('fflate');
  // A manifest that is valid JSON and would publish, except for the padding:
  // 128 MB of expansion is allowed to the bundle as a whole, and the
  // manifest used to be decoded whole within it.
  const padded = (size) => JSON.stringify({ name: 'Padded', version: '1.0.0', main: 'ui/main.ui', files: { ui: ['ui/main.ui'] }, pad: 'x'.repeat(size) });
  const bundle = (manifest, permission) => {
    const files = { 'manifest.json': strToU8(manifest), 'ui/main.ui': strToU8('<App><Text>hello</Text></App>') };
    if (permission !== undefined) files['permission.json'] = strToU8(permission);
    return zipSync(files);
  };
  const publish = (bytes) => api('POST', '/api/apps', { raw: bytes, headers: { 'Content-Type': 'application/octet-stream' } });
  const big = await publish(bundle(padded(300 * 1024)));
  assert.equal(big.status, 400, JSON.stringify(big.json));
  assert.match(big.json.error, /manifest\.json is larger than 256 KB/);
  const bigPermission = await publish(bundle(padded(1024), JSON.stringify({ permissions: { net: { enabled: true } }, pad: 'x'.repeat(70 * 1024) })));
  assert.equal(bigPermission.status, 400, JSON.stringify(bigPermission.json));
  assert.match(bigPermission.json.error, /permission\.json is larger than 64 KB/);
  // Under the caps the same shapes publish: the size is the only objection.
  const fits = await publish(bundle(padded(200 * 1024), JSON.stringify({ permissions: { net: { enabled: true } }, pad: 'x'.repeat(50 * 1024) })));
  assert.equal(fits.status, 201, JSON.stringify(fits.json));
  assert.deepEqual(fits.json.app.capabilities, ['net']);
  // A folder holding such a bundle is skipped, not served, and never
  // enters the bundle cache with its manifest.
  const dir = path.join(root, 'data/apps/padded-folder');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'v1.softn'), bundle(padded(300 * 1024)));
  assert.equal((await api('GET', '/api/apps/padded-folder')).status, 404);
  const cache = JSON.parse(fs.readFileSync(path.join(root, 'data/cache/bundles.json'), 'utf8'));
  assert.ok(!Object.keys(cache).some((k) => k.startsWith('padded-folder/')), 'nothing cached for a refused bundle');
  for (const entry of Object.values(cache)) {
    assert.ok(!('manifest' in entry.info), 'the cache holds what discovery reads, not the manifest');
    assert.equal(typeof entry.info.author, 'string');
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the edit key and the admin key are read from headers and the body, never the query string', skip, async () => {
  const change = { description: 'from the query string' };
  assert.equal((await api('PATCH', '/api/apps/test-snake', { body: change, query: `editKey=${editKey}` })).status, 403);
  assert.equal((await api('PATCH', '/api/apps/test-snake', { body: change, query: `adminKey=${adminKey}` })).status, 403);
  assert.equal((await api('GET', '/api/admin/stats', { query: `adminKey=${adminKey}` })).status, 403);
  assert.equal((await api('DELETE', '/api/apps/test-snake', { query: `editKey=${editKey}` })).status, 403);
  assert.notEqual((await api('GET', '/api/apps/test-snake')).json.app.description, change.description);
  // The same keys in a JSON body or a form field are still accepted.
  assert.equal((await api('PATCH', '/api/apps/test-snake', { body: { ...change, editKey } })).status, 200);
  // A form field carries a key on a POST route, as the publish page sends it.
  const fd = new FormData();
  fd.append('adminKey', adminKey);
  fd.append('thumbnail', new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')], { type: 'image/png' }), 'thumb.png');
  assert.equal((await api('POST', '/api/apps/test-snake/thumbnail', { body: fd })).status, 200);
  assert.equal((await api('GET', '/api/admin/stats', { headers: { 'X-Admin-Key': adminKey } })).status, 200);
});

test('the docs are a route: GET /api/README.md is the file, as markdown', skip, async () => {
  const res = await fetch(`${base}/api/README.md`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /^text\/markdown/);
  const text = await res.text();
  assert.equal(text, fs.readFileSync(path.join(root, 'api/README.md'), 'utf8'));
  assert.equal(res.headers.get('content-length'), String(Buffer.byteLength(text)));
  const head = await fetch(`${base}/api/README.md`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal((await head.arrayBuffer()).byteLength, 0);
  assert.equal(head.headers.get('content-length'), String(Buffer.byteLength(text)));
});

/** A request line as written, which fetch() would normalise before sending. */
function rawGet(target) {
  const { hostname, port } = new URL(base);
  return new Promise((resolve, reject) => {
    let data = '';
    const sock = net.createConnection({ host: hostname, port: Number(port) }, () => {
      sock.write(`GET ${target} HTTP/1.1\r\nHost: ${hostname}:${port}\r\nConnection: close\r\n\r\n`);
    });
    sock.setEncoding('utf8');
    sock.on('data', (d) => { data += d; });
    sock.on('end', () => resolve(data));
    sock.on('error', reject);
  });
}

test('the dev router keeps data/ and the api/ files unserved however the path is spelt', skip, async () => {
  assert.ok(fs.existsSync(path.join(root, 'data/config.json')));
  assert.match(await rawGet('/data/config.json'), /^HTTP\/1\.[01] 404/);
  // Dot segments are folded by realpath() after the plain-path refusal.
  const dotted = await rawGet('/./data/config.json');
  assert.match(dotted, /^HTTP\/1\.[01] 404/);
  assert.doesNotMatch(dotted, /adminKey/);
  assert.match(await rawGet('/demos/../data/config.json'), /^HTTP\/1\.[01] 404/);
  assert.match(await rawGet('/./api/lib/http.php'), /^HTTP\/1\.[01] 404/);
  assert.match(await rawGet('/./api/README.md'), /^HTTP\/1\.[01] 404/);
  // A real file still is one.
  assert.match(await rawGet('/./demos/index.json'), /^HTTP\/1\.[01] 200/);
});

test('the dev router refuses a path with a colon in it, which on NTFS is one more spelling of data/', skip, async () => {
  // `data::$INDEX_ALLOCATION` is the data folder under its stream name on
  // Windows. It is not `/data/` to the refusals and realpath() leaves it
  // spelt that way, so config.json, the admin key in it, was served as a
  // file of the site; the API's own files were reached the same way.
  for (const target of ['/data::$INDEX_ALLOCATION/config.json', '/data:$I30:$INDEX_ALLOCATION/config.json', '/api::$INDEX_ALLOCATION/README.md', '/api::$INDEX_ALLOCATION/lib/http.php', '/demos/index.json::$DATA']) {
    const reply = await rawGet(target);
    assert.match(reply, /^HTTP\/1\.[01] 404/, target);
    assert.doesNotMatch(reply, /adminKey/, target);
  }
});

test('a data directory PHP cannot use is a 503 with JSON and CORS headers, not a bare fatal', skip, async () => {
  // The data directory named is a file, so it can be neither used nor made.
  const blocker = path.join(root, 'not-a-directory');
  fs.writeFileSync(blocker, '');
  const port = await freePort();
  const broken = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', root, path.join(root, 'api/router.php')], {
    stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, SOFTN_DATA_DIR: blocker },
  });
  try {
    const res = await waitFor(`http://127.0.0.1:${port}/api/health`);
    assert.equal(res.status, 503);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    const json = await res.json();
    assert.equal(json.ok, false);
    assert.match(json.error, /data directory/);
    const listing = await fetch(`http://127.0.0.1:${port}/api/apps`);
    assert.equal(listing.status, 503);
    assert.equal((await listing.json()).ok, false);
  } finally {
    broken.kill();
    fs.unlinkSync(blocker);
  }
});

test('a seeded folder the catalogue skips is left alone by the seeder', skip, async () => {
  // Showcase is one of the seeded demos. With its app.json broken the catalogue
  // skips the folder; the seeder used to see the demo as missing, publish it
  // again as showcase-2, then retire that copy as one the index does not name.
  const file = path.join(root, 'data/apps/showcase/app.json');
  const apps = path.join(root, 'data/apps');
  const original = fs.readFileSync(file);
  fs.writeFileSync(file, '{broken');
  try {
    // A folder made or retired under data/apps moves its modification time.
    const before = fs.statSync(apps).mtimeMs;
    for (let i = 0; i < 2; i++) {
      const list = (await api('GET', '/api/apps?perPage=48')).json;
      assert.ok(!list.apps.some((a) => a.slug === 'showcase'), 'the broken folder is not listed');
      assert.ok(!list.apps.some((a) => a.slug === 'showcase-2'), 'and not seeded again beside itself');
    }
    assert.equal(fs.statSync(apps).mtimeMs, before, 'nothing was created or retired under data/apps');
    assert.ok(!fs.existsSync(path.join(apps, 'showcase-2')));
  } finally {
    fs.writeFileSync(file, original);
  }
  assert.equal((await api('GET', '/api/apps/showcase')).status, 200, 'the repaired folder is listed again');
});

test('a seeded folder left with no bundle the catalogue can read is left alone by the seeder', skip, async () => {
  // Its app.json is fine and its bundle is not: the catalogue passes the
  // folder over without counting it skipped, and the seeder published the
  // demo again as showcase-2 and retired that copy, on every request.
  const file = path.join(root, 'data/apps/showcase/v1.softn');
  const apps = path.join(root, 'data/apps');
  const original = fs.readFileSync(file);
  fs.writeFileSync(file, 'PK\u0003\u0004 a bundle cut off mid-copy');
  try {
    const before = fs.statSync(apps).mtimeMs;
    for (let i = 0; i < 2; i++) {
      const list = (await api('GET', '/api/apps?perPage=48')).json;
      assert.ok(!list.apps.some((a) => a.slug === 'showcase'), 'the folder with no readable bundle is not listed');
      assert.ok(!list.apps.some((a) => a.slug === 'showcase-2'), 'and not seeded again beside itself');
    }
    assert.equal(fs.statSync(apps).mtimeMs, before, 'nothing was created or retired under data/apps');
    assert.ok(!fs.existsSync(path.join(apps, 'showcase-2')));
  } finally {
    fs.writeFileSync(file, original);
  }
  assert.equal((await api('GET', '/api/apps/showcase')).status, 200, 'the repaired folder is listed again');
});
