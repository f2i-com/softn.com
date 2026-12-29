#!/usr/bin/env node
/**
 * What was checked for a release, and whether it may go out.
 *
 *   NEEDS='<toJSON(needs)>' node scripts/release/release-checks.mjs --out release [--ran <folder>]
 *
 * <folder> has the browser runs' own summaries (playwright-report.mjs --out): compatibility.json
 * and one journeys-<n>.json for each part of the journeys.
 *
 * The release workflow asks this once every job has ended (release.yml, `checks`), and `publish`
 * goes by its answer. A check is `passed` only when its job ran and succeeded. One that did not
 * run is listed as not run, with the reason, and only two reasons are good enough:
 *
 *   skip-tests          the maintainer left out the full suites (verify, the browser journeys)
 *   engines unchanged   the shipped ZIPP and XDB are, file for file, the release before's
 *
 * `skip-tests` does not reach the compatibility suite: what an app has saved rests on those two
 * engines, and they change without a line of this repository changing.
 *
 * Writes RELEASE-CHECKS.md, which goes into the release notes, and the same to the run's summary.
 * Exits 1 when the release may not go out. Node built-ins only.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Every job of release.yml that has a say, in the order they are read in. `optional` names the one reason it may not have run. */
export const CHECKS = [
  { id: 'gate', name: "The tag, and ZIPP's published release" },
  { id: 'runner', name: 'softn-runner built for Linux and Windows' },
  { id: 'website', name: 'Every archive built, read back, unpacked and served' },
  { id: 'compatibility', name: "Apps' data on the shipped ZIPP and XDB, in Chromium", optional: 'engines' },
  { id: 'verify', name: 'Types, lint and all test suites', optional: 'skip-tests' },
  { id: 'e2e', name: 'The browser journeys, in Chromium', optional: 'skip-tests' },
];

/** Tests that ran and tests that were skipped, over summaries' counts. */
function totals(summaries) {
  const all = summaries.flatMap((summary) => Object.values(summary?.counts ?? {}));
  return { ran: all.reduce((sum, { passed, flaky }) => sum + passed + flaky, 0), skipped: all.reduce((sum, { skipped }) => sum + skipped, 0) };
}
const tests = (n) => `${n} test${n === 1 ? '' : 's'}`;

/** `needs` as GitHub gives it, the compatibility run's summary and the journeys' (playwright-report.mjs --out). */
export function judge(needs, { compatibility = null, journeys = [] } = {}) {
  const skipTests = needs.gate?.outputs?.skip === 'true';
  const engines = needs.website?.outputs ?? {};
  // Only a plain "false": an answer that is missing or strange is not an unchanged engine.
  const unchanged = engines['engines-changed'] === 'false';
  const reasons = {
    'skip-tests': skipTests && 'left out for this release (skip-tests)',
    engines: unchanged && `not needed: ${engines['engines-why'] || 'the engines are the release before’s'}`,
  };
  const problems = [];
  const rows = CHECKS.map(({ id, name, optional }) => {
    const result = needs[id]?.result;
    if (result === 'success') return { id, name, result: 'passed', note: '' };
    if (result === 'skipped') {
      const reason = optional && reasons[optional];
      if (reason) return { id, name, result: 'not run', note: reason };
      problems.push(`${name}: not run, and nothing allows that`);
      return { id, name, result: 'not run', note: 'should have run' };
    }
    problems.push(`${name}: ${result ?? 'no result'}`);
    return { id, name, result: 'failed', note: result === 'failure' ? '' : result ?? 'no result' };
  });
  const row = rows.find(({ id }) => id === 'compatibility');
  if (row.result === 'passed') {
    // The job's word is not taken for it: what ran has to be there, and all of it passed.
    const { ran } = totals([compatibility]);
    if (!compatibility?.ok || !ran) {
      problems.push(`${row.name}: ${compatibility ? compatibility.problems?.[0] ?? 'no test ran' : 'its report is missing'}`);
      Object.assign(row, { result: 'failed', note: compatibility ? 'see the run' : 'its report is missing' });
    } else {
      row.note = `${tests(ran)}${engines['engines-why'] ? `; ${engines['engines-why']}` : ''}`;
    }
  }
  const walked = rows.find(({ id }) => id === 'e2e');
  if (walked.result === 'passed') {
    const { ran, skipped } = totals(journeys);
    walked.note = ran ? `${tests(ran)}${skipped ? `, and ${skipped} skipped, which are not counted as passed` : ''}` : 'how many tests is not known: the summaries are missing';
  }
  const suites = rows.find(({ id }) => id === 'verify');
  if (suites.result === 'passed') suites.note = "a suite's own skipped tests are in the run's log";
  const runner = rows.find(({ id }) => id === 'runner');
  if (skipTests && runner.result === 'passed') runner.note = 'built; its own test suites were left out (skip-tests)';
  return { publish: problems.length === 0, rows, problems, covered: row.result === 'passed' ? compatibility.covered ?? [] : [] };
}

export function checksSection({ rows, covered }) {
  const cell = (text) => String(text).replaceAll('|', '\\|');
  const lines = ['## What was checked', '', '| Check | Result | |', '| --- | --- | --- |', ...rows.map(({ name, result, note }) => `| ${name} | ${result} | ${cell(note)} |`)];
  if (covered.length) lines.push('', `The compatibility suite covers ${covered.slice(0, -1).join(', ')} and ${covered.at(-1)}.`);
  const left = rows.filter(({ result }) => result === 'not run');
  if (left.length) lines.push('', '"Not run" means nobody checked it for this release; it does not mean it passed.');
  return lines.join('\n') + '\n';
}

function main(args, env = process.env) {
  const opt = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
  const needs = JSON.parse(env.NEEDS || 'null');
  if (!needs || typeof needs !== 'object') throw new Error("NEEDS has to be the workflow's toJSON(needs)");
  const dir = opt('--ran');
  const read = (name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
  const names = dir && fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  const verdict = judge(needs, {
    compatibility: names.includes('compatibility.json') ? read('compatibility.json') : null,
    journeys: names.filter((name) => /^journeys-\d+\.json$/.test(name)).map(read),
  });
  const section = checksSection(verdict);
  const out = path.resolve(opt('--out') ?? 'release');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'RELEASE-CHECKS.md'), section);
  const said = `${section}\n${verdict.publish ? 'The release may go out.' : `Not published:\n${verdict.problems.map((problem) => `- ${problem}`).join('\n')}`}\n`;
  console.log(said);
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, said);
  if (!verdict.publish) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`release-checks: ${error.message}`);
    process.exitCode = 1;
  }
}
