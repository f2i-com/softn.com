// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject, Game, type GameHooks, type GameProject } from '@softn/game';
import { assets } from '../../../examples/game-studio/cargo-drop/tools/assets.mjs';
import { bodies } from '../../../examples/game-studio/cargo-drop/tools/bodies.mjs';
import { author } from '../../../examples/game-studio/cargo-drop/tools/project.mjs';

// The game's modules are plain JavaScript.
const sources = import.meta.glob<any>('../../../examples/game-studio/cargo-drop/src/*.js');
const source = (name: string): Promise<any> => sources[`../../../examples/game-studio/cargo-drop/src/${name}.js`]();
const step = 1 / 60;
let harbour: any, craneOf: any, stowOf: any, pilotOf: any, book: any, plans: any;
beforeAll(async () => { [harbour, craneOf, stowOf, pilotOf, book, plans] = await Promise.all(['harbour', 'crane', 'stow', 'pilot', 'rules', 'shifts'].map(source)); });
/** The same luck every time. */
const luck = (seed: number) => vi.spyOn(Math, 'random').mockImplementation(() => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646);
beforeEach(() => { luck(7); });
afterEach(() => { vi.restoreAllMocks(); });

/** The harbour with its rules, without a picture. Somebody works the crane while `drive.on`. */
function harbourAt(mode: string, shift = 0, level = 1, skill = .8) {
  const project = createProject('Harbour');
  Object.assign(project, { nodes: bodies(), radius: 500, speed: 0, physics: { gravity: 9.81, floor: null, solverIterations: 12, tickRate: 120 } });
  const said: string[] = [], order = { along: 0, out: 0, hoist: 0, slow: 1 }, drive = { on: true };
  let ready = false;
  const game = new Game(project, {
    update(_: Game, dt: number) {
      if (!ready) return;
      let now: any = order;
      if (drive.on) {
        now = pilot.step(dt);
        if (rules.fetching()) Object.assign(now, { along: Math.max(-1, Math.min(1, -crane.x)), out: crane.foot > 8 ? -1 : 0, hoist: crane.foot < 11 ? 1 : 0, let: false });
        if (now.let) rules.release();
      }
      stow.step(dt);
      crane.step(dt, now, stow.guide());
      rules.step(dt);
    },
    contact(_: Game, e: any) {
      if (!ready || e.phase !== 'begin' || crane.body === 'feeler' || e.a !== crane.body && e.b !== crane.body) return;
      rules.bump((e.normalImpulse ?? 0) / crane.mass, Math.abs(e.normal[1]) < .6);
    },
  } as unknown as GameHooks);
  game.restart();
  const crane = craneOf.makeCrane(game), stow: any = stowOf.makeStow(game, crane, (what: string, data: any) => rules.hear(what, data));
  const rules = book.makeRules(stow, crane, (what: string, data: any) => { if (what === 'where') return stow.where(data); if (what === 'say') said.push(data.text + (data.more ? ': ' + data.more : '')); });
  const pilot = pilotOf.makePilot(crane, stow, rules.goal, skill);
  rules.begin(mode, shift, level);
  ready = true;
  const run = (seconds: number, until?: () => unknown) => { for (let t = 0; t < seconds && !until?.(); t += step) game.step(step); };
  return { game, crane, stow, rules, said, order, drive, run, s: rules.state };
}

