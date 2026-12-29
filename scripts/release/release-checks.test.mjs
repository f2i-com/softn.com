/**
 * What release.yml does with what it finds: the workflow's own conditions, read from the file and
 * evaluated as GitHub evaluates them, with release-checks.mjs in the place of the job that runs it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CHECKS, checksSection, judge } from './release-checks.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const workflow = fs.readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf8').replace(/\r\n/g, '\n');

/** The jobs of the workflow, in the file's order: { id, needs, condition }. */
const jobs = workflow.slice(workflow.indexOf('\njobs:\n') + 6).split(/\n(?= {2}[a-z][\w-]*:\n)/).slice(1).map((text) => ({
  id: /^ {2}([\w-]+):/.exec(text)[1],
  needs: (/^ {4}needs: \[?([^\]\n]+)\]?$/m.exec(text)?.[1] ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  condition: /^ {4}if: (.*)$/m.exec(text)?.[1] ?? '',
}));

/** A job's `if`, as GitHub reads it: without a status function in it, every job before has to have succeeded too. */
function holds({ id, condition }, results, outputs) {
  const before = new Set();
  const add = (of) => { for (const need of jobs.find((job) => job.id === of).needs) if (!before.has(need)) { before.add(need); add(need); } };
  add(id);
  const success = [...before].every((need) => results[need] === 'success');
  if (!condition) return success;
  const js = condition
    .replace(/needs\.([\w-]+)\.result/g, (_, need) => JSON.stringify(results[need] ?? ''))
    .replace(/needs\.([\w-]+)\.outputs\.([\w-]+)/g, (_, need, name) => JSON.stringify(outputs[need]?.[name] ?? ''))
    .replaceAll('always()', 'true').replaceAll('cancelled()', 'false').replaceAll('success()', String(success));
  assert.ok(!/needs\.|\$\{\{/.test(js), `read all of "${condition}"`);
  const value = Function(`"use strict"; return Boolean(${js})`)();
  return /\b(always|cancelled|failure|success)\(\)/.test(condition) ? value : success && value;
}

const RAN = { ok: true, counts: { chromium: { passed: 13, flaky: 0, failed: 0, skipped: 0 } }, problems: [], covered: ['a migration', 'two tabs at once'] };

/** A run of the release: `broken` jobs fail when they run. Returns each job's result and the notes' section. */
function release({ skipTests = false, changed, why = '', broken = [], compatibility = RAN }) {
  const outputs = { gate: { skip: String(skipTests) }, website: changed === undefined ? {} : { 'engines-changed': changed, 'engines-why': why } };
  const results = {};
  let verdict;
  for (const job of jobs) {
    if (!holds(job, results, outputs)) results[job.id] = 'skipped';
    else if (job.id === 'checks') {
      verdict = judge(Object.fromEntries(job.needs.map((need) => [need, { result: results[need], outputs: outputs[need] ?? {} }])), { compatibility: results.compatibility === 'skipped' ? null : compatibility });
      results.checks = verdict.publish ? 'success' : 'failure';
    } else results[job.id] = broken.includes(job.id) ? 'failure' : 'success';
  }
  return { results, notes: checksSection(verdict), verdict };
}
const row = (notes, name) => notes.split('\n').find((line) => line.startsWith(`| ${name}`));

test('the workflow is the one these tests take it for', () => {
  assert.deepEqual(jobs.map(({ id }) => id), ['gate', 'verify', 'e2e', 'runner', 'website', 'compatibility', 'checks', 'publish']);
  assert.deepEqual([...jobs.find(({ id }) => id === 'checks').needs].sort(), CHECKS.map(({ id }) => id).sort(), 'every check is waited for, and every job waited for is a check');
});

test('changed engines: the suite runs whatever else is skipped, and the release goes out when it passes', () => {
  const { results, notes } = release({ skipTests: true, changed: 'true', why: 'ZIPP v0.0.57 became v0.0.58' });
  assert.deepEqual(results, { gate: 'success', verify: 'skipped', e2e: 'skipped', runner: 'success', website: 'success', compatibility: 'success', checks: 'success', publish: 'success' });
  assert.match(row(notes, "Apps' data"), /\| passed \| 13 tests; ZIPP v0\.0\.57 became v0\.0\.58 \|/);
  assert.match(row(notes, 'Types, lint'), /\| not run \| left out for this release \(skip-tests\) \|/);
  assert.match(row(notes, 'The browser journeys'), /\| not run \|/);
  assert.match(notes, /covers a migration and two tabs at once/);
  assert.match(notes, /it does not mean it passed/);
});

test('changed engines, and the suite fails: nothing is published, with the full suites or without', () => {
  for (const skipTests of [true, false]) {
    const { results, verdict } = release({ skipTests, changed: 'true', broken: ['compatibility'], compatibility: { ...RAN, ok: false } });
    assert.equal(results.publish, 'skipped');
    assert.match(verdict.problems.join(), /Apps' data on the shipped ZIPP and XDB, in Chromium: failure/);
  }
});

test('unchanged engines: the quick way stays quick, and the notes say the suite did not run', () => {
  const { results, notes } = release({ skipTests: true, changed: 'false', why: 'the same files as in v0.0.67: ZIPP v0.0.57, XDB v0.1.8' });
  assert.deepEqual(results, { gate: 'success', verify: 'skipped', e2e: 'skipped', runner: 'success', website: 'success', compatibility: 'skipped', checks: 'success', publish: 'success' });
  assert.match(row(notes, "Apps' data"), /\| not run \| not needed: the same files as in v0\.0\.67/);
  assert.equal((notes.match(/\| passed \|/g) ?? []).length, 3, 'only what ran is passed: the gate, the runner and the packages');
});

test('engines that could not be compared count as changed', () => {
  assert.equal(release({ skipTests: true, changed: undefined }).results.compatibility, 'success');
  assert.equal(release({ skipTests: true, changed: '' }).results.compatibility, 'success');
});

test('a full release goes out only with every suite passed', () => {
  const good = release({ changed: 'false' });
  assert.equal(good.results.publish, 'success');
  for (const broken of ['gate', 'runner', 'website', 'verify', 'e2e']) assert.equal(release({ changed: 'true', broken: [broken] }).results.publish, 'skipped', `${broken} failed`);
});

test('a check that did not run without a reason for it is not let through', () => {
  const needs = (over) => ({ ...Object.fromEntries(CHECKS.map(({ id }) => [id, { result: 'success', outputs: {} }])), ...over });
  const good = { compatibility: RAN, journeys: [] };
  assert.equal(judge(needs({}), good).publish, true);
  for (const [name, over] of Object.entries({
    'the suites skipped though nobody asked': { verify: { result: 'skipped' } },
    'the compatibility suite skipped on engines nobody compared': { compatibility: { result: 'skipped' } },
    'the packages skipped': { website: { result: 'skipped' } },
    'cancelled': { e2e: { result: 'cancelled' } },
    'not there at all': { runner: undefined },
  })) assert.equal(judge(needs(over), good).publish, false, name);
  // The job's green tick is not enough: its report has to say what ran.
  assert.match(judge(needs({}), {}).problems.join(), /its report is missing/);
  assert.match(judge(needs({}), { compatibility: { ok: true, counts: {} } }).problems.join(), /no test ran/);
  assert.match(judge(needs({}), { compatibility: { ...RAN, ok: false, problems: ['nothing that passed covers "a migration"'] } }).problems.join(), /covers "a migration"/);
});

test('the journeys are counted, and the skipped ones are not among the passed', () => {
  const needs = Object.fromEntries(CHECKS.map(({ id }) => [id, { result: 'success', outputs: {} }]));
  const part = (passed, skipped) => ({ counts: { chromium: { passed, flaky: 1, failed: 0, skipped } } });
  const notes = checksSection(judge(needs, { compatibility: RAN, journeys: [part(40, 2), part(50, 1)] }));
  assert.match(row(notes, 'The browser journeys'), /\| passed \| 92 tests, and 3 skipped, which are not counted as passed \|/);
  assert.match(row(checksSection(judge(needs, { compatibility: RAN })), 'The browser journeys'), /how many tests is not known/);
});

test('the script writes the section, and exits 1 when the release may not go out', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'softn-release-checks-'));
  try {
    const needs = Object.fromEntries(CHECKS.map(({ id }) => [id, { result: 'success', outputs: {} }]));
    const run = () => spawnSync(process.execPath, [path.join(root, 'scripts/release/release-checks.mjs'), '--out', 'release', '--ran', 'ran'], { cwd: dir, encoding: 'utf8', env: { ...process.env, NEEDS: JSON.stringify(needs), GITHUB_STEP_SUMMARY: '' } });
    const without = run();
    assert.equal(without.status, 1, 'the compatibility suite left no report');
    assert.match(fs.readFileSync(path.join(dir, 'release/RELEASE-CHECKS.md'), 'utf8'), /\| failed \| its report is missing \|/);
    fs.mkdirSync(path.join(dir, 'ran'));
    fs.writeFileSync(path.join(dir, 'ran/compatibility.json'), JSON.stringify(RAN));
    fs.writeFileSync(path.join(dir, 'ran/journeys-1.json'), JSON.stringify(RAN));
    const withIt = run();
    assert.equal(withIt.status, 0, withIt.stdout + withIt.stderr);
    assert.match(withIt.stdout, /The release may go out/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the workflow gives the scripts what they read, and publish takes what they wrote', () => {
  assert.ok(workflow.includes('NEEDS: ${{ toJSON(needs) }}'));
  assert.ok(/id: engines\n[^]*?release-engines\.mjs --tag "\$RELEASE_TAG" --out release --site dist/.test(workflow));
  assert.ok(workflow.includes('engines-changed: ${{ steps.engines.outputs.changed }}') && workflow.includes('engines-why: ${{ steps.engines.outputs.why }}'));
  const compatibility = workflow.slice(workflow.indexOf('\n  compatibility:\n'), workflow.indexOf('\n  checks:\n'));
  // The archive that ships, not a build beside it.
  assert.ok(compatibility.includes('unzip -q packaged/softn-website-*.zip -d compatibility-site') && compatibility.includes('SOFTN_TOPOLOGY_ROOT: compatibility-site') && !compatibility.includes('build:site'));
  assert.ok(compatibility.includes('--covers engines --out compatibility.json'));
  const publish = workflow.slice(workflow.indexOf('\n  publish:\n'));
  assert.ok(publish.includes('cat release/RELEASE-CHECKS.md >> release/RELEASE-NOTES.md') && publish.indexOf('RELEASE-CHECKS.md >>') < publish.indexOf('gh release create'));
  assert.ok(publish.includes('release/softn-engines-*.json release/*.sha256'), 'the record goes on the release, for the next one');
  assert.ok(!publish.includes('actions/checkout@'), 'the job that may write runs nothing of the repository');
});
