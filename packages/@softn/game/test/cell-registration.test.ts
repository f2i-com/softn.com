import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { archiveScene, createProject, makeNode } from '../src/project';
import { GameScene, renderGameFrame } from '../src/scene';

function world(count=128,adaptive=false) {
  const nodes=Array.from({length:count},(_,i)=>makeNode('sphere','b'+i,{
    position:[21+(i*37%count)/count,0,1],
  }));
  const {scene,assets}=archiveScene({...createProject(),nodes,autoLOD:true,sharePrimitives:true,
    camera:{position:[1,0,6],target:[1,0,1]},occlusionCulling:true,
    streaming:{cellSize:10,radius:1}});
  return new GameScene(scene,undefined,true,async path=>JSON.parse(assets[path]),adaptive);
}

async function enter(game:GameScene) {
  game.camera.position.x=21;
  game.updateWorld();
  await Promise.resolve();
}

function draw(game:GameScene) {
  let batches:THREE.InstancedMesh[]=[];
  const renderer={softnBackend:'webgpu',render(scene:THREE.Scene) {
    batches=scene.children.filter((o):o is THREE.InstancedMesh=>o instanceof THREE.InstancedMesh);
  }};
  renderGameFrame(renderer as unknown as THREE.WebGLRenderer,game.scene,game.camera);
  return batches;
}

function advance(game:GameScene,frames:number) {
  for(let i=0;i<frames;i++)game.updateWorld();
}

beforeEach(()=>{
  vi.stubGlobal('__SOFTN_GAME_GUEST__',true);
  vi.spyOn(performance,'now').mockReturnValue(0);
});
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});

describe('large ZIPP cell registration',()=>{
  it.each([false,true])('bounds the updates for a full cell on a coarse clock (adaptive = %s)',async adaptive=>{
    const game=world(512,adaptive);
    await enter(game);
    let updates=0;
    while(game.worldStats.pending && updates<40) {
      expect(game.objects.size).toBe(0);
      game.updateWorld();
      updates++;
    }
    // 16 build slices followed by 4 classification, 7 partitions, 5
    // visibility slices and 1 publish. Manual SDK validation adds a tick.
    expect(updates).toBe(adaptive ? 33 : 34);
    expect(game.objects.size).toBe(512);
    expect(draw(game)).toHaveLength(8);
    game.dispose();
  });

  it('yields between groups when the shared deadline expires and still finishes under pressure',async()=>{
    const game=world(128,true);
    await enter(game);
    advance(game,4);
    // All meshes have been built. Make every subsequent clock check late.
    let now=0;
    vi.mocked(performance.now).mockImplementation(()=>now+=3);
    advance(game,16);
    expect(game.worldStats).toMatchObject({pending:1,objects:0,loaded:0});
    expect(draw(game)).toEqual([]);
    advance(game,24);
    expect(game.worldStats).toMatchObject({pending:0,objects:128,loaded:1});
    expect(draw(game)).toHaveLength(2);
    game.dispose();
  });

  it('keeps IDs, draws and native allocations private until the entire cell is ready',async()=>{
    const game=world();
    const initial=game.scene.children.slice();
    await enter(game);
    let frames=0;
    while(!game.objects.size && frames<32) {
      expect(game.worldStats).toMatchObject({pending:1,loaded:0,objects:0,errors:0});
      expect(draw(game)).toEqual([]);
      expect(game.instanceStats).toMatchObject({instances:0,batches:0});
      expect(game.scene.children).toEqual(initial);
      game.updateWorld();
      frames++;
    }
    // Four build frames alone cannot publish the cell on a coarse clock.
    expect(frames).toBeGreaterThan(6);
    expect(game.objects.size).toBe(128);
    expect(game.worldStats).toMatchObject({pending:0,loaded:1,objects:128});
    expect(game.scene.children.slice(initial.length)).toEqual([...game.objects.values()]);
    const batches=draw(game);
    expect(batches.map(batch=>batch.count)).toEqual([64,64]);
    for(let i=0;i<2;i++) {
      const sources=batches[i].userData.softnInstanceSources as THREE.Object3D[];
      const expected=[...game.objects.values()].filter(o=>(o.position.x<21.5 ? 0 : 1)===i);
      expect(sources.map(o=>o.uuid)).toEqual(expected.map(o=>o.uuid));
    }
    expect(game.worldStats.near).toBe(128);
    game.dispose();
  });

  it('cancels mid-registration, drains immediately on request and reuses only committed batches',async()=>{
    const game=world();
    await enter(game);
    await game.worldReady();
    const original=draw(game);
    for(let i=0;i<2;i++) {
      game.camera.position.x=70;
      game.updateWorld();
      expect(draw(game)).toHaveLength(0);
      await enter(game);
      advance(game,8);
      expect(game.objects.size).toBe(0);
      expect(game.instanceStats.pooledBatches).toBe(2);
      expect(game.instanceStats.reusedBatches ?? 0).toBe(0);
    }
    game.setPlayQuality('performance');
    await game.worldReady();
    expect(game.objects.size).toBe(128);
    expect(new Set(draw(game))).toEqual(new Set(original));
    expect(game.instanceStats).toMatchObject({instances:128,pooledBatches:0,reusedBatches:2});
    for(const batch of original)expect((batch.material as THREE.Material).side).toBe(THREE.FrontSide);
    game.dispose();
  });

  it('honours a child listener installed during staging, including failure and retry',async()=>{
    const game=world();
    const error=vi.spyOn(console,'error').mockImplementation(()=>{});
    await enter(game);
    advance(game,8);
    expect(game.objects.size).toBe(0);
    const listener=vi.fn(()=>{
      if(game.objects.size===128)throw new Error('Injected attachment failure');
    });
    game.scene.addEventListener('childadded',listener);
    await game.worldReady();
    expect(listener).toHaveBeenCalledOnce();
    expect(error).toHaveBeenCalledWith(expect.any(String),expect.stringContaining('Injected attachment failure'));
    expect(game.worldStats).toMatchObject({objects:0,errors:1,loaded:0});
    expect(game.objects.size).toBe(0);
    expect(draw(game)).toEqual([]);
    game.scene.removeEventListener('childadded',listener);
    game.retryWorld();
    await game.worldReady();
    expect(draw(game).map(batch=>batch.count)).toEqual([64,64]);
    game.dispose();
  });
});
