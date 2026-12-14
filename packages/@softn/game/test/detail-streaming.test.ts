import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { Game } from '../src/game';
import { GameScene,renderGameFrame } from '../src/scene';
import { createParticles } from '../src/particles';
import { archiveScene,createProject,makeNode,validateProject,type GameNode,type GameProject,type PolygonMesh } from '../src/project';
import {createPrefab,instantiatePrefab} from '../src/prefabs';

const camera={position:[0,0,0] as [number,number,number],target:[0,0,-1] as [number,number,number],fov:90};
const sphere=(id:string,z:number)=>makeNode('sphere',id,{position:[0,0,z]});
function draw(game:GameScene){
  const counts:number[]=[];
  const renderer={render(scene:THREE.Scene){
    for(const o of scene.children)if(o instanceof THREE.Mesh)
      counts.push((o.geometry.index?.count ?? o.geometry.attributes.position.count)/3);
  }} as unknown as THREE.WebGLRenderer;
  renderGameFrame(renderer,game.scene,game.camera);
  return counts;
}
describe('projected detail levels',()=>{
  it('batches three detail levels and restores original geometry and transforms',()=>{
    const project={...createProject(),camera,autoLOD:true,nodes:[sphere('high',-2),sphere('mid',-8),
      sphere('low',-30),sphere('far',-50)]};
    const game=new Game(project);
    const far=game.objects.get('far') as THREE.Mesh;
    const original=far.geometry;
    expect(draw(game).sort((a,b)=>a-b)).toEqual([100,440,1216]);
    expect(game.worldStats).toMatchObject({near:1,medium:1,far:2,trianglesSaved:3008});
    expect(game.instanceStats).toEqual({instances:4,batches:3});
    expect(far.geometry).toBe(original);
    far.position.z=-1;
    draw(game);
    expect(game.worldStats.near).toBe(2);
    expect(far.position.z).toBe(-1);
    game.dispose();
  });
  it('keeps stable detail near the changeover and respects fixed detail and editor mode',()=>{
    const project={...createProject(),camera,autoLOD:true,nodes:[sphere('a',-5),{...sphere('b',-40),fixedDetail:true}]};
    const game=new Game(project),a=game.objects.get('a')!;
    expect(draw(game)).toEqual([440,1216]);
    a.position.z=-3.2;
    expect(draw(game)[0]).toBe(440);
    a.position.z=-2.9;
    expect(draw(game)[0]).toBe(1216);
    a.position.z=-3.5;
    expect(draw(game)[0]).toBe(1216);
    game.dispose();
    const editor=new GameScene(project);
    expect(draw(editor)).toEqual([1216,1216]);
    editor.dispose();
  });
  it('uses orthographic zoom and simplifies a dense static mesh only while drawing',()=>{
    const mesh:PolygonMesh={vertices:[],faces:[]};
    for(let i=0;i<=30;i++)for(let j=0;j<=30;j++){
      mesh.vertices.push([i/30,j/30,0]);
      const k=mesh.vertices.length-1;
      if(i && j)mesh.faces.push([k-32,k-1,k,k-31]);
    }
    const project={...createProject(),camera:{...camera,orthoHeight:80},autoLOD:true,nodes:[
      makeNode('mesh','grid',{mesh,position:[0,0,-8]}),sphere('a',-1),sphere('b',-50)]};
    const game=new Game(project);
    const low=draw(game);
    expect(low[0]).toBeLessThan(300);
    expect(low.slice(1)).toEqual([100,100]);
    game.camera.zoom=20;
    game.camera.updateProjectionMatrix();
    expect(draw(game)).toEqual([1800,1216,1216]);
    game.dispose();
  });
});

function world():GameProject {
  return {...createProject(),camera,streaming:{cellSize:10,radius:1},nodes:[
    sphere('origin',0),sphere('behind',-5),sphere('next',24),sphere('distant',95),
    {...sphere('pad',-35),resident:true}, {...sphere('coin',100),role:'pickup'},
    {...sphere('rain',-90),particles:{...createParticles('Rain'),collisions:[{type:'object',target:'bowl'}]}},
    sphere('bowl',-90),
  ]};
}

function skyline(count:number,rows=[0]) {
  const nodes=rows.flatMap(z=>Array.from({length:count},(_,i)=>
    makeNode('box','roof-'+z+'-'+i,{position:[21,0,z*10+1]})));
  return archiveScene({...createProject(),camera,streaming:{cellSize:10,radius:1},nodes});
}

