/** How the measurements are summed up, and the page made of them. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { writeBenchmarksPage } from './page.mjs';
import { change, machine, quantile, stats } from './stats.mjs';

const upTo = (n, by = 1) => Array.from({ length: n }, (_, i) => (i + 1) * by);

test('a quantile is a sample that happened', () => {
  assert.deepEqual([0.5, 0.9, 0.95].map((q) => quantile(upTo(100), q)), [50, 90, 95]);
  assert.deepEqual([0.5, 0.9].map((q) => quantile([3, 1, 2], q)), [2, 3]);
  assert.equal(quantile([null, NaN, undefined], 0.5), null);
  assert.deepEqual(stats([4, 'no', 2]), { median: 2, p90: 4, p95: 4, min: 2, max: 4, n: 2, few: true });
  assert.equal(stats([]), null);
  assert.deepEqual([stats(upTo(19)).few, stats(upTo(20)).few], [true, false]);
});

test('a change is said when the samples show one', () => {
  assert.equal(change(stats(upTo(100)), stats(upTo(100, 1.5))), '+50%');
  assert.equal(change(stats(upTo(100)), stats(upTo(100, 0.5))), '−50%');
  assert.equal(change(stats(upTo(100, 100)), stats(upTo(100, 101))), 'same');
  // Three runs, one of them slow: a median 80% up, and nothing learnt.
  assert.equal(change(stats([869, 929, 2938]), stats([850, 1687, 2729])), 'not clear');
  assert.equal(change(stats([400, 411, 420]), stats([150, 157, 198])), '−62%');
  assert.deepEqual([change(null, stats([1])), change(stats([1]), null), change(stats([0]), stats([1]))], ['', '', '']);
});

test('what is said of the computer names nobody', () => {
  const said = JSON.stringify(machine());
  for (const secret of [os.userInfo().username, os.hostname(), os.homedir()]) assert.ok(!said.toLowerCase().includes(secret.toLowerCase()), secret);
});

test('the page has the figures, how they were come by, and every sample to download', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'softn-bench-page-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const environment = { ...machine(), browser: 'Chromium <1>', headless: true, xdb: '0.1.8', zipp: '0.0.57', measuredAt: '2026-12-29T00:00:00Z' };
  const folder = (label, more) => {
    fs.mkdirSync(path.join(dir, label));
    for (const [file, data] of Object.entries(more)) fs.writeFileSync(path.join(dir, label, file), JSON.stringify({ label, environment, ...data }));
    return path.join(dir, label);
  };
  const metric = (values) => ({ unit: 'ms', samples: values, summary: stats(values) });
  const before = folder('before', { 'apps.json': { scenarios: { 'react-php': { metrics: { 'Update, until it is saved': metric(upTo(100)) }, notes: [] } } } });
  const after = folder('after', {
    'apps.json': { scenarios: { 'react-php': { metrics: { 'Update, until it is saved': metric(upTo(100, 0.5)), Memory: { unit: 'MB', samples: [], summary: null } }, notes: ['Two & more'] } } },
    'persistence.json': { databases: [{ bytes: 5e6, steps: { export: metric([1, 2, 3]) } }] },
  });
  const out = path.join(dir, 'out');
  writeBenchmarksPage([before, after], out);
  const page = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  assert.match(page, /<th scope="row">Update, until it is saved<\/th><td>50\.0 ms<\/td><td>25\.0 ms<\/td><td>−50%<\/td><td>45\.0 \/ 47\.5<\/td><td>100<\/td>/);
  assert.match(page, /<th scope="row">Memory<\/th><td>not measured<\/td><td>not measured<\/td>/);
  assert.match(page, /5\.0 MB, step by step/);
  assert.match(page, /Two &amp; more/);
  assert.match(page, /Chromium &lt;1&gt;/);
  assert.match(page, /content="noindex, nofollow"/);
  for (const [, file] of page.matchAll(/href="([^"]+)" download/g)) assert.ok(JSON.parse(fs.readFileSync(path.join(out, file), 'utf8')).environment, file);
  assert.deepEqual(fs.readdirSync(out).sort(), ['after-apps.json', 'after-persistence.json', 'before-apps.json', 'index.html']);
  assert.throws(() => writeBenchmarksPage([before, before], out), /same name/);
  assert.throws(() => writeBenchmarksPage([dir], out), /no measurement/);
});
