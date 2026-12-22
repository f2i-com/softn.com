// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createProject, makeNode, PlayerInput, type FrameTiming, type GameHooks, type GameHud, type GameProject } from '@softn/game';
import { play } from '../src/guest';
import { gameFiles } from '../src/bundle';

const mounted = vi.hoisted(() => ({ hooks: undefined as unknown, game: undefined as unknown }));
vi.mock('virtual:game-runtime', () => ({ default: '', agentRuntime: () => '' }));
vi.mock('@softn/game', async load => ({ ...await load<typeof import('@softn/game')>(),
  mountGame: (_canvas: unknown, project: GameProject, hooks: GameHooks) => {
    const input = new PlayerInput(new Set(), project.controls);
    if (matchMedia('(pointer: coarse)').matches) input.device = 'touch';
    const game = { project, input, paused: false, time: 0, score: 0, pickups: [{}, {}], player: {}, numbers: new Map(), press: vi.fn(), setKey: vi.fn(), jump() {},
      interact: vi.fn(), interactions: vi.fn(() => []), restart() { game.paused = false; game.time = 0; hooks.start!(game as never); } };
    mounted.hooks = hooks;
    mounted.game = game;
    hooks.start!(game as never);
    return { game, ready: Promise.resolve(true) };
  } }));

const hud: GameHud = { items: [
  { id: 'health', kind: 'text', at: 'top-left', text: '<img src=x> {hp}' }, { id: 'clock', kind: 'timer', at: 'top-left' },
  { id: 'bar', kind: 'bar', at: 'top', number: 'hp', max: 10 }, { id: 'use', kind: 'button', at: 'bottom', text: 'Use' }],
  title: { title: 'Ready?' }, win: { title: 'Done' } };
