import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { GameNode, Vec3 } from '@softn/game';
import { besideOthers, dropBy, freeSpot, groundOf, meet, rest, type Placed } from '../src/placement';

const flat = groundOf({});
const box = ([x, y, z]: Vec3, [w, h, d]: Vec3 = [1, 1, 1]) => new THREE.Box3(new THREE.Vector3(x - w / 2, y - h / 2, z - d / 2), new THREE.Vector3(x + w / 2, y + h / 2, z + d / 2));
function solid(id: string, position: Vec3, size: Vec3 = [1, 1, 1]) {
  const object = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  object.position.set(...position);
  object.userData.nodeId = id;
  object.updateMatrixWorld();
  return { object, placed: { id, kind: 'box', bounds: box(position, size) } as Placed };
}
const ray = (from: Vec3, to: Vec3) => new THREE.Raycaster(new THREE.Vector3(...from), new THREE.Vector3(...to).sub(new THREE.Vector3(...from)).normalize());
const cube = { position: [0, .5, 0] as Vec3, kind: 'box' as GameNode['kind'] };
/** A tree of three metres that stands at zero. */
const tree = box([0, 1.5, 0], [2, 3, 2]);

describe('dropping on what is under the pointer', () => {
  const { object } = solid('box', [0, .5, 0]);
  it('stands a tree on the top of a box and on the bare ground', () => {
    expect(rest([0, 0, 0], tree, meet(ray([0, 5, 5], [.2, 1, 0]), [object], flat)!, flat)).toEqual([.2, 1, 0]);
    expect(rest([0, 0, 0], tree, meet(ray([0, 5, 5], [3, 0, 1]), [object], flat)!, flat)).toEqual([3, 0, 1]);
    // Steps apply to where it stands and leave its height alone.
    expect(rest([0, 0, 0], tree, meet(ray([0, 5, 5], [.2, 1, 0]), [object], flat)!, flat, .5)).toEqual([0, 1, 0]);
  });
  it('leans on a wall and never sinks through the floor beside it', () => {
    const wall = meet(ray([0, 1, 5], [0, .2, .5]), [object], flat)!;
    expect(wall.id).toBe('box');
    expect(wall.normal.z).toBeCloseTo(1);
    // One metre deep in front of the wall, and the trunk on the ground.
    expect(rest([0, 0, 0], tree, wall, flat)).toEqual([0, 0, 1.5]);
    // A small box high on a wall stays where it was put.
    const tall = solid('wall', [0, 5, 0], [4, 10, 1]).object;
    const [, y, z] = rest([0, .5, 0], box([0, .5, 0]), meet(ray([0, 6, 5], [0, 6, 0]), [tall], flat)!, flat);
    expect([y, z]).toEqual([6, 1]);
  });
  it('stands on the hills of a landscape', () => {
    const hill = { solid: true, height: (x: number) => x / 10 };
    const [x, y] = rest([0, 0, 0], tree, meet(ray([4, 9, 0], [4, 0, 0]), [], hill)!, hill);
    expect(y).toBeCloseTo(x / 10, 2);
  });
});

describe('adding without a place', () => {
  it('finds room beside a box, also when the view looks at its side', () => {
    // The side of the first box at z = .5 is what the middle of the view shows.
    for (const aim of [[0, .3, .5], [0, 1, 0], [0, .1, .49], [.5, .45, .5]] as Vec3[]) {
      const made = [solid('a', [0, .5, 0])];
      for (let i = 0; i < 6; i++) {
        const at = freeSpot(cube, box(cube.position), new THREE.Vector3(...aim), made.map(m => m.placed), made.map(m => m.object), flat);
        const next = box(at).expandByScalar(-.06);
        for (const { placed } of made) expect(next.intersectsBox(placed.bounds), aim + ' #' + i + ' at ' + at + ' meets ' + placed.id).toBe(false);
        made.push(solid('n' + i, at));
      }
    }
  });
  it('drops onto the floor, out of the floor and onto what is below', () => {
    const { object } = solid('box', [0, .5, 0]);
    expect(dropBy(box([0, 4, 0]), [object], flat)).toBeCloseTo(-2.5);
    expect(dropBy(box([5, 4, 0]), [object], flat)).toBeCloseTo(-3.5);
    expect(dropBy(box([5, -.2, 0]), [object], flat)).toBeCloseTo(.7);
    // Half over the edge still rests on it.
    expect(dropBy(box([.7, 4, 0]), [object], flat)).toBeCloseTo(-2.5);
  });
  it('keeps objects apart when there is no view', () => {
    const nodes = [{ position: [0, 0, 0] as Vec3 }, { position: [1.2, 0, 0] as Vec3 }];
    expect(besideOthers([0, 0, 0], nodes)).toEqual([2.4, 0, 0]);
    expect(besideOthers([0, 3, 0], nodes)).toEqual([0, 3, 0]);
  });
});
