import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import * as G from 'three/webgpu';
import * as T from 'three';
import { createParticles,ParticleSystem } from '../../game/src/particles';
import { makeNode } from '../../game/src/project';
import { WebGPUMaterials } from '../src/webgpu-materials';
import { WebGPUPreparation } from '../src/webgpu-preparation';

function fixture(uploads?:{stage:(geometry:T.BufferGeometry)=>Promise<void>}) {
  const scene=new T.Scene(),camera=new T.PerspectiveCamera();
  scene.userData.softnPrepare=true;
  const materials=new WebGPUMaterials(G);
  const compile=vi.fn(async (_obj:T.Object3D)=>{});
  const renderer={softnPrepareObject:compile} as unknown as G.WebGPURenderer;
  const prep=new WebGPUPreparation(renderer,materials,uploads);
  const batch=()=>{
    const mesh=new T.InstancedMesh(new T.BoxGeometry(),new T.MeshStandardMaterial(),8);
    mesh.setColorAt(0,new T.Color());
    mesh.visible=false;
    mesh.count=0;
    scene.add(mesh);
    return mesh;
  };
  return {scene,camera,materials,compile,prep,batch};
}

describe('background WebGPU preparation',()=>{
  beforeEach(()=>{vi.useFakeTimers();});
  afterEach(()=>{vi.useRealTimers();});

  it('gives a real draw priority while its geometry is uploading and rechecks visibility before compilation',async()=>{
    let finish!:()=>void;
    const stage=vi.fn((_geometry:T.BufferGeometry)=>new Promise<void>(done=>{finish=done;}));
    const {scene,camera,compile,prep,batch}=fixture({stage});
    const obj=batch();
    prep.schedule(scene,camera);
    await vi.runAllTimersAsync();
    expect(stage).toHaveBeenCalledWith(obj.geometry);
    expect(obj.visible).toBe(false);
    expect(compile).not.toHaveBeenCalled();
    obj.visible=true;
    finish();
    await vi.runAllTimersAsync();
    expect(compile).not.toHaveBeenCalled();
    expect(obj.visible).toBe(true);
    obj.visible=false;
    prep.schedule(scene,camera);
    await vi.runAllTimersAsync();
    expect(stage).toHaveBeenCalledTimes(2);
    finish();
    await vi.runAllTimersAsync();
    expect(compile).toHaveBeenCalledOnce();
    prep.dispose();
  });

  it('warms a dormant burst on the real HDR target and restores its mesh before the promise settles',async()=>{
    const {scene,camera,materials,compile,prep,batch}=fixture();
    const system=new ParticleSystem(scene);
    system.sync([makeNode('sphere','pop',{particles:{...createParticles('Sparks'),burst:true,disabled:true}})]);
    system.update(0,new Map([['pop',new T.Object3D()]]));
    const obj=scene.children[0] as T.Points;
    const {geometry,material}=obj;
    expect(obj.visible).toBe(false);
    const target=new T.RenderTarget();
    let resolve!:()=>void, warm:T.Material|undefined;
    compile.mockImplementationOnce(o=>{
      warm=(o as T.Mesh).material as T.Material;
      return new Promise<void>(done=>{resolve=done;});
    });
    prep.schedule(scene,camera,target);
    expect(compile).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(compile).toHaveBeenCalledWith(obj,scene,camera,target);
    expect(warm).toBeInstanceOf(G.NodeMaterial);
    expect(obj.visible).toBe(false);
    expect(obj.geometry).toBe(geometry);
    expect(obj.material).toBe(material);
    obj.visible=true;
    expect(materials.begin(scene)).toBe(true);
    expect(obj.material).toBe(warm);
    materials.end();
    const next=batch();
    prep.schedule(scene,camera,target);
    await vi.runAllTimersAsync();
    expect(compile).toHaveBeenCalledOnce();
    resolve();
    await vi.runAllTimersAsync();
    prep.schedule(scene,camera,target);
    await vi.runAllTimersAsync();
    expect(compile).toHaveBeenLastCalledWith(next,scene,camera,target);
    prep.dispose();
    system.sync([]);
    materials.dispose();
    target.dispose();
  });

  it('budgets one batch per frame, recovers after rejection and only revisits changed variants',async()=>{
    const {scene,camera,compile,prep,batch}=fixture();
    const a=batch(),b=batch();
    compile.mockRejectedValueOnce(new Error('driver declined async pipeline'));
    const tick=async()=>{prep.schedule(scene,camera);await vi.runAllTimersAsync();};
    await tick();
    expect(compile).toHaveBeenCalledOnce();
    expect(a.visible).toBe(false);
    expect(a.count).toBe(0);
    await tick();
    expect(compile).toHaveBeenLastCalledWith(b,scene,camera,undefined);
    await tick();
    expect(compile).toHaveBeenCalledTimes(2);
    a.material.needsUpdate=true;
    await tick();
    expect(compile).toHaveBeenCalledTimes(3);
    prep.dispose();
  });

  it('tracks geometry, stream allocations and render context without rewarming ordinary writes',async()=>{
    const {scene,camera,compile,prep,batch}=fixture();
    const mesh=batch();
    const tick=async(target?:T.RenderTarget)=>{prep.schedule(scene,camera,target);await vi.runAllTimersAsync();};
    await tick();
    mesh.instanceMatrix.needsUpdate=true;
    mesh.instanceColor!.needsUpdate=true;
    await tick();
    expect(compile).toHaveBeenCalledOnce();
    mesh.geometry=new T.BoxGeometry();
    await tick();
    mesh.instanceColor=new T.InstancedBufferAttribute(new Float32Array(24),3);
    await tick();
    mesh.instanceMatrix=new T.InstancedBufferAttribute(new Float32Array(128),16);
    await tick();
    expect(compile).toHaveBeenCalledTimes(4);
    const target=new T.RenderTarget();
    await tick(target);
    await tick(target);
    expect(compile).toHaveBeenCalledTimes(5);
    expect(compile).toHaveBeenLastCalledWith(mesh,scene,camera,target);
    prep.dispose();
    target.dispose();
  });

  it('does not compile a replacement geometry on completion of a stale upload',async()=>{
    let finish!:()=>void;
    const stage=vi.fn((_geometry:T.BufferGeometry)=>new Promise<void>(resolve=>{finish=resolve;}));
    const {scene,camera,compile,prep,batch}=fixture({stage});
    const mesh=batch();
    prep.schedule(scene,camera);
    await vi.runAllTimersAsync();
    mesh.geometry=new T.BoxGeometry();
    finish();
    await vi.runAllTimersAsync();
    expect(compile).not.toHaveBeenCalled();
    prep.schedule(scene,camera);
    await vi.runAllTimersAsync();
    expect(stage).toHaveBeenLastCalledWith(mesh.geometry);
    finish();
    await vi.runAllTimersAsync();
    expect(compile).toHaveBeenCalledOnce();
    prep.dispose();
  });

  it('ignores unmounted scenes, visible draws, stale jobs and disposed renderers',async()=>{
    const {scene,camera,compile,prep,batch}=fixture();
    const a=batch();
    scene.userData.softnPrepare=false;
    prep.schedule(scene,camera);
    await vi.runAllTimersAsync();
    scene.userData.softnPrepare=true;
    prep.schedule(scene,camera);
    scene.remove(a);
    await vi.runAllTimersAsync();
    const b=batch();
    prep.schedule(scene,camera);
    b.visible=true;
    await vi.runAllTimersAsync();
    prep.schedule(scene,camera);
    await vi.runAllTimersAsync();
    batch();
    prep.schedule(scene,camera);
    prep.dispose();
    await vi.runAllTimersAsync();
    expect(compile).not.toHaveBeenCalled();
  });
});
