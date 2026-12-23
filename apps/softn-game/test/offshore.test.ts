// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Game, type GameHooks } from '@softn/game';
import { assets, type Assets } from '../../../examples/game-studio/offshore/tools/assets.mjs';
import { author } from '../../../examples/game-studio/offshore/tools/project.mjs';

// The game's modules are plain JavaScript.
const sources = import.meta.glob<any>('../../../examples/game-studio/offshore/src/*.js');
const source = (name: string): Promise<any> => sources[`../../../examples/game-studio/offshore/src/${name}.js`]();
const step = 1 / 60;
let made: Assets, ride: any, ocean: any, lineup: any, judge: any, breaks: any, profile: any;
beforeAll(async () => {
  made = assets();
  [ride, ocean, lineup, judge, breaks, profile] = await Promise.all(['ride', 'ocean', 'lineup', 'judge', 'breaks', 'profile'].map(source));
}, 30_000);

/** The values that the sea's shader and the script share, as the game sets them for a beach. */
function sea(place: any) {
  const u = Object.fromEntries(Object.entries(ocean.oceanUniforms).map(([name, value]) => [name, { value }])) as Record<string, { value: any }>;
  u.time = { value: 0 };
  for (const name of ['high', 'pace', 'run', 'chop']) u[name].value = place[name];
  return u;
}
/** One wave: paddled for or not, ridden by the game's own surfer or by nobody. */
function wave(place: any, { paddle = true, steer = true } = {}, each?: (board: any) => void) {
  const u = sea(place), board = ride.makeRide(u), line = lineup.makeLineup(board), panel = judge.makeJudge(board), pilot = ride.autopilot(board);
  const plan = { sweep: 0, steep: 0 };
  const run = () => { u.time.value += step; u.front.value += u.pace.value * step; };
  panel.par = place.par;
  line.begin(0, 7.5);
  let gone = 0, stood = 0;
  for (let t = 0; !stood && !['missed', 'pitched'].includes(line.state); t += step) {
    if (t > 20) throw new Error('The wave never came.');
    run();
    breaks.planned(place, 0, plan);
    u.steep.value += (plan.steep - u.steep.value) * step;
    u.peel.value = board.x - place.run * (1.25 - .3 * Math.min(1, line.tired)) - plan.sweep * line.wait * .8 + gone;
    line.step(step, paddle && line.wait < 4 ? 1 : 0);
    if (line.state !== 'caught') continue;
    gone += plan.sweep * step * Math.min(1, line.tired * 1.4);
    if (line.moment() > .75 || line.tired > .9) stood = line.stand();
  }
  if (!stood) return { end: line.state as string, score: 0, time: 0 };
  panel.begin();
  let sweep = plan.sweep, time = 0, end = '';
  while (!end && time < 60) {
    time += step;
    run();
    breaks.planned(place, time, plan);
    sweep += (plan.sweep - sweep) * step * 2;
    u.peel.value += sweep * step;
    u.steep.value += (plan.steep - u.steep.value) * step * 3;
    board.ending = time > place.ends;
    const [turn, lean] = !steer ? [0, 0] : board.ending ? [1, 1] : pilot(step, plan.steep > .4 ? 'tube' : 'carve');
    board.step(step, turn, lean);
    panel.step(step);
    each?.(board);
    for (const e of board.events) if (['wipeout', 'kickout', 'faded'].includes(e.kind)) end = e.kind;
    board.events.length = 0;
  }
  return { end, score: panel.score as number, time };
}

it('keeps the whole height of the billows in the picture of the foam', () => {
  const bytes = Buffer.from(made.maps[1].rgba, 'base64');
  let flat = 0;
  for (let i = 2; i < bytes.length; i += 4) if (bytes[i] === 255 || bytes[i] === 0) flat++;
  // Heights that are cut off make plates of white water.
  expect(flat / (bytes.length / 4)).toBeLessThan(.02);
});

