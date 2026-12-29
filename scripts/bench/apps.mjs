#!/usr/bin/env node
/**
 * Measure whole apps in the built site: a ledger with a backend and a SQLite database, reopened,
 * offline, updated with its data, three at once; and two games.
 *
 *   node scripts/bench/apps.mjs [--scenario react-php,vue-ts,...] [--runs N] [--label name]
 *        [--root dist] [--out dir] [--updates N] [--calls N] [--customers N] [--invoices N]
 *        [--games dir] [--headed]
 *
 * Needs the site with its examples (SOFTN_WITH_DEMOS=1 npm run build:site) and Playwright's
 * Chromium (npx playwright install chromium). Every run has a new browser profile on the disk,
 * as a private window keeps nothing there. Each result is checked against totals worked out
 * here; a run that comes to something else stops the measurement.
 *
 * <out>/apps.json has every sample, <out>/apps.md the summary. compare: --against <apps.json>
 * adds the change in the medians. docs/engineering/PERFORMANCE_MEASUREMENT.md says what each
 * figure is.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { LEDGER, buildLedger, ledgerTotals } from './scenarios.mjs';
import { change, machine, stats } from './stats.mjs';
import { repoRoot } from '../lib/paths.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback; };
const count = (name, fallback) => Math.max(1, Math.trunc(Number(flag(name, fallback))) || fallback);
if (args.includes('--help')) {
  console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\*\n|^ \* ?/gm, ''));
  process.exit(0);
}

const SCENARIOS = ['react-php', 'vue-ts', 'reopen-50mb', 'three-apps', 'offline', 'upgrade', 'skybound', 'deep-shift'];
const chosen = flag('--scenario', SCENARIOS.join(',')).split(',').map((s) => s.trim()).filter(Boolean);
for (const name of chosen) if (!SCENARIOS.includes(name)) { console.error(`Unknown scenario "${name}". Known: ${SCENARIOS.join(', ')}`); process.exit(1); }
const options = {
  runs: count('--runs', 3),
  label: flag('--label', 'local'),
  root: path.resolve(flag('--root', path.join(repoRoot, 'dist'))),
  games: path.resolve(flag('--games', path.join(repoRoot, 'examples/game-studio'))),
  size: { ...LEDGER, customers: count('--customers', LEDGER.customers), invoices: count('--invoices', LEDGER.invoices), calls: count('--calls', LEDGER.calls), updates: count('--updates', LEDGER.updates) },
};
const outDir = path.resolve(flag('--out', path.join(here, 'results', options.label)));
const before = flag('--against', '');

// ── The site, and the apps beside it on the same origin ──────────────

async function freePort() {
  const probe = net.createServer();
  await new Promise((resolve, reject) => { probe.once('error', reject); probe.listen(0, '127.0.0.1', resolve); });
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}
const bundles = new Map();
/** The one app that is opened by its address in the directory, whichever version is there now. */
let published = null;