const scene = (fields: Partial<GameProject>): GameProject => ({ ...createProject('Hud'), nodes: [makeNode('fox', 'hero', { role: 'player' })], ...fields });
type Mock = ReturnType<typeof vi.fn>;
type Fake = { paused: boolean; time: number; numbers: Map<string, number>; press: Mock; setKey: Mock; interact: Mock; interactions: Mock; outcome?: string };
/** Only a second frame tells that the first one is on the screen. */
const draw = (hooks: GameHooks) => hooks.frameTiming?.({ interval: 16, world: {} } as FrameTiming);
function open(fields: Partial<GameProject>, script = {}, links?: never, drawn = true) {
  // The page an export ships, so a missing element or style shows up here.
  const page = new DOMParser().parseFromString(gameFiles(scene(fields))['index.html'] as string, 'text/html');
  document.head.innerHTML = page.head.innerHTML;
  document.body.innerHTML = page.body.innerHTML.replace(/<script[\s\S]*?<\/script>/g, '');
  play(scene(fields), script, undefined, links);
  const game = mounted.game as Fake, hooks = mounted.hooks as GameHooks;
  if (drawn) draw(hooks);
  const tick = () => { if (!game.paused) game.time += 1 / 60; hooks.update!(game as never, game.paused ? 0 : 1 / 60); };
  return { game, hooks, tick, run(seconds: number) { for (let i = 0; i < seconds * 60; i++) tick(); } };
}
/** A key as the page around the game passes it on: to the window, for the game has no focus. */
const key = (name: string, target: EventTarget = window, more = {}) => target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more }));
const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const screens = () => [...document.querySelectorAll<HTMLElement>('.hud-screen')].filter(s => !s.hidden).map(s => s.querySelector('h1')!.textContent);
// Each game is a page of its own. The window here outlives them.
const listening: Parameters<typeof window.addEventListener>[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const add = window.addEventListener;
  vi.spyOn(window, 'addEventListener').mockImplementation((...args: Parameters<typeof add>) => { listening.push(args); add.apply(window, args); });
});
afterEach(() => {
  for (const args of listening.splice(0)) window.removeEventListener(...args);
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('leaves the page of a project without a display as it was', () => {
  const update = vi.fn();
  const { hooks } = open({}, { update });
  expect($('#score').textContent).toBe('◆   0 / 2');
  expect($('#message').textContent).toBe('WASD / Arrows   ·   Space to jump   ·   R to restart   ·   Esc to pause');
  expect(document.querySelector('.hud')).toBeNull();
  expect(document.head.innerHTML).not.toContain('hud');
  expect(hooks.update).toBe(update);
  vi.advanceTimersByTime(60000);
  expect($('#message').textContent).toContain('WASD');
});

it('waits on the title screen, also after a restart there', () => {
  const { game } = open({ hud });
  expect([screens(), game.paused, document.activeElement!.textContent]).toEqual([['Ready?'], true, 'Play']);
  $('#restart').click();
  expect([screens(), game.paused]).toEqual([['Ready?'], true]);
  $('.hud-screen:not([hidden]) button').click();
  expect([screens(), game.paused, document.activeElement]).toEqual([[], false, $('#view')]);
  $('#restart').click();
  expect([screens(), game.paused]).toEqual([[], false]);
});

it('goes straight on in a level entered from another one', () => {
  const { game } = open({ hud }, {}, { id: 'ridge', levels: [], menu: false, state: { playerId: 'hero', totalScore: 0, stats: {}, from: 'home' } } as never);
  expect([screens(), game.paused]).toEqual([[], false]);
});

it('writes plain text, and only when it has changed', async () => {
  const { game, tick } = open({ hud });
  expect($('#score').textContent).toBe('');
  expect(document.head.innerHTML).toContain('.hud-screen{position:absolute');
  const [label, clock] = document.querySelectorAll<HTMLElement>('[data-at=top-left] .hud-item');
  expect(document.querySelector('.hud img')).toBeNull();
  game.numbers.set('hp', 4);
  tick();
  expect([label.textContent, clock.textContent, $('.hud-bar i').style.width]).toEqual(['<img src=x> 4', '0:00', '40%']);
  const changes: MutationRecord[] = [], observer = new MutationObserver(list => changes.push(...list));
  observer.observe($('.hud'), { subtree: true, childList: true, characterData: true, attributes: true });
  for (let i = 0; i < 60; i++) { game.time = i / 60; tick(); }
  changes.push(...observer.takeRecords());
  expect(changes).toEqual([]);
  game.time = 1;
  tick();
  expect(observer.takeRecords()).toHaveLength(1);
  observer.disconnect();
});

it('shows the win screen, stops the clock and starts again from its button', () => {
  const { game, hooks, tick, run } = open({ hud });
  $('.hud-screen button').click();
  game.time = 7;
  game.outcome = 'win';
  hooks.win!(game as never);
  tick();
  game.time = 20;
  tick();
  expect([screens(), document.querySelectorAll('[data-at=top-left] .hud-item')[1].textContent]).toEqual([['Done'], '0:07']);
  // The key that won the game must not press the button as well.
  const again = $('.hud-screen:not([hidden]) button');
  expect(document.activeElement).toBe(again);
  again.click();
  expect(screens()).toEqual(['Done']);
  vi.advanceTimersByTime(600);
  again.click();
  game.outcome = undefined;
  tick();
  expect([screens(), document.querySelectorAll('[data-at=top-left] .hud-item')[1].textContent]).toEqual([[], '0:00']);
  // No lose screen here, so the message line says it.
  hooks.lose!(game as never);
  expect([screens(), $('#message').textContent]).toEqual([[], 'Game over   ·   Restart to try again']);
  // It stays for five seconds of play, however long a pause among them lasts.
  run(3);
  game.paused = true;
  vi.advanceTimersByTime(60000);
  run(60);
  game.paused = false;
  run(1.9);
  expect($('#message').textContent).toContain('Game over');
  run(0.2);
  expect($('#message').textContent).toBe('');
});

it('passes a button on, and can leave out Restart', () => {
  const { game } = open({ hud: { ...hud, title: undefined, restart: false } });
  $('button.hud-item').click();
  expect(game.press).toHaveBeenCalledExactlyOnceWith('use');
  expect(document.activeElement).toBe($('#view'));
  expect([$('#restart').hidden, $('.hud').className]).toEqual([true, 'hud']);
});

it.each(['Enter', ' '])('answers its screens with %j when the page around it keeps the focus', name => {
  const { game, hooks } = open({ hud: { ...hud, lose: { title: 'Lost' } } });
  const heard = vi.fn();
  window.addEventListener('keydown', heard);
  // Tab goes to the button, past nothing that the screen hides.
  const behind = ['#view', '#restart', '#levels', '#pad', '.hud-stack'];
  expect(behind.map(s => $(s).hasAttribute('inert'))).toEqual(behind.map(() => true));
  key(name, window, { ctrlKey: true });
  key(name, window, { repeat: true });
  // A button with the focus is pressed by the browser itself.
  key(name, $('.hud-screen button'));
  expect(screens()).toEqual(['Ready?']);
  heard.mockClear();
  key(name);
  expect([screens(), game.paused, document.activeElement]).toEqual([[], false, $('#view')]);
  expect(behind.map(s => $(s).hasAttribute('inert'))).toEqual(behind.map(() => false));
  expect(heard).not.toHaveBeenCalled();
  key(name);
  expect(heard).toHaveBeenCalledOnce();
  game.outcome = 'lose';
  hooks.lose!(game as never);
  key(name);
  expect(screens()).toEqual(['Lost']);
  vi.advanceTimersByTime(600);
  key(name);
  expect([screens(), document.activeElement]).toEqual([[], $('#view')]);
});

it('says its name and that it is loading until there is a picture', () => {
  const frameTiming = vi.fn(), name = 'Fox & <b>Friends</b>';
  const { hooks, game } = open({ hud, name }, { frameTiming }, undefined, false);
  const cover = $('#loading');
  expect([cover.querySelector('b')!.textContent, $('#loading-text').textContent]).toEqual([name, 'Loading…']);
  hooks.physicsProgress!(0.42);
  expect($('#loading-text').textContent).toBe('Loading scene…   ·   Physics 40%');
  key('Enter');
  expect([screens(), $('.hud').hasAttribute('inert')]).toEqual([['Ready?'], true]);
  window.dispatchEvent(new ErrorEvent('error', { error: new TypeError('no such fox') }));
  expect($('#loading-text').textContent).toBe('TypeError: no such fox');
  // Measuring the frames must not hide the first one.
  key('F3');
  // A browser refuses the focus to a button that is still inert, so it is given again.
  (document.activeElement as HTMLElement).blur();
  draw(hooks);
  expect([cover.isConnected, $('.hud').hasAttribute('inert'), document.activeElement!.textContent, frameTiming.mock.calls.length]).toEqual([false, false, 'Play', 1]);
  // Once, and not with every frame.
  (document.activeElement as HTMLElement).blur();
  draw(hooks);
  expect([document.activeElement, frameTiming.mock.calls.length]).toEqual([document.body, 2]);
  hooks.physicsProgress!(0.7);
  expect($('#message').textContent).toContain('70%');
  key('F3');
  expect(hooks.frameTiming).toBe(frameTiming);
  expect(game.paused).toBe(true);
});

it('keeps what a start rule says and plays until Play is pressed', async () => {
  const play = vi.fn(async (source: string) => ({ handle: source }));
  vi.stubGlobal('softn', { audio: { play, stop: vi.fn() } });
  const { hooks, game, run } = open({ hud });
  const begin = () => {
    hooks.message!(game as never, 'Find the key');
    void hooks.audio!.play('song', { volume: 1, loop: true });
    void hooks.audio!.play('chime', { volume: 0.5 });
  };
  begin();
  vi.advanceTimersByTime(60000);
  run(60);
  expect([$('#message').textContent, play.mock.calls]).toEqual(['', [['song', { volume: 1, loop: true }]]]);
  // A restart behind the title starts over. It does not ask for everything twice.
  hooks.start!(game as never);
  begin();
  play.mockClear();
  key('Enter');
  expect([$('#message').textContent, play.mock.calls]).toEqual(['Find the key', [['chime', { volume: 0.5 }]]]);
  run(4.9);
  expect($('#message').textContent).toBe('Find the key');
  run(0.2);
  expect($('#message').textContent).toBe('');
  void hooks.audio!.play('chime', { volume: 1 });
  expect(play).toHaveBeenCalledTimes(2);
});

it('has a Use button on a touch screen when there is something to use', () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' }));
  const nodes = [makeNode('fox', 'hero', { role: 'player' }), makeNode('lantern', 'lamp', { interaction: { radius: 2, objective: 'lamp', message: 'Lit' } })];
  open({});
  expect([$('#use').hidden, $('#message').textContent]).toEqual([true, 'Hold an arrow to move']);
  const { game } = open({ nodes });
  expect([$('#use').hidden, $('#message').textContent]).toEqual([false, 'Hold an arrow to move   ·   Tap Use to interact']);
  $('#use').dispatchEvent(new Event('pointerdown'));
  expect([game.interact.mock.calls, game.setKey.mock.calls]).toEqual([[[]], [['e', true]]]);
  $('#use').dispatchEvent(new Event('pointerup'));
  expect(game.setKey).toHaveBeenLastCalledWith('e', false);
  // It lights up beside something that can be used.
  vi.advanceTimersByTime(250);
  expect($('#use').className).toBe('');
  game.interactions.mockReturnValue([{ id: 'lamp', position: [0, 0, 0], available: true }]);
  vi.advanceTimersByTime(250);
  expect($('#use').className).toBe('ready');
  game.interactions.mockReturnValue([{ id: 'lamp', position: [0, 0, 0], available: false }]);
  vi.advanceTimersByTime(250);
  expect($('#use').className).toBe('');
});

it('leaves the focus on the game after a click on Restart, where Space jumps', () => {
  open({});
  $('#restart').focus();
  $('#restart').click();
  expect(document.activeElement).toBe($('#view'));
});