it('ends the land under the sea', () => {
  for (const model of [made.headland, made.island]) {
    const json = JSON.parse(model.source), bytes = Buffer.from(json.buffers[0].uri.split(',')[1], 'base64'), { attributes, indices } = json.meshes[0].primitives[0];
    const read = (n: number) => {
      const { bufferView, count, componentType, type } = json.accessors[n], { byteOffset = 0 } = json.bufferViews[bufferView];
      const size = count * (type === 'VEC3' ? 3 : 1), from = bytes.buffer.slice(bytes.byteOffset + byteOffset);
      return componentType === 5126 ? new Float32Array(from, 0, size) : componentType === 5125 ? new Uint32Array(from, 0, size) : new Uint16Array(from, 0, size);
    };
    const place = read(attributes.POSITION), index = read(indices), once = new Map<string, [number, number]>();
    for (let i = 0; i < index.length; i += 3) for (let k = 0; k < 3; k++) {
      const a = index[i + k], b = index[i + (k + 1) % 3], key = Math.min(a, b) + ' ' + Math.max(a, b);
      if (!once.delete(key)) once.set(key, [a, b]);
    }
    expect(once.size).toBeGreaterThan(0);
    // The sky would show below an edge that stands above the water.
    expect(Math.max(...[...once.values()].flat().map(n => place[n * 3 + 1]))).toBeLessThan(0);
  }
});

it('draws the wave that the script rides', () => {
  const bytes = Buffer.from(made.wave.rgba, 'base64'), table = profile.waveTable(), { columns, rows, reachZ, reachY } = profile;
  let worst = 0;
  for (let i = 0; i < columns * rows; i++) {
    const z = ((bytes[i * 4] * 256 + bytes[i * 4 + 1]) / 65535 * 2 - 1) * reachZ, y = ((bytes[i * 4 + 2] * 256 + bytes[i * 4 + 3]) / 65535 * 2 - 1) * reachY;
    worst = Math.max(worst, Math.abs(z - table[i * 3]), Math.abs(y - table[i * 3 + 1]));
  }
  expect(worst).toBeLessThan(.001);
});

describe('a wave', () => {
  it('can be caught, surfed to its end and scored on every beach', () => {
    for (const place of breaks.breaks) {
      const good = wave(place), idle = wave(place, { steer: false });
      expect(good.time, place.name).toBeGreaterThan(30);
      // Good surfing leaves room for better, and doing nothing earns next to nothing.
      expect(good.score, place.name).toBeGreaterThan(4);
      expect(good.score, place.name).toBeLessThan(9.3);
      expect(idle.score, place.name).toBeLessThan(good.score / 2);
      // Every wave ends, also for who only stands on the board.
      expect(idle.end, place.name).not.toBe('');
      expect(idle.time, place.name).toBeLessThan(place.ends + 8);
      expect(wave(place, { paddle: false }).end, place.name).toBe('missed');
    }
  });
  it('leaves who misses it on the water', () => {
    const place = breaks.breaks[1], u = sea(place), board = ride.makeRide(u), line = lineup.makeLineup(board);
    line.begin(0, 3);
    let deepest = 0, after = 0;
    for (let t = 0; t < 8; t += step) {
      u.time.value += step;
      u.front.value += u.pace.value * step;
      u.peel.value = board.x - place.run * 1.25;
      line.step(step, 0);
      if (line.state !== 'missed') continue;
      after += step;
      const { x, y, z } = board.position;
      if (after > .3) deepest = Math.min(deepest, y - board.wave.over(x, z));
      // Down the back of the wave, at the height that is drawn.
      if (after > .3 && after < 1) {
        const at = { y: 0, z: 0, set(_x: number, py: number, pz: number) { this.y = py; this.z = pz; return this; } };
        let nearest = 9, height = 0;
        for (let s = 0; s < .27; s += .001) {
          board.wave.point(x, s, at);
          if (Math.abs(at.z - z) < nearest) { nearest = Math.abs(at.z - z); height = at.y; }
        }
        expect(Math.abs(y - height)).toBeLessThan(.3);
      }
    }
    expect(after).toBeGreaterThan(2);
    expect(deepest).toBeGreaterThan(-.05);
  });
  it('carries the board in the water and leaves the head out of the wall', () => {
    for (const place of breaks.breaks) {
      let above = 0, below = 0, lean = 0, steps = 0;
      const at = { x: 0, y: 0, z: 0, set(x: number, y: number, z: number) { Object.assign(this, { x, y, z }); return this; } };
      wave(place, {}, board => {
        if (board.mode !== 'ride') return;
        steps++;
        board.wave.point(board.x, board.s, at);
        const off = (board.position.x - at.x) * board.normal.x + (board.position.y - at.y) * board.normal.y + (board.position.z - at.z) * board.normal.z;
        above = Math.max(above, off);
        below = Math.min(below, off);
        // The body's own up, seen from the face of the wave.
        const up = board.up.clone().set(0, 1, 0).applyQuaternion(board.lean), body = board.left.clone().multiplyScalar(up.x).addScaledVector(board.up, up.y).addScaledVector(board.ahead, up.z);
        lean = Math.max(lean, Math.acos(Math.min(1, body.dot(board.normal))));
      });
      expect(steps, place.name).toBeGreaterThan(1500);
      expect(above, place.name).toBeLessThan(.09);
      expect(below, place.name).toBeGreaterThan(-.16);
      expect(lean, place.name).toBeLessThan(1);
    }
  });
});

