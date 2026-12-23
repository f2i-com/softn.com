// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Game, type GameHooks, type GameProject } from '@softn/game';
import { assets } from '../../../examples/game-studio/tilt-garden/tools/assets.mjs';
import { author } from '../../../examples/game-studio/tilt-garden/tools/project.mjs';

// The game's modules are plain JavaScript.
const sources = import.meta.glob<any>('../../../examples/game-studio/tilt-garden/src/*.js');
const source = (name: string): Promise<any> => sources[`../../../examples/game-studio/tilt-garden/src/${name}.js`]();
const step = 1 / 60;
let boards: any[], rules: any, pilotOf: any, marble: any, looks: any;
beforeAll(async () => { [{ boards }, rules, pilotOf, marble, looks] = await Promise.all(['boards', 'play', 'pilot', 'marble', 'looks'].map(source)); });

/** One garden without a picture. */
function garden(id: string) {
  const said: [string, any][] = [], play = rules.makePlay(boards.find(b => b.id === id), (what: string, data: any) => said.push([what, data]));
  const run = (seconds: number, lean: (() => { x: number; z: number }) | [number, number] = [0, 0], until?: () => unknown) => {
    for (let t = 0; t < seconds && !until?.(); t += step) {
      const [x, z] = Array.isArray(lean) ? lean : [lean().x, lean().z];
      play.step(step, x, z);
    }
  };
  const heard = (what: string) => said.filter(([name]) => name === what).map(([, data]) => data), ball = play.balls[0];
  const put = (x: number, z: number, more: object = {}) => Object.assign(ball, { x, z, y: play.ground.heightAt(x, z) + .32, vx: 0, vy: 0, vz: 0, on: undefined, held: false, lost: '', ...more });
  return { play, ball, run, heard, put };
}

describe('the gardens', () => {
  it.each(['moss', 'stream', 'lotus', 'bamboo', 'sand', 'maple', 'snow', 'night'])('%s can be done without losing a marble, in time for gold', id => {
    const { play, run } = garden(id), pilot = pilotOf.makePilot(play);
    run(90, () => pilot.step(step), () => play.done);
    expect(play).toMatchObject({ done: true, lost: 0 });
    expect(play.lit).not.toContain(false);
    expect(rules.medalOf(play.board, play.time)).toBe(0);
    // The time for bronze leaves room for those who have never seen it.
    expect(play.board.times[2]).toBeGreaterThan(play.time * 2.5);
  });
  it('has ground under every lantern, goal and marble, and every blossom can be reached', () => {
    for (const board of boards) {
      const { play } = garden(board.id), { ground, things } = play;
      // As high as a marble can lie there.
      const floor = (x: number, z: number) => Math.max(ground.heightAt(x, z), ...things.decks.map((d: any) => { const s = d.under(x, z); return s && !s.out ? s.y : -9; }));
      for (const [x, z] of [...board.lanterns ?? [], ...board.bowls ?? [], ...board.goal ? [board.goal] : [], ...board.starts ?? [board.start]]) expect(floor(x, z), board.id).toBeGreaterThan(-.2);
      expect(play.blossoms).toHaveLength(board.bowls ? 0 : 3);
      for (const o of play.blossoms) {
        const moving = things.rafts.some((r: any) => Math.hypot(r.deck.x - o.x, r.deck.z - o.z) < 9) && floor(o.x, o.z) < -.2;
        if (!moving) expect(Math.abs(o.y - floor(o.x, o.z) - .3), `${board.id} ${o.x} ${o.z}`).toBeLessThan(.6);
      }
    }
  });
  it('rolls on ice for long, on stone for less and in sand for the least', () => {
    const { surfaces } = marble, far = (kind: string) => {
      const ball = marble.makeMarble(), roll = marble.makeRolling({ heightAt: () => 0, kindAt: () => kind, decks: [], walls: [] });
      Object.assign(ball, { x: -11, y: .3, vx: 3 });
      for (let t = 0; t < 4 && !ball.lost; t += step) roll.step([ball], step);
      return ball.x + 11;
    };
    expect(Object.keys(surfaces)).toEqual(expect.arrayContaining(['ice', 'stone', 'sand']));
    const [ice, stone, sand] = ['ice', 'stone', 'sand'].map(far);
    expect(ice).toBeGreaterThan(stone * 1.1);
    expect(stone).toBeGreaterThan(sand * 1.5);
  });
});

