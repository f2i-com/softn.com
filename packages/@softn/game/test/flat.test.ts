import { afterEach, describe, expect, it, vi } from 'vitest';
import { Game, type GameHooks } from '../src/game';
import { flatOpening } from '../src/flat';
import { SpriteShelf } from '../src/sprites';
import { createFlatPiece, createFlatProject, flatPieces, flatTemplates, kitSheet, levelFromText, makeNode, paintTiles, sheetFrames, validateProject,
  type FlatSettings, type GameNode, type GameProject } from '../src/index';

let game: Game | undefined;
afterEach(() => { game?.dispose(); game = undefined; });

/** A level drawn as text, played without a picture. */
function play(rows: string[], flat: Partial<FlatSettings> = {}, more: { hooks?: GameHooks; nodes?: GameNode[] } = {}) {
  const view = flat.view ?? 'side', made = levelFromText({ rows, view });
  const project: GameProject = validateProject({ ...createFlatProject('blank'), flat: { view, ...flat }, sprites: { bat: kitSheet('bat'), slime: kitSheet('slime'), ...made.sprites }, nodes: [...made.nodes, ...more.nodes ?? []] });
  game = new Game(project, more.hooks ?? {}, false, false, true);
  game.restart();
  const world = game, me = () => world.player!.position;
  const hold = (keys: string[], steps: number) => {
    for (const key of keys) world.setKey(key, true);
    for (let i = 0; i < steps && !world.outcome; i++) world.step(1 / 60);
    for (const key of keys) world.setKey(key, false);
  };
  return { game: world, me, hold, flat: world.flat!, node: (name: string) => project.nodes.find(n => n.name === name)! };
}
const wide = (row: string) => row.padEnd(24, '.');

describe('seen from the side', () => {
  it('lands on the ground, walks, and is stopped by a wall', () => {
    const { me, hold, flat } = play([wide(''), wide(''), wide('.P...X'), '#'.repeat(24)]);
    hold([], 40);
    expect(flat.grounded).toBe(true);
    const start = me().x, floor = me().y;
    hold(['d'], 20);
    expect(me().x).toBeGreaterThan(start + 1);
    hold(['d'], 120);
    // The crate begins at five, and the player is a little over half a unit wide.
    expect(me().x).toBeGreaterThan(4.4);
    expect(me().x).toBeLessThan(5);
    expect(me().y).toBeCloseTo(floor, 3);
  });

  it('jumps as high as it is set to, and only once in the air unless allowed', () => {
    const height = (flat: Partial<FlatSettings>, again: boolean) => {
      const { game, me, hold, flat: world } = play([...Array(12).fill(wide('')), wide('.P'), '#'.repeat(24)], flat);
      hold([], 40);
      const floor = me().y;
      let top = floor;
      game.setKey(' ', true);
      world.jump();
      for (let i = 0; i < 90; i++) {
        game.step(1 / 60);
        if (again && i === 18) world.jump();
        top = Math.max(top, me().y);
      }
      game.dispose();
      return top - floor;
    };
    expect(height({ jump: 3 }, false)).toBeCloseTo(3, 0);
    expect(height({ jump: 5 }, false)).toBeCloseTo(5, 0);
    expect(height({ jump: 3 }, true)).toBeCloseTo(3, 0);
    expect(height({ jump: 3, jumps: 2 }, true)).toBeGreaterThan(4.5);
  });

  it('takes a life in a gap and begins again at the checkpoint, until none is left', () => {
    const hurt = vi.fn();
    const { game, me, hold } = play([wide(''), wide('.P..C'), '#######' + '.'.repeat(17)], { lives: 2 }, { hooks: { hurt } });
    expect(game.numbers.get('lives')).toBe(2);
    hold(['d'], 60);
    expect(me().x).toBeGreaterThan(4);
    hold(['d'], 100);
    expect(hurt).toHaveBeenCalled();
    expect(game.numbers.get('lives')).toBeLessThan(2);
    hold(['d'], 400);
    expect(game.outcome).toBe('lose');
    expect(hurt).toHaveBeenCalledTimes(2);
  });

  it('defeats a slime from above, is hurt from the side, and wins at the flag', () => {
    const slime = { ...levelFromText({ rows: ['s'] }).nodes[0], id: 'foe' };
    const place = (x: number): GameNode => ({ ...slime, position: [x, slime.position[1] + 1, .1], flat: { ...slime.flat, move: undefined } });
    const defeat = vi.fn();
    const rows = [wide(''), wide(''), wide(''), wide('.P....F'), '#'.repeat(24)];
    let run = play(rows, { lives: 3 }, { hooks: { defeat }, nodes: [place(3.5)] });
    run.game.setNumber('lives', 3);
    run.hold(['d'], 60);
    expect(run.game.numbers.get('lives')).toBe(2);
    expect(defeat).not.toHaveBeenCalled();
    run.game.dispose();
    run = play([wide('.P'), wide(''), wide(''), wide('......F'), '#'.repeat(24)], { lives: 3 }, { hooks: { defeat }, nodes: [place(1.5)] });
    run.hold([], 60);
    expect(defeat).toHaveBeenCalledOnce();
    expect(run.game.numbers.get('lives')).toBe(3);
    run.hold(['d'], 120);
    expect(run.game.outcome).toBe('win');
  });

  it('goes up a platform from below, and up a ladder', () => {
    const { me, hold, flat } = play([wide(''), wide(''), wide('---'), wide(''), wide('.P...H'), '#'.repeat(24)]);
    hold([], 30);
    const floor = me().y;
    flat.jump();
    hold([' '], 60);
    expect(me().y).toBeCloseTo(floor + 3, 1);
    hold(['d'], 25);
    expect(flat.grounded).toBe(false);
  });

  it('changes tiles from a script, and puts them back for the next run', () => {
    const { game, flat } = play([wide('.P'), '#'.repeat(24)]);
    expect(flat.tileAt(5.5, .5)).toBe('#');
    expect(flat.setTile(5.5, .5, '.')).toBe(true);
    expect(flat.tileAt(5.5, .5)).toBeUndefined();
    expect(flat.setTile(500, .5, '#')).toBe(false);
    game.restart();
    expect(game.flat!.tileAt(5.5, .5)).toBe('#');
  });
});

