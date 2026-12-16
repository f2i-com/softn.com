import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { skip, startServer } from './helpers/harness.mjs';

const api = '/api/admin/agent/';
const grant = { scopes: ['create', 'publish'], apps: [], minutes: 15, autonomous: false };
const listing = { slug: 'fox-run', name: 'Fox Run', author: 'Trail Workshop', description: 'Gather the stars.' };
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

// Protocol fixture. The Studio browser test exercises the actual exported SDK.
function archive(manifest = {}, files = {}) {
  const { name } = listing;
  const agent = { version: 1, mode: 'headless', scopes: ['observe', 'act', 'simulate', 'reset'],
    actions: ['game.interact'], fields: ['terminal', 'score'] };
  return zipSync({
    'manifest.json': strToU8(JSON.stringify({ name, version: '1.0.0', engine: 2, main: 'index.html', agent, ...manifest })),
    'scene.json': strToU8(JSON.stringify({ name, version: 1, agent: true, nodes: [{ id: 'fox', role: 'player' }] })),
    'studio-render.json': strToU8('{}'),
    'index.html': strToU8('<title>Fox Run</title>'),
    'main.js': strToU8('import "./game.js";'),
    'game.js': strToU8('export function start() {}'),
    'sdk.js': strToU8('export const version = 1;'),
    ...files,
  });
}

function form(bytes, fields = {}) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ ...listing, ...fields })) data.set(key, value);
  data.set('bundle', new Blob([bytes]), 'fox-run.softn');
  return data;
}

async function site(t) {
  const password = randomBytes(24).toString('hex');
  const s = await startServer({ env: { SOFTN_AGENT_PASSWORD: password } });
  t.after(() => s.stop());
  async function post(action, body, headers = {}, status = 200) {
    const res = await s.api('POST', api + action, { body, headers: { Origin: s.base, ...headers } });
    assert.equal(res.status, status, action + ' ' + res.text.slice(0, 240));
    return res.json;
  }
  const owner = { 'X-SoftN-Owner': (await post('login', { password })).token };
  async function pair(purpose = 'studio') {
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const request = await post('pair', { challenge, ...(purpose && { purpose }) });
    const { id, code } = request;
    const allow = (options = {}, status = 200) => post('grant', { id, code, ...grant, ...options }, owner, status);
    async function claim() {
      await allow(purpose && purpose !== 'studio' ? { purpose } : {});
      const { session, token, tools, categories } = await post('claim', { id, verifier });
      const headers = { 'X-SoftN-Session': token };
      const upload = (data, status) => post('studio', data, headers, status);
      const call = async (name, args, status, requestId = randomUUID()) =>
        (await post('call', { name, arguments: args, requestId }, headers, status)).result;
      return { session, tools, headers, token, upload, call, categories };
    }
    return { request, allow, claim };
  }
  return { ...s, post, owner, pair };
}

test('Studio pairing is owner-granted, purpose-bound and never authorizes generic editing', skip, async t => {
  const { post, pair, owner } = await site(t);
  const { request, allow, claim } = await pair();
  assert.equal(request.purpose, 'studio');
  const pending = (await post('manage', {}, owner)).requests[0];
  assert.equal(pending.id, request.id);
  assert.equal(pending.purpose, 'studio');
  assert.match(pending.client, /Game Studio/);
  for (const change of [{ autonomous: true }, { apps: '*' }, { minutes: 60 }, { scopes: ['create'] },
    { scopes: ['create', 'publish', 'draft'] }]) await allow(change, 400);
  const { headers, session, tools, call } = await claim();
  assert.equal(session.purpose, 'studio');
  assert.equal((await post('manage', {}, owner)).sessions[0].purpose, 'studio');
  assert.deepEqual(tools.map(tool => tool.name), ['publish_version']);
  for (const op of ['create_app', 'list_files', 'edit_files', 'list_apps', 'update_listing']) await call(op, {}, 403);
  const data = form(archive());
  await post('studio', data, { ...headers, Origin: 'https://elsewhere.invalid' }, 403);
  await post('studio', data, owner, 401);
  await post('studio', {}, headers, 400);
  const general = await (await pair(false)).claim();
  await general.upload(data, 403);
  await post('revoke', { id: session.id }, owner);
  await post('studio', data, headers, 401);
});

