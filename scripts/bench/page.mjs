/**
 * The local page about what apps cost: how it was measured, the figures, and every sample to
 * download. It goes into a built site as /benchmarks/, and only when this is run: no build makes
 * it, nothing links to it and it asks search engines to leave it be. Putting it on a public site
 * is for whoever maintains that.
 *
 *   node scripts/bench/page.mjs --results <folder>[,<folder>...] [--out dist/benchmarks]
 *
 * A folder is one measurement's (scripts/bench/results/<label>): apps.json, persistence.json or
 * both. With several, the first is what the others are compared with. See it with
 * node scripts/dev/serve-topology.mjs, at /benchmarks/.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { repoRoot } from '../lib/paths.mjs';
import { change } from './stats.mjs';

const html = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const number = (value) => (Math.abs(value) >= 1000 ? Math.round(value).toLocaleString('en') : value.toFixed(value >= 100 ? 0 : 1));
const said = (summary, unit) => (summary ? `${number(summary.median)} ${html(unit)}` : 'not measured');

function table(name, runs, pick, notes = []) {
  const measures = [...new Set(runs.flatMap((run) => Object.keys(pick(run) ?? {})))];
  if (measures.length === 0) return '';
  const of = (run, measure) => pick(run)?.[measure];
  const rows = measures.map((measure) => {
    const first = of(runs[0], measure);
    const last = of(runs.at(-1), measure);
    const newest = last ?? first;
    return `<tr><th scope="row">${html(measure)}</th>${runs.map((run) => {
      const found = of(run, measure);
      return `<td>${said(found?.summary, found?.unit ?? '')}</td>`;
    }).join('')}${runs.length > 1 ? `<td>${change(first?.summary, last?.summary)}</td>` : ''}<td>${newest.summary ? `${number(newest.summary.p90)} / ${number(newest.summary.p95)}` : ''}</td><td>${newest.summary?.n ?? 0}${newest.summary?.few ? ' <abbr title="Fewer than 20 samples: the p90 and p95 are one of the slowest">few</abbr>' : ''}</td></tr>`;
  });
  return `<section><h2>${html(name)}</h2>${notes.map((note) => `<p>${html(note)}</p>`).join('')}<div class="wide" tabindex="0" role="region" aria-label="${html(name)}"><table>
<thead><tr><th scope="col">Measure</th>${runs.map((run) => `<th scope="col">${html(run.label)}, median</th>`).join('')}${runs.length > 1 ? '<th scope="col">Change</th>' : ''}<th scope="col">p90 / p95</th><th scope="col">Samples</th></tr></thead>
<tbody>${rows.join('\n')}</tbody></table></div></section>`;
}

/** The page. `runs` are `{ label, apps?, persistence?, files }`, the first what the rest are held against. */
export function benchmarksPage(runs, tokens) {
  const scenarios = [...new Set(runs.flatMap((run) => Object.keys(run.apps?.scenarios ?? {})))];
  const sizes = [...new Set(runs.flatMap((run) => (run.persistence?.databases ?? []).map(({ bytes }) => bytes)))];
  const apps = runs.filter((run) => run.apps);
  const kept = runs.filter((run) => run.persistence);
  const where = (run) => {
    const { environment: e } = run.apps ?? run.persistence;
    return `<tr><th scope="row">${html(run.label)}</th><td>${html(`SoftN ${e.package} at ${e.git.revision}${e.git.dirty ? ', with changes not committed' : ''}`)}</td><td>${html(`${e.zipp ? `ZIPP ${e.zipp}, ` : ''}XDB ${e.xdb}`)}</td><td>${html(e.browser)}${e.headless ? ', headless' : ''}</td><td>${html(`${e.cpu}, ${e.memoryGb} GB, ${e.os}`)}</td><td>${html(e.gpu ?? 'not asked')}</td><td>${html(e.measuredAt.slice(0, 10))}</td></tr>`;
  };
  const titles = { 'react-php': 'React with PHP and XDB', 'vue-ts': 'Vue with TypeScript and XDB', 'reopen-50mb': 'A 50 MB database', 'three-apps': 'Three apps at once', offline: 'Opened with the network gone', upgrade: 'An update, with the data', skybound: 'Skybound, a game', 'deep-shift': 'Deep Shift, a game' };
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>What apps cost | SoftN</title>
<meta name="robots" content="noindex, nofollow"><meta name="color-scheme" content="dark light">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<script>(function(){var t='dark';try{var s=localStorage.getItem('softn.site.theme');if(s==='light'||s==='dark')t=s;else if(matchMedia('(prefers-color-scheme: light)').matches)t='light';}catch(e){}document.documentElement.setAttribute('data-theme',t);})();</script>
<style>
${tokens}
body { margin: 0; background: var(--ink); color: var(--paper); font: 1rem/1.6 var(--body); }
main { max-width: 68rem; margin: 0 auto; padding: 3rem var(--gutter) 5rem; }
h1, h2 { font-family: var(--display); line-height: 1.15; text-wrap: balance; }
h1 { font-size: clamp(2rem, 5vw, 3rem); margin: 0 0 1rem; }
h2 { font-size: 1.35rem; margin: 3rem 0 0.75rem; }
p, li { max-width: 46rem; }
a { color: inherit; text-underline-offset: 0.2em; }
.wide { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; font-size: 0.9375rem; font-variant-numeric: tabular-nums; }
th, td { text-align: right; padding: 0.5rem 0 0.5rem 1.25rem; border-bottom: 1px solid var(--line); vertical-align: top; }
th:first-child, .where td, .where th { text-align: left; padding-left: 0; padding-right: 1.25rem; }
tbody th { font-weight: 400; min-width: 15rem; }
.where tbody th { min-width: 0; }
thead th { color: var(--dim); font-weight: 500; white-space: nowrap; }
td { white-space: nowrap; }
.where td { white-space: normal; }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
</style>
</head>
<body><main>
<h1>What apps cost</h1>
<p>Whole apps, opened and used in a browser on one computer, and what that took. These are for comparing one build of SoftN with another on the same computer. They do not say how fast an app is on yours.</p>
<section><h2>Measured on</h2><div class="wide where" tabindex="0" role="region" aria-label="Measured on"><table><thead><tr><th scope="col">Name</th><th scope="col">SoftN</th><th scope="col">Engines</th><th scope="col">Browser</th><th scope="col">Computer</th><th scope="col">Graphics</th><th scope="col">Date</th></tr></thead><tbody>${runs.map(where).join('\n')}</tbody></table></div></section>
<section><h2>How</h2>
<ul>
<li>The apps, their rows and the order of everything come from a seed, so each run does the same work. At its end the app's totals are compared with totals worked out beside it, and a run that comes to something else stops the measurement.</li>
<li>Each run has a new browser profile on the disk. Cold is the first visit in it. Warm is a later one in the same profile.</li>
<li>An update counts as saved when the browser's storage has completed the transaction, not when the app has answered.</li>
<li>Bytes are what the page handed to the storage. What the browser then writes to the disk was not measured.</li>
<li>Median, p90 and p95 are by nearest rank: each is a sample that happened. With fewer than 20 samples the p90 and p95 are one of the slowest, and are marked. So few samples show a change only when all of them are on one side of all the earlier ones. Otherwise it says "not clear".</li>
<li>The server is on the same computer, so nothing here includes a network.</li>
</ul></section>
${scenarios.map((id) => table(titles[id] ?? id, apps, (run) => run.apps.scenarios[id]?.metrics, apps.at(-1).apps.scenarios[id]?.notes)).join('\n')}
${sizes.map((bytes) => table(`Keeping a database of ${number(bytes / 1e6)} MB, step by step`, kept, (run) => run.persistence.databases.find((one) => one.bytes === bytes)?.steps, ['One row is changed, and the whole database is kept. OPFS is not used by SoftN; it was measured to weigh it.'])).join('\n')}
<section><h2>Every sample</h2><ul>${runs.flatMap((run) => run.files.map((file) => `<li><a href="${html(encodeURIComponent(file))}" download>${html(file)}</a></li>`)).join('')}</ul>
<p>To measure again: <code>SOFTN_WITH_DEMOS=1 npm run build:site</code>, then <code>npm run bench:apps</code> and <code>npm run bench:persistence</code>. The method is in <code>docs/engineering/PERFORMANCE_MEASUREMENT.md</code>.</p></section>
</main></body></html>
`;
}

/** Reads the measurements and writes the page, with the samples beside it. */
export function writeBenchmarksPage(folders, out) {
  const read = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : undefined);
  const runs = folders.map((folder) => {
    const apps = read(path.join(folder, 'apps.json'));
    const persistence = read(path.join(folder, 'persistence.json'));
    if (!apps && !persistence) throw new Error(`There is no measurement in ${folder}`);
    const { label } = apps ?? persistence;
    if (!/^[\w.-]+$/.test(label)) throw new Error(`"${label}" is no name for a file`);
    return { label, apps, persistence, files: [apps && `${label}-apps.json`, persistence && `${label}-persistence.json`].filter(Boolean) };
  });
  if (new Set(runs.map(({ label }) => label)).size !== runs.length) throw new Error('Two of the measurements have the same name');
  fs.mkdirSync(out, { recursive: true });
  for (const { label, apps, persistence } of runs) {
    if (apps) fs.writeFileSync(path.join(out, `${label}-apps.json`), `${JSON.stringify(apps)}\n`);
    if (persistence) fs.writeFileSync(path.join(out, `${label}-persistence.json`), `${JSON.stringify(persistence)}\n`);
  }
  fs.writeFileSync(path.join(out, 'index.html'), benchmarksPage(runs, fs.readFileSync(path.join(repoRoot, 'packages/@softn/brand/src/tokens.css'), 'utf8')));
  return runs;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = (name, otherwise) => (args.includes(name) ? args[args.indexOf(name) + 1] : otherwise);
  const folders = flag('--results', '').split(',').filter(Boolean).map((folder) => path.resolve(folder));
  if (folders.length === 0) {
    console.error('Which measurements? --results scripts/bench/results/<label>[,...]');
    process.exit(1);
  }
  const out = path.resolve(flag('--out', path.join(repoRoot, 'dist/benchmarks')));
  const runs = writeBenchmarksPage(folders, out);
  console.log(`wrote ${path.relative(repoRoot, out)}: ${runs.map(({ label }) => label).join(', ')}`);
}
