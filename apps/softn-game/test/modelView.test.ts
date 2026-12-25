// @vitest-environment jsdom
import { expect, it } from 'vitest';
import * as THREE from 'three';
import { densestOfFar, lieOnTopOfEachOther, modelParts, sideBySide } from '../src/ModelView';

const box = (name: string, at: [number, number, number], size = 1, detail = 1) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(size, size, size, detail, detail, detail));
  mesh.name = name;
  mesh.position.set(...at);
  return mesh;
};
const file = (...parts: THREE.Object3D[]) => {
  const scene = new THREE.Group(), group = new THREE.Group();
  // As Blender writes them: one turned and scaled group around everything.
  group.rotation.set(-Math.PI / 2, 0, 0);
  group.scale.setScalar(2);
  group.add(...parts);
  scene.add(group);
  return modelParts(scene);
};

it('finds the parts of a file under the group around them, and leaves out what has nothing to show', () => {
  expect(file(box('hull', [0, 0, 0]), new THREE.Object3D(), box('blades', [0, 0, 1])).map(one => one.part.name)).toEqual(['hull', 'blades']);
});

it('puts models that a file keeps in one place beside each other, on the ground and apart', () => {
  const parts = file(box('a', [0, 0, 0], 1), box('b', [0, 0, 0], 3), box('c', [.1, 0, 0], 2), box('d', [0, 0, 0], 1));
  expect(lieOnTopOfEachOther(parts)).toBe(true);
  sideBySide(parts);
  parts[0].part.parent!.updateWorldMatrix(true, true);
  const boxes = parts.map(one => new THREE.Box3().setFromObject(one.part));
  for (const [i, one] of boxes.entries()) {
    expect(one.min.y).toBeCloseTo(0);
    for (const other of boxes.slice(i + 1)) expect(one.intersectsBox(other)).toBe(false);
  }
});

it('leaves a model whose parts belong together as it is', () => {
  const car = file(box('body', [0, 0, 0], 2), box('wheel', [3, 0, 0]), box('wheel', [-3, 0, 0]), box('lamp', [0, 3, 0]));
  expect(lieOnTopOfEachOther(car)).toBe(false);
  expect(densestOfFar(car)).toBe(-1);
});

it('starts with the richest part of a world whose parts are far apart', () => {
  const world = file(box('hut', [0, 0, 0], 4), box('rotor', [500, 0, 0], 2, 12), box('stone', [0, 900, 0], .5), box('wall', [-700, 100, 0], 6, 2));
  expect(world[densestOfFar(world)].part.name).toBe('rotor');
});
