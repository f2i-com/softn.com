import assert from 'node:assert/strict';
import test from 'node:test';
import { createInput } from '../input.mjs';
import { bindInput } from '../public/input.js';

function guest() {
  const calls = [];
  const record = name => async (...args) => { calls.push([name, ...args]); };
  const page = {
    mouse: { move: record('move'), down: record('down'), up: record('up'), wheel: record('wheel') },
    keyboard: { press: record('press'), insertText: record('insertText') },
    context: () => ({
      async newCDPSession(target) {
        assert.equal(target, page);
        calls.push(['session']);
        return { send: async (...args) => { calls.push(args); } };
      },
    }),
  };
  return { apply: createInput(page, { width: 800, height: 600 }), calls };
}

test('pointer input targets viewport pixels before each left button transition', async () => {
  const { apply, calls } = guest();
  assert.equal(await apply({ type: 'pointer', action: 'move', x: 0, y: 0 }), true);
  assert.equal(await apply({ type: 'pointer', action: 'down', x: 0.5, y: 0.25 }), true);
  assert.equal(await apply({ type: 'pointer', action: 'up', x: 1, y: 1 }), true);
  assert.deepEqual(calls, [
    ['move', 0, 0], ['move', 400, 150], ['down', { button: 'left' }],
    ['move', 799, 599], ['up', { button: 'left' }],
  ]);
});

test('a captured finger sends a single native gesture, coalesces moves and cancels on blur', () => {
  const view = new EventTarget();
  view.requestAnimationFrame = () => 1;
  view.cancelAnimationFrame = () => {};
  const surface = new EventTarget();
  surface.ownerDocument = { defaultView: view };
  surface.getBoundingClientRect = () => ({ left: 20, top: 10, width: 400, height: 300 });
  surface.focus = () => {};
  let captured;
  surface.setPointerCapture = id => { captured = id; };
  surface.hasPointerCapture = id => captured === id;
  surface.releasePointerCapture = () => { captured = null; };
  const controller = new AbortController();
  const sent = [];
  bindInput(surface, msg => { sent.push(msg); return true; }, controller.signal);
  const fire = (type, y, id = 1) => surface.dispatchEvent(Object.assign(new Event(type), {
    pointerType: 'touch', pointerId: id, isPrimary: id === 1, button: 0,
    clientX: 220, clientY: y,
  }));
  fire('pointerdown', 310);
  assert.equal(captured, 1);
  fire('pointerdown', 100, 2);
  fire('pointermove', 220);
  fire('pointermove', 160);
  fire('pointerup', 210, 2);
  fire('pointerup', 160);
  fire('pointerdown', 10);
  view.dispatchEvent(new Event('blur'));
  assert.equal(captured, null);
  controller.abort();
  fire('pointerdown', 150);
  assert.deepEqual(sent, [
    { type: 'touch', action: 'down', x: 0.5, y: 1 },
    { type: 'touch', action: 'move', x: 0.5, y: 0.5 },
    { type: 'touch', action: 'up', x: 0.5, y: 0.5 },
    { type: 'touch', action: 'down', x: 0.5, y: 0 },
    { type: 'touch', action: 'cancel', x: 0.5, y: 0 },
  ]);
});