describe('the crane', () => {
  it('lets a load swing, less for those who learn', () => {
    const swing = (level: number) => {
      const { game, crane, stow, order, drive, run } = harbourAt('raft', 0, level);
      drive.on = false;
      crane.wind.x = 0;
      const load = () => game.objects.get(crane.body)!.position;
      expect(stow.hung).toBeTruthy();
      Object.assign(order, { out: 1 });
      run(1);
      order.out = 0;
      run(1.5);
      let most = 0;
      run(4, () => { most = Math.max(most, Math.abs(load().z - crane.z)); return false; });
      return most;
    };
    const [trainee, driver, master] = [0, 1, 2].map(swing);
    expect(trainee).toBeGreaterThan(.02);
    expect(driver).toBeGreaterThan(trainee * 1.3);
    expect(master).toBeGreaterThan(driver * 1.2);
    expect(master).toBeLessThan(4);
  });
  it('cannot push with its ropes', () => {
    const { game, crane, order, drive, run } = harbourAt('raft');
    drive.on = false;
    // On the edge of the quay, where it leans over and slips off in the end.
    crane.place(0, harbour.quay.edge - .4, 3);
    order.hoist = -1;
    let held = 0, fast = 0;
    run(12, () => {
      if (!crane.slack) return false;
      held += step;
      if (held > .5) fast = Math.max(fast, -game.physics.velocity(crane.body)![1]);
      return false;
    });
    expect(held).toBeGreaterThan(2);
    expect(fast).toBeLessThan(1.5);
    // It dips into the water and goes no deeper.
    expect(crane.foot).toBeLessThan(harbour.quay.water);
    expect(crane.foot).toBeGreaterThan(harbour.quay.water - .7);
  });
  it('takes hold of a box only when it stands on it', () => {
    const { crane, stow, order, drive, run } = harbourAt('ship');
    run(20, () => stow.standing);
    drive.on = false;
    const truck = stow.standing;
    crane.place(truck.x + 1.5, harbour.lane.z, 5);
    order.hoist = -1;
    run(3);
    expect(crane.slack).toBeGreaterThan(.5);
    expect(stow.hung).toBeNull();
    crane.place(truck.x + .1, harbour.lane.z, 5);
    run(3, () => stow.hung);
    expect(stow.hung).toMatchObject({ place: 'hook' });
    expect(truck.cargo).toBeNull();
  });
});

describe('a shift', () => {
  it.each([[0, 0], [1, 1], [2, 1], [2, 2]])('can be worked: ship %i in class %i', (shift, level) => {
    const { s, stow, run } = harbourAt('ship', shift, level, .9), plan = plans.shifts[shift].moves;
    run(s.limit + 5, () => s.scene !== 'work');
    expect(s).toMatchObject({ lost: 0, scene: 'sail' });
    expect(s.placed).toBeGreaterThanOrEqual(plan.length - 1);
    if (s.end !== 'done') return;
    for (const m of plan) if (m.to) expect(stow.taken.has(harbour.keyOf(m.to)), harbour.keyOf(m.to)).toBe(true);
    // The plan brings the ship back to where it lay.
    expect(Math.abs(stow.ship.heel * 57.3)).toBeLessThan(.7);
    expect(s.over.map(([k]: [string]) => k)).toContain('Even keel');
    expect(book.medalOf(shift, s.pay)).toBeGreaterThanOrEqual(0);
  }, 30_000);
  it('leans the ship to the side of a load', () => {
    const { stow, run, drive } = harbourAt('ship');
    drive.on = false;
    run(6);
    const flat = stow.ship.heel;
    const heavy = stow.add({ mass: 20, slot: { bay: 1, row: 4, tier: 1 } });
    run(8);
    expect(stow.ship.heel).toBeGreaterThan(flat + .01);
    expect(harbour.placeOf(heavy.slot)[2]).toBeGreaterThan(harbour.ship.z);
  });
  it('pays less for a wrong place, for damage and for a box in the sea, and more for clean work', () => {
    const { rules, stow, s } = harbourAt('ship'), lock = (slot: any, hit = .5, far = .05) => rules.hear('lock', { cargo: rules.move.cargo, far, hit, slot });
    s.since = 60;
    lock(rules.move.to);
    expect(s.pay).toBe(1400);
    expect(s.clean).toBe(1);
    s.since = 60;
    lock(rules.move.to);
    expect(s.pay).toBe(1400 + 1540);
    s.since = 60;
    // Beside its place, and hard.
    lock({ bay: 0, row: 4, tier: 0 }, 3, .3);
    expect(s.list[2].notes).toEqual(['Hard landing', 'Wrong place']);
    expect(s.list[2].pay).toBe(380);
    expect(s.clean).toBe(0);
    const { pay } = s;
    stow.hung = { kind: 'dry' };
    rules.bump(4, true);
    expect(s.pay).toBe(pay - 180);
    // What touches again at once is the same knock.
    rules.bump(4, true);
    expect(s.pay).toBe(pay - 180);
    stow.hung = null;
    const next = s.next;
    rules.hear('lost', { cargo: rules.move.cargo, why: 'sea' });
    expect(s.pay).toBe(pay - 180 - 800);
    expect(s.next).toBe(next + 1);
  });
  it('finds another place for a box when its own is taken', () => {
    const { rules, stow, s } = harbourAt('ship'), later = s.moves[1], was = harbour.keyOf(later.to);
    const { cargo } = rules.move;
    stow.taken.set(was, cargo.i);
    Object.assign(cargo, { place: 'ship', slot: later.to });
    rules.hear('lock', { cargo, far: .05, hit: .5, slot: later.to });
    expect(harbour.keyOf(rules.move.to)).not.toBe(was);
    expect(stow.taken.has(harbour.keyOf(rules.move.to))).toBe(false);
  });
  it('ends when the ship sails, with or without its boxes', () => {
    const { s, stow, run, drive } = harbourAt('ship');
    drive.on = false;
    s.time = s.limit - 1;
    run(4);
    expect(s).toMatchObject({ scene: 'sail', end: 'late', pay: 0 });
    expect(s.over[0]).toEqual(['Left on the quay', -3600]);
    run(6);
    expect(stow.ship.away).toBeGreaterThan(5);
  });
});

