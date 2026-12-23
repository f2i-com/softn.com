import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createFlatPiece, createFlatProject, makeNode, sheetFrames, validateProject, type GameProject, type SpriteSheet } from '@softn/game';
import { gameFileChanges } from '../../shared/gameChanges';
import { bundleGame, playFiles, sdkMarker } from '../src/bundle';
import { chime } from '../src/chime';
import { flatDrop, flatSpot, framePixels, freeFlatSpot, sheetName, sheetUsers } from '../src/flatEdit';
import { playProblems } from '../src/projectChecks';
import { projectFromBundle } from '../src/restore';
import { addColour, colourAt, copyFrame, cutSheet, fillFrom, flipFrame, guessFrame, newSheet, removeFrame, resizeSheet, setPixels, shiftFrame, toPixels } from '../src/spriteDraw';
import { blockOfCells, lineOfCells, tilePainter, type TileBrush } from '../src/tilePaint';

const drawn = (...frames: string[][]): SpriteSheet => ({ width: frames[0][0].length, height: frames[0].length, palette: { a: '#ff0000', b: '#00ff0080' }, frames });

describe('drawing a sprite', () => {
  it('sets, fills, moves and mirrors pixels without touching the sheet it was given', () => {
    const sheet = drawn(['....', '.a..', '....']), copy = structuredClone(sheet);
    expect(setPixels(sheet, 0, [[0, 0], [9, 9], [-1, 0]], 'b').frames![0]).toEqual(['b...', '.a..', '....']);
    expect(setPixels(sheet, 0, [[1, 1]], 'a')).toBe(sheet);
    expect(fillFrom(drawn(['.a.', '.a.', '.a.']), 0, [0, 0], 'b').frames![0]).toEqual(['ba.', 'ba.', 'ba.']);
    expect(fillFrom(sheet, 0, [1, 1], 'a')).toBe(sheet);
    expect(shiftFrame(sheet, 0, -2, 1).frames![0]).toEqual(['....', '....', '...a']);
    expect(flipFrame(sheet, 0).frames![0]).toEqual(['....', '..a.', '....']);
    expect(colourAt(drawn([' a']), 0, 0, 0)).toBe('.');
    expect(sheet).toEqual(copy);
  });

  it('keeps the drawing on the ground when a frame grows', () => {
    expect(resizeSheet(drawn(['aa', 'ab']), 4, 3).frames![0]).toEqual(['....', '.aa.', '.ab.']);
    expect(resizeSheet(resizeSheet(drawn(['aa', 'ab']), 4, 3), 2, 2).frames![0]).toEqual(['aa', 'ab']);
  });

  it('keeps clips on their frames when one is copied or taken out', () => {
    const sheet = { ...drawn(['a'], ['b'], ['.']), clips: { walk: { frames: [0, 1, 2], fps: 8 }, end: { frames: [1], fps: 1 } } };
    expect(copyFrame(sheet, 0)).toMatchObject({ frames: [['a'], ['a'], ['b'], ['.']], clips: { walk: { frames: [0, 2, 3] }, end: { frames: [2] } } });
    const less = removeFrame(sheet, 1);
    expect(less).toMatchObject({ frames: [['a'], ['.']], clips: { walk: { frames: [0, 1] } } });
    expect(less.clips).not.toHaveProperty('end');
    expect(removeFrame(drawn(['a']), 0).frames).toHaveLength(1);
  });

  it('adds colours until there is no sign left for one', () => {
    let sheet = newSheet(), count = Object.keys(sheet.palette!).length;
    for (let next = addColour(sheet, '#123456'); next; next = addColour(sheet, '#123456')) { sheet = next.sheet; count++; }
    expect(count).toBe(64);
    expect(() => validateProject({ ...createFlatProject('blank'), sprites: { full: sheet } })).not.toThrow();
  });

  it('cuts an image into frames that show the same pixels, and turns them into ones to paint', () => {
    // A strip of three frames, each in a colour of its own.
    const width = 6, height = 2, data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) data.set([[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 0]][Math.floor(i % width / 2)], i * 4);
    const source = { width, height, data };
    expect(guessFrame(source)).toEqual([2, 2]);
    const sheet = cutSheet(source, 2, 2);
    expect(sheetFrames(sheet)).toBe(3);
    expect([...framePixels(sheet, 1).slice(0, 4)]).toEqual([0, 255, 0, 255]);
    expect(toPixels(sheet)).toMatchObject({ palette: { a: '#ff0000', b: '#00ff00' }, frames: [['aa', 'aa'], ['bb', 'bb'], ['..', '..']] });
    expect(() => cutSheet(source, 7, 2)).toThrow(/larger than the picture/);
    // A picture wider than a texture may be is laid out in rows, and a huge one is made smaller.
    const wide = { width: 2048, height: 64, data: new Uint8ClampedArray(2048 * 64 * 4) };
    wide.data.set([9, 8, 7, 255], (5 * 64) * 4);
    const rows = cutSheet(wide, 64, 64);
    expect(rows.image!.width).toBeLessThanOrEqual(512);
    expect(sheetFrames(rows)).toBe(32);
    expect([...framePixels(rows, 5).slice(0, 4)]).toEqual([9, 8, 7, 255]);
    const huge = cutSheet({ width: 2000, height: 1000, data: new Uint8ClampedArray(8e6) }, 2000, 1000);
    expect(huge.image).toMatchObject({ width: 500, height: 250 });
  });

  it('gives sheets names of their own and knows who uses them', () => {
    expect(sheetName(' 2 Hero walk.png', ['Hero-walk'])).toBe('Hero-walk-2');
    expect(sheetName('...', [])).toBe('sprite');
    const project = createFlatProject('shooter');
    for (const name of Object.keys(project.sprites!)) expect(sheetUsers(project, name), name).not.toEqual([]);
    expect(sheetUsers(project, 'nobody')).toEqual([]);
  });
});

