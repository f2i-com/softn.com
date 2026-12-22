/**
 * The tables behind agent access that a stranger's request writes to: pairings,
 * sign-in attempts, and the MCP server's counters, consent forms and clients.
 * Each is bounded, and when one was full it refused everybody, the owner too.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { skip, startServer } from './helpers/harness.mjs';

const password = 'only for local tests ' + randomBytes(16).toString('hex');
const sha = (verifier) => createHash('sha256').update(verifier).digest('base64url');
const soon = () => Math.floor(Date.now() / 1000) + 100;

async function fixture(t) {
  const s = await startServer({ env: { SOFTN_AGENT_PASSWORD: password }, config: { trustedProxies: ['127.0.0.1'] }, prefix: 'softn-tables-' });
  t.after(() => s.stop());
  /** A request to the browser side of agent access from an address of the caller's choosing. */
  const from = (ip, verb, body = {}, headers = {}) =>
    s.api('POST', '/api/admin/agent/' + verb, { headers: { Origin: s.base, 'X-Forwarded-For': ip, ...headers }, body });
  const dir = path.join(s.dataDir, 'agent-access');
  return { ...s, from, attempts: path.join(dir, 'attempts.json'), journal: path.join(dir, 'grants.json') };
}

test('strangers asking for pairings neither keep the owner from one nor push out the one that waits', skip, async (t) => {
  const s = await fixture(t);
  const flood = async (each) => {
    for (const ip of ['198.51.100.7', '203.0.113.9', '192.0.2.44', '2001:db8:5:1::9'])
      for (let i = 0; i < each; i++) assert.equal((await s.from(ip, 'pair', { challenge: sha(String(i)) })).status, 200);
  };
  await flood(17);
  const verifier = randomBytes(32).toString('base64url');
  const pair = await s.from('100.64.1.1', 'pair', { challenge: sha(verifier) });
  assert.equal(pair.status, 200, pair.text);
  await flood(2);
  const login = await s.from('100.64.1.1', 'login', { password });
  assert.equal(login.status, 200, login.text);
  const { id, code } = pair.json;
  const granted = await s.from('100.64.1.1', 'grant', { id, code, apps: '*', scopes: ['read'], minutes: 15, autonomous: false }, { 'X-SoftN-Owner': login.json.token });
  assert.equal(granted.status, 200, granted.text);
  await flood(1);
  const claim = await s.from('100.64.1.1', 'claim', { id, verifier });
  assert.equal(claim.status, 200, claim.text);
  assert.ok(claim.json.token);
  assert.ok(Object.keys(JSON.parse(fs.readFileSync(s.journal, 'utf8')).pairs).length <= 64);
});

test('the owner signs in however many addresses have tried, and one network\'s guesses stay bounded', skip, async (t) => {
  const s = await fixture(t);
  // The table as 2,048 addresses in thirty networks leave it, each after one wrong password.
  assert.equal((await s.from('198.51.100.7', 'login', { password: 'wrong' })).status, 401);
  const full = Object.fromEntries(Array.from({ length: 2048 }, (_, i) => [`password:stranger-${i}`, { expires: soon(), count: 1, network: `n${i % 30}` }]));
  fs.writeFileSync(s.attempts, JSON.stringify(full));
  const login = await s.from('100.64.1.1', 'login', { password });
  assert.equal(login.status, 200, login.text);
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(s.attempts, 'utf8'))).length, 2048, 'and the table does not grow');

  // An IPv6 /48 holds 65,536 of the /64s an address is counted as, so it had as many times ten guesses.
  fs.writeFileSync(s.attempts, '{}');
  let refused = 0;
  for (let i = 0; i < 130; i++) {
    const r = await s.from(`2001:db8:7:${i.toString(16)}::1`, 'login', { password: 'wrong' });
    if (r.status === 429) { refused++; assert.ok(r.json.retryAfter > 0); } else assert.equal(r.status, 401);
  }
  assert.equal(refused, 30, 'a hundred in five minutes for the network');
  assert.equal((await s.from('2001:db8:8::1', 'login', { password })).status, 200, 'another network is not held to it');
});

