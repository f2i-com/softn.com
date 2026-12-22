import {afterEach,describe,expect,it,vi} from 'vitest';
import {cellPath,Game,GameScene,validateProject,type GameHooks,type GameNode} from '@softn/game';
import type {BufferGeometry,Points,ShaderMaterial} from 'three';
import {cloudPost} from '../../../examples/game-studio/Cloud-Post';
import {gameFiles} from '../src/bundle';

function jet(game:Game,index:number) {
  return game.scene.getObjectByName('Particles Jet-'+index) as Points<BufferGeometry,ShaderMaterial>;
}

function resize(game:Game,aspect:number) {
  game.camera.aspect=aspect;
  game.camera.updateProjectionMatrix();
  game.step(.05);
}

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

  it('finishes the exported districts under sustained load without losing the last apron',async()=>{
    const files:Record<string,string>=gameFiles(cloudPost());
    const scene=validateProject(JSON.parse(files['scene.json']));
    const game=new GameScene(scene,undefined,true,async path=>JSON.parse(files[path]),true);
    const budget=game.frameBudget!;
    let time=0;
    const clock=vi.spyOn(performance,'now').mockImplementation(()=>time+=.2);
    try {
      await game.worldReady();
      const start=game.camera.position.x;
      let waiting=0;
      // Simulate 25 Hz with a 27 ms submission. After the initial pressure
      // samples, travel at 16 units/s and let the final district settle.
      for(let i=0;i<500;i++){
        time=i*40;
        budget.begin(time,40);
        time+=4;
        const distance=Math.min(168,Math.max(0,i-4)*.64);
        game.camera.position.x=start+distance;
        game.updateWorld();
        await Promise.resolve();
        budget.finish(i*40+6,i*40+33);
        if(game.worldStats.pending)waiting++;
        else if(distance===168)break;
      }
      expect(waiting).toBeLessThan(200);
      expect(game.worldStats).toMatchObject({loaded:14,objects:210,errors:0,pending:0});
      expect(game.objects.has('Palace-23')).toBe(true);
      expect(game.objects.has('Palace-1')).toBe(false);
    }finally{
      clock.mockRestore();
      game.dispose();
    }
  });

  it('skips distant spray and resumes its original clock when the view widens',async()=>{
    const {game}=await setup();
    try {
      const nearby=jet(game,0),next=jet(game,1);
      resize(game,1);
      expect(game.particleCount).toBe(780);
      expect(nearby.visible).toBe(true);
      expect(next.visible).toBe(false);
      for(let i=0;i<20;i++)game.step(.05);
      resize(game,8);
      expect(next.visible).toBe(true);
      expect(next.material.uniforms.clock.value).toBeCloseTo(game.time);
      expect(next.material.uniforms.clock.value).toBe(nearby.material.uniforms.clock.value);
      resize(game,1);
      expect(next.visible).toBe(false);
      expect(game.objects.get('Jet-1')?.visible).toBe(true);
    }finally{game.dispose();}
  });

  it('keeps the spray in phase when flying back to an earlier dock',async()=>{
    const {game,waitFor,drop}=await setup();
    try {
      const first=jet(game,0);
      game.setKey('d',true);
      for(let i=0;i<2;i++) {
        waitFor('Space to deliver');
        drop();
      }
      waitFor('Space to deliver');
      expect(first.visible).toBe(false);
      game.setKey('d',false);
      game.setKey('a',true);
      for(let i=0;i<160 && !first.visible;i++)game.step(.05);
      expect(first.visible).toBe(true);
      expect(first.material.uniforms.clock.value).toBeCloseTo(game.time);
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
      expect(jet(game,5).visible).toBe(true);
      expect(jet(game,0).visible).toBe(false);
      resize(game,16);
      expect(jet(game,0).visible).toBe(true);
      resize(game,1);
      expect(jet(game,0).visible).toBe(false);
      game.restart();
      game.step(0);
      expect(jet(game,0).visible).toBe(true);
      expect(jet(game,5).visible).toBe(false);
      expect(jet(game,0).material.uniforms.clock.value).toBe(0);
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
      waitFor('Fly right');
      expect(bursts).toHaveBeenCalledWith('Splash');
      game.setKey('arrowright',true);
      waitFor('Fly back');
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
