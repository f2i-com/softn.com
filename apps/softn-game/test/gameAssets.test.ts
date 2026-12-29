import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createGrove, createPrefab, makeNode, type GameNode, type GameProject, type ModelAsset } from '@softn/game';
import { gameFiles, gameObjects, hasAssets, lookOf, ownObject, sameLook } from '../src/gameAssets';
import { inTurn, portraits, standBack, uprightPixels } from '../src/portraits';
import { scene } from './editorHarness';

const model = (source: string) => ({ source, size: [1, 1, 1], center: [0, 0, 0], bones: [], clips: [] }) as unknown as ModelAsset;
const node = (id: string, name: string, fields: Partial<GameNode> = {}) => ({ ...makeNode('box', id, { name }), ...fields });
const listed = (project: GameProject) => gameObjects(project).map(({ name, count }) => name + (count > 1 ? ' x' + count : ''));

describe('what a game is made of', () => {
  it('lists each thing of the scene once, the player first', () => {
    expect(listed(createGrove())).toEqual(['Fox', 'Floating island', 'Torii gate', 'Red maple', 'Golden maple', 'Stone lantern x2', 'Coin x5']);
  });

  it('takes the same model for one thing, whatever its copies are called', () => {
    const project = scene('Quay', [node('floor', 'Floor'), node('a', 'Yard / Salt house 1', { kind: 'gltf', model: model('house') }),
      node('b', 'Warehouse', { kind: 'gltf', model: model('house') }), node('c', 'Mill 7', { kind: 'gltf', model: model('mill') })]);
    // Simple shapes come after what somebody made. The number stays on a thing that is there once.
    expect(listed(project)).toEqual(['Salt house x2', 'Mill 7', 'Floor']);
  });

  it('keeps what is attached to a thing with it', () => {
    const project = scene('Chef', [node('chef', 'Chef'), node('hat', 'Hat', { attach: 'chef' }), node('feather', 'Feather', { attach: 'hat' }), node('lost', 'Lost', { attach: 'gone' })]);
    expect(listed(project)).toEqual(['Chef', 'Lost']);
    expect(gameObjects(project)[0].nodes.map(n => n.id)).toEqual(['chef', 'hat', 'feather']);
  });

  it('shows a prefab as one thing, also when it stands nowhere yet', () => {
    const post = node('post', 'Post'), lamp = node('lamp', 'Lamp', { position: [0, 2, 0] });
    const project = { ...scene('Street', [{ ...post, prefab: { template: 'p1', source: 'post', instance: 'post' } }, { ...lamp, prefab: { template: 'p1', source: 'lamp', instance: 'post' } }]),
      prefabs: [createPrefab('Street lamp', [post, lamp], 'p1'), createPrefab('Bench', [node('bench', 'Bench')], 'p2')] };
    expect(gameObjects(project).map(({ name, count, nodes }) => [name, count, nodes.length])).toEqual([['Street lamp', 1, 2], ['Bench', 0, 1]]);
    expect(ownObject(project, 'own:prefab p2')?.prefab?.name).toBe('Bench');
    expect(ownObject(project, 'own:object gone')).toBeUndefined();
  });

  it('finds the files of a game whose scripts build it, and leaves out the shapes that only hold a material', () => {
    const shader = { vertex: 'void main() {}', fragment: 'void main() {}' } as unknown as GameNode['shader'];
    const files = { 'main.js': '', 'models/world.glb': new Uint8Array(1), 'art/b10.png': new Uint8Array(1), 'art/b9.png': new Uint8Array(1),
      'art/a.svg': '<svg/>', 'sound/step.mp3': new Uint8Array(1), 'land.bin': new Uint8Array(1) };
    const project = { ...scene('Town', [node('people', 'People', { shader }), node('crate', 'Crate')]), files };
    expect(gameFiles(project)).toEqual({ models: ['models/world.glb'], pictures: ['art/b9.png', 'art/b10.png', 'art/a.svg'], sounds: ['sound/step.mp3'] });
    expect(listed(project)).toEqual(['Crate']);
    // The same shape in a game without scripts is something to see.
    expect(listed({ ...project, files: undefined })).toEqual(['People', 'Crate']);
  });

  it('knows an empty game', () => {
    expect(hasAssets(scene('New', []))).toBe(false);
    expect(hasAssets({ ...scene('New', []), files: { 'main.js': '' } })).toBe(false);
    expect(hasAssets({ ...scene('New', []), files: { 'a.png': new Uint8Array(1) } })).toBe(true);
  });

  it('draws again for a new look, and not for a new place', () => {
    const [first, hat] = [node('a', 'Chef'), node('b', 'Hat')], look = lookOf([first, hat]);
    expect(sameLook(look, lookOf([{ ...first, position: [5, 0, 0], rotation: [0, 90, 0], name: 'Cook' }, hat]))).toBe(true);
    expect(sameLook(look, lookOf([{ ...first, color: '#ff0000' }, hat]))).toBe(false);
    expect(sameLook(look, lookOf([first, { ...hat, position: [0, 1, 0] }]))).toBe(false);
    expect(sameLook(undefined, look)).toBe(false);
  });
});