test('one address that keeps asking uses up its own share of its network\'s requests, and no neighbour\'s', skip, async (t) => {
  // Refused requests were counted too, and 125 from one address shut out everyone else in its /24 or /48.
  const s = await fixture(t);
  const register = (ip) => s.api('POST', '/api/admin/oauth/register', { headers: { 'X-Forwarded-For': ip }, body: { client_name: 'Client', redirect_uris: ['https://client.example.com/back'], token_endpoint_auth_method: 'none' } });
  const answers = [];
  for (let i = 0; i < 125; i++) answers.push((await register('203.0.113.200')).status);
  assert.deepEqual(answers, [...Array(12).fill(201), ...Array(113).fill(429)]);
  const neighbour = await register('203.0.113.9');
  assert.equal(neighbour.status, 201, neighbour.text);
});

test('an MCP client is registered, approved and connected with every table full of strangers\' entries', skip, async (t) => {
  const s = await fixture(t);
  const at = (ip) => ({ 'X-Forwarded-For': ip });
  const uri = 'https://client.example.com/back';
  const register = (ip) => s.api('POST', '/api/admin/oauth/register', { headers: at(ip), body: { client_name: 'Client', redirect_uris: [uri], token_endpoint_auth_method: 'none' } });
  const mine = await register('100.64.1.1');
  assert.equal(mine.status, 201, mine.text);
  const client = mine.json.client_id;

  const fill = (edit) => {
    const data = JSON.parse(fs.readFileSync(s.journal, 'utf8'));
    edit(data.oauth);
    fs.writeFileSync(s.journal, JSON.stringify(data));
  };
  const strangers = (n, entry) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`stranger-${i}`, { ...entry, network: `n${i % 7}` }]));
  fill((o) => {
    o.rates = strangers(2048, { expires: soon(), count: 1 });
    o.forms = strangers(256, { client, uri, expires: soon() });
    o.clients = { ...o.clients, ...strangers(255, { name: 'x', uris: [uri], auth: 'none', expires: soon(), digest: null }) };
  });
  // One more registration makes room among the strangers' own, though the owner's client is the oldest that waits.
  assert.equal((await register('198.51.100.7')).status, 201);
  assert.ok(JSON.parse(fs.readFileSync(s.journal, 'utf8')).oauth.clients[client], 'the client the owner is about to approve is still there');

  const verifier = randomBytes(40).toString('base64url');
  const resource = s.base + '/api/admin/mcp';
  const query = new URLSearchParams({ client_id: client, redirect_uri: uri, resource, response_type: 'code', code_challenge_method: 'S256', code_challenge: sha(verifier) }).toString();
  const page = await s.api('GET', '/api/admin/oauth/authorize', { query, headers: at('100.64.1.1') });
  assert.equal(page.status, 200, page.text);
  fill((o) => {
    // Everything filled again while the owner reads the form.
    const [ticket] = Object.keys(o.forms).filter((k) => !k.startsWith('stranger-'));
    o.forms = { [ticket]: o.forms[ticket], ...strangers(255, { client, uri, expires: soon() }) };
    o.rates = strangers(2048, { expires: soon(), count: 1 });
  });
  assert.equal((await s.api('GET', '/api/admin/oauth/authorize', { query, headers: at('198.51.100.7') })).status, 200, 'a stranger asks once more');
  const answer = await fetch(s.base + '/api/admin/oauth/authorize', {
    method: 'POST', redirect: 'manual',
    headers: { Origin: s.base, 'Content-Type': 'application/x-www-form-urlencoded', ...at('100.64.1.1') },
    body: new URLSearchParams({ ticket: page.text.match(/name="ticket" value="([\w-]{43})"/)[1], password, decision: 'allow', minutes: '15', all: '1', confirm_all: 'ALL', scope_read: '1' }),
  });
  assert.equal(answer.status, 303, await answer.text());
  const code = new URL(answer.headers.get('location')).searchParams.get('code');
  const token = await s.api('POST', '/api/admin/oauth/token', {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...at('100.64.1.1') },
    raw: new URLSearchParams({ grant_type: 'authorization_code', client_id: client, code, resource, redirect_uri: uri, code_verifier: verifier }).toString(),
  });
  assert.equal(token.status, 200, token.text);
  assert.ok(token.json.access_token);
});
