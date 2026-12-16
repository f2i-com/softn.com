import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { unzipSync, zipSync } from 'fflate';
import { makeBundle, PNG_1x1, pngDeclaring, skip, startServer } from '../../apps/softn-api/test/helpers/harness.mjs';
import { thumbnailUrl } from '@softn/bundle-format/publish';

const cli = fileURLToPath(new URL('./app.mjs', import.meta.url));
function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'softn-cli-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10 }));
  const home = path.join(root, 'private');
  const project = path.join(root, 'project');
  const bundle = path.join(root, 'archive.softn');
  const image = path.join(root, 'wall.png');
  fs.writeFileSync(bundle, makeBundle('SoftN CLI Test'));
  fs.writeFileSync(image, PNG_1x1);
  for (const [file, bytes] of Object.entries(unzipSync(fs.readFileSync(bundle)))) {
    const full = path.join(project, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, bytes);
  }
  function run(args, env = {}, success = true) {
    const proc = spawnSync(process.execPath, [cli, ...args], {
      encoding: 'utf8', cwd: root, timeout: 20_000,
      env: {
        ...process.env, SOFTN_PUBLISH_HOME: home,
        SOFTN_EDIT_KEY: '', SOFTN_EDIT_SITE: '', SOFTN_EDIT_SLUG: '', ...env,
      },
    });
    assert.equal(proc.stderr, '');
    const result = JSON.parse(proc.stdout);
    if (env.SOFTN_EDIT_KEY) assert.ok(!proc.stdout.includes(env.SOFTN_EDIT_KEY));
    assert.equal(result.ok, success, result.code);
    assert.equal(proc.status, success ? 0 : 1);
    return result;
  }
  function submit(args, env) {
    const review = run(args);
    assert.equal(review.dryRun, true);
    return run([...args, '--approve', review.approvalId], env);
  }
  return { run, submit, fail: (args, env) => run(args, env, false), project, home, bundle, image };
}

test('offline review signs the exact target, metadata, files and thumbnail and expires', t => {
  const { run, fail, home, project, image } = setup(t);
  const args = ['--source', project, '--thumbnail', image, '--slug', 'existing'];
  const target = ['--site', 'https://directory.invalid'];
  const plan = run([...target, ...args]);
  assert.deepEqual(plan.steps, ['version']);
  assert.equal(plan.thumbnail.type, 'image/png');
  const approval = ['--approve', plan.approvalId];
  assert.equal(fail([...target, ...args, '--notes', 'changed', ...approval]).code, 'PLAN_CHANGED');
  assert.equal(fail(['--site', 'https://elsewhere.invalid', ...args, ...approval]).code, 'PLAN_CHANGED');
  assert.equal(fail([...target, ...args.slice(0, -1), 'other', ...approval]).code, 'PLAN_CHANGED');
  fs.writeFileSync(image, pngDeclaring(2, 2));
  assert.equal(fail([...target, ...args, ...approval]).code, 'PLAN_CHANGED');
  fs.writeFileSync(image, PNG_1x1);
  fs.appendFileSync(path.join(project, 'ui/main.ui'), ' ');
  assert.equal(fail([...target, ...args, ...approval]).code, 'PLAN_CHANGED');
  const receipt = path.join(home, plan.approvalId + '.plan');
  fs.writeFileSync(receipt, JSON.stringify({ expires: 0 }));
  assert.equal(fail([...target, ...args, ...approval]).code, 'APPROVAL_EXPIRED');
});