describe('the pictures of single objects', () => {
  it('stands where all of a thing is in the picture, and as near as that allows', () => {
    const corner = new THREE.Vector3();
    for (const [size, aspect] of [[[1, 1, 1], 1.25], [[40, .1, 2], 1.25], [[.02, 6, .02], 1.25], [[300, 20, 300], .8]] as const) {
      const camera = new THREE.PerspectiveCamera(26, aspect), box = new THREE.Box3(new THREE.Vector3(7, -3, 2), new THREE.Vector3(7 + size[0], -3 + size[1], 2 + size[2]));
      standBack(camera, box, new THREE.Vector3(.57, .4, 1));
      camera.updateMatrixWorld();
      let widest = 0;
      for (let i = 0; i < 8; i++) {
        corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(camera);
        widest = Math.max(widest, Math.abs(corner.x), Math.abs(corner.y));
        expect(Math.abs(corner.z), size.join()).toBeLessThan(1);
      }
      expect(widest, size.join()).toBeLessThan(1);
      expect(widest, size.join()).toBeGreaterThan(.8);
    }
  });

  it('turns the drawing the right way up and takes the black out of its edges', () => {
    // One column: the lower pixel comes first, and is half covered.
    const pixels = uprightPixels(new Uint8Array([100, 50, 0, 128, 10, 20, 30, 255]), 1, 2);
    expect([...pixels]).toEqual([10, 20, 30, 255, 199, 100, 0, 128]);
    expect([...uprightPixels(new Uint8Array([9, 9, 9, 0]), 1, 1)]).toEqual([0, 0, 0, 0]);
  });

  it('leaves the scene as it was, and keeps no picture of a card that was lost or that has nothing on it', async () => {
    const seen: THREE.Object3D[][] = [], scene = new THREE.Scene(), box = new THREE.Mesh(new THREE.BoxGeometry()), other = new THREE.Mesh(new THREE.BoxGeometry());
    scene.add(other, box);
    box.visible = false;
    const card = { getRenderTarget: () => null, setRenderTarget() {}, getClearColor: (c: THREE.Color) => c, getClearAlpha: () => 1, setClearColor() {}, clear() {},
      render: (studio: THREE.Scene) => { expect(box.visible).toBe(true); seen.push([...studio.children]); }, readRenderTargetPixelsAsync: async () => {} };
    const painter = portraits(card as unknown as THREE.WebGLRenderer, 0);
    expect(await painter.draw([box], 4, 4)).toBe('');
    expect(seen[0]).toContain(box);
    expect(seen[0]).not.toContain(other);
    expect([box.visible, box.parent, scene.children]).toEqual([false, scene, [other, box]]);
    expect(await painter.draw([new THREE.Group()], 4, 4)).toBe('');
    const started = painter.draw([box], 4, 4);
    painter.dispose();
    // Asked for again, of the view that comes next.
    expect(await started).toBeUndefined();
    expect(await painter.draw([box], 4, 4)).toBeUndefined();
  });

  it('draws one after another, asks again who was not ready, and forgets who is gone', async () => {
    const done: string[] = [];
    let running = 0, ready = false;
    const task = (name: string, able = () => true) => async () => {
      expect(++running).toBe(1);
      await new Promise(resolve => setTimeout(resolve, 2));
      running--;
      if (able()) done.push(name);
      return able();
    };
    inTurn(task('late', () => ready));
    inTurn(async () => { throw new Error('cannot be drawn'); });
    const cancel = inTurn(task('gone'));
    inTurn(task('second'));
    cancel();
    await expect.poll(() => done).toEqual(['second']);
    ready = true;
    await expect.poll(() => done, { timeout: 2000 }).toEqual(['second', 'late']);
  });
});