describe('painting tiles', () => {
  const setup = (brush: TileBrush | null, more: object = {}) => {
    const node = makeNode('tiles', 'map', { name: 'Map', position: [2, 1, 0], tiles: { size: 1, rows: ['....', '####'], key: { '#': { color: '#888888', touch: 'solid' } } }, ...more });
    const show = vi.fn(), done = vi.fn(), refuse = vi.fn(), canvas = document as unknown as HTMLCanvasElement;
    const painter = tilePainter({ canvas, target: () => ({ node, brush }), show, done, refuse, changed() {},
      // The camera looks straight at the plane, one unit for a pixel.
      aim: e => new THREE.Ray(new THREE.Vector3(e.clientX, e.clientY, 10), new THREE.Vector3(0, 0, -1)) });
    const send = (type: string, x: number, y: number, extra = {}) => ({ type, clientX: x, clientY: y, pointerId: 1, button: 0, altKey: false, shiftKey: false, stopImmediatePropagation() {}, ...extra }) as unknown as PointerEvent;
    return { node, painter, show, done, refuse, drag: (from: [number, number], to: [number, number], end = 'pointerup', extra = {}) => {
      painter.handle(send('pointerdown', ...from, extra)); painter.handle(send('pointermove', ...to, extra)); painter.finish(send(end, ...to, extra)); } };
  };
  // Stand in for the canvas.
  const document = { captured: false, setPointerCapture() { this.captured = true; }, releasePointerCapture() { this.captured = false; }, hasPointerCapture() { return this.captured; } };

  it('draws one line without gaps, as one change', () => {
    const { drag, done, node } = setup({ tile: '#' });
    drag([2.5, 2.5], [5.5, 2.5]);
    expect(done).toHaveBeenCalledOnce();
    expect(done.mock.calls[0][0]).toEqual({ tiles: { ...node.tiles, rows: ['####', '####'] } });
    expect(node.tiles!.rows[0]).toBe('....');
  });
  it('grows the map to the left and keeps the rest in its place', () => {
    const { drag, done } = setup({ tile: '#' });
    drag([.5, 2.5], [.5, 2.5]);
    expect(done.mock.calls[0][0]).toMatchObject({ position: [0, 1, 0], tiles: { rows: ['#.....', '..####'] } });
  });
  it('fills blocks with Shift, erases, and takes a stroke back when it is broken off', () => {
    let made = setup({ tile: '#' });
    made.drag([2.5, 3.5], [3.5, 4.5], 'pointerup', { shiftKey: true });
    expect(made.done.mock.calls[0][0].tiles.rows).toEqual(['##..', '##..', '....', '####']);
    made = setup({ tile: '.' });
    made.drag([2.5, 1.5], [3.5, 1.5]);
    expect(made.done.mock.calls[0][0].tiles.rows).toEqual(['....', '..##']);
    made = setup({ tile: '#' });
    made.drag([2.5, 2.5], [5.5, 2.5], 'pointercancel');
    expect(made.done).not.toHaveBeenCalled();
    expect(made.show).toHaveBeenLastCalledWith(made.node, made.node.tiles, [0, 0]);
  });
  it('leaves the pointer to the editor without a brush, and refuses what is too far', () => {
    let made = setup(null);
    made.drag([2.5, 2.5], [5.5, 2.5]);
    expect(made.show).not.toHaveBeenCalled();
    made = setup({ tile: '#' });
    made.drag([2.5, 2.5], [5000.5, 2.5]);
    expect(made.refuse).toHaveBeenCalledOnce();
    expect(made.done).not.toHaveBeenCalled();
  });
  it('counts squares', () => {
    expect(lineOfCells([0, 0], [3, 1])).toHaveLength(4);
    expect(lineOfCells([2, 2], [2, 2])).toEqual([[2, 2]]);
    expect(blockOfCells([1, 1], [0, 2])).toEqual([[0, 1], [1, 1], [0, 2], [1, 2]]);
  });
});

