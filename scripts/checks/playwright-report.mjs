#!/usr/bin/env node
/**
 * What a Playwright run really did, from its JSON reports: a run that skipped everything, or whose
 * project matched no file, exits 0 like one that passed.
 *
 *   node scripts/checks/playwright-report.mjs <report.json…> [--projects a,b] [--covers engines] [--reports n] [--out summary.json]
 *
 *   --projects  each of these has to have run a test; one that ran none is a failure
 *   --covers    a list of COVERS below: each point on it has to have a test that ran and passed,
 *               and no test of the run may have been skipped
 *   --reports   how many reports there should be: one for each part of a run cut into parts
 *   --out       the summary, for release-checks.mjs
 *
 * Prints a table, and adds it to GITHUB_STEP_SUMMARY with the failures and why each skipped test
 * was skipped. Exits 1 when anything failed or was missing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The points a mandatory run has to cover, each named by a test in its annotations
 * (`{ type: 'covers', description }`). A list here, so a test renamed, untagged or deleted is
 * missed rather than forgotten.
 */
export const COVERS = {
  engines: [
    'a database made, closed at once and opened again',
    'JavaScript requests', 'TypeScript requests', 'Python requests', 'PHP PDO requests', 'Rust requests',
    'a React form',
    'a migration', 'a migration that fails and is taken back',
    'storage that refuses', 'storage that is full',
    'two tabs at once',
    "a game's save",
    'starting offline',
  ],
};

/** Every test of the reports: { project, title, file, outcome, why, covers }. */
export function testsOf(reports) {
  const tests = [];
  for (const report of reports) {
    const walk = (suite, above) => {
      // A file's own suite is named after the file, which `file` says already.
      const names = suite.title && suite.title !== suite.file ? [...above, suite.title] : above;
      for (const spec of suite.specs ?? []) {
        for (const test of spec.tests ?? []) {
          const notes = test.annotations ?? [];
          tests.push({
            project: test.projectName,
            title: [...names, spec.title].join(' › '),
            file: spec.file,
            outcome: { expected: 'passed', flaky: 'flaky', skipped: 'skipped' }[test.status] ?? 'failed',
            why: notes.find((note) => note.type === 'skip' || note.type === 'fixme')?.description ?? '',
            covers: notes.filter((note) => note.type === 'covers').map((note) => note.description),
          });
        }
      }
      for (const inner of suite.suites ?? []) walk(inner, names);
    };
    for (const suite of report.suites ?? []) walk(suite, []);
  }
  return tests;
}

/** The counts per project, and what is wrong with the run, as sentences. */
export function summarize(reports, { projects = [], covers = null } = {}) {
  const tests = testsOf(reports);
  const counts = {};
  for (const project of projects) counts[project] = { passed: 0, flaky: 0, failed: 0, skipped: 0 };
  for (const test of tests) (counts[test.project] ??= { passed: 0, flaky: 0, failed: 0, skipped: 0 })[test.outcome]++;
  const problems = [];
  // An error outside any test: a file that would not load, a server that would not start.
  for (const report of reports) for (const error of report.errors ?? []) problems.push(`the run itself failed: ${String(error.message ?? error).split('\n')[0]}`);
  for (const test of tests) if (test.outcome === 'failed') problems.push(`${test.project}: ${test.title} (${test.file})`);
  for (const project of projects) {
    const { passed, flaky, failed } = counts[project];
    if (passed + flaky + failed === 0) problems.push(`${project} ran no test`);
  }
  if (!tests.length) problems.push('no test ran');
  if (covers) {
    const list = COVERS[covers];
    if (!list) throw new Error(`no list of points is called ${covers} (${Object.keys(COVERS).join(', ')})`);
    for (const test of tests) if (test.outcome === 'skipped') problems.push(`skipped, and may not be: ${test.title}${test.why ? ` (${test.why})` : ''}`);
    for (const point of list) if (!tests.some((test) => test.covers.includes(point) && (test.outcome === 'passed' || test.outcome === 'flaky'))) problems.push(`nothing that passed covers "${point}"`);
    for (const point of new Set(tests.flatMap((test) => test.covers))) if (!list.includes(point)) problems.push(`"${point}" is covered and is on no list`);
  }
  const skipped = tests.filter((test) => test.outcome === 'skipped').map(({ project, title, why }) => ({ project, title, why }));
  return { ok: problems.length === 0, counts, problems, skipped, covered: covers ? COVERS[covers] : [] };
}

export function markdown({ counts, problems, skipped }) {
  const lines = ['| Project | Passed | Passed on a second try | Failed | Skipped |', '| --- | ---: | ---: | ---: | ---: |'];
  for (const [project, { passed, flaky, failed, skipped: left }] of Object.entries(counts)) lines.push(`| ${project} | ${passed} | ${flaky} | ${failed} | ${left} |`);
  if (problems.length) lines.push('', '**What is wrong**', '', ...problems.map((problem) => `- ${problem}`));
  if (skipped.length) {
    lines.push('', '**Skipped**', '');
    for (const { project, title, why } of skipped) lines.push(`- ${project}: ${title}${why ? `. ${why}` : ''}`);
  }
  return lines.join('\n') + '\n';
}

function main(args) {
  const opt = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
  const files = args.filter((arg, i) => !arg.startsWith('--') && !args[i - 1]?.startsWith('--'));
  if (!files.length) throw new Error('give it the JSON reports');
  const missing = files.filter((file) => !fs.existsSync(file));
  const reports = files.filter((file) => !missing.includes(file)).map((file) => JSON.parse(fs.readFileSync(file, 'utf8')));
  const summary = summarize(reports, { projects: opt('--projects')?.split(',').filter(Boolean) ?? [], covers: opt('--covers') ?? null });
  for (const file of missing) summary.problems.unshift(`${file} is missing: the run ended before it wrote its report`);
  const parts = Number(opt('--reports') ?? files.length);
  if (reports.length < parts && !missing.length) summary.problems.unshift(`${parts - reports.length} of ${parts} parts of the run left no report`);
  summary.ok = summary.problems.length === 0;
  const text = markdown(summary);
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  if (opt('--out')) fs.writeFileSync(opt('--out'), JSON.stringify(summary, null, 2) + '\n');
  if (!summary.ok) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`playwright-report: ${error.message}`);
    process.exitCode = 1;
  }
}
