// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Game, type GameHooks, type GameProject } from '@softn/game';
import { assets } from '../../../examples/game-studio/motor-works/tools/assets.mjs';
import { author } from '../../../examples/game-studio/motor-works/tools/project.mjs';

// The game's modules are plain JavaScript.
const sources = import.meta.glob<any>('../../../examples/game-studio/motor-works/src/*.js');
const source = (name: string): Promise<any> => sources[`../../../examples/game-studio/motor-works/src/${name}.js`]();
const step = 1 / 60;
let balls: any, book: any, table: any;
beforeAll(async () => { [balls, book, table] = await Promise.all(['play', 'rules', 'table'].map(source)); });
/** The same luck every time. */
const luck = (seed: number) => vi.spyOn(Math, 'random').mockImplementation(() => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646);
beforeEach(() => { luck(5); });
afterEach(() => { vi.restoreAllMocks(); });

/** The table with its rules, without a picture. */
function machine() {
  const said: string[] = [], shown: string[] = [];
  const rules = book.makeRules((what: string, a: string) => { if (what === 'say') said.push(a); if (what === 'show') shown.push(a); });
  const play = balls.makePlay((what: string, data: any) => what === 'spin' ? rules.spun() : rules.hear(what, data));
  rules.bind(play);
  rules.begin();
  const run = (seconds: number, act?: () => void) => { for (let t = 0; t < seconds; t += step) { act?.(); play.step(step); rules.step(step); } };
  /** Puts the only ball somewhere. */
  const put = (x: number, z: number, vx: number, vz: number) => Object.assign(play.balls[0], { x, z, vx, vz, y: 0, on: null, held: 0, free: 0 });
  /** The ball of this turn falls out at the bottom. */
  const lose = () => { for (const ball of play.balls) Object.assign(ball, { x: -.2, z: 5, vx: 0, vz: 5, y: 0, on: null, held: 0 }); run(.2); };
  return { rules, play, said, shown, run, put, lose, s: rules.state };
}

describe('the table', () => {
  it('keeps every ball between its walls and lets none lie still', () => {
    let played = 0, longest = 0;
    for (let n = 0; n < 40; n++) {
      const play = balls.makePlay(), hand = balls.makeHand(play, () => ['left', 'garage', 'right', 'drops'][n % 4]);
      play.serve();
      let still = 0, x = 0, z = 0;
      for (let t = 0; play.balls.length && t < 60; t += step) {
        hand.step(step);
        play.step(step);
        played += step;
        const ball = play.balls[0];
        if (!ball) break;
        if (ball.held > .5) play.eject();
        expect(Math.abs(ball.x), `ball ${n} at ${t.toFixed(1)} s`).toBeLessThan(2.5);
        expect(ball.z).toBeGreaterThan(-5.1);
        expect(ball.z).toBeLessThan(5.1);
        still = Math.hypot(ball.x - x, ball.z - z) < .002 && ball.x < 2.15 ? still + step : 0;
        longest = Math.max(longest, still);
        [x, z] = [ball.x, ball.z];
      }
    }
    expect(played).toBeGreaterThan(300);
    expect(longest).toBeLessThan(4);
  }, 30000);
  it('has a flipper for every shot', () => {
    const made = new Set<string>();
    for (const side of [0, 1]) for (let along = .2; along < .95; along += .0125) {
      let first = '';
      const play = balls.makePlay((what: string, data: any) => {
        if (first || !['ramp', 'scoop', 'line', 'drop', 'stand', 'bumper'].includes(what)) return;
        if (what === 'line' && !['spinner', 'loop'].includes(data.id)) return;
        first = what === 'line' ? data.id : what === 'ramp' ? data.id + ' ramp' : what;
      });
      const bat = play.bats[side], c = Math.cos(bat.rest), s = Math.sin(bat.rest), ball = play.serve();
      // It rolls down the flipper, which hits it at `along`.
      Object.assign(ball, { x: bat.x - bat.side * c * (along - .12), z: bat.z + s * (along - .12) - .27, vx: -bat.side * 3, vz: 1.5 });
      for (let t = 0, hit = false; t < 2.5 && !first; t += 1 / 240) {
        if (!hit && (ball.x - bat.x) * -bat.side / c >= along) { play.flip(side, true); hit = true; }
        play.step(1 / 240);
      }
      made.add(first);
    }
    for (const shot of ['left ramp', 'right ramp', 'scoop', 'spinner', 'loop', 'drop', 'stand', 'bumper']) expect([...made]).toContain(shot);
  });
  it('sends a plunged ball into the lanes, and a weak one back', () => {
    const lanes = new Set<string>();
    for (let pull = 0; pull <= 1; pull += .05) {
      const lines: string[] = [], play = balls.makePlay((what: string, data: any) => { if (what === 'line') lines.push(data.id); });
      play.serve();
      for (let t = 0; t < .3; t += step) play.step(step);
      expect(play.waiting()).toBe(true);
      play.shoot(pull);
      for (let t = 0; t < 4 && !lines.length; t += step) play.step(step);
      if (pull < .1) expect(lines, String(pull)).toEqual([]);
      if (lines[0]) lanes.add(lines[0]);
    }
    expect([...lanes].filter(id => id.startsWith('lane')).length).toBeGreaterThan(1);
  });
});

