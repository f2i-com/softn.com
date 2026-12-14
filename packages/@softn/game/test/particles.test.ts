import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { archiveScene, createProject, makeNode, validateProject } from '../src/project';
import { createParticles, maxParticlesPerEmitter, maxParticlesPerScene, particleAppearance,
  particleSeed, particleStyles, ParticleSystem, validateParticles, type ParticleSettings } from '../src/particles';

type Cloud=THREE.Points<THREE.BufferGeometry,THREE.ShaderMaterial>;
const source=(particles:ParticleSettings,id='torch')=>makeNode('box',id,{particles});
const setup=()=>{
  const scene=new THREE.Scene();
  const system=new ParticleSystem(scene);
  const object=new THREE.Object3D();
  const objects=new Map([['torch',object]]);
  const update=(time:number)=>system.update(time,objects);
  return {scene,system,object,update};
};

describe('GPU particle presets',()=>{
  it('saves complete settings in the archived scene and supports existing emitters',()=>{
    const nodes=particleStyles.map(style=>source(createParticles(style),style));
    nodes.push(source({...createParticles('Vortex'),count:maxParticlesPerEmitter,wind:[-100,2,3],
      seed:2147483647,opacity:0,brightness:10,drag:20,vortex:-20,endSize:0,turbulence:20}));
    const scene=archiveScene({...createProject(),nodes}).scene;
    expect(validateProject(JSON.parse(JSON.stringify(scene))).nodes).toEqual(nodes);
    expect(particleAppearance(createParticles('Sparks'))).toEqual({shape:'glow',blend:'additive'});
    expect(particleAppearance(createParticles('Snow'))).toEqual({shape:'disc',blend:'alpha'});
  });

  it('rejects invalid GPU parameters before committing any scene changes',()=>{
    for(const invalid of [
      {count:maxParticlesPerEmitter+1},{count:1.5},{seed:1.2},{seed:-1},{seed:2147483648},
      {endSize:5.01},{endColor:'#fa0'},{endColor:123456},{opacity:NaN},{opacity:1.1},{brightness:-.1},
      {brightness:10.01},{drag:-1},{turbulence:Infinity},{vortex:20.1},{shape:'spark'},{blend:'max'},
      {wind:[1,0]},{wind:[1,2,3,4]},{wind:[0,NaN,4]},{wind:[101,0,0]},{wind:new Array(3)},
    ]) expect(()=>validateParticles({...createParticles(),...invalid} as ParticleSettings)).toThrow(/particle/);
  });

  it('applies the aggregate budget including dormant emitters and preserves the last good system',()=>{
    const {scene,system}=setup();
    const nodes=Array.from({length:4},(_,i)=>source({...createParticles(),count:maxParticlesPerEmitter},'test'+i));
    expect(nodes.length*maxParticlesPerEmitter).toBe(maxParticlesPerScene);
    validateProject({...createProject(),nodes});
    system.sync(nodes);
    const original=scene.children.slice();
    const extra=source({...createParticles(),count:1,disabled:true});
    const overflow=[extra,...nodes];
    expect(()=>validateProject({...createProject(),nodes:overflow})).toThrow(/particles per scene/);
    expect(()=>system.sync(overflow)).toThrow(/particles per scene/);
    expect(scene.children).toEqual(original);
    system.sync([]);
    expect(scene.children).toHaveLength(0);
  });
});

