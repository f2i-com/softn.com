// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlayerInput, type GameControls } from '../src/controls';
import type { CameraFollow } from '../src/follow';
import { GamepadInput, gamepadButtons, type GamepadButtonName } from '../src/gamepad';
import { Game, mountGame, type GameHooks } from '../src/game';
import type { GameGraph } from '../src/graph';
import { createProject, makeNode, type GameProject } from '../src/project';
import { createRenderer } from '../src/scene';
import { createGameSession, replayGame } from '../src/session';

vi.mock('../src/scene', async load => ({ ...await load<typeof import('../src/scene')>(), createRenderer: vi.fn() }));
afterEach(() => { vi.unstubAllGlobals(); delete (navigator as { getGamepads?: unknown }).getGamepads; });

/** A pad with the named buttons down. A number is how far a trigger is pulled. */
function pad(axes: number[] = [], pressed: Partial<Record<GamepadButtonName, number>> = {}, mapping = 'standard') {
  return { mapping, axes: [0, 0, 0, 0].map((v, i) => axes[i] ?? v),
    buttons: gamepadButtons.map(name => ({ pressed: (pressed[name] ?? 0) > .5, value: pressed[name] ?? 0 })) };
}
const down = (...names: GamepadButtonName[]) => Object.fromEntries(names.map(name => [name, 1]));

function play(fields: Partial<GameProject> = {}, mode?: CameraFollow['mode'], hooks: GameHooks = {}) {
  const game = new Game({ ...createProject('Pad'), radius: 500, speed: 6, nodes: [makeNode('fox', 'hero', { role: 'player', rotation: [0, 180, 0] })],
    camera: { position: [0, 5, 10], target: [0, 0, 0], fov: 60, ...(mode ? { follow: { mode, distance: mode === 'first-person' ? 0 : 6, height: 1, smoothing: 0 } } : {}) },
    ...fields }, hooks, undefined, false, true);
  game.restart();
  game.input.pad.read([pad()]);
  const run = (seconds: number, rate = 60) => { for (let i = 0; i < Math.round(seconds * rate); i++) game.step(1 / rate); };
  return { game, run, at: () => game.player!.position, use: (...state: Parameters<typeof pad>) => game.input.pad.read([pad(...state)]),
    looking: () => game.camera.getWorldDirection(game.camera.position.clone()) };
}

