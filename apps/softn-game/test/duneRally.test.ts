// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Game, type GameHooks, type GameProject } from '@softn/game';
import { assets } from '../../../examples/game-studio/dune-rally/tools/assets.mjs';
import { author } from '../../../examples/game-studio/dune-rally/tools/project.mjs';

// The game's modules are plain JavaScript.
const sources = import.meta.glob<any>('../../../examples/game-studio/dune-rally/src/*.js');
const source = (name: string): Promise<any> => sources[`../../../examples/game-studio/dune-rally/src/${name}.js`]();
const step = 1 / 60;
let project: GameProject, terrain: any, route: any, cars: any, rivals: any, double: any;
beforeAll(async () => {
  project = author(assets());
  [terrain, route, cars, rivals, double] = await Promise.all(['terrain', 'route', 'car', 'rivals', 'double'].map(source));
}, 30_000);

describe('a stage', () => {
  /** Drives a stage without the game around it, and says how it went. */
  function drive(stage: number, order: (car: any, out: any) => void) {
    const game = new Game(project, {}), valley = terrain.readValley(project), way = route.makeRoute(stage);
    game.restart();
    const car = cars.makeCar(game, valley), out: any = {}, went = { time: 0, widest: 0, air: 0, jumps: 0, rolled: 0, end: 0 };
    car.route = way;
    car.place(way.begin);
    while (went.time < 110 && car.at.i < way.end) {
      went.time += step;
      car.read(step);
      order(car, out);
      car.drive(step, out.drive, out.steer, out.brake, 0);
      game.step(step);
      went.widest = Math.max(went.widest, Math.abs(car.at.side));
      went.air = Math.max(went.air, car.landed);
      if (car.landed > .35) went.jumps++;
      if (car.up.y < .3) went.rolled += step;
    }
    went.end = car.at.i;
    game.dispose();
    return { ...went, way };
  }
  it('can be driven to its end, with jumps, in a time that wins a medal', () => {
    for (const stage of [0, 1, 2]) {
      const { way, ...went } = drive(stage, (car, out) => { out.haste = 1.1; car.pilot(out); });
      expect(went.end, way.name).toBeGreaterThanOrEqual(way.end);
      expect(went.widest, way.name).toBeLessThan(7);
      expect(went.rolled, way.name).toBe(0);
      expect(went.jumps, way.name).toBeGreaterThanOrEqual(2);
      expect(went.air, way.name).toBeLessThan(1.2);
      const medal = rivals.medalOf(stage, went.time);
      expect(medal, way.name + ' in ' + went.time.toFixed(1)).toBeGreaterThanOrEqual(0);
      // There is something left to win for a person.
      expect(rivals.pars[stage], way.name).toBeGreaterThan(went.time * .85);
    }
  });
  it('is announced bend by bend, and the arrows point where the road goes', () => {
    for (const stage of [0, 1, 2]) {
      const way = route.makeRoute(stage);
      const bends = way.notes.filter((n: any) => n.side);
      expect(bends.length, way.name).toBeGreaterThan(5);
      for (const n of bends) {
        const from = Math.max(0, Math.round(n.at / way.step) - 2), to = Math.min(way.count - 3, Math.round((n.at + n.long) / way.step) + 2);
        const a = [way.x[from + 2] - way.x[from], way.z[from + 2] - way.z[from]], b = [way.x[to + 2] - way.x[to], way.z[to + 2] - way.z[to]];
        // Seen from above with -Z up, a turn to the left has a negative cross product here.
        if (n.angle < 2.6) expect(Math.sign(a[0] * b[1] - a[1] * b[0]), `${way.name} at ${n.at} m`).toBe(-n.side);
      }
      // No sharp place comes without a call.
      way.bend.forEach((bend: number, i: number) => {
        if (Math.abs(bend) > .028 && i > 8 && i < way.end) expect(bends.some((n: any) => n.at - 12 <= i * way.step && n.at + n.long + 12 >= i * way.step), `${way.name} at ${i * way.step} m`).toBe(true);
      });
      const jumps = way.notes.filter((n: any) => n.more === 'jump').length;
      expect(jumps).toBe(way.crests.length);
    }
  });
  it('keeps a car that turns upside down or stands still from being anything but slow', () => {
    // Full throttle and no steering ends in the sand, not under the ground or in the sky.
    const { widest, air } = drive(1, (_car, out) => Object.assign(out, { drive: 1, steer: 0, brake: 0 }));
    expect(widest).toBeGreaterThan(5);
    expect(air).toBeLessThan(4);
  });
});

