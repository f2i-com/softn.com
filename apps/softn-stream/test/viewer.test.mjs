import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { admit, startPolling } from '../public/poll.js';

/** The browser's `fetch`, answered by `reply(route, body)` with [status, headers, body]. */
function network(t, reply) {
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (path, { body }) => {
    const route = path.replace(/^\/demo\//, '').split('?')[0];
    asked.push(route);
    const [status, headers, content] = await reply(route, body && JSON.parse(body)) ?? [204];
    return new Response(content ?? null, { status, headers });
  });
  return asked;
}

/** Asks for a session, with the clock moved on by `tick` for as long as it waits. */
async function admission(t, reply, { seconds = 20, controller = new AbortController() } = {}) {
  let now = 0;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(performance, 'now', () => now);
  const asked = network(t, reply);
  const ended = [];
  let result;
  const done = admit(controller.signal, code => { ended.push(code); }).then(value => { result = value; });
  for (let i = 0; i < seconds * 10; i++) {
    for (let n = 0; n < 3; n++) await settle();
    now += 100;
    t.mock.timers.tick(100);
  }
  await done;
  t.mock.timers.reset();
  t.mock.restoreAll();
  return { result, ended, asked: asked.length };
}

test('a page loaded again waits for its last session to close, and gives up on a busy host', async t => {
  const granted = [204, { 'X-SoftN-Transport': 'https' }];
  const soon = [429, { 'Retry-After': '1' }], full = [503, { 'Retry-After': '1' }];
  const replies = [soon, full, soon, granted];
  assert.deepEqual(await admission(t, () => replies.shift()), { result: 'https', ended: [], asked: 4 });
  // Still full after eight seconds.
  const busy = await admission(t, () => soon);
  assert.deepEqual([busy.result, busy.ended], [undefined, [4003]]);
  assert.ok(busy.asked >= 6 && busy.asked <= 9, 'asked ' + busy.asked + ' times');
  // One that asks too often is told so at once, as is one refused, or answered by something else on the way.
  for (const [reply, code] of [
    [[429, { 'Retry-After': '15' }], 4003], [[503, {}], 4003], [[403, { 'Retry-After': '1' }], 'refused'], [[404], 'unavailable'],
  ]) assert.deepEqual(await admission(t, () => reply), { result: undefined, ended: [code], asked: 1 });
  // Closed while it waits: nothing more is asked or said.
  const controller = new AbortController();
  const left = await admission(t, () => { setImmediate(() => controller.abort()); return soon; }, { controller });
  assert.deepEqual(left, { result: undefined, ended: [], asked: 1 });
});

test('a scroll that waits for a slow connection is sent as one message of the same length', async t => {
  const batches = [];
  let release;
  network(t, async (route, body) => {
    if (route === 'connect') return [204, { 'X-SoftN-Channel': 'channel' }];
    if (route === 'frame') return new Promise(() => {});
    if (route === 'input') {
      batches.push(body);
      await new Promise(resolve => { release = resolve; });
    }
  });
  const controller = new AbortController();
  t.after(() => controller.abort());
  const ended = [];
  const ready = Promise.withResolvers();
  const send = startPolling('', { signal: controller.signal, connected: ready.resolve, receive() {}, finish: code => ended.push(code) });
  await ready.promise;
  const key = { type: 'key', key: 'Enter' };
  send(key);
  await settle();
  const wheel = (x, dx, dy) => ({ type: 'wheel', x, y: 0.5, dx, dy });
  for (let i = 0; i < 100; i++) assert.equal(send(wheel(i / 100, 1, 10)), true);
  for (let i = 0; i < 3; i++) send(wheel(0.5, 0, 500));
  send(key);
  send(wheel(0.5, 0, -7));
  release();
  while (batches.length < 2) await settle();
  // One message may scroll 1,200 at most: past that another is begun.
  assert.deepEqual(batches, [[key], [
    wheel(0.99, 100, 1000), wheel(0.5, 0, 1000), wheel(0.5, 0, 500), key, wheel(0.5, 0, -7),
  ]]);
  assert.deepEqual(ended, []);
});