describe('placing in a 2D scene', () => {
  const bounds = new THREE.Box3(new THREE.Vector3(-.5, -.5, 0), new THREE.Vector3(.5, .5, 0));
  it('puts the middle under the pointer, in the same layer, beside what is there', () => {
    const node = makeNode('sprite', 'a', { position: [0, 0, .1] });
    expect(flatSpot(node, new THREE.Vector3(3.2, 1.4, 0), bounds, .5)).toEqual([3, 1.5, .1]);
    const [x, y, z] = freeFlatSpot(node, new THREE.Vector3(3, 1, 0), bounds, [{ ...node, id: 'b', position: [3, 1, .1] }]);
    expect([y, z]).toEqual([1, .1]);
    expect(Math.abs(x - 3)).toBeGreaterThanOrEqual(.8);
  });
  it('drops an object on the highest ground under it', () => {
    const { node: map } = createFlatPiece('level'), project = { ...createFlatProject('blank'), nodes: [{ ...map, id: 'map', position: [0, 0, 0] as [number, number, number], tiles: { ...map.tiles!, rows: ['..', '##', '##'], key: { '#': { color: '#888888', touch: 'solid' as const } } } }] };
    const at = (x: number, y: number) => new THREE.Box3(new THREE.Vector3(x - .5, y, 0), new THREE.Vector3(x + .5, y + 1, 0));
    expect(flatDrop('new', at(.5, 5), project, () => undefined)).toBe(-3);
    expect(flatDrop('new', at(9, 5), project, () => undefined)).toBeUndefined();
  });
});

it('says that a player without ground falls', () => {
  const { node, sprites } = createFlatPiece('player'), blank = createFlatProject('blank');
  const about = (more: Partial<GameProject>) => playProblems({ ...blank, sprites, nodes: [{ ...node, id: 'player' }], ...more }).filter(p => p.id === 'gaps').map(p => p.text);
  expect(about({})[0]).toMatch(/Nothing in this scene is solid/);
  expect(about({ flat: { view: 'top' } })).toEqual([]);
  expect(about({ flat: { view: 'side', gravity: 0 } })).toEqual([]);
  expect(about({ nodes: [{ ...node, id: 'player' }, makeNode('box', 'ground', { role: 'solid' })] })).toEqual([]);
});

describe('a project with pictures', () => {
  const data = new Uint8ClampedArray(32 * 16 * 4).map((_, i) => i % 251);
  const project = validateProject({ ...createFlatProject('platformer'), sprites: { ...createFlatProject('platformer').sprites, photo: cutSheet({ width: 32, height: 16, data }, 16, 16) } });
  it('opens again after an export with every pixel', () => {
    expect(projectFromBundle(bundleGame(project)).sprites).toEqual(project.sprites);
  });
  it('brings a newer SDK along only when the old one cannot play the scene', () => {
    const before = { ...createFlatProject('blank'), flat: undefined, sprites: undefined, nodes: [makeNode('box', 'crate')] } as GameProject;
    const files = (sdk: string) => new Map(Object.entries({ ...playFiles(before), 'sdk.js': sdk }).map(([path, content]) => [path, { content }])) as unknown as Parameters<typeof gameFileChanges>[0];
    const paths = (after: GameProject, sdk: string) => gameFileChanges(files(sdk), before, after).map(c => c.path);
    const moved = { ...before, nodes: [makeNode('box', 'crate', { position: [1, 0, 0] })] }, brick = { ...before, nodes: [makeNode('box', 'crate', { surface: { kind: 'brick' } })] };
    expect(paths(moved, 'old')).not.toContain('sdk.js');
    expect(paths(brick, 'old')).toContain('sdk.js');
    expect(paths(brick, 'mine' + sdkMarker)).not.toContain('sdk.js');
    // An export says what its SDK can play.
    expect(paths(brick, playFiles(before)['sdk.js'] as string)).not.toContain('sdk.js');
  });
});

it('writes sounds from notes, and refuses what is none', () => {
  const sound = chime([[440, .1], [0, .05], [880, .1]]), bytes = Uint8Array.from(atob(sound.split(',')[1]), c => c.charCodeAt(0));
  expect(sound).toMatch(/^data:audio\/wav;base64,/);
  expect(new DataView(bytes.buffer).getUint32(40, true)).toBe(bytes.length - 44);
  expect(Math.max(...bytes.slice(44))).toBeGreaterThan(180);
  for (const wave of ['square', 'noise'] as const) expect(chime([[440, .1]], wave)).not.toBe(chime([[440, .1]]));
  for (const notes of [[], [[9000, 1]], [[440, 5]], [[440]], Array(9).fill([440, 1])]) expect(() => chime(notes as [number, number][])).toThrow(/1 to 64 notes/);
});
