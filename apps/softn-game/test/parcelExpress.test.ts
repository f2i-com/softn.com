// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Game, type GameHooks, type GameProject } from '@softn/game';
import { assets } from '../../../examples/game-studio/parcel-express/tools/assets.mjs';
import { author } from '../../../examples/game-studio/parcel-express/tools/project.mjs';

// The game's modules are plain JavaScript.
const sources = import.meta.glob<any>('../../../examples/game-studio/parcel-express/src/*.js');
const source = (name: string): Promise<any> => sources[`../../../examples/game-studio/parcel-express/src/${name}.js`]();
const step = 1 / 60;
let levels: any, halls: any, rules: any, pilotOf: any, freight: any, layout: any;
beforeAll(async () => { [levels, halls, rules, pilotOf, freight, layout] = await Promise.all(['levels', 'hall', 'shift', 'pilot', 'freight', 'layout'].map(source)); });

/** One shift without a picture. */
function work(level: any, seed = 7) {
  const said: [string, any][] = [], shift = rules.makeShift(level, (what: string, data: any) => said.push([what, data]), seed);
  const run = (seconds: number, act?: () => unknown) => { for (let t = 0; t < seconds && !act?.(); t += step) shift.step(step); };
  const heard = (what: string) => said.filter(([name]) => name === what).map(([, data]) => data);
  return { shift, run, heard };
}
const small = (more: object) => ({ name: 'Test', count: 1, every: [2, 2], size: 5, hurry: 0, blank: 0, map: ['....A....', '....^....', '1>>>*>>>B'], ...more });

describe('the halls', () => {
  it('has a way from every tunnel, and on from every sorter', () => {
    for (const level of levels.shifts) {
      const hall = halls.readHall(level);
      expect(hall.sorters.length, level.name).toBeGreaterThan(0);
      for (const feed of hall.feeds) expect(hall.reach(feed).length, level.name).toBeGreaterThan(1);
      for (const dock of hall.docks) expect(hall.feeds.some((f: any) => hall.reach(f).includes(dock)), level.name + ' ' + dock.name).toBe(true);
      for (const o of hall.sorters) expect(o.outs.length, level.name).toBeGreaterThan(1);
      // A camera is on a belt that parcels pass.
      if (level.blank) expect(hall.cells.filter((c: any) => c.scan && c.kind === 'belt'), level.name).toHaveLength(1);
    }
  });
  it('keeps the cages and signs off the belts', () => {
    for (const level of levels.shifts) {
      const hall = halls.readHall(level);
      layout.furnish(hall, {});
      for (const { cage, sign, name } of hall.docks) for (const o of hall.cells) if (o.kind !== 'dock') {
        expect(Math.max(Math.abs(cage[0] - o.x), Math.abs(cage[1] - o.z)), `${level.name}, cage ${name}`).toBeGreaterThan(1.5);
        expect(Math.max(Math.abs(sign[0] - o.x), Math.abs(sign[1] - o.z)), `${level.name}, sign ${name}`).toBeGreaterThan(.75);
      }
    }
  });
  it('knows the shortest way at a sorter', () => {
    const hall = halls.readHall(small({})), [o] = hall.sorters;
    expect(o.outs[hall.best(o, 0)]).toBe(3);
    expect(o.outs[hall.best(o, 1)]).toBe(0);
  });
});

