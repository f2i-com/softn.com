import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempDisposable, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import test from 'node:test';
import { options, startHost } from '../server.mjs';

const origin = 'https://pit.example';
const alice = '192.0.2.1', bob = '192.0.2.2';

// Exercise the real HTTP and admission handlers. Only the guest process is a stub.
async function fixture(t, closing) {
  const dir = await mkdtempDisposable(join(tmpdir(), 'softn-poll-'));
  t.after(() => dir.remove());
  const socketPath = process.platform === 'win32' ? '\\\\.\\pipe\\softn-' + randomUUID() : join(dir.path, 'host.sock');
  const archive = join(dir.path, 'private.softn');
  await writeFile(archive, 'private fixture');
  const sessions = [];
  const host = await startHost(options([
    '--app', archive, '--socket', socketPath, '--public-origin', origin, '--transport', 'https',
    '--sessions', '2', '--per-ip', '1', '--views', 'dispatch', '--path', '/?embed=1',
  ]), async (ws, settings) => {
    const input = [];
    ws.on('message', raw => input.push(JSON.parse(raw.toString())));
    const closed = once(ws, 'close');
    sessions.push({ ws, settings, input, closed });
    await closed;
    await closing;
  });
  t.after(() => host.close());

  async function post(route, { ip = alice, cookie, channel, body = '', headers = {} } = {}) {
    const req = request({
      socketPath, path: '/demo/' + route, method: 'POST', agent: false, signal: AbortSignal.timeout(10_000),
      headers: {
        host: 'pit.example', origin, 'x-forwarded-proto': 'https', 'x-softn-client-ip': ip,
        'sec-fetch-site': 'same-origin', 'x-softn-viewer': '1', 'content-length': Buffer.byteLength(body),
        ...(cookie && { cookie }), ...(channel && { 'x-softn-channel': channel }),
        ...(route === 'input' && { 'content-type': 'application/json' }), ...headers,
      },
    });
    const response = once(req, 'response');
    req.end(body);
    const [res] = await response;
    return { status: res.statusCode, headers: res.headers, body: await buffer(res) };
  }

  async function grant(ip = alice) {
    const { status, headers } = await post('session', { ip });
    assert.equal(status, 204);
    assert.equal(headers['x-softn-transport'], 'https');
    return headers['set-cookie'][0].split(';')[0];
  }

  async function connect(ip = alice, cookie) {
    const reply = await post('connect?w=960&h=540&view=dispatch', { ip, cookie: cookie ?? await grant(ip) });
    assert.equal(reply.status, 204);
    const channel = reply.headers['x-softn-channel'];
    assert.ok(channel);
    return channel;
  }
  return { post, grant, connect, sessions };
}

test('HTTPS polling delivers control messages, JPEG bytes and ordered input, then ends the guest', async t => {
  const { post, connect, sessions } = await fixture(t);
  const channel = await connect();
  const { ws, settings, input, closed } = sessions[0];
  assert.deepEqual([settings.width, settings.height, settings.initialPath], [960, 540, '/?embed=1&view=dispatch']);
  ws.send(JSON.stringify({ type: 'ready' }));
  const control = await post('frame', { channel });
  assert.equal(control.status, 200);
  assert.match(control.headers['content-type'], /^application\/json/);
  assert.deepEqual(JSON.parse(control.body), { type: 'ready' });
  const jpeg = Buffer.from([0xff, 0xd8, 0, 0x80, 0xff, 0xd9]);
  ws.send(jpeg);
  const frame = await post('frame', { channel });
  assert.equal(frame.status, 200);
  assert.equal(frame.headers['content-type'], 'image/jpeg');
  assert.deepEqual(frame.body, jpeg);
  const clicks = ['down', 'up'].map(action => ({ type: 'pointer', action, x: 0.5, y: 0.5 }));
  assert.equal((await post('input', { channel, body: JSON.stringify(clicks) })).status, 204);
  assert.deepEqual(input, clicks);
  assert.equal((await post('end', { channel })).status, 204);
  await closed;
  assert.equal((await post('frame', { channel })).status, 410);
});