describe('the game', () => {
  afterEach(() => { document.body.innerHTML = ''; localStorage.clear(); vi.unstubAllGlobals(); delete (globalThis as any).offshore; });
  async function play() {
    // Every game starts its own copy of the script.
    vi.resetModules();
    const hooks = await source('game') as GameHooks, game = new Game(author(made), hooks);
    game.restart();
    const run = (seconds: number, act?: () => void) => { for (let t = 0; t < seconds; t += step) { act?.(); game.step(step); } };
    return { game, hooks, run, now: (globalThis as any).offshore, text: () => document.getElementById('offshore')?.textContent ?? '' };
  }
  it('goes from the title through a wave to the judges and on to the next wave', async () => {
    const { game, run, now, text } = await play();
    run(.5);
    expect(text()).toContain('Paddle out');
    document.getElementById('os-start')!.click();
    run(1.5);
    expect(text()).toContain('Wave 1 of 3');
    // Stays on the board and lets the wave pass: another one comes, and no wave of the heat is used up.
    run(16);
    expect(now.state.wave).toBe(1);
    expect(now.state.waves).toEqual([]);
    game.dispose();
  });
  it('goes surfing at the beach in the picture when it is tapped again', async () => {
    const { game, run, now, text } = await play();
    run(.5);
    // A tap on another beach shows it first.
    expect(now.state.chosen).toBe(1);
    document.getElementById('os-break2')!.click();
    run(1.5);
    expect(now.state).toMatchObject({ scene: 'title', chosen: 2 });
    document.getElementById('os-break2')!.click();
    run(1.5);
    expect(now.state).toMatchObject({ scene: 'lineup', chosen: 2 });
    expect(text()).toContain('Wave 1 of 3');
    game.dispose();
  });
  it('starts a heat whatever is touched while the picture is dark', async () => {
    const { game, run, now } = await play(), tap = (id: string) => document.getElementById(id)!.click();
    run(.5);
    tap('os-start');
    run(.1);
    tap('os-break0');
    now.act('look:2');
    tap('os-start');
    run(1.5);
    expect(now.state).toMatchObject({ scene: 'lineup', chosen: 1, going: false });
    // The next fades work as before.
    now.act('home');
    run(1.5);
    expect(now.state.scene).toBe('title');
    game.dispose();
  });
  it('shows a beach under the mouse, and does not take a finger for one', async () => {
    const { game, run, now } = await play();
    run(.5);
    const over = (pointerType: string) => document.getElementById('os-break0')!.dispatchEvent(Object.assign(new MouseEvent('pointerenter'), { pointerType }));
    over('touch');
    expect(now.state.chosen).toBe(1);
    over('mouse');
    expect(now.state.chosen).toBe(0);
    game.dispose();
  });
  it('names the buttons of what the player has in hand', async () => {
    const { game, run, text } = await play();
    run(.5);
    document.getElementById('os-start')!.click();
    run(1.5);
    expect(text()).toContain('Hold W');
    game.input.device = 'gamepad';
    run(.2);
    expect(text()).toContain('paddle');
    expect(text()).not.toMatch(/\bHold W\b|Space/);
    game.dispose();
  });
  it('makes a lighter picture by itself when frames are late, and not once the player has chosen', async () => {
    const late = { interval: 40 } as Parameters<NonNullable<GameHooks['frameTiming']>>[0], first = await play();
    first.run(2);
    for (let i = 0; i < 300; i++) first.hooks.frameTiming!(late);
    expect(first.now.state.fine).toBe(false);
    expect(first.game.scene.userData.softnOcclusion).toBe(0);
    first.now.act('fine');
    expect(first.now.state.fine).toBe(true);
    for (let i = 0; i < 300; i++) first.hooks.frameTiming!(late);
    expect(first.now.state.fine).toBe(true);
    // Everything that the lighter picture left out is back.
    expect(first.game.scene.userData.softnOcclusion).toBeGreaterThan(0);
    first.game.dispose();
  });
});
