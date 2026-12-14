import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Game } from '../src/game';
import { archiveScene, createProject, makeNode, type GameNode } from '../src/project';
import { renderGameFrame } from '../src/scene';

type Batch=THREE.InstancedMesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>;

function block(x:number,count:number,kind:'box'|'sphere'='box') {
  return Array.from({length:count},(_,i)=>makeNode(kind,'b'+x+'-'+i,{
    position:[x+1+i%7,1,1],color:x ? '#0055cc' : '#dd3300',
    roughness:x ? .75 : .25,metalness:x ? .6 : 0,
  }));
}

async function town(nodes:GameNode[],autoLOD=false,incrementalUnload=true) {
  const {scene,assets}=archiveScene({...createProject(),nodes,autoLOD,sharePrimitives:true,
    camera:{position:[1,1,7],target:[1,1,1]},occlusionCulling:false,
    streaming:{cellSize:10,radius:1,incrementalUnload}});
  const game=new Game(scene,{loadWorldCell:async path=>JSON.parse(assets[path])});
  await game.worldReady();
  return game;
}

async function move(game:Game,x:number) {
  game.camera.position.x=x+1;
  game.updateWorld();
  await game.worldReady();
}

function draw(game:Game,softnBackend='webgpu') {
  let meshes:Batch[]=[], idle:Batch[]=[];
  const renderer={softnBackend,render(scene:THREE.Scene) {
    idle=scene.userData.softnIdleBatches?.slice() ?? [];
    meshes=scene.children.filter((mesh):mesh is Batch=>mesh instanceof THREE.InstancedMesh);
  }};
  renderGameFrame(renderer as unknown as THREE.WebGLRenderer,game.scene,game.camera);
  expect(game.scene.userData.softnIdleBatches).toBeUndefined();
  return {meshes,idle};
}

beforeEach(()=>vi.stubGlobal('__SOFTN_GAME_GUEST__',true));
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});

describe('streamed WebGPU instance buffers',()=>{
  it('rewrites transforms, colours, materials, bounds and pick identities across cell ownership changes',async()=>{
    const game=await town([...block(0,7),...block(40,5)]);
    const [mesh]=draw(game).meshes;
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();
    const before=mesh.userData.softnInstanceSources;
    const matrix=mesh.instanceMatrix,colour=mesh.instanceColor!;
    const dispose=vi.spyOn(mesh,'dispose'),release=vi.spyOn(mesh.material,'dispose');
    await move(game,80);
    expect(draw(game)).toEqual({meshes:[],idle:[mesh]});
    expect(mesh.visible).toBe(false);
    expect(mesh.parent).toBeNull();
    expect(mesh.count).toBe(0);
    expect(before).toHaveLength(0);
    expect(game.worldStats.unloading).toBe(7);
    expect(game.instanceStats.pooledBatches).toBe(1);
    game.setPlayQuality('performance');
    await move(game,40);
    const [next]=draw(game).meshes;
    expect(next).toBe(mesh);
    expect(next.visible).toBe(true);
    expect(next.boundingBox).toBeNull();
    expect(next.boundingSphere).toBeNull();
    expect(next.count).toBe(5);
    expect(next.material).toMatchObject({side:THREE.FrontSide,roughness:.75,metalness:.6});
    expect(next.instanceMatrix).toBe(matrix);
    expect(next.instanceColor).toBe(colour);
    expect(matrix.count).toBe(8);
    expect(next.userData.softnInstanceSources).toHaveLength(5);
    expect(next.userData.softnInstanceSources[4]).toBe(game.objects.get('b40-4'));
    const pose=new THREE.Matrix4(),rgb=new THREE.Color();
    next.getMatrixAt(4,pose);
    next.getColorAt(4,rgb);
    expect(pose.elements[12]).toBe(45);
    expect(rgb.getHexString()).toBe('0055cc');
    await move(game,0);
    const [back]=draw(game).meshes;
    expect(back).toBe(mesh);
    expect(back.count).toBe(7);
    back.getMatrixAt(6,pose);
    back.getColorAt(6,rgb);
    expect(pose.elements[12]).toBe(7);
    expect(rgb.getHexString()).toBe('dd3300');
    expect(game.instanceStats).toMatchObject({instances:7,batches:1,reusedBatches:2,pooledBatches:0});
    expect(dispose).not.toHaveBeenCalled();
    game.dispose();
    expect(dispose).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
  });

  it('matches geometry, LOD and exact capacity and flushes the idle pool at scene replacement',async()=>{
    const game=await town([...block(0,5,'sphere'),...block(40,4,'sphere'),...block(80,5)],true);
    const visible=()=>draw(game).meshes.find(b=>b.visible)!;
    const high=visible();
    game.camera.position.z=150;
    const low=visible();
    expect(low.geometry).not.toBe(high.geometry);
    const release=[high,low].map(mesh=>vi.spyOn(mesh,'dispose'));
    game.camera.position.z=7;
    await move(game,40);
    const smaller=visible();
    expect(smaller.geometry).toBe(high.geometry);
    expect(smaller.instanceMatrix.count).toBe(4);
    await move(game,80);
    const box=visible();
    expect(box.geometry).not.toBe(high.geometry);
    expect(game.instanceStats.pooledBatches).toBe(3);
    await move(game,0);
    expect(visible()).toBe(high);
    game.camera.position.z=150;
    expect(visible()).toBe(low);
    expect(game.instanceStats.reusedBatches).toBe(2);
    game.camera.position.z=7;
    await move(game,120);
    expect(draw(game).idle).toHaveLength(4);
    game.sync({...createProject(),nodes:[]});
    game.dispose();
    for(const spy of release)expect(spy).toHaveBeenCalledOnce();
  });

  it('bounds retained batches and releases the oldest through incremental disposal',async()=>{
    const nodes=block(0,132);
    nodes.forEach((node,i)=>node.roughness=Math.floor(i/4)/33);
    const game=await town(nodes);
    const batches=draw(game).meshes;
    expect(batches).toHaveLength(33);
    const oldest=vi.spyOn(batches[0],'dispose'), newest=vi.spyOn(batches[32],'dispose');
    await move(game,80);
    expect(draw(game).idle).toHaveLength(32);
    expect(game.worldStats.unloading).toBe(133);
    expect(oldest).not.toHaveBeenCalled();
    game.updateWorld();
    expect(oldest).toHaveBeenCalledOnce();
    expect(newest).not.toHaveBeenCalled();
    expect(draw(game,'webgl2').idle).toHaveLength(0);
    expect(newest).toHaveBeenCalledOnce();
    game.dispose();
    expect(oldest).toHaveBeenCalledOnce();
    expect(newest).toHaveBeenCalledOnce();
  });

  it('keeps immediate disposal on opt-out',async()=>{
    const game=await town(block(0,4),false,false);
    const release=vi.spyOn(draw(game).meshes[0],'dispose');
    await move(game,40);
    expect(release).toHaveBeenCalledOnce();
    expect(draw(game).idle).toHaveLength(0);
    game.dispose();
  });
});
