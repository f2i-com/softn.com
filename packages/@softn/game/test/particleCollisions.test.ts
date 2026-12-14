import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createParticles, ParticleSystem, validateParticles, type ParticleCollision } from '../src/particles';
import { createProject, makeNode, validateProject, archiveScene } from '../src/project';

const emitter=(collisions:ParticleCollision[])=>makeNode('cone','nozzle',{
  particles:{...createParticles('Spray'),collisions},
});
const sphere=makeNode('sphere','obstacle');
const plane:ParticleCollision={type:'plane',height:1,normal:[0,3,4],response:'stick'};
const target:ParticleCollision={type:'object',target:sphere.id,friction:.4,bounce:.8};
type Cloud=THREE.Points<THREE.BufferGeometry,THREE.ShaderMaterial>;

describe('particle collision settings',()=>{
  it('rejects broken references, duplicates, invalid planes and invalid response coefficients',()=>{
    for(const invalid of [
      null,{}, {type:'mesh'}, {type:'plane',height:NaN},{type:'plane',normal:[0,0,0]},
      {type:'plane',normal:[0,1]},{type:'plane',normal:[1,Infinity,3]}, {type:'plane',response:'freeze'},
      {type:'object',target:'a b'}, {type:'object',target:''}, {...target,bounce:1.01}, {...target,friction:-1},
    ]) expect(()=>validateParticles({...createParticles(),collisions:[invalid as ParticleCollision]})).toThrow(/particle/i);
    for(const contacts of [[target,target],[plane,plane,plane,plane,plane]])
      expect(()=>validateParticles(emitter(contacts).particles!)).toThrow(/particle/);
    const node=emitter([target]);
    for(const nodes of [[node],[node,makeNode('cone',sphere.id)],[{...node,kind:'box',id:sphere.id}]]) {
      expect(()=>validateProject({...createProject(),nodes})).toThrow(/box or sphere/);
    }
  });

  it('round trips world planes and primitive links without baking transforms',()=>{
    const project={...createProject(),nodes:[emitter([plane,target]),sphere]};
    const copy=validateProject(JSON.parse(JSON.stringify(archiveScene(project).scene)));
    expect(copy.nodes[0].particles!.collisions).toEqual([plane,target]);
  });
});

describe('shader collision frames',()=>{
  it('maps emitter-local samples into world plane distance and current target space including rotation and scale',()=>{
    const scene=new THREE.Scene(),system=new ParticleSystem(scene);
    const src=new THREE.Object3D(),collider=new THREE.Object3D();
    src.position.set(1,2,-3);
    src.rotation.set(.28,-.7,1.13);
    src.scale.set(8,9,10); // Sprite motion follows orientation, independent of emitter mesh size.
    collider.position.set(4,-1,6);
    collider.rotation.set(.9,.05,.18);
    collider.scale.set(3,.2,1.5);
    collider.visible=false;
    const nodes=[emitter([plane,target]),sphere];
    const objects=new Map([['nozzle',src],[sphere.id,collider]]);
    system.sync(nodes);
    system.update(.4,objects);
    const cloud=scene.children[0] as Cloud;
    expect(cloud.material.defines.COLLIDERS).toBe(2);
    expect(cloud.frustumCulled).toBe(false);
    const [floor,frame]=cloud.material.uniforms.contacts.value as THREE.Matrix4[];
    const local=new THREE.Vector3(.94,-2.6,1.2);
    const world=local.clone().applyQuaternion(src.quaternion).add(src.position);
    const sample=(m:THREE.Matrix4)=>new THREE.Vector4(local.x,local.y,local.z,1).applyMatrix4(m);
    expect(sample(floor).x).toBeCloseTo(world.dot(new THREE.Vector3(0,.6,.8))-1,8);
    const expected=collider.worldToLocal(world.clone());
    expect(sample(frame).toArray().slice(0,3)).toEqual(expected.toArray().map(n=>expect.closeTo(n,8)));
    const row=(m:THREE.Matrix4)=>[3,7,11,15].map(i=>m.elements[i]);
    expect(row(floor)).toEqual([1,1,.55,.1]);
    expect(row(frame)).toEqual([3,0,.8,.4]);
    collider.position.y+=1.5;
    system.update(.5,objects);
    expect(cloud.material.uniforms.contacts.value[1]).toBe(frame);
    const moved=collider.worldToLocal(world.clone());
    expect(sample(frame).toArray().slice(0,3)).toEqual(moved.toArray().map(n=>expect.closeTo(n,8)));
    collider.scale.set(0,0,0);
    system.update(.6,objects);
    expect(frame.elements[3]).toBe(0);
    collider.scale.setScalar(1);
    system.sync([nodes[0],makeNode('box',sphere.id)]);
    system.update(.7,objects);
    expect(row(cloud.material.uniforms.contacts.value[1])).toEqual([2,0,.8,.4]);
  });

  it('skips collision work by default, toggles kernels and preserves valid draws on bad links',()=>{
    const scene=new THREE.Scene(),system=new ParticleSystem(scene);
    system.sync([emitter([])]);
    const cloud=scene.children[0] as Cloud;
    const mat=cloud.material;
    expect(mat.defines.COLLIDERS).toBe(0);
    expect(mat.uniforms.contacts).toBeUndefined();
    const prior=mat.version;
    system.sync([emitter([target]),sphere]);
    expect(mat.version).toBeGreaterThan(prior);
    expect(mat.defines.COLLIDERS).toBe(1);
    const installed=mat.version;
    system.sync([emitter([{...target,response:'kill'}]),sphere]);
    expect(mat.version).toBe(installed);
    expect(()=>system.sync([emitter([target])])).toThrow(/box or sphere/);
    expect(mat.defines.COLLIDERS).toBe(1);
    system.sync([emitter([])]);
    expect(cloud.frustumCulled).toBe(true);
    expect(mat.defines.COLLIDERS).toBe(0);
    expect(mat.uniforms.contacts).toBeUndefined();
    expect(mat.version).toBeGreaterThan(installed);
  });
});
