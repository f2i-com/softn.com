import { describe, expect, it, vi } from 'vitest';
import { AnimationClip, Bone, Matrix4, Quaternion, QuaternionKeyframeTrack, Vector3, VectorKeyframeTrack } from 'three';
import { Game } from '../src/game';
import { extractSkinChannels, sampleSkinClip, type SkinChannel } from '../src/clip-skin';
import { createAnimation, inspectModel, validateModel, type ModelAsset } from '../src/model';
import { primitiveMesh } from '../src/modeling';
import { createSkinnedRagdoll } from '../src/physics';
import { createPrefab, instantiatePrefab } from '../src/prefabs';
import { archiveScene, createProject, makeNode, validateProject, type GameNode, type Vec3 } from '../src/project';
import { bindRig, createRig, removeBone, validateRig } from '../src/rig';

function owner() {
  const model: ModelAsset = {
    size:[1,2,1], source:JSON.stringify({ asset:{ version:'2.0' }, scenes:[{ nodes:[] }] }),
    joints:[{ parent:-1,offset:[0,0,0],tip:[0,1,0] },{ parent:0,offset:[0,1,0],tip:[0,1,0] }],
    bones:['A','B'], clips:[],
  };
  return makeNode('gltf','skin',{ model,animation:createAnimation(model) });
}

function assembly(n: GameNode = owner(), weight = 1) {
  const { bodies,ragdoll } = createSkinnedRagdoll(n,'link');
  const actor = { ...n, ragdoll:{ ...ragdoll,weight } };
  const project = { ...createProject(), nodes:[actor,...bodies], physics:{ gravity:0, floor:null, jointIterations:12 } };
  return { actor, bodies, project };
}
const near = (a: Vec3 | undefined, b: Vec3) =>
  expect(new Vector3(...a!).distanceTo(new Vector3(...b))).toBeLessThan(.00001);

describe('skinned ragdoll takeover', () => {
  it('generates fitted world capsules, preserving the rest bind and nearest selected ancestor', () => {
    const n = owner();
    n.rotation[2] = 90;
    n.position = [4,3,2];
    n.scale = [2,2,2];
    n.model!.joints![0].prefix = new Matrix4().makeTranslation(1,0,0).toArray();
    n.model!.bones.push('C');
    n.model!.joints!.push({ parent:1,offset:[0,1,0],tip:[1,0,0] });
    const { bodies,ragdoll } = createSkinnedRagdoll(n,'test',[0,2]);
    near(bodies[0].position,[3,5,2]);
    near(bodies[1].position,[0,6,2]);
    expect(bodies[1].body?.joint?.target).toBe('test-0');
    expect(bodies[1].body?.shape).toBe('capsule');
    const game = new Game({ ...createProject(), nodes:[{ ...n,ragdoll },...bodies], physics:{ gravity:0,floor:null } });
    game.step(.1);
    near(game.bonePosition('skin',2,true),[0,7,2]);
    game.dispose();
  });

  it('interpolates local channels without applying parent motion twice or stretching nested bones', () => {
    const { project } = assembly();
    const game = new Game(project);
    for (const i of [0,1]) {
      const body = game.objects.get('link-' + i)!;
      body.position.set(-i-.5,0,0);
      body.rotation.z = Math.PI / 2;
    }
    near(game.bonePosition('skin',1,true),[-2,0,0]);
    expect(game.setRagdoll('skin',.5)).toBe(true);
    near(game.bonePosition('skin',1),[-Math.SQRT1_2,Math.SQRT1_2,0]);
    near(game.bonePosition('skin',1,true),[-Math.SQRT2,Math.SQRT2,0]);
    game.dispose();
  });

  it('starts asleep, inherits IK and root transforms, receives a per-bone impulse and recovers', () => {
    const n = owner();
    n.animation!.keys = [{ bone:0,time:0,rotation:[0,0,22],translation:[1,2,-1] }];
    n.animation!.constraints = [{ type:'ik',bone:1,target:[2,3,-1],chain:2 }];
    const { project } = assembly(n,0);
    const snapshot = structuredClone(project);
    const game = new Game(project);
    const arm = game.objects.get('link-1')!;
    expect(arm.visible).toBe(false);
    expect(arm.layers.mask).toBe(0);
    expect(game.physics.overlapSphere([0,1,0],10)).toEqual([]);
    const start = game.bonePosition('skin',1,true)!;
    expect(game.activateRagdoll('skin',[3,0,0],.2,1)).toBe(true);
    expect(arm.visible).toBe(true);
    expect(game.physics.velocity('link-1')![0]).toBeGreaterThan(0);
    expect(game.physics.velocity('link-0')).toEqual([0,0,0]);
    near(arm.position.clone().add(new Vector3(0,.5,0).applyQuaternion(arm.quaternion)).toArray(),start);
    game.step(.1);
    expect(game.ragdollWeight('skin')).toBeCloseTo(.5);
    game.step(.1);
    expect(game.ragdollWeight('skin')).toBe(1);
    expect(game.setRagdoll('skin',0,.1)).toBe(true);
    game.step(.1);
    expect(arm.visible).toBe(false);
    near(game.bonePosition('skin',1,true),start);
    expect(game.activateRagdoll('skin')).toBe(true);
    expect(game.physics.velocity('link-1')).toEqual([0,0,0]);
    game.restart();
    expect(game.ragdollWeight('skin')).toBe(0);
    expect(arm.visible).toBe(false);
    expect(project).toEqual(snapshot);
    game.dispose();
  });

  it('keeps per-bone animation and duplicates links independently through prefab and archive export', () => {
    const { actor,bodies,project } = assembly();
    actor.ragdoll.links[1].weight = 0;
    actor.ragdoll.hideBodies = false;
    actor.animation!.keys = [{ bone:1,time:0,rotation:[0,0,90] }];
    const template = createPrefab('Puppet',project.nodes);
    const copies = instantiatePrefab(project,template,[3,0,0]);
    const copy = copies[0];
    expect(copy.ragdoll!.links[0].body).toBe(copies[1].id);
    const game = new Game({ ...project,nodes:[...project.nodes,...copies] });
    expect(game.objects.get(bodies[0].id)!.layers.mask).toBe(1);
    near(game.bonePosition('skin',1,true),[-1,1,0]);
    near(game.bonePosition(copy.id,1,true),[2,1,0]);
    const { scene } = archiveScene(project);
    expect(scene.nodes[0].ragdoll).toEqual(actor.ragdoll);
    expect(scene.nodes[0].model?.source).toBe('');
    game.dispose();
  });

  it('rejects missing, duplicate, conflicting and invalid driver settings', () => {
    const { actor,bodies,project } = assembly();
    const invalid = (links: typeof actor.ragdoll.links) =>
      validateProject({ ...project,nodes:[{ ...actor,ragdoll:{ links } },...bodies] });
    expect(() => invalid([])).toThrow(/ragdoll/);
    expect(() => invalid([{ bone:0,body:'missing' }])).toThrow(/ragdoll/);
    expect(() => invalid([{ bone:0,body:'link-0' },{ bone:0,body:'link-1' }])).toThrow(/once/);
    expect(() => invalid([{ bone:0,body:'link-0' },{ bone:1,body:'link-0' }])).toThrow(/ragdoll/);
    expect(() => invalid([{ bone:1,body:'link-0',weight:-1 }])).toThrow(/weight/);
    expect(() => createSkinnedRagdoll(owner(),'bad prefix')).toThrow(/prefix/);
    const game = new Game(project);
    expect(game.activateRagdoll('skin',[Infinity,0,0])).toBe(false);
    expect(game.activateRagdoll('skin',[0,0,0],0,42)).toBe(false);
    expect(game.setRagdoll('skin',2)).toBe(false);
    expect(game.setRagdoll('skin',0,-1)).toBe(false);
    expect(game.setRagdoll('link-0',0)).toBe(false);
    expect(game.ragdollWeight('skin')).toBe(1);
    game.dispose();
  });

  it('retains vertex colors and bone links after rig edits and round-trips a real glTF skin', async () => {
    const mesh = primitiveMesh('box');
    const rig = { ...createRig(mesh,3), colors:mesh.vertices.map(() => '#ff8800') };
    const original = bindRig(makeNode('mesh','pip',{ mesh }),rig);
    original.ragdoll = createSkinnedRagdoll(original).ragdoll;
    const next = bindRig(original,removeBone(rig,1));
    expect(next.ragdoll?.links).toEqual([{ bone:0,body:'pip-body-0' },{ bone:1,body:'pip-body-2' }]);
    const doc = JSON.parse(next.model!.source);
    expect(doc.meshes[0].primitives[0].attributes.COLOR_0).toBeDefined();
    expect(() => validateRig({ ...rig,colors:['yellow'] })).toThrow(/color/);
    vi.stubGlobal('ProgressEvent',class {});
    try {
      const inspected = await inspectModel(next.model!.source);
      expect(inspected.joints?.map(j => j.parent)).toEqual([-1,0]);
    } finally { vi.unstubAllGlobals(); }
  });
});