describe('the rules', () => {
  it('builds a car: a job, the garage, five times, and then the drive', () => {
    const { rules, play, said, shown, run, put, lose, s } = machine();
    const work: Record<string, () => void> = {
      engine: () => rules.hear('bumper', { id: 0 }), wheels: () => rules.spun(), exhaust: () => rules.hear('ramp', { id: 'left' }),
      gearbox: () => { const i = [0, 1, 2, 3].find(k => !play.down(k))!; play.drop(i, true); rules.hear('drop', { id: i }); },
      paint: () => { const ball = {}; rules.hear('line', { id: 'spinner', up: true, speed: 20, ball }); rules.hear('line', { id: 'loop', up: false, speed: 20, ball }); },
    };
    for (const { id, need } of book.jobs) {
      expect(book.jobs[s.job].id).toBe(id);
      for (let i = 0; i < need; i++) {
        expect(s.done, id).toBe(false);
        work[id]();
      }
      expect(s.done, id).toBe(true);
      expect(s.fitted).not.toContain(id);
      put(table.scoop.x, table.scoop.z, 0, 0);
      run(.1);
      expect(s.fitted).toContain(id);
      expect(play.balls.some((b: any) => b.held)).toBe(true);
      if (id === 'paint') break;
      run(4);
      expect(play.balls.length).toBe(1);
    }
    expect(said).toContain('Test drive');
    expect(s.multi).toBe('drive');
    run(9);
    expect(play.balls.length + (s.save > 0 ? 1 : 0)).toBeGreaterThan(2);
    // While balls are saved they come back. After that the drive lasts until one is left, on the table or on its way.
    s.save = 0;
    for (let t = 0; s.multi && t < 20; t += .2) {
      if (play.balls.length > 1) Object.assign(play.balls[0], { x: -.2, z: 5, vx: 0, vz: 5, y: 0, on: null, held: 0 });
      run(.2);
    }
    expect(s).toMatchObject({ cars: 1, multi: null, fitted: [], job: 0 });
    expect(shown).toContain('delivered');
    // The next car takes more work.
    expect(rules.need()).toBeGreaterThan(book.jobs[0].need);
    lose();
    expect(s.scene).toBe('bonus');
  });
  it('locks two balls for a multiball with jackpots', () => {
    const { rules, play, said, run, put, s } = machine();
    const oil = () => { for (const id of [0, 1, 2]) rules.hear('stand', { id }); };
    oil();
    expect(s.lock).toBe(true);
    put(table.scoop.x, table.scoop.z, 0, 0);
    run(.1);
    expect(s).toMatchObject({ locked: 1, lock: false });
    // Another ball is on its way.
    expect(play.balls).toHaveLength(1);
    expect(play.balls[0].x).toBeGreaterThan(2.15);
    oil();
    put(table.scoop.x, table.scoop.z, 0, 0);
    run(.1);
    expect(s.multi).toBe('shift');
    run(5.5);
    expect(play.balls.length).toBeGreaterThan(1);
    rules.hear('ramp', { id: 'left' });
    rules.hear('ramp', { id: 'left' });
    expect(said.filter(t => t === 'Jackpot')).toHaveLength(1);
    rules.hear('ramp', { id: 'right' });
    expect(said).toContain('Super jackpot is lit');
    const before = s.score;
    rules.hear('scoop', {});
    expect(s.score - before).toBe(100000);
  });
  it('saves a ball that is lost at once, kicks one back, and counts three', () => {
    const { rules, play, said, run, put, lose, s } = machine();
    play.shoot(.8);
    run(1);
    lose();
    expect(said).toContain('Ball saved');
    expect(s.ball).toBe(1);
    s.save = 0;
    // The kickback works once.
    put(-2.31, 2.8, 0, 3);
    run(.3);
    expect(said).toContain('Kickback');
    expect(play.balls[0].vz).toBeLessThan(0);
    expect(s.kick).toBe(false);
    for (const ball of [1, 2, 3]) {
      expect(s).toMatchObject({ scene: 'play', ball });
      s.save = 0;
      lose();
      expect(s.scene).toBe('bonus');
      run(4);
    }
    expect(s.scene).toBe('over');
    expect(s.score).toBeGreaterThan(0);
    void rules;
  });
  it('tilts when the table is pushed too often, and takes the bonus', () => {
    const { rules, play, said, run, put, lose, s } = machine();
    play.shoot(.7);
    run(1);
    put(0, 0, 0, 0);
    s.save = 0;
    rules.nudge(2, 0);
    expect(play.balls[0].vx).toBeGreaterThan(1);
    rules.nudge(-2, 0);
    expect(said).toContain('Careful');
    expect(s.tilted).toBe(false);
    rules.nudge(2, 0);
    expect(s.tilted).toBe(true);
    // Something that a bonus would be paid for.
    s.hits = 12;
    const { score } = s;
    rules.hear('bumper', { id: 0 });
    rules.spun();
    lose();
    run(.1);
    expect(s.score).toBe(score);
    expect(s.bonus).toBe(0);
    run(3);
    expect(s).toMatchObject({ ball: 2, tilted: false });
  });
  it('can be won by somebody who plays well', () => {
    let parts = 0, best = 0;
    for (let n = 0; n < 6; n++) {
      const { rules, play, run, s } = machine(), hand = balls.makeHand(play, rules.want, .9);
      for (let t = 0; s.scene !== 'over' && t < 600; t++) run(1, () => hand.step(step));
      parts += s.fitted.length + s.cars * 5;
      best = Math.max(best, s.score);
      expect(play.balls.length).toBeLessThan(6);
    }
    expect(parts).toBeGreaterThan(3);
    expect(best).toBeGreaterThan(200000);
  }, 20_000);
});

