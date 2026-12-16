import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { apiDir, skip, startServer } from './helpers/harness.mjs';

const password = 'only for local tests $ # = ' + randomBytes(16).toString('hex');
const base = '/api/admin/agent/';
const credential = (token) => ({ 'X-SoftN-Session': token });
const owner = (token) => ({ 'X-SoftN-Owner': token });
function challenge(verifier) { return createHash('sha256').update(verifier).digest('base64url'); }
async function fixture(t, values = {}) {
  const s = await startServer({ env: {
    ...values,
  } });
  t.after(() => s.stop());
  const post = (verb, body = {}, headers = {}) => s.api('POST', base + verb, { headers: { Origin: s.base, ...headers }, body });
  return { ...s, post, file: join(s.dataDir, '.env'), state: join(s.dataDir, 'agent-access/grants.json') };
}

async function grant(s, selection = {}) {
  const login = await s.post('login', { password });
  assert.equal(login.status, 200, login.text);
  const admin = owner(login.json.token);
  const verifier = randomBytes(32).toString('base64url');
  const pair = await s.post('pair', { challenge: challenge(verifier) });
  assert.equal(pair.status, 200);
  const { id, code } = pair.json;
  assert.equal((await s.post('claim', { id, verifier })).json.waiting, true);
  const body = { id, code, apps: '*', scopes: ['read'], minutes: 15, autonomous: false, ...selection };
  assert.equal((await s.post('grant', body, credential(login.json.token))).status, 401);
  assert.equal((await s.post('grant', body, admin)).status, 200);
  assert.equal((await s.post('grant', body, admin)).status, 409);
  assert.equal((await s.post('claim', { id, verifier: randomBytes(32).toString('base64url') })).status, 403);
  const issued = await s.post('claim', { id, verifier });
  assert.equal(issued.status, 200, issued.text);
  assert.equal(issued.json.session.client, 'WebMCP · ' + code);
  assert.equal(issued.json.session.purpose, undefined);
  assert.equal((await s.post('claim', { id, verifier })).status, 403);
  return { ...issued.json, admin, agent: credential(issued.json.token), verifier };
}

test('disabled by default and rejects weak, ambiguous or incorrectly pinned credentials', skip, async t => {
  const s = await fixture(t);
  assert.equal((await s.post('login', { password })).status, 404);
  assert.equal((await s.api('GET', '/.well-known/oauth-authorization-server')).status, 404);
  assert.equal((await s.api('GET', '/api/admin/mcp')).status, 404);
  writeFileSync(s.file, 'SOFTN_AGENT_PASSWORD=too-short\n');
  assert.equal((await s.post('login', { password: 'too-short' })).status, 404);
  writeFileSync(s.file, 'SOFTN_AGENT_PASSWORD=' + password + '\nSOFTN_AGENT_PASSWORD_HASH=also-set\n');
  assert.equal((await s.post('login', { password })).status, 503);
  writeFileSync(s.file, 'SOFTN_AGENT_PASSWORD=' + password + '\nSOFTN_AGENT_ORIGIN=https://elsewhere.invalid\n');
  assert.equal((await s.post('login', { password })).status, 403);
  assert.equal(existsSync(s.state), false);
});