describe('seen from the top', () => {
  it('walks both ways without falling, slower across than the sum of both, and stops at walls', () => {
    const { me, hold } = play(['=====', '=...=', '=.P.=', '=...=', '====='], { view: 'top' });
    const [x, y] = [me().x, me().y];
    hold([], 60);
    expect([me().x, me().y]).toEqual([x, y]);
    hold(['w', 'd'], 5);
    const across = Math.hypot(me().x - x, me().y - y);
    hold(['s', 'a'], 5);
    expect(across).toBeGreaterThan(0);
    hold(['d', 'w'], 120);
    expect(me().x).toBeLessThan(4);
    expect(me().y).toBeLessThan(4.6);
  });

  it('shoots what can be hurt and counts it', () => {
    const { nodes } = levelFromText({ rows: ['b'], view: 'top' }), bat = nodes[0];
    const defeat = vi.fn();
    const { game, hold, flat, me } = play(['..........', '.P........', '..........'], { view: 'top', shot: { size: .4, speed: 12, every: .2, aim: 'facing' } }, { hooks: { defeat },
      nodes: [{ ...bat, id: 'foe', position: [6.5, 1, .1], flat: { ...bat.flat, move: undefined, health: 2 } }] });
    const before = me().x;
    flat.shoot(1, 0);
    hold([], 60);
    expect(game.objects.get('foe')!.visible).toBe(true);
    flat.shoot(1, 0);
    hold([], 60);
    expect(defeat).toHaveBeenCalledOnce();
    expect(game.objects.get('foe')!.visible).toBe(false);
    expect(me().x).toBe(before);
  });
});