async function startSite() {
  const sitePort = await freePort();
  const site = spawn(process.execPath, [path.join(repoRoot, 'scripts/dev/serve-topology.mjs'), '--root', options.root, '--port', String(sitePort), '--no-publish-limit'], { stdio: ['ignore', 'pipe', 'inherit'] });
  let ended = null;
  site.on('exit', (code) => { ended = code; });
  for (let i = 0; ; i++) {
    if (ended !== null) throw new Error(`The site's server ended (${ended}).`);
    if (await fetch(`http://127.0.0.1:${sitePort}/api/health`).then((r) => r.ok, () => false)) break;
    if (i > 200) throw new Error('The site did not start.');
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://x');
    const bundle = pathname === '/api/apps/bench-ledger/bundle.softn' ? published : bundles.get(pathname);
    if (bundle) {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': bundle.length, 'Cache-Control': 'no-cache', 'Cross-Origin-Resource-Policy': 'same-origin' });
      res.end(bundle);
      return;
    }
    if (pathname === '/api/apps/bench-ledger') { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end('{"ok":false}'); return; }
    const on = http.request({ host: '127.0.0.1', port: sitePort, path: req.url, method: req.method, headers: req.headers }, (answer) => { res.writeHead(answer.statusCode, answer.headers); answer.pipe(res); });
    on.on('error', () => res.destroy());
    req.pipe(on);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { origin: `http://127.0.0.1:${server.address().port}`, stop() { server.closeAllConnections(); server.close(); site.kill(); } };
}

// ── The page, watched ────────────────────────────────────────────────

/** Runs before anything of the page's: what the storage is given, when an app's page says something, and what a key does. */
function watch() {
  const seen = (window.__bench = { puts: [], reports: [], keys: [], long: [] });
  const attach = Element.prototype.attachShadow;
  const roots = (window.__benchRoots = []);
  Element.prototype.attachShadow = function (init) {
    const root = attach.call(this, init);
    roots.push(root);
    let report = '';
    let echo = '';
    new MutationObserver(() => {
      const now = performance.now();
      const said = root.querySelector('#report')?.textContent ?? '';
      if (said && said !== report) { report = said; seen.reports.push({ at: now, text: said }); }
      const typed = root.querySelector('#echo')?.textContent ?? '';
      if (typed !== echo) {
        echo = typed;
        for (const key of seen.keys) if (key.shown === null && typed.length >= key.length) { key.shown = now; requestAnimationFrame(() => { key.drawn = performance.now(); }); }
      }
    }).observe(root, { subtree: true, childList: true, characterData: true });
    return root;
  };
  addEventListener('keydown', (event) => { seen.keys.push({ at: event.timeStamp, length: seen.keys.length + 1, shown: null, drawn: null }); }, true);
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...given) {
    const from = performance.now();
    const request = put.apply(this, given);
    if (this.transaction.db.name !== 'softn-container-sqlite') return request;
    const one = { bytes: given[0]?.bytes?.byteLength ?? given[0]?.length ?? 0, from, copied: performance.now() - from, kept: null };
    seen.puts.push(one);
    this.transaction.addEventListener('complete', () => { one.kept = performance.now(); });
    return request;
  };
  try { new PerformanceObserver((list) => { for (const { duration } of list.getEntries()) seen.long.push(duration); }).observe({ type: 'longtask', buffered: true }); } catch { /* told as unavailable */ }
}

