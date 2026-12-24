// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createProject, makeNode, PlayerInput, type FrameTiming, type GamepadButtonName, type GameHooks, type GameHud, type GameProject, type InputDevice } from '@softn/game';
import { play } from '../src/guest';
import { gameFiles } from '../src/bundle';

const mounted = vi.hoisted(() => ({ hooks: undefined as unknown, session: undefined as unknown }));
vi.mock('virtual:game-runtime', () => ({ default: '', agentRuntime: () => '' }));
vi.mock('@softn/game', async load => ({ ...await load<typeof import('@softn/game')>(),
  mountGame: (_canvas: unknown, project: GameProject, hooks: GameHooks) => {
    const input = Object.assign(new PlayerInput(new Set(), project.controls), { look: vi.fn(), stick: vi.fn() });
    if (matchMedia('(pointer: coarse)').matches) input.device = 'touch';
    const game = { project, paused: false, time: 0, score: 0, pickups: [], player: {}, numbers: new Map(), outcome: undefined, press: vi.fn(), setKey: vi.fn(),
      jump: vi.fn(), interactions: () => [], input,
      restart: vi.fn(() => { game.paused = false; game.outcome = undefined; hooks.start!(game as never); }) };
    const session = { game, ready: Promise.resolve(true), pause: vi.fn(), resume: vi.fn() };
    Object.assign(mounted, { hooks, session });
    hooks.start!(game as never);
    return session;
  } }));

type Mock = ReturnType<typeof vi.fn>;
interface Fake {
  pause: Mock; resume: Mock;
  game: { paused: boolean; outcome?: string; won?: boolean; manualPlayer?: boolean; press: Mock; restart: Mock; interactions: () => { available: boolean }[]; input: { look: Mock; moveX: number; device: InputDevice } };
}
const first = { follow: { mode: 'first-person', distance: 0, height: 0.8, smoothing: 0 }, position: [0, 1, 3], target: [0, 1, 0], fov: 60 } as GameProject['camera'];
const locked: Partial<GameProject> = { camera: first, controls: { look: 'lock' } };
const hud: GameHud = { items: [{ id: 'jump', kind: 'button', at: 'bottom', text: 'Jump' }, { id: 'map', kind: 'button', at: 'bottom', text: 'Map' }],
  title: { title: 'Ready?' }, win: { title: 'Done' } };

/** The browser: who holds the mouse, and what it answers the next requests. */
let holder: Element | null = null, answers: (string | undefined)[] = [];
const moved = (to: Element | null) => { holder = to; document.dispatchEvent(new Event('pointerlockchange')); };
const request = vi.fn(function (this: Element) {
  const name = answers.shift();
  if (name) return Promise.reject(Object.assign(new Error(name), { name }));
  moved(this);
  return Promise.resolve();
});

function open(fields: Partial<GameProject>, script: GameHooks = {}, coarse = false) {
  const project: GameProject = { ...createProject('Pause'), nodes: [makeNode('fox', 'hero', { role: 'player' })], ...fields };
  const page = new DOMParser().parseFromString(gameFiles(project)['index.html'] as string, 'text/html');
  document.head.innerHTML = page.head.innerHTML;
  document.body.innerHTML = page.body.innerHTML.replace(/<script[\s\S]*?<\/script>/g, '');
  vi.stubGlobal('matchMedia', () => ({ matches: coarse }));
  play(project, script);
  const { game, ...session } = mounted.session as Fake, hooks = mounted.hooks as GameHooks;
  const draw = () => hooks.frameTiming?.({ interval: 16, world: {} } as FrameTiming);
  draw();
  /** What the SDK does when the player takes up something else. */
  const use = (device: InputDevice) => { if (game.input.device !== device) { game.input.device = device; hooks.device!(game as never, device); } };
  return { game, session, hooks, draw, use, view: $('#view'), press: (name: GamepadButtonName) => { use('gamepad'); return hooks.gamepad!(game as never, name); } };
}
const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const paused = () => { const layer = $('.paused'); return !!layer && !layer.hidden && layer.querySelector('button')!.textContent; };
// jsdom has no PointerEvent, and its mouse does not say how far it moved.
const send = (target: EventTarget, type: string, { x = 0, ...more }: { x?: number; pointerType?: string; movementX?: number; movementY?: number } = {}) =>
  target.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x }), { pointerId: 1, pointerType: 'mouse', ...more }));