describe('the rafts', () => {
  it('sends a full raft off and brings the next one', () => {
    const { s, stow, run } = harbourAt('raft');
    run(100, () => s.round);
    expect(s).toMatchObject({ round: 1, tower: 5, height: 0, lost: 0 });
    run(4);
    expect(stow.raft.away).toBeGreaterThan(10);
    run(40, () => s.tower > 6);
    expect(s.tower).toBeGreaterThan(6);
    expect(stow.raft.away).toBeLessThan(1);
    // Five boxes of the first raft are used again.
    expect(stow.cargo.length).toBeLessThan(9);
  }, 20_000);
  it('ends with the third box that is lost', () => {
    const { s, rules, crane, stow, said, run } = harbourAt('raft');
    for (const [n, z] of [[1, -5.5], [2, 5], [3, -5.5]]) {
      run(20, () => stow.hung);
      expect(s.scene).toBe('work');
      crane.place(0, z, n === 2 ? .3 : 3);
      rules.release();
      run(15, () => s.lost === n);
      expect(s, `box ${n}`).toMatchObject({ lost: n, tower: 0 });
    }
    expect(said).toEqual(expect.arrayContaining(['Overboard: 2 left to lose', 'Beside the raft: 1 left to lose']));
    expect(s).toMatchObject({ scene: 'sail', end: 'lost' });
  });
});