describe('the rules', () => {
  it('opens the ring only after the last lantern', () => {
    const { play, run, heard, put } = garden('moss'), [x, z] = play.board.goal;
    put(x, z);
    run(.5, [.2, 0]);
    expect(heard('early')).toEqual([{ left: 3 }]);
    expect(play.done).toBe(false);
    for (const [a, b] of play.board.lanterns) { put(a + .8, b); run(.1); }
    expect(heard('lit').map(d => d.left)).toEqual([2, 1, 0]);
    put(x, z);
    run(.5);
    expect(play.done).toBe(true);
    const { time } = play;
    run(1, [1, 0]);
    expect(play.time).toBe(time);
  });
  it('fishes a marble out of the water and lays it by the last lantern, still for a moment', () => {
    const { play, ball, run, heard, put } = garden('stream'), pilot = pilotOf.makePilot(play);
    run(20, () => pilot.step(step), () => play.lit[0]);
    expect(play.lit[0]).toBe(true);
    let deep = [0, 0], low = 0;
    for (let a = -8; a <= 8; a += .25) for (let b = -5; b <= 5; b += .25) if (play.ground.heightAt(a, b) < low) [low, deep] = [play.ground.heightAt(a, b), [a, b]];
    put(deep[0], deep[1]);
    run(1, [0, 0], () => play.lost);
    expect(heard('lost')[0].why).toBe('water');
    run(1.3, [1, 0], () => heard('back').length);
    expect(ball.held).toBe(true);
    const home = [ball.x, ball.z];
    expect(Math.hypot(home[0] - play.board.start[0], home[1] - play.board.start[1])).toBeGreaterThan(1);
    run(.4, [1, 0]);
    expect([ball.x, ball.z]).toEqual(home);
    run(.6, [1, 0]);
    expect(ball.x).toBeGreaterThan(home[0]);
  });
  it('sinks a lotus leaf under a marble that waits, and lets it come up again', () => {
    const { play, run, put } = garden('lotus'), pad = play.things.pads[0];
    const top = () => pad.deck.under(pad.deck.x, pad.deck.z).y, start = top();
    put(pad.deck.x, pad.deck.z, { y: start + .31 });
    run(1);
    expect(play.lost).toBe(0);
    run(4, [0, 0], () => play.lost);
    expect(play.lost).toBe(1);
    run(6);
    expect(top()).toBeCloseTo(start, 1);
  });
  it('breaks thin ice only under who stays on it', () => {
    const { play, run, put, heard } = garden('snow'), [thin] = play.things.thin, { x, z } = thin;
    put(x - 1.6, z, { y: .3, vx: 5 });
    run(.9);
    expect(play.lost).toBe(0);
    put(x, z, { y: .3 });
    run(6, [0, 0], () => play.lost);
    expect(heard('break')).toHaveLength(1);
    expect(play.lost).toBe(1);
  });
  it('gives gold, silver and bronze by the time', () => {
    const board = { times: [20, 30, 50] };
    expect([0, 20, 20.01, 30, 50, 50.1].map(t => rules.medalOf(board, t))).toEqual([-1, 0, 1, 1, 2, -1]);
  });
});

