import { afterEach, expect, it, vi } from 'vitest';
import { Game,renderGameFrame,archiveScene,parseModel,disposeModel,type GameHooks } from '@softn/game';
import * as THREE from 'three';
import { mantaSchool } from '../../../examples/game-studio/Manta-School';
import { skinVariant } from '../../../packages/@softn/container/src/skin-detail';

afterEach(()=>vi.unstubAllGlobals());

it('shares a single uploaded skin, renders fewer distant triangles, collects the pearls and restarts',async()=>{
  const project=mantaSchool();
  const archive=archiveScene(project);
  expect(Object.keys(archive.assets).filter(k=>k.startsWith('models/'))).toEqual(['models/ray0.gltf']);
  expect(archive.scene.nodes[1].model?.archiveId).toBe('ray0');
  vi.stubGlobal('ProgressEvent',class {});
  const {scene}=await parseModel(project.nodes[0].model!.source);
  const mesh=scene.getObjectByProperty('isSkinnedMesh',true) as THREE.SkinnedMesh;
  const near=mesh.geometry;
  const mid=skinVariant(THREE,near,1),far=skinVariant(THREE,near,2);
  expect(far.index!.count).toBeLessThan(mid.index!.count);
  expect(mid.index!.count).toBeLessThan(near.index!.count);
  disposeModel(scene);
  const url='data:text/javascript;charset=utf-8,'+encodeURIComponent(project.code!);
  const hooks:GameHooks=await import(/* @vite-ignore */ url);
  const hud={score:{textContent:''},message:{textContent:''}};
  vi.stubGlobal('document',{getElementById:(id:keyof typeof hud)=>hud[id]});
  const game=new Game(project,hooks);
  try {
    game.camera.aspect=16/9;
    game.camera.updateProjectionMatrix();
    game.restart();
    expect(hud.message.textContent).toContain('Space to boost');
    const travel=(key:string,distance:number)=>{
      game.keys.add(key);
      for(let i=0;i<Math.round(distance*60/7);i++)game.step(1/60);
      game.keys.delete(key);
    };
    travel('w',8);
    expect(hud.score.textContent).toBe('1 / 3');
    expect(game.animationStats.skipped).toBeGreaterThan(0);
    travel('a',4);travel('w',13);
    expect(hud.score.textContent).toBe('2 / 3');
    travel('d',8);travel('w',13);
    expect(hud.message.textContent).toContain('Sun pearls recovered');
    game.restart();
    expect(hud.score.textContent).toBe('0 / 3');
    expect(game.objects.get('pearl2')!.visible).toBe(true);
    // Let the asynchronous browser model loader finish before removing its test globals.
    await vi.waitFor(()=>expect(game.objects.get('ray29')!.children.length).toBe(1));
  } finally { game.dispose(); }
});

it('boosts on touch, gives the guide room and clears boost on replay', async()=>{
  const project=mantaSchool();
  vi.stubGlobal('ProgressEvent',class {});
  vi.stubGlobal('matchMedia',(query:string)=>({matches:query==='(pointer: coarse)'}));
  const hud={score:{textContent:''},message:{textContent:''},jump:{textContent:'Jump'}};
  vi.stubGlobal('document',{getElementById:(id:keyof typeof hud)=>hud[id]});
  const url='data:text/javascript;charset=utf-8,'+encodeURIComponent(project.code!)+'#touch';
  const game=new Game(project,await import(/* @vite-ignore */ url));
  try {
    // As a page with a touch screen has it.
    game.input.device='touch';
    game.restart();
    expect(hud.jump.textContent).toBe('Boost');
    expect(hud.message.textContent).toBe('Swim to the sun pearls   ·   Arrows');
    const guide=game.objects.get('ray0')!;
    game.setKey(' ',true);
    game.setKey('w',true);
    for(let i=0;i<60;i++)game.step(1/60);
    expect(guide.position.z).toBeLessThan(-10);
    expect(hud.score.textContent).toBe('1 / 3');
    game.restart();
    game.setKey('w',true);
    game.step(1/60);
    expect(guide.position.z).toBeCloseTo(-7/60);
    const neighbour=game.objects.get('ray1')!;
    guide.position.copy(neighbour.position);
    game.step(1/60);
    expect(neighbour.position.x-guide.position.x).toBeGreaterThan(4);
    await vi.waitFor(()=>expect(game.objects.get('ray29')!.children.length).toBe(1));
  } finally {game.dispose();}
});

it('keeps reef batches available for a boosted swim out and back',()=>{
  vi.stubGlobal('__SOFTN_GAME_GUEST__',true);
  const project=mantaSchool();
  project.nodes=project.nodes.filter(n=>n.id.startsWith('stone') || n.id.startsWith('frond'));
  const game=new Game(project);
  const uploaded=new Set<THREE.Object3D>();
  const renderer={render(scene:THREE.Scene){
    for(const child of scene.children)if(child instanceof THREE.InstancedMesh)uploaded.add(child);
  }} as unknown as THREE.WebGLRenderer;
  try {
    const draw=(z:number)=>{
      game.camera.position.z=z+8.8;
      game.camera.lookAt(0,.2,z-3.4);
      renderGameFrame(renderer,game.scene,game.camera);
      expect(game.instanceStats.instances).toBe(project.nodes.length);
    };
    draw(0);
    const initial=uploaded.size;
    expect(initial).toBeGreaterThan(0);
    for(let z=-1;z>=-50;z--)draw(z);
    for(let z=-49;z<=0;z++)draw(z);
    expect(uploaded.size).toBe(initial);
  } finally {game.dispose();}
});