test('connect consumes one grant and binds each channel to the admitted viewer', async t => {
  const { post, grant, connect, sessions } = await fixture(t);
  const foreign = { origin: 'https://other.example' };
  assert.equal((await post('session', { headers: foreign })).status, 403);
  assert.equal((await post('connect')).status, 403);
  const cookie = await grant();
  assert.equal((await post('connect', { cookie, ip: bob })).status, 403);
  const channel = await connect(alice, cookie);
  assert.equal((await post('connect', { cookie })).status, 403);
  assert.equal((await post('frame', { channel, headers: foreign })).status, 403);
  assert.equal((await post('frame', { channel, headers: { 'x-softn-viewer': '0' } })).status, 403);
  assert.equal((await post('frame')).status, 410);
  assert.equal((await post('frame', { channel: 'invalid' })).status, 410);
  assert.equal((await post('end', { channel, ip: bob })).status, 410);
  assert.equal((await post('session')).status, 429);
  assert.notEqual(await connect(bob), channel);
  assert.equal((await post('session', { ip: '192.0.2.3' })).status, 503);
  assert.equal((await post('end', { channel })).status, 204);
  await sessions[0].closed;
  assert.notEqual(await connect(), channel);
  assert.equal(sessions.length, 3);
});

test('input requires a bounded JSON batch and forwards no partial invalid input', async t => {
  const { post, connect, sessions } = await fixture(t);
  const channel = await connect();
  const key = { type: 'key', key: 'Enter' };
  const valid = JSON.stringify(Array(16).fill(key));
  const oversized = JSON.stringify(Array(12).fill({ type: 'text', text: '界'.repeat(240) }));
  for (const [body, headers] of [
    ['{'], [JSON.stringify(key)], [JSON.stringify([key, null])], [JSON.stringify(Array(17).fill(key))],
    [oversized], [valid, { 'content-type': 'text/plain' }],
  ]) {
    const { status } = await post('input', { channel, body, headers });
    assert.ok(status >= 400 && status < 500, 'Expected invalid input to be refused, received ' + status);
  }
  assert.deepEqual(sessions[0].input, []);
  assert.equal((await post('input', { channel, body: valid })).status, 204);
  assert.equal(sessions[0].input.length, 16);
});

test('an idle frame request times out without ending the channel', { timeout: 12_000 }, async t => {
  const { post, connect } = await fixture(t);
  const channel = await connect();
  const started = performance.now();
  const idle = await post('frame', { channel });
  assert.equal(idle.status, 204);
  assert.equal(idle.body.length, 0);
  assert.ok(performance.now() - started >= 4500);
  assert.equal((await post('end', { channel })).status, 204);
});

test('a viewer that was not waiting when its session ended is told why', async t => {
  const { post, connect, sessions } = await fixture(t);
  const channel = await connect();
  sessions[0].ws.close(4010);
  for (const route of ['frame', 'input', 'frame']) {
    const { status, headers } = await post(route, { channel, body: route === 'input' ? '[{"type":"key","key":"Enter"}]' : '' });
    assert.deepEqual([status, headers['x-softn-close']], [410, '4010']);
  }
  const other = await post('frame', { channel, ip: bob });
  assert.deepEqual([other.status, other.headers['x-softn-close']], [410, undefined]);
  assert.equal((await post('frame', { channel: 'invalid' })).headers['x-softn-close'], undefined);

  // The session ends over the first message of a batch: the rest of it is refused with the reason.
  const second = await connect();
  sessions[1].ws.on('message', () => sessions[1].ws.close(4002));
  const batch = await post('input', { channel: second, body: JSON.stringify(Array(3).fill({ type: 'key', key: 'F5' })) });
  assert.deepEqual([batch.status, batch.headers['x-softn-close']], [410, '4002']);
});

test('a reloaded page is told to come back in a second while its last session closes', async t => {
  const closing = Promise.withResolvers();
  t.after(() => closing.resolve());
  const { post, connect } = await fixture(t, closing.promise);
  const channel = await connect();
  await post('end', { channel });
  const again = await post('session');
  assert.deepEqual([again.status, again.headers['retry-after']], [429, '1']);
  await connect(bob);
  const full = await post('session', { ip: '192.0.2.3' });
  assert.deepEqual([full.status, full.headers['retry-after']], [503, '1']);
  closing.resolve();
  await new Promise(resolve => setImmediate(resolve));
  await connect();
});
