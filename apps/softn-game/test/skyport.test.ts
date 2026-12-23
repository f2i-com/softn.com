// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Game, type GameHooks, type GameProject } from '@softn/game';
import { assets } from '../../../examples/game-studio/skyport/tools/assets.mjs';
import { author } from '../../../examples/game-studio/skyport/tools/project.mjs';

// The game's modules are plain JavaScript.
const sources = import.meta.glob<any>('../../../examples/game-studio/skyport/src/*.js');
const source = (name: string): Promise<any> => sources[`../../../examples/game-studio/skyport/src/${name}.js`]();
const tick = 1 / 120;
let levels: any, rules: any, tapes: any, runner: any, colours: any;
beforeAll(async () => { [levels, rules, tapes, runner, colours] = await Promise.all(['levels', 'run', 'tapes', 'runner', 'umbrellas'].map(source)); });

/** One run without a picture. */
function go(stage: any) {
  const said: [string, any][] = [], run = rules.makeRun(stage, (what: string, data: any) => said.push([what, data]));
  const play = (hand: object, seconds: number, until?: () => unknown) => { for (let t = 0; t < seconds && !until?.(); t += tick) run.step({ x: 0, up: false, down: false, ...hand }); };
  return { run, me: run.me, play, heard: (what: string) => said.filter(([name]) => name === what).map(([, data]) => data) };
}
const small = (more: object) => ({ name: 'Test', look: 0, times: [10, 20, 30], start: [0, 0], ship: [60, 0], decks: [[-10, 0, 20, 'rock']], coins: [], flags: [], ...more });

describe('the stages', () => {
  it.each([0, 1, 2, 3, 4, 5, 6, 7])('stage %i can be done with every token, no fall and three stars', i => {
    const stage = levels.stages[i], { run, heard } = go(stage);
    for (const hand of tapes.unroll(tapes.tapes[i])) { run.step(rules.hands[hand]); if (run.done) break; }
    expect(run, stage.name).toMatchObject({ done: true, falls: 0, got: [true, true, true], flag: stage.flags.length - 1 });
    expect(heard('flag')).toHaveLength(stage.flags.length);
    expect(run.time).toBeLessThan(stage.times[0]);
    // Three stars want a good run, not a perfect one.
    expect(stage.times[0] - run.time).toBeGreaterThan(2);
    expect(stage.times[0]).toBeLessThan(stage.times[1]);
    expect(stage.times[1] + 15).toBeLessThan(stage.times[2]);
  });
  it('puts every lamp on something that stands still, and every tip before the ship', () => {
    for (const { name, flags, decks, tips = [], ship, start } of levels.stages) {
      for (const [x, y] of [start, ...flags]) expect(decks.some(([x0, top, w]: number[]) => x > x0 && x < x0 + w && Math.abs(top - y) < .01), `${name} ${x}`).toBe(true);
      for (const [x] of tips) expect(x, name).toBeLessThan(ship[0]);
    }
  });
});

