/**
 * Which commits the Rust and runner jobs are skipped for.
 *
 * verify.yml skips them when no file they build from changed. Two faults had
 * let a green main hide a change those jobs never saw:
 * - The lists of paths missed files outside the crates' own folders that the
 *   crates compile: the parity tables, and the source the runner shares.
 * - A push was compared with the push before it, whose own run may have been
 *   cancelled by this one, have failed, or never have started ([skip ci]).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const verify = read('.github/workflows/verify.yml');
const ci = read('.github/workflows/ci.yml');

/** The paths that start a job: the pattern of the `grep` whose answer sets it. */
function filter(job) {
  const at = verify.indexOf(`echo "${job}=true"`, verify.indexOf('if [[ -z "$changed" ]]') + 400);
  const patterns = [...verify.slice(0, at).matchAll(/grep -Eq '([^']+)' <<<"\$changed"/g)];
  assert.ok(at > 0 && patterns.length, `the path filter of ${job}`);
  return new RegExp(patterns.at(-1)[1]);
}

/** Every file a crate under `dirs` compiles from outside its own folder. */
function borrowed(dirs) {
  const files = new Set();
  const walk = (dir, crate) => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name !== 'target' && entry.name !== 'node_modules') walk(rel, crate);
      } else if (entry.name.endsWith('.rs')) {
        for (const [, name] of read(rel).matchAll(/(?:include_(?:str|bytes)!\(\s*|#\[path\s*=\s*)"([^"]+)"/g)) {
          const file = path.posix.normalize(`${dir}/${name}`);
          if (!file.startsWith(crate + '/')) files.add(file);
        }
      }
    }
  };
  for (const dir of dirs) walk(dir, dir);
  return [...files].sort();
}

test('a change to a file a crate borrows from another folder starts the job that compiles it', () => {
  const rust = borrowed(['apps/softn-host-rust', 'crates']);
  const runner = borrowed(['apps/softn-runner']);
  assert.ok(rust.includes('apps/softn-host-php/tests/sql-parity.json'), 'the search finds what is borrowed');
  assert.ok(runner.includes('apps/softn-host-rust/src/bridges/time.rs'), 'the search finds what is borrowed');
  assert.deepEqual(rust.filter((file) => !filter('rust').test(file)), []);
  assert.deepEqual(runner.filter((file) => !filter('runner').test(file)), []);
});

test('the jobs are still skipped for what they do not build from', () => {
  for (const file of ['apps/softn-site/src/App.tsx', 'packages/@softn/core/src/index.ts', 'docs/content/softn-docs.json', 'README.md']) {
    assert.ok(!filter('rust').test(file) && !filter('runner').test(file), file);
  }
});

test('a push is compared with the last commit of main that passed, and with nothing when that is not known', () => {
  assert.match(ci, /gh run list --workflow ci\.yml --branch "\$BRANCH" --status success --limit 1/);
  assert.match(ci, /base: \$\{\{ needs\.base\.outputs\.sha \}\}/);
  assert.match(verify, /BASE_SHA: \$\{\{ github\.event\.pull_request\.base\.sha \|\| inputs\.base \|\| '' \}\}/);
  assert.doesNotMatch(verify, /github\.event\.before/, 'the push before this one may never have been verified');
});
