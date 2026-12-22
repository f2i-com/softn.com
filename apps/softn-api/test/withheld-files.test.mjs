/**
 * Which files of an app whose backend is withheld go to its visitors: the cases
 * in withheld-files.json, which the private PHP host's and the Rust host's tests
 * read too, and what the directory does with a file that nothing places.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { runPhp, skip, startPhp, startServer } from './helpers/harness.mjs';

const { zipSync, unzipSync, strToU8 } = createRequire(import.meta.url)('fflate');
const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'withheld-files.json');
const shared = JSON.parse(fs.readFileSync(file, 'utf8'));

/** A bundle of engine 2 with this manifest and these files. */
const bundle = (manifest, files) =>
  zipSync({ 'manifest.json': strToU8(JSON.stringify({ engine: 2, name: 'Ledger', version: '1.0.0', ...manifest })), ...Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])) });
const backend = { runtime: 'javascript', entry: 'server.js', mode: 'api', routes: ['/api/'] };
const server = { 'server.js': 'import { rows } from "./db.js";', 'db.js': 'export const rows = [];' };
const b64 = (bytes) => Buffer.from(bytes).toString('base64');

async function fixture(t, opts = {}) {
  const s = await startServer({ prefix: 'softn-withheld-', ...opts });
  t.after(() => s.stop());
  const admin = { 'X-Admin-Key': s.adminKey };
  const publish = (bytes, fields = {}) => s.api('POST', '/api/apps', { headers: admin, body: { name: 'Ledger', hosting: 'server', withholdBackend: true, bundleBase64: b64(bytes), ...fields } });
  const sent = async (slug) => {
    const res = await fetch(`${s.base}/api/apps/${slug}/bundle.softn`);
    assert.equal(res.status, 200);
    return unzipSync(new Uint8Array(await res.arrayBuffer()));
  };
  /** An app that is live and withholds its backend already, whatever today's rule says of it. */
  const live = async (slug, bytes) => {
    const dir = path.join(s.dataDir, 'apps', slug);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'v1.softn'), bytes);
    assert.equal((await s.api('PATCH', `/api/apps/${slug}`, { headers: admin, body: { hosting: 'server' } })).status, 200);
    const app = path.join(dir, 'app.json');
    const doc = JSON.parse(fs.readFileSync(app, 'utf8'));
    doc.app.withhold_backend = 1;
    fs.writeFileSync(app, JSON.stringify(doc));
  };
  const logged = async (words) => {
    for (let i = 0; i < 40 && !s.log.some((line) => words.test(line)); i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(s.log.some((line) => words.test(line)), `${words} is not in the log: ${s.log.join('\n')}`);
  };
  return { ...s, admin, publish, sent, live, logged };
}

test('every file of the shared cases goes where they say, and into the client bundle or not', skip, async (t) => {
  const s = await fixture(t);
  const zips = path.join(s.root, 'cases');
  fs.mkdirSync(zips);
  shared.cases.forEach((c, i) => fs.writeFileSync(path.join(zips, `${i}.softn`), bundle(c.manifest, Object.fromEntries(Object.entries(c.files).map(([name, [, text]]) => [name, text])))));
  const r = runPhp({ dataDir: s.dataDir, args: [zips, String(shared.cases.length)], ini: { display_errors: '1' }, script: `
    $rule = new ReflectionClass('ClientFiles');
    $out = ['limits' => [$rule->getConstant('MAX_TEXT'), $rule->getConstant('MAX_NAMES')], 'front' => $rule->getConstant('FRONT_FOLDERS'), 'places' => [], 'sent' => []];
    for ($i = 0; $i < (int) $argv[3]; $i++) {
      $zip = new ZipArchive(); $zip->open("$argv[2]/$i.softn");
      $out['places'][] = ClientFiles::inBundle($zip, '', json_decode($zip->getFromName('manifest.json'), true))->places();
      $made = new ZipArchive(); $made->open(Bundle::clientBundlePath("$argv[2]/$i.softn", "$argv[2]/out/$i.softn"));
      for ($n = 0, $names = []; $n < $made->numFiles; $n++) $names[] = $made->getNameIndex($n);
      $out['sent'][] = [$names, json_decode($made->getFromName('manifest.json'), true)];
    }
    echo json_encode($out);` });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const got = JSON.parse(r.stdout);
  assert.deepEqual(got.limits, [shared.limits.text, shared.limits.names]);
  assert.deepEqual(got.front.sort(), shared.frontFolders);
  assert.ok(shared.cases.length > 20);
  shared.cases.forEach((c, i) => {
    const wanted = Object.fromEntries(Object.entries(c.files).map(([name, [place]]) => [name, place]));
    const places = got.places[i];
    delete places['manifest.json'];
    assert.deepEqual(places, wanted, c.name);
    const [names, manifest] = got.sent[i];
    assert.deepEqual(names.sort(), ['manifest.json', ...Object.keys(wanted).filter((name) => wanted[name] !== 'back')].sort(), c.name);
    for (const key of ['backend', 'databases', 'withhold']) assert.ok(!(key in manifest), `${c.name}: the manifest that is sent has ${key}`);
  });
});