describe('the courier', () => {
  it('jumps higher the longer the key is held, and still jumps just after an edge', () => {
    const high = (hold: number) => {
      const { me, play } = go(small({}));
      let top = 0;
      play({}, .1);
      play({ up: true }, hold, () => { top = Math.max(top, me.y); });
      play({}, 1.5, () => { top = Math.max(top, me.y); });
      return top;
    };
    expect(high(.05)).toBeLessThan(1.4);
    expect(high(.5)).toBeGreaterThan(2);
    const { me, play } = go(small({}));
    play({ x: 1 }, 5, () => !me.on && me.x > 9);
    play({ x: 1 }, .05);
    play({ x: 1, up: true }, .05);
    expect(me.vy).toBeGreaterThan(5);
  });
  it('holds on to an edge, climbs up or lets go', () => {
    const wall = small({ decks: [[-10, 0, 14, 'rock'], [6, 3.2, 8, 'rock', 9]] }), hang = () => {
      const made = go(wall);
      made.play({ x: 1 }, 5, () => made.me.x > 3.4);
      made.play({ x: 1, up: true }, 3, () => made.me.state === 'hang');
      return made;
    };
    const up = hang();
    expect(up.me.state).toBe('hang');
    expect(up.me.x).toBeLessThan(6);
    up.play({ x: 1 }, .8);
    expect(up.me).toMatchObject({ state: 'run', y: 3.2 });
    expect(up.heard('climb')).toHaveLength(1);
    const down = hang();
    down.play({}, 1);
    expect(down.me.state).toBe('hang');
    down.play({ down: true }, .4);
    expect(down.me.state).toBe('run');
    expect(down.me.y).toBeLessThan(1);
  });
  it('rides a cable and keeps its speed at the end of it', () => {
    const { me, play, heard } = go(small({ decks: [[-10, 0, 12, 'rock']], zips: [[2, 3.2, 22, -2]] }));
    play({ x: 1 }, 5, () => me.x > .6);
    play({ x: 1, up: true }, 2, () => me.state === 'zip');
    expect(me.state).toBe('zip');
    play({}, 1);
    const { x } = me;
    expect(me.vx).toBeGreaterThan(5);
    expect(me.y + runner.reach).toBeCloseTo(3.2 - (x - 2) * .26, 1);
    play({}, 5, () => me.state !== 'zip');
    expect(heard('off')).toHaveLength(1);
    expect(me.vx).toBeGreaterThan(5);
  });
  it('floats with an umbrella only, and rises over a fan', () => {
    const fall = (more: object) => { const made = go(small({ decks: [[-10, 20, 11, 'dock']], start: [0, 20], ...more })); made.play({ x: 1 }, 1, () => made.me.x > 2); made.play({ up: true }, 1.2); return made.me; };
    expect(fall({}).vy).toBeLessThan(-12);
    const slow = fall({ umbrella: true });
    expect(slow.open).toBe(true);
    expect(slow.vy).toBeGreaterThan(-3);
    expect(fall({ umbrella: true, fans: [[2, 0, 8, 30]] }).vy).toBeGreaterThan(4);
  });
});

describe('what moves', () => {
  it('sends a ferry off with somebody on board, and back alone', () => {
    const { run, me, play, heard } = go(small({ decks: [[-10, 0, 12, 'rock'], [20, 0, 6]], ferries: [[4, 0, 16, 0, 3, 3]] })), [ferry] = run.world.things, [deck] = ferry.decks;
    play({}, 2);
    expect(deck.x0).toBeCloseTo(2.5);
    play({ x: 1 }, 3, () => me.on === deck && me.x > 3.6);
    play({}, 2);
    expect(me.on).toBe(deck);
    expect(me.x).toBeGreaterThan(8);
    play({}, 1.4);
    expect(deck.x0).toBeCloseTo(14.5);
    play({ x: 1, up: true }, .4);
    play({ x: 1 }, 1, () => me.on && me.on !== deck);
    play({}, 6);
    expect(deck.x0).toBeCloseTo(2.5);
    expect(heard('ferry').map(d => d.on)).toEqual([true, false]);
  });
  it('lets a balloon sink under who stands on it, and breaks old boards', () => {
    const { run, play } = go(small({ start: [0, 5], decks: [[30, 0, 5, 'rock']], balloons: [[0, 5, 3]] })), [balloon] = run.world.things;
    play({}, 1.5);
    expect(balloon.sink).toBeGreaterThan(1);
    const old = go(small({ start: [0, 5], decks: [[-10, 0, 20, 'rock']], planks: [[-1, 5, 2]] }));
    old.play({}, .4);
    expect(old.me.y).toBeCloseTo(5, 0);
    old.play({}, 1);
    expect(old.me.y).toBe(0);
    expect(old.heard('break')).toHaveLength(1);
    old.play({}, 4);
    expect(old.run.world.things[0].decks[0].gone).toBe(false);
  });
  it('blows harder on an umbrella', () => {
    const drift = (up: boolean) => { const made = go(small({ umbrella: true, start: [0, 30], decks: [[-60, 0, 120, 'rock']], gusts: [[-50, 50, 10, 4, 4]] })); made.play({ up }, 1.5); return made.me.x; };
    expect(drift(true)).toBeGreaterThan(drift(false) * 1.8);
  });
});

