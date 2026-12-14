import {describe,expect,it} from 'vitest';
import {Object3D} from 'three';
import {Game,GameScene,MotionPlayer,MotionStack,createProject,bindRig,createRig,primitiveMesh,makeNode,
  validateProject,archiveScene,removeMotionNode,type MotionGraph,type GameProject,type MotionClip,type MotionMask} from '../src';

function setup():GameProject {
  const clip:MotionClip={name:'Stride',duration:2,tracks:[{node:'actor',keys:[
    {time:0,position:[5,0,0],rotation:[0,0,30],scale:[2,2,2]},{time:2,position:[9,0,0]}
  ]}]};
  return {...createProject(),nodes:[makeNode('box','actor',{position:[2,0,0],rotation:[0,0,10]})],
    motion:{clips:[clip]},motionLayers:[{id:'arms',name:'Arms',graph:{
      clips:[{name:'Raise',duration:1,tracks:[{node:'actor',keys:[
        {time:0,position:[4,0,0],rotation:[0,0,90],scale:[3,1,1],visible:false}
      ]}]}],layer:{mode:'additive',weight:.5,mask:[{node:'actor',channels:['position','rotation','scale']}]}
    }}]};
}

describe('motion stack',()=>{
  it('composes translation, local rotations and scale from rest without feeding back or touching masked visibility',()=>{
    const p=setup(), scene=new GameScene(validateProject(p));
    const actor=scene.objects.get('actor')!;
    try {
      scene.pauseMotion('arms');
      for (let i=1;i<=100;i++) scene.updateEffects(i/100);
      expect(actor.position.x).toBeCloseTo(8);
      expect(actor.rotation.z).toBeCloseTo(70*Math.PI/180);
      expect(actor.scale.toArray()).toEqual([4,2,2]);
      expect(actor.visible).toBe(true);
      scene.seekMotion(.5);
      expect(actor.position.x).toBeCloseTo(7);
      expect(scene.setMotionWeight(0,'arms')).toBe(true);
      expect(actor.position.x).toBeCloseTo(6);
      expect(scene.setMotionWeight(1.1,'arms')).toBe(false);
      expect(scene.motionState('arms')?.weight).toBe(0);
      expect(archiveScene(p).scene.motionLayers?.[0].graph.layer?.weight).toBe(.5);
    } finally { scene.dispose(); }
  });

  it('preserves excluded channels under partial override and restores authored values on restart',()=>{
    const p=setup();
    p.motionLayers![0].graph.layer={mode:'override',weight:.25,mask:[{node:'actor',channels:['position']}]};
    const game=new Game(p);
    try {
      const actor=game.objects.get('actor')!;
      expect(actor.position.x).toBeCloseTo(4.75);
      expect(actor.scale.x).toBe(2);
      game.setMotionWeight(1,'arms');
      expect(actor.position.x).toBe(4);
      game.restart();
      expect(actor.position.x).toBeCloseTo(4.75);
    } finally { game.dispose(); }
  });

  it('combines only the selected bone on top of a lower pose and preserves root channels',()=>{
    const mesh=primitiveMesh('box');
    const actor=bindRig(makeNode('mesh','actor',{mesh}),createRig(mesh,2,1));
    const stack=new MotionStack(), objects=new Map([['actor',new Object3D()]]);
    const graph=(spin:number):MotionGraph=>({clips:[{name:'Pose',duration:1,tracks:[{node:'actor',keys:[],
      pose:[0,1].map(bone=>({time:0,bone,rotation:[0,0,spin],translation:[spin/90,0,0]}))}]}]});
    const base=new MotionPlayer(graph(30),[actor],objects,stack);
    const upper=new MotionPlayer({...graph(90),layer:{weight:.5,mode:'additive',mask:[
      {node:'actor',channels:[],bones:[1]}]}},[actor],objects,stack,'upper');
    upper.update(.3);
    const [root,tip]=base.skin('actor')!.pose;
    expect(root[3]).toBeCloseTo(Math.sin(Math.PI/12));
    expect(tip[3]).toBeCloseTo(Math.sin(75*Math.PI/360));
    expect(root[5]).toBeCloseTo(1/3);
    expect(tip[5]).toBeCloseTo(1/3+.5);
  });

  it('preserves a local rig animation under a bone-only additive layer',()=>{
    const mesh=primitiveMesh('box');
    const actor=bindRig(makeNode('mesh','actor',{mesh}),createRig(mesh,2,1));
    const clip:MotionClip={name:'Wave',duration:1,tracks:[{node:'actor',keys:[],pose:[
      {time:0,bone:1,rotation:[0,0,30],translation:[1,0,0]}
    ]}]};
    const player=new MotionPlayer({clips:[clip],layer:{mode:'additive',mask:[{node:'actor',bones:[1]}]}},
      [actor],new Map([['actor',new Object3D()]]));
    const lower=[[0,0,0,0,1,2,0,0,1,1,1],[1,0,0,0,1,4,0,0,1,1,1]];
    const output=player.skin('actor',lower)!.pose;
    expect(output[0]).toEqual(lower[0]);
    expect(output[1][5]).toBe(5);
    expect(lower[1][5]).toBe(4);
  });

  it('delivers forward marker crossings once, including loop seams, pause, seek and restart',()=>{
    const p=setup(), trace:string[]=[];
    const clip=p.motionLayers![0].graph.clips[0];
    clip.duration=.125;
    clip.events=[{time:0,name:'start'},{time:.0625,name:'hit',args:[3]},{time:.125,name:'end'}];
    const game=new Game(p,{motionEvent:(_,e)=>trace.push(e.layer+':'+e.name)});
    try {
      game.step(.0625);
      expect(trace).toEqual(['arms:start','arms:hit']);
      expect(game.motionEvents()[1]).toMatchObject({args:[3],weight:.5,clip:'Raise'});
      game.step(.0625);
      expect(trace.slice(2)).toEqual(['arms:end','arms:start']);
      game.pauseMotion('arms');
      game.seekMotion(.0625,'arms');
      game.step(.1);
      expect(game.motionEvents()).toEqual([]);
      game.playMotion(undefined,0,'arms');
      game.step(.03125);
      expect(trace).toHaveLength(4);
      game.restart();
      game.step(.05);
      expect(trace.slice(4)).toEqual(['arms:start']);
      game.setMotionWeight(0,'arms');
      game.step(.1);
      expect(game.motionEvents()).toEqual([]);
    } finally {game.dispose();}
  });

  it('caps repeated events in a large time step and cleans or rejects broken masks',()=>{
    const p=setup();
    const g=p.motionLayers![0].graph;
    g.clips[0].events=[{time:.5,name:'hit'}];
    const scene=new GameScene(validateProject(p));
    scene.updateEffects(1e6);
    expect(scene.motionEvents()).toHaveLength(64);
    scene.dispose();
    expect(removeMotionNode(g,'actor')!.layer?.mask).toEqual([]);
    for (const mask of [[{node:'missing'}],[{node:'actor',bones:[99]}],[{node:'actor',channels:['scale','scale']}]] as MotionMask[][]) {
      g.layer={mask};
      expect(()=>validateProject(p)).toThrow(/mask/);
    }
    g.layer=undefined;
    g.clips[0].events=[{time:.7,name:'a'},{time:.6,name:'b'}];
    expect(()=>validateProject(p)).toThrow(/events/);
  });
});
