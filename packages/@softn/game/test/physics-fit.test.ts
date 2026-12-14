import { readFileSync } from 'node:fs';
import { describe,expect,it,vi } from 'vitest';
import { Euler, Vector3 } from 'three';
import { Game } from '../src/game';
import { createAnimation, inspectModel, type ModelAsset } from '../src/model';
import { primitiveMesh } from '../src/modeling';
import { createSkinnedRagdoll, readRagdollSkin, refitSkinnedRagdoll, type RagdollSkin } from '../src/physics';
import { createProject, makeNode, validateProject, type GameNode, type Vec3 } from '../src/project';
import { bindRig, createRig, removeBone } from '../src/rig';

function puppet() {
  const url = new URL('../../../../examples/game-studio/Puppet-Lab.game.json',import.meta.url);
  const project = validateProject(JSON.parse(readFileSync(url,'utf8')));
  return { project, owner:project.nodes.find(n => n.id === 'pip')! };
}

function segment() {
  const model: ModelAsset = {
    size:[1,2,1], source:JSON.stringify({ asset:{ version:'2.0' }, scenes:[{ nodes:[] }] }),
    joints:[{ parent:-1,offset:[0,0,0],tip:[0,2,0] }], bones:['Arm'], clips:[],
  };
  return makeNode('gltf','actor',{ model,animation:createAnimation(model) });
}

function worldPoint(node:GameNode,local:Vec3) {
  const [x,y,z] = node.rotation.map(n => n * Math.PI / 180);
  return new Vector3(...local).applyEuler(new Euler(x,y,z)).add(new Vector3(...node.position));
}