test('rejects insecure targets, credentials in arguments, private files and invalid image dimensions', t => {
  const { run, fail, project, image, home } = setup(t);
  const key = 'a'.repeat(40);
  for (const origin of ['https://name:' + key + '@directory.invalid', 'http://directory.invalid', 'https://directory.invalid/?token=' + key]) {
    const error = fail(['--site', origin, '--source', project]);
    assert.ok(!JSON.stringify(error).includes(key));
    assert.equal(error.code, 'INVALID_SITE');
  }
  const args = ['--site', 'https://directory.invalid', '--source', project];
  assert.ok(!JSON.stringify(fail([...args, '--edit-key', key])).includes(key));
  assert.equal(fail([...args, '--author', key]).code, 'UNSAFE_PUBLIC_TEXT');
  fs.writeFileSync(image, pngDeclaring(8192, 8192));
  assert.equal(fail([...args, '--thumbnail', image]).code, 'INVALID_IMAGE');
  fs.mkdirSync(path.join(project, '.git'));
  fs.writeFileSync(path.join(project, '.git/config'), 'private');
  assert.ok(!run(args).bundle.files.some(f => f.startsWith('.git/')));
  fs.writeFileSync(path.join(project, '.env'), 'private');
  assert.equal(fail(args).code, 'PRIVATE_FILE');
  fs.unlinkSync(path.join(project, '.env'));
  fs.writeFileSync(path.join(project, 'backup.json'), '{"format":"softn-edit-keys"}');
  assert.equal(fail(args).code, 'PRIVATE_FILE');
  fs.unlinkSync(path.join(project, 'backup.json'));
  fs.symlinkSync(home, path.join(project, 'linked'), 'junction');
  assert.equal(fail(args).code, 'UNSAFE_OR_TOO_MANY_FILES');
});

test('thumbnail links accept only numeric cache revisions for the expected local route', () => {
  const site = 'https://directory.invalid', route = '/api/apps/example/thumbnail';
  assert.equal(thumbnailUrl(site, 'example', route + '?v=125'), site + route + '?v=125');
  for (const bad of [null, 'https://outside.invalid' + route + '?v=1', route + '?v=0&x=1', route + '?v=hello', '/api/apps/other/thumbnail?v=1']) {
    assert.equal(thumbnailUrl(site, 'example', bad), site + route);
  }
});

test('real PHP directory supports publication, version plus image, metadata, and thumbnail-only without printing a key', skip, async t => {
  const s = await startServer({ prefix: 'softn-publish-' });
  t.after(() => s.stop());
  const { run, fail, submit, home, project, bundle, image } = setup(t);
  const site = ['--site', s.base];
  const create = [...site, '--source', project, '--thumbnail', image, '--tags', 'beta, test', '--name', 'Local Example'];
  const review = run(create);
  assert.deepEqual(review.effectiveListing, {
    name: 'Local Example', author: 'Anonymous', description: 'SoftN CLI Test, made by the test',
    category: 'other', subcategory: null, tags: ['beta', 'test'], primary: null,
  });
  const route = '/api/apps/local-example';
  assert.equal((await s.api('GET', route)).status, 404);
  const approved = [...create, '--approve', review.approvalId];
  const first = run(approved);
  assert.equal(first.listing, s.base + '/app/local-example');
  assert.equal(first.play, s.base + '/play/local-example');
  assert.match(first.git.commands[0], /local-example@127\.0\.0\.1:\d+\/api\/git\/local-example\.git$/);
  const file = path.join(home, first.savedKeyFile);
  const key = fs.readFileSync(file, 'utf8');
  assert.ok(/^[a-z0-9]{40}$/.test(key) && !JSON.stringify(first).includes(key));
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o077, 0);
  assert.equal(fail(approved).code, 'APPROVAL_MISSING_OR_USED');
  const app = async () => (await s.api('GET', route)).json.app;
  const picture = async () => Buffer.from(await (await fetch(s.base + route + '/thumbnail')).arrayBuffer());
  assert.equal(first.thumbnail, s.base + (await app()).thumbnail);
  assert.deepEqual((await app()).tags, ['beta', 'test']);
  assert.deepEqual(await picture(), PNG_1x1);
  const update = [...site, '--slug', first.slug];
  const otherImage = pngDeclaring(2, 2);
  fs.writeFileSync(image, otherImage);
  const next = submit([...update, '--source', bundle, '--notes', 'Second', '--description', 'Updated', '--thumbnail', image]);
  assert.deepEqual(next.completed, ['version', 'metadata']);
  assert.equal(next.thumbnail, s.base + (await app()).thumbnail);
  assert.notEqual(next.thumbnail, first.thumbnail);
  assert.equal(next.version, 2);
  assert.equal((await app()).description, 'Updated');
  assert.deepEqual(await picture(), otherImage);
  fs.writeFileSync(image, PNG_1x1);
  assert.deepEqual(submit([...update, '--thumbnail', image]).completed, ['thumbnail']);
  assert.deepEqual(await picture(), PNG_1x1);
  assert.equal((await app()).version, 2);
  fs.unlinkSync(file);
  const env = { SOFTN_EDIT_KEY: key, SOFTN_EDIT_SITE: s.base, SOFTN_EDIT_SLUG: first.slug };
  const change = [...update, '--author', 'Writer'];
  const attempt = overrides => fail([...change, '--approve', run(change).approvalId], { ...env, ...overrides });
  assert.equal(attempt({ SOFTN_EDIT_SLUG: 'other' }).code, 'KEY_TARGET_MISMATCH');
  assert.equal(attempt({ SOFTN_EDIT_SITE: 'https://elsewhere.invalid' }).code, 'KEY_TARGET_MISMATCH');
  assert.equal(attempt({ SOFTN_EDIT_KEY: 'f'.repeat(40) }).httpStatus, 403);
  submit(change, env);
  assert.equal((await app()).author, 'Writer');
});

