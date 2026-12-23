// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Game, type GameHooks, type GameProject } from '@softn/game';
import { assets } from '../../../examples/game-studio/snowcap-sprint/tools/assets.mjs';
import { author } from '../../../examples/game-studio/snowcap-sprint/tools/project.mjs';

// The game's modules are plain JavaScript.
const sources = import.meta.glob<any>('../../../examples/game-studio/snowcap-sprint/src/*.js');
const source = (name: string): Promise<any> => sources[`../../../examples/game-studio/snowcap-sprint/src/${name}.js`]();
const step = 1 / 60;
let project: GameProject, rides: any, rivals: any, tapes: any, runs: any, slope: any, course: any, woods: any;
beforeAll(async () => {
  project = author(assets());
  const [slopes, forest, courses] = await Promise.all(['slope', 'woods', 'course'].map(source));
  [rides, rivals, tapes, runs] = await Promise.all(['ride', 'rivals', 'tape', 'runs'].map(source));
  slope = slopes.readSlope(project);
  woods = forest.makeWoods({}, slope);
  course = courses.makeCourse(slope);
}, 30_000);

/** Rides a run without the game around it, and says how it went. */
function down(run: number, order: (ride: any, out: any, pilot: any) => void) {
  const ride = rides.makeRide(slope, woods, course), pilot = rides.makePilot(course, slope), out: any = { steer: 0, tuck: 0, brake: 0, jump: false, flip: 0 };
  const went = { time: 0, clock: 0, made: 0, missed: 0, off: 0, highest: 0, jumps: 0, netted: 0, fell: [] as string[], tricks: [] as any[], end: 0 };
  ride.place(run, course.start + 14);
  pilot.reset();
  ride.go();
  while (went.time < 100 && ride.position.z > course.finish) {
    const from = { x: ride.position.x, z: ride.position.z };
    order(ride, out, pilot);
    ride.step(step, out);
    went.time += step;
    if (ride.position.z < course.start) went.clock += step;
    course.passed(run, from, ride.position, (_gate: any, _i: number, ok: boolean) => went[ok ? 'made' : 'missed']++);
    if (ride.landed && ride.air.time > .8) went.jumps++;
    if (ride.trick) went.tricks.push(ride.trick);
    if (ride.fell) went.fell.push(ride.fell);
    went.netted += ride.netted;
    went.highest = Math.max(went.highest, ride.position.y - slope.height(ride.position.x, ride.position.z));
    went.off = Math.max(went.off, Math.abs(ride.position.x - runs.middle(runs.runs[run], ride.position.z)) - runs.runs[run].half);
    if (ride.mode === 'down' && ride.down > 1.8) break;
  }
  went.end = ride.position.z;
  return went;
}
describe('a run', () => {
  it('can be ridden through every gate and over the jumps, in a time that wins a medal', () => {
    for (const run of [0, 1, 2]) {
      const { name } = runs.runs[run], went = down(run, (ride, out, pilot) => pilot.fly(ride, out));
      expect(went.end, name).toBeLessThanOrEqual(course.finish);
      expect(went.fell, name).toEqual([]);
      expect(went.missed, name).toBe(0);
      expect(went.made, name).toBe(course.of(run).gates.length);
      expect(went.jumps, name).toBeGreaterThanOrEqual(course.of(run).jumps.length);
      expect(went.highest, name).toBeLessThan(8);
      const time = went.clock - went.tricks.reduce((sum, t) => sum + t.seconds, 0);
      expect(rivals.medalOf(run, time), `${name} in ${time.toFixed(1)}`).toBeGreaterThanOrEqual(0);
      // There is something left to win for a person.
      expect(rivals.pars[run], name).toBeGreaterThan(time * .85);
    }
  });
  it('cannot be won by going straight', () => {
    for (const run of [0, 1, 2]) {
      const { fell, missed, end } = down(run, (_ride, out) => Object.assign(out, { tuck: 1 }));
      expect(fell.length || missed > 4, runs.runs[run].name).toBeTruthy();
      expect(Number.isFinite(end)).toBe(true);
    }
  });
  it('is slower for who brakes', () => {
    const slow = down(0, (ride, out, pilot) => { pilot.fly(ride, out); if (ride.mode === 'ride' && ride.speed > 9) out.brake = 1; });
    const fast = down(0, (ride, out, pilot) => pilot.fly(ride, out));
    expect(slow.time).toBeGreaterThan(fast.time * 1.25);
  });
});

it('judges tricks by what was turned, and gives less for the same again', () => {
  const { judge } = rides, trick = (more: object, before = {}) => judge({ spin: 0, flip: 0, grab: 0, time: 1.5, clean: true, ...more }, before);
  const turn = Math.PI * 2;
  expect(trick({ time: .6 })).toBeUndefined();
  expect(trick({}).name).toBe('Big air');
  expect(trick({ spin: turn }).name).toBe('360');
  expect(trick({ spin: -turn, grab: .5 }).name).toBe('360 with a grab');
  expect(trick({ flip: turn }).name).toBe('Backflip');
  expect(trick({ flip: -turn }).name).toBe('Front flip');
  expect(trick({ spin: turn * 2 }).seconds).toBeGreaterThan(trick({ spin: turn }).seconds);
  expect(trick({ spin: turn, clean: false }).seconds).toBeLessThan(trick({ spin: turn }).seconds);
  expect(trick({ spin: turn }, { 360: 1 }).seconds).toBeLessThan(trick({ spin: turn }).seconds);
});

