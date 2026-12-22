import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { clientAddress, createAdmission, publicSettings } from '../admission.mjs';

const alice = '192.0.2.1';
const bob = '192.0.2.2';

function issue(gate, client, expected = 204, retry = '15') {
  const headers = new Map();
  let status, ended = false;
  gate.issue(client, {
    setHeader(name, value) { headers.set(name.toLowerCase(), value); },
    writeHead(code) { status = code; return this; },
    end() { ended = true; },
  });
  assert.equal(status, expected);
  assert.ok(ended);
  if (expected === 429) {
    assert.equal(headers.get('retry-after'), retry);
    assert.ok(!headers.has('set-cookie'));
  }
  return headers.get('set-cookie');
}

test('public mode requires an exact HTTPS origin, absolute socket and JPEG', () => {
  const origin = 'https://stream.example';
  const socket = resolve('stream.sock');
  assert.deepEqual(publicSettings(), {});
  for (const transport of [undefined, 'jpeg']) {
    assert.deepEqual(publicSettings(origin, socket, transport), { publicOrigin: origin, socket, transport: 'jpeg' });
  }
  for (const args of [
    [origin], [undefined, socket], [origin, 'stream.sock'], [origin, socket, 'webrtc'],
    ['http://stream.example', socket], [origin + '/', socket], [origin + '/demo', socket],
    [origin + '?query', socket], [origin + '#fragment', socket], ['https://user@stream.example', socket],
  ]) assert.throws(() => publicSettings(...args));
});

test('visitor identity requires HTTPS and a single client IP from the proxy', () => {
  const https = { 'x-forwarded-proto': 'https' };
  assert.equal(clientAddress({ ...https, 'x-softn-client-ip': alice, 'x-forwarded-for': bob }), alice);
  assert.equal(clientAddress({ ...https, 'x-forwarded-for': alice }), null);
  for (const proto of [undefined, 'http', 'https, http']) {
    assert.equal(clientAddress({ 'x-forwarded-proto': proto, 'x-softn-client-ip': alice }), null);
  }
  for (const value of ['', [alice], alice + ', ' + bob, alice + ':5000', 'example.com', 'fe80::1%eth0']) {
    assert.equal(clientAddress({ ...https, 'x-softn-client-ip': value }), null);
  }
});

const address = ip => clientAddress({ 'x-forwarded-proto': 'https', 'x-softn-client-ip': ip });

test('IPv4-mapped addresses preserve the original IPv4 admission identity', () => {
  assert.equal(address('::ffff:192.0.2.1'), alice);
  assert.equal(address('0:0:0:0:0:ffff:c000:202'), bob);
});

test('temporary IPv6 addresses in the same /64 share one admission limit', () => {
  const first = address('2001:0DB8:0000:0000:1111:2222:3333:4444');
  const other = address('2001:db8:0:1::1');
  assert.ok(first);
  assert.ok(other);
  assert.equal(address('2001:db8::1'), first);
  assert.notEqual(other, first);
  const gate = createAdmission(2, 1);
  const release = gate.begin(first);
  issue(gate, address('2001:db8::abcd'), 429, '1');
  issue(gate, other);
  release();
});

test('a secure host cookie is single use, client bound and independent of other cookies', () => {
  const gate = createAdmission(2, 1);
  const [cookie, ...attributes] = issue(gate, alice).split('; ');
  assert.ok(/^__Host-softn-join=[A-Za-z0-9_-]{43}$/.test(cookie));
  assert.deepEqual(new Set(attributes), new Set(['Secure', 'HttpOnly', 'Path=/', 'SameSite=Strict', 'Max-Age=20']));
  assert.equal(gate.consume(alice), false);
  assert.equal(gate.consume(alice, 'other-' + cookie), false);
  assert.equal(gate.consume(alice, cookie + 'x'), false);
  assert.equal(gate.consume(bob, cookie), false);
  assert.equal(gate.consume(alice, 'theme=dark; ' + cookie + '; lang=en'), true);
  assert.equal(gate.consume(alice, cookie), false);
});

test('independent grants expire after 20 seconds, even without another issue', () => {
  let time = 0;
  const gate = createAdmission(2, 1, () => time);
  const one = issue(gate, alice).split(';')[0];
  const two = issue(gate, alice).split(';')[0];
  assert.ok(one !== two);
  time = 19_999;
  assert.equal(gate.consume(alice, one), true);
  time++;
  assert.equal(gate.consume(alice, two), false);
});

test('the rolling minute limit allows six grants per visitor and sixty overall', () => {
  let time = 0;
  const gate = createAdmission(2, 1, () => time);
  for (let i = 0; i < 6; i++) issue(gate, alice);
  issue(gate, alice, 429);
  time = 1_000;
  for (let i = 0; i < 54; i++) issue(gate, '192.0.2.' + (i + 3));
  time = 59_999;
  issue(gate, bob, 429);
  time++;
  for (let i = 0; i < 6; i++) issue(gate, alice);
  const release = gate.begin(alice);
  issue(gate, alice, 429, '15');
  release();
  issue(gate, bob, 429);
  time = 61_000;
  issue(gate, bob);
});

test('both issue and begin enforce capacity, and each session releases exactly once', () => {
  const gate = createAdmission(2, 1);
  const endAlice = gate.begin(alice);
  // Full, and not refused for asking too often: come back as soon as a session has closed.
  issue(gate, alice, 429, '1');
  assert.equal(gate.begin(alice), null);
  const endBob = gate.begin(bob);
  const third = '192.0.2.3';
  issue(gate, third, 429, '1');
  assert.equal(gate.begin(third), null);
  endAlice();
  issue(gate, alice);
  const endNext = gate.begin(alice);
  endAlice();
  assert.equal(gate.begin(third), null);
  endBob();
  assert.equal(gate.begin(alice), null);
  const endThird = gate.begin(third);
  endThird();
  endNext();
});
