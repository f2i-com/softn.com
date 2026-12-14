import { describe,it,expect } from 'vitest';
import { createProject,GameScene,validateProject,makeNode,motionInputs,type MotionClip,type MotionGraph } from '../src';

function graph():MotionGraph {
  const base:MotionClip={name:'Walk',duration:2,tracks:[{node:'actor',keys:[
    {time:0,position:[0,0,0],rotation:[0,0,25],scale:[2,1,1]},{time:2,position:[8,0,0]}
  ]}],events:[{time:.5,name:'Step'}]};
  const fx:MotionClip={name:'Vault',duration:1,loop:false,tracks:[{node:'actor',keys:[
    {time:0,position:[0,1,0],rotation:[0,0,70],scale:[4,1,1]},{time:1,position:[0,3,0]}
  ]}],events:[{time:0,name:'Lift'},{time:.25,name:'Fly'},{time:.75,name:'Touch'},{time:1,name:'Rest'}]};
  const rest:MotionClip={name:'Neutral',duration:.1,tracks:[{node:'actor',keys:[
    {time:0,position:[0,1,0],rotation:[0,0,30],scale:[2,1,1]}
  ]}]};
  return {current:'Jump',reference:'Neutral',clips:[base,fx,rest],
    parameters:{road:.5,jump:1},states:[
      {name:'Course',clip:'Walk',timeScale:'road'},
      {name:'Jump',clip:'Walk',layer:{mode:'additive'},oneShot:{
        input:'Course',clip:'Vault',fadeIn:.5,fadeOut:.25,timeScale:'jump'
      }}
    ]};
}
function project(g=graph()) {
  return validateProject({...createProject(),nodes:[makeNode('box','actor')],motion:g});
}

describe('one-shots, animation clocks and additive reference',()=>{
  it('fades against a moving lower input, samples RESET and keeps independent marker times',()=>{
    const scene=new GameScene(project());
    try {
      const actor=scene.objects.get('actor')!;
      expect(scene.requestMotion('Missing')).toBe(false);
      expect(scene.requestMotion('Jump',10)).toBe(false);
      expect(scene.requestMotion('Jump')).toBe(true);
      scene.updateEffects(.25);
      expect(scene.motionEvents().map(e=>e.name)).toEqual(['Lift','Fly']);
      expect(scene.motionState()?.shots.Jump).toMatchObject({active:true,time:.25,weight:.5});
      expect(actor.position.toArray()).toEqual([.5,.25,0]);
      expect(actor.rotation.z).toBeCloseTo(Math.PI/4);
      expect(actor.scale.x).toBeCloseTo(3);
      scene.updateEffects(.875);
      expect(scene.motionEvents().map(e=>e.name)).toEqual(['Touch']);
      expect(scene.motionState()?.shots.Jump.weight).toBeCloseTo(.5);
      expect(actor.position.y).toBeCloseTo(.875);
      scene.updateEffects(1);
      expect(scene.motionEvents().map(e=>e.name)).toEqual(['Step','Rest']);
      expect(actor.position.toArray()).toEqual([2,0,0]);
      expect(scene.motionState()?.shots.Jump.active).toBe(false);
    } finally {scene.dispose();}
  });

  it('supports fade out, immediate abort, restart, zero rate and silent seeks',()=>{
    const scene=new GameScene(project());
    try {
      scene.requestMotion('Jump',1);
      scene.updateEffects(.5);
      scene.requestMotion('Jump',3);
      scene.updateEffects(.625);
      expect(scene.motionState()?.shots.Jump).toMatchObject({fadingOut:true,weight:.5});
      scene.updateEffects(.75);
      expect(scene.motionState()?.shots.Jump.active).toBe(false);
      scene.requestMotion('Jump','fire');
      scene.updateEffects(.875);
      scene.setMotionParameter('jump',0);
      scene.updateEffects(1.125);
      expect(scene.motionState()?.shots.Jump.time).toBe(.125);
      expect(scene.motionEvents().map(m=>m.name)).toEqual(['Step']);
      scene.requestMotion('Jump','abort');
      scene.updateEffects(1.25);
      expect(scene.objects.get('actor')!.position.y).toBe(0);
      scene.seekMotion(1.5);
      expect(scene.objects.get('actor')!.position.x).toBe(3);
      scene.updateEffects(1.375);
      expect(scene.motionEvents()).toEqual([]);
      expect(scene.motionState()?.shots.Jump.active).toBe(false);
    } finally { scene.dispose(); }
  });

  it('respects start, restart delay and filters method receivers without muting markers',()=>{
    const g=graph();
    Object.assign(g.states![1].oneShot!,{start:true,restart:.5,eventTargets:['Rabbit']});
    g.clips[1].events=[{name:'Skip',time:0,target:''},{name:'Keep',time:.1,target:'Rabbit'},{name:'Mark',time:.125}];
    const scene=new GameScene(project(g));
    try {
      scene.updateEffects(.25);
      expect(scene.motionEvents().map(e=>e.name)).toEqual(['Keep','Mark']);
      scene.updateEffects(1);
      scene.updateEffects(1.375);
      expect(scene.motionState()?.shots.Jump.active).toBe(false);
      scene.updateEffects(1.75);
      expect(scene.motionState()?.shots.Jump).toMatchObject({active:true,time:.25});
      expect(scene.motionEvents().map(e=>e.name)).toEqual(['Keep','Mark']);
    } finally { scene.dispose(); }
  });

  it('uses live clock rates at the graph root and rejects invalid definitions and feedback loops',()=>{
    const g=graph();
    g.states![1].timeScale='action';
    const scene=new GameScene(project(g));
    try {
      scene.setMotionParameter('action',.25);
      scene.requestMotion('Jump');
      scene.updateEffects(1);
      expect(scene.motionState()?.time).toBe(.25);
      expect(scene.motionState()?.shots.Jump.time).toBe(.25);
      expect(scene.objects.get('actor')!.position.x).toBe(.5);
    } finally { scene.dispose(); }
    expect(motionInputs(g,'Course')).not.toContain('Jump');
    expect(()=>project({...g,reference:'Unknown'})).toThrow(/reference/);
    for (const patch of [{clip:'Unknown'},{fadeOut:-1},{timeScale:''},{restart:NaN},{input:'Jump'}]) {
      const test=graph();
      Object.assign(test.states![1].oneShot!,patch);
      expect(()=>project(test)).toThrow(/motion|Circular/);
    }
  });
});