const click = (target: EventTarget) => { for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) send(target, type); };
const settle = () => vi.advanceTimersByTimeAsync(0);
const prompt = () => $('.prompt')?.textContent ?? '';
/** What the pause says besides its title and buttons. */
const lines = () => [...document.querySelectorAll<HTMLElement>('.paused p,.paused small')].map(line => line.hidden ? '' : line.textContent);
const key = (name: string, more: KeyboardEventInit = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more }));
const lamp = makeNode('lantern', 'lamp', { interaction: { radius: 2, objective: 'lamp', message: 'Lit' } });
const walker = makeNode('fox', 'hero', { role: 'player' });
const said = { keys: 'WASD / Arrows   ·   Space to jump   ·   E to use   ·   R to restart   ·   Esc to pause',
  gamepad: 'Left stick to move   ·   A / Cross to jump   ·   X / Square to use   ·   Right stick to look   ·   Start to pause',
  touch: 'Hold an arrow to move   ·   Tap Use to interact' };

const listening: [EventTarget, Parameters<typeof window.addEventListener>][] = [];
beforeEach(() => {
  vi.useFakeTimers();
  holder = null;
  answers = [];
  request.mockClear();
  Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => holder });
  Object.assign(document, { exitPointerLock: () => moved(null) });
  Object.assign(HTMLElement.prototype, { requestPointerLock: request });
  // Each game is a page of its own. The window and the document here outlive them.
  for (const target of [window, document]) {
    const add = target.addEventListener;
    vi.spyOn(target, 'addEventListener').mockImplementation((...args: Parameters<typeof window.addEventListener>) => {
      listening.push([target, args]);
      add.apply(target, args as never);
    });
  }
});
afterEach(() => {
  for (const [target, args] of listening.splice(0)) target.removeEventListener(...args);
  delete (HTMLElement.prototype as { requestPointerLock?: unknown }).requestPointerLock;
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('takes the mouse with a click that the game does not hear, and turns with it', async () => {
  const { view, game } = open(locked), heard = vi.fn();
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) for (const target of [view, window]) target.addEventListener(type, heard);
  expect([$('#message').textContent, prompt()]).toEqual([expect.stringContaining('Mouse to look'), 'Click to look around']);
  click(view);
  await settle();
  expect([holder, heard.mock.calls.length]).toEqual([view, 0]);
  await vi.advanceTimersByTimeAsync(200);
  expect(prompt()).toBe('');
  // The browser puts the pointer in its place first.
  send(window, 'mousemove', { movementX: 400, movementY: 200 });
  send(window, 'mousemove', { movementX: 10, movementY: -5 });
  expect(game.input.look.mock.calls).toEqual([[4, -2]]);
  // From now on the game fires.
  click(view);
  expect([request.mock.calls.length, heard.mock.calls.length]).toEqual([1, 10]);
});

/** The browser moves the pointer to its place first, and then the hand moves it. */
const move = (...steps: number[]) => { for (const movementX of [1, ...steps]) send(window, 'mousemove', { movementX, movementY: 0 }); };
const turned = (look: { mock: { calls: number[][] } }) => Math.round(look.mock.calls.reduce((sum, [x]) => sum + x, 0) / 0.4);

it('asks for the raw movement of the mouse, and takes a flick of the hand whole', async () => {
  const { view, game } = open(locked);
  click(view);
  await settle();
  expect(request.mock.calls).toEqual([[{ unadjustedMovement: true }]]);
  move(30, 90, 260, 500, 420, 60);
  expect(turned(game.input.look)).toBe(1360);
  // Out of a mouse at rest it counts from the second event on.
  await vi.advanceTimersByTimeAsync(400);
  send(window, 'mousemove', { movementX: 240, movementY: 0 });
  expect(turned(game.input.look)).toBe(1360);
  send(window, 'mousemove', { movementX: 200, movementY: 0 });
  expect(turned(game.input.look)).toBe(1800);
});

it.each([['with its raw movement', undefined, 1], ['where a browser does not know that', 'NotSupportedError', 2]])(
  'does not turn with jumps that no hand makes, %s', async (_name, answer, asked) => {
    const { view, game } = open(locked);
    answers = [answer];
    click(view);
    await settle();
    expect([request.mock.calls.length, holder]).toEqual([asked, view]);
    // As a remote desktop sends them, and as Chromium invents them.
    move(3, 1073, -7, 2, -619, 610, 4, 560, 4, 560, 4);
    expect(turned(game.input.look)).toBe(10);
  });

it('stops at Escape until a click, which takes the mouse again', async () => {
  const { view, session } = open(locked);
  click(view);
  moved(null);
  expect([session.pause.mock.calls.length, paused(), document.activeElement!.textContent, view.hasAttribute('inert')]).toEqual([1, 'Click to go on', 'Click to go on', true]);
  expect([$('.paused').getAttribute('role'), $('.paused').getAttribute('aria-label')]).toEqual(['dialog', 'Paused']);
  // A browser refuses for a moment after Escape.
  answers = ['NotAllowedError'];
  click($('.paused'));
  await settle();
  expect([session.resume.mock.calls.length, paused(), view.hasAttribute('inert'), document.activeElement, holder]).toEqual([1, false, false, view, null]);
  await vi.advanceTimersByTimeAsync(1500);
  expect(holder).toBe(view);
  // A key goes on without the mouse.
  moved(null);
  window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
  await vi.advanceTimersByTimeAsync(3000);
  expect([session.resume.mock.calls.length, paused(), holder, prompt()]).toEqual([2, false, null, 'Click to look around']);
});

it('drags where the mouse is not to be had, and with a finger', async () => {
  const { view, game } = open(locked), heard = vi.fn(), look = game.input.look;
  view.addEventListener('pointerdown', heard);
  // With its raw movement and without.
  answers = ['NotSupportedError', 'NotSupportedError'];
  send(view, 'pointerdown', { x: 50 });
  await settle();
  send(window, 'pointermove', { x: 60 });
  send(view, 'pointerup', { x: 60 });
  send(window, 'pointermove', { x: 90 });
  expect(look.mock.calls).toEqual([[10, 0]]);
  // It does not ask again, and the press is the game's from now on.
  send(view, 'pointerdown', { x: 0 });
  send(window, 'pointermove', { x: 7 });
  expect([request.mock.calls.length, heard.mock.calls.length, look.mock.lastCall]).toEqual([2, 1, [7, 0]]);
  // Whoever has dragged knows.
  await vi.advanceTimersByTimeAsync(200);
  expect(prompt()).toBe('');
  const other = open(locked, {}, true);
  expect([$('#message').textContent, prompt()]).toEqual([expect.stringContaining('Drag to look'), '']);
  send(other.view, 'pointerdown', { pointerType: 'touch', x: 0 });
  send(window, 'pointermove', { pointerType: 'touch', x: 3 });
  expect([request.mock.calls.length, other.game.input.look.mock.lastCall]).toEqual([2, [3, 0]]);
});

it('does not keep the presses of a player who is refused time and again', async () => {
  const { view } = open(locked), heard = vi.fn();
  view.addEventListener('click', heard);
  answers = ['NotAllowedError', 'NotAllowedError', 'NotAllowedError'];
  click(view);
  await vi.advanceTimersByTimeAsync(1500);
  expect([request.mock.calls.length, heard.mock.calls.length]).toEqual([2, 0]);
  click(view);
  expect([request.mock.calls.length, heard.mock.calls.length]).toEqual([3, 1]);
});

it('leaves the pointer to screens, scripts and other cameras, without a pause', async () => {
  const { view, game, hooks, session } = open({ ...locked, hud });
  click(view);
  expect(request).not.toHaveBeenCalled();
  click($('.hud-screen button'));
  await settle();
  expect(holder).toBe(view);
  hooks.win!(game as never);
  await vi.advanceTimersByTimeAsync(100);
  expect([holder, paused()]).toEqual([null, false]);
  await vi.advanceTimersByTimeAsync(600);
  click($('.hud-screen:not([hidden]) button'));
  expect(holder).toBe(view);
  // A script's own pause, and its own word.
  game.paused = true;
  await vi.advanceTimersByTimeAsync(100);
  expect(holder).toBe(null);
  game.paused = false;
  click(view);
  expect(holder).toBe(view);
  document.exitPointerLock();
  expect([holder, session.pause.mock.calls.length]).toEqual([null, 0]);
  for (const fields of [{ camera: first, controls: { look: 'drag' } }, { controls: { look: 'lock' } }, { camera: first }] as Partial<GameProject>[]) {
    request.mockClear();
    click(open(fields).view);
    expect(request, JSON.stringify(fields.controls)).not.toHaveBeenCalled();
  }
});

it('goes on with a button of the display and keeps the pointer for it', () => {
  const { view, game, session } = open({ ...locked, hud: { ...hud, title: undefined } });
  click(view);
  moved(null);
  click($('button.hud-item'));
  expect([game.press.mock.lastCall, session.resume.mock.calls.length, paused(), holder]).toEqual([['jump'], 1, false, null]);
});

it('pauses and goes on with a gamepad, and reaches every button in the pause', () => {
  const { press, session, game, view } = open({ hud: { ...hud, title: undefined } });
  expect(press('south')).toBe(false);
  expect([press('start'), session.pause.mock.calls.length, paused()]).toEqual([true, 1, 'Go on']);
  expect(press('west')).toBe(true);
  press('start');
  expect([session.resume.mock.calls.length, paused(), document.activeElement]).toEqual([1, false, view]);
  press('start');
  press('south');
  expect([session.resume.mock.calls.length, paused()]).toEqual([2, false]);
  press('start');
  const seen = [];
  for (let i = 0; i < 4; i++) { press('down'); seen.push(document.activeElement!.textContent); }
  expect(seen).toEqual(['Restart', 'Jump', 'Map', 'Go on']);
  press('up');
  press('up');
  press('up');
  press('south');
  expect([game.restart.mock.calls.length, paused(), $('.chosen')]).toEqual([1, false, null]);
});

it('presses the buttons of a display and its screens with a gamepad', () => {
  const { press, game, hooks, draw } = open({ hud });
  expect([press('west'), game.paused, press('south'), game.paused]).toEqual([true, true, true, false]);
  expect([press('south'), press('right'), $('.chosen').textContent, press('right'), press('south')]).toEqual([false, true, 'Jump', true, true]);
  expect(game.press.mock.calls).toEqual([['map']]);
  // Walking off is no longer choosing.
  game.input.moveX = 1;
  hooks.update!(game as never, 1 / 60);
  expect([$('.chosen'), press('south')]).toEqual([null, false]);
  hooks.win!(game as never);
  press('start');
  expect(game.restart).not.toHaveBeenCalled();
  vi.advanceTimersByTime(600);
  press('start');
  expect(game.restart).toHaveBeenCalledOnce();
  expect(draw).not.toThrow();
});

it('asks the script first in play, and starts a finished game again', () => {
  const gamepad = vi.fn((_game: unknown, button: string) => button === 'start');
  const own = open({}, { gamepad });
  expect([own.press('start'), own.press('north'), paused()]).toEqual([true, false, false]);
  expect(own.game).toBe(gamepad.mock.calls[0][0]);
  const { press, game } = open({});
  // Its own pause is its own to end.
  game.paused = true;
  press('start');
  expect(paused()).toBe(false);
  game.paused = false;
  game.outcome = 'win';
  press('start');
  expect([game.restart.mock.calls.length, paused()]).toEqual([1, false]);
});

it('names the buttons of what was used last, and leaves a line of the game alone', () => {
  const device = vi.fn(), { use, game, press } = open({ nodes: [walker, lamp], camera: { ...first!, follow: { ...first!.follow!, mode: 'behind' } } }, { device });
  const line = () => $('#message').textContent;
  expect(line()).toBe(said.keys);
  use('gamepad');
  expect([line(), device.mock.lastCall]).toEqual([said.gamepad, [game, 'gamepad']]);
  use('touch');
  expect(line()).toBe(said.touch);
  // The pause says it only where the game does not.
  $('#message').textContent = 'Find the key';
  use('keys');
  expect(line()).toBe('Find the key');
  press('start');
  expect(lines()).toEqual(['', '']);
  const own = open({}, { start(started) { started.manualPlayer = true; } });
  $('#message').textContent = '';
  own.press('start');
  expect(lines()).toEqual(['', '']);
});

it('says the controls again in the pause, on the title screen and to who changes over', () => {
  const { hooks, game, use, press } = open({ hud, nodes: [walker, lamp] }), line = () => $('#message').textContent;
  expect($('.hud-screen small').textContent).toBe(said.keys);
  use('gamepad');
  expect($('.hud-screen small').textContent).toBe(said.gamepad.replace('   ·   Right stick to look', ''));
  press('south');
  expect(line()).toBe('');
  press('start');
  expect(lines()).toEqual(['', $('.hud-screen small').textContent]);
  use('keys');
  expect(lines()).toEqual(['', said.keys]);
  key('Escape');
  expect([paused(), line()]).toEqual([false, '']);
  // For five seconds, as any line of a game with a display.
  use('gamepad');
  expect(line()).toBe($('.hud-screen small').textContent);
  for (let i = 0; i < 301; i++) hooks.update!(game as never, 1 / 60);
  expect(line()).toBe('');
  const own = open({ hud }, { start(started) { started.manualPlayer = true; } });
  own.use('gamepad');
  expect($('.hud-screen small').textContent).toBe('');
});

it('says what is in reach, with the button of what is in hand', async () => {
  const { game, use, press } = open({ nodes: [walker, lamp] });
  const wait = () => vi.advanceTimersByTimeAsync(200);
  await wait();
  expect($('.prompt')).toBeNull();
  game.interactions = () => [{ available: true }];
  await wait();
  expect([prompt(), $('.prompt').getAttribute('role')]).toEqual(['E   ·   Use', 'status']);
  use('gamepad');
  expect(prompt()).toBe('X / Square   ·   Use');
  press('start');
  await wait();
  expect(prompt()).toBe('');
  press('start');
  await wait();
  // The Use button lights up instead.
  use('touch');
  expect([prompt(), $('#use').className]).toEqual(['', 'ready']);
  use('keys');
  game.interactions = () => [{ available: false }];
  await wait();
  expect([prompt(), $('#use').className]).toEqual(['', '']);
  const free = open({ ...locked, nodes: [walker, lamp] });
  free.game.interactions = () => [{ available: true }];
  await wait();
  expect(prompt()).toBe('E   ·   Use\nClick to look around');
  $('.prompt').remove();
  const own = open({ nodes: [walker, lamp] }, { interactions: () => [] });
  own.game.interactions = () => [{ available: true }];
  await wait();
  expect($('.prompt')).toBeNull();
});

it('pauses with Escape and goes on with it, unless the script has a menu there', () => {
  const { session, game } = open({});
  key('Escape', { repeat: true });
  key('Escape');
  expect([session.pause.mock.calls.length, paused()]).toEqual([1, 'Go on']);
  key('Escape');
  expect([session.resume.mock.calls.length, paused()]).toEqual([1, false]);
  const menu = (event: KeyboardEvent) => { if (event.key === 'Escape') game.paused = !game.paused; };
  window.addEventListener('keydown', menu);
  key('Escape');
  key('Escape');
  expect([paused(), game.paused]).toEqual([false, false]);
  window.removeEventListener('keydown', menu);
  const mine = (event: KeyboardEvent) => event.preventDefault();
  window.addEventListener('keydown', mine, true);
  key('Escape');
  expect(paused()).toBe(false);
  window.removeEventListener('keydown', mine, true);
  game.outcome = 'win';
  key('Escape');
  expect(paused()).toBe(false);
});

it('starts a game again that ended without a screen, and says with which button', () => {
  let over = false;
  const { press, game, hooks, use } = open({}, { terminal: () => over });
  const line = () => $('#message').textContent;
  over = true;
  press('start');
  expect([game.restart.mock.calls.length, paused()]).toEqual([1, false]);
  over = false;
  // Everything collected, and the game may go on.
  game.won = true;
  hooks.win!(game as never);
  expect(line()).toBe('All collected!   ·   Start to play again');
  use('keys');
  expect(line()).toBe('All collected!   ·   Restart to play again');
  press('start');
  expect(game.restart).toHaveBeenCalledTimes(2);
  hooks.win!(game as never);
  hooks.message!(game as never, 'Now find the way out');
  press('start');
  expect([game.restart.mock.calls.length, paused()]).toEqual([2, 'Go on']);
});

it('has a Restart in the pause, unless the display leaves it out', () => {
  const { press, game } = open({}), named = () => [...document.querySelectorAll<HTMLElement>('.paused button')].filter(b => !b.hidden).map(b => b.textContent);
  press('start');
  expect([named(), $('.chosen').textContent, $('#restart').hasAttribute('inert')]).toEqual([['Go on', 'Restart'], 'Go on', true]);
  press('down');
  press('south');
  expect([game.restart.mock.calls.length, paused(), $('#restart').hasAttribute('inert')]).toEqual([1, false, false]);
  key('Escape');
  click($('.paused button:last-of-type'));
  expect([game.restart.mock.calls.length, paused()]).toEqual([2, false]);
  open({ hud: { items: [], restart: false } }).press('start');
  expect(named()).toEqual(['Go on']);
});

it('shows which button a gamepad presses, for as long as one is in hand', () => {
  const { press, use, hooks, game } = open({ hud }), chosen = () => $('.chosen')?.textContent;
  expect(chosen()).toBeUndefined();
  use('gamepad');
  expect([chosen(), document.head.textContent!.includes('button.chosen')]).toEqual(['Play', true]);
  use('keys');
  expect(chosen()).toBeUndefined();
  press('south');
  expect(chosen()).toBeUndefined();
  press('start');
  expect(chosen()).toBe('Go on');
  // Back is the way out of a menu.
  press('east');
  expect([paused(), chosen()]).toEqual([false, undefined]);
  hooks.win!(game as never);
  expect(chosen()).toBe('Play again');
});

it('pauses when the gamepad in hand goes away, or the window', () => {
  const { use, press, session } = open({}), tell = (name: string) => window.dispatchEvent(new Event(name));
  tell('gamepaddisconnected');
  tell('blur');
  expect(session.pause).not.toHaveBeenCalled();
  use('gamepad');
  tell('gamepaddisconnected');
  expect([paused(), lines()[0]]).toEqual(['Go on', 'Gamepad disconnected']);
  tell('gamepadconnected');
  expect([paused(), lines()[0]]).toEqual(['Go on', '']);
  press('start');
  tell('blur');
  expect([paused(), lines()[0]]).toEqual(['Go on', '']);
  tell('gamepaddisconnected');
  expect(lines()[0]).toBe('Gamepad disconnected');
  const without = open({ controls: { gamepad: false } });
  without.use('gamepad');
  tell('gamepaddisconnected');
  expect(without.session.pause).not.toHaveBeenCalled();
});

it('tells the Studio around it how it stands, and pauses and goes on at its word', async () => {
  const { view, game, hooks, session } = open({ hud }), state = () => view.getAttribute('data-game-state');
  const ask = (name: string) => view.dispatchEvent(new Event('softn:game-' + name));
  expect(state()).toBeNull();
  ask('pause');
  expect(session.pause).not.toHaveBeenCalled();
  key('Enter');
  expect(state()).toBe('playing');
  ask('pause');
  expect([state(), paused()]).toEqual(['paused', 'Go on']);
  ask('resume');
  expect([state(), paused()]).toEqual(['playing', false]);
  game.paused = true;
  await vi.advanceTimersByTimeAsync(200);
  expect(state()).toBe('held');
  game.paused = false;
  hooks.win!(game as never);
  expect(state()).toBeNull();
});

it('keeps the browser’s menu away from a right click, but for a field or a link', () => {
  const { view } = open({});
  document.body.insertAdjacentHTML('beforeend', '<div id="own"><input><a href="#x">Help</a></div>');
  // False where the page took the click for itself.
  expect(send(view, 'contextmenu')).toBe(false);
  expect(send($('#own'), 'contextmenu')).toBe(false);
  expect(send($('#own input'), 'contextmenu')).toBe(true);
  expect(send($('#own a'), 'contextmenu')).toBe(true);
});