describe('the belts', () => {
  it('carries a parcel round a bend and does not lose it', () => {
    const { shift, run, heard } = work(small({ map: ['1>v....', '..v....', '..>>*>A', '....v..', '....B..'] }));
    let off = 0, was = 0;
    run(30, () => {
      const [box] = shift.freight.boxes;
      if (box) { if (!shift.hall.cellAt(box.x, box.z)) off++; was = box.a; }
      return shift.done;
    });
    expect(off).toBe(0);
    expect(was).not.toBe(0);
    expect(heard('right').length + heard('wrong').length).toBe(1);
  });
  it('lets parcels push each other, but not lie in each other', () => {
    const hall = { cells: [], wide: 1, deep: 1, at: () => undefined, exit: () => undefined, flow: () => [0, 0, .5] }, world = freight.makeFreight(hall);
    const a = freight.makeBox({ hx: .4, hz: .3, h: .3, x: -1.2, vx: 3 }), b = freight.makeBox({ hx: .4, hz: .3, h: .3 });
    world.boxes.push(a, b);
    for (let i = 0; i < 90; i++) world.step(step);
    expect(b.x).toBeGreaterThan(.02);
    expect(b.x - a.x).toBeGreaterThan(.78);
    // A box that is loose slides over the other one.
    Object.assign(a, { x: -1.2, z: 0, a: 0, w: 0, vx: 4, vz: 0, loose: 1 });
    Object.assign(b, { x: 0, z: 0, a: 0, w: 0, vx: 0, vz: 0 });
    for (let i = 0; i < 30; i++) world.step(step);
    expect(b.x).toBe(0);
  });
  it('sends what is already on its way out of a sorter the way it had', () => {
    const { hall } = work(small({})).shift, [o] = hall.sorters;
    hall.sorters[0].turn = o.outs.indexOf(3);
    expect(hall.exit(o.x + .6, o.z)).toBe(0);
    expect(hall.flow(o.x + .6, o.z, 0)[0]).toBeGreaterThan(1);
    expect(hall.flow(o.x, o.z)[1]).toBeLessThan(-1);
  });
});

describe('the shifts', () => {
  it.each([0, 1, 2, 3, 4, 5, 6, 7])('shift %i ends, and good work brings two stars or more on most nights', i => {
    const stars = [];
    for (const seed of [3, 11, 29]) {
      const { shift, run, heard } = work(levels.shifts[i], seed), pilot = pilotOf.makePilot(shift);
      run(400, () => { pilot.step(); return shift.done; });
      expect(shift.done, `night ${seed}`).toBe(true);
      expect(shift.right + shift.wrong).toBe(shift.level.count);
      expect(shift.stars, `night ${seed}: ${shift.points} of ${shift.perfect}`).toBeGreaterThan(0);
      expect(heard('go').length).toBeGreaterThan(1);
      stars.push(shift.stars);
    }
    // In the rush hour two parcels can come to a sorter side by side.
    expect(stars.reduce((a, b) => a + b), stars.join()).toBeGreaterThan(i === 6 ? 4 : 6);
  }, 60_000);
  it('gives few points to who does nothing', () => {
    for (const level of levels.shifts) {
      const { shift, run } = work(level);
      run(500, () => shift.done);
      expect(shift.done, level.name).toBe(true);
      expect(shift.stars, level.name).toBeLessThan(2);
    }
  }, 60_000);
  it('ends the night without end with the third mistake, and brings another night each time', () => {
    const first = [1, 2, 3, 4].map(seed => work(levels.endless, seed).shift.next.map((p: any) => p.to + '-' + p.kind + '-' + p.seed).join());
    expect(new Set(first).size).toBe(4);
    const { shift, run } = work(levels.endless);
    run(400, () => shift.done);
    expect(shift).toMatchObject({ done: true, wrong: 3 });
  }, 60_000);
});