describe('a gamepad in the game', () => {
  it('walks as fast as the stick leans, from nothing at the edge of the dead zone', () => {
    const far = (x: number, y: number) => {
      const { use, run, at } = play();
      use([x, y]);
      run(1);
      return Math.round(Math.hypot(at().x, at().z) * 100) / 100;
    };
    expect(far(0.1, -0.12)).toBe(0);
    expect(far(0, -0.19)).toBeLessThan(0.1);
    expect(far(0, -0.565)).toBeCloseTo(3, 1);
    // All the way, a little short of the rim, and into a corner that a stick cannot reach.
    for (const [x, y] of [[0, -1], [0.95, 0], [1, 1]]) expect(far(x, y)).toBeCloseTo(6, 1);
    const { use, run, at } = play();
    use([0, -1]);
    run(1);
    expect([at().x, at().z].map(Math.round).map(v => v + 0)).toEqual([0, -6]);
  });

  it('walks with the d-pad, and lets a key win over both', () => {
    const { game, use, run, at } = play();
    use([0.6, 0], down('left'));
    run(0.5);
    expect(at().x).toBeCloseTo(-3, 1);
    use([0.6, 0]);
    game.setKey('w', true);
    run(0.5);
    expect(at().x).toBeCloseTo(-3, 1);
    expect(at().z).toBeCloseTo(-3, 1);
  });

  it('turns by the same angle at 30 and 120 steps a second, slowly for a small lean', () => {
    const turned = (x: number, y: number, rate = 60, controls?: GameControls) => {
      const { use, run, looking } = play({ controls: { look: 'drag', ...controls } }, 'first-person');
      use([0, 0, x, y]);
      run(0.5, rate);
      const { x: right, y: up, z } = looking();
      return { right: Math.atan2(right, -z), up: Math.asin(up) };
    };
    const whole = turned(1, 0).right;
    expect(whole).toBeCloseTo(1.4, 6);
    expect(turned(1, 0, 30).right).toBeCloseTo(whole, 9);
    expect(turned(1, 0, 120).right).toBeCloseTo(whole, 9);
    // Half the way past the dead zone. Up is three fifths as fast as aside.
    expect(turned(0.565, 0).right).toBeCloseTo(whole * 0.5 ** 1.5, 6);
    expect(turned(1, 0, 60, { sensitivity: 0.5 }).right).toBeCloseTo(whole / 2, 6);
    expect(turned(0, -0.565).up).toBeCloseTo(whole * 0.5 ** 1.5 * 0.6, 6);
    expect(turned(0, -0.6, 60, { invert: true }).up).toBeCloseTo(-turned(0, -0.6).up, 9);
  });

  it.each([undefined, { look: 'drag' }] as const)('steps aside with the left stick in first person, whatever else was used, with controls %j', controls => {
    const { game, use, run, looking, at } = play({ controls }, 'first-person');
    const aside = (...state: Parameters<typeof pad>) => {
      const before = at().clone(), facing = looking();
      use(...state);
      run(0.5);
      use();
      expect(looking().distanceTo(facing)).toBeLessThan(1e-9);
      return at().clone().sub(before).dot(facing.clone().cross(game.camera.up));
    };
    /** How far a key turns the view and moves the player in a tenth of a second. */
    const pressing = (key: string) => {
      const before = at().clone(), yaw = Math.atan2(looking().x, -looking().z);
      game.setKey(key, true);
      run(0.1);
      game.setKey(key, false);
      const turned = Math.atan2(looking().x, -looking().z) - yaw;
      return [Math.atan2(Math.sin(turned), Math.cos(turned)), Math.hypot(at().x - before.x, at().z - before.z)].map(v => Math.round(v * 100) / 100 + 0);
    };
    for (const after of ['nothing', 'the right stick']) {
      expect(aside([1, 0]), after).toBeCloseTo(3, 1);
      expect(aside([-0.565, 0]), after).toBeCloseTo(-1.5, 1);
      expect(aside([], down('right')), after).toBeCloseTo(3, 1);
      expect(pressing('d'), after).toEqual(controls ? [0, 0.6] : [0.22, 0]);
      expect(pressing('arrowleft'), after).toEqual([-0.22, 0]);
      use([0, 0, 1, 0]);
      run(0.3);
      use();
    }
  });

  it('takes over a view that follows by itself, until the next restart, and leaves the others alone', () => {
    const { game, use, run, looking } = play({}, 'behind');
    // Walking aside turns a view from behind, until the right stick has been used.
    const turns = () => { const before = looking(); game.setKey('d', true); run(0.5); game.setKey('d', false); return looking().distanceTo(before) > 0.01; };
    expect(turns()).toBe(true);
    use([0, 0, 1, 0]);
    run(0.1);
    use();
    expect(turns()).toBe(false);
    game.restart();
    expect(turns()).toBe(true);
    for (const mode of ['side', 'above', undefined] as const) {
      const other = play({}, mode), before = other.looking();
      other.use([0, 0, 1, 1]);
      other.run(0.2);
      expect(other.looking().distanceTo(before), String(mode)).toBeLessThan(1e-9);
    }
  });

  it('answers a script and Logic like the keys, and only for the length of a step', () => {
    const heard: unknown[] = [], graph: GameGraph = { nodes: [{ id: 'lane', kind: 'key', key: 'd', next: 'move', x: 0, y: 0 },
      { id: 'arrow', kind: 'key', key: 'ArrowRight', next: 'move', x: 0, y: 100 }, { id: 'move', kind: 'set', name: 'lane', mode: 'add', value: 1, x: 200, y: 0 }] };
    const { game, use, run } = play({ graph }, undefined, { update: g => heard.push([[...g.keys].sort().join(), g.input.held('use'), g.input.pressed('use'), g.input.held('right')]) });
    use([0.7, 0], down('west'));
    run(2 / 60);
    // Both nodes wait for the same press, so it counts once.
    expect(game.numbers.get('lane')).toBe(1);
    expect(heard).toEqual([['d,e', true, true, true], ['d,e', true, false, true]]);
    expect(game.keys.size).toBe(0);
    // Half back is still a key. Well back is none.
    use([0.55, 0]);
    run(1 / 60);
    use([0.3, 0]);
    run(1 / 60);
    expect(heard.slice(2).map(h => (h as string[])[0])).toEqual(['d', '']);
    // A key that is really down stays down.
    game.setKey('e', true);
    use([], down('east', 'left-shoulder'));
    run(1 / 60);
    expect(heard.at(-1)).toEqual(['e,shift', true, true, false]);
    expect([...game.keys]).toEqual(['e']);
  });

  it('drives and brakes with the triggers, and with the keys', () => {
    const { game, use, run } = play();
    const read = (...state: Parameters<typeof pad>) => { use(...state); run(1 / 60); return [game.input.drive, game.input.brake].map(v => Math.round(v * 100) / 100); };
    expect(read([], { 'right-trigger': 0.53 })).toEqual([0.5, 0]);
    expect(read([], { 'left-trigger': 1, 'right-trigger': 0.05 })).toEqual([0, 1]);
    expect(read([0, 1])).toEqual([-1, 0]);
    expect(read([], down('south'))).toEqual([0, 1]);
    game.setKey('w', true);
    expect(read()).toEqual([1, 0]);
    // They press the keys of a vehicle's script only where there is a vehicle.
    const keys = (vehicle: boolean) => { const input = new GamepadInput(undefined, vehicle); input.read([pad()]); input.read([pad([], down('left-trigger'))]); return [...input.keys]; };
    expect([keys(false), keys(true)]).toEqual([[], ['s', 'arrowdown']]);
  });

  it('counts a button again after a restart only once it has been let go of', () => {
    const { game, use, run } = play(), read = () => { run(1 / 60); return [game.input.held('jump'), game.input.moveY]; };
    use([0, -1], down('south'));
    expect(read()).toEqual([true, 1]);
    game.restart();
    use([0, -1], down('south'));
    expect(read()).toEqual([false, 1]);
    use();
    use([], down('south'));
    expect(read()).toEqual([true, 0]);
  });

  it('keeps a button for whoever asks first, and the one that brought the pad for screens alone', () => {
    const input = new GamepadInput(), heard: string[] = [];
    const read = (state: Parameters<typeof pad>[1], keep = false) => input.read([null, pad([], state)], name => { heard.push(name); return keep; });
    expect(read(down('south'))).toEqual([]);
    expect([heard, [...input.keys]]).toEqual([['south'], []]);
    read({});
    expect(read(down('south', 'up'), true)).toEqual([]);
    expect([input.move, [...input.keys]]).toEqual([{ x: 0, y: 0 }, []]);
    read({});
    expect(read(down('south'))).toEqual(['south']);
    expect(read(down('south'))).toEqual([]);
    expect(heard).toEqual(['south', 'south', 'up', 'south']);
    // Taken up with a button, or with a stick that leans over once, and not by one that rests beside the middle.
    const taken = (...state: Parameters<typeof pad>) => { input.read([null, pad(...state)]); return input.used; };
    expect([taken(), taken([0.3, 0]), taken([0.3, -0.9]), taken([0.3, -0.9]), taken([0, -0.5]), taken([0, -0.9]), taken([0.1, 0]), taken([0, 0, 0.8, 0])])
      .toEqual([false, false, true, false, false, false, false, true]);
    // Pulled out while something was held.
    input.read([]);
    expect([...input.keys]).toEqual([]);
  });

  it('uses the stick and the four buttons of a pad without the standard layout, and nothing it would have to guess', () => {
    const input = new GamepadInput();
    input.read([pad([], {}, '')]);
    input.read([pad([0, -1, -1, -1], { south: 1, up: 1, 'left-trigger': 1 }, '')]);
    expect([input.move.y, input.look.x, input.brake, [...input.keys].sort()]).toEqual([1, 0, 0, [' ', 'arrowup', 'w']]);
  });
});

