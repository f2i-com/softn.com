// Optional end-to-end check with the official MCP client and real Chromium consent.
// Install the SDK in .cache/softn-mcp-check as documented in AGENT_EDITING.md.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { chromium } from '@playwright/test';
import { startServer } from '../../apps/softn-api/test/helpers/harness.mjs';

const sdk = createRequire(new URL('../../.cache/softn-mcp-check/verify.cjs', import.meta.url));
const { Client } = sdk('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = sdk('@modelcontextprotocol/sdk/client/streamableHttp.js');
const { auth } = sdk('@modelcontextprotocol/sdk/client/auth.js');

test('MCP discovery, OAuth, scoped edit, separate approval, publication and revocation', { timeout: 60000 }, async t => {
  const password = randomBytes(32).toString('hex');
  const site = await startServer({ env: {
    SOFTN_AGENT_PASSWORD: password, SOFTN_AGENT_ENV_FILE: '', SOFTN_AGENT_PASSWORD_HASH: '', SOFTN_AGENT_ORIGIN: '',
  } });
  t.after(() => site.stop());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const callbackServer = createServer((_req, res) => res.end('Authorization complete'));
  await new Promise(resolve => callbackServer.listen(0, '127.0.0.1', resolve));
  t.after(() => callbackServer.close());
  const redirectUrl = 'http://127.0.0.1:' + callbackServer.address().port + '/callback';
  const serverUrl = new URL(site.base + '/api/admin/mcp');
  const state = randomBytes(24).toString('hex');
  let consentURL, verifier, tokens, info;
  const provider = {
    redirectUrl, state: () => state,
    clientMetadata: {
      client_name: 'SoftN local test', redirect_uris: [redirectUrl],
      grant_types: ['authorization_code'], response_types: ['code'], token_endpoint_auth_method: 'none',
    },
    clientInformation: () => info,
    saveClientInformation: value => { info = value; },
    tokens: () => tokens,
    saveTokens: value => { tokens = value; },
    redirectToAuthorization: url => { consentURL = url; },
    saveCodeVerifier: value => { verifier = value; },
    codeVerifier: () => verifier,
  };
  const { app } = await site.publish('SDK Harbour', {}, { category: 'tools' });
  await site.publish('Outside this grant');
  assert.equal(await auth(provider, { serverUrl }), 'REDIRECT');
  assert.equal(consentURL.origin, site.base);
  const page = await browser.newPage();
  const response = await page.goto(consentURL.href);
  assert.equal(response.status(), 200);
  await page.locator('input[name=apps]').fill(app.slug);
  for (const scope of ['read', 'draft', 'publish']) await page.locator('input[name=scope_' + scope + ']').check();
  await page.locator('input[name=password]').fill(password);
  await page.locator('button[value=allow]').click();
  await page.waitForURL(url => url.origin + url.pathname === redirectUrl);
  const callback = new URL(page.url());
  assert.equal(callback.searchParams.get('state'), state);
  assert.equal(await auth(provider, { serverUrl, authorizationCode: callback.searchParams.get('code') }), 'AUTHORIZED');
  assert.equal(tokens.refresh_token, undefined);
  const client = new Client({ name: 'SoftN integration', version: '1.0.0' });
  t.after(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(serverUrl, { authProvider: provider }));
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name).sort(),
    ['list_apps', 'list_files', 'read_file', 'edit_files', 'review_changes', 'publish_version'].sort());
  async function invoke(name, args) {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, false, result.content[0].text);
    return result.structuredContent;
  }
  const { apps } = await invoke('list_apps', {});
  assert.deepEqual(apps.map(item => item.slug), [app.slug]);
  const edit = await invoke('edit_files', {
    slug: app.slug, expectedVersion: 1, files: [{ path: 'ui/main.ui', text: '<App><Text>Verified by MCP</Text></App>' }],
  });
  const args = { slug: app.slug, expectedVersion: 1, digest: edit.digest, requestId: 'publish-1' };
  const pending = await invoke('publish_version', args);
  assert.equal(pending.approvalRequired, true);
  async function owner(verb, body, token = '') {
    const reply = await site.api('POST', '/api/admin/agent/' + verb, {
      body, headers: { 'X-SoftN-Owner': token, Origin: site.base },
    });
    assert.equal(reply.status, 200, reply.json?.error);
    return reply.json;
  }
  const login = await owner('login', { password });
  const { sessions } = await owner('manage', {}, login.token);
  assert.equal(sessions[0].pending[0].digest, pending.digest);
  const id = sessions[0].id;
  await owner('approve', { id, digest: pending.digest }, login.token);
  assert.equal((await invoke('publish_version', args)).app.version, 2);
  assert.equal((await invoke('publish_version', args)).replayed, true);
  const file = await invoke('read_file', { slug: app.slug, path: 'ui/main.ui' });
  assert.match(JSON.stringify(file), /Verified by MCP/);
  await owner('revoke', { id }, login.token);
  const denied = await fetch(serverUrl, {
    method: 'POST', headers: { Authorization: 'Bearer ' + tokens.access_token, 'Content-Type': 'application/json' }, body: '{}',
  });
  assert.equal(denied.status, 401);
});
