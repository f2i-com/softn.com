/**
 * What each step of keeping a SQLite database in the browser costs, by itself: the change, the
 * image, its digest, the copy kept to recover from, the way from the Worker to the page, and the
 * storage. In a real browser, with the XDB the container ships.
 *
 *   node scripts/bench/persistence.mjs [--sizes 1,5,50] [--samples N] [--browser chromium|firefox|webkit]
 *        [--label name] [--out dir]
 *
 * Needs the container built (npm run build -w @softn/container) and Playwright's browser. The
 * profile is on the disk, as a private window keeps nothing there. <out>/persistence.json has
 * every sample, <out>/persistence.md the summary.
 *
 * The rows for OPFS (a file of the page's own, written from a Worker) are there to weigh it:
 * SoftN does not store databases in it. "Changed pages only" writes pages at places picked here,
 * because XDB has no call that says which pages a statement changed.
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';
import * as playwright from 'playwright';
import { repoRoot } from '../lib/paths.mjs';
import { readXdbSource } from '../../packages/@softn/container/scripts/xdb-release.mjs';
import { machine, stats } from './stats.mjs';

const args = process.argv.slice(2);
if (args.includes('--help')) {
  const text = fs.readFileSync(new URL(import.meta.url), 'utf8');
  console.log(text.slice(text.indexOf('/**') + 3, text.indexOf('*/')).replace(/^ \* ?/gm, ''));
  process.exit(0);
}
const flag = (name, otherwise) => (args.includes(name) ? args[args.indexOf(name) + 1] : otherwise);
const sizes = flag('--sizes', '1,5,50').split(',').map(Number);
const samples = Number(flag('--samples', '30'));
const browserName = flag('--browser', 'chromium');
const label = flag('--label', 'local');
const outDir = path.resolve(flag('--out', path.join(repoRoot, 'scripts/bench/results', label)));
if (sizes.some((mb) => !(mb > 0 && mb <= 200)) || !(samples > 0) || !playwright[browserName]) {
  console.error('Sizes are in MB, up to 200; samples a number above nothing; the browser one of Playwright\'s.');
  process.exit(1);
}

/** Orders of a shop, the same ones every time, up to about `mb` MB. */
function seeded(dir, mb) {
  const file = path.join(dir, `${mb}.db`);
  const db = new DatabaseSync(file);
  db.exec('PRAGMA page_size = 4096; PRAGMA synchronous = OFF; CREATE TABLE orders (id INTEGER PRIMARY KEY, customer TEXT, note TEXT, total REAL); CREATE INDEX by_customer ON orders (customer); BEGIN');
  const add = db.prepare('INSERT INTO orders (customer, note, total) VALUES (?, ?, ?)');
  const rows = Math.round(mb * 1e6 / 262);
  for (let i = 0; i < rows; i++) add.run(`Customer ${(i * 7919) % 10007}`, `${'note '.repeat(36)}${i}`, (i * 37) % 9973);
  db.exec('COMMIT');
  db.close();
  return { bytes: fs.readFileSync(file), rows };
}

/** In the Worker: the database, and what happens to its image before the page has it. */
const WORKER = `
import init, { WasmConnection } from '/xdb.js';
import { sha256 } from '/sha256.js';
let conn, rows, seq = 0, files;
const time = (into, name, run) => { const from = performance.now(); const out = run(); into[name] = performance.now() - from; return out; };
onmessage = async ({ data }) => {
  if (data.open) {
    await init({ module_or_path: '/xdb.wasm' });
    conn = new WasmConnection(new Uint8Array(data.open), null, null, 4096, 0n, 0n, 0n);
    rows = data.rows;
    postMessage({ ready: true });
    return;
  }
  const took = {};
  time(took, 'change', () => conn.execute_json('UPDATE orders SET total = total + 1 WHERE id = ?', JSON.stringify([1 + (++seq * 7919) % rows])));
  const bytes = time(took, 'export', () => conn.export_bytes());
  time(took, 'digest in JavaScript', () => sha256(bytes));
  time(took, 'recovery copy', () => bytes.slice());
  try {
    // The same handle throughout, as a database would be held open.
    files ??= await (await (await navigator.storage.getDirectory()).getFileHandle('image.db', { create: true })).createSyncAccessHandle();
    time(took, 'OPFS, whole image', () => { files.write(bytes, { at: 0 }); files.truncate(bytes.length); files.flush(); });
    time(took, 'OPFS, changed pages only', () => {
      for (let i = 0; i < 8; i++) files.write(bytes.subarray(0, 4096), { at: 4096 * ((seq * 31 + i * 97) % (bytes.length >> 12)) });
      files.flush();
    });
  } catch (error) { took.opfs = String(error); }
  postMessage({ took, bytes, sent: performance.timeOrigin + performance.now() }, [bytes.buffer]);
};`;

