import { describe, expect, it, vi } from 'vitest';
import { Bone, BoxGeometry, MeshStandardMaterial, Skeleton, SkinnedMesh, Texture } from 'three';
import { Game } from '../src/game';
import { makeNode, createProject } from '../src/project';
import {
  animationTime, clipLength, createAnimation, disposeModel, samplePose, validateModel,
  type AnimationSettings, type ModelAsset, type PoseKey,
} from '../src/model';

const model: ModelAsset = {
  source: '{}', size: [2, 1, 1], center: [0, .5, 0],
  bones: ['Body', 'Wing'], clips: [{ name: 'Flutter', duration: 1.5 }],
};

describe('skeletal animation', () => {
  it('samples complete local transforms while retaining rotation-only compatibility', () => {
    const keys: PoseKey[] = [
      { bone: 0, time: 0, rotation: [0,0,0] },
      { bone: 0, time: 2, rotation: [0,0,90], translation: [2,1,-2], scale: [3, .5, 1] },
      { bone: 1, time: 0, rotation: [0,0,0] },
    ];
    const [first, second] = samplePose(keys, 1);
    expect(first.slice(5)).toEqual([1,.5,-1,2,.75,1]);
    expect(first[3]).toBeCloseTo(Math.sin(Math.PI / 8));
    expect(second).toEqual([1,0,0,0,1]);
    expect(samplePose(keys, 4)[0].slice(5)).toEqual([2,1,-2,3,.5,1]);
    expect(() => validateModel(model, { ...createAnimation(model), keys: [{ ...keys[0], scale: [Infinity,1,1] }] })).toThrow(/animation/);
  });

  it('switches clips via script and visual logic independently of saved settings, including restart', () => {
    const project = createProject();
    const data = { ...model, source: JSON.stringify({ asset: { version: '2.0' }, scenes: [{ nodes: [] }] }) };
    project.nodes.push(makeNode('gltf', 'wing', { model: data, animation: createAnimation(data) }));
    project.graph = { nodes: [
      { id: 'onP', kind: 'key', key: 'p', x: 0, y: 0, next: 'pause' },
      { id: 'pause', kind: 'animation', clip: 'pause', target: 'wing', x: 240, y: 0 },
    ] };
    const game = new Game(project);
    game.restart();
    game.step(.1);
    game.keys.add('p');
    game.step(.1);
    const paused = game.animationState('wing')!;
    expect(paused.playing).toBe(false);
    game.step(.1);
    expect(game.animationState('wing')!.time).toBe(paused.time);
    game.setAnimation('wing', { clip: -1, playing: true });
    game.step(.1);
    expect(game.animationState('wing')!.time).toBeCloseTo(.1);
    expect(game.animationState('wing')!.clip).toBe(-1);
    expect(project.nodes[0].animation).toEqual(createAnimation(model));
    expect(() => game.setAnimation('wing', { clip: 5 })).toThrow();
    game.restart();
    expect(game.animationState('wing')).toEqual(createAnimation(model));
    game.dispose();
  });
  it('starts a bundled clip or offers an empty authored timeline', () => {
    const bundled = createAnimation(model);
    expect(bundled).toMatchObject({ playing: true, clip: 0, loop: true });
    expect(clipLength(model, bundled)).toBe(1.5);
    const authored = createAnimation({ ...model, clips: [] });
    expect(authored).toMatchObject({ playing: false, clip: -1, keys: [] });
    expect(clipLength(model, authored)).toBe(authored.duration);
    expect(authored.keys).not.toBe(bundled.keys);
  });

  it('combines a scrub offset with playback speed and respects pause, loop and end time', () => {
    const a = { ...createAnimation(model), speed: 2, time: .25 };
    expect(animationTime(model, a, 1)).toBeCloseTo(.75);
    expect(animationTime(model, { ...a, loop: false }, 1)).toBe(1.5);
    expect(animationTime(model, { ...a, playing: false }, 5)).toBe(.25);
    expect(animationTime(model, { ...a, speed: 0 }, 3)).toBe(.25);
    expect(animationTime(model, { ...a, clip: -1, duration: 3 }, 1)).toBeCloseTo(2.25);
    const still = { ...model, clips: [{ name: 'Rest', duration: 0 }] };
    expect(animationTime(still, a, 4)).toBe(0);
  });

  it('samples independent, unsorted bone tracks with shortest-arc quaternion interpolation', () => {
    const keys: PoseKey[] = [
      { bone: 1, time: 2, rotation: [0, 0, -170] },
      { bone: 0, time: 0, rotation: [0, 0, 0] },
      { bone: 1, time: 0, rotation: [0, 0, 170] },
      { bone: 0, time: 2, rotation: [90, 0, 0] },
    ];
    const original = structuredClone(keys);
    const pose = samplePose(keys, 1);
    const wing = pose.find(([bone]) => bone === 1)!;
    const body = pose.find(([bone]) => bone === 0)!;
    expect(Math.abs(wing[3])).toBeCloseTo(1);
    expect(wing[4]).toBeCloseTo(0);
    expect(body[1]).toBeCloseTo(Math.sin(Math.PI / 8));
    expect(body[4]).toBeCloseTo(Math.cos(Math.PI / 8));
    expect(samplePose(keys, -1)).toEqual(samplePose(keys, 0));
    expect(samplePose(keys, 3)).toEqual(samplePose(keys, 2));
    expect(samplePose([], 0)).toEqual([]);
    expect(keys).toEqual(original);
  });

  it('preserves first-seen bone order and tied keyframes across live timeline edits', () => {
    const keys: PoseKey[] = [
      { bone: 7, time: 1, rotation: [0, 0, 90] },
      { bone: 1, time: 0, rotation: [0, 0, 0] },
      { bone: 7, time: 0, rotation: [0, 0, 0] },
      { bone: 7, time: 1, rotation: [0, 0, 180] },
    ];
    const midway = samplePose(keys, .5);
    expect(midway.map(sample => sample[0])).toEqual([7, 1]);
    // Interpolate towards the first key at a time, but use the last at the exact instant.
    expect(midway[0][3]).toBeCloseTo(Math.sin(Math.PI / 8));
    expect(samplePose(keys, 1)[0][3]).toBeCloseTo(1);
    keys[0].rotation[2] = 60;
    keys[0].time = .5;
    keys[1].bone = 4;
    const edited = samplePose(keys, .5);
    expect(edited.map(sample => sample[0])).toEqual([7, 4]);
    expect(edited[0][3]).toBeCloseTo(.5);
    expect(edited[1]).toEqual([4, 0, 0, 0, 1]);
    expect(midway[0][3]).toBeCloseTo(Math.sin(Math.PI / 8));
  });

  it('validates metadata, clip references, timeline limits and keyframes', () => {
    const settings = createAnimation(model);
    expect(() => validateModel(model, settings)).not.toThrow();
    for (const invalid of [
      { size: [-1, 0, 0] }, { center: [NaN, 1, 2] }, { source: 1 }, { bones: Array(257).fill('joint') },
      { clips: [{ name: 'bad', duration: Infinity }] }, { clips: [{ name: 'x'.repeat(129), duration: 1 }] },
    ]) expect(() => validateModel({ ...model, ...invalid } as ModelAsset)).toThrow(/glTF/);
    const key: PoseKey = { bone: 1, rotation: [20, 40, 60], time: 1 };
    expect(() => validateModel(model, { ...settings, clip: -1, keys: [key] })).not.toThrow();
    for (const invalid of [
      { clip: 1 }, { clip: -.5 }, { duration: 0 }, { speed: 9 }, { playing: 1 }, { time: -1 },
      { keys: [{ ...key, bone: 2 }] }, { keys: [{ ...key, time: 3 }] },
      { keys: [{ ...key, rotation: [NaN, 0, 0] }] }, { keys: Array(1025).fill(key) },
    ]) expect(() => validateModel(model, { ...settings, ...invalid } as AnimationSettings)).toThrow(/animation/);
  });

  it('releases skeleton, mesh buffers, material and image resources', () => {
    const close = vi.fn();
    const texture = new Texture();
    texture.image = { close };
    const mesh = new SkinnedMesh(new BoxGeometry(), new MeshStandardMaterial({ map: texture }));
    mesh.bind(new Skeleton([new Bone()]));
    const disposers = [mesh.skeleton, mesh.geometry, mesh.material, texture].map(item => vi.spyOn(item, 'dispose'));
    disposeModel(mesh);
    for (const dispose of disposers) expect(dispose).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });
});