test('wrapped bundles and zero-config HTML preview the defaults applied by PHP', skip, async t => {
  const s = await startServer({ prefix: 'softn-publish-wrap-' });
  t.after(() => s.stop());
  const { run, submit, bundle } = setup(t);
  const args = ['--site', s.base, '--source', bundle];
  const manifest = {
    name: 'Wrapped App', description: 'An example', author: { name: 'Author Name' },
    config: { theme: { primary: '#1A2B3C' } }, main: 'index.html', version: '1.0.0', thumbnail: 'cover.png',
  };
  const html = Buffer.from('<!doctype html><title>Page Title</title>');
  fs.writeFileSync(bundle, zipSync({
    'wrapped/manifest.json': Buffer.from(JSON.stringify(manifest)), 'wrapped/index.html': html, 'wrapped/cover.png': PNG_1x1,
  }));
  const wrapped = run(args);
  assert.equal(wrapped.thumbnail.from, 'cover.png');
  assert.equal(wrapped.effectiveListing.author, 'Author Name');
  assert.equal(wrapped.effectiveListing.primary, '#1a2b3c');
  const verify = async expected => {
    const app = (await s.api('GET', '/api/apps/' + submit(args).slug)).json.app;
    for (const [field, value] of Object.entries(expected)) assert.deepEqual(app[field], value, field);
  };
  await verify(wrapped.effectiveListing);
  fs.writeFileSync(bundle, zipSync({ 'index.html': html }));
  const page = run(args);
  assert.equal(page.effectiveListing.name, 'Page Title');
  assert.equal(page.effectiveListing.author, 'Anonymous');
  await verify(page.effectiveListing);
});

test('real PHP directory uses a declared in-bundle thumbnail unless overridden', skip, async t => {
  const s = await startServer({ prefix: 'softn-publish-thumb-' });
  t.after(() => s.stop());
  const { run, submit, project, image } = setup(t);
  const manifest = path.join(project, 'manifest.json');
  fs.writeFileSync(manifest, JSON.stringify({ ...JSON.parse(fs.readFileSync(manifest)), thumbnail: 'cover.png' }));
  fs.writeFileSync(path.join(project, 'cover.png'), PNG_1x1);
  const args = ['--site', s.base, '--source', project];
  assert.equal(run(args).thumbnail.from, 'cover.png');
  const published = submit(args);
  const url = s.base + '/api/apps/' + published.slug + '/thumbnail';
  const picture = async () => Buffer.from(await (await fetch(url)).arrayBuffer());
  assert.deepEqual(await picture(), PNG_1x1);
  fs.writeFileSync(image, pngDeclaring(3, 3));
  submit([...args, '--slug', published.slug, '--thumbnail', image]);
  assert.deepEqual(await picture(), fs.readFileSync(image));
});
