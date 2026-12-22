// Actual PHP HTTP routes and a disposable catalogue. No external callback is followed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { startServer, HAVE_PHP, NO_PHP_REASON } from './helpers/harness.mjs';

const skip = { skip: HAVE_PHP ? false : NO_PHP_REASON };
const password = 'one-off MCP test only password';
const mcp = '/api/admin/mcp';
const oauth = '/api/admin/oauth/';
const version = '2026-07-28';
const formType = 'application/x-www-form-urlencoded';
const callback = 'https://client.example.com/oauth/return?app=test';
const state = 'test-state+opaque/&=%';
const read = { scope_read: '1' };

async function fixture(t) {
  const server = await startServer({ env: { SOFTN_AGENT_PASSWORD: password }, prefix: 'softn-mcp-' });
  t.after(() => server.stop());
  const { api, base } = server;
  const resource = base + mcp;
  const { app: { slug } } = await server.publish('River charts');
  const { app: { slug: other } } = await server.publish('Other charts');
  const owner = (action, fields, token = '') => api('POST', '/api/admin/agent/' + action, {
    body: fields, headers: { Origin: base, 'X-SoftN-Owner': token },
  });
  const register = async (method = 'none', uri = callback) => {
    const result = await api('POST', oauth + 'register', { body: {
      client_name: 'Unverified <b>Client</b>', redirect_uris: [uri], token_endpoint_auth_method: method,
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
    } });
    assert.equal(result.status, 201, result.text);
    assert.deepEqual(result.json.grant_types, ['authorization_code']);
    assert.equal(result.json.token_endpoint_auth_method, method);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    return result.json;
  };
  async function flow(client, uri = callback) {
    const verifier = randomBytes(40).toString('base64url');
    const params = {
      client_id: client.client_id, redirect_uri: uri, resource, state, response_type: 'code', scope: 'softn:agent',
      code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    };
    const auth = (override = {}, headers = {}) => api('GET', oauth + 'authorize', {
      query: new URLSearchParams({ ...params, ...override }).toString(), headers,
    });
    const page = await auth();
    assert.equal(page.status, 200, page.text);
    const ticket = page.text.match(/name="ticket" value="([\w-]{43})"/)?.[1];
    assert.ok(ticket);
    const decide = (override, headers = {}) => fetch(base + oauth + 'authorize', {
      method: 'POST', headers: { Origin: base, 'Content-Type': formType, ...headers }, redirect: 'manual',
      body: new URLSearchParams({ ticket, password, decision: 'allow', minutes: '15', apps: slug, ...read, ...override }),
    });
    const approve = async (override = {}) => {
      const response = await decide(override);
      assert.equal(response.status, 303, await response.text());
      const location = new URL(response.headers.get('location'));
      assert.equal(location.origin + location.pathname, uri.split('?')[0]);
      assert.equal(location.searchParams.get('state'), state);
      assert.equal(location.searchParams.get('iss'), base);
      assert.equal(location.searchParams.has('access_token'), false);
      assert.match(location.searchParams.get('code'), /^[\w-]{43}$/);
      return location.searchParams.get('code');
    };
    const exchange = (code, override = {}, headers = {}) => {
      const fields = {
        code, grant_type: 'authorization_code', client_id: client.client_id, resource, code_verifier: verifier, redirect_uri: uri,
      };
      if (client.token_endpoint_auth_method === 'client_secret_post') fields.client_secret = client.client_secret;
      if (client.token_endpoint_auth_method === 'client_secret_basic') {
        headers = { Authorization: 'Basic ' + Buffer.from(client.client_id + ':' + client.client_secret).toString('base64'), ...headers };
        delete fields.client_id;
      }
      const body = new URLSearchParams(fields);
      for (const [key, value] of Object.entries(override)) {
        if (value === undefined) body.delete(key);
        else body.set(key, value);
      }
      return api('POST', oauth + 'token', { raw: body.toString(), headers: { 'Content-Type': formType, ...headers } });
    };
    return { page, ticket, verifier, auth, decide, approve, exchange };
  }
  function post(token, method, params = {}, id = 1, headers = {}) {
    return api('POST', mcp, {
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json, text/event-stream', ...headers },
      body: { jsonrpc: '2.0', method, params, ...(id === null ? {} : { id }) },
    });
  }
  const journal = path.join(server.dataDir, 'agent-access', 'grants.json');
  return { ...server, slug, other, resource, register, flow, owner, post, journal };
}