describe('a page that plays a game', () => {
  function mount(fields: Partial<GameProject> = {}, hooks: GameHooks = {}) {
    const renderer = { setSize: vi.fn(), render: vi.fn(), dispose: vi.fn() };
    vi.mocked(createRenderer).mockReturnValue(renderer as unknown as ReturnType<typeof createRenderer>);
    let next: FrameRequestCallback | undefined, now = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { next = callback; return 1; });
    vi.stubGlobal('cancelAnimationFrame', () => { next = undefined; });
    const pads: (ReturnType<typeof pad> | null)[] = [null, null, null, null];
    const getGamepads = vi.fn(() => pads);
    Object.assign(navigator, { getGamepads });
    const canvas = document.createElement('canvas');
    const session = mountGame(canvas, { ...createProject('Page'), asyncPhysics: false, adaptiveBudget: false, renderScale: 1, nodes: [makeNode('fox', 'hero', { role: 'player' }),
      makeNode('lantern', 'lamp', { interaction: { radius: 5, objective: 'lamp', message: 'Lit', again: true } })], ...fields }, hooks);
    const frame = (count = 1) => { for (let i = 0; i < count; i++) { const run = next!; next = undefined; run(now += 1000 / 60); } };
    const set = (...state: Parameters<typeof pad>) => { pads[0] = pad(...state); };
    return { session, game: session.game, frame, set, renderer, canvas, getGamepads };
  }
  const key = (type: string, name: string) => window.dispatchEvent(new KeyboardEvent(type, { key: name, cancelable: true }));

  it('reads the gamepad once a frame, jumps and uses', () => {
    const interact = vi.fn(), { game, frame, set, session, getGamepads } = mount({}, { interact }), jump = vi.spyOn(game, 'jump');
    set();
    frame(3);
    expect(getGamepads).toHaveBeenCalledTimes(3);
    set([0, 1], down('south', 'west'));
    frame(2);
    expect([jump.mock.calls.length, interact.mock.calls.length]).toEqual([1, 1]);
    expect(game.player!.position.z).toBeGreaterThan(0);
    session.dispose();
  });

  it('knows what the player used last, tells the script of a change and names its buttons', () => {
    const device = vi.fn(), { session, game, frame, set } = mount({}, { device, gamepad: g => { expect(g.input.device).toBe('gamepad'); } });
    const press = (pointerType: string) => window.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType }));
    const names = () => [game.input.device, ...(['jump', 'use', 'move', 'left', 'restart'] as const).map(name => game.input.nameOf(name))].join();
    set();
    frame(2);
    expect(names()).toBe('keys,Space,E,WASD / Arrows,A,R');
    set([], down('north'));
    frame(2);
    expect(names()).toBe('gamepad,A / Cross,X / Square,Left stick,Left stick ←,Start');
    key('keydown', 'w');
    expect(game.input.device).toBe('keys');
    set([0, -1]);
    frame();
    expect(game.input.device).toBe('gamepad');
    // Of the two, the one that begins last. A stick that is still over does not take it back.
    press('mouse');
    frame(2);
    expect(game.input.device).toBe('keys');
    press('touch');
    expect(names()).toBe('touch,Jump,Use,Arrows,←,Restart');
    game.restart();
    expect(device.mock.calls.map(call => call[1])).toEqual(['gamepad', 'keys', 'gamepad', 'keys', 'touch']);
    // Before the run has begun its script has nothing to write yet.
    const preparing = vi.spyOn(Game.prototype, 'preparingPhysics', 'get').mockReturnValue(true);
    key('keydown', 'a');
    expect([game.input.device, device.mock.calls.length]).toEqual(['keys', 5]);
    preparing.mockRestore();
    session.dispose();
    press('touch');
    expect(device).toHaveBeenCalledTimes(5);
  });

  it('begins with a touch screen where there is one, and names the stick there', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' }));
    const begun: string[] = [], { session, game } = mount({ controls: { stick: true } }, { start: g => { begun.push(g.input.nameOf('move'), g.input.nameOf('left')); } });
    expect([begun, game.input.nameOf('jump')]).toEqual([['Stick', 'Stick ←'], 'Jump']);
    session.dispose();
  });

  it('leaves gamepads alone where the project says so, and where there is no such thing', () => {
    const off = mount({ controls: { gamepad: false } });
    off.set([0, 1]);
    off.frame(3);
    expect([off.getGamepads.mock.calls.length, off.game.player!.position.z]).toEqual([0, 0]);
    off.session.dispose();
    for (const refuse of [undefined, () => { throw new DOMException('No.', 'SecurityError'); }]) {
      const { frame, session, game } = mount();
      Object.assign(navigator, { getGamepads: refuse });
      frame(3);
      expect(game.time).toBeGreaterThan(0);
      session.dispose();
    }
  });

  it('stands still in a pause, tells its page of a button and goes on with the keys that are held', () => {
    const gamepad = vi.fn((_game: Game, button: string) => { if (button === 'start') { session.resume(); return true; } }), update = vi.fn();
    const { session, game, frame, set, renderer, canvas } = mount({}, { gamepad, update }), jump = vi.spyOn(game, 'jump'), sounds = vi.spyOn(game, 'holdSounds');
    set();
    frame(3);
    session.pause();
    const { time } = game, drawn = renderer.render.mock.calls.length;
    update.mockClear();
    key('keydown', 'w');
    key('keydown', ' ');
    key('keyup', ' ');
    key('keydown', 'e');
    key('keyup', 'e');
    set([1, 0], down('south'));
    frame(5);
    expect([game.time, renderer.render.mock.calls.length, jump.mock.calls.length, game.objectives.size, update.mock.calls.length]).toEqual([time, drawn, 0, 0, 0]);
    // The picture is drawn again when the page changes its shape.
    for (const side of ['clientWidth', 'clientHeight']) Object.defineProperty(canvas, side, { value: 300 });
    window.dispatchEvent(new Event('resize'));
    frame(3);
    expect(renderer.render).toHaveBeenCalledTimes(drawn + 1);
    set([], down('south', 'start'));
    frame();
    expect(gamepad.mock.calls.map(call => call[1])).toEqual(['south', 'start']);
    expect(sounds.mock.calls).toEqual([[true], [false]]);
    expect([...game.keys]).toEqual(['w']);
    frame(3);
    expect(game.time).toBeGreaterThan(time);
    expect(jump).not.toHaveBeenCalled();
    session.dispose();
  });
});

it('plays a headless game and its replay without a gamepad, whatever is plugged in', async () => {
  const getGamepads = vi.fn(() => [pad([1, 1, 1, 1], down('south', 'start'))]);
  Object.assign(navigator, { getGamepads });
  const project: GameProject = { ...createProject('Headless'), camera: { position: [0, 5, 10], target: [0, 0, 0], fov: 60 }, nodes: [makeNode('fox', 'hero', { role: 'player' })] };
  const session = createGameSession(project, {}, { mode: 'headless', clock: 'manual' });
  await session.ready;
  const { state } = await session.advance(60, ['forward']);
  expect(session.game.input.device).toBe('keys');
  expect(state.player!.position[0]).toBeCloseTo(0, 9);
  expect(await replayGame(session, session.recording())).toMatchObject({ tick: 60, player: state.player });
  expect(getGamepads).not.toHaveBeenCalled();
  session.dispose();
});

it('has no gamepad in the input of a page that brings none', () => {
  const input = new PlayerInput(new Set(['w']));
  input.lend();
  input.sample(1 / 60);
  expect([input.moveY, input.drive, input.brake, input.lookX, input.held('forward')]).toEqual([1, 1, 0, 0, true]);
});