describe('the rules', () => {
  /** A shift with parcels of our own choice, all for route 1 unless told otherwise. */
  const plan = (list: object[], more: object = {}) => {
    const made = work(small({ count: list.length, ...more }));
    list.forEach((p, i) => { if (made.shift.next[i]) Object.assign(made.shift.next[i], { from: 0, to: 1, kind: 0, blank: false, hurry: false, wrap: 0, ...p }); });
    return made;
  };
  it('pays more for a row without a mistake, and takes a part of it for one', () => {
    expect([0, 4, 5, 14, 20, 90].map(rules.times)).toEqual([1, 1, 2, 3, 5, 5]);
    const { shift, run, heard } = plan([{}, {}, { to: 0 }]);
    shift.streak = 23;
    run(40, () => shift.done);
    expect(heard('right').map(d => d.won)).toEqual([50, 50]);
    expect(heard('wrong')).toHaveLength(1);
    expect(shift).toMatchObject({ points: 90, streak: 15, longest: 25, right: 2, wrong: 1 });
  });
  it('pays for express only in time', () => {
    const { shift, run, heard } = plan([{ hurry: true }, { hurry: true }]);
    run(40, () => { const p = shift.parcels[1]; if (p) p.limit = .1; return shift.done; });
    expect(heard('right').map(d => [d.won, d.fast, d.late])).toEqual([[30, true, false], [10, false, true]]);
    expect(shift.late).toBe(1);
  });
  it('takes a full cage away, closes the chute meanwhile and pays for one without a mistake', () => {
    const { shift, run, heard } = plan([{}, {}, {}, {}], { size: 3, every: [1.4, 1.4] }), dock = shift.hall.docks[1], [, cage] = shift.cages;
    run(40, () => heard('go').length);
    expect(heard('right').map(d => d.clean)).toEqual([false, false, true]);
    expect(shift.points).toBe(55);
    expect(dock.shut).toBe(true);
    // The fourth waits in front of the gate until the next cage is there.
    run(2.2);
    expect(shift.right).toBe(3);
    expect(shift.freight.boxes).toHaveLength(1);
    run(20, () => shift.done);
    expect(shift.right).toBe(4);
    expect(cage).toMatchObject({ sent: 1, state: 'here' });
    expect(cage.items).toHaveLength(1);
  });
  it('stops the tunnels for as long as it is told, and loses what does not fit in one', () => {
    const { shift, run, heard } = plan([{}, {}, {}, {}, {}], { every: [1, 1] });
    shift.hold(true);
    run(4.5);
    expect(shift.parcels).toHaveLength(0);
    expect(shift.waiting[0].length).toBe(3);
    run(2);
    expect(heard('away')).toHaveLength(2);
    shift.hold(false);
    run(30, () => shift.done);
    expect(shift).toMatchObject({ right: 3, wrong: 2 });
  });
  it('reads a parcel without an address under the camera only', () => {
    const { shift, run, heard } = plan([{ blank: true }], { scan: [[2, 2]] }), x = shift.hall.cells.find((c: any) => c.scan).x;
    run(20, () => shift.parcels.length);
    const [parcel] = shift.parcels;
    expect(parcel.read).toBe(false);
    run(20, () => parcel.read);
    expect(Math.abs(parcel.box.x - x)).toBeLessThan(.3);
    expect(heard('scan')).toHaveLength(1);
  });
  it('frees two parcels that wedge each other', () => {
    const { shift, run } = plan([{}, {}], { every: [1, 1] });
    run(6, () => shift.parcels.length > 1);
    const [a] = shift.freight.boxes;
    // Something holds the first one, and the second cannot pass until one of them is loose.
    const past = () => shift.parcels.some((p: any) => p.box !== a && p.box.x > -2);
    run(9, () => { Object.assign(a, { x: -3, vx: 0, vz: 0 }); return past(); });
    expect(past()).toBe(true);
    expect(shift.bumped).toBeGreaterThan(0);
  });
  it('puts parcels into a cage so that none lies in another', () => {
    const { shift, run } = plan(Array.from({ length: 6 }, (_, i) => ({ kind: [2, 0, 0, 1, 4, 3][i], seed: i * 37 })), { size: 7, every: [1.4, 1.4] }), [, cage] = shift.cages;
    run(60, () => shift.done);
    run(1);
    const lie = cage.items.map((p: any) => { const at = rules.resting(p); return { ...at, a: Math.abs(Math.cos(at.a)), h: p.size.h, hx: p.size.hx, hz: p.size.hz }; });
    expect(lie).toHaveLength(6);
    for (const [i, p] of lie.entries()) {
      // The long side lies across the cage, whichever way round the parcel came.
      expect(p.a, String(i)).toBeLessThan(.1);
      for (const q of lie.slice(i + 1)) {
        const apart = Math.max(Math.abs(p.along - q.along) - p.hz - q.hz, Math.abs(p.across - q.across) - p.hx - q.hx, p.y < q.y ? q.y - p.y - p.h : p.y - q.y - q.h);
        expect(apart).toBeGreaterThan(-.07);
      }
    }
  });
});

