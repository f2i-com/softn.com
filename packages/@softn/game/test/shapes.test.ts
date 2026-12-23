import { describe, expect, it } from 'vitest';
import { booleanMesh, combineNodes, extrudeShape, joinMeshes, makeNode, modelFromParts, placeMesh, revolveShape, roundMesh, tubeShape, type ModelPart, type PolygonMesh, type Vec3 } from '../src/index';

const triangles = ({ vertices, faces }: PolygonMesh) => faces.flatMap(f => f.slice(2).map((_, i) => [f[0], f[i + 1], f[i + 2]].map(n => vertices[n])));
/** The space inside, which is only right when every face looks outwards. */
const volume = (mesh: PolygonMesh) => triangles(mesh).reduce((sum, [a, b, c]) => sum + (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6, 0);
/** Edges that do not have one face on either side. */
const open = ({ faces }: PolygonMesh) => {
  const edges = new Map<string, number>();
  for (const face of faces) face.forEach((a, i) => { const b = face[(i + 1) % face.length], key = Math.min(a, b) + '/' + Math.max(a, b); edges.set(key, (edges.get(key) ?? 0) + (a < b ? 1 : -1)); });
  return [...edges.values()].filter(n => n).length;
};
const box = (size: Vec3 = [1, 1, 1], position: Vec3 = [0, 0, 0]) => placeMesh(roundMesh('box'), { scale: size, position });

describe('shapes', () => {
  it('are closed and look outwards', () => {
    const shapes: [string, PolygonMesh, number][] = [
      ['box', box([2, 3, 4]), 24], ['cylinder', roundMesh('cylinder', 64), Math.PI / 4], ['cone', roundMesh('cone', 64), Math.PI / 12], ['sphere', roundMesh('sphere', 48), Math.PI / 6],
      ['extrude', extrudeShape([[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]], 2), 6],
      // Written the other way round it is the same solid.
      ['extrude back', extrudeShape([[0, 2], [1, 2], [1, 1], [2, 1], [2, 0], [0, 0]], 2), 6],
      ['lathe', revolveShape([[0, 0], [1, 0], [1, 2], [0, 2]], 64), Math.PI * 2],
      ['tube', tubeShape([[0, 0, 0], [0, 3, 0]], .5, { sides: 48 }), Math.PI * .75],
    ];
    for (const [name, mesh, size] of shapes) {
      expect(open(mesh), name).toBe(0);
      expect(Math.abs(volume(mesh) / size - 1), name).toBeLessThan(.02);
    }
    expect(open(tubeShape([[1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1]], .2, { closed: true }))).toBe(0);
  });

  it('are added, cut and intersected with the volume that is left', () => {
    const a = box([2, 2, 2]), b = box([2, 2, 2], [1, 1, 1]);
    for (const [how, size] of [['union', 15], ['subtract', 7], ['intersect', 1]] as const) {
      const mesh = booleanMesh(a, b, how);
      expect(volume(mesh), how).toBeCloseTo(size, 6);
      expect(open(mesh), how).toBe(0);
    }
    expect(() => booleanMesh(a, box([1, 1, 1], [9, 0, 0]), 'intersect')).toThrow(/do not meet/);
    expect(() => booleanMesh(box(), a, 'subtract')).toThrow(/Nothing is left/);
  });

  it('stay closed when a cut ends flush with a face, or only touches it', () => {
    const wall = box([4, 3, 1]);
    const door = booleanMesh(wall, box([1, 2, 1], [0, -.5, 0]), 'subtract');
    expect(volume(door)).toBeCloseTo(10, 6);
    expect(open(door)).toBe(0);
    const beside = booleanMesh(wall, box([1, 1, 1], [0, 0, 1]), 'subtract');
    expect(volume(beside)).toBeCloseTo(12, 6);
    const stacked = booleanMesh(wall, box([4, 1, 1], [0, 2, 0]), 'union');
    expect(volume(stacked)).toBeCloseTo(16, 6);
    expect(open(stacked)).toBe(0);
  });

  it('keep every shape whole when they are only joined', () => {
    const mesh = joinMeshes([box(), box([1, 1, 1], [5, 0, 0])]);
    expect(volume(mesh)).toBeCloseTo(2, 9);
    expect(mesh.vertices).toHaveLength(16);
  });
});

it('cuts one object with others where they stand in the world', () => {
  const block = makeNode('box', 'block', { name: 'Block', position: [10, 2, 0], scale: [2, 2, 2], rotation: [0, 90, 0], color: '#112233' });
  const hole = makeNode('cylinder', 'hole', { position: [10, 2, 0], scale: [1, 4, 1] });
  const fields = combineNodes([block, hole], 'subtract');
  // In the object's own space, where the block is one unit each way.
  expect(volume(fields.mesh!)).toBeCloseTo(1 - Math.PI / 16, 2);
  expect(fields).toMatchObject({ kind: 'mesh', smooth: 35 });
  expect(fields).not.toHaveProperty('color');
  expect(() => combineNodes([block], 'union')).toThrow(/two or more/);
  expect(() => combineNodes([block, makeNode('fox', 'fox')], 'union')).toThrow(/cannot be combined/);
});

describe('objects from written parts', () => {
  const size = (...parts: ModelPart[]) => volume(modelFromParts(parts).mesh!);
  it('repeats, mirrors and cuts', () => {
    expect(size({ shape: 'box', repeat: { count: 4, offset: [2, 0, 0] } })).toBeCloseTo(4, 6);
    expect(size({ shape: 'box', position: [2, 0, 0], mirror: 'x' })).toBeCloseTo(2, 6);
    expect(size({ shape: 'box', size: [4, 1, 4] }, { shape: 'box', position: [1, 0, 1], repeat: { count: 4, turn: [0, 90, 0] }, operation: 'subtract' })).toBeCloseTo(12, 5);
  });
  it('smooths round shapes and takes modifiers', () => {
    expect(modelFromParts([{ shape: 'sphere' }]).smooth).toBe(35);
    expect(modelFromParts([{ shape: 'box' }]).smooth).toBeUndefined();
    expect(modelFromParts([{ shape: 'box' }], [{ kind: 'subdivision' }]).modifiers!.items).toHaveLength(1);
  });
  it('names the part that is wrong', () => {
    expect(() => modelFromParts([])).toThrow(/1 to 128/);
    expect(() => modelFromParts([{ shape: 'box' }, { shape: 'box', colour: 'red' } as unknown as ModelPart])).toThrow(/^Part 2 \(box\).*colour/);
    expect(() => modelFromParts([{ shape: 'box', operation: 'subtract' }])).toThrow(/nothing before it/);
    expect(() => modelFromParts([{ shape: 'box' }], [{ kind: 'melt' as never }])).toThrow(/no melt/);
  });
});