test('only the matching browser claims a grant. Ambient origins, query keys, role confusion and permanent keys fail', skip, async t => {
  const s = await fixture(t, { SOFTN_AGENT_PASSWORD: password });
  const page = await s.api('GET', '/agent?connect=1');
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
  assert.equal((await s.api('POST', base + 'login', { body: { password } })).status, 403);
  assert.equal((await s.post('login', { password }, { Origin: 'https://other.invalid' })).status, 403);
  assert.equal((await s.post('login?password=ignored', { password })).status, 400);
  assert.equal((await s.post('login', { password: s.adminKey })).status, 401);
  assert.equal((await s.post('manage', {}, { 'X-Admin-Key': s.adminKey })).status, 401);
  const { app, editKey } = await s.publish('Allowed');
  const other = await s.publish('Not included');
  const { admin, agent, session, token, tools, verifier } = await grant(s, { apps: [app.slug] });
  assert.deepEqual(tools.map(t => t.name), ['list_apps', 'list_files', 'read_file']);
  const call = (name, args) => s.post('call', { requestId: 'sample', name, arguments: args }, agent);
  assert.deepEqual((await call('list_apps', {})).json.result.apps.map(a => a.slug), [app.slug]);
  assert.equal((await call('list_files', { slug: other.app.slug })).status, 403);
  assert.equal((await call('publish_version', {})).status, 403);
  assert.equal((await s.post('manage', {}, owner(token))).status, 401);
  assert.equal((await s.post('status', {}, credential(editKey))).status, 401);
  assert.equal((await s.api('GET', '/api/admin/stats', { headers: { 'X-Admin-Key': token } })).status, 403);
  assert.equal((await s.api('PATCH', '/api/apps/' + app.slug, { headers: { 'X-Edit-Key': token }, body: { name: 'forbidden' } })).status, 403);
  const manage = await s.post('manage', {}, admin);
  assert.equal(manage.json.sessions.length, 1);
  assert.equal(manage.json.sessions[0].id, session.id);
  for (const value of [editKey, password, s.adminKey, token, verifier, admin['X-SoftN-Owner']]) {
    assert.ok(!manage.text.includes(value));
    assert.ok(!readFileSync(s.state, 'utf8').includes(value));
  }
  assert.equal((await s.post('revoke', { id: session.id }, admin)).status, 200);
  assert.equal((await call('list_apps', {})).status, 401);
  assert.equal((await s.post('logout', {}, admin)).status, 200);
  assert.equal((await s.post('manage', {}, admin)).status, 401);
});

test('private .env and Argon2id work. Rotation invalidates both client and owner, and backups omit credentials and drafts', skip, async t => {
  const s = await fixture(t);
  // Exercise a file rather than injecting the process environment.
  const { post, file } = s;
  writeFileSync(file, 'OTHER=ignore\nSOFTN_AGENT_PASSWORD="' + password + '"\n');
  assert.equal((await s.api('GET', '/data/.env')).status, 404);
  const first = await grant(s);
  const archive = join(s.tmp, 'backup.zip');
  const backup = spawnSync('php', [join(apiDir, 'backup.php'), 'export', archive, '--data', s.dataDir], { encoding: 'utf8' });
  assert.equal(backup.status, 0, backup.stderr);
  for (const path of Object.keys(unzipSync(readFileSync(archive)))) assert.doesNotMatch(path, /\.env|agent-access/);
  const hash = spawnSync('php', ['-r', 'echo password_hash(stream_get_contents(STDIN), PASSWORD_ARGON2ID);'], { input: password, encoding: 'utf8' });
  assert.equal(hash.status, 0, hash.stderr);
  writeFileSync(file, 'SOFTN_AGENT_PASSWORD_HASH=' + hash.stdout + '\n');
  assert.equal((await post('status', {}, first.agent)).status, 401);
  assert.equal((await post('manage', {}, first.admin)).status, 401);
  assert.equal((await post('login', { password })).status, 200);
  const second = await grant(s);
  writeFileSync(file, 'SOFTN_AGENT_PASSWORD_HASH=\n');
  assert.equal((await post('status', {}, second.agent)).status, 404);
  writeFileSync(file, 'SOFTN_AGENT_PASSWORD_HASH=' + hash.stdout + '\n');
  assert.equal((await post('status', {}, second.agent)).status, 401);
  assert.equal((await post('manage', {}, second.admin)).status, 401);
});

