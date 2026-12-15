import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Game } from '../src/game';
import { archiveScene, createProject, makeNode, validateProject, type GameProject } from '../src/project';
import { renderGameFrame } from '../src/scene';
import { MeshDisposals } from '../src/unloading';

vi.mock('three',async importOriginal=>{
  const three=await importOriginal<typeof import('three')>();
  return {...three,loadGLTF:()=>new three.Group()};
});

function town(count=48,options:Partial<GameProject>={}) {
  const camera={position:[0,0,0] as [number,number,number],target:[0,0,-1] as [number,number,number]};
  const nodes=Array.from({length:count},(_,i)=>makeNode('box','house'+i,{position:[1,0,1]}));
  const {scene,assets}=archiveScene({...createProject(),camera,nodes,instancing:false,
    streaming:{cellSize:10,radius:1},...options});
  return new Game(scene,{loadWorldCell:async path=>JSON.parse(assets[path])});
}
const leave=(game:Game)=>{game.camera.position.x=70;game.updateWorld();};
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});

describe('incremental archive unloading',()=>{
  it('detaches a whole quiet cell in one splice without disturbing other children',async()=>{
    const game=town();
    await game.worldReady();
    const scene=game.scene,children=scene.children;
    const other=new THREE.Group();
    scene.add(other);
    const houses=new Set(game.objects.values());
    const keep=children.filter(child=>!houses.has(child));
    const splice=vi.spyOn(children,'splice');
    leave(game);
    expect(scene.children).toBe(children);
    expect(splice).toHaveBeenCalledExactlyOnceWith(keep.length-1,48);
    expect(children).toEqual(keep);
    for(const mesh of houses)expect(mesh.parent).toBeNull();
    expect(game.worldStats.unloading).toBe(48);
    game.dispose();
  });

  it.each(['childremoved','removed'] as const)('retains %s ordering and rolls back a partial batch',async event=>{
    const game=town(12);
    await game.worldReady();
    const scene=game.scene;
    const sizes:number[]=[];
    const record=()=>{sizes.push(scene.children.length);};
    const count=scene.children.length;
    if(event==='childremoved')scene.addEventListener(event,record);
    else game.objects.get('house9')!.addEventListener(event,record);
    const old=vi.spyOn((game.objects.get('house2') as THREE.Mesh).geometry,'dispose');
    leave(game);
    expect(sizes).toEqual(event==='childremoved' ? Array.from({length:12},(_,i)=>count-1-i) : [count-10]);
    expect(game.worldStats.unloading).toBe(12);
    game.dispose();
    expect(old).toHaveBeenCalledOnce();
  });

  it('removes a cell from scene, scripts and culling immediately and releases only its old resources',async()=>{
    const game=town();
    await game.worldReady();
    const mesh=game.objects.get('house47') as THREE.Mesh;
    const old=vi.spyOn(mesh.geometry,'dispose');
    const clock=vi.spyOn(performance,'now').mockReturnValue(0);
    leave(game);
    expect(game.objects.size).toBe(0);
    expect(mesh.parent).toBeNull();
    expect(game.worldStats).toMatchObject({pending:0,objects:0,loaded:0,unloading:48});
    expect(old).not.toHaveBeenCalled();
    game.camera.position.x=0;
    game.updateWorld();
    expect(game.worldStats.unloading).toBe(32);
    await game.worldReady();
    const current=game.objects.get('house47') as THREE.Mesh;
    expect(current).not.toBe(mesh);
    const live=vi.spyOn(current.geometry,'dispose');
    for(let i=0;i<4;i++)game.updateWorld();
    expect(game.worldStats.unloading).toBe(0);
    expect(game.objects.get('house47')).toBe(current);
    expect(current.parent).toBe(game.scene);
    expect(live).not.toHaveBeenCalled();
    expect(old).toHaveBeenCalledOnce();
    clock.mockRestore();
    game.dispose();
    expect(live).toHaveBeenCalledOnce();
    expect(old).toHaveBeenCalledOnce();
  });

  it('spreads disposal of a cancelled speculative build without publishing its meshes',async()=>{
    const nodes=Array.from({length:64},(_,i)=>makeNode('box','house'+i,{position:[21,0,1]}));
    const game=town(0,{nodes});
    vi.spyOn(performance,'now').mockReturnValue(0);
    const release=vi.spyOn(THREE.MeshStandardMaterial.prototype,'dispose');
    try {
      game.camera.position.x=6;
      for(let i=0;i<8;i++) {
        game.updateWorld();
        await Promise.resolve();
      }
      game.camera.position.x=2;
      game.updateWorld();
      expect(game.objects.size).toBe(0);
      expect(game.worldStats.unloading).toBe(64);
      expect(release).not.toHaveBeenCalled();
      game.updateWorld();
      expect(release).toHaveBeenCalledTimes(16);
      expect(game.worldStats.unloading).toBe(48);
    } finally {game.dispose();}
    expect(release).toHaveBeenCalledTimes(64);
  });

  it('releases the native model holder before the group is cleared',async()=>{
    vi.stubGlobal('__SOFTN_GAME_GUEST__',true);
    const game=town(0,{nodes:[makeNode('gltf','arch',{position:[1,0,1],
      model:{source:'{}',size:[1,1,1],clips:[],bones:[]}})]});
    await game.worldReady();
    const arch=game.objects.get('arch')!;
    const holder=arch.children[0];
    const dispatch=vi.spyOn(holder,'dispatchEvent');
    leave(game);
    expect(dispatch).toHaveBeenCalledWith({type:'dispose'});
    expect(arch.children).toHaveLength(0);
    expect(game.worldStats.unloading).toBe(0);
    game.dispose();
  });

  it('bounds backlog across repeated teleports and flushes on scene replacement',async()=>{
    const game=town(100,{sharePrimitives:true});
    await game.worldReady();
    const mesh=game.objects.get('house0') as THREE.Mesh;
    const shared=vi.spyOn(mesh.geometry,'dispose');
    const material=vi.spyOn(THREE.MeshStandardMaterial.prototype,'dispose');
    const clock=vi.spyOn(performance,'now').mockReturnValue(0);
    for(let i=0;i<5;i++) {
      game.camera.position.x=0;
      game.updateWorld();
      await game.worldReady();
      leave(game);
      expect(game.worldStats.unloading).toBeLessThanOrEqual(256);
      expect(material.mock.calls.length+game.worldStats.unloading).toBe((i+1)*100);
    }
    expect(game.worldStats.unloading).toBe(256);
    expect(shared).not.toHaveBeenCalled();
    clock.mockRestore();
    game.sync({...createProject(),nodes:[]});
    expect(shared).toHaveBeenCalledOnce();
    expect(material).toHaveBeenCalledTimes(500);
    expect(game.worldStats.unloading).toBe(0);
    game.dispose();
  });

  it('unregisters batches before deferring their private buffers and honours the time budget',async()=>{
    vi.stubGlobal('__SOFTN_GAME_GUEST__',true);
    const game=town(16,{instancing:true,sharePrimitives:true});
    await game.worldReady();
    const renderer={render:vi.fn()} as unknown as THREE.WebGLRenderer;
    renderGameFrame(renderer,game.scene,game.camera);
    expect(game.instanceStats.batches).toBe(1);
    const batches=vi.spyOn(THREE.InstancedMesh.prototype,'dispose');
    const shared=vi.spyOn(THREE.BoxGeometry.prototype,'dispose');
    leave(game);
    renderGameFrame(renderer,game.scene,game.camera);
    expect(game.instanceStats.batches).toBe(0);
    expect(game.worldStats.unloading).toBe(17);
    expect(batches).not.toHaveBeenCalled();
    let t=0;
    vi.spyOn(performance,'now').mockImplementation(()=>t+=1);
    game.updateWorld();
    expect(game.worldStats.unloading).toBe(16);
    expect(batches).toHaveBeenCalledOnce();
    expect(shared).not.toHaveBeenCalled();
    game.dispose();
    expect(batches).toHaveBeenCalledOnce();
    expect(shared).toHaveBeenCalledOnce();
    expect(game.worldStats.unloading).toBe(0);
  });

  it('rejects oversized private buffers, supports immediate cleanup and validates settings',async()=>{
    const queue=new MeshDisposals();
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(1024*1024+2),3));
    const mesh=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial());
    expect(queue.defer(mesh,false)).toBe(false);
    expect(queue.pending).toBe(0);
    mesh.material.dispose();
    geometry.dispose();
    const game=town(1,{streaming:{cellSize:10,radius:1,incrementalUnload:false},gpuCulling:false});
    await game.worldReady();
    expect(game.scene.userData.softnGPUCulling).toBe(false);
    const released=vi.spyOn((game.objects.get('house0') as THREE.Mesh).geometry,'dispose');
    leave(game);
    expect(released).toHaveBeenCalledOnce();
    expect(game.worldStats.unloading).toBe(0);
    expect(()=>validateProject({...game.project,gpuCulling:'yes'})).toThrow();
    expect(()=>validateProject({...game.project,streaming:{cellSize:10,radius:1,incrementalUnload:1}})).toThrow();
    game.dispose();
  });
});
