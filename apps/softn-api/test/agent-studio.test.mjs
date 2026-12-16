import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { strToU8, zipSync } from 'fflate';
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
  async function pair(studio = true) {
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const request = await post('pair', { challenge, ...(studio && { purpose: 'studio' }) });
    const { id, code } = request;
    const allow = (options = {}, status = 200) => post('grant', { id, code, ...grant, ...options }, owner, status);
    async function claim() {
      await allow();
      const { session, token, tools } = await post('claim', { id, verifier });
      const headers = { 'X-SoftN-Session': token };
      const upload = (data, status) => post('studio', data, headers, status);
      const call = async (name, args, status, requestId = randomUUID()) =>
        (await post('call', { name, arguments: args, requestId }, headers, status)).result;
      return { session, tools, headers, token, upload, call };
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