test('absolute and idle expiry release draft data. Status does not renew access and Stop is immediate', skip, async t => {
  const s = await fixture(t, { SOFTN_AGENT_PASSWORD: password });
  for (const field of ['expires', 'last']) {
    const { session, agent } = await grant(s, { scopes: ['create', 'draft'], apps: [], minutes: 240 });
    assert.ok(session.expires > Date.now() / 1000 + 14390);
    const result = await s.post('call', { name: 'create_app', requestId: 'new-1', arguments: {
      name: 'Sample', slug: 'sample', category: 'tools', files: [{ path: 'index.html', text: '<title>Test</title><h1>Hello</h1>' }],
    } }, agent);
    assert.equal(result.status, 200, result.text);
    const dir = join(s.dataDir, 'agent-access', 'draft-' + session.id);
    assert.equal(existsSync(dir), true);
    const journal = JSON.parse(readFileSync(s.state));
    journal.sessions[session.id][field] = 1;
    writeFileSync(s.state, JSON.stringify(journal));
    assert.equal((await s.post('status', {}, agent)).status, 401);
    assert.equal(existsSync(dir), false);
  }
  const { agent } = await grant(s);
  assert.equal((await s.post('stop', {}, agent)).status, 200);
  assert.equal((await s.post('status', {}, agent)).status, 401);
});

test('throttles authentication independently of directory publishing', skip, async t => {
  const s = await fixture(t, { SOFTN_AGENT_PASSWORD: password });
  for (let i = 0; i < 10; i++) assert.equal((await s.post('login', { password: 'bad password' })).status, 401);
  const limited = await s.post('login', { password });
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  assert.equal((await s.api('GET', '/api/health')).status, 200);
});

test('only an owner can download the proposed bytes and reject an exact proposal', skip, async t => {
  const s = await fixture(t, { SOFTN_AGENT_PASSWORD: password });
  const { app: { slug } } = await s.publish('Review this');
  const { session: { id }, admin, agent } = await grant(s, { scopes: ['draft', 'publish'], apps: [slug] });
  const call = (name, args) => s.post('call', { name, requestId: name, arguments: args }, agent);
  const content = '<App><Text>Inspect the downloaded bytes</Text></App>';
  const change = { slug, expectedVersion: 1, files: [{ path: 'ui/main.ui', text: content }] };
  const draft = await call('edit_files', change);
  const input = { slug, expectedVersion: 1, digest: draft.json.result.digest };
  const proposal = await call('publish_version', input);
  const digest = proposal.json.result.digest;
  const decision = { id, digest };
  assert.equal((await call('publish_version', { ...input, notes: 'conflicting reuse' })).status, 409);
  assert.equal((await s.post('download', decision, agent)).status, 401);
  const response = await fetch(s.base + base + 'download', {
    method: 'POST', headers: { Origin: s.base, ...admin, 'Content-Type': 'application/json' }, body: JSON.stringify(decision),
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/octet-stream');
  assert.match(response.headers.get('content-disposition'), /^attachment/);
  assert.match(response.headers.get('cache-control'), /no-store/);
  const archive = new Uint8Array(await response.arrayBuffer());
  assert.equal(createHash('sha256').update(archive).digest('hex'), draft.json.result.sha256);
  assert.equal(Buffer.from(unzipSync(archive)['ui/main.ui']).toString('utf8'), content);
  assert.equal((await s.post('reject', decision, agent)).status, 401);
  assert.equal((await s.post('reject', decision, admin)).status, 200);
  assert.equal((await s.post('download', decision, admin)).status, 409);
  assert.equal((await s.post('approve', decision, admin)).status, 409);
  assert.equal((await call('publish_version', input)).status, 409);
  // One call left in the current minute. Cached receipts consume the
  // same budget as new operations, without duplicating activity.
  const journal = JSON.parse(readFileSync(s.state));
  journal.sessions[id].window = [Math.floor(Date.now() / 1000) + 60, 119];
  writeFileSync(s.state, JSON.stringify(journal));
  assert.equal((await call('edit_files', change)).json.result.replayed, true);
  assert.equal((await call('edit_files', change)).status, 429);
  assert.equal((await s.post('stop', {}, agent)).status, 200);
  const after = await s.post('manage', {}, admin);
  const log = after.json.recent[0].activity;
  assert.ok(log.some(event => event.status === 'rejected' && event.version === 1));
  assert.equal(log.filter(event => event.name === 'edit_files').length, 1);
  assert.ok(!after.text.includes('Inspect the downloaded bytes'));
  assert.equal((await s.api('GET', '/api/apps/' + slug)).json.app.version, 1);
});