describe('automatic skin collider fitting',() => {
  it('fits the real Puppet Lab skin and maintains connected world anchors after a rotated refit',() => {
    const { project,owner } = puppet();
    const { bodies,report,nodes } = refitSkinnedRagdoll(owner,project.nodes,{ size:1.08,totalMass:27 });
    expect(report).toMatchObject({ weighted:13,fallback:0,preserved:[],skipped:[] });
    expect(bodies.reduce((sum,b) => sum + b.body!.mass!,0)).toBeCloseTo(27,8);
    expect(bodies[0].body!.shape).toBe('box');
    expect(bodies[2].body!.shape).toBe('sphere');
    expect(bodies[3].body!.shape).toBe('capsule');
    expect(bodies[1].body!.mass!).toBeGreaterThan(bodies[3].body!.mass!);
    expect(bodies[3].body!.angularDamping!).toBeGreaterThan(bodies[1].body!.angularDamping!);
    expect(bodies.filter(n => n.body?.joint?.type === 'hinge')).toHaveLength(4);
    for (const b of bodies.slice(1)) {
      const j = b.body!.joint!;
      const parent = bodies.find(n => n.id === j.target)!;
      expect(worldPoint(b,j.anchor!).distanceTo(worldPoint(parent,j.targetAnchor!))).toBeLessThan(1e-7);
      expect(Math.hypot(...j.axis!)).toBeCloseTo(1);
    }
    validateProject({ ...project,nodes });
  });

  it('reads a real imported glTF skin and resolves indices after branch reordering',async () => {
    const mesh = primitiveMesh('sphere'), rig = createRig(mesh,4);
    rig.bones[2].parent = 0;
    rig.bones[3].parent = 1;
    rig.weights = mesh.vertices.map((_,i) => i%2 ? [[2,1]] : [[3,.75],[0,.25]]);
    const actor = bindRig(makeNode('mesh','root',{ mesh }),rig);
    const skin = await readRagdollSkin(actor);
    expect(skin!.weights.slice(0,2)).toEqual([[[2,.75],[0,.25]],[[3,1]]]);
    vi.stubGlobal('ProgressEvent',class {});
    try {
      const model = await inspectModel(actor.model!.source);
      const imported = { ...actor,rig:undefined,model };
      const result = await readRagdollSkin(imported);
      expect(result?.vertices).toHaveLength(mesh.vertices.length);
      expect(result?.weights).toEqual(skin?.weights);
      const generated = createSkinnedRagdoll(imported,'proxy',undefined,{ skin:result });
      expect(generated.report.weighted).toBeGreaterThanOrEqual(2);
      expect(generated.report.fallback).toBeGreaterThan(0);
      expect(await readRagdollSkin({ ...imported,model:{ ...model,source:'' } })).toBeUndefined();
      actor.ragdoll = createSkinnedRagdoll(actor).ragdoll;
      const rebaked = bindRig(actor,removeBone(rig,1));
      expect(rebaked.ragdoll!.fit!.history.map(h => h.bone).sort()).toEqual([0,1,2]);
    } finally { vi.unstubAllGlobals(); }
  });

  it('uses robust extents in the bone frame, ignoring weak and remote stray vertices',() => {
    const actor = segment();
    actor.position = [5,-2,3];
    actor.rotation = [0,0,90];
    actor.scale = [2,2,2];
    const vertices: Vec3[] = [];
    for (const y of [.15,1,1.85]) for (let i=0;i<12;i++) {
      vertices.push([.1 + .27*Math.cos(i*Math.PI/6),y,.27*Math.sin(i*Math.PI/6)]);
    }
    const skin: RagdollSkin = { vertices,weights:vertices.map(() => [[0,1]]) };
    vertices.push([300,0,0],[0,20,50]);
    skin.weights.push([[0,1]],[[0,.15]]);
    const { bodies:[body],report } = createSkinnedRagdoll(actor,'a',undefined,{ skin });
    expect(report.weighted).toBe(1);
    expect(body.body!.shape).toBe('capsule');
    expect(body.scale[0]).toBeCloseTo(1.08);
    expect(body.scale[1]).toBeCloseTo(3.4);
    expect(body.position[0]).toBeCloseTo(3);
    expect(body.position[1]).toBeCloseTo(-1.8);
    expect(body.position[2]).toBeCloseTo(3);
    const simple = createSkinnedRagdoll(actor,'a',undefined,{ skin,source:'bones' });
    expect(simple.report.fallback).toBe(1);
    expect(simple.bodies[0].scale[1]).toBe(4);
  });

  it('refits untouched fields while preserving manual mass, shape, joint and unrelated settings',() => {
    const { owner,project } = puppet();
    const get = (i:number) => project.nodes.find(n => n.id === 'pip-body-'+i)!;
    get(0).body!.mass = 4;
    get(1).body!.friction = .87;
    get(1).scale = [.9,.73,.63];
    get(2).body!.joint!.limits = [-12,25];
    get(2).body!.joint!.breakTorque = 42;
    get(6).body!.angularDamping = 7;
    const original = structuredClone(project);
    const fit = refitSkinnedRagdoll(owner,project.nodes,{ size:.75,totalMass:34 });
    expect(project).toEqual(original);
    expect(fit.report.preserved).toEqual([0,1,2,6]);
    expect(fit.bodies[0].body!.mass).toBe(4);
    expect(fit.bodies[0].scale).not.toEqual(get(0).scale);
    expect(fit.bodies[1].scale).toEqual(get(1).scale);
    expect(fit.bodies[1].body!.friction).toBe(.87);
    expect(fit.bodies[2].body!.joint).toMatchObject({ limits:[-12,25],breakTorque:42 });
    expect(fit.bodies[6].body!.angularDamping).toBe(7);
    const restored = refitSkinnedRagdoll(fit.nodes[0],fit.nodes,{ preserveEdits:false,joints:'cone' });
    expect(restored.report.preserved).toHaveLength(0);
    expect(restored.bodies[2].body!.joint).toMatchObject({ limits:[-40,40],breakTorque:42 });
    expect(restored.bodies[0].body!.mass).not.toBe(4);
    expect(restored.bodies[1].body!.friction).toBe(.87);
    expect(restored.bodies[6].body!.joint!.type).toBe('cone');
  });

  it('requires explicit replacement for untracked rigs and checks malformed inputs',() => {
    const { owner,project } = puppet();
    const history = owner.ragdoll!.fit!;
    owner.ragdoll!.fit = undefined;
    expect(refitSkinnedRagdoll(owner,project.nodes).report.preserved).toHaveLength(13);
    expect(() => refitSkinnedRagdoll(owner,project.nodes,{ totalMass:1 })).toThrow(/mass/i);
    expect(() => createSkinnedRagdoll(owner,'b',undefined,{ size:-2 })).toThrow(/fit/);
    expect(() => createSkinnedRagdoll(owner,'b',undefined,{ skin:{ vertices:[[0,1,2]],weights:[[[92,1]]] } })).toThrow(/influence/);
    owner.ragdoll!.fit = history;
    owner.ragdoll!.inheritVelocity = -1;
    expect(() => validateProject(project)).toThrow(/velocity/);
    owner.ragdoll!.inheritVelocity = 1;
    history.history[0].bone = 999;
    expect(() => validateProject(project)).toThrow(/history/);
  });

  it('follows a moved owner on refit without overwriting a deliberately displaced driver',() => {
    const actor = segment();
    const { ragdoll,bodies } = createSkinnedRagdoll(actor);
    actor.ragdoll = ragdoll;
    actor.position[0] = 4;
    const moved = refitSkinnedRagdoll(actor,[actor,...bodies]);
    expect(moved.bodies[0].position[0]).toBe(4);
    moved.bodies[0].position[0] += .5;
    const edited = refitSkinnedRagdoll(moved.nodes[0],moved.nodes);
    expect(edited.bodies[0].position[0]).toBe(4.5);
  });
});