test('a publish is refused with the files nothing places and the manifest line that settles them', skip, async (t) => {
  const s = await fixture(t);
  const pages = { 'index.html': '<script src="app.js"></script><p>Edit <code>"auth.js"</code></p>', 'app.js': 'const a = document.createElement("a"); a.download = "users.json"; a.href = "/api/export";' };
  const files = { ...pages, ...server, 'auth.js': '', 'users.json': '[{"hash":"made up"}]', 'customers.csv': 'a,1', 'config.xml': '', 'data/ledger.bin': '', 'data/rows.ndjson': '', 'templates/admin.html': '', 'logo.png': '' };
  const refused = await s.publish(bundle({ main: 'index.html', backend }, files));
  assert.equal(refused.status, 400, refused.text);
  assert.match(refused.json.error, /auth\.js, config\.xml, customers\.csv, data\/ledger\.bin, data\/rows\.ndjson, db\.js, templates\/admin\.html, users\.json\./);
  assert.doesNotMatch(refused.json.error, /app\.js|logo|index/);
  assert.deepEqual((await s.api('GET', '/api/apps')).json.apps, [], 'nothing was published');

  // The line in the message, put into the manifest as it stands.
  const line = refused.json.error.match(/"withhold": (\[.*?\]) keeps/)[1];
  const settled = await s.publish(bundle({ main: 'index.html', backend, withhold: JSON.parse(line) }, files));
  assert.equal(settled.status, 201, settled.text);
  assert.deepEqual(Object.keys(await s.sent(settled.json.app.slug)).sort(), ['app.js', 'index.html', 'logo.png', 'manifest.json']);
  const every = await s.publish(bundle({ main: 'index.html', backend, withhold: [] }, files));
  assert.equal(every.status, 201, every.text);
  assert.ok('users.json' in (await s.sent(every.json.app.slug)));

  // A large data file a page names takes nothing from the scripts after it: this was refused for more.js.
  const words = JSON.stringify(Array.from({ length: 900_000 }, (_, i) => `word${i}`));
  assert.ok(words.length > shared.limits.text);
  const large = await s.publish(bundle({ main: 'index.html', backend: { ...backend } }, { 'index.html': '<link rel="preload" href="words.json"><script type="module" src="app.js"></script>', 'words.json': words, 'app.js': 'import "./util.js"', 'util.js': 'import "./more.js"', 'more.js': '', 'server.js': '' }));
  assert.equal(large.status, 201, large.text);
  assert.ok('more.js' in (await s.sent(large.json.app.slug)));
  // More script than is read is said to be that, and not that no page names the file.
  const long = await s.publish(bundle({ main: 'index.html', backend }, { 'index.html': '<script src="app.js"></script><script src="b.js"></script>', 'app.js': `/*${'x'.repeat(shared.limits.text)}*/ import "./c.js"`, 'b.js': '', 'c.js': '', 'server.js': '' }));
  assert.equal(long.status, 400, long.text);
  assert.match(long.json.error, /c\.js\. The app has more script than is read/);
  assert.doesNotMatch(long.json.error, /No page/);
});

test('public files beside the pages\' folder are sent, to the visitors of a live app as well', skip, async (t) => {
  // With the pages in public/ and the server at the top, assets/, css/ and js/ were withheld without a word.
  const s = await fixture(t, { ini: { error_log: '' } });
  const files = { 'public/index.html': '<link rel="stylesheet" href="../assets/site.css"><script src="../js/app.js"></script><script type="module" src="../shared/format.js"></script>', 'assets/site.css': '', 'js/app.js': '', 'shared/format.js': '', 'photo.jpg': '', ...server, 'customers.csv': 'a,1' };
  const made = bundle({ main: 'public/index.html', backend }, files);
  const wanted = ['assets/site.css', 'js/app.js', 'manifest.json', 'photo.jpg', 'public/index.html', 'shared/format.js'];
  await s.live('ledger-live', made);
  assert.deepEqual(Object.keys(await s.sent('ledger-live')).sort(), wanted);
  await s.logged(/ledger-live\/v1\.softn starts at the top.*stay on the server: customers\.csv, db\.js/);
  const published = await s.publish(made);
  assert.equal(published.status, 201, published.text);
  assert.deepEqual(Object.keys(await s.sent(published.json.app.slug)).sort(), wanted);

  // Where nothing says which is which, a live app keeps what it sent and the log names the files.
  await s.live('mixed-live', bundle({ main: 'index.html', backend }, { 'index.html': '', ...server, 'levels.json': '[]', '.env.local': 'KEY=made-up' }));
  assert.deepEqual(Object.keys(await s.sent('mixed-live')).sort(), ['db.js', 'index.html', 'levels.json', 'manifest.json']);
  await s.logged(/mixed-live\/v1\.softn is withheld, and nothing says who.*: db\.js, levels\.json\./);
  // Its listing is saved with the box still ticked. Its next version is held to the rule.
  const saved = await s.api('PATCH', '/api/apps/mixed-live', { headers: s.admin, body: { description: 'Changed', hosting: 'server', withholdBackend: true } });
  assert.equal(saved.status, 200, saved.text);
  assert.equal(saved.json.app.hosting.withholdBackend, true);
  const next = await s.api('POST', '/api/apps/mixed-live/versions', { headers: s.admin, body: { bundleBase64: b64(bundle({ main: 'index.html', backend, version: '2.0.0' }, { 'index.html': '', ...server })) } });
  assert.equal(next.status, 400, next.text);
  assert.match(next.json.error, /: db\.js\./);
});