describe('the game', () => {
  let project: GameProject;
  beforeAll(() => { project = author(assets()); }, 30_000);
  afterEach(() => { document.body.innerHTML = ''; localStorage.clear(); delete (globalThis as any).motor; });
  async function open() {
    // Every game starts its own copy of the script.
    vi.resetModules();
    const hooks = await source('game') as GameHooks, game = new Game(project, hooks);
    game.restart();
    const now = (globalThis as any).motor;
    const run = (seconds: number, act?: () => void) => { for (let t = 0; t < seconds; t += step) { act?.(); game.step(step); } };
    return { game, hooks, run, now, text: () => document.getElementById('motor')?.textContent ?? '', click: (id: string) => document.getElementById('motor-' + id)!.click() };
  }
  it('plays a game with the keys and keeps the score', async () => {
    const { game, run, now, text, click } = await open(), s = now.rules.state;
    run(.5);
    expect(text()).toContain('Best picture');
    click('play');
    run(.5);
    expect(text()).toContain('Ball 1 of 3');
    expect(text()).toContain('Space: hold and let go to shoot');
    // The longer Space is held, the further the plunger comes out.
    const rod = () => game.objects.get('rod')!.position.z, rest = rod();
    // The player on the title page may have been pulling it.
    expect(rest).toBeCloseTo(table.plunger.z, 3);
    game.setKey(' ', true);
    run(.7);
    expect(rod() - rest).toBeGreaterThan(.2);
    expect(now.play.waiting()).toBe(true);
    game.setKey(' ', false);
    run(1);
    expect(now.play.waiting()).toBe(false);
    expect(rod() - rest).toBeLessThan(.02);
    const flipper = (i: number) => game.objects.get('flipper-' + i)!.rotation.y, low = [flipper(0), flipper(1)];
    game.setKey('a', true);
    run(.15);
    expect(flipper(0) - low[0]).toBeGreaterThan(.9);
    expect(flipper(1)).toBeCloseTo(low[1], 2);
    game.setKey('a', false);
    game.setKey('arrowright', true);
    run(.15);
    expect(flipper(0)).toBeCloseTo(low[0], 2);
    expect(low[1] - flipper(1)).toBeGreaterThan(.9);
    game.setKey('arrowright', false);
    for (let t = 0; now.state.scene === 'play' && t < 300; t++) run(1, () => { if (now.play.waiting() && s.fresh) now.play.shoot(.7); });
    expect(now.state.scene).toBe('over');
    expect(text()).toContain('Play again');
    const kept = JSON.parse(localStorage.getItem('motor-works')!);
    expect(kept.best).toHaveLength(1);
    expect(kept.best[0].score).toBe(s.score);
    game.setKey('enter', true);
    run(.1);
    expect(now.state.scene).toBe('play');
    expect(s.score).toBe(0);
    game.dispose();
  }, 60_000);
  it('gives each thumb a flipper and names what the player has in hand', async () => {
    const { game, run, now, text, click } = await open();
    run(.3);
    click('play');
    run(.3);
    game.input.device = 'gamepad';
    run(.1);
    expect(text()).toContain('A / Cross: hold and let go to shoot');
    expect(text()).not.toMatch(/Space|\bA and D\b/);
    game.input.device = 'touch';
    const zones = [...document.body.children].filter((e): e is HTMLElement => (e as HTMLElement).style?.width === '50%');
    expect(zones).toHaveLength(2);
    const finger = (type: string, zone: number, id: number) => zones[zone].dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { pointerId: id, pointerType: 'touch' }));
    finger('pointerdown', 0, 1);
    finger('pointerdown', 1, 2);
    run(.1);
    expect(now.play.bats.map((b: any) => b.held)).toEqual([true, true]);
    expect(text()).toContain('Hold the right side');
    finger('pointerup', 0, 1);
    run(.1);
    expect(now.play.bats.map((b: any) => b.held)).toEqual([false, true]);
    expect(now.play.plunger).toBeGreaterThan(0);
    finger('pointerup', 1, 2);
    run(.6);
    expect(now.play.waiting()).toBe(false);
    game.dispose();
  });
  it('shows the car as far as it is built', async () => {
    const { game, run, now, click } = await open(), s = now.rules.state;
    run(.3);
    click('play');
    run(.3);
    const seen = (id: string) => game.objects.get('car-' + id)!.visible;
    expect(['frame', 'engine', 'wheels'].map(seen)).toEqual([true, false, false]);
    s.done = true;
    now.rules.hear('scoop', {});
    run(2);
    expect(['frame', 'engine', 'wheels'].map(seen)).toEqual([true, true, false]);
    expect(game.objects.get('car-engine')!.position.y).toBeCloseTo(game.objects.get('car-frame')!.position.y, 2);
    game.dispose();
  });
});