test('Studio rejects over-budget, mismatched, privileged and credential-bearing uploads before staging', skip, async t => {
  const { pair, post, owner } = await site(t);
  const { upload, token } = await (await pair()).claim();
  await upload(form(new Uint8Array(2 * 1024 * 1024 + 1)), 413);
  await upload(form(archive({}, { 'sdk.js': new Uint8Array(8 * 1024 * 1024) })), 413);
  await upload(form(archive(), { category: 'tools' }), 400);
  await upload(form(archive(), { name: 'Misleading title' }), 400);
  await upload(form(archive(), { description: token }), 400);
  for (const bytes of [
    archive({ permissions: { net: true } }), archive({ agent: undefined }), archive({ backend: { runtime: 'js', entry: 'game.js' } }),
    archive({}, { 'permission.json': strToU8('{}') }), archive({}, { 'scene.json': strToU8('{}') }),
    archive({}, { 'game.js': strToU8(token) }), archive({ thumbnail: 'cover.jpg' }, { 'cover.jpg': strToU8('invalid') }),
  ]) await upload(form(bytes), 400);
  assert.deepEqual((await post('manage', {}, owner)).sessions[0].pending, []);
  assert.equal((await upload(form(archive()))).slug, listing.slug);
});

test('One exact game is staged, reviewed on another device and published once on the approved retry', skip, async t => {
  const { base, api: request, post, pair, owner } = await site(t);
  const { upload, call, session, headers } = await (await pair()).claim();
  // A text file over the general editor's JSON limit still fits the one-game binary upload.
  const bytes = archive({}, { 'sdk.js': strToU8('/*' + randomBytes(300000).toString('base64') + '*/') });
  const { slug, digest, sha256: hash } = await upload(form(bytes));
  assert.equal(hash, sha256(bytes));
  assert.equal((await upload(form(bytes))).digest, digest);
  await upload(form(bytes, { author: 'Changed' }), 409);
  await upload(form(archive()), 409);
  const args = { slug, digest, expectedVersion: 0 };
  await call('publish_version', { ...args, digest: 'a'.repeat(64) }, 409);
  await call('publish_version', { ...args, expectedVersion: 1 }, 400);
  const propose = () => call('publish_version', args, 200, 'studio-' + digest);
  const proposal = await propose();
  assert.equal(proposal.approvalRequired, true);
  assert.equal(proposal.draftDigest, digest);
  assert.equal((await propose()).digest, proposal.digest);
  const decision = { id: session.id, digest: proposal.digest };
  await post('approve', decision, headers, 401);
  const { pending } = (await post('manage', {}, owner)).sessions[0];
  assert.equal(pending.length, 1);
  assert.ok(pending[0].diff.includes(hash) && pending[0].diff.includes(listing.author));
  const download = await fetch(base + api + 'download', {
    method: 'POST', headers: { ...owner, Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify(decision),
  });
  assert.equal(sha256(new Uint8Array(await download.arrayBuffer())), hash);
  assert.equal((await request('GET', '/api/apps/' + slug)).status, 404);
  await post('approve', decision, owner);
  assert.equal((await request('GET', '/api/apps/' + slug)).status, 404);
  const receipt = await propose();
  assert.equal(receipt.published, true);
  assert.equal(receipt.app.sha256, hash);
  assert.equal(receipt.app.category, 'games');
  assert.equal(receipt.app.author, listing.author);
  assert.ok(!JSON.stringify(receipt).includes('editKey'));
  assert.equal((await propose()).replayed, true);
  await upload(form(bytes, { slug: 'another-game' }), 409);
  assert.equal((await request('GET', '/api/apps/' + slug)).json.app.version, 1);
});

test('Rejecting the proposal keeps it private and does not allow a replacement game', skip, async t => {
  const { api: request, post, pair, owner } = await site(t);
  const { upload, call, session } = await (await pair()).claim();
  const { slug, digest } = await upload(form(archive()));
  const args = { slug, digest, expectedVersion: 0 };
  const proposal = await call('publish_version', args);
  await post('reject', { id: session.id, digest: proposal.digest }, owner);
  await call('publish_version', args, 409);
  await call('publish_version', { ...args, notes: 'Try again' }, 400);
  await upload(form(archive(), { slug: 'another-game' }), 409);
  assert.equal((await request('GET', '/api/apps/' + slug)).status, 404);
});

function workOrders() {
  const paths = ['manifest.json', 'index.html', 'orders.ts', 'style.css', 'backend/index.ts', 'backend/schema.sql'];
  const files = Object.fromEntries(paths.map(path => [path, readFileSync(new URL('../../../examples/agent/work-orders/' + path, import.meta.url))]));
  const manifest = JSON.parse(files['manifest.json']);
  const fields = { name: manifest.name, slug: 'work-orders', description: 'Track repairs', category: 'business' };
  const pack = (override = {}, extras = {}) => zipSync({
    ...files, 'manifest.json': strToU8(JSON.stringify({ ...manifest, ...override })), ...extras,
  });
  return { fields, pack, manifest };
}

function campaign(child = archive(), link = {}, overrides = {}, extras = {}) {
  const files = unzipSync(archive());
  const manifest = JSON.parse(new TextDecoder().decode(files['manifest.json']));
  const entry = 'backend/index.js';
  const seedSql = 'backend/schema.sql';
  return zipSync({
    ...files,
    'manifest.json': strToU8(JSON.stringify({
      ...manifest, agent: { ...manifest.agent, backend: 'temporary' },
      backend: { runtime: 'javascript', entry, mode: 'api', routes: ['/api/'] },
      databases: [{ name: 'game', engine: 'sqlite', file: 'game.db', persist: true, seedSql }], ...overrides,
    })),
    [entry]: strToU8('export default () => new Response("ready");'),
    [seedSql]: strToU8('CREATE TABLE scores (id INTEGER, points INTEGER);'),
    'studio-levels.json': strToU8(JSON.stringify({
      version: 1, id: 'home', menu: false, levels: [{ id: 'trail', name: listing.name, ...link }],
    })),
    'level-game.js': strToU8('import "./game.js";'),
    'level-game.ts': strToU8('import "./game.ts";'),
    'levels/trail.softn': child,
    ...extras,
  });
}

test('Custom-code grants require an explicit owner choice and cannot switch project types or use editing tools', skip, async t => {
  const { pair } = await site(t);
  const { fields, pack } = workOrders();
  const basic = await (await pair()).claim();
  await basic.upload(form(campaign()), 400);
  for (const purpose of ['studio-app', 'studio-game']) {
    const { request, allow, claim } = await pair(purpose);
    assert.equal(request.purpose, purpose);
    await allow({}, 400);
    await allow({ purpose: purpose === 'studio-app' ? 'studio-game' : 'studio-app' }, 400);
    for (const change of [{ minutes: 60 }, { apps: '*' }, { autonomous: true }, { scopes: ['create', 'publish', 'read'] }])
      await allow({ purpose, ...change }, 400);
    const { upload, call, session, tools } = await claim();
    assert.equal(session.purpose, purpose);
    assert.deepEqual(session.apps, []);
    assert.deepEqual(tools.map(tool => tool.name), ['publish_version']);
    for (const name of ['create_app', 'list_files', 'edit_files', 'update_listing']) await call(name, {}, 403);
    const mismatch = purpose === 'studio-app' ? form(archive(), { category: 'games' }) : form(pack(), { name: fields.name });
    await upload(mismatch, 400);
  }
});

async function approveStudio(site, client, bytes, fields, category, backend) {
  const { post, owner, api: request } = site;
  const { upload, call, session } = client;
  const { slug, digest, sha256: hash } = await upload(form(bytes, fields));
  assert.equal(hash, sha256(bytes));
  assert.equal((await upload(form(bytes, fields))).replayed, true);
  await upload(form(bytes, { ...fields, author: 'Changed' }), 409);
  const args = { slug, digest, expectedVersion: 0 };
  const propose = () => call('publish_version', args);
  const proposal = await propose();
  assert.equal(proposal.approvalRequired, true);
  const [pending] = (await post('manage', {}, owner)).sessions[0].pending;
  assert.equal(pending.draftDigest, digest);
  assert.ok(pending.diff.includes(hash));
  assert.match(pending.warnings.join('\n'), /Untrusted custom code/);
  assert.match(pending.warnings.join('\n'), new RegExp('Untrusted local ' + backend + ' backend', 'i'));
  await post('approve', { id: session.id, digest: proposal.digest }, owner);
  await call('publish_version', { ...args, digest: 'f'.repeat(64) }, 409);
  assert.equal((await request('GET', '/api/apps/' + slug)).status, 404);
  const result = await propose();
  assert.equal(result.published, true);
  assert.equal(result.app.category, category);
  assert.equal(result.app.sha256, hash);
  assert.deepEqual((await post('manage', {}, owner)).sessions[0].apps, []);
  await upload(form(bytes, { ...fields, slug: 'another-project' }), 409);
  const { app } = (await request('GET', '/api/apps/' + slug)).json;
  assert.equal(app.version, 1);
  assert.equal(app.backendRuntime, backend);
  assert.equal(app.hosting.mode, 'browser');
  assert.equal(app.hosting.serverHosted, false);
  assert.equal(app.trusted, false);
  assert.deepEqual(app.capabilities, []);
}

test('The Work orders example requires an exact category and a reviewed local TypeScript backend', skip, async t => {
  const s = await site(t);
  const client = await (await s.pair('studio-app')).claim();
  assert.ok(client.categories.includes('business') && !client.categories.includes('business/operations'));
  const { fields, pack, manifest } = workOrders();
  const { upload, token } = client;
  await upload(form(pack(), { name: fields.name }), 400);
  await upload(form(pack(), { ...fields, hosting: 'server' }), 400);
  for (const category of ['unknown-category', 'business/operations', 'Business Apps'])
    await upload(form(pack(), { ...fields, category }), 400);
  for (const bytes of [
    pack({ server: { entry: 'orders.ts' } }), pack({ permissions: { net: true } }),
    pack({ agent: { ...manifest.agent, backend: undefined } }),
    pack({ backend: { ...manifest.backend, routes: ['/'] } }),
    pack({ backend: { ...manifest.backend, runtime: 'php' } }),
    pack({ databases: [{ ...manifest.databases[0], file: '../secrets.db' }] }),
    pack({}, { 'assets/.env': strToU8('private') }), pack({}, { 'permission.json': strToU8('{}') }),
    pack({}, { 'backend/index.ts': strToU8(token) }),
    pack({}, { 'backend/helpers.ts': strToU8('undeclared') }),
  ]) await upload(form(bytes, fields), 400);
  // Use a fresh session for retries to stay within the per-session upload budget.
  await s.post('revoke', { id: client.session.id }, s.owner);
  const humanReviewed = await (await s.pair('studio-app')).claim();
  await approveStudio(s, humanReviewed, pack(), fields, 'business', 'typescript');
});

test('A frontend-only Studio app may use an alternate HTML entry and assets but no undeclared backend', skip, async t => {
  const { pair } = await site(t);
  const { upload } = await (await pair('studio-app')).claim();
  const manifest = { name: listing.name, version: '1.0.0', engine: 2, main: 'pages/start.html',
    agent: { version: 1, mode: 'app', scopes: ['act', 'observe'], actions: ['counter.add'], fields: ['value'] } };
  const files = { 'manifest.json': strToU8(JSON.stringify(manifest)), 'pages/start.html': strToU8('<title>Counter</title>'),
    'app.mjs': strToU8('export const value = 0;'), 'data/items.csv': strToU8('value\n0') };
  const fields = { category: 'tools' };
  for (const path of ['backend/index.ts', 'server/api.js', 'data/private/items.csv', 'assets/credentials.json', 'tools.php', 'project.softn', 'STUDIO.md'])
    await upload(form(zipSync({ ...files, [path]: strToU8('no') }), fields), 400);
  const asObject = { ...manifest, agent: { ...manifest.agent, actions: { 0: 'counter.add' } } };
  await upload(form(zipSync({ ...files, 'manifest.json': strToU8(JSON.stringify(asObject)) }), fields), 400);
  assert.equal((await upload(form(zipSync(files), fields))).slug, listing.slug);
  const dashboard = await (await pair('studio-app')).claim();
  manifest.agent.actions = [];
  const archive = () => form(zipSync({ ...files, 'manifest.json': strToU8(JSON.stringify(manifest)) }), fields);
  await dashboard.upload(archive(), 400);
  manifest.agent.scopes = ['observe'];
  assert.equal((await dashboard.upload(archive())).slug, listing.slug);
});

test('Campaigns inspect each embedded game and reject unlisted, privileged or credential-bearing levels', skip, async t => {
  const s = await site(t);
  const client = await (await s.pair('studio-game')).claim();
  const { upload, token } = client;
  const secret = strToU8('/* ' + token + ' */'.repeat(1000));
  for (const bytes of [
    campaign(archive(), { url: 'https://outside.invalid/map.softn' }),
    campaign(archive(), { id: 'missing' }),
    campaign(archive(), {}, {}, { 'levels/hidden.softn': archive() }),
    campaign(archive(), {}, { ssrEntry: 'main.js' }),
    campaign(archive(), {}, { backend: undefined }),
    campaign(campaign()),
    campaign(archive({ permissions: { net: true } })),
    campaign(archive({}, { 'game.js': secret })),
    campaign(archive({}, { 'permission.json': strToU8('{}') })),
    campaign(archive({}, { 'private/secret.js': strToU8('hidden') })),
    campaign(archive({}, { 'models/flag.gltf': strToU8('{"asset":{},"buffers":[{"uri":"https://outside.invalid"}]}') })),
  ]) await upload(form(bytes), 400);
  assert.deepEqual((await s.post('manage', {}, s.owner)).sessions[0].pending, []);
  const files = unzipSync(archive());
  delete files['game.js'];
  files['game.ts'] = strToU8('export function start() { const points: number = 0; return points; }');
  files['models/flag.gltf'] = strToU8('{"asset":{"version":"2.0"},"buffers":[{"uri":"data:application/octet-stream;base64,AAAA"}]}');
  files['textures/0.rgba'] = strToU8('abcd');
  await approveStudio(s, client, campaign(zipSync(files)), {}, 'games', 'javascript');
});

test('Campaign limits apply across the root and every compressed child level', skip, async t => {
  const { pair } = await site(t);
  const { upload } = await (await pair('studio-game')).claim();
  await upload(form(new Uint8Array(12 * 1024 * 1024 + 1)), 413);
  const large = new Uint8Array(24 * 1024 * 1024);
  const child = archive({}, { 'sdk.js': large });
  await upload(form(campaign(child, {}, {}, { 'sdk.js': large })), 413);
  const overBasicLimit = campaign(archive(), {}, {}, { 'textures/0.rgba': randomBytes(2 * 1024 * 1024) });
  assert.equal((await upload(form(overBasicLimit))).slug, listing.slug);
});
