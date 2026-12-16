import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { skip, startServer } from './helpers/harness.mjs';

const route = '/api/admin/agent/';
const save = (files, base = '', label = 'Draft') => ({op: 'save', base, label, files});
const restore = id => ({op: 'restore', id});

async function site(t) {
  const password = randomBytes(20).toString('hex');
  const server = await startServer({env: {SOFTN_AGENT_PASSWORD: password}});
  t.after(() => server.stop());
  async function post(action, body, headers = {}, status = 200) {
    const res = await server.api('POST', route + action, {body, headers: {Origin: server.base, ...headers}});
    assert.equal(res.status, status, action + ' ' + res.text.slice(0, 160));
    return res.json;
  }
  const owner = {'X-SoftN-Owner': (await post('login', {password})).token};
  async function pair(mode = 'studio-game', purpose = 'checkpoint') {
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const options = purpose === 'checkpoint' ? {purpose, mode} : {purpose};
    const request = await post('pair', {challenge, ...options});
    const {id, code} = request;
    const allow = (grant, status) => post('grant', {id, code, ...options, ...grant}, owner, status);
    async function claim(grant) {
      await allow(grant);
      const result = await post('claim', {id, verifier});
      const headers = {'X-SoftN-Session': result.token};
      const run = (body, status) => post('checkpoint', body, headers, status);
      return {...result, headers, run};
    }
    return {request, allow, claim};
  }
  return {...server, post, owner, pair};
}

test('a checkpoint pair grants no publishing or editing tools and stays bound to its owner-selected project', skip, async t => {
  const {pair, post, owner} = await site(t);
  const pending = await pair();
  const approval = {projectName: 'Birch Valley'};
  const manage = () => post('manage', {}, owner);
  assert.deepEqual((await manage()).projects, []);
  assert.equal((await manage()).requests[0].mode, 'studio-game');
  for (const options of [{}, {...approval, projectId: 'x'}, {...approval, mode: 'studio-app'},
    {...approval, purpose: 'studio-game'}, {...approval, scopes: ['publish']}, {...approval, minutes: 240}])
    await pending.allow(options, 400);
  const a = await pending.claim(approval);
  assert.equal(a.session.purpose, 'checkpoint');
  assert.deepEqual(a.session.scopes, []);
  assert.deepEqual(a.tools, []);
  const project = a.session.project;
  assert.equal(project.name, approval.projectName);
  assert.equal(project.mode, 'studio-game');
  assert.equal(project.latest, '');
  assert.deepEqual((await manage()).projects, [project]);
  await post('checkpoint', {op: 'list'}, owner, 401);
  await post('checkpoint', {op: 'list'}, {...a.headers, Origin: 'https://elsewhere.invalid'}, 403);
  await post('manage', {}, a.headers, 401);
  for (const name of ['list_apps', 'read_file', 'create_app', 'publish_version'])
    await post('call', {name, arguments: {}, requestId: randomUUID()}, a.headers, 403);
  const upload = new FormData();
  upload.set('bundle', new Blob(['file']), 'game.softn');
  await post('studio', upload, a.headers, 403);
  await (await pair('studio-app')).allow({projectId: project.id}, 404);
  const publish = await (await pair('studio', 'studio')).claim({scopes: ['create', 'publish'], apps: [], minutes: 15});
  await publish.run({op: 'list'}, 403);

  const {saved} = await a.run(save({'game.js': 'export function start() {}'}));
  const b = await (await pair()).claim({projectName: 'Cream Pines'});
  await b.run(restore(saved), 404);
  await b.run({op: 'list', projectId: project.id}, 400);
  await b.run({...save({'game.js': 'oops'}), projectId: project.id}, 400);
  assert.deepEqual(await b.run({op: 'list'}), {ok: true, latest: '', checkpoints: []});
  assert.equal((await a.run({op: 'list'})).latest, saved);
});