describe('the game', () => {
  let project: GameProject;
  beforeAll(() => { project = author(assets()); }, 60_000);
  afterEach(() => { document.body.innerHTML = ''; localStorage.clear(); delete (globalThis as any).hub; });
  async function open(aspect = 1.6) {
    // Every game starts its own copy of the script.
    vi.resetModules();
    const hooks = await source('game') as GameHooks, game = new Game(project, hooks);
    game.camera.aspect = aspect;
    game.camera.updateProjectionMatrix();
    game.restart();
    const run = (seconds: number, act?: () => unknown) => { for (let t = 0; t < seconds && !act?.(); t += step) game.step(step); };
    const press = (key: string) => { game.setKey(key, true); run(.05); game.setKey(key, false); run(.05); };
    run(.2);
    return { game, hooks, run, press, hub: (globalThis as any).hub, text: () => document.getElementById('parcels')?.textContent ?? '', click: (id: string) => { document.getElementById('parcels-' + id)!.click(); run(.05); } };
  }
  const point = (type: string, { x, y }: { x: number; y: number }, pointerType = 'mouse') => document.getElementById('parcels-zone')!.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { pointerId: 1, pointerType, clientX: x, clientY: y }));

  it('works a shift to its stars, keeps the best night and offers the next one', async () => {
    const { game, run, hub, text, click } = await open();
    expect(text()).toContain('Start with First sort');
    for (const { name } of hub.all) expect(text()).toContain(name);
    click('play');
    expect(text()).toContain('Click a sorter to turn it, or press its number.');
    expect(text()).toContain('0 of 18');
    run(200, () => { hub.pilot.step(); return hub.state.scene === 'over'; });
    run(2);
    expect(hub.shift.stars).toBeGreaterThan(1);
    expect(text()).toContain(`${hub.shift.right} of 18`);
    const { points, stars } = hub.shift, kept = JSON.parse(localStorage.getItem('parcel-express')!);
    expect([kept.best[0], kept.stars[0]]).toEqual([points, stars]);
    // A worse night changes nothing.
    click('oagain');
    expect(hub.state).toMatchObject({ scene: 'play', at: 0 });
    run(200, () => hub.state.scene === 'over');
    expect(hub.shift.points).toBeLessThan(points);
    const later = JSON.parse(localStorage.getItem('parcel-express')!);
    expect([later.best[0], later.stars[0]]).toEqual([points, stars]);
    click('onext');
    expect(hub.state).toMatchObject({ scene: 'play', at: 1 });
    click('pause');
    expect(text()).toContain('Three ways');
    click('home');
    expect(text()).toContain('Go on with Three ways');
    game.dispose();
  }, 60_000);
  it('turns sorters with the mouse: the middle to the next way, an edge or a pull to that way', async () => {
    const { game, hub, run, click } = await open();
    click('row2');
    run(1.5);
    const { hall } = hub.shift, o = hall.sorters[0], at = (x: number, z: number) => hub.cam.seen(o.x + x, 1, o.z + z), way = () => hall.wayOf(o);
    expect(o.outs).toEqual([0, 1, 3]);
    expect(way()).toBe(0);
    point('pointerdown', at(0, 0)); point('pointerup', at(0, 0));
    expect(way()).toBe(1);
    point('pointerdown', at(.8, 0)); point('pointerup', at(.8, 0));
    expect(way()).toBe(0);
    // A press turns it, and a pull to the right brings it back.
    point('pointerdown', at(0, 0));
    expect(way()).toBe(1);
    point('pointermove', at(1.6, 0)); point('pointerup', at(1.6, 0));
    expect(way()).toBe(0);
    // Nothing is near, so nothing turns.
    point('pointerdown', at(0, 4.5)); point('pointerup', at(0, 4.5));
    expect(way()).toBe(0);
    game.dispose();
  }, 60_000);
  it('plays with keys alone', async () => {
    const { game, hub, run, press, text } = await open();
    press('enter');
    expect(hub.state).toMatchObject({ scene: 'play', at: 0 });
    hub.act('shift-2');
    run(.1);
    const { hall } = hub.shift, ways = () => hall.sorters.map((o: any) => hall.wayOf(o));
    expect(ways()).toEqual([0, 0]);
    press('2');
    expect(ways()).toEqual([0, 3]);
    expect(hub.state.chosen).toBe(1);
    press('q');
    press('s');
    expect(ways()).toEqual([1, 3]);
    press('arrowright');
    expect(ways()).toEqual([0, 3]);
    game.setKey(' ', true);
    run(.1);
    expect(hall.held).toBe(true);
    expect(text()).toContain('Let the parcels come');
    game.setKey(' ', false);
    run(.1);
    expect(hall.held).toBe(false);
    press('p');
    expect(hub.state.scene).toBe('pause');
    const { time } = hub.shift;
    run(1);
    expect(hub.shift.time).toBe(time);
    press('p');
    run(1);
    expect(hub.shift.time).toBeGreaterThan(time + .5);
    game.dispose();
  }, 60_000);
  it('plays with a gamepad alone, and names its buttons', async () => {
    const { game, hooks, hub, run, text } = await open(), pad = (button: string) => { const used = (hooks as any).gamepad(game, button); run(.05); return used; };
    game.input.device = 'gamepad';
    expect(pad('south')).toBe(true);
    expect(text()).toContain('A turns the bright sorter');
    expect(text()).not.toMatch(/Click|Space/);
    hub.act('shift-2');
    run(.1);
    const { hall } = hub.shift, ways = () => hall.sorters.map((o: any) => hall.wayOf(o));
    pad('south');
    expect(ways()).toEqual([1, 0]);
    // The cross turns, the left stick chooses.
    pad('right');
    expect(ways()).toEqual([0, 0]);
    game.input.pad.move = { x: 1, y: 0 };
    pad('right');
    expect(hub.state.chosen).toBe(1);
    expect(ways()).toEqual([0, 0]);
    game.input.pad.move = { x: 0, y: 0 };
    game.input.pad.look = { x: 0, y: 1 };
    run(.1);
    expect(ways()).toEqual([0, 3]);
    game.input.pad.look = { x: 0, y: 0 };
    pad('west');
    expect(hall.held).toBe(true);
    pad('start');
    expect(hub.state.scene).toBe('pause');
    pad('east');
    expect(hub.state.scene).toBe('title');
    game.dispose();
  }, 60_000);
  it.each([[.52, true], [1.6, false], [2.16, false]])('shows every belt, cage and sign on a screen of %f, and hands mean what the screen shows', async (aspect, side) => {
    const { game, hub, run, press } = await open(aspect), { camera } = game;
    const on = (x: number, y: number, z: number) => { camera.updateMatrixWorld(); return camera.position.clone().set(x, y, z).project(camera); };
    for (const i of [2, 6, 7]) {
      hub.act('shift-' + i);
      run(3);
      const { hall } = hub.shift;
      expect(hub.cam.side).toBe(side);
      for (const p of [...hall.cells.map((o: any) => on(o.x, 1, o.z)), ...hall.docks.flatMap((o: any) => [on(o.cage[0], .7, o.cage[1]), on(o.sign[0], 2.4, o.sign[1])])]) {
        expect(Math.abs(p.x), hub.shift.level.name).toBeLessThan(1);
        expect(Math.abs(p.y), hub.shift.level.name).toBeLessThan(1);
      }
    }
    // An arrow key turns a sorter to where the arrow points on the screen.
    hub.act('shift-0');
    run(3);
    const { hall } = hub.shift, [o] = hall.sorters, was = on(o.x, 1, o.z);
    press(side ? 'arrowright' : 'arrowup');
    const way = hall.wayOf(o), [x, z] = halls.ways[way], to = on(o.x + x * 2, 1, o.z + z * 2);
    expect(way).toBe(3);
    if (side) expect(to.x).toBeGreaterThan(was.x + .1);
    else expect(to.y).toBeGreaterThan(was.y + .1);
    game.dispose();
  }, 60_000);
  it('draws every parcel where it is, and shows no model that is only there to be copied', async () => {
    const { modelIds } = await source('scene'), { game, hub, run } = await open(), seen = (id: string) => game.objects.get(id)!.visible;
    hub.act('shift-3');
    run(14, () => { hub.pilot.step(); });
    const { mesh } = hub.scene.parcels, at = camera(game);
    expect(hub.shift.parcels.length).toBeGreaterThan(2);
    expect(mesh.count).toBe(hub.shift.parcels.length);
    hub.shift.parcels.forEach((p: any, i: number) => {
      mesh.getMatrixAt(i, at.matrix);
      const [x, z] = [at.matrix.elements[12], at.matrix.elements[14]];
      if (p.state === 'belt') { expect(x).toBeCloseTo(p.box.x, 3); expect(z).toBeCloseTo(p.box.z, 3); }
      else expect(Math.hypot(x - p.cage.dock.cage[0], z - p.cage.dock.cage[1])).toBeLessThan(2.4);
    });
    hub.act('fine');
    run(.1);
    expect(hub.state.fine).toBe(false);
    for (const id of [...modelIds, 'parcel', 'belt', 'plate', 'sign', 'badge']) expect(seen(id), id).toBe(false);
    expect(seen('floor')).toBe(true);
    game.dispose();
  }, 60_000);
  const camera = (game: Game) => ({ matrix: game.camera.matrix.clone() });
});