test('native touch dispatch uses one guest session and ends with zero contacts', async () => {
  const { apply, calls } = guest();
  const touch = (action, x, y) => apply({ type: 'touch', action, x, y });
  assert.equal(await touch('down', 1, 1), true);
  assert.equal(await touch('move', 0.5, 0.25), true);
  assert.equal(await touch('up', 0.5, 0.25), true);
  assert.equal(await touch('down', 0, 0), true);
  assert.equal(await touch('cancel', 0, 0), true);
  assert.deepEqual(calls, [
    ['session'],
    ['Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 799, y: 599 }] }],
    ['Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 400, y: 150 }] }],
    ['Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }],
    ['Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 0, y: 0 }] }],
    ['Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }],
  ]);
});

test('touch commands reject orphan actions, extra contacts and protocol fields', async () => {
  const { apply, calls } = guest();
  const down = { type: 'touch', action: 'down', x: 0, y: 1 };
  for (const action of ['move', 'up', 'cancel', 'touchStart', 'constructor', ['down'], 0]) {
    assert.equal(await apply({ ...down, action }), false);
  }
  for (const extra of [{ id: 2 }, { touchPoints: [] }, { method: 'Input.dispatchTouchEvent' }]) {
    assert.equal(await apply({ ...down, ...extra }), false);
  }
  assert.deepEqual(calls, []);
  assert.equal(await apply(down), true);
  assert.equal(await apply(down), false);
  assert.equal(await apply({ ...down, action: 'move', x: -1 }), false);
  assert.equal(calls.length, 2);
});

test('wheel input targets the cursor and bounds each finite pixel delta', async () => {
  const { apply, calls } = guest();
  const wheel = { type: 'wheel', x: 0.25, y: 0.5 };
  assert.equal(await apply({ ...wheel, dx: -1e30, dy: 1e30 }), true);
  assert.equal(await apply({ ...wheel, dx: 0, dy: -7.5 }), true);
  assert.deepEqual(calls, [
    ['move', 200, 300], ['wheel', -1200, 1200],
    ['move', 200, 300], ['wheel', 0, -7.5],
  ]);
});

test('malformed pointer, touch or wheel messages do nothing, including no cursor motion', async () => {
  const { apply, calls } = guest();
  const pointer = { type: 'pointer', action: 'move', x: 0.5, y: 0.5 };
  const touch = { type: 'touch', action: 'down', x: 0.5, y: 0.5 };
  const wheel = { type: 'wheel', x: 0, y: 1, dx: 1, dy: 0 };
  for (const value of [null, false, [], {}, '0.2', undefined, NaN, Infinity, -Infinity, -0.01, 1.01]) {
    for (const base of [pointer, touch, wheel]) {
      assert.equal(await apply({ ...base, x: value }), false);
      assert.equal(await apply({ ...base, y: value }), false);
    }
    if (!Number.isFinite(value)) {
      assert.equal(await apply({ ...wheel, dx: value }), false);
      assert.equal(await apply({ ...wheel, dy: value }), false);
    }
  }
  for (const action of ['click', 'dblclick', 'wheel', 'constructor', ['down'], 0]) {
    assert.equal(await apply({ ...pointer, action }), false);
  }
  assert.equal(await apply({ ...pointer, action: 'down', button: 'right' }), false);
  assert.equal(await apply({ ...wheel, ctrlKey: true }), false);
  assert.deepEqual(calls, []);
});

test('only the listed navigation and editing keys reach keyboard.press', async () => {
  const { apply, calls } = guest();
  const allowed = [
    'Enter', 'Escape', 'Tab', 'Backspace', 'Delete', 'ArrowLeft', 'ArrowRight',
    'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown',
  ];
  for (const key of allowed) assert.equal(await apply({ type: 'key', key }), true);
  for (const key of ['Control', 'Meta', 'Alt', 'Shift', 'Control+v', 'Meta+o', 'Shift+Tab',
    'Paste', 'PrintScreen', 'F5', 'F12', 'a', 'enter', 'Enter\n', ['Enter'], null]) {
    assert.equal(await apply({ type: 'key', key }), false);
  }
  assert.equal(await apply({ type: 'key', key: 'Tab', modifiers: ['Alt'] }), false);
  assert.deepEqual(calls, allowed.map(key => ['press', key]));
});

test('plain text is inserted literally, with bounded length and no control characters', async () => {
  const { apply, calls } = guest();
  const valid = [' ', 'Pit 2 · 操作 🚛', 'Control+V', 'x'.repeat(256)];
  for (const text of valid) assert.equal(await apply({ type: 'text', text }), true);
  for (const text of [null, 7, ['hello'], {}, '', 'x'.repeat(257), '\u0000', 'a\nb', 'a\rb',
    '\t', '\u001b', '\u007f', '\u0085', '\u2028', '\u2029', '\u202e', '\ud800']) {
    assert.equal(await apply({ type: 'text', text }), false);
  }
  assert.deepEqual(calls, valid.map(text => ['insertText', text]));
});

test('nonmessages and unrelated APIs cannot invoke the page', async () => {
  const { apply, calls } = guest();
  for (const message of [null, undefined, 1, 'Enter', [], {}, Object.create({ type: 'key', key: 'Enter' }),
    { type: 'keyboard.press', key: 'Enter' }, { type: 'clipboard', text: 'x' },
    { type: 'file', path: 'x' }, { type: 'evaluate' }, { type: '__proto__' }]) {
    assert.equal(await apply(message), false);
  }
  assert.deepEqual(calls, []);
});

test('invalid viewport sizes fail before the page accepts input', () => {
  for (const width of [0, -1, 1.5, '800', NaN, Infinity]) {
    assert.throws(() => createInput({}, { width, height: 600 }), RangeError);
  }
});