describe('physical handoff and socket stability',() => {
  it('transfers linear and angular motion with adjustable gain and clears the samples on restart',() => {
    const actor = segment();
    actor.animation!.keys = [
      { bone:0,time:0,rotation:[0,0,0] },
      { bone:0,time:1,rotation:[0,0,90],translation:[2,0,0] },
    ];
    actor.animation!.playing = true;
    const { ragdoll,bodies } = createSkinnedRagdoll(actor,'body');
    actor.ragdoll = { ...ragdoll,weight:0,inheritVelocity:.5 };
    const game = new Game({ ...createProject(),nodes:[actor,...bodies],physics:{ gravity:0,floor:null } });
    game.restart();
    game.step(.1);
    expect(game.activateRagdoll('actor')).toBe(true);
    const [x,y] = game.physics.velocity('body-0')!;
    expect(x).toBeCloseTo(1 - 5*Math.sin(Math.PI/20),5);
    expect(y).toBeCloseTo(5*(Math.cos(Math.PI/20) - 1),5);
    expect(game.physics.angularVelocity('body-0')![2]).toBeCloseTo(Math.PI/4,5);
    game.restart();
    game.activateRagdoll('actor');
    expect(game.physics.velocity('body-0')).toEqual([0,0,0]);
    expect(game.physics.angularVelocity('body-0')).toEqual([0,0,0]);
    game.dispose();
  });

  it('keeps the anchor velocity near zero on a fast off-center cone stop',() => {
    const node = makeNode('box','rod',{ position:[0,5,0],scale:[.3,3,.3],
      body:{ type:'dynamic', angularVelocity:[0,0,10], velocity:[15,0,0],
        joint:{ type:'cone',targetAnchor:[0,6.5,0],anchor:[0,1.5,0],swingLimit:0 } } });
    const game = new Game({ ...createProject(),nodes:[node],physics:{ gravity:0,floor:null } });
    game.step(1/120);
    const obj = game.objects.get('rod')!;
    const anchor = new Vector3(0,1.5,0).applyQuaternion(obj.quaternion).add(obj.position);
    expect(anchor.distanceTo(new Vector3(0,6.5,0))).toBeLessThan(.002);
    expect(Math.hypot(...game.physics.surfaceVelocity('rod',anchor.toArray())!)).toBeLessThan(.01);
    game.dispose();
  });
});
