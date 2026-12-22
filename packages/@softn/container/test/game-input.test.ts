/**
 * Pointer lock and gamepads as an app's script finds them (guest-game-input.ts), run in the
 * engine with the page's side of them as it is: a game written for an ordinary browser is to
 * work unchanged.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mountSoftNContainer } from '../src/index';
import { agentChannels } from '../src/agent-channel';
import type { HostToWorkerMsg, SoftNContainerOptions, WorkerToHostMsg } from '../src/types';
import { ContainerWorkerSession } from '../src/worker-runtime';
import { pad, settle, useGamepads, useMouseCapture, view } from './fake-input';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENGINES = path.join(PKG_ROOT, 'dist', 'runtime', 'engines');

/** jsdom has no Worker, and a headless session runs in no other place: the session itself, spoken to by messages. */
class SessionWorker extends EventTarget {
  static last: SessionWorker;
  constructor() { super(); SessionWorker.last = this; }
  private readonly session = new ContainerWorkerSession((data: WorkerToHostMsg) => queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data }))));
  postMessage(data: HostToWorkerMsg): void { queueMicrotask(() => void this.session.handleMessage(data)); }
  terminate(): void { this.session.dispose(); }
}

async function open(body: string, script: string, more: Partial<SoftNContainerOptions> = {}, files: Record<string, string> = {}, headless = false) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const said: string[] = [];
  const options: SoftNContainerOptions = {
    isolation: 'inline',
    engineWasm: { lite: path.join(ENGINES, 'zipp-javascript-lite.wasm'), javascript: path.join(ENGINES, 'zipp-javascript.wasm') },
    permissionMode: 'deny',
    onConsole: (level, text) => said.push(`${level}: ${text}`),
    onError: (error) => said.push(`error: ${error.message}`),
    source: { 'index.html': `<!doctype html><html><body>${body}<pre id="out"></pre><script>var say = function (x) { document.getElementById('out').textContent += x + ' '; };\n${script}</script></body></html>`, ...files },
    ...more,
  };
  if (headless) agentChannels.set(Object.assign(options, { isolation: 'worker' }), { mode: 'headless', digest: '', nextRun: () => 1, open: () => undefined, report: () => undefined, stop: () => undefined });
  const handle = await mountSoftNContainer(host, options);
  const get = <T extends HTMLElement>(selector: string) => handle.shadowRoot.querySelector<T>(selector)!;
  return { handle, get, said, out: () => { const text = get('#out').textContent!.trim(); return text; } };
}
const send = (el: Element, type: string, init: MouseEventInit = {}): void => {
  const event = new MouseEvent(type, { bubbles: true, composed: true, ...init });
  // jsdom's mouse events carry no movement.
  for (const name of ['movementX', 'movementY'] as const) if (init[name] !== undefined) Object.defineProperty(event, name, { value: init[name] });
  el.dispatchEvent(event);
};
const click = (el: Element): void => { send(el, 'mousedown'); send(el, 'click'); };

let mouse: ReturnType<typeof useMouseCapture>;
let game: ReturnType<typeof useGamepads>;
beforeEach(() => { document.body.innerHTML = ''; mouse = useMouseCapture(); });
afterEach(() => { game?.restore(); mouse.restore(); vi.restoreAllMocks(); });