it('keeps a ghost in the storage and refuses what is not one', () => {
  const tape = tapes.makeTape(), ride = rides.makeRide(slope, woods, course), pilot = rides.makePilot(course, slope), out: any = {}, places: any[] = [];
  ride.place(0, course.start);
  pilot.reset();
  ride.go();
  for (let t = 0; t < 12; t += step) {
    pilot.fly(ride, out);
    ride.step(step, out);
    tape.note(step, ride);
    places.push(ride.position.clone());
  }
  const back = tapes.unpack(JSON.parse(JSON.stringify(tapes.pack(tape)))), double = tapes.makeDouble();
  for (const t of [1, 4, 8, 11]) {
    expect(double.follow(back, t)).toBe(true);
    expect(double.position.distanceTo(places[Math.round(t / step)]), `after ${t} s`).toBeLessThan(.7);
  }
  expect(double.follow(back, 13)).toBe(false);
  for (const junk of [undefined, null, 'x', {}, [], [1, 2], Array(60).fill('a'), Array(30000).fill(1)]) expect(tapes.unpack(junk)).toBeUndefined();
});

describe('the game', () => {
  afterEach(() => { document.body.innerHTML = ''; localStorage.clear(); vi.unstubAllGlobals(); delete (globalThis as any).snowcap; });
  async function play() {
    // Every game starts its own copy of the script.
    vi.resetModules();
    const hooks = await source('game') as GameHooks, game = new Game(project, hooks);
    game.restart();
    const now = (globalThis as any).snowcap, out: any = {};
    const run = (seconds: number, act?: () => void) => { for (let t = 0; t < seconds; t += step) { act?.(); game.step(step); } };
    let owed = 0;
    /** Taps the keys that the pilot would. */
    const keys = () => {
      if (now.state.scene !== 'ride') return;
      now.pilot.fly(now.ride, out);
      owed = Math.max(-1, Math.min(1, owed + out.steer));
      const way = owed > .5 ? 1 : owed < -.5 ? -1 : 0;
      owed -= way;
      for (const [key, on] of [['a', way < 0], ['d', way > 0], ['w', out.tuck > .5 || out.flip < 0], ['s', out.brake > .3 || out.flip > 0], [' ', !!out.jump]] as const) game.setKey(key, on);
    };
    const release = () => { for (const key of ['a', 'd', 'w', 's', ' ']) game.setKey(key, false); };
    return { game, hooks, run, keys, release, now, text: () => document.getElementById('snowcap')?.textContent ?? '', click: (id: string) => document.getElementById('snowcap-' + id)!.click() };
  }
  it('rides the cup with the keys, keeps the best times and shows the standing', async () => {
    const { game, run, keys, release, now, text, click } = await play();
    run(.5);
    expect(text()).toContain('Start the cup');
    click('cup');
    run(1);
    expect(now.state.scene).toBe('gate');
    // Nobody leaves before the start.
    const from = now.ride.position.clone();
    game.setKey('w', true);
    run(1.5);
    expect(now.ride.position.distanceTo(from)).toBeLessThan(.3);
    for (let i = 0; i < 3; i++) {
      for (let t = 0; now.state.scene !== 'result' && t < 120; t++) run(1, keys);
      release();
      expect(now.state.scene, 'run ' + i).toBe('result');
      expect(now.state.cup.times).toHaveLength(i + 1);
      expect(now.state.made, 'gates of run ' + i).toBe(now.course.of(i).gates.length);
      expect(text()).toContain('Lena Brandt');
      run(1);
      click('go0');
      run(1);
    }
    expect(now.state.scene).toBe('podium');
    expect(text()).toContain('cup');
    const kept = JSON.parse(localStorage.getItem('snowcap-sprint')!);
    expect(Object.keys(kept.best)).toHaveLength(3);
    expect(Object.values<number[]>(kept.tapes).every(tape => tape.length % 13 === 0)).toBe(true);
    game.dispose();
  }, 60_000);
  it('adds two seconds for a missed gate, brings back who has left the run and starts again with R', async () => {
    const { game, run, now, text, click } = await play();
    run(.5);
    click('one');
    run(6);
    expect(now.state.scene).toBe('ride');
    game.setKey('w', true);
    let far = 0, back = false, missed = false;
    run(30, () => {
      game.setKey('d', now.state.time > 6 && !back);
      const off = Math.abs(now.ride.position.x - runs.middle(runs.runs[now.state.run], now.ride.position.z));
      far = Math.max(far, off);
      if (far > 22 && off < 3) back = true;
      if (text().includes('Gate missed') && text().includes('+2.00')) missed = true;
    });
    expect(missed).toBe(true);
    expect(now.state.added).toBeGreaterThanOrEqual(2);
    expect(far > 22 ? back : true).toBe(true);
    for (const key of ['w', 'd']) game.setKey(key, false);
    game.restart();
    run(.2);
    expect(now.state.scene).toBe('gate');
    expect(now.state.raw).toBe(0);
    game.dispose();
  });
  it('names the buttons of what the player has in hand', async () => {
    const { game, run, text, click } = await play();
    run(.5);
    click('one');
    run(6);
    expect(text()).toContain('Space: hold to crouch');
    game.input.device = 'gamepad';
    run(.2);
    expect(text()).not.toMatch(/\bA and D\b|Space/);
    expect(text()).toMatch(/stick/i);
    game.input.device = 'touch';
    run(.2);
    expect(text()).not.toMatch(/\bA and D\b|Space|trigger/);
    game.dispose();
  });
});