it('puts everybody in order over one stage and over three', () => {
  for (const level of [0, 1, 2]) {
    const one = rivals.standing(level, [1], [rivals.pars[1]]), all = rivals.standing(level, [0, 1, 2], rivals.pars);
    for (const table of [one, all]) {
      expect(table).toHaveLength(8);
      expect(table.map((r: any) => r.place)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
      expect([...table].sort((a: any, b: any) => a.time - b.time)).toEqual(table);
      expect(table[0].gap).toBe(0);
    }
    // The same drive is worth less among faster people.
    expect(all.find((r: any) => r.you).place).toBeGreaterThanOrEqual(level === 2 ? 2 : 1);
  }
  expect(rivals.standing(0, [0, 1, 2], rivals.pars)[0].you).toBe(true);
});

it('keeps a ghost in the storage and refuses what is not one', () => {
  const tape = { every: .1, rows: Array.from({ length: 41 }, (_, i) => [i * 2.5, 3 + i * .1, -i, 0, Math.sin(i / 60), 0, Math.cos(i / 60)]) };
  const back = double.unpack(JSON.parse(JSON.stringify(double.pack(tape))));
  expect(back.rows).toHaveLength(21);
  back.rows.forEach((row: number[], i: number) => row.forEach((v, k) => expect(v).toBeCloseTo(tape.rows[i * 2][k], 1)));
  for (const junk of [undefined, null, 'x', {}, [], [1, 2], Array(30).fill('a'), Array(30000).fill(1)]) expect(double.unpack(junk)).toBeUndefined();
});

describe('the game', () => {
  afterEach(() => { document.body.innerHTML = ''; localStorage.clear(); vi.unstubAllGlobals(); delete (globalThis as any).rally; });
  async function play() {
    // Every game starts its own copy of the script.
    vi.resetModules();
    const hooks = await source('game') as GameHooks, game = new Game(project, hooks);
    game.restart();
    const now = (globalThis as any).rally, out: any = { haste: 1.1 };
    const run = (seconds: number, act?: () => void) => { for (let t = 0; t < seconds; t += step) { act?.(); game.step(step); } };
    /** Holds the keys that the pilot would. */
    const keys = () => {
      if (now.state.scene !== 'drive') return;
      now.car.pilot(out);
      for (const [key, on] of [['w', out.drive > .5], ['s', out.brake > .25], ['a', out.steer < -.12], ['d', out.steer > .12]] as const) game.setKey(key, on);
    };
    return { game, hooks, run, keys, now, text: () => document.getElementById('rally')?.textContent ?? '', click: (id: string) => document.getElementById('rally-' + id)!.click() };
  }
  it('drives a rally with the keys, keeps the best time and shows the standing', async () => {
    const { game, run, keys, now, text, click } = await play();
    run(.5);
    expect(text()).toContain('Start the rally');
    click('rally');
    run(1);
    expect(now.state.scene).toBe('grid');
    // The car waits for the start, whatever is held.
    const from = now.car.position.clone();
    game.setKey('w', true);
    run(2);
    expect(now.car.position.distanceTo(from)).toBeLessThan(.3);
    for (let stage = 0; stage < 3; stage++) {
      for (let t = 0; now.state.scene !== 'result' && t < 120; t++) run(1, keys);
      expect(now.state.scene, now.state.scene + ' on stage ' + stage).toBe('result');
      expect(now.state.rally.times).toHaveLength(stage + 1);
      expect(text()).toContain('Mara Lindqvist');
      run(1);
      click('go0');
      run(1);
    }
    expect(now.state.scene).toBe('podium');
    expect(text()).toMatch(/rally/);
    const kept = JSON.parse(localStorage.getItem('dune-rally')!);
    expect(Object.keys(kept.best)).toEqual(['wash', 'canyon', 'dunes']);
    expect(kept.tapes.wash.length % 7).toBe(0);
    game.dispose();
    // A slower drive another day leaves the best one as it is.
    document.body.innerHTML = '';
    const later = await play();
    later.run(.5);
    later.click('stage');
    later.run(6);
    expect(later.now.state).toMatchObject({ scene: 'drive', stage: 0 });
    later.now.state.time += 30;
    for (let t = 0; later.now.state.scene === 'drive' && t < 120; t++) later.run(1, later.keys);
    later.run(3);
    expect(later.now.state.finished).toBeGreaterThan(kept.best.wash + 10);
    const { best, tapes } = JSON.parse(localStorage.getItem('dune-rally')!);
    expect(best).toEqual(kept.best);
    expect(tapes.wash).toEqual(kept.tapes.wash);
    later.game.dispose();
  }, 60_000);
  it('brings back who has lost the road, and starts a stage again with R', async () => {
    const { game, run, now, click } = await play();
    run(.5);
    click('stage');
    run(6);
    expect(now.state.scene).toBe('drive');
    const { position, route: road, at } = now.car, way = road.heading[Math.round(at.i)], x = position.x + Math.cos(way) * 34, z = position.z - Math.sin(way) * 34;
    position.set(x, terrain.readValley(project).height(x, z) + .5, z);
    run(1);
    expect(Math.abs(now.car.at.side)).toBeGreaterThan(24);
    run(5);
    expect(now.state.scene).toBe('drive');
    expect(Math.abs(now.car.at.side)).toBeLessThan(2);
    game.restart();
    run(.2);
    expect(now.state.scene).toBe('grid');
    expect(now.state.time).toBe(0);
    game.dispose();
  });
  it('names the buttons of what the player has in hand', async () => {
    const { game, run, text, click } = await play();
    run(.5);
    click('stage');
    run(6);
    expect(text()).toContain('W and S: drive and brake');
    game.input.device = 'gamepad';
    run(.2);
    expect(text()).toContain('Right trigger');
    expect(text()).not.toMatch(/\bW and S\b|Space/);
    game.input.device = 'touch';
    run(.2);
    expect(text()).not.toMatch(/\bW and S\b|Space|trigger/);
    game.dispose();
  });
});
