/**
 * What the SDK takes from three.js past its documented names, held against the copy apps are given:
 * the still bodies of a level, the poses and the instanced draws read a quaternion's own fields.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Game } from '../src/game';
import { samplePose, type PoseKey } from '../src/model';
import { createProject, makeNode } from '../src/project';
import type { Turn } from '../src/turn';
// @ts-expect-error the copy the container serves to apps has no types
import * as vendored from '../../container/dist/runtime/vendor/three.js';

afterEach(() => { vi.restoreAllMocks(); });

/** How often `run` calls a comparison of three's, or reads a quaternion through its accessors. */
function calls(run: () => void) {
  const asked = [vi.spyOn(THREE.Vector3.prototype, 'equals'), vi.spyOn(THREE.Quaternion.prototype, 'equals'),
    ...(['x', 'y', 'z', 'w'] as const).map((name) => vi.spyOn(THREE.Quaternion.prototype, name, 'get'))];
  run();
  const count = asked.reduce((sum, spy) => sum + spy.mock.calls.length, 0);
  vi.restoreAllMocks();
  return count;
}

describe.each([['the package', THREE], ['the copy apps are given', vendored as typeof THREE]])('three.js, %s', (_, three) => {
  it('is the version these fields were read from', () => {
    expect(three.REVISION).toBe('170');
  });

  it('keeps the numbers of a quaternion in _x, _y, _z and _w, whatever set them', () => {
    const q = new three.Quaternion(.1, .2, .3, .4) as Turn;
    const same = () => expect([q._x, q._y, q._z, q._w]).toEqual([q.x, q.y, q.z, q.w]);
    same();
    q.x = .5; q.y = .6; q.z = .7; q.w = .8;
    expect([q._x, q._y, q._z, q._w]).toEqual([.5, .6, .7, .8]);
    q.set(1, 2, 3, 4).normalize(); same();
    q.setFromEuler(new three.Euler(.3, -.7, 1.1)); same();
    q.slerp(new three.Quaternion(0, 1, 0, 0), .25); same();
    const object = new three.Object3D();
    object.rotation.set(.4, .5, .6);
    q.copy(object.quaternion); same();
    expect(q._x).not.toBe(0);
  });

  it('has the hooks of an object and a material on their prototypes', () => {
    const mesh = new three.Mesh(new three.BufferGeometry(), new three.MeshStandardMaterial());
    expect(mesh.onBeforeRender).toBe(three.Object3D.prototype.onBeforeRender);
    expect(mesh.onAfterRender).toBe(three.Object3D.prototype.onAfterRender);
    expect(mesh.material.onBeforeCompile).toBe(three.Material.prototype.onBeforeCompile);
    expect(typeof mesh.onBeforeRender).toBe('function');
  });
});

it('asks a still body whether it moved without a call, and sees a move and a turn', () => {
  const nodes = Array.from({ length: 200 }, (_, i) => makeNode('box', `wall${i}`, { position: [i * 6, 0, 0], scale: [4, 1, 1], body: { type: 'static' } }));
  // One that never rests, so that every tick looks at them all.
  nodes.push(makeNode('box', 'lift', { position: [0, 50, 0], body: { type: 'kinematic', velocity: [0, 1, 0] } }));
  const game = new Game({ ...createProject(), nodes, physics: { gravity: 0, floor: null, broadPhase: 'tree', tickRate: 60 } });
  const tick = (count = 1) => { for (let i = 0; i < count; i++) game.step(1 / 60); };
  const above = () => game.physics.overlapSphere([42, 1.7, 0], .1);
  tick(3);
  expect(calls(() => tick(10)) / 10).toBeLessThan(200);
  expect(above()).toEqual([]);
  const wall = game.objects.get('wall7')!;
  wall.quaternion.set(0, 0, Math.SQRT1_2, Math.SQRT1_2);
  tick();
  expect(above()).toEqual(['wall7']);
  wall.quaternion.identity();
  tick();
  expect(above()).toEqual([]);
  wall.position.y = 1.5;
  tick();
  expect(above()).toEqual(['wall7']);
  game.dispose();
});

it('works the rotation of a key out once, and again when the key is edited in place', () => {
  const keys: PoseKey[] = [{ bone: 0, time: 0, rotation: [0, 0, 0] }, { bone: 0, time: 1, rotation: [0, 0, 90] }];
  const worked = vi.spyOn(THREE.Quaternion.prototype, 'setFromEuler');
  const first = samplePose(keys, .5);
  for (let i = 0; i < 20; i++) expect(samplePose(keys, .5)).toEqual(first);
  expect(worked).toHaveBeenCalledTimes(2);
  keys[1].rotation[2] = 60;
  expect(samplePose(keys, 1)[0][3]).toBeCloseTo(.5);
  expect(worked).toHaveBeenCalledTimes(3);
  // A sample between two keys leaves both as they were.
  expect(samplePose(keys, 0)[0]).toEqual([0, 0, 0, 0, 1]);
});