describe('embedded glTF bone channel handoff', () => {
  it('interpolates relative translations and rotations at the exact clip time', () => {
    const n = owner();
    const a = new Bone();
    a.name = 'A';
    const tracks = [
      new VectorKeyframeTrack('A.position',[0,1],[0,0,0,2,0,0]),
      new QuaternionKeyframeTrack('A.quaternion',[0,1],[0,0,0,1,0,0,1,0]),
    ];
    const [channels] = extractSkinChannels([new AnimationClip('wave',1,tracks)],new Map([[a,0]]));
    n.model!.clips = [{ name:'wave',duration:1,channels }];
    n.animation = { ...createAnimation(n.model!),time:.5,playing:false };
    const { project } = assembly(n,0);
    const game = new Game(project);
    near(game.bonePosition('skin',0,true),[0,0,0]);
    game.activateRagdoll('skin');
    near(game.bonePosition('skin',0,true),[0,0,0]);
    expect(game.objects.get('link-0')!.quaternion.angleTo(new Quaternion().setFromAxisAngle(
      new Vector3(0,0,1),Math.PI / 2))).toBeCloseTo(0);
    game.dispose();
  });

  it('handles stepped and cubic curves and rejects malformed clip channels', () => {
    const model = owner().model!;
    const channels: SkinChannel[] = [
      { bone:1,property:'position',times:[0,2],mode:'step',values:[0,2,0,2,0,0] },
      { bone:1,property:'scale',times:[0,2],mode:'cubic',values:[0,0,0, 1,1,1, 2,0,0, 0,0,0, 1,1,1, 0,0,0] },
    ];
    model.clips = [{ name:'test',duration:2,channels }];
    validateModel(model);
    const [sample] = sampleSkinClip(channels,model.joints!,1);
    expect(sample.slice(5)).toEqual([0,1,0,1.5,1,1]);
    channels[0].times = [0,0];
    expect(() => validateModel(model)).toThrow(/channels/);
  });
});