/** In the page: what it takes to be kept, once it is there. */
async function measure({ url, rows, samples }) {
  const worker = new Worker('/worker.js', { type: 'module' });
  const next = () => new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => resolve({ data, at: performance.timeOrigin + performance.now() });
    worker.onerror = (event) => reject(new Error(event.message || 'the Worker did not start'));
  });
  const image = await (await fetch(url)).arrayBuffer();
  let answer = next();
  worker.postMessage({ open: image, rows }, [image]);
  await answer;
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(`images ${url}`, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('blobs');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const during = (durability, work) => new Promise((resolve, reject) => {
    const from = performance.now();
    const tx = db.transaction('blobs', 'readwrite', { durability });
    work(tx.objectStore('blobs'));
    tx.oncomplete = () => resolve(performance.now() - from);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
  const all = [];
  let size = 0;
  let opfs = null;
  // The first few are the engine and the storage warming up, and are not counted.
  for (let i = -3; i < samples; i++) {
    answer = next();
    worker.postMessage({});
    const { data: { took, bytes, sent }, at } = await answer;
    size = bytes.byteLength;
    if (took.opfs) { opfs = took.opfs; delete took.opfs; }
    took['to the page'] = Math.max(0, at - sent);
    const from = performance.now();
    if (globalThis.crypto?.subtle) await crypto.subtle.digest('SHA-256', bytes);
    took['digest by the browser'] = performance.now() - from;
    const record = { revision: i, checksum: 'x'.repeat(64), bytes };
    took['IndexedDB, relaxed'] = await during('relaxed', (store) => store.put(record, 'k'));
    took['IndexedDB, strict'] = await during('strict', (store) => store.put(record, 'k'));
    took['IndexedDB, strict, old image read first'] = await during('strict', (store) => { store.get('k').onsuccess = () => store.put(record, 'k'); });
    if (i >= 0) all.push(took);
  }
  worker.terminate();
  db.close();
  return { size, opfs, samples: all };
}

/** In a page of several: `count` images put one after another, while the others do the same in the same store. */
async function together({ bytes, count, durability, key }) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('images together', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('blobs');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const image = new Uint8Array(bytes);
  const took = [];
  for (let i = 0; i < count; i++) {
    image[i % bytes] = i;
    const from = performance.now();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('blobs', 'readwrite', { durability });
      tx.objectStore('blobs').put({ revision: i, bytes: image }, key);
      tx.oncomplete = resolve;
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
    took.push(performance.now() - from);
  }
  db.close();
  return took;
}
const TABS = 3;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'softn-bench-persistence-'));
const engines = path.join(repoRoot, 'packages/@softn/container/dist/runtime/engines');
const files = new Map();
let browser = null;
const server = http.createServer((req, res) => {
  const file = files.get(req.url);
  const type = /\.js$/.test(req.url) ? 'text/javascript' : /\.wasm$/.test(req.url) ? 'application/wasm' : req.url === '/' ? 'text/html' : 'application/octet-stream';
  res.writeHead(file ? 200 : 404, { 'Content-Type': type, 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' });
  res.end(file);
});
try {
  const digest = await build({ entryPoints: [path.join(repoRoot, 'packages/@softn/bundle-format/src/sha256.ts')], bundle: true, format: 'esm', minify: true, write: false });
  files.set('/', '<!doctype html><title>Keeping a database</title>');
  files.set('/worker.js', WORKER);
  files.set('/sha256.js', Buffer.from(digest.outputFiles[0].contents));
  files.set('/xdb.js', fs.readFileSync(path.join(engines, 'xdb-wasm.glue.js')));
  files.set('/xdb.wasm', fs.readFileSync(path.join(engines, 'xdb-wasm.wasm')));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  browser = await playwright[browserName].launchPersistentContext(path.join(dir, 'profile'), { headless: true });
  const environment = { ...machine(), browser: `${browserName} ${browser.browser()?.version() ?? ''}`.trim(), headless: true, xdb: readXdbSource({ release: false }).version ?? 'local', measuredAt: new Date().toISOString() };
  const databases = [];
  for (const mb of sizes) {
    const { bytes, rows } = seeded(dir, mb);
    files.set(`/${mb}.db`, bytes);
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    environment.browserVersion ??= await page.evaluate(() => navigator.userAgent.replace(/.*?((?:Chrome|Firefox|Version)\/[\d.]+).*/, '$1'));
    const found = await page.evaluate(measure, { url: `/${mb}.db`, rows, samples });
    await page.close();
    const steps = {};
    for (const name of new Set(found.samples.flatMap((one) => Object.keys(one)))) {
      const values = found.samples.map((one) => one[name]).filter((value) => value !== undefined);
      steps[name] = { unit: 'ms', samples: values, summary: stats(values) };
    }
    databases.push({ bytes: found.size, rows, ...(found.opfs ? { opfsUnavailable: found.opfs } : {}), steps });
    console.log(`${(found.size / 1e6).toFixed(1)} MB: ${Object.entries(steps).map(([name, { summary }]) => `${name} ${summary.median.toFixed(1)}`).join(', ')}`);
  }
  // Turn and turn about, a few at a time: whatever else the computer does meanwhile, both have it.
  const tabs = await Promise.all(Array.from({ length: TABS }, () => browser.newPage()));
  for (const tab of tabs) await tab.goto(`http://127.0.0.1:${server.address().port}/`);
  for (const database of databases) {
    const names = { relaxed: `IndexedDB, relaxed, ${TABS} tabs at once`, strict: `IndexedDB, strict, ${TABS} tabs at once` };
    const found = { relaxed: [], strict: [] };
    for (let turn = 0; turn < Math.ceil(samples / 5); turn++) {
      for (const durability of turn % 2 ? ['strict', 'relaxed'] : ['relaxed', 'strict']) {
        const took = await Promise.all(tabs.map((tab, index) => tab.evaluate(together, { bytes: database.bytes, count: 5, durability, key: `tab ${index}` })));
        // The first turn is the storage warming up.
        if (turn > 0) found[durability].push(...took.flat());
      }
    }
    for (const [durability, values] of Object.entries(found)) if (values.length > 0) database.steps[names[durability]] = { unit: 'ms', samples: values, summary: stats(values) };
    console.log(`${(database.bytes / 1e6).toFixed(1)} MB, ${TABS} tabs: relaxed ${stats(found.relaxed)?.median.toFixed(1)}, strict ${stats(found.strict)?.median.toFixed(1)}`);
  }
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'persistence.json'), `${JSON.stringify({ label, environment, databases }, null, 1)}\n`);
  const names = [...new Set(databases.flatMap(({ steps }) => Object.keys(steps)))];
  const cell = (step) => (step ? `${step.summary.median.toFixed(1)} (${step.summary.p90.toFixed(1)} / ${step.summary.p95.toFixed(1)})` : 'not available');
  fs.writeFileSync(path.join(outDir, 'persistence.md'), [
    `# What keeping a database costs, step by step: ${label}`,
    '',
    `${environment.browser} ${environment.browserVersion ?? ''} (headless), XDB ${environment.xdb}, ${environment.cpu}, ${environment.os}, SoftN ${environment.package} at ${environment.git.revision}${environment.git.dirty ? ' with changes' : ''}, ${environment.measuredAt}.`,
    '',
    `Milliseconds: median (p90 / p95), ${samples} samples of each, and more of those with several tabs${samples < 20 ? ', too few for the p90 and p95 to say much' : ''}. One row is changed before each.`,
    '',
    `| Step | ${databases.map(({ bytes }) => `${(bytes / 1e6).toFixed(1)} MB`).join(' | ')} |`,
    `|---|${databases.map(() => '---:|').join('')}`,
    ...names.map((name) => `| ${name} | ${databases.map(({ steps }) => cell(steps[name])).join(' | ')} |`),
    '',
    'The bytes are of the image, which is what the storage is handed each time. What reaches the disk is the browser\'s own affair and is not measured.',
    'OPFS is not used by SoftN. "Changed pages only" writes eight pages of 4 KB picked here: XDB does not say which pages a statement changed.',
    '',
  ].join('\n'));
  console.log(`wrote ${path.relative(repoRoot, outDir)}`);
} finally {
  await browser?.close();
  server.close();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