describe('pointer lock', () => {
  it('is asked for, held, moved with and let go of as a page does it', async () => {
    const app = await open('<canvas id="c"></canvas><button id="free">Free</button>', `
      var c = document.getElementById('c');
      say('pointerLockElement' in document); say(typeof c.requestPointerLock); say(document.pointerLockElement === null);
      c.addEventListener('click', function () { c.requestPointerLock({ unadjustedMovement: true }).then(function (x) { say('held:' + x + (document.pointerLockElement === c)); }); });
      document.addEventListener('pointerlockchange', function (e) { say('change:' + (document.pointerLockElement === c) + (e.target === document) + e.isTrusted); });
      document.onpointerlockchange = function (e) { say('on:' + (this === document)); };
      document.addEventListener('mousemove', function (e) { if (document.pointerLockElement === c) say(e.target.id + e.movementX + ',' + e.movementY); });
      document.getElementById('free').addEventListener('mouseup', function () { say(document.exitPointerLock()); });`);
    expect(app.out()).toBe('true function true');
    click(app.get('#c'));
    await settle(30);
    expect(mouse.asked.at(-1)!.options).toEqual({ unadjustedMovement: true });
    expect(app.out()).toBe('true function true change:truetruetrue on:true held:undefinedtrue');
    send(app.get('#c'), 'mousemove', { movementX: 12, movementY: -3 });
    send(app.get('#free'), 'mouseup');
    await settle(30);
    expect(mouse.held).toBeNull();
    expect(app.out()).toMatch(/held:undefinedtrue c12,-3 undefined change:falsetruetrue on:true$/);
    expect(app.said).toEqual([]);
    app.handle.dispose();
  });

  it('refused, it says so as a browser does: the event, and the promise', async () => {
    const app = await open('<canvas id="c"></canvas>', `
      var c = document.getElementById('c'), no = function (error) { say(error.name + (error instanceof DOMException)); };
      document.onpointerlockerror = function () { say('error:' + (document.pointerLockElement === null)); };
      c.requestPointerLock().catch(function (error) { no(error); document.createElement('div').requestPointerLock().catch(no); });
      document.exitPointerLock(); say(new MouseEvent('mousemove').movementX);`);
    await settle(30);
    expect(app.out()).toBe('0 error:true NotAllowedErrortrue error:true WrongDocumentErrortrue');
    expect(mouse.asked).toEqual([]);
    app.handle.dispose();
  });

  it('is of the page itself, and of an element in a shadow tree as each tree sees it', async () => {
    const app = await open('<section id="host"></section>', `
      var root = document.getElementById('host').attachShadow({ mode: 'open' });
      root.innerHTML = '<canvas id="in"></canvas>';
      var inside = root.getElementById('in'), next = [document.body, document.documentElement, inside], asked;
      document.addEventListener('click', function () { asked = next.shift(); asked.requestPointerLock().then(function () {
        say(document.pointerLockElement === (asked === inside ? document.getElementById('host') : asked)); say(root.pointerLockElement === (asked === inside ? inside : null)); }); });
      document.addEventListener('keydown', function (e) { if (e.key === 'x') { inside.remove(); say(document.pointerLockElement); } });`);
    const inside = app.get('#host').shadowRoot!.querySelector('canvas')!;
    for (let i = 0; i < 3; i++) { click(inside); await settle(30); }
    expect(app.out()).toBe('true true true true true true');
    expect(mouse.held).toBe(inside);
    // Taken off the page by the script: it holds nothing from that moment.
    inside.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true, composed: true }));
    await settle(30);
    expect(app.out()).toMatch(/ null$/);
    expect(mouse.held).toBeNull();
    app.handle.dispose();
  });

  it('is over at each question the container puts to the person, and when the app stops', async () => {
    vi.stubGlobal('Worker', SessionWorker);
    // The bars are in roots nothing on the page reaches: kept as they are attached.
    const roots: ShadowRoot[] = [];
    const attach = Element.prototype.attachShadow;
    vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (this: Element, init) { const root = attach.call(this, init); roots.push(root); return root; });
    const press = (label: string): void => { roots.flatMap((root) => root.host.isConnected ? [...root.querySelectorAll('button')] : []).find((button) => button.textContent === label)!.click(); };
    const GAME = `document.body.addEventListener('click', function () { document.body.requestPointerLock().then(function () { say('held'); }, function (error) { say(error.name); }); });
      document.addEventListener('pointerlockchange', function () { if (!document.pointerLockElement) say('free'); });
      document.addEventListener('keydown', function () { var a = document.createElement('a'); a.download = 'save.txt'; a.href = URL.createObjectURL(new Blob(['x'])); a.click(); });`;
    const files = { 'permission.json': JSON.stringify({ permissions: { net: { enabled: true, allowed_hosts: ['a.example'] } } }) };
    const worker = { isolation: 'worker', permissionMode: 'prompt', engineWasm: { lite: fs.readFileSync(path.join(ENGINES, 'zipp-javascript-lite.wasm')) } } as const;
    const play = async (app: Awaited<ReturnType<typeof open>>) => { click(app.get('#out')); await settle(60); };
    const save = async (app: Awaited<ReturnType<typeof open>>) => { app.get('#out').dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true, composed: true })); await settle(60); };

    const own = await open('', GAME, worker, files);
    await play(own);
    expect(own.out()).toBe('NotAllowedError');
    // The question takes no answer in its first moments: a press meant for the game is none.
    await settle(450);
    press('Not now');
    await play(own);
    expect(own.out()).toBe('NotAllowedError held');
    await save(own);
    expect(own.out()).toBe('NotAllowedError held free');
    await play(own);
    expect(own.out()).toBe('NotAllowedError held free NotAllowedError');
    press('Not now');
    await play(own);
    expect(own.out()).toBe('NotAllowedError held free NotAllowedError held');
    // Its Worker gone, nothing is left to hear the mouse.
    SessionWorker.last.dispatchEvent(new ErrorEvent('error', { message: 'out of memory' }));
    await settle(30);
    expect(mouse.held).toBeNull();
    own.handle.dispose();

    // Asked by the host, until it answers; and one that never does is not asking once the app is closed.
    let answer = (_yes: boolean): void => undefined;
    const onSaveRequest = () => new Promise<boolean>((resolve) => { answer = resolve; });
    const hosted = await open('', GAME, { ...worker, permissionMode: 'deny', onSaveRequest });
    await play(hosted);
    await save(hosted);
    await play(hosted);
    answer(false);
    await settle(30);
    await play(hosted);
    expect(hosted.out()).toBe('held free NotAllowedError held');
    await new Promise((resolve) => setTimeout(resolve, 600));
    await save(hosted);
    expect(mouse.held).toBeNull();
    hosted.handle.dispose();
    const next = await open('', GAME, { ...worker, permissionMode: 'deny' });
    await play(next);
    expect(next.out()).toBe('held');
    next.handle.dispose();
    vi.unstubAllGlobals();
  });

  it('works for three.js’ PointerLockControls as they are published', async () => {
    const app = await open('<canvas id="c"></canvas><button id="go">Play</button>', '', {}, {
      'index.html': `<!doctype html><html><body><canvas id="c"></canvas><button id="go">Play</button><pre id="out"></pre>
        <script type="importmap">{"imports":{"three":"./three.js"}}</script><script type="module" src="game.js"></script></body></html>`,
      'three.js': `
        export class EventDispatcher { addEventListener(type, fn) { (this.all ??= []).push([type, fn]); } dispatchEvent(event) { for (const [type, fn] of this.all ?? []) if (type === event.type) fn(event); } }
        export class Controls extends EventDispatcher { constructor(object, domElement = null) { super(); this.object = object; this.domElement = domElement; this.enabled = true; } connect(element) { this.domElement = element ?? this.domElement; } }
        export class Euler { constructor() { this.x = this.y = 0; } setFromQuaternion(q) { this.x = q.x; this.y = q.y; } }
        export class Vector3 {}`,
      'controls.js': fs.readFileSync(createRequire(import.meta.url).resolve('three/examples/jsm/controls/PointerLockControls.js'), 'utf8'),
      'game.js': `
        import { PointerLockControls } from './controls.js';
        const out = (x) => { document.getElementById('out').textContent += x + ' '; };
        const camera = { quaternion: { x: 0, y: 0, setFromEuler(e) { this.x = e.x; this.y = e.y; } } };
        const controls = new PointerLockControls(camera, document.body);
        document.getElementById('go').addEventListener('click', () => controls.lock());
        for (const type of ['lock', 'unlock', 'change']) controls.addEventListener(type, () => out(type + controls.isLocked + camera.quaternion.y.toFixed(2)));
        out('ready');`,
    });
    await expect.poll(app.out).toBe('ready');
    click(app.get('#go'));
    await settle(30);
    send(mouse.held!, 'mousemove', { movementX: 100, movementY: 0 });
    await settle(30);
    view.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await settle(30);
    expect(app.out()).toBe('ready lockfalse0.00 changetrue-0.20 unlocktrue-0.20');
    app.handle.dispose();
  });
});

