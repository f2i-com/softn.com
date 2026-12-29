/**
 * The workloads scripts/bench/measure.mjs opens, and how each becomes a bundle.
 *
 * A scenario is a folder under fixtures/ (manifest, permission declaration,
 * .ui and .logic files) plus whatever binary assets are generated at run time
 * — the GLB comes from glb.mjs rather than a committed model, so a diff of the
 * fixture is a diff of everything the measurement saw. The bundle is zipped
 * when the harness starts and served from a temp dir, never written into an
 * app's public/ folder.
 *
 * `ready` is evaluated inside the page, on every DOM mutation, and its first
 * true is the "app up" timestamp. `window.__softnBench.text()` is the page's
 * visible text gathered without the layout innerText would force, so the
 * observer costs nothing it is measuring; a scenario's fixture puts a
 * sentence in the document that only exists once the runtime has rendered it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';
import { makeGlb } from './glb.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURES_DIR = path.join(here, 'fixtures');

const text = (needle) =>
  `(window.__softnBench ? window.__softnBench.text() : '').includes(${JSON.stringify(needle)})`;

export const SCENARIOS = {
  minimal: {
    title: 'Minimal text and form',
    description: 'A heading, a paragraph, an input and a button. No 3D.',
    fixture: 'minimal',
    generated: {},
    ready: text('Bench minimal is ready'),
    // What the acceptance criteria in the handoff say about the request list:
    // a minimal app must pull in nothing from the 3D stack.
    expectsHeavy: false,
  },
  components: {
    title: 'The components beyond the commonest',
    description:
      'A field, a select, a checkbox, tabs, a table, a progress bar, a tooltip and an avatar on the first screen, a modal behind a condition. No 3D.',
    fixture: 'components',
    generated: {},
    ready: text('Bench components is ready'),
    expectsHeavy: false,
  },
  'scene-glb': {
    title: 'Scene3D with one bundled GLB',
    description: 'One Scene3D, one bundled glTF binary, no effects, no orbit controls.',
    fixture: 'scene-glb',
    generated: { 'assets/models/tetra.glb': () => makeGlb() },
    ready: `!!document.querySelector('canvas') && ${text('Bench scene is ready')}`,
    expectsHeavy: true,
  },
  'scene-effects': {
    title: 'Scene3D with bloom',
    description: 'The scene-glb fixture with bloom on, so the post-processing path is exercised.',
    fixture: 'scene-effects',
    generated: { 'assets/models/tetra.glb': () => makeGlb() },
    ready: `!!document.querySelector('canvas') && ${text('Bench scene is ready')}`,
    expectsHeavy: true,
  },
};

export const SCENARIO_NAMES = Object.keys(SCENARIOS);

function walk(dir, prefix = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...walk(path.join(dir, entry.name), rel));
    else out.push(rel);
  }
  return out.sort();
}

/**
 * Zip a scenario. Returns the archive and the entry list so a report can say
 * exactly what the runtime was handed.
 */
export function buildBundle(name) {
  const scenario = SCENARIOS[name];
  if (!scenario) throw new Error(`Unknown scenario "${name}". Known: ${SCENARIO_NAMES.join(', ')}`);
  const dir = path.join(FIXTURES_DIR, scenario.fixture);
  const files = {};
  for (const rel of walk(dir)) files[rel] = new Uint8Array(fs.readFileSync(path.join(dir, rel)));
  for (const [rel, make] of Object.entries(scenario.generated)) files[rel] = make();
  const manifest = JSON.parse(new TextDecoder().decode(files['manifest.json']));
  // The manifest lists what it ships; a fixture that forgets an asset would
  // otherwise measure a missing-file path and call it a model load.
  for (const listed of [...manifest.files.ui, ...manifest.files.logic, ...manifest.files.assets]) {
    if (!files[listed])
      throw new Error(`${name}: manifest lists ${listed} but the fixture has no such file`);
  }
  const bytes = zipSync(files, { level: 6 });
  return {
    name,
    manifest,
    bytes,
    entries: Object.entries(files).map(([entryPath, data]) => ({
      path: entryPath,
      bytes: data.length,
    })),
  };
}

// ── Whole apps, for scripts/bench/apps.mjs ───────────────────────────

const APPS_DIR = path.join(here, 'apps');
const source = (file) => new Uint8Array(fs.readFileSync(path.join(APPS_DIR, file)));
const written = (text) => new TextEncoder().encode(text);

/** The size of the ledger, and how often each thing is done to it. */
export const LEDGER = { customers: 10_000, invoices: 100_000, calls: 1_000, updates: 1_000, papers: 0 };

/** What the ledger comes to, worked out here and not by the app: what a run is held to. */
export function ledgerTotals({ customers, invoices, papers }, paid = 0) {
  let cents = 0;
  for (let i = 1; i <= invoices; i++) cents += ((i * 104729) % 99900) + 100;
  return { customers, invoices, cents, paid, papers };
}

/**
 * One app twice: a page in React with a backend in PHP, and one in Vue with a backend in
 * TypeScript, both on a SQLite database that XDB keeps. `next`: the version after, whose
 * table has a column more.
 */
export function buildLedger(kind, size, { name = `Ledger ${kind}`, next = false } = {}) {
  const react = kind === 'react-php';
  const manifest = {
    name,
    version: next ? '2.0.0' : '1.0.0',
    engine: 2,
    main: 'index.html',
    backend: react
      ? { runtime: 'php', entry: 'backend/index.php', root: 'backend', mode: 'api', phpMode: 'sapi', routes: ['/api/'] }
      : { runtime: 'typescript', entry: 'backend/index.ts', mode: 'api', routes: ['/api/'] },
    databases: [
      {
        name: 'ledger',
        engine: 'sqlite',
        file: 'ledger.db',
        persist: true,
        seedSql: 'backend/schema.sql',
        ...(next ? { schemaVersion: 2, migrations: [{ version: 2, sql: "ALTER TABLE customers ADD COLUMN phone TEXT DEFAULT ''" }] } : { schemaVersion: 1 }),
      },
    ],
  };
  const files = {
    'manifest.json': written(JSON.stringify(manifest, null, 2)),
    'permission.json': written(JSON.stringify({ permissions: {} })),
    'index.html': written(
      `<!doctype html><html lang="en"><head><title>Ledger</title><link rel="stylesheet" href="./page.css"></head><body><div id="app"></div><script type="module" src="./${react ? 'react.jsx' : 'vue.js'}"></script></body></html>`
    ),
    'page.css': source('page.css'),
    'size.js': written(`export const size = ${JSON.stringify(size)};\n`),
    'work.js': source('work.js'),
    'backend/schema.sql': source('schema.sql'),
    ...(react
      ? { 'react.jsx': source('react.jsx'), 'backend/index.php': source('backend.php') }
      : {
          'vue.js': source('vue.js'),
          'vue.mjs': new Uint8Array(fs.readFileSync(path.join(here, '../../node_modules/vue/dist/vue.runtime.esm-browser.prod.js'))),
          'backend/index.ts': source('backend.ts'),
        }),
  };
  return Buffer.from(zipSync(files, { level: 6, mtime: new Date('2026-01-01T00:00:00.000Z') }));
}