describe('the game', () => {
  let project: GameProject;
  beforeAll(() => { project = author(assets()); }, 30_000);
  afterEach(() => { document.body.innerHTML = ''; localStorage.clear(); delete (globalThis as any).cargo; });
  async function open() {
    // Every game starts its own copy of the script.
    vi.resetModules();
    const hooks = await source('game') as GameHooks, game = new Game(project, hooks);
    game.restart();
    const run = (seconds: number, act?: () => unknown) => { for (let t = 0; t < seconds && !act?.(); t += step) game.step(step); };
    run(.2);
    return { game, hooks, run, now: (globalThis as any).cargo, text: () => document.getElementById('cargo')?.textContent ?? '', click: (id: string) => document.getElementById('cargo-' + id)!.click() };
  }
  /** The driver of the title page, through the controls that a person has. */
  const work = (now: any, press: (order: any) => void) => () => {
    now.pilot.step(step);
    press(now.pilot.order);
    if (now.pilot.order.let) now.rules.release();
  };
  it('loads a box with the keys and keeps the best pay', async () => {
    const { game, run, now, text, click } = await open(), s = now.rules.state;
    expect(text()).toContain('Six boxes and no wind');
    click('pick1');
    expect(now.state.pick).toBe(1);
    click('level1');
    click('pick0');
    click('play');
    run(.3);
    expect(text()).toContain('Ida sails in 5:');
    expect(text()).toContain('W A S D: move the crane');
    let turn = 0;
    const keys = work(now, o => {
      const part = (turn = (turn + 1) % 4) / 4, set = (key: string, on: boolean) => game.setKey(key, on);
      set('d', o.along > .12);
      set('a', o.along < -.12);
      set('w', o.out > .12);
      set('s', o.out < -.12);
      set('arrowup', o.hoist > part);
      set('arrowdown', -o.hoist > part);
    });
    run(60, () => { keys(); return s.placed; });
    expect(s.placed).toBe(1);
    expect(s.pay).toBeGreaterThan(900);
    run(.1);
    expect(text()).toContain('2 of 6');
    s.pay = 9000;
    s.time = s.limit;
    run(.2);
    expect(now.state.scene).toBe('over');
    expect(s.pay).toBe(6000);
    expect(text()).toContain('5 boxes are left behind');
    const kept = JSON.parse(localStorage.getItem('cargo-drop')!);
    expect(kept).toMatchObject({ pick: 0, level: 1, best: { morning: { pay: 6000, medal: -1 } } });
    game.dispose();
  }, 60_000);
  it('works with thumbs and with a gamepad, and names what the player has in hand', async () => {
    const { game, hooks, run, now, text, click } = await open();
    click('play');
    game.input.device = 'gamepad';
    run(.1);
    expect(text()).toContain('Right stick: up and down');
    expect(text()).not.toContain('W A S D');
    const far = now.crane.z, high = now.crane.foot;
    game.input.pad.move = { x: 0, y: 1 };
    game.input.pad.look = { x: 0, y: 1 };
    run(1);
    expect(now.crane.z).toBeLessThan(far - 2);
    expect(now.crane.foot).toBeGreaterThan(high + 1.5);
    game.input.pad.move = game.input.pad.look = { x: 0, y: 0 };
    expect((hooks as any).gamepad(game, 'north')).toBe(true);
    expect(now.view.kind).toBe(1);
    game.input.device = 'touch';
    run(1);
    expect(text()).toContain('Stick: move the crane');
    const pad = (label: string) => document.querySelector<HTMLElement>(`[aria-label="${label}"]`)!, finger = (label: string, type: string) => pad(label).dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { pointerId: 1, pointerType: 'touch' }));
    expect(pad('Down').style.display).toBe('flex');
    const top = now.crane.foot;
    finger('Down', 'pointerdown');
    run(1);
    finger('Down', 'pointerup');
    run(.6);
    expect(now.crane.foot).toBeLessThan(top - 2);
    const rest = now.crane.foot;
    run(.5);
    expect(now.crane.foot).toBeCloseTo(rest, 1);
    game.dispose();
  }, 30_000);
  it('keeps every box where it is when the picture changes', async () => {
    const { game, run, now, click } = await open();
    click('play');
    run(40, () => { now.pilot.step(step); return now.stow.standing; });
    const { crane, stow } = now, box = stow.standing.cargo;
    const seen = () => [crane.object, game.objects.get('set-' + box)!, game.objects.get('set-0')!].map(o => o.position.toArray().map((v: number) => +v.toFixed(2)));
    const before = seen();
    now.act('fine');
    expect(now.state.fine).toBe(false);
    expect(game.scene.userData.softnOcclusion).toBe(0);
    expect(seen()).toEqual(before);
    run(.1);
    expect(game.objects.get('set-0')!.visible).toBe(true);
    game.dispose();
  }, 30_000);
  it('shows the tank in place of its box, and the name of the ship at the quay', async () => {
    const { game, run, now, click } = await open(), seen = (id: string) => game.objects.get(id)!.visible;
    click('pick2');
    click('play');
    run(.2);
    expect(['name-0', 'name-1', 'name-2'].map(seen)).toEqual([false, false, true]);
    const tank = now.stow.cargo.find((c: any) => c.kind === 'tank');
    expect((game.objects.get('set-' + tank.i) as any).material.visible).toBe(false);
    expect(seen('tank')).toBe(false);
    now.stow.call(tank);
    run(.2);
    expect(seen('tank')).toBe(true);
    expect(game.objects.get('tank')!.position.x).toBeCloseTo(game.objects.get('set-' + tank.i)!.position.x, 3);
    game.dispose();
  }, 30_000);
});