test('remote tools and discovery stay disabled without the separate agent credential', skip, async (t) => {
  const s = await startServer({ env: { SOFTN_AGENT_PASSWORD: '', SOFTN_AGENT_PASSWORD_HASH: '' } });
  t.after(() => s.stop());
  for (const endpoint of [mcp, oauth + 'authorize', '/.well-known/oauth-authorization-server']) {
    const response = await s.api('GET', endpoint, { headers: { 'X-Admin-Key': s.adminKey } });
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('www-authenticate'), null);
  }
});

test('MCP discovery, authorization challenge, origins and registration constraints', skip, async (t) => {
  const s = await fixture(t);
  const unauthenticated = await s.api('POST', mcp, { body: {} });
  assert.equal(unauthenticated.status, 401);
  const resourceMeta = '/.well-known/oauth-protected-resource' + mcp;
  assert.ok(unauthenticated.headers.get('www-authenticate').includes('resource_metadata="' + s.base + resourceMeta + '"'));
  for (const route of [resourceMeta, '/.well-known/oauth-protected-resource']) {
    const meta = (await s.api('GET', route)).json;
    assert.equal(meta.resource, s.resource);
    assert.deepEqual(meta.authorization_servers, [s.base]);
  }
  const issuer = (await s.api('GET', '/.well-known/oauth-authorization-server')).json;
  assert.equal(issuer.issuer, s.base);
  assert.equal(issuer.registration_endpoint, s.base + oauth + 'register');
  assert.deepEqual(issuer.code_challenge_methods_supported, ['S256']);
  assert.deepEqual(issuer.grant_types_supported, ['authorization_code']);
  assert.equal((await s.api('GET', mcp, { headers: { Origin: 'https://foreign.example' } })).status, 403);
  for (const uri of ['http://example.org', 'https://user@example.org', 'javascript:alert(1)', 'https://example.org/#fragment',
    'https://example.org/f?code=x', 'http://localhost.attacker.example/callback', 'https://example.org/\\@bad.example/']) {
    const result = await s.api('POST', oauth + 'register', { body: { redirect_uris: [uri] } });
    assert.equal(result.json.error, 'invalid_redirect_uri', uri);
  }
  const client = await s.register();
  assert.ok(!client.client_secret);
  const { page, auth, ticket, decide } = await s.flow(client);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.ok(page.text.includes('&lt;b&gt;Client&lt;/b&gt;'));
  assert.ok(!page.text.includes(s.slug) && !page.text.includes(s.other));
  assert.equal((await auth({}, { 'Sec-Fetch-Dest': 'iframe' })).status, 403);
  for (const fields of [{ redirect_uri: callback + 'x' }, { resource: s.base }, { scope: 'read admin' }, { code_challenge_method: 'plain' },
    { client_id: 'other' }, { response_type: 'token' }, { code_challenge: 'bad' }]) {
    const result = await auth(fields);
    assert.equal(result.status, 400);
    assert.equal(result.headers.get('location'), null);
  }
  assert.equal((await decide({}, { Origin: 'null' })).status, 403);
  assert.equal((await decide({}, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await decide({ ticket: 'invalid' })).status, 400);
  assert.equal((await decide({ password: 'wrong' })).status, 401);
  assert.equal((await decide({ apps: '', all: '1' })).status, 400);
  const denial = await decide({ decision: 'deny', password: '' });
  assert.equal(denial.status, 303);
  const url = new URL(denial.headers.get('location'));
  assert.equal(url.searchParams.get('error'), 'access_denied');
  assert.equal(url.searchParams.get('state'), state);
  assert.equal(url.searchParams.get('code'), null);
  assert.equal((await decide({ ticket })).status, 400);
});

test('expired consent tickets, authorization codes and idle grants stop working independently', skip, async (t) => {
  const s = await fixture(t);
  function expire(update) {
    const data = JSON.parse(fs.readFileSync(s.journal, 'utf8'));
    update(data);
    fs.writeFileSync(s.journal, JSON.stringify(data));
  }
  const client = await s.register();
  let f = await s.flow(client);
  expire(({ oauth }) => { Object.values(oauth.forms)[0].expires = 1; });
  assert.equal((await f.decide({})).status, 400);
  f = await s.flow(client);
  const code = await f.approve();
  expire(({ oauth }) => { Object.values(oauth.codes)[0].expires = 1; });
  assert.equal((await f.exchange(code)).json.error, 'invalid_grant');
  f = await s.flow(client);
  const grant = await f.exchange(await f.approve());
  const token = grant.json.access_token;
  assert.equal((await s.post(token, 'ping')).status, 200);
  expire(({ sessions }) => { Object.values(sessions)[0].last = 1; });
  assert.equal((await s.post(token, 'ping')).status, 401);
});

test('PKCE, resource, client, redirect and one-time code binding, including replay revocation', skip, async (t) => {
  const s = await fixture(t);
  const client = await s.register();
  const other = await s.register();
  const f = await s.flow(client);
  const code = await f.approve();
  assert.equal((await f.decide({})).status, 400);
  for (const fields of [{ code_verifier: 'x'.repeat(43) }, { code_verifier: undefined }, { resource: undefined },
    { resource: s.base + '/api/admin/agent' }, { redirect_uri: callback + 'x' }, { client_id: other.client_id },
    { grant_type: 'refresh_token' }]) {
    const denied = await f.exchange(code, fields);
    assert.equal(denied.status, 400, denied.text);
    assert.equal(denied.json.access_token, undefined);
  }
  const grant = await f.exchange(code, { redirect_uri: undefined });
  assert.equal(grant.status, 200, grant.text);
  assert.equal(grant.json.refresh_token, undefined);
  assert.equal(grant.json.token_type, 'Bearer');
  assert.ok(grant.json.expires_in <= 900 && grant.json.expires_in > 850);
  const token = grant.json.access_token;
  const journal = fs.readFileSync(s.journal, 'utf8');
  for (const secret of [password, token, f.ticket, f.verifier, code]) {
    assert.ok(!journal.includes(secret) && !s.log.join('').includes(secret));
  }
  assert.equal((await f.exchange(code, { code_verifier: 'z'.repeat(44) })).status, 400);
  assert.equal((await s.post(token, 'ping')).status, 200);
  assert.equal((await f.exchange(code)).json.error, 'invalid_grant');
  assert.equal((await s.post(token, 'ping')).status, 401);
});

test('confidential clients authenticate with the registered method and native loopback ports can change', skip, async (t) => {
  const s = await fixture(t);
  for (const method of ['client_secret_post', 'client_secret_basic']) {
    const client = await s.register(method, 'http://127.0.0.1:2000/cb');
    const f = await s.flow(client, 'http://127.0.0.1:42242/cb');
    const code = await f.approve();
    assert.ok(!fs.readFileSync(s.journal, 'utf8').includes(client.client_secret));
    const missing = await f.exchange(code, { client_secret: undefined }, { Authorization: 'Basic ' + Buffer.from('wrong:wrong').toString('base64') });
    assert.equal(missing.json.error, 'invalid_client');
    assert.equal((await f.exchange(code)).status, 200);
  }
});

test('strangers cannot fill the client table: an unapproved registration gives way, an approved client stays', skip, async (t) => {
  const s = await fixture(t);
  const mine = await s.register();
  await (await s.flow(mine)).approve();
  // Anyone may register, and each was kept for thirty days: 256 of them, and
  // the owner's own next client was refused until the first ran out.
  const fill = (update = {}) => {
    const data = JSON.parse(fs.readFileSync(s.journal, 'utf8'));
    for (let i = 0; Object.keys(data.oauth.clients).length < 256; i++) {
      data.oauth.clients['stranger-' + i] = { name: 'x', uris: [callback], auth: 'none', expires: Math.floor(Date.now() / 1000) + 9999, digest: null };
    }
    for (const client of Object.values(data.oauth.clients)) Object.assign(client, update);
    data.oauth.rates = {};
    fs.writeFileSync(s.journal, JSON.stringify(data));
  };
  const clients = () => Object.keys(JSON.parse(fs.readFileSync(s.journal, 'utf8')).oauth.clients);
  fill();
  const next = await s.register();
  assert.equal(clients().length, 256);
  assert.ok(clients().includes(next.client_id));
  assert.ok(!clients().includes('stranger-0') && clients().includes('stranger-1'), 'the oldest that nobody approved made room');
  const code = await (await s.flow(mine)).approve();
  assert.ok(code, "the owner's client still opens the consent page");

  fill({ approved: true });
  const refused = await s.api('POST', oauth + 'register', { body: { redirect_uris: [callback], token_endpoint_auth_method: 'none' } });
  assert.equal(refused.status, 503, 'none is dropped once every one of them was approved');
  assert.ok(clients().includes(mine.client_id));
});

test("the consent page's policy lets the answer reach the client's own address, IPv6 loopback included", skip, async (t) => {
  const s = await fixture(t);
  const policy = async (uri) => {
    const { page } = await s.flow(await s.register('none', uri), uri);
    return page.headers.get('content-security-policy').match(/form-action ([^;]*);/)[1];
  };
  assert.equal(await policy(callback), "'self' https://client.example.com");
  assert.equal(await policy('http://127.0.0.1:2000/cb'), "'self' http://127.0.0.1:2000");
  // CSP has no way to write an IPv6 host. Chromium drops the source as
  // invalid and then blocks the redirect, so nothing ever reached the client.
  assert.equal(await policy('http://[::1]:2000/cb'), "'self' http:");
});

test('legacy and modern MCP clients use the same scoped tools, request receipts and immediate owner revocation', skip, async (t) => {
  const s = await fixture(t);
  const f = await s.flow(await s.register());
  const code = await f.approve({ scope_draft: '1' });
  const token = (await f.exchange(code)).json.access_token;
  const headers = { Authorization: 'Bearer ' + token };
  const legacy = await s.post(token, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(legacy.json.result.protocolVersion, '2025-11-25');
  assert.deepEqual(legacy.json.result.capabilities.tools, {});
  const notice = await s.post(token, 'notifications/initialized', {}, null);
  assert.equal(notice.status, 202);
  assert.equal(notice.text, '');
  assert.equal((await s.api('GET', mcp, { headers })).status, 405);
  assert.equal((await s.api('GET', mcp + '?access_token=invalid')).status, 400);
  assert.equal((await s.api('POST', mcp, { raw: '{', headers: { ...headers, 'Content-Type': 'application/json' } })).json.error.code, -32700);
  const meta = { 'io.modelcontextprotocol/protocolVersion': version, 'io.modelcontextprotocol/clientCapabilities': {} };
  const modern = (method, fields = {}, id = 2, overrides = {}) => s.post(token, method, { _meta: meta, ...fields }, id, {
    'MCP-Protocol-Version': version, 'Mcp-Method': method, ...(fields.name ? { 'Mcp-Name': fields.name } : {}), ...overrides,
  });
  const discover = await modern('server/discover');
  assert.equal(discover.json.result.resultType, 'complete');
  assert.ok(discover.json.result.supportedVersions.includes(version));
  assert.equal((await modern('unknown')).status, 404);
  assert.equal((await modern('tools/list', {}, 3, { 'Mcp-Method': 'ping' })).json.error.code, -32020);
  assert.equal((await modern('tools/list', {}, 4, { 'MCP-Protocol-Version': '2025-11-25' })).json.error.code, -32020);
  assert.equal((await modern('tools/list', {}, 5, { 'MCP-Protocol-Version': '2099-01-01' })).json.error.code, -32022);
  assert.equal((await modern('tools/list', { _meta: {} })).json.error.code, -32602);
  const list = (await modern('tools/list')).json.result;
  assert.equal(list.cacheScope, 'private');
  assert.deepEqual(list.tools.map(({ name }) => name), ['list_apps', 'list_files', 'read_file', 'edit_files', 'review_changes']);
  assert.equal(list.tools.find(({ name }) => name === 'edit_files').inputSchema.properties.requestId.type, 'string');
  const visible = await modern('tools/call', { name: 'list_apps', arguments: {} });
  assert.deepEqual(visible.json.result.structuredContent.apps.map(a => a.slug), [s.slug]);
  const forbidden = await modern('tools/call', { name: 'publish_version' });
  assert.equal(forbidden.status, 403);
  assert.match(forbidden.headers.get('www-authenticate'), /error="insufficient_scope"/);
  assert.equal((await modern('tools/call', { name: 'list_files', arguments: { slug: s.other } })).status, 403);
  const edit = { name: 'edit_files', arguments: { slug: s.slug, expectedVersion: 1, requestId: 'edit-1', files: [{ path: 'ui/main.ui', text: '<App><Text>Changed</Text></App>' }] } };
  assert.equal((await modern('tools/call', edit, null)).status, 400);
  assert.equal((await modern('tools/call', edit, 6, { 'Mcp-Name': 'list_apps' })).json.error.code, -32020);
  const first = await modern('tools/call', edit, 7);
  assert.equal(first.json.result.isError, false, first.text);
  assert.ok(!first.text.includes(token));
  const replay = (await modern('tools/call', edit, 8)).json.result;
  assert.equal(replay.structuredContent.replayed, true);
  assert.equal(replay.structuredContent.digest, first.json.result.structuredContent.digest);
  edit.arguments.files[0].text = 'conflicting replay';
  assert.equal((await modern('tools/call', edit, 9)).json.result.isError, true);
  assert.equal((await s.api('POST', '/api/admin/agent/status', { body: {}, headers: { Origin: s.base, 'X-SoftN-Session': token } })).status, 401);
  const ownerToken = (await s.owner('login', { password })).json.token;
  const { sessions } = (await s.owner('manage', {}, ownerToken)).json;
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].transport, 'mcp');
  assert.ok(sessions[0].oauthClientId);
  assert.equal((await s.owner('revoke', { id: sessions[0].id }, ownerToken)).status, 200);
  assert.equal((await s.post(token, 'tools/list')).status, 401);
});
