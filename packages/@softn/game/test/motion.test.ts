import { describe,it,expect,vi } from 'vitest';
import { Game,GameScene,createProject,makeNode,archiveScene,primitiveMesh,createRig,bindRig,
  removeMotionNode,sampleMotionTrack,validateProject,type MotionGraph,type MotionClip } from '../src';

const travel = (name:string,dx:number,duration=1):MotionClip => ({name,duration,tracks:[{node:'actor',
  keys:[{time:0,position:[0,0,0]},{time:duration,position:[dx,0,0]}]}]});
const project = (motion:MotionGraph) => ({...createProject(),nodes:[makeNode('box','actor',{position:[2,0,0]})],motion});

describe('Motion playback',() => {
  it('samples sparse channels independently, preserving held keys and the short rotation arc',() => {
    const k = sampleMotionTrack({node:'actor',keys:[
      {time:0,position:[1,0,0],rotation:[0,0,170],visible:false},
      {time:.25,scale:[1,2,3],step:true},
      {time:1,position:[5,0,0],rotation:[0,0,-170],scale:[3,2,1],visible:true}
    ]},.5);
    expect(k.position).toEqual([3,0,0]);
    expect(k.scale).toEqual([1,2,3]);
    expect(k.visible).toBe(false);
    expect(Math.abs(k.rotation![2])).toBeCloseTo(180);
  });

  it('holds one-shot endings, distinguishes seeks and pauses, and releases channels on document edits',()=>{
    const p = project({clips:[{...travel('Door',10),loop:false}]});
    const scene = new GameScene(p);
    const actor = scene.objects.get('actor')!;
    scene.updateEffects(.25);
    expect(actor.position.x).toBe(2.5);
    scene.pauseMotion();
    scene.updateEffects(1.25);
    expect(scene.motionState()).toMatchObject({current:'Door',playing:false,time:.25,ended:false});
    scene.playMotion();
    scene.updateEffects(2.25);
    expect(scene.motionState()).toMatchObject({playing:false,time:1,ended:true});
    expect(actor.position.x).toBe(10);
    expect(scene.playMotion('Absent')).toBe(false);
    scene.seekMotion(.3);
    expect(scene.motionState()?.ended).toBe(false);
    expect(actor.position.x).toBe(3);
    scene.sync({...p,motion:undefined});
    expect(actor.position.x).toBe(2);
    expect(scene.motionState()).toBeUndefined();
    scene.dispose();
  });

  it('uses state rates and normalized phase for a three-sample blend tree and transitions',()=>{
    const p = project({clips:[travel('Idle',0),travel('Trot',4,2),travel('Dash',12,.5)],
      states:[{name:'Move',clip:'Trot',speed:2,blend:{parameter:'pace',points:[
        {at:0,clip:'Idle'},{at:1,clip:'Trot'},{at:2,clip:'Dash'}]}}],
      parameters:{pace:1.5},transitions:[{from:'Idle',to:'Move',parameter:'pace',op:'>=',value:1.5,fade:.5}]});
    const scene = new GameScene(p);
    const actor = scene.objects.get('actor')!;
    scene.updateEffects(.25);
    expect(scene.motionState()?.current).toBe('Move');
    scene.updateEffects(.5);
    expect(scene.motionState()?.transition).toEqual({from:'Idle',weight:.5});
    // .25 cycle * (4 + 12)/2 at half influence.
    expect(actor.position.x).toBeCloseTo(1);
    scene.updateEffects(.75);
    expect(actor.position.x).toBeCloseTo(4);
    scene.setMotionParameter('pace',.25);
    scene.updateEffects(1);
    expect(actor.position.x).toBeCloseTo(.75);
    expect(p.motion.parameters!.pace).toBe(1.5);
    scene.dispose();
  });

  it('can transition unconditionally after a one-shot and handles repeated root loops in local space',()=>{
    const p = project({clips:[{...travel('Windup',0,.25),loop:false},travel('Run',3)],
      transitions:[{from:'Windup',to:'Run',fade:0}],root:{node:'actor',axes:1,local:true}});
    p.nodes[0].rotation = [0,90,0];
    const scene = new GameScene(p);
    const obj = scene.objects.get('actor')!;
    scene.updateEffects(.25);
    expect(scene.motionState()?.current).toBe('Run');
    scene.updateEffects(1.75);
    scene.updateEffects(2.75);
    expect(obj.position.x).toBeCloseTo(2);
    expect(obj.position.z).toBeCloseTo(-7.5);
    scene.seekMotion(.25);
    expect(obj.position.z).toBeCloseTo(-.75);
    scene.dispose();
  });

  it('extracts bone translation once and blends bone rotation before computing world positions',async ()=>{
    const box = primitiveMesh('box');
    const actor = bindRig(makeNode('mesh','actor',{mesh:box}),createRig(box,1,1));
    actor.scale=[2,2,2];
    const p = project({clips:[0,1].map(i=>({name:'Bone '+i,duration:1,tracks:[{node:'actor',keys:[],pose:[
      {time:0,bone:0,rotation:[0,0,0],translation:[0,0,0]},
      {time:1,bone:0,rotation:[0,0,90*i],translation:[1+i*2,0,0]}
    ]}]})),current:'Mix',states:[{name:'Mix',clip:'Bone 0',blend:{parameter:'weight',points:[
      {at:0,clip:'Bone 0'},{at:1,clip:'Bone 1'}]}}],parameters:{weight:.5},root:{node:'actor',bone:0,axes:1}});
    p.nodes = [actor];
    vi.stubGlobal('ProgressEvent',Event);
    const game = new Game(p);
    try {
      game.seekMotion(1);
      game.updateEffects(0);
      const object = game.objects.get('actor')!;
      await vi.waitFor(() => expect(object.children.length).toBeGreaterThan(0));
      expect(object.position.x).toBeCloseTo(4);
      expect(game.bonePosition('actor',0)![0]).toBeCloseTo(4);
      expect(game.bonePosition('actor',0,true)![0]).toBeCloseTo(4-Math.SQRT2);
    } finally {
      game.dispose();
      vi.unstubAllGlobals();
    }
  });

  it('updates once per tick before hooks and rewinds the graph on restart',()=>{
    const p=project({clips:[travel('Step',2)],root:{node:'actor'},parameters:{pace:1}});
    let observed = 0;
    const game = new Game(p,{update(g){ observed = g.objects.get('actor')!.position.x; }});
    game.step(.1);
    expect(observed).toBeCloseTo(2.2);
    expect(game.objects.get('actor')!.position.x).toBeCloseTo(2.2);
    game.setMotionParameter('pace',3);
    game.restart();
    expect(game.motionState()).toMatchObject({time:0,parameters:{pace:1}});
    expect(game.objects.get('actor')!.position.x).toBe(2);
    game.dispose();
  });

  it('round-trips data and rejects absent targets, unordered points and invalid transition data',()=>{
    const p = project({clips:[travel('Clip',1)],root:{node:'actor'}});
    expect(archiveScene(p).scene.motion).toEqual(p.motion);
    const cleaned = removeMotionNode(p.motion,'actor')!;
    expect(cleaned.root).toBeUndefined();
    expect(cleaned.clips[0].tracks).toHaveLength(0);
    for (const patch of [
      {root:{node:'bad'}},{current:'bad'},{clips:[travel('A',1),travel('A',2)]},
      {states:[{name:'Mix',clip:'Clip',blend:{parameter:'pace',points:[{at:1,clip:'Clip'},{at:0,clip:'Clip'}]}}]},
      {transitions:[{from:'Clip',to:'bad',fade:Infinity}]},{parameters:{pace:NaN}},
      {clips:[travel('Fast',Number.NaN)]}
    ]) expect(()=>validateProject({...p,motion:{...p.motion,...patch}})).toThrow(/motion/);
  });
});