test('what an app\'s pages load is read before the catalogue is held', skip, async (t) => {
  // It was read under the directory's one lock: a megabyte of import statements held it for six seconds.
  const s = await fixture(t, { ini: { 'xdebug.mode': 'off' } });
  // The slowest text there is to read, for its size: a second or two of it.
  const slow = '`${' + '{}'.repeat(2_000_000) + '}`;import "./db.js"';
  const pages = { 'index.html': '<script src="app.js"></script>', 'app.js': slow, 'server.js': '', 'db.js': '' };
  /** The longest anyone else waited for the catalogue while the request was answered, and how long that took. */
  const during = async (request) => {
    const stop = path.join(s.root, 'stop');
    fs.rmSync(stop, { force: true });
    const probe = startPhp({ dataDir: s.dataDir, args: [stop], script: `
      echo "ready\\n"; $longest = 0;
      while (!file_exists($argv[2])) { $at = hrtime(true); $l = fopen($argv[1] . '/catalog.lock', 'c'); flock($l, LOCK_EX); $longest = max($longest, hrtime(true) - $at); fclose($l); usleep(2000); clearstatcache(); }
      echo intdiv($longest, 1000000);` });
    await new Promise((resolve) => probe.process.stdout.once('data', resolve));
    const begun = performance.now();
    const res = await request();
    const took = performance.now() - begun;
    fs.writeFileSync(stop, '');
    const waited = Number((await probe.done).out.replace('ready', ''));
    // Less than a quarter second is a busy machine's own doing.
    assert.ok(waited < Math.max(took / 2, 250), `others waited ${waited} ms of the ${Math.round(took)} ms it took`);
    return res;
  };
  const made = bundle({ main: 'index.html', backend }, pages);
  const published = await during(() => s.publish(made, { withholdBackend: false }));
  assert.equal(published.status, 201, published.text);
  const { slug } = published.json.app;
  const refusal = await during(() => s.publish(bundle({ main: 'index.html', backend }, { ...pages, 'auth.js': '' })));
  assert.equal(refusal.status, 400, refusal.text);
  assert.match(refusal.json.error, /: auth\.js\./);
  // Withholding asked for later, and a new version of an app that does.
  const on = await during(() => s.api('PATCH', `/api/apps/${slug}`, { headers: s.admin, body: { withholdBackend: true } }));
  assert.equal(on.status, 200, on.text);
  const next = await during(() => s.api('POST', `/api/apps/${slug}/versions`, { headers: s.admin, body: { bundleBase64: b64(bundle({ main: 'index.html', backend, version: '2.0.0' }, { ...pages, 'auth.js': '' })) } }));
  assert.equal(next.status, 400, next.text);
  assert.match(next.json.error, /: auth\.js\./);
  assert.deepEqual(s.log, []);
});

test('half a million imports are read in little time and memory', skip, async (t) => {
  // One script of them ended the request at a memory_limit of 128 MB; five of 100,000 took five seconds.
  const s = await fixture(t, { ini: { memory_limit: '128M' } });
  const imports = Array.from({ length: 500_000 }, (_, i) => `import"./m${i}";`).join('').slice(0, 8_000_000);
  const begun = performance.now();
  const refused = await s.publish(bundle({ main: 'index.html', backend }, { 'index.html': '<script src="app.js"></script>', 'app.js': imports, 'm3.js': '', 'm499999.js': '', 'server.js': '' }));
  const took = performance.now() - begun;
  assert.equal(refused.status, 400, refused.text);
  assert.match(refused.json.error, /: m499999\.js\. The app has more script than is read/);
  assert.ok(took < 5000, `${Math.round(took)} ms`);
  assert.deepEqual(s.log, []);
});
