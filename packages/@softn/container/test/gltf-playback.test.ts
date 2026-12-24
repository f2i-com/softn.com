import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GltfPlayback } from '../src/gltf-playback';
import { ThreeWorkerHost } from '../src/three-worker-host';

// Keep the skeleton, animation mixer, vertex skinning and cloning real. A
// single vertex receives its full weight from the second of two joints.
function rig() {
  const root = new THREE.Group();
  const base = new THREE.Bone();
  base.name = 'base';
  const tip = new THREE.Bone();
  tip.name = 'tip';
  tip.position.y = 1;
  tip.rotation.x = 0.4;
  base.add(tip);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 2, 0], 3));
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([1, 0, 0, 0], 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0], 4));
  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial());
  root.add(base, mesh);
  root.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton([base, tip]));
  root.animations = [new THREE.AnimationClip('slide', 1, [
    new THREE.VectorKeyframeTrack('base.position', [0, 1], [0, 0, 0, 4, 0, 0]),
  ])];
  return { root, mesh, tip };
}

function skin(root: THREE.Object3D) {
  return root.getObjectByProperty('isSkinnedMesh', true) as THREE.SkinnedMesh;
}

function vertex(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  return skin(root).getVertexPosition(0, new THREE.Vector3());
}

describe('GltfPlayback', () => {
  it('keeps translated skins visible outside their cached bounds and restores ordinary culling', () => {
    const { root } = rig();
    const playback = new GltfPlayback();
    const instance = playback.instantiate(THREE,root);
    expect(skin(instance).frustumCulled).toBe(true);
    playback.sample(-1,0,[[0,0,0,0,1,25,0,0,1,1,1]]);
    expect(vertex(instance).x).toBeCloseTo(25);
    expect(skin(instance).frustumCulled).toBe(false);
    playback.sample(-1,0,[]);
    expect(vertex(instance).x).toBeCloseTo(0);
    expect(skin(instance).frustumCulled).toBe(true);
  });

  it('shares immutable assets but binds each cloned skin to its own bones and timeline', () => {
    const { root, mesh } = rig();
    const first = new GltfPlayback();
    const second = new GltfPlayback();
    first.sample(0, .1, []);
    first.sample(0, .75, []); // The latest frame wins even before loading finishes.
    const a = first.instantiate(THREE, root);
    const b = second.instantiate(THREE, root);
    expect(skin(a).geometry).toBe(mesh.geometry);
    expect(skin(a).material).toBe(mesh.material);
    expect(skin(a).skeleton).not.toBe(skin(b).skeleton);
    expect(skin(a).skeleton.bones[1]).toBe(a.getObjectByName('tip'));
    expect(skin(b).skeleton.bones[1]).not.toBe(skin(a).skeleton.bones[1]);
    expect(vertex(a).x).toBeCloseTo(3);
    second.sample(0, .25, []);
    expect(vertex(b).x).toBeCloseTo(1);
    first.sample(0, 100, []);
    expect(vertex(a).x).toBeCloseTo(4);
    first.sample(0, .5, []);
    expect(vertex(a).x).toBeCloseTo(2);
    expect(vertex(b).x).toBeCloseTo(1);
    expect(vertex(root).x).toBeCloseTo(0);
  });

  it('restores the bind orientation before applying each local offset and when switching clips', () => {
    const { root, tip } = rig();
    const playback = new GltfPlayback();
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
    const offset = [1, ...turn.toArray()];
    playback.sample(-1, 0, [offset]);
    const model = playback.instantiate(THREE, root);
    const joint = skin(model).skeleton.bones[1];
    const expected = tip.quaternion.clone().multiply(turn);
    expect(joint.quaternion.angleTo(expected)).toBeCloseTo(0);
    playback.sample(-1, 0, [offset]);
    expect(joint.quaternion.angleTo(expected)).toBeCloseTo(0);
    playback.sample(0, .5, []);
    expect(joint.quaternion.angleTo(tip.quaternion)).toBeCloseTo(0);
    expect(vertex(model).x).toBeCloseTo(2);
    playback.sample(-1, 0, []);
    expect(vertex(model).x).toBeCloseTo(0);
    expect(joint.quaternion.angleTo(tip.quaternion)).toBeCloseTo(0);
  });

  it('adds translation and multiplies scale against bind transforms without accumulating offsets', () => {
    const { root, tip } = rig();
    tip.scale.set(2, 1, 1);
    const playback = new GltfPlayback();
    const sample = [1, 0, 0, 0, 1, 2, 3, -1, 2, .5, 1];
    playback.sample(-1, 0, [sample]);
    const model = playback.instantiate(THREE, root);
    const joint = skin(model).skeleton.bones[1];
    playback.sample(-1, 1, [sample]);
    expect(joint.position.toArray()).toEqual([2, 4, -1]);
    expect(joint.scale.toArray()).toEqual([4, .5, 1]);
    playback.sample(-1, 2, [[...sample.slice(0, 10), Infinity]]);
    expect(joint.scale.toArray()).toEqual([4, .5, 1]);
    playback.sample(-1, 3, [[1,0,0,0,1]]);
    expect(joint.position.toArray()).toEqual([0, 1, 0]);
    expect(joint.scale.toArray()).toEqual([2, 1, 1]);
    playback.sample(-1, 4, [sample]);
    playback.sample(0, .25, []);
    expect(joint.scale.toArray()).toEqual([2, 1, 1]);
    expect(joint.position.toArray()).toEqual([0, 1, 0]);
  });

  it('ignores malformed samples as a unit without disturbing the last valid animation', () => {
    const playback = new GltfPlayback();
    const model = playback.instantiate(THREE, rig().root);
    playback.sample(0, .5, []);
    const good = [0, 0, 0, 0, 1];
    for (const [index, time, pose] of [
      ['0', .2, []], [-2, 0, []], [0.5, 1, []], [0, NaN, []], [0, -1, []],
      [0, Infinity, []], [-1, 0, 'bad'], [-1, 0, [null]], [-1, 0, [[1, 2]]],
      [-1, 0, [good, [1, NaN, 0, 0, 1]]], [-1, 0, [[256, 0, 0, 0, 1]]],
      [-1, 0, [[0.5, 0, 0, 0, 1]]], [-1, 0, [[1, 0, 2, 0, 1]]],
      [-1, 0, Array(257).fill(good)],
    ]) {
      playback.sample(index, time, pose);
      expect(vertex(model).x).toBeCloseTo(2);
    }
  });
});

