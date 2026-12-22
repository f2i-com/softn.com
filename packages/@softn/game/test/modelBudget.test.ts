import { expect, it } from 'vitest';
import { createProject, createShader, makeNode, maxProjectModelBytes, projectModelBytes, validateProject,
  type GameNode, type GamePrefab } from '../src';

const asset = (id: string, size: number): GameNode => makeNode('gltf', id,
  { model: { source: id.padEnd(size, 'x'), bones: [], clips: [], size: [1, 1, 1] } });
const prefab = (id: string, ...nodes: GameNode[]): GamePrefab => ({ id, name: id, nodes });

it('counts the models and textures of the scene and its prefabs together', () => {
  const texture = 'data:image/png;base64,' + 'A'.repeat(4000);
  const painted = makeNode('box', 'painted', { shader: { ...createShader('Program'),
    program: { vertex: '', fragment: 'void main() {}', uniforms: {}, texture: { rgba: texture, width: 1, height: 1 } } } });
  const project = { ...createProject(), nodes: [asset('hero', 1000)] };
  expect(projectModelBytes(project)).toBe(1000);
  expect(projectModelBytes({ ...project, prefabs: [prefab('a', asset('tree', 500)), prefab('b', asset('rock', 200), painted)] }))
    .toBe(1700 + texture.length);
});

it('counts a prefab once however often it is placed', () => {
  const hero = asset('hero', 1000);
  const project = { ...createProject(), nodes: [hero, { ...hero, id: 'copy' }] };
  const scene = projectModelBytes(project);
  expect(projectModelBytes({ ...project, prefabs: [prefab('a', hero)] })).toBe(scene);
});

it('still opens a project whose prefabs are over the budget', () => {
  const size = maxProjectModelBytes / 2;
  const project = { ...createProject(), prefabs: ['a', 'b', 'c'].map(id => prefab(id, asset(id, size))) };
  expect(projectModelBytes(project)).toBe(3 * size);
  expect(() => validateProject(project)).not.toThrow();
});