describe('the rules', () => {
  it('starts the clock with the first step, and brings who has fallen back to the last lamp', () => {
    const { run, me, play, heard } = go(small({ decks: [[-10, 0, 14, 'rock'], [30, 0, 4, 'rock']], flags: [[2, 0]] }));
    play({}, 2);
    expect(run.time).toBe(0);
    play({ x: 1 }, 6, () => run.falls);
    const { time } = run;
    expect(heard('flag')).toHaveLength(1);
    play({}, 2);
    expect(run).toMatchObject({ falls: 1, flag: 0 });
    expect(me).toMatchObject({ x: 2, y: 0 });
    expect(run.time).toBeCloseTo(time + 2, 1);
  });
  it('has a token only once, and is done on the deck of the ship', () => {
    const { run, play, heard } = go(small({ ship: [10, 0], coins: [[3, 1], [5, 1], [7, 9]] }));
    play({ x: 1 }, 1.2);
    play({ x: -1 }, 1);
    play({ x: 1 }, 4);
    expect(run).toMatchObject({ done: true, got: [true, true, false] });
    expect(heard('coin')).toHaveLength(2);
    expect(heard('done')).toHaveLength(1);
    const { time } = run;
    play({}, 1);
    expect(run.time).toBe(time);
  });
  it('has a colour for every few tokens, up to all of them', () => {
    const need = colours.umbrellas.map((u: any) => u.tokens);
    expect(need).toEqual([...need].sort((a, b) => a - b));
    expect([need[0], need.at(-1)]).toEqual([0, levels.stages.length * 3]);
  });
});