// Drive the renderer protocol without a GPU or network. Only the renderer
// and the loader's asynchronous return are substituted for these checks.
function worker() {
  const host = new ThreeWorkerHost();
  const { root, mesh } = rig();
  const entry = {
    renderer: { render: vi.fn(), dispose: vi.fn() }, canvas: {},
    objects: new Map<number, THREE.Object3D>(), geometries: new Map(),
    materials: new Map(), textures: new Map(), resourceBytes: new Map(),
  };
  let complete!: () => void;
  class GLTFLoader {
    parse(_data: ArrayBuffer, _base: string, done: (model: object) => void) {
      complete = () => done({ scene: root, animations: root.animations });
    }
  }
  Object.assign(host, { THREE, gltfModulePromise: Promise.resolve({ GLTFLoader }), renderers: new Map([[1, entry]]) });
  const getArchiveBytes = vi.fn(() => new Uint8Array([0x67, 0x6c, 0x54, 0x46]));
  const onAsyncDirty = vi.fn();
  const frame = (...ops: unknown[][]) => host.frame(1, ops, '', { getArchiveBytes, onAsyncDirty });
  const load = (id: number, src = 'rig.glb') => ['obj', id, 'GLTF', { src, castShadow: true }];
  const ready = async () => {
    await Promise.resolve();
    complete();
    await new Promise(resolve => setTimeout(resolve, 0));
  };
  const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  return { host, mesh, entry, getArchiveBytes, onAsyncDirty, frame, load, ready, pause };
}