describe('attribute-free particle draws',()=>{
  it('submits all points without position buffers, regenerates the same seed and updates only time per frame',()=>{
    const {scene,system,update,object}=setup();
    const p={...createParticles('Vortex'),count:maxParticlesPerEmitter};
    system.sync([source(p)]);
    const points=scene.children[0] as Cloud;
    const {material,geometry}=points;
    expect(geometry.index).toBeNull();
    expect(geometry.attributes).toEqual({});
    expect(geometry.drawRange).toEqual({start:0,count:p.count});
    expect(geometry.boundingSphere!.radius).toBeGreaterThanOrEqual(p.speed*p.lifetime);
    expect(material.vertexShader).toContain('gl_VertexID');
    expect(material.uniforms.emitterSeed.value).toBe(particleSeed('torch'));
    expect(particleSeed('torch')).not.toBe(particleSeed('torch2'));
    expect(()=>new THREE.Raycaster().intersectObject(scene,true)).not.toThrow();
    const uniforms=material.uniforms;
    const version=material.version;
    object.position.set(1,2,3);
    object.rotation.y=Math.PI;
    for(let i=1;i<=90;i++) update(i/60);
    expect(points.position).toEqual(object.position);
    expect(points.quaternion.equals(object.quaternion)).toBe(true);
    expect(system.liveCount).toBe(maxParticlesPerEmitter);
    expect(material.uniforms).toBe(uniforms);
    expect(uniforms.clock.value).toBe(1.5);
    expect(material.version).toBe(version);
    system.reset();
    update(0);
    expect(uniforms.clock.value).toBe(0);
    expect(uniforms.emitterSeed.value).toBe(particleSeed('torch'));
    system.sync([]);
    expect(system.liveCount).toBe(0);
  });

  it('reuses a draw for live edits, expands the bound for wind, and retires old resources exactly once',()=>{
    const {scene,system}=setup();
    const p=createParticles('Rain');
    system.sync([source(p)]);
    const points=scene.children[0] as Cloud;
    const {geometry,material}=points;
    const version=material.version;
    const release=vi.spyOn(geometry,'dispose');
    const free=vi.spyOn(material,'dispose');
    system.sync([source({...p,count:12,seed:0,endColor:'#334455',endSize:0,opacity:.8,brightness:3})]);
    expect(points.geometry).toBe(geometry);
    expect(points.geometry.drawRange.count).toBe(12);
    expect(material.version).toBe(version);
    expect(material.uniforms.emitterSeed.value).toBe(0);
    expect(material.uniforms.endTint.value).toEqual(new THREE.Color('#334455'));
    expect(material.uniforms.sizes.value.toArray()).toEqual([p.size,0,3]);
    expect(material.uniforms.dynamics.value.w).toBe(.8);
    system.sync([source({...p,wind:[100,0,0],shape:'star',blend:'additive'})]);
    expect(scene.children[0]).toBe(points);
    expect(points.material).toBe(material);
    expect(material.version).toBeGreaterThan(version);
    expect(material.blending).toBe(THREE.AdditiveBlending);
    expect(material.uniforms.wind.value.toArray()).toEqual([100,0,0]);
    expect(points.geometry.boundingSphere!.radius).toBeGreaterThanOrEqual(100*p.lifetime);
    expect(release).toHaveBeenCalledTimes(1);
    const releaseNew=vi.spyOn(points.geometry,'dispose');
    system.sync([]);
    system.sync([]);
    expect(releaseNew).toHaveBeenCalledTimes(1);
    expect(free).toHaveBeenCalledTimes(1);
  });

  it('counts only visible, enabled draws and supports restarting spent bursts',()=>{
    const {system,object,update}=setup();
    const p={...createParticles('Fireworks'),lifetime:2,disabled:true};
    system.sync([source(p)]);
    update(0);
    expect(system.liveCount).toBe(0);
    system.enable('torch',true,8);
    update(9);
    expect(system.liveCount).toBe(p.count);
    object.visible=false;
    update(9.1);
    expect(system.liveCount).toBe(0);
    object.visible=true;
    update(10);
    expect(system.liveCount).toBe(0);
    system.enable('torch',true,10);
    update(10.8);
    expect(system.liveCount).toBe(p.count);
    system.reset();
    update(.5);
    expect(system.liveCount).toBe(0);
    system.sync([source({...p,disabled:false,opacity:0})]);
    update(.5);
    expect(system.liveCount).toBe(0);
  });
});
