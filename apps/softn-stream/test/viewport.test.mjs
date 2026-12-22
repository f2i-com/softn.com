import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { sessionSettings } from '../server.mjs';
import { sessionInput, viewportSize } from '../session.mjs';

const config = { width: 800, height: 600, publicOrigin: 'https://stream.example', views: [] };

test('startup and resizing preserve aspect, even sizes and the public pixel budget', () => {
  for (const [w, h] of [[1920, 1080], [3440, 1440], [1600, 1080], [844, 260], [390, 844], [1170, 2532]]) {
    const { width, height } = sessionSettings(config, new URL('https://stream.example/?w=' + w + '&h=' + h));
    assert.deepEqual({ width, height }, viewportSize(w, h, config.publicOrigin));
    assert.ok(width >= 320 && width <= 1600 && height >= 300 && height <= 1080);
    assert.equal(width % 2 + height % 2, 0);
    assert.ok(width * height <= 1_450_000);
    assert.ok(Math.abs((width / height) / (w / h) - 1) < 0.004);
  }
  assert.deepEqual(viewportSize(1920, 1080, config.publicOrigin), { width: 1600, height: 900 });
  assert.deepEqual(viewportSize(844, 300), { width: 844, height: 300 });
  assert.deepEqual(viewportSize(1600, 1080), { width: 1600, height: 1080 });
  assert.deepEqual(viewportSize(Number.MAX_VALUE, 1), { width: 1600, height: 300 });
  assert.deepEqual(viewportSize(1, Number.MAX_VALUE), { width: 320, height: 1080 });
});

function controls(t, settings = config, wait, action) {
  const log = [];
  const controller = new AbortController();
  t.after(() => controller.abort());
  const page = {
    setViewportSize: async size => log.push(['viewport', size.width, size.height]),
    mouse: {
      move: async (x, y) => { log.push(['move', x, y]); await action?.(); },
      down: async () => { log.push(['down']); },
      wheel: async (dx, dy) => { log.push(['wheel', dx, dy]); await action?.(); },
    },
    context: () => ({
      async newCDPSession() {
        log.push('touch session');
        return { async send(_, { type, touchPoints }) { log.push([type, ...touchPoints]); } };
      },
    }),
  };
  const ws = { send: msg => log.push(JSON.parse(msg)) };
  const input = sessionInput(page, ws, settings, {
    signal: controller.signal,
    capture: { async resize(w, h) { log.push(['capture', w, h]); await wait; } },
    stop: code => log.push(code),
    onActivity() {},
  });
  return { log, input, controller };
}

test('the new viewport is acknowledged after capture restarts, before applying input', async t => {
  const capture = Promise.withResolvers();
  const { input, log } = controls(t, config, capture.promise);
  input({ type: 'resize', w: 1920, h: 1080 });
  input({ type: 'pointer', action: 'move', x: 0.5, y: 1 });
  await settle();
  assert.deepEqual(log, [['viewport', 1600, 900], ['capture', 1600, 900]]);
  capture.resolve();
  await settle();
  assert.deepEqual(log.slice(2), [{ type: 'resize', width: 1600, height: 900 }, ['move', 800, 899]]);
});

test('resize bursts keep the final size, with no duplicate restart or work after disconnect', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { input, log, controller } = controls(t);
  const resize = w => input({ type: 'resize', w, h: 600 });
  resize(800);
  assert.deepEqual(log, []);
  resize(900);
  for (let w = 901; w <= 1000; w++) resize(w);
  await settle();
  t.mock.timers.tick(249);
  assert.equal(log.length, 3);
  t.mock.timers.tick(1);
  await settle();
  assert.deepEqual(log.at(-1), { type: 'resize', width: 1000, height: 600 });
  resize(1100);
  t.mock.timers.tick(249);
  assert.equal(log.length, 6);
  controller.abort();
  t.mock.timers.tick(1000);
  await settle();
  assert.equal(log.length, 6);
});