describe('worker glTF animation lifecycle', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('prepares a predicted model without drawing and reuses it on arrival', async () => {
    const { host, entry, frame, ready, getArchiveBytes, onAsyncDirty } = worker();
    frame(['preload', '../outside'], ['preload', 'rig'], ['preload', 'rig']);
    expect(getArchiveBytes).toHaveBeenCalledExactlyOnceWith('models/rig.gltf', 1024 * 1024);
    await ready();
    expect(entry.objects.size).toBe(0);
    expect(onAsyncDirty).not.toHaveBeenCalled();
    frame(['obj', 3, 'GLTF', { src: 'models/rig.gltf' }]);
    await Promise.resolve();
    expect(entry.objects.get(3)!.children).toHaveLength(1);
    expect(getArchiveBytes).toHaveBeenCalledOnce();
    host.disposeAll();
  });

  it('bounds speculative templates, allowing normal loads above the budget', () => {
    const { host, frame, getArchiveBytes } = worker();
    getArchiveBytes.mockReturnValueOnce(new Uint8Array(1024 * 1024 + 1));
    frame(['preload', 'large'], ...['a','b','c','d','e'].map(id => ['preload', id]));
    expect(getArchiveBytes).toHaveBeenCalledTimes(5);
    frame(['obj', 1, 'GLTF', { src: 'models/large.gltf' }]);
    expect(getArchiveBytes).toHaveBeenCalledTimes(6);
    host.disposeAll();
  });

  it('samples independently while loading and releases each skeleton without disposing live shared assets', async () => {
    const { host, mesh, entry, frame, load, ready, pause, getArchiveBytes, onAsyncDirty } = worker();
    const geometry = vi.spyOn(mesh.geometry, 'dispose');
    const material = vi.spyOn(mesh.material, 'dispose');
    frame(['obj', 1, 'Scene', {}], ['obj', 2, 'PerspectiveCamera', {}], load(3), load(4),
      ['ga', 3, 0, .25, []], ['ga', 4, 0, .75, []], ['ch', 1, [3, 4]], ['render', 1, 2]);
    const a = entry.objects.get(3)!;
    const b = entry.objects.get(4)!;
    expect(a.children).toHaveLength(0);
    await ready();
    expect(getArchiveBytes).toHaveBeenCalledOnce();
    await pause(60);
    expect(onAsyncDirty).toHaveBeenCalledOnce(); // Both clones resolved before one redraw.
    expect(vertex(a).x).toBeCloseTo(1);
    expect(vertex(b).x).toBeCloseTo(3);
    expect(skin(a).castShadow).toBe(true);
    for (const holder of [a, b]) skin(holder).skeleton.computeBoneTexture();
    frame(['del', 'obj', 3]);
    expect(skin(a).skeleton.boneTexture).toBeNull();
    expect(skin(b).skeleton.boneTexture).toBeTruthy();
    frame(['ga', 4, 0, .5, []]);
    expect(vertex(b).x).toBeCloseTo(2);
    host.disposeRenderer(1);
    expect(skin(b).skeleton.boneTexture).toBeNull();
    expect(geometry).not.toHaveBeenCalled();
    expect(material).not.toHaveBeenCalled();
    host.disposeAll();
    await Promise.resolve();
    expect(geometry).toHaveBeenCalledOnce();
    expect(material).toHaveBeenCalledOnce();
  });

  it('draws once for all the models that arrive together, and leaves them to the next frame of a running game', async () => {
    const { host, entry, frame, load, ready: loaded, onAsyncDirty } = worker(), draws = entry.renderer.render;
    // By a clock of its own: on a busy computer three models took longer than the 30 ms that count as together.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const pause = (ms: number) => vi.advanceTimersByTimeAsync(ms), ready = () => Promise.all([loaded(), pause(0)]);
    Object.assign(entry, { canvasId: 1, canvas: { width: 8, height: 8, transferToImageBitmap: () => ({ close() {} }) } });
    Object.assign(entry.renderer, { getContext: () => ({}) });
    const picture = () => { frame(['render', 1, 2]); host.takeDirtyFrames(); };
    frame(['obj', 1, 'Scene', {}], ['obj', 2, 'PerspectiveCamera', {}]);
    picture();
    // Nobody asks for another picture of a scene that stands still.
    for (const id of [3, 4, 5]) { frame(load(id, id + '.glb')); await ready(); }
    expect(draws).toHaveBeenCalledTimes(1);
    await pause(60);
    expect(draws).toHaveBeenCalledTimes(2);
    expect(onAsyncDirty).toHaveBeenCalledOnce();
    // A game draws frame after frame.
    host.takeDirtyFrames();
    picture();
    for (const id of [6, 7, 8]) { frame(load(id, id + '.glb')); await ready(); }
    await pause(60);
    expect(draws).toHaveBeenCalledTimes(3);
    picture();
    expect(draws).toHaveBeenCalledTimes(4);
    expect(entry.objects.get(8)!.children).toHaveLength(1);
    // One that stops there still shows what comes after its last picture.
    frame(load(9, '9.glb'));
    await ready();
    await pause(1100);
    expect(draws).toHaveBeenCalledTimes(5);
    host.disposeAll();
  });

  it('drops an asynchronous load after the renderer was disposed', async () => {
    const { host, mesh, entry, frame, load, ready, onAsyncDirty } = worker();
    const geometry = vi.spyOn(mesh.geometry, 'dispose');
    frame(load(1), ['ga', 1, 0, .25, []]);
    const holder = entry.objects.get(1)!;
    host.disposeAll();
    await ready();
    expect(holder.children).toHaveLength(0);
    expect(onAsyncDirty).not.toHaveBeenCalled();
    expect(geometry).toHaveBeenCalledOnce();
  });

  it('does not attach a late model to a deleted holder when the numeric ID is reused', async () => {
    const { host, entry, frame, load, ready } = worker();
    frame(load(1));
    const old = entry.objects.get(1)!;
    frame(['del', 'obj', 1], load(1));
    await ready();
    expect(old.children).toHaveLength(0);
    expect(entry.objects.get(1)!.children).toHaveLength(1);
    host.disposeAll();
  });
});
