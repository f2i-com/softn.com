import * as THREE from 'three';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {GameScene} from '../src/scene';
import {meshGeometry,validateMesh} from '../src/modeling';
import {PolygonPreparation,preparedBounds,checkedCorners} from '../src/mesh-preparation';
import {archiveScene,createProject,makeNode,type PolygonMesh} from '../src/project';

const panel=():PolygonMesh=>({
  vertices:[[0,0,0],[2,0,.2],[2,1,.3],[1,.5,.1],[0,1,0],[1,1,2],[-1,4,3]],
  faces:Array.from({length:1024},(_,i)=>[[0,1,2,3,4],[4,3,2,1,0],[1,5,0],[5,4,0]][i%4]),
});

async function setup(bad=false) {
  vi.useFakeTimers();
  vi.stubGlobal('__SOFTN_GAME_GUEST__',true);
  const nodes=[makeNode('mesh','panel',{mesh:panel(),position:[21,0,1]})];
  const {scene,assets}=archiveScene({...createProject(),nodes,camera:{position:[0,0,0],target:[0,0,-1]},
    streaming:{cellSize:10,radius:1}});
  const game=new GameScene(scene,undefined,true,async path=>{
    const payload=JSON.parse(assets[path]);
    if(bad)payload[0].mesh.faces.at(-1)[0]=999;
    return payload;
  },true);
  game.camera.position.x=10;
  game.updateWorld();
  await Promise.resolve();
  game.updateWorld();
  return game;
}

afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();vi.unstubAllGlobals();});

describe('archive polygon preparation',()=>{
  it('produces identical Float32 geometry and face maps across multiple timer turns',async()=>{
    const game=await setup();
    const expected=meshGeometry(panel());
    try {
      expect(vi.getTimerCount()).toBe(1);
      vi.advanceTimersToNextTimer();
      expect(vi.getTimerCount()).toBe(1);
      expect(game.objects.size).toBe(0);
      expect(game.scene.userData.softnUpcomingGeometry()).toBeUndefined();
      vi.runAllTimers();
      expect(game.objects.size).toBe(0);
      game.updateWorld();
      const geometry:THREE.BufferGeometry=game.scene.userData.softnUpcomingGeometry();
      expect(geometry.userData.polygons).toEqual(expected.userData.polygons);
      for(const key of ['position','normal','uv'])expect(geometry.attributes[key].array).toEqual(expected.attributes[key].array);
      expected.computeBoundingBox();
      expect(preparedBounds(geometry)).toEqual(expected.boundingBox);
      const compute=vi.spyOn(geometry,'computeBoundingBox');
      game.updateWorld();
      expect((game.objects.get('panel') as THREE.Mesh).geometry).toBe(geometry);
      expect(compute).not.toHaveBeenCalled();
      expect(preparedBounds(geometry)).toBeUndefined();
      expect(game.worldStats).toMatchObject({loaded:1,objects:1,pending:0});
    } finally {game.dispose();expected.dispose();}
  });

  it('retains synchronous checks for edits and invalidates bounds after an attribute change',()=>{
    const mesh=panel();
    const node=makeNode('mesh','panel',{mesh});
    const task=new PolygonPreparation([node]);
    let steps=1;
    while(!task.step())steps++;
    expect(steps).toBeGreaterThan(100);
    const result=task.geometries.get(node)!;
    expect(preparedBounds(result)).toBeDefined();
    result.attributes.position.needsUpdate=true;
    expect(preparedBounds(result)).toBeUndefined();
    expect(checkedCorners(mesh)).toBeUndefined();
    mesh.faces[0]=[0,1,1];
    expect(()=>validateMesh(mesh)).toThrow(/repeated/);
    task.dispose();
  });

  it.each(['reverse','dispose','ready'])('cancels the timer on %s',async action=>{
    const game=await setup();
    try {
      vi.advanceTimersToNextTimer();
      expect(vi.getTimerCount()).toBe(1);
      if(action==='reverse') {
        game.camera.position.x=-60;
        game.updateWorld();
      } else if(action==='dispose')game.dispose();
      else await game.worldReady();
      expect(vi.getTimerCount()).toBe(0);
      expect(game.objects.size).toBe(action==='ready' ? 1 : 0);
    } finally {game.dispose();}
  });

  it('isolates a corrupt face and discards timer work without exposing partial geometry',async()=>{
    const error=vi.spyOn(console,'error').mockImplementation(()=>{});
    const game=await setup(true);
    try {
      vi.runAllTimers();
      game.updateWorld();
      expect(error).toHaveBeenCalledOnce();
      expect(game.worldStats).toMatchObject({loaded:0,pending:0,errors:1});
      expect(game.objects.size).toBe(0);
    } finally {game.dispose();}
  });
});