describe('the game', () => {
  let project: GameProject;
  beforeAll(() => { project = author(assets()); }, 60_000);
  afterEach(() => { document.body.innerHTML = ''; localStorage.clear(); delete (globalThis as any).garden; });
  async function open() {
    // Every game starts its own copy of the script.
    vi.resetModules();
    const hooks = await source('game') as GameHooks, game = new Game(project, hooks);
    game.restart();
    const run = (seconds: number, act?: () => unknown) => { for (let t = 0; t < seconds && !act?.(); t += step) game.step(step); };
    run(.2);
    return { game, hooks, run, now: (globalThis as any).garden, text: () => document.getElementById('garden')?.textContent ?? '', click: (id: string) => document.getElementById('garden-' + id)!.click() };
  }
  const zone = () => document.getElementById('garden-zone')!;
  const finger = (type: string, x: number, y: number, pointerType = 'touch') => zone().dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { pointerId: 1, pointerType, clientX: x, clientY: y }));
  /** The way of the pilot, through the hands of a person. */
  const drag = (now: any) => () => {
    if (now.state.scene === 'over') return true;
    const { x, z } = now.pilot.step(step), { r } = now.state.hold;
    finger('pointermove', 300 + x * r, 300 + z * r);
  };
  it('plays a garden by hand, keeps the best time and flies it as a firefly', async () => {
    const { game, run, now, text, click } = await open();
    expect(text()).toContain('Tilt Garden');
    expect(text()).toContain('Next marble in 2 points');
    expect(boards.every(b => text().includes(b.name))).toBe(true);
    click('play');
    run(.1);
    expect(text()).toContain('Lean the tray with the arrow keys, or drag with the mouse');
    expect(now.play.time).toBe(0);
    finger('pointerdown', 300, 300);
    run(60, drag(now));
    expect(now.state).toMatchObject({ scene: 'over', mine: { medal: 0, record: true, before: 0, marble: 'Red ribbon' } });
    run(.1);
    expect(text()).toContain('You have won a new marble: Red ribbon.');
    const time = now.state.mine.time, kept = JSON.parse(localStorage.getItem('tilt-garden')!);
    expect(kept.best[0]).toBe(time);
    expect(kept.tapes[0].length / 2).toBeCloseTo(time * 10, -1);
    expect(kept.tapes[0].length / 2).toBeGreaterThan(time * 10 - 3);
    click('again');
    run(.05);
    const [x, z] = kept.tapes[0].slice(40, 42).map((v: number) => v / 20);
    now.play.time = 2;
    expect(now.tape.read(2)).toEqual({ x, z });
    expect(now.tape.read(time + 1)).toBeUndefined();
    // Slower than before: the best stays.
    now.play.time = time + 5;
    now.play.lit.fill(true);
    now.play.things.free = true;
    const [a, b] = boards[0].goal;
    Object.assign(now.play.balls[0], { x: a, z: b, y: now.play.ground.heightAt(a, b) + .31 });
    run(1, () => now.state.scene === 'over');
    expect(now.state.mine).toMatchObject({ record: false, before: time, marble: '' });
    expect(JSON.parse(localStorage.getItem('tilt-garden')!).best[0]).toBe(time);
    click('home');
    run(.2);
    expect(text()).toContain('Play garden 2');
    game.dispose();
  }, 60_000);
  it('leans with keys, a thumb and a gamepad, and names what the player has in hand', async () => {
    const { game, hooks, run, now, text, click } = await open();
    click('strip1');
    run(1);
    game.setKey('d', true);
    run(.1);
    const little = now.play.lean[0];
    run(.8);
    expect(little).toBeGreaterThan(.02);
    expect(now.play.lean[0]).toBeGreaterThan(little * 1.5);
    game.setKey('d', false);
    game.input.device = 'gamepad';
    game.input.pad.move = { x: 0, y: 1 };
    run(1);
    expect(now.play.lean[0]).toBeCloseTo(0, 2);
    expect(now.play.lean[1]).toBeLessThan(-.15);
    game.input.pad.move = { x: 0, y: 0 };
    expect((hooks as any).gamepad(game, 'north')).toBe(true);
    run(.1);
    expect(text()).toContain('The left stick leans the tray');
    finger('pointerdown', 200, 300);
    finger('pointermove', 100, 300);
    run(1);
    expect(now.play.lean[0]).toBeLessThan(-.18);
    expect(document.getElementById('garden-ring')).toBeTruthy();
    finger('pointerup', 100, 300);
    run(1);
    expect(now.play.lean[0]).toBeCloseTo(0, 2);
    expect(document.getElementById('garden-ring')).toBeNull();
    game.dispose();
  }, 60_000);
  it('shows all of the tray with three marbles on an upright phone, and leans it as the screen shows it', async () => {
    const { game, run, now, click } = await open(), { camera } = game;
    /** Where a point of the tray is on the screen: from -1 to 1. */
    const on = (x: number, z: number) => { camera.updateMatrixWorld(); return camera.position.clone().set(x, .3, z).project(camera); };
    const corners = () => [[-9, -5.8], [9, -5.8], [-9, 5.8], [9, 5.8]].map(([x, z]) => on(x, z));
    for (const [aspect, rolled] of [[.52, 'x'], [1.78, 'z']] as const) {
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
      click('strip4');
      run(2.5);
      for (const c of corners()) { expect(Math.abs(c.x), String(aspect)).toBeLessThan(1); expect(Math.abs(c.y), String(aspect)).toBeLessThan(1); }
      const [ball] = now.play.balls, before = on(ball.x, ball.z).y, was = ball[rolled];
      finger('pointerdown', 200, 300);
      finger('pointermove', 200, 200);
      run(.7);
      finger('pointerup', 200, 200);
      run(1.2);
      expect(on(ball.x, ball.z).y, String(aspect)).toBeGreaterThan(before);
      expect(ball[rolled]).toBeLessThan(was);
      click('home');
      run(.1);
    }
    game.dispose();
  }, 60_000);
  it('plays all eight gardens in a row and keeps the time of the year', async () => {
    const { game, run, now, text, click } = await open();
    click('year');
    for (let i = 0; i < 8; i++) {
      run(.1);
      expect(now.state.at).toBe(i);
      expect(text()).toContain(`Garden ${i + 1} of 8`);
      now.play.time = 10;
      now.play.things.free = true;
      if (boards[i].goal) { const [x, z] = boards[i].goal; now.play.lit.fill(true); Object.assign(now.play.balls[0], { x, z, y: now.play.ground.heightAt(x, z) + .31, held: false }); }
      else boards[i].bowls.forEach(([x, z]: number[], k: number) => Object.assign(now.play.balls[k], { x, z, y: now.play.ground.heightAt(x, z) + .31, vx: 0, vz: 0 }));
      game.setKey('w', true);
      run(.05);
      game.setKey('w', false);
      run(3, () => now.state.scene === 'over');
      expect(now.state.scene, boards[i].id).toBe('over');
      run(.1);
      if (i < 7) click('next');
    }
    expect(text()).toContain('The whole year in 1:2');
    expect(JSON.parse(localStorage.getItem('tilt-garden')!).year).toBeGreaterThan(80);
    game.dispose();
  }, 60_000);
  it('shows of each garden what belongs to it, also after a change of the picture', async () => {
    const { modelIds } = await source('scene'), { game, run, now, click } = await open(), seen = (id: string) => game.objects.get(id)!.visible;
    const check = (i: number) => {
      expect([seen('water'), seen('andon')], boards[i].id).toEqual([!!boards[i].ponds, boards[i].season === 3]);
      // The models themselves are only there to be copied.
      for (const id of modelIds) expect(seen(id), id).toBe(false);
    };
    for (const i of [0, 3, 6]) {
      click('strip' + i);
      run(.1);
      check(i);
      const [ball] = now.play.balls, at = [ball.x, ball.z];
      now.act('fine');
      check(i);
      expect([ball.x, ball.z]).toEqual(at);
      run(.1);
      now.act('home');
      run(.1);
    }
    expect(now.state.fine).toBe(false);
    expect(game.scene.userData.softnOcclusion).toBe(0);
    game.dispose();
  }, 60_000);
  it('has one marble at the start and more for medals and blossoms', async () => {
    expect(looks.marbles[0].at).toBe(0);
    // Eight gold medals and 21 blossoms are all there is.
    expect(looks.marbles.at(-1).at).toBeLessThanOrEqual(8 * 3 + boards.reduce((n, b) => n + (b.blossoms?.length ?? 0), 0));
    localStorage.setItem('tilt-garden', JSON.stringify({ best: [19, 30, 0, 0, 0, 0, 0, 0], found: [[true, false, false]] }));
    const { game, run, now, click, text } = await open();
    expect(now.state.best.slice(0, 3)).toEqual([19, 30, 0]);
    expect(text()).toContain('Play garden 3');
    // Seven points: the marbles at 2, 4 and 6 are open, the one at 9 is not.
    click('marble3');
    expect(now.state.kind).toBe(3);
    run(.1);
    click('marble4');
    expect(now.state.kind).toBe(3);
    game.dispose();
  }, 60_000);
});