describe('the game', () => {
  let project: GameProject;
  beforeAll(() => { project = author(assets()); }, 60_000);
  const { innerWidth, innerHeight } = window;
  afterEach(() => { document.body.innerHTML = ''; localStorage.clear(); delete (globalThis as any).hub; Object.assign(window, { innerWidth, innerHeight }); });
  async function open({ size = [1280, 720], saved }: { size?: number[]; saved?: object } = {}) {
    // Every game starts its own copy of the script.
    vi.resetModules();
    Object.assign(window, { innerWidth: size[0], innerHeight: size[1] });
    if (saved) localStorage.setItem('skyport', JSON.stringify(saved));
    const hooks = await source('game') as GameHooks, game = new Game(project, hooks);
    game.camera.aspect = size[0] / size[1];
    game.camera.updateProjectionMatrix();
    game.restart();
    const run = (seconds: number, until?: () => unknown, dt = 1 / 60) => { for (let t = 0; t < seconds && !until?.(); t += dt) game.step(dt); };
    const press = (key: string) => { game.setKey(key, true); run(.05); game.setKey(key, false); run(.05); };
    run(.2);
    const hub = (globalThis as any).hub;
    return {
      game, hooks, run, press, hub, text: () => document.getElementById('skyport')?.textContent ?? '', kept: () => JSON.parse(localStorage.getItem('skyport')!),
      click: (id: string) => { document.getElementById('skyport-' + id)!.click(); run(.05); },
      /** Run a stage as its tape does. */
      play: (i: number) => { hub.act('stage-' + i); hub.play(tapes.unroll(tapes.tapes[i])); },
    };
  }
  const point = (type: string, id: number, x: number, y: number) => document.getElementById('skyport-zone')!.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { pointerId: id, pointerType: 'touch', clientX: x, clientY: y }));

  it('takes a stage to its stars, keeps the best run, gives an umbrella and offers the next stage', async () => {
    const { game, run, hub, text, click, play, kept } = await open();
    run(2);
    expect(text()).toContain('Start with Old harbour');
    for (const { name, hour } of levels.stages) { expect(text()).toContain(name); expect(text()).toContain(hour); }
    click('umb3');
    expect(text()).toContain('Blue needs 9 more tokens.');
    expect(hub.state.umbrella).toBe(0);
    play(0);
    run(60, () => hub.state.scene === 'over');
    run(3);
    expect(hub.state.mine).toMatchObject({ lost: false, stars: 3, record: true, gift: { name: 'Red' } });
    expect(text()).toContain('On board with 57 seconds to spare.');
    expect(text()).toContain('Red umbrella for 3 tokens.');
    const { best, stars, coins, ways, splits, umbrella } = kept();
    expect([stars[0], coins[0], umbrella]).toEqual([3, 7, 1]);
    expect(best[0]).toBeCloseTo(hub.run.time, 1);
    // Ten places a second, two numbers each.
    expect(ways[0].length / 20).toBeCloseTo(best[0], 0);
    expect(splits[0]).toHaveLength(2);
    // A slower run with fewer tokens takes nothing away.
    play(0);
    run(1);
    hub.run.time += 20;
    run(60, () => { hub.run.got.fill(false); return hub.state.scene === 'over'; });
    expect(hub.state.mine).toMatchObject({ stars: 2, record: false });
    expect(kept()).toMatchObject({ best, stars, coins });
    run(1);
    click('onext');
    expect(hub.state).toMatchObject({ scene: 'play', at: 1 });
    click('pause');
    expect(text()).toContain('Cable bay');
    click('home');
    expect(text()).toContain('Go on with Cable bay');
    click('umb0');
    expect(kept().umbrella).toBe(0);
    game.dispose();
  }, 60_000);
  it('lets the ship leave without who is late', async () => {
    const { game, hub, run, text, kept } = await open();
    hub.act('stage-1');
    game.setKey('d', true);
    run(.2);
    game.setKey('d', false);
    hub.run.time = 79;
    run(.1);
    expect(text()).toContain('The ship casts off in ten seconds');
    const from = hub.scene.ship.position.x;
    run(12, () => hub.state.scene === 'over');
    expect(hub.state.mine.lost).toBe(true);
    run(5);
    expect(text()).toContain('The ship has left');
    expect(hub.scene.ship.position.x).toBeGreaterThan(from + 5);
    expect(kept()?.best?.[1] ?? 0).toBe(0);
    game.dispose();
  }, 60_000);
  it('plays with keys alone', async () => {
    const { game, hub, run, press, text } = await open();
    press('enter');
    expect(hub.state).toMatchObject({ scene: 'play', at: 0 });
    run(.3);
    expect(text()).toContain('Run with the arrow keys or A and D. Space jumps.');
    game.setKey('arrowright', true);
    run(.5);
    const { x } = hub.run.me;
    expect(x).toBeGreaterThan(-5);
    game.setKey(' ', true);
    run(.2);
    expect(hub.run.me.y).toBeGreaterThan(.8);
    game.setKey(' ', false);
    game.setKey('arrowright', false);
    press('p');
    expect(hub.state.scene).toBe('pause');
    const { time } = hub.run;
    run(1);
    expect(hub.run.time).toBe(time);
    press('p');
    run(.5);
    expect(hub.run.time).toBeGreaterThan(time + .3);
    press('backspace');
    expect(hub.run).toMatchObject({ time: 0, left: false });
    game.dispose();
  }, 60_000);
  it('plays with two thumbs, and says so', async () => {
    const { game, hub, run, text, click } = await open({ size: [390, 844] });
    document.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType: 'touch' }));
    click('play');
    run(.3);
    expect(text()).toContain('Run with your left thumb.');
    expect(document.getElementById('skyport-jump')).not.toBeNull();
    // Somewhere on the left, not only on the pad.
    point('pointerdown', 1, 170, 500);
    run(.2);
    expect(hub.run.left).toBe(false);
    point('pointermove', 1, 200, 500);
    run(.5);
    const { me } = hub.run, { x } = me;
    expect(x).toBeGreaterThan(-5);
    point('pointerdown', 2, 330, 640);
    run(.15);
    expect(me.y).toBeGreaterThan(.7);
    expect(me.vx).toBeGreaterThan(5);
    point('pointerup', 2, 330, 640);
    point('pointermove', 1, 130, 500);
    run(1.4);
    expect(me.vx).toBeLessThan(-5);
    point('pointercancel', 1, 130, 500);
    run(1);
    expect(me.vx).toBe(0);
    game.dispose();
  }, 60_000);
  it('plays with a gamepad alone: the stick never jumps, and only drops when it is meant', async () => {
    const { game, hooks, hub, run, text } = await open(), pad = (button: string) => { const used = (hooks as any).gamepad(game, button); run(.05); return used; }, move = (x: number, y: number) => { game.input.pad.move = { x, y }; };
    game.input.device = 'gamepad';
    expect(pad('south')).toBe(true);
    run(.3);
    expect(text()).toContain('Run with the left stick. A jumps.');
    expect(text()).not.toMatch(/arrow|Space/);
    // Pushed up as well, as thumbs do.
    move(.8, .6);
    game.input.pad.keys.add('w').add('arrowup');
    run(.4);
    const { me } = hub.run;
    expect(me.vx).toBeGreaterThan(6);
    expect(me.y).toBe(0);
    game.input.pad.keys.add(' ');
    run(.15);
    expect(me.y).toBeGreaterThan(.7);
    game.input.pad.keys.clear();
    move(0, 0);
    run(1);
    // On a dock, through which one can drop.
    me.place(15, .6);
    run(.1);
    move(.7, -.7);
    run(.1);
    expect(me.on).toBeTruthy();
    move(0, -1);
    run(.1);
    expect(me.on).toBeUndefined();
    expect(pad('start')).toBe(true);
    expect(hub.state.scene).toBe('pause');
    pad('east');
    expect(hub.state.scene).toBe('title');
    game.dispose();
  }, 60_000);
  it('flies the best run beside a new one, and tells how far ahead one is at a lamp', async () => {
    const { game, hub, run, text, play } = await open();
    play(0);
    run(1);
    expect(hub.scene.dart.visible).toBe(false);
    run(60, () => hub.state.scene === 'over');
    hub.state.splits[0] = hub.state.splits[0].map((t: number) => t + 1.5);
    play(0);
    run(4);
    const { dart } = hub.scene;
    expect(dart.visible).toBe(true);
    // The same tape again: it flies where the courier runs.
    expect(Math.abs(dart.position.x - hub.run.me.x)).toBeLessThan(1);
    run(30, () => hub.run.flag === 0);
    run(.1);
    expect(text()).toContain('Lamp lit, 1.5 s ahead');
    game.dispose();
  }, 60_000);
  it.each([[1280, 720], [390, 844], [844, 390]])('keeps the courier in sight on a screen of %i by %i, clear of the words', async (w, h) => {
    const { game, hub, run, play } = await open({ size: [w, h] }), seen = (up: number) => hub.cam.seen(hub.run.me.x, hub.run.me.y + up);
    for (const i of [2, 4, 5, 7]) {
      play(i);
      run(.1);
      run(60, () => {
        const [feet, head] = [seen(0), seen(1.8)];
        if (hub.run.wait <= 0 && hub.state.scene === 'play') {
          expect(Math.min(feet.x, w - feet.x), `${i} at ${hub.run.time}`).toBeGreaterThan(w * .06);
          expect(head.y, `${i} at ${hub.run.time}`).toBeGreaterThan(h * .04);
          expect(feet.y, `${i} at ${hub.run.time}`).toBeLessThan(h * .96);
        }
        return hub.state.scene === 'over';
      }, 1 / 30);
      expect(hub.state.mine.lost).toBe(false);
    }
    // The result covers one side, and who is on board stands on the other.
    run(4);
    const at = seen(1);
    if (w < h) expect(at.y).toBeLessThan(h * .54);
    else expect(at.x).toBeGreaterThan(w * .36);
    game.dispose();
  }, 120_000);
  it('plays the stages behind the title one after the other', async () => {
    const { game, hub, run } = await open();
    expect(hub.state).toMatchObject({ scene: 'title', at: 0 });
    run(8);
    expect(hub.run.me.x).toBeGreaterThan(10);
    run(60, () => hub.state.at === 1, 1 / 30);
    expect(hub.state).toMatchObject({ scene: 'title', at: 1, best: levels.stages.map(() => 0) });
    game.dispose();
  }, 60_000);
  it('draws in frames of any length, without a number that is none', async () => {
    const { game, hub, run, play } = await open(), fine = (list: ArrayLike<number>) => Array.from(list).every(Number.isFinite);
    play(6);
    let i = 0;
    run(12, () => {
      game.step([0, .0007, 1 / 144, 1 / 30, .05, .2][i++ % 6]);
      expect(fine(hub.courier.body.keys.flatMap((k: any) => [...k.rotation, ...(k.translation ?? [])])), `bones at ${i}`).toBe(true);
      expect(fine(hub.courier.scarf.mesh.geometry.attributes.position.array), `scarf at ${i}`).toBe(true);
    });
    game.dispose();
  }, 60_000);
  it('shows no model that is only there to be copied, also after a change of the picture', async () => {
    const { modelIds } = await source('scene'), { game, hub, run } = await open(), hidden = () => { for (const id of [...modelIds, 'stone', 'sea', 'cloud']) expect(game.objects.get(id)!.visible, id).toBe(false); };
    hub.act('stage-3');
    run(.2);
    hidden();
    hub.act('fine');
    run(.1);
    expect(hub.state.fine).toBe(false);
    hidden();
    expect(game.objects.get('courier')!.visible).toBe(true);
    game.dispose();
  }, 60_000);
});