describe('world cells',()=>{
  it('spreads reads, object construction and complete cell publication across play frames',async()=>{
    const {scene,assets}=skyline(40,[-1,0,1]);
    const read=vi.fn(async(path:string)=>JSON.parse(assets[path]));
    const game=new Game(scene,{loadWorldCell:read});
    game.camera.position.x=10;
    for(let i=0;i<30;i++) {
      const before=game.worldStats.loaded, reads=read.mock.calls.length;
      game.step(1/60);
      await Promise.resolve();
      const {loaded,objects,pending}=game.worldStats;
      expect(loaded-before).toBeLessThanOrEqual(1);
      expect(read.mock.calls.length-reads).toBeLessThanOrEqual(1);
      expect(objects).toBe(loaded*40);
      expect(game.objects.size).toBe(objects);
      expect(loaded+pending).toBe(3);
      if(i<4)expect(loaded).toBe(0);
    }
    expect(read).toHaveBeenCalledTimes(3);
    expect(game.worldStats).toMatchObject({loaded:3,objects:120,pending:0});
    game.dispose();
  });
  it('reads an oversized cell ahead, caps speculative memory and accelerates cheap objects on demand',async()=>{
    const {scene,assets}=skyline(512);
    const read=vi.fn(async(path:string)=>JSON.parse(assets[path]));
    const game=new Game(scene,{loadWorldCell:read});
    const clock=vi.spyOn(performance,'now').mockReturnValue(0);
    try {
      game.camera.position.x=6;
      for(let i=0;i<24;i++) {
        game.step(1/60);
        await Promise.resolve();
      }
      expect(read).toHaveBeenCalledOnce();
      expect(game.worldStats.loaded).toBe(0);
      game.camera.position.x=10;
      for(let i=0;i<12;i++)game.step(1/60);
      // 128 prepared objects plus 12 slices of 32. Publication gets its
      // own update even when construction costs less than the time budget.
      expect(game.worldStats.loaded).toBe(0);
      game.step(1/60);
      expect(game.worldStats).toMatchObject({loaded:1,pending:0,objects:512});
      expect(read).toHaveBeenCalledOnce();
    } finally {
      clock.mockRestore();
      game.dispose();
    }
  });
  it('prefetches a bounded leading edge without exposing it or blocking readiness',async()=>{
    const {scene,assets}=skyline(64,[-1,0,1]);
    const read=vi.fn(async(path:string)=>JSON.parse(assets[path]));
    const game=new Game(scene,{loadWorldCell:read});
    expect(read).not.toHaveBeenCalled();
    game.camera.position.x=6;
    for(let i=0;i<60;i++) {
      game.updateWorld();
      await Promise.resolve();
    }
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls[0][0]).toBe('world/2_0.json');
    expect(game.worldStats).toMatchObject({loaded:0,pending:0});
    expect(game.objects.size).toBe(0);
    game.camera.position.x=10;
    game.updateWorld();
    // The first cell is already built. The remaining row can load even
    // without another update, as needed during startup and manual travel.
    expect(game.worldStats).toMatchObject({loaded:1,pending:2,objects:64});
    await game.worldReady();
    expect(read).toHaveBeenCalledTimes(3);
    expect(game.worldStats).toMatchObject({loaded:3,pending:0,objects:192});
    game.dispose();
  });
  it('releases partially prepared scenery on a reversal and on disposal',async()=>{
    const {scene,assets}=skyline(11);
    const game=new Game(scene,{loadWorldCell:async path=>JSON.parse(assets[path])});
    const disposed=vi.spyOn(THREE.MeshStandardMaterial.prototype,'dispose');
    let now=0;
    const clock=vi.spyOn(performance,'now').mockImplementation(()=>now+=.5);
    try {
      for(const x of [6,7]) {
        game.camera.position.x=x;
        game.updateWorld();
        await Promise.resolve();
        game.updateWorld(); // validate
        game.updateWorld(); // first construction slice
        expect(game.objects.size).toBe(0);
        if(x===6) {
          game.camera.position.x=2;
          game.updateWorld();
        } else game.dispose();
        expect(disposed).toHaveBeenCalledTimes(4);
        disposed.mockClear();
      }
    } finally {
      clock.mockRestore();
      disposed.mockRestore();
      game.dispose();
    }
  });
  it('cancels a speculative request and ignores its late failure after reentry',async()=>{
    const {scene,assets}=skyline(3);
    let reject!:(error:Error)=>void, signal:AbortSignal|undefined;
    const game=new Game(scene,{loadWorldCell:async(path,_cell,request)=>{
      if(signal)return JSON.parse(assets[path]);
      signal=request;
      return new Promise((_,fail)=>{reject=fail;});
    }});
    game.camera.position.x=6;
    game.updateWorld();
    await game.worldReady();
    expect(signal?.aborted).toBe(false);
    game.camera.position.x=-50;
    game.updateWorld();
    expect(signal?.aborted).toBe(true);
    game.camera.position.x=10;
    game.updateWorld();
    reject(new Error('stale'));
    await game.worldReady();
    expect(game.worldStats).toMatchObject({loaded:1,pending:0,objects:3,errors:0});
    game.dispose();
  });
  it('validates read-ahead cells and retries a corrupt speculative result on demand',async()=>{
    const {scene,assets}=skyline(1);
    const read=vi.fn(async(path:string)=>JSON.parse(assets[path])).mockResolvedValueOnce([sphere('wrong',0)]);
    const game=new Game(scene,{loadWorldCell:read});
    game.camera.position.x=6;
    game.updateWorld();
    await Promise.resolve();
    game.updateWorld();
    expect(game.worldStats.errors).toBe(0);
    game.camera.position.x=12;
    game.updateWorld();
    await game.worldReady();
    expect(read).toHaveBeenCalledTimes(2);
    expect(game.objects.has('wrong')).toBe(false);
    expect(game.objects.has('roof-0-0')).toBe(true);
    game.dispose();
  });
  it('keeps pinned objects, effects, colliders and pickups active, and releases distant cells after the retention margin',()=>{
    const p=world(), game=new Game(p);
    const first=game.objects.get('origin') as THREE.Mesh;
    const dispose=vi.spyOn(first.geometry,'dispose');
    expect(game.worldStats).toMatchObject({cells:4,loaded:2,objects:2});
    for(const id of ['coin','pad','rain','bowl'])expect(game.objects.has(id)).toBe(true);
    game.camera.position.z=20;
    game.step(0);
    expect(game.objects.get('origin')).toBe(first);
    game.camera.position.z=30;
    game.step(0);
    expect(dispose).toHaveBeenCalledOnce();
    expect(game.objects.has('origin')).toBe(false);
    game.camera.position.z=0;
    game.restart();
    expect(game.objects.get('origin')).not.toBe(first);
    game.dispose();
  });
  it('restores the starting cells on a scripted restart without requiring play frames',async()=>{
    const {scene,assets}=archiveScene(world());
    const game=new Game(scene,{
      loadWorldCell:async path=>JSON.parse(assets[path]),
      start:g=>{g.camera.position.z=0;},
    });
    await game.worldReady();
    game.camera.position.z=95;
    game.updateWorld();
    await game.worldReady();
    expect(game.objects.has('origin')).toBe(false);
    game.restart();
    // The debugger can keep the frame loop paused during a restart.
    await vi.waitFor(()=>expect(game.worldStats).toMatchObject({loaded:2,pending:0}));
    expect(game.objects.has('origin')).toBe(true);
    expect(game.objects.has('distant')).toBe(false);
    game.dispose();
  });
  it('loads signed cell paths and ignores stale reads after teleport and disposal',async()=>{
    const {scene,assets}=archiveScene(world());
    expect(Object.keys(assets)).toContain('world/0_-1.json');
    const resolve=new Map<string,()=>void>();
    const game=new Game(scene,{loadWorldCell:path=>new Promise(done=>resolve.set(path,()=>done(JSON.parse(assets[path]))))});
    expect(game.worldStats.pending).toBe(2);
    game.camera.position.z=95;
    game.updateWorld();
    for(const send of resolve.values())send();
    await game.worldReady();
    expect(game.objects.has('distant')).toBe(true);
    expect(game.objects.has('origin')).toBe(false);
    game.camera.position.z=0;
    game.updateWorld();
    const settled=game.worldReady();
    game.dispose();
    for(const send of resolve.values())send();
    await settled;
    expect(game.objects.size).toBe(0);
  });
  it('rejects invalid indexes, corrupt cells and bad settings and allows explicit retries',async()=>{
    const {scene,assets}=archiveScene(world());
    for(const bad of [{autoLOD:1},{lodBias:0},{streaming:{cellSize:0,radius:1}},{occlusionCulling:0},
      {worldCells:[{x:0,z:1,ids:['rain']}]},{worldCells:[{x:0,z:1,ids:['../outside']}]}])
      expect(()=>validateProject({...scene,...bad})).toThrow();
    const error=vi.spyOn(console,'error').mockImplementation(()=>{});
    let failed=true;
    const game=new Game(scene,{loadWorldCell:async path=>failed?[sphere('unexpected',0)]:JSON.parse(assets[path])});
    await game.worldReady();
    expect(game.worldStats.errors).toBe(2);
    expect(game.objects.has('unexpected')).toBe(false);
    failed=false;
    game.retryWorld();
    await game.worldReady();
    expect(game.worldStats).toMatchObject({errors:0,loaded:2,pending:0});
    game.dispose();
    error.mockRestore();
  });
  it('remaps linked GPU collision targets when copying prefabs',()=>{
    const nodes:GameNode[]=world().nodes.slice(-2);
    const prefab=createPrefab('rain unit',nodes);
    const copy=instantiatePrefab(createProject(),prefab);
    expect(copy[0].particles!.collisions![0]).toMatchObject({type:'object',target:copy[1].id});
  });
});
