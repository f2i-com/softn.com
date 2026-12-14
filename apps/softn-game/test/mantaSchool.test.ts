import { afterEach, expect, it, vi } from 'vitest';
import { Game,archiveScene,parseModel,disposeModel,type GameHooks } from '@softn/game';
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
