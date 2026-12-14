import {afterEach,describe,expect,it,vi} from 'vitest';
import {cellPath,Game,validateProject,type GameHooks,type GameNode} from '@softn/game';
import {cloudPost} from '../../../examples/game-studio/Cloud-Post';
import {gameFiles} from '../src/bundle';

async function setup() {
  const project=cloudPost();
  const files=gameFiles(project);
  const url='data:text/javascript;charset=utf-8,'+encodeURIComponent(String(files['game.js']));
  const hooks:GameHooks=await import(/* @vite-ignore */ url);
  const score={textContent:''},message={textContent:''};
  vi.stubGlobal('document',{getElementById:(id:string)=>id==='score'?score:message});
  const game=new Game(project,hooks);
  function waitFor(text:string) {
    for(let i=0;i<160 && !message.textContent.includes(text);i++)game.step(.05);
    expect(message.textContent).toContain(text);
  }
  function drop(){
    game.setKey(' ',true);
    game.setKey(' ',false);
    waitFor('Mail away!');
  }
  game.restart();
  return {game,score,message,waitFor,drop};
}

afterEach(()=>vi.unstubAllGlobals());

describe('Cloud Post',()=>{
  it('packs the city by grid cell and keeps the ship and fountain targets resident',()=>{
    const project=cloudPost();
    const files:Record<string,string>=gameFiles(project);
    const scene=validateProject(JSON.parse(files['scene.json']));
    expect(scene).toMatchObject({autoLOD:true,occlusionCulling:true,streaming:{cellSize:24,radius:2}});
    expect(scene.worldCells!.length).toBeGreaterThan(18);
    expect(scene.nodes.length).toBeLessThan(90);
    const ids=new Set(scene.nodes.map(n=>n.id));
    for(const target of ['Ship-Canvas','Parcel','Jet-5','Bowl-5','Sent-5'])expect(ids.has(target)).toBe(true);
    for(const cell of scene.worldCells!){
      const nodes:GameNode[]=JSON.parse(files[cellPath(cell)]);
      expect(nodes.map(n=>n.id)).toEqual(cell.ids);
      for(const n of nodes){
        expect(Math.floor(n.position[0]/24)).toBe(cell.x);
        expect(Math.floor(n.position[2]/24)).toBe(cell.z);
        ids.add(n.id);
      }
    }
    expect(ids.size).toBe(project.nodes.length);
  });

  it('loads the exported skyline on demand and retires the first district',async()=>{
    const files:Record<string,string>=gameFiles(cloudPost());
    const scene=validateProject(JSON.parse(files['scene.json']));
    const game=new Game(scene,{loadWorldCell:async path=>JSON.parse(files[path])});
    try {
      await game.worldReady();
      expect(game.worldStats.loaded).toBeGreaterThan(0);
      expect(game.worldStats.loaded).toBeLessThan(game.worldStats.cells);
      expect(game.objects.has('Palace-1')).toBe(true);
      expect(game.objects.has('Palace-23')).toBe(false);
      const airship=game.objects.get('Ship-Canvas');
      game.camera.position.x=170;
      game.updateWorld();
      await game.worldReady();
      expect(game.worldStats.errors).toBe(0);
      expect(game.objects.has('Palace-1')).toBe(false);
      expect(game.objects.has('Palace-23')).toBe(true);
      expect(game.objects.get('Ship-Canvas')).toBe(airship);
    }finally{game.dispose();}
  });

  it('delivers all six parcels, visits the final district and resets',async()=>{
    const {game,score,waitFor,drop}=await setup();
    try {
      game.setKey('d',true);
      for(let dock=0;dock<6;dock++){
        waitFor('Space to deliver');
        expect(game.score).toBe(dock);
        drop();
      }
      waitFor('Perfect delivery!');
      expect(score.textContent).toContain('6 / 6');
      expect(game.objects.get('Sent-5')?.visible).toBe(true);
      expect(game.camera.position.x).toBeGreaterThan(168);
      expect(game.objects.has('Palace-23')).toBe(true);
      expect(game.objects.has('Palace-1')).toBe(false);
      game.restart();
      expect(game.objects.has('Palace-1')).toBe(true);
      expect(game.camera.position.x).toBeCloseTo(4.23);
      expect(game.objects.get('Sent-5')?.visible).toBe(false);
      expect(game.objects.get('Parcel')?.visible).toBe(true);
    }finally{game.dispose();}
  });

  it('lets a missed parcel splash, turn back, and still complete the route',async()=>{
    const {game,waitFor,drop}=await setup();
    try {
      const bursts=vi.spyOn(game,'emit');
      drop();
      waitFor('Hold D');
      expect(bursts).toHaveBeenCalledWith('Splash');
      game.setKey('arrowright',true);
      waitFor('Hold A');
      expect(game.score).toBe(0);
      game.setKey('arrowright',false);
      game.setKey('a',true);
      waitFor('Space to deliver');
      drop();
      game.setKey('a',false);
      game.setKey('d',true);
      for(let i=1;i<6;i++){
        waitFor('Space to deliver');
        drop();
      }
      waitFor('All mail delivered!');
      expect(game.score).toBe(6);
    }finally{game.dispose();}
  });
});
