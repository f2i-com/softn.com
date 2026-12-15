import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { chromium } from 'playwright';
import { streamFrames } from '../media.mjs';
import { runSession } from '../session.mjs';

const settings = {
  publicOrigin: 'https://stream.example', transport: 'webrtc',
  width: 1280, height: 720, fps: 30, idle: 60, lifetime: 120,
};

async function stream(t) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'] });
  const sent = [], stopped = [];
  const ws = Object.assign(new EventEmitter(), {
    readyState: 1, bufferedAmount: 0, send: data => sent.push(data),
  });
  const cdp = Object.assign(new EventEmitter(), {
    send: t.mock.fn(async () => {}), detach: t.mock.fn(async () => {}),
  });
  const page = { context: () => ({ newCDPSession: async () => cdp }) };
  const browser = { newContext: t.mock.fn() };
  const abort = new AbortController();
  const signal = await streamFrames(page, browser, ws, settings, code => stopped.push(code), abort.signal);
  const frame = size => cdp.emit('Page.screencastFrame', {
    data: Buffer.alloc(size).toString('base64'), sessionId: 1,
  });
  return { ws, cdp, browser, frame, sent, signal, stopped, abort, clock: t.mock.timers };
}

test('a public origin forces JPEG at up to 15 fps without an encoder or signalling', async t => {
  const { ws, browser, cdp, signal, sent, frame, clock } = await stream(t);
  assert.equal(browser.newContext.mock.callCount(), 0);
  assert.deepEqual(cdp.send.mock.calls[0].arguments, ['Page.startScreencast', {
    format: 'jpeg', quality: 78, maxWidth: 1280, maxHeight: 720, everyNthFrame: 1,
  }]);
  for (const type of ['offer', 'answer', 'playing', 'fallback']) assert.equal(signal({ type }), false);
  frame(100);
  clock.tick(66);
  assert.equal(sent.length, 0);
  clock.tick(1);
  assert.ok(Buffer.isBuffer(sent[0]));
  clock.tick(16_000);
  assert.equal(sent.length, 1, 'static screens should not resend frames');
  ws.emit('close');
  assert.equal(cdp.detach.mock.callCount(), 1);
  assert.equal(cdp.listenerCount('Page.screencastFrame'), 0);
});

test('public JPEG keeps only the latest frame through bandwidth and socket pressure', async t => {
  const { ws, frame, sent, clock, abort, cdp } = await stream(t);
  frame(750_000);
  clock.tick(67);
  frame(400_000);
  clock.tick(500);
  assert.equal(sent.length, 1);
  clock.tick(67);
  assert.equal(sent[1].length, 400_000, 'deliver the final frame once credit returns');
  ws.bufferedAmount = 150 * 1024;
  frame(100);
  clock.tick(500);
  frame(200);
  assert.equal(sent.length, 2);
  ws.bufferedAmount = 0;
  clock.tick(67);
  assert.deepEqual(sent.map(data => data.length), [750_000, 400_000, 200]);
  abort.abort();
  frame(300);
  clock.tick(2000);
  assert.equal(sent.length, 3);
  assert.equal(cdp.detach.mock.callCount(), 1);
});

test('large public frames spend future credit and have a hard size limit', async t => {
  const { ws, frame, sent, clock, stopped } = await stream(t);
  frame(1_200_000);
  clock.tick(67);
  frame(100);
  clock.tick(500);
  assert.equal(sent.length, 1);
  clock.tick(200);
  assert.equal(sent.length, 2);
  frame(1_500_001);
  assert.deepEqual(stopped, [4010]);
  ws.emit('close');
});

test('public signalling and disconnects during launch close the guest as soon as it starts', async t => {
  const pending = [];
  t.mock.method(chromium, 'launch', () => pending.shift().promise);
  for (const type of ['answer', 'playing', 'fallback', 'close']) {
    const launch = Promise.withResolvers();
    pending.push(launch);
    const close = t.mock.fn(async () => {});
    const ws = Object.assign(new EventEmitter(), { readyState: 1, send() {}, close: t.mock.fn() });
    const session = runSession(ws, settings);
    if (type === 'close') {
      ws.readyState = 3;
      ws.emit('close');
    } else {
      ws.emit('message', Buffer.from(JSON.stringify({ type })), false);
    }
    launch.resolve({ close });
    await session;
    if (type !== 'close') assert.deepEqual(ws.close.mock.calls[0].arguments, [4002]);
    assert.equal(close.mock.callCount(), 1);
  }
});