test('touch contacts survive a viewport change and use the new pixel coordinates', async t => {
  const { input, log } = controls(t);
  const touch = action => input({ type: 'touch', action, x: 0.5, y: 0.5 });
  touch('down');
  input({ type: 'resize', w: 400, h: 800 });
  touch('move');
  touch('up');
  await settle();
  assert.deepEqual(log.slice(0, 2), ['touch session', ['touchStart', { x: 400, y: 300 }]]);
  assert.deepEqual(log.slice(5), [['touchMove', { x: 200, y: 400 }], ['touchEnd']]);
});

test('reject malformed resize requests and ignore resize for local transport', t => {
  const { input, log } = controls(t);
  for (const values of [{ w: 0 }, { h: -1 }, { w: '640' }, { h: Infinity }, { extra: true }]) {
    input({ type: 'resize', w: 640, h: 480, ...values });
  }
  assert.deepEqual(log, Array(5).fill(4002));
  const local = controls(t, { ...config, publicOrigin: undefined });
  local.input({ type: 'resize', w: 1280, h: 720 });
  assert.deepEqual(local.log, []);
});

// An action on the page takes about a frame, and a scroll sends a message for every one of them.
const frame = () => new Promise(resolve => setTimeout(resolve, 5));
const sum = (log, axis) => log.filter(([type]) => type === 'wheel').reduce((total, entry) => total + entry[axis], 0);

test('a long scroll keeps its distance and its session, however far the page falls behind', async t => {
  const { input, log } = controls(t, config, undefined, frame);
  // What the viewer sent for each frame of three seconds: a hover, and the scroll.
  for (let i = 0; i < 180; i++) {
    input({ type: 'pointer', action: 'move', x: 0.5, y: 0.5 });
    input({ type: 'wheel', x: 0.5, y: 0.5, dx: -1, dy: 30.5 });
    if (i % 10 === 9) await frame();
  }
  while (log.at(-1)?.[0] !== 'wheel' || sum(log, 2) < 180 * 30.5) {
    assert.ok(!log.includes(4002), 'closed as flooding');
    await frame();
  }
  assert.deepEqual([sum(log, 1), sum(log, 2)], [-180, 180 * 30.5]);
});

test('a scroll joins the one that waits, bounded message by message and at the later place', async t => {
  const { input, log } = controls(t);
  const wheel = (x, dx, dy) => input({ type: 'wheel', x, y: 0.5, dx, dy });
  input({ type: 'resize', w: 1000, h: 600 }); // Everything after it waits.
  wheel(0.1, 1e30, 700);
  wheel(0.2, 5, 700);
  input({ type: 'pointer', action: 'move', x: 0.9, y: 0.9 });
  wheel(0.3, -1e30, 700);
  input({ type: 'pointer', action: 'down', x: 0.5, y: 0.5 });
  wheel(0.4, 0, 1);
  input({ type: 'pointer', action: 'move', x: 0.6, y: 0.5 });
  await settle();
  assert.deepEqual(log.slice(3), [
    ['move', 300, 300], ['wheel', 5, 2100],
    ['move', 500, 300], ['down'], ['move', 400, 300], ['wheel', 0, 1], ['move', 600, 300],
  ]);
});

test('messages that cannot be joined still end a session that floods or sends nonsense', async t => {
  const capture = Promise.withResolvers();
  const flood = controls(t, config, capture.promise);
  flood.input({ type: 'resize', w: 1000, h: 600 });
  for (let i = 0; i < 41; i++) flood.input({ type: 'key', key: 'Enter' });
  assert.ok(!flood.log.includes(4002));
  flood.input({ type: 'wheel', x: 0.5, y: 0.5, dx: 0, dy: 1 });
  assert.ok(flood.log.includes(4002));
  capture.resolve();
  for (const wrong of [{ dy: 'far' }, { x: 2 }, { count: 9 }, { dx: null }]) {
    const { input, log } = controls(t);
    input({ type: 'resize', w: 1000, h: 600 });
    input({ type: 'wheel', x: 0.5, y: 0.5, dx: 0, dy: 1 });
    input({ type: 'wheel', x: 0.5, y: 0.5, dx: 0, dy: 1, ...wrong });
    input({ type: 'wheel', x: 0.5, y: 0.5, dx: 0, dy: 1 });
    await settle();
    assert.deepEqual(log.slice(3), [['move', 500, 300], ['wheel', 0, 1], 4002]);
  }
});