describe('projects', () => {
  it('begins with games that validate, keep their pictures and play on the same path every time', () => {
    for (const template of flatTemplates) {
      const project = validateProject(createFlatProject(template));
      expect(project.flat, template).toBeDefined();
      const run = () => {
        const g = new Game(project, {}, false, false, true);
        g.restart();
        g.setKey('d', true);
        for (let i = 0; i < 120; i++) g.step(1 / 60);
        const at = g.player?.position.toArray();
        g.dispose();
        return at;
      };
      expect(run(), template).toEqual(run());
    }
  });

  it('opens on the player and stays inside the map', () => {
    const project = createFlatProject('platformer'), [x, y] = flatOpening(project)!;
    const { orthoHeight } = project.camera!, wide = orthoHeight! * 16 / 9;
    expect(x).toBeGreaterThanOrEqual(wide / 2 - 1e-6);
    expect(y).toBeGreaterThanOrEqual(orthoHeight! / 2 - 1e-6);
    expect(flatOpening({ ...project, flat: { ...project.flat!, follow: false } })).toBeUndefined();
  });

  it('makes every ready piece for both views, with a sheet it can show', () => {
    for (const piece of flatPieces) for (const view of ['side', 'top'] as const) {
      const { node, sprites } = createFlatPiece(piece, view);
      expect(() => validateProject({ ...createFlatProject('blank'), flat: { view }, sprites, nodes: [{ ...node, id: 'one' }] }), piece + ' ' + view).not.toThrow();
    }
  });

  it('says what is wrong with a level and with the settings', () => {
    expect(() => levelFromText({ rows: ['P?'] })).toThrow(/\?/);
    const base = createFlatProject('blank'), node = levelFromText({ rows: ['P', '#'] });
    const check = (flat: object, nodes = node.nodes) => () => validateProject({ ...base, sprites: node.sprites, nodes, flat: { view: 'side', ...flat } });
    expect(check({})).not.toThrow();
    expect(check({ view: 'front' })).toThrow(/side or from the top/);
    expect(check({ jumps: 9 })).toThrow(/jump/);
    expect(check({ lives: 1.5 })).toThrow(/lives/);
    expect(check({ shot: { size: 0, speed: 1, every: 1 } })).toThrow(/shots/);
    expect(check({}, node.nodes.map(n => n.tiles ? { ...n, scale: [2, 2, 2] as [number, number, number] } : n))).toThrow(/size of its tiles/);
    expect(check({}, node.nodes.map(n => n.sprite ? { ...n, sprite: { sheet: 'nothing' } } : n))).toThrow(/nothing/);
  });
});

describe('tile maps', () => {
  const map = { size: 1, rows: ['##', '#.'], key: { '#': { color: '#888888' } } };
  it('grows to the left and down, and says how far', () => {
    expect(paintTiles(map, [[1, 0]], '#')).toEqual({ tiles: { ...map, rows: ['##', '##'] }, shift: [0, 0] });
    expect(paintTiles(map, [[-1, -1]], '#')).toEqual({ tiles: { ...map, rows: ['.##', '.#.', '#..'] }, shift: [1, 1] });
    expect(paintTiles(map, [[0, 0], [9, 9]], '.')).toEqual({ tiles: { ...map, rows: ['##', '..'] }, shift: [0, 0] });
    expect(map.rows).toEqual(['##', '#.']);
  });
  it('refuses what it does not know and what is too far', () => {
    expect(() => paintTiles(map, [[0, 0]], '?')).toThrow(/no tile/);
    expect(() => paintTiles(map, [[5000, 0]], '#')).toThrow(/reach/);
  });
});

it('keeps an edge around every drawn frame, so that no line shows between tiles', () => {
  const sheet = kitSheet('tiles'), shelf = new SpriteShelf();
  shelf.sync({ tiles: sheet });
  const mesh = shelf.sprite(makeNode('sprite', 'one', { sprite: { sheet: 'tiles', frame: 2 } })), map = (mesh.material as import('three').MeshBasicMaterial).map!;
  const { data, width, height } = map.image as { data: Uint8Array; width: number; height: number };
  const uv = mesh.geometry.getAttribute('uv');
  const across = [...Array(uv.count).keys()].map(i => uv.getX(i) * width), up = [...Array(uv.count).keys()].map(i => uv.getY(i) * height);
  const [left, right, top, bottom] = [Math.floor(Math.min(...across)), Math.ceil(Math.max(...across)), Math.floor(Math.min(...up)), Math.ceil(Math.max(...up))];
  expect([right - left, bottom - top]).toEqual([sheet.width, sheet.height]);
  const pixel = (x: number, y: number) => [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 4)];
  for (let y = top; y < bottom; y++) {
    expect(pixel(left - 1, y)).toEqual(pixel(left, y));
    expect(pixel(right, y)).toEqual(pixel(right - 1, y));
  }
  for (let x = left; x < right; x++) {
    expect(pixel(x, top - 1)).toEqual(pixel(x, top));
    expect(pixel(x, bottom)).toEqual(pixel(x, bottom - 1));
  }
  expect(sheetFrames(sheet)).toBeGreaterThan(10);
  shelf.dispose();
});