async function profile(run) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'softn-bench-apps-'));
  const context = await chromium.launchPersistentContext(folder, {
    channel: 'chromium',
    headless: !args.includes('--headed'),
    viewport: { width: 1280, height: 800 },
    args: ['--enable-blink-features=ForceEagerMeasureMemory', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : []), '--ignore-gpu-blocklist'],
  });
  try {
    await context.addInitScript(watch);
    return await run(context);
  } finally {
    await context.close();
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

const reports = (page) => page.evaluate(() => window.__bench.reports.map(({ at, text }) => ({ at, ...JSON.parse(text) })));
/** The next thing the app says, after what it had said before. */
async function said(page, step, after = 0, timeout = 900_000) {
  const until = Date.now() + timeout;
  for (;;) {
    const found = (await reports(page)).slice(after);
    const failed = found.find((r) => r.step === 'failed');
    if (failed) throw new Error(failed.error);
    const done = found.find((r) => r.step === step);
    if (done) return done;
    if (Date.now() > until) throw new Error(`The app did not come to "${step}": ${await page.locator('body').innerText()}`);
    await page.waitForTimeout(step === 'ready' ? 50 : 100);
  }
}
async function press(page, id) {
  const at = await page.evaluate((sel) => {
    for (const root of window.__benchRoots) {
      const el = root.querySelector(sel);
      if (el) { const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }
    }
    return null;
  }, `#${id}`);
  if (!at) throw new Error(`There is no #${id} on the page.`);
  await page.mouse.click(at.x, at.y);
}
async function step(page, id) {
  const already = (await reports(page)).length;
  await press(page, id);
  return (await said(page, id, already)).result;
}
async function open(page, url) {
  await page.goto(url);
  return (await said(page, 'ready')).at;
}
const puts = async (page) => (await page.evaluate(() => window.__bench.puts)).filter(({ bytes }) => bytes > 0);
/** Everything the page and its Workers hold. Null where the browser does not say. */
const memory = (page) => page.evaluate(async () => {
  if (!window.crossOriginIsolated || !performance.measureUserAgentSpecificMemory) return null;
  return (await performance.measureUserAgentSpecificMemory()).bytes / 1024 ** 2;
}).catch(() => null);
function held(found, expected, what) {
  for (const [key, value] of Object.entries(expected)) {
    if (Number(found[key] ?? 0) !== value) throw new Error(`${what}: ${key} is ${found[key]}, not ${value}.`);
  }
}

/** The time the app's Workers were at work, by thread, from a trace of what `run` does. */
async function workerTime(context, page, run) {
  const cdp = await context.newCDPSession(page);
  const events = [];
  cdp.on('Tracing.dataCollected', ({ value }) => events.push(...value));
  try {
    await cdp.send('Tracing.start', { traceConfig: { includedCategories: ['toplevel', 'disabled-by-default-lighthouse', '__metadata'], excludedCategories: ['*'] } });
  } catch {
    await run();
    return null;
  }
  await run();
  const done = new Promise((resolve) => cdp.once('Tracing.tracingComplete', resolve));
  await cdp.send('Tracing.end');
  await done;
  await cdp.detach();
  const workers = new Set(events.filter((e) => e.name === 'thread_name' && /DedicatedWorker/.test(e.args?.name ?? '')).map((e) => `${e.pid}:${e.tid}`));
  if (workers.size === 0) return null;
  return events.filter((e) => /RunTask$/.test(e.name) && e.ph === 'X' && workers.has(`${e.pid}:${e.tid}`)).reduce((sum, e) => sum + (e.dur ?? 0), 0) / 1000;
}

// ── The scenarios ────────────────────────────────────────────────────

const results = {};
const add = (scenario, metric, unit, values) => {
  const one = ((results[scenario] ??= { metrics: {}, notes: [], runs: 0 }).metrics[metric] ??= { unit, samples: [] });
  for (const value of [values].flat()) if (typeof value === 'number' && Number.isFinite(value)) one.samples.push(Math.round(value * 100) / 100);
};
const note = (scenario, text) => { const { notes } = (results[scenario] ??= { metrics: {}, notes: [], runs: 0 }); if (!notes.includes(text)) notes.push(text); };
const serve = (name, bundle) => { bundles.set(`/bench/${name}.softn`, bundle); return `/web/?open=${encodeURIComponent(`/bench/${name}.softn`)}&embed=1`; };

async function storageOf(page, scenario, what, from) {
  const all = (await puts(page)).slice(from);
  if (all.length === 0) return;
  add(scenario, `${what}: bytes given to the storage`, 'MB', all.reduce((sum, { bytes }) => sum + bytes, 0) / 1024 ** 2);
  add(scenario, `${what}: one image`, 'MB', all.map(({ bytes }) => bytes / 1024 ** 2));
  add(scenario, `${what}: storage, from given to kept`, 'ms', all.filter(({ kept }) => kept !== null).map(({ from: at, kept }) => kept - at));
}

async function ledger(origin, kind) {
  const { size } = options;
  const url = origin + serve(kind, buildLedger(kind, size));
  await profile(async (context) => {
    const page = context.pages()[0] ?? (await context.newPage());
    add(kind, 'Cold open, empty', 'ms', await open(page, url));
    const seeded = await step(page, 'seed');
    add(kind, 'Filling: one request of 2,000 rows', 'ms', [...seeded.customers, ...seeded.invoices]);
    add(kind, 'Filling: all of it', 'ms', [...seeded.customers, ...seeded.invoices].reduce((a, b) => a + b, 0));
    held(await step(page, 'summary'), ledgerTotals(size), `${kind}, filled`);
    await page.evaluate(() => { window.__bench.long.length = 0; });

    add(kind, 'Request, one invoice', 'ms', await step(page, 'calls'));
    await press(page, 'note');
    await page.evaluate(() => { window.__bench.keys.length = 0; });
    for (const letter of 'the quick brown fox jumps over the lazy dog') { await page.keyboard.press(letter === ' ' ? 'Space' : letter); await page.waitForTimeout(40); }
    await page.waitForFunction(() => window.__bench.keys.length > 0 && window.__bench.keys.every(({ drawn }) => drawn !== null), undefined, { timeout: 20_000 });
    add(kind, 'A key, until its letter is drawn', 'ms', (await page.evaluate(() => window.__bench.keys)).map(({ at, drawn }) => drawn - at));

    let from = (await puts(page)).length;
    add(kind, 'Update, until it is saved', 'ms', await step(page, 'updates'));
    await storageOf(page, kind, `${size.updates.toLocaleString('en')} updates`, from);
    from = (await puts(page)).length;
    add(kind, `${size.updates.toLocaleString('en')} updates in one request, until they are saved`, 'ms', await step(page, 'batch'));
    await storageOf(page, kind, 'The same in one request', from);
    add(kind, 'Longest task of the page while it worked', 'ms', await page.evaluate(() => Math.max(0, ...window.__bench.long)));
    const mb = await memory(page);
    if (mb === null) note(kind, 'Memory: the browser does not say.');
    else add(kind, 'Memory of the page and its Workers', 'MB', mb);

    // Again, in the same profile: what was said to be saved, and nothing else.
    add(kind, 'Warm open, with the data', 'ms', await open(page, url));
    held(await step(page, 'summary'), ledgerTotals(size, size.updates * 2), `${kind}, reopened`);
    const busy = await workerTime(context, page, () => step(page, 'batch'));
    if (busy === null) note(kind, 'Worker time: the browser gave no trace of its Workers.');
    else add(kind, 'Worker time of one request with every update', 'ms', busy);
  });
}

async function reopen50(origin) {
  const name = 'reopen-50mb';
  // 60 KB or so a paper.
  const size = { ...options.size, customers: 10, invoices: 1_000, papers: 840 };
  const url = origin + serve(name, buildLedger('vue-ts', size, { name: 'Ledger with papers' }));
  await profile(async (context) => {
    const page = context.pages()[0] ?? (await context.newPage());
    await open(page, url);
    await step(page, 'seed');
    await step(page, 'papers');
    const from = (await puts(page)).length;
    add(name, 'One update, until it is saved', 'ms', await step(page, 'batch'));
    await storageOf(page, name, 'One update', from);
    add(name, 'Warm open', 'ms', await open(page, url));
    held(await step(page, 'summary'), ledgerTotals(size, Math.min(size.updates, size.invoices)), name);
    const mb = await memory(page);
    if (mb !== null) add(name, 'Memory of the page and its Workers', 'MB', mb);
  });
}

async function threeApps(origin) {
  const name = 'three-apps';
  const size = { ...options.size, customers: 1_000, invoices: 20_000, updates: 100 };
  const kinds = ['react-php', 'vue-ts', 'react-php'];
  const urls = kinds.map((kind, n) => origin + serve(`${name}-${n}`, buildLedger(kind, size, { name: `Ledger ${n + 1}` })));
  await profile(async (context) => {
    const pages = await Promise.all(urls.map(() => context.newPage()));
    add(name, 'Open, three at once', 'ms', await Promise.all(pages.map((page, n) => open(page, urls[n]))));
    await Promise.all(pages.map((page) => step(page, 'seed')));
    add(name, 'Update, until it is saved, three at once', 'ms', (await Promise.all(pages.map((page) => step(page, 'updates')))).flat());
    await Promise.all(pages.map(async (page, n) => { await open(page, urls[n]); held(await step(page, 'summary'), ledgerTotals(size, size.updates), `${name}, app ${n + 1}`); }));
    note(name, 'In three browser tabs, each with an app of its own: React with PHP twice, Vue with TypeScript once.');
  });
}

async function offline(origin) {
  const name = 'offline';
  const size = { ...options.size, updates: 10 };
  const url = `${origin}/web/app/bench-ledger`;
  published = buildLedger('react-php', size, { name: 'Ledger offline' });
  await profile(async (context) => {
    const page = context.pages()[0] ?? (await context.newPage());
    await open(page, url);
    await step(page, 'seed');
    await step(page, 'updates');
    // Home, with the app still open: what it needs without a connection is being fetched.
    await page.locator('.softn-frame-home').click();
    await page.locator('.softn-launcher-offline[data-state="ready"]').first().waitFor({ timeout: 120_000 });
    await page.waitForFunction(() => navigator.serviceWorker?.controller, undefined, { timeout: 60_000 });
    await context.setOffline(true);
    add(name, 'Open without a connection, with the data', 'ms', await open(page, url));
    held(await step(page, 'summary'), ledgerTotals(size, size.updates), name);
  });
}

async function upgrade(origin) {
  const name = 'upgrade';
  const size = { ...options.size, updates: 10 };
  const url = `${origin}/web/app/bench-ledger`;
  published = buildLedger('react-php', size, { name: 'Ledger upgraded' });
  await profile(async (context) => {
    const page = context.pages()[0] ?? (await context.newPage());
    await open(page, url);
    await step(page, 'seed');
    await step(page, 'updates');
    published = buildLedger('react-php', size, { name: 'Ledger upgraded', next: true });
    await page.goto(url);
    const go = page.getByRole('button', { name: 'Continue with my data', exact: true });
    await go.waitFor({ timeout: 60_000 });
    const from = await page.evaluate(() => performance.now());
    await go.click();
    add(name, 'From "Continue with my data" to the new version with all of it', 'ms', (await said(page, 'ready')).at - from);
    held(await step(page, 'summary'), ledgerTotals(size, size.updates), name);
  });
}

async function game(origin, name, file) {
  const where = path.join(options.games, file);
  if (!fs.existsSync(where)) { note(name, `Not measured: ${path.basename(file)} is not built here (examples/game-studio, npm run pack there, or --games).`); return; }
  const url = origin + serve(name, fs.readFileSync(where));
  await profile(async (context) => {
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(url);
    const canvas = () => page.waitForFunction(() => {
      const all = [...document.querySelectorAll('canvas'), ...(window.__benchRoots ?? []).flatMap((root) => [...root.querySelectorAll('canvas')])];
      return all.some((c) => c.width > 300 && c.getBoundingClientRect().width > 300) ? performance.now() : 0;
    }, undefined, { timeout: 120_000 }).then((h) => h.jsonValue());
    add(name, 'Cold open, until it has a picture to draw in', 'ms', await canvas());
    await page.waitForTimeout(8_000);
    const frames = await page.evaluate(() => new Promise((resolve) => {
      const at = [];
      const next = (now) => { at.push(now); if (now - at[0] < 10_000) requestAnimationFrame(next); else resolve(at.slice(1).map((t, i) => t - at[i])); };
      requestAnimationFrame(next);
    }));
    add(name, 'Time between frames, title screen', 'ms', frames);
    const mb = await memory(page);
    if (mb !== null) add(name, 'Memory of the page and its Workers', 'MB', mb);
    await page.goto(url);
    add(name, 'Warm open, until it has a picture to draw in', 'ms', await canvas());
    note(name, 'Frames are the page’s, at its title screen, with nobody playing. A frame the game did not finish in time shows as a longer one.');
  });
}

const RUN = {
  'react-php': (origin) => ledger(origin, 'react-php'),
  'vue-ts': (origin) => ledger(origin, 'vue-ts'),
  'reopen-50mb': reopen50,
  'three-apps': threeApps,
  offline,
  upgrade,
  skybound: (origin) => game(origin, 'skybound', 'skybound/dist/Skybound.softn'),
  'deep-shift': (origin) => game(origin, 'deep-shift', 'deep-shift/dist/DeepShift.softn'),
};
const TITLES = {
  'react-php': 'React with PHP and XDB', 'vue-ts': 'Vue with TypeScript and XDB', 'reopen-50mb': 'A 50 MB database', 'three-apps': 'Three apps at once',
  offline: 'Reopened without a connection', upgrade: 'Updated with its data', skybound: 'Skybound', 'deep-shift': 'Deep Shift',
};

// ── What it came to ──────────────────────────────────────────────────

const show = (n) => (n === null || n === undefined ? '-' : n >= 100 ? Math.round(n).toLocaleString('en') : String(Math.round(n * 10) / 10));
function markdown(report, earlier) {
  const { environment: env, scenarios } = report;
  const lines = [
    `# Apps: ${report.label}`, '',
    `${env.browser}, ${env.headless ? 'headless' : 'with a window'}. ${env.gpu ?? 'No graphics chip named'}. ${env.cpu}, ${env.cores} cores, ${env.memoryGb} GB, ${env.os}. SoftN ${env.package}, ${env.git.branch}@${env.git.revision}${env.git.dirty ? ' with changes' : ''}. ZIPP ${env.zipp}, XDB ${env.xdb}.`, '',
    `${env.size.customers.toLocaleString('en')} customers and ${env.size.invoices.toLocaleString('en')} invoices. p90 and p95 by nearest rank. "few" marks a figure of fewer than 20 samples, where p90 and p95 are one of the slowest. So few show a change only when all of them are on one side of all the earlier ones.`, '',
  ];
  for (const [name, { metrics, notes }] of Object.entries(scenarios)) {
    lines.push(`## ${TITLES[name]}`, '');
    if (Object.keys(metrics).length > 0) {
      lines.push(`| Measure | Median | p90 | p95 | Samples |${earlier ? ' Before | Change |' : ''}`, `|---|---:|---:|---:|---:|${earlier ? '---:|---:|' : ''}`);
      for (const [metric, { unit, summary: s }] of Object.entries(metrics)) {
        const old = earlier?.scenarios[name]?.metrics[metric]?.summary;
        lines.push(`| ${metric} | ${show(s.median)} ${unit} | ${show(s.p90)} | ${show(s.p95)} | ${s.n}${s.few ? ' (few)' : ''} |${earlier ? ` ${show(old?.median)} | ${change(old, s) || '-'} |` : ''}`);
      }
      lines.push('');
    }
    for (const text of notes) lines.push(text, '');
  }
  return lines.join('\n');
}

const versionOf = (file, pattern) => { try { return pattern.exec(fs.readFileSync(path.join(repoRoot, file), 'utf8'))?.[1] ?? null; } catch { return null; } };
async function environment(origin) {
  return profile(async (context) => {
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(`${origin}/robots.txt`);
    const said = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const info = gl?.getExtension('WEBGL_debug_renderer_info');
      return { agent: navigator.userAgent, gpu: gl && info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : null };
    });
    return {
      ...machine(),
      browser: `Chromium ${/Chrome\/([\d.]+)/.exec(said.agent)?.[1] ?? ''}`,
      headless: !args.includes('--headed'),
      gpu: said.gpu,
      zipp: versionOf('apps/softn-host-rust/Cargo.toml', /zipp-vm[^\n]*tag\s*=\s*"v([\d.]+)"/),
      xdb: versionOf('packages/@softn/container/scripts/xdb-release.mjs', /DEFAULT_XDB_RELEASE = 'v([\d.]+)'/),
      size: options.size,
      builtAt: fs.statSync(path.join(options.root, 'web/index.html')).mtime.toISOString(),
      measuredAt: new Date().toISOString(),
    };
  });
}

const site = await startSite();
try {
  const env = await environment(site.origin);
  for (const name of chosen) {
    for (let run = 1; run <= options.runs; run++) {
      const from = Date.now();
      await RUN[name](site.origin);
      results[name].runs = run;
      console.log(`${name} ${run}/${options.runs}  ${Math.round((Date.now() - from) / 1000)} s`);
      if (Object.keys(results[name].metrics).length === 0) break;
    }
  }
  for (const { metrics } of Object.values(results)) for (const one of Object.values(metrics)) one.summary = stats(one.samples);
  const report = { label: options.label, environment: env, scenarios: results };
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'apps.json'), `${JSON.stringify(report, null, 1)}\n`);
  const text = markdown(report, before ? JSON.parse(fs.readFileSync(path.resolve(before), 'utf8')) : null);
  fs.writeFileSync(path.join(outDir, 'apps.md'), text);
  console.log(`\n${text}\n${path.join(outDir, 'apps.md')}`);
} finally {
  site.stop();
}