test('save survives re-pairing and revocation, rejects stale updates, and permits non-destructive restores', skip, async t => {
  const {pair, post, owner, dataDir} = await site(t);
  const a = await (await pair('studio-app')).claim({projectName: 'Invoices'});
  const projectId = a.session.project.id;
  const files = {'index.html': '<h1>Invoices</h1>', 'backend/main.ts': 'export const note = "💻";\n'.repeat(13000)};
  const first = await a.run(save(files));
  assert.match(first.saved, /^[0-9a-f]{64}$/);
  assert.equal(first.latest, first.saved);
  assert.equal(first.checkpoints[0].size, Buffer.byteLength(Object.values(files).join('')));
  assert.deepEqual(await a.run(save(Object.fromEntries(Object.entries(files).reverse()))), first);
  assert.deepEqual((await post('manage', {}, owner)).projects[0], {...a.session.project, latest: first.saved});
  const second = await a.run(save({'index.html': 'two'}, first.saved, 'Next'));
  assert.deepEqual(second.checkpoints.map(c => c.label), ['Next', 'Draft']);
  await a.run(save({'index.html': 'stale'}, first.saved), 409);
  await a.run(save(files), 409);
  await post('revoke', {id: a.session.id}, owner);
  await a.run(restore(first.saved), 401);

  const b = await (await pair('studio-app')).claim({projectId});
  assert.equal(b.session.project.latest, second.saved);
  const old = await b.run(restore(first.saved));
  assert.equal(old.restored, first.saved);
  assert.equal(old.latest, second.saved);
  assert.deepEqual(old.files, files);
  const third = await b.run(save(old.files, old.latest));
  assert.notEqual(third.saved, first.saved);
  await b.run(save({'index.html': 'stale after restoring old text'}, first.saved), 409);
  const journal = path.join(dataDir, 'agent-access', 'grants.json');
  const text = fs.readFileSync(journal, 'utf8');
  assert.ok(!text.includes('Invoices</h1>'));
  const grants = JSON.parse(text);
  grants.sessions[b.session.id].expires = 1;
  fs.writeFileSync(journal, JSON.stringify(grants));
  await b.run({op: 'list'}, 401);
  const c = await (await pair('studio-app')).claim({projectId});
  assert.deepEqual((await c.run(restore(third.saved))).files, files);
});

test('compact game mode can retain only design.json and the newest ten checkpoints', skip, async t => {
  const {pair, dataDir} = await site(t);
  const {run} = await (await pair('studio')).claim({projectName: 'Collector'});
  await run(save({'game.ts': 'export function update() {}'}), 400);
  const ids = [];
  for (let i = 0; i < 12; i++) {
    const body = save({'design.json': JSON.stringify({name: 'Game ' + i})}, ids.at(-1), 'Try ' + i);
    ids.push((await run(body)).saved);
  }
  const result = await run({op: 'list'});
  assert.deepEqual(result.checkpoints.map(item => item.id), ids.slice(-10).reverse());
  await run(restore(ids[1]), 404);
  assert.equal((await run(restore(ids[2]))).restored, ids[2]);
  const dir = path.join(dataDir, 'studio-projects');
  assert.equal(fs.readdirSync(dir).length, 11);
  fs.writeFileSync(path.join(dir, ids[2] + '.json'), JSON.stringify({'design.json': 'changed'}));
  await run(restore(ids[2]), 503);
});

test('source validation rejects ambiguous paths, secrets and invalid quotas without altering history', skip, async t => {
  const {pair, dataDir, publish} = await site(t);
  const {editKey} = await publish('Temporary Test App');
  assert.ok(editKey);
  const {run, token} = await (await pair('studio-app')).claim({projectName: 'Notes'});
  for (const files of [{}, {'../index.html': 'x'}, {'a/b': '1', A: '2'}, {'X.js': '1', 'x.js': '2'},
    {'src/.env': 'x'}, {'src/credentials.json': 'x'}, {'app.softn.base64': 'x'}, {'site.zip': 'x'},
    {'src/file.pem': 'x'}, {'src/CON.txt': 'x'}, {'bad\n': ''}, {'__proto__/x': 'x'}, {'src/app.js': '\0'},
    {'src/app.js': null}, {'src/app.js': token}, {'src/app.js': editKey}, {[token + '.js']: 'x'}, {'src/app.js': '-----BEGIN PRIVATE KEY-----\n'},
    {'notes.txt': '{"format":"softn-edit-keys"}'}, Object.fromEntries(Array.from({length:129}, (_, i) => ['s'+i, '']))])
    await run(save(files), 400);
  for (const label of ['', '   ', 'bad\n', 'x'.repeat(65), token]) await run(save({'main.ts': ''}, '', label), 400);
  await run(save({'index.html': 'a'.repeat(16 * 1024 * 1024 + 1)}), 413);
  assert.deepEqual(await run({op: 'list'}), {ok: true, latest: '', checkpoints: []});
  assert.deepEqual(fs.readdirSync(path.join(dataDir, 'studio-projects')), ['index.json']);
});