describe('gamepads', () => {
  beforeEach(() => { game = useGamepads(); });

  it('are read, and said to come and go, as in a browser', async () => {
    const app = await open('<canvas id="c"></canvas>', `
      window.addEventListener('gamepadconnected', function (e) { say('+' + e.gamepad.index + (e.gamepad === navigator.getGamepads()[e.gamepad.index]) + (e instanceof GamepadEvent) + e.isTrusted); });
      window.ongamepaddisconnected = function (e) { say('-' + e.gamepad.connected + navigator.getGamepads()[1]); };
      say(JSON.stringify(navigator.getGamepads()));
      document.addEventListener('keydown', function () {
        var pad = navigator.getGamepads()[1]; if (!pad) return say('none');
        say([pad.id, pad.mapping, pad.connected, pad.buttons.length, pad.axes.join('/'), pad.buttons[7].value, pad.buttons[7].pressed, pad.buttons[0].touched, pad.timestamp > 0, pad instanceof Gamepad, pad.buttons[0] instanceof GamepadButton, pad.vibrationActuator, pad.hand, pad.pose].join());
        say(pad === navigator.getGamepads()[1]); window.last && say(window.last === pad); window.last = pad;
      });`);
    const c = app.get('#c');
    const look = async () => { game.frame(); await settle(20); send(c, 'mousedown'); c.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true, composed: true })); await settle(20); };
    expect(app.out()).toBe('[null,null,null,null]');
    await look();
    expect(app.out()).toBe('[null,null,null,null] none');
    game.plug(pad(1));
    game.press(1, 7, 0.75);
    game.pads[1]!.axes[1] = -0.5;
    await look();
    expect(app.out()).toMatch(/none \+1truetruetrue Gamepad,standard,true,17,0\/-0\.5\/0\/0,0\.75,true,false,true,true,true,,, true$/);
    game.press(1, 7, 0);
    await look();
    // A new object once something changed: what a game kept of the frame before is as it was.
    expect(app.out()).toMatch(/17,0\/-0\.5\/0\/0,0,false,false,true,true,true,,, true false$/);
    game.unplug(1);
    await settle(20);
    expect(app.out()).toMatch(/ -falsenull$/);
    expect(app.said).toEqual([]);
    app.handle.dispose();
  });

  it('rumble where the browser’s do, and answer how it went', async () => {
    const app = await open('<canvas id="c"></canvas>', `
      window.addEventListener('gamepadconnected', function (e) {
        var actuator = e.gamepad.vibrationActuator; say(actuator.type);
        actuator.playEffect('dual-rumble', { duration: 200, strongMagnitude: 0.5, weakMagnitude: 1 }).then(function (how) { say(how); return actuator.reset(); }).then(function (how) { say(how); });
        actuator.playEffect('trigger-rumble', {}).catch(function (error) { say(error.name); });
        actuator.playEffect('shake', {}).catch(function (error) { say(error.name); });
      });`);
    const play = vi.fn(async () => 'complete');
    const reset = vi.fn(async () => 'complete');
    click(app.get('#c'));
    game.plug(pad(0, { vibrationActuator: { playEffect: play, reset } }));
    await settle(40);
    expect(app.out()).toBe('dual-rumble NotSupportedError TypeError complete complete');
    expect(play.mock.calls).toEqual([['dual-rumble', { startDelay: 0, duration: 200, strongMagnitude: 0.5, weakMagnitude: 1 }]]);
    expect(reset).toHaveBeenCalledTimes(1);
    app.handle.dispose();
  });

  it('and the mouse are let go of while the host shows another tab, and are the next page’s of the same app', async () => {
    const script = `
      window.addEventListener('gamepadconnected', function () { say('pad'); });
      document.addEventListener('keydown', function () { say(navigator.getGamepads()[0].buttons[0].pressed); });
      document.addEventListener('click', function () { document.body.requestPointerLock(); }); document.addEventListener('pointerlockchange', function () { say(!!document.pointerLockElement); });`;
    const app = await open('<canvas id="c"></canvas><a id="on" href="two.html">Next</a>', script, {}, { 'two.html': `<!doctype html><pre id="out"></pre><script>var say = function (x) { document.getElementById('out').textContent += x + ' '; }; ${script}</script>` });
    game.plug(pad());
    game.press(0, 0);
    click(app.get('#c'));
    await settle(30);
    expect(app.out()).toBe('pad true');
    app.handle.setActive(false);
    await settle(30);
    expect(mouse.held).toBeNull();
    app.handle.setActive(true);
    await settle(30);
    game.pads[0]!.buttons[0] = { pressed: false, touched: false, value: 0 };
    await app.handle.navigate('two.html');
    await settle(60);
    // Nothing touched on it yet: the person was using the page before it.
    expect(app.out()).toBe('pad');
    app.handle.dispose();
  });

  it('there are none of, nor a mouse to hold, in a headless session', async () => {
    vi.stubGlobal('Worker', SessionWorker);
    const app = await open('<canvas id="c"></canvas>', `
      document.addEventListener('click', function () { say(navigator.getGamepads().join('/')); document.body.requestPointerLock().catch(function (error) { say(error.name); }); });`,
      { engineWasm: { lite: fs.readFileSync(path.join(ENGINES, 'zipp-javascript-lite.wasm')) } }, {}, true);
    game.plug(pad());
    click(app.get('#c'));
    await settle(30);
    click(app.get('#c'));
    await settle(30);
    expect(app.out()).toBe('/// NotSupportedError /// NotSupportedError');
    expect(game.read).not.toHaveBeenCalled();
    expect(mouse.asked).toEqual([]);
    expect(app.said).toEqual([]);
    app.handle.dispose();
    vi.unstubAllGlobals();
  });

  it('there are none of, nor a mouse to hold, in a page the browser gives neither', async () => {
    game.restore();
    mouse.restore();
    const app = await open('<canvas id="c"></canvas>', `
      document.addEventListener('pointerlockerror', function () { say('error'); });
      document.addEventListener('click', function () { say(navigator.getGamepads().length); document.body.requestPointerLock().catch(function (error) { say(error.name); }); });`);
    click(app.get('#c'));
    await settle(30);
    expect(app.out()).toBe('4 error NotSupportedError');
    expect(app.said).toEqual([]);
    app.handle.dispose();
    mouse = useMouseCapture();
  });
});
