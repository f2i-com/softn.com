import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { COVERS, markdown, summarize } from './playwright-report.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** A report as Playwright writes it: a suite per file, a suite in it per describe, specs, and a test per project. */
const report = (tests, errors = []) => ({
  errors,
  suites: [{
    title: 'one.spec.ts', file: 'one.spec.ts',
    suites: [{ title: 'inside', file: 'one.spec.ts', specs: tests.map(({ title = 'a test', project = 'chromium', status = 'expected', annotations = [] }) => ({ title, file: 'one.spec.ts', tests: [{ projectName: project, status, annotations }] })) }],
  }],
});
const covering = (points) => points.map((description) => ({ title: description, annotations: [{ type: 'covers', description }] }));

test('a run is counted by project, and a skipped test is never counted as passed', () => {
  const summary = summarize([report([{}, { status: 'flaky' }, { status: 'skipped', title: 'no camera', annotations: [{ type: 'skip', description: 'needs a camera' }] }]), report([{ project: 'webkit' }])]);
  assert.deepEqual(summary.counts, { chromium: { passed: 1, flaky: 1, failed: 0, skipped: 1 }, webkit: { passed: 1, flaky: 0, failed: 0, skipped: 0 } });
  assert.equal(summary.ok, true);
  assert.deepEqual(summary.skipped, [{ project: 'chromium', title: 'inside › no camera', why: 'needs a camera' }]);
  assert.match(markdown(summary), /\| chromium \| 1 \| 1 \| 0 \| 1 \|[^]*chromium: inside › no camera\. needs a camera/);
});

test('a project that was to run and ran nothing is a failure, all skipped or not there at all', () => {
  const summary = summarize([report([{}, { project: 'firefox', status: 'skipped' }])], { projects: ['chromium', 'firefox', 'mobile-chromium'] });
  assert.deepEqual(summary.problems, ['firefox ran no test', 'mobile-chromium ran no test']);
  assert.equal(summary.ok, false);
  assert.deepEqual(summarize([report([])]).problems, ['no test ran']);
});

test('a failed test, and a run that broke before its tests, are said', () => {
  assert.deepEqual(summarize([report([{}, { status: 'unexpected', title: 'saves' }])]).problems, ['chromium: inside › saves (one.spec.ts)']);
  assert.deepEqual(summarize([report([{}], [{ message: 'Error: no server\n  at x' }])]).problems, ['the run itself failed: Error: no server']);
});

test('a mandatory run has to cover every point of its list, and may skip nothing', () => {
  const all = covering(COVERS.engines);
  assert.deepEqual(summarize([report(all)], { covers: 'engines' }).problems, []);
  assert.deepEqual(summarize([report(all.slice(1))], { covers: 'engines' }).problems, [`nothing that passed covers "${COVERS.engines[0]}"`]);
  const skipped = summarize([report([...all.slice(1), { ...all[0], status: 'skipped', annotations: [...all[0].annotations, { type: 'skip', description: 'no WebGL' }] }])], { covers: 'engines' });
  assert.deepEqual(skipped.problems, [`skipped, and may not be: inside › ${COVERS.engines[0]} (no WebGL)`, `nothing that passed covers "${COVERS.engines[0]}"`]);
  assert.match(summarize([report([...all, ...covering(['Pythn requests'])])], { covers: 'engines' }).problems.join(), /"Pythn requests" is covered and is on no list/);
  assert.throws(() => summarize([report(all)], { covers: 'nothing' }), /no list of points is called nothing/);
});

test('the marked tests of e2e cover the whole list', () => {
  const dir = path.join(root, 'e2e/tests');
  const marked = fs.readdirSync(dir).map((file) => fs.readFileSync(path.join(dir, file), 'utf8')).filter((text) => text.includes('@engines')).join('\n');
  for (const point of COVERS.engines) assert.ok(marked.includes(`'${point}'`) || marked.includes(`"${point}"`), point);
});

test('on the command line a report that was never written is a failure', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'softn-playwright-report-'));
  try {
    const run = (...args) => spawnSync(process.execPath, [path.join(root, 'scripts/checks/playwright-report.mjs'), ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: path.join(dir, 'summary.md') } });
    fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify(report([{}])));
    const good = run('a.json', '--projects', 'chromium', '--out', 'out.json');
    assert.equal(good.status, 0, good.stderr);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'out.json'), 'utf8')).counts.chromium.passed, 1);
    assert.match(fs.readFileSync(path.join(dir, 'summary.md'), 'utf8'), /\| chromium \| 1 \|/);
    const gone = run('a.json', 'b.json', '--out', 'out.json');
    assert.equal(gone.status, 1);
    assert.match(gone.stdout, /b\.json is missing: the run ended before it wrote its report/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'out.json'), 'utf8')).ok, false);
    const fewer = run('a.json', '--reports', '3');
    assert.equal(fewer.status, 1);
    assert.match(fewer.stdout, /2 of 3 parts of the run left no report/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the nightly run asks for every project there is, and waits for every part', () => {
  const read = (file) => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
  const projects = [...read('e2e/playwright.config.ts').matchAll(/^ {6}name: '([\w-]+)',$/gm)].map(([, name]) => name);
  assert.deepEqual(projects, ['chromium', 'firefox', 'webkit', 'mobile-chromium', 'mobile-chromium-360', 'zoom-200']);
  const nightly = read('.github/workflows/nightly.yml');
  assert.match(nightly, /\n {4}- cron: /);
  assert.ok(nightly.includes(`--projects ${projects.join(',')} `), 'each has to have run a test');
  const browsers = /\n {8}name: \[(.*)\]/.exec(nightly)[1].split(', ');
  const shards = /\n {8}shard: \[(.*)\]/.exec(nightly)[1].split(', ');
  for (const project of projects) assert.ok(browsers.includes(project) || nightly.includes(`--project=${project} `) || nightly.includes(`--project=${project}'`), project);
  assert.ok(nightly.includes(`--reports ${browsers.length * shards.length + 1} `), 'a report for each browser and part, and the one for phones and zoom');
});
