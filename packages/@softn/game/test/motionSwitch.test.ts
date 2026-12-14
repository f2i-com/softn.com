import {describe,expect,it} from 'vitest';
import {createProject,GameScene,makeNode,motionInputs,validateProject,type MotionGraph} from '../src';

function graph():MotionGraph {
  return {current:'Head',clips:['A','B','C'].map((name,index)=>({
      name,duration:2,tracks:[{node:'actor',keys:[
        {time:0,position:[index*4,0,0]},{time:2,position:[index*4,2,0]}]}],
      events:[{time:.25,name:name+'Quarter'}]
    })),
    states:[{name:'Head',clip:'A',selector:{fade:1,inputs:[
      {name:'Idle',clip:'A',reset:false},{name:'Right',clip:'B'},{name:'Left',clip:'C'}
    ]}}]};
}
const project=(motion:MotionGraph)=>validateProject({...createProject(),nodes:[makeNode('box','actor')],motion});

describe('transition inputs, discrete spaces and branch seeking',()=>{
  it('crossfades from the current composition even when interrupted',()=>{
    const scene=new GameScene(project(graph()));
    const x=()=>scene.objects.get('actor')!.position.x;
    try {
      scene.updateEffects(.5);
      expect(scene.setMotionInput('Head','Missing')).toBe(false);
      expect(scene.setMotionInput('Head','Right')).toBe(true);
      scene.updateEffects(1);
      expect(x()).toBeCloseTo(2);
      expect(scene.motionState()?.inputs.Head).toMatchObject({name:'Right',index:1,time:.5,fading:true,weights:[.5,.5,0]});
      expect(scene.motionEvents().map(e=>e.name)).toEqual(['BQuarter']);
      scene.setMotionInput('Head','Left');
      scene.updateEffects(1.5);
      expect(x()).toBeCloseTo(5);
      expect(scene.motionState()?.weights.map(w=>w.weight)).toEqual([.25,.25,.5]);
      scene.updateEffects(2);
      expect(x()).toBeCloseTo(8);
      expect(scene.motionState()?.inputs.Head.fading).toBe(false);
    } finally {scene.dispose();}
  });

  it('resumes inactive inputs, allows restarting and optionally synchronizes inactive clocks',()=>{
    for (const sync of [false,true]) {
      const g=graph();
      Object.assign(g.states![0].selector!,{fade:0,allowSelf:true,sync});
      const scene=new GameScene(project(g));
      try {
        scene.updateEffects(.5);
        scene.setMotionInput('Head','Right');
        scene.updateEffects(1);
        scene.setMotionInput('Head','Right');
        scene.updateEffects(1.125);
        expect(scene.motionState()?.inputs.Head.time).toBe(.125);
        scene.setMotionInput('Head','Idle');
        scene.updateEffects(1.5);
        expect(scene.motionState()?.inputs.Head.time).toBe(sync ? 1.5 : .875);
      } finally {scene.dispose();}
    }
  });

  it('advances at the end of a looping source only with breakLoop',()=>{
    const g=graph(), s=g.states![0].selector!;
    s.fade=.25;
    Object.assign(s.inputs[0],{autoAdvance:true,breakLoop:true});
    const scene=new GameScene(project(g));
    try {
      scene.updateEffects(1.75);
      scene.updateEffects(2);
      expect(scene.motionState()?.inputs.Head).toMatchObject({name:'Right',time:.25});
    } finally {scene.dispose();}
  });

  it('seeks a nested branch without rewinding its sibling or replaying skipped markers',()=>{
    const g=graph();
    g.states=[{name:'Blink',clip:'B',seekable:true,seekTime:1},
      {name:'Head',clip:'A',blend:{parameter:'gain',points:[{at:0,clip:'A'},{at:1,clip:'Blink'}]}}];
    g.parameters={gain:.5};
    const scene=new GameScene(project(g));
    try {
      scene.updateEffects(.5);
      expect(scene.motionEvents().map(e=>e.name)).toEqual(['AQuarter']);
      expect(scene.seekMotionInput('Blink',-1)).toBe(false);
      expect(scene.seekMotionInput('Blink',.75)).toBe(true);
      expect(scene.objects.get('actor')!.position.y).toBeCloseTo(.625);
      expect(scene.motionState()?.time).toBe(.5);
      scene.updateEffects(.7);
      expect(scene.motionState()?.times.Blink).toBeCloseTo(.95);
      expect(scene.motionEvents()).toEqual([]);
      scene.seekMotionInput('Blink',0);
      scene.updateEffects(1);
      expect(scene.motionEvents().map(e=>e.name)).toEqual(['BQuarter']);
    } finally {scene.dispose();}
  });

  it.each(['reset','carry'] as const)('changes the nearest 1D point using %s timing',mode=>{
    const g=graph();
    g.states=[{name:'Head',clip:'A',discrete:mode,blend:{parameter:'x',points:[
      {clip:'A',at:0},{clip:'B',at:1},{clip:'C',at:3}
    ]}}];
    const scene=new GameScene(project(g));
    try {
      scene.updateEffects(.5);
      scene.setMotionParameter('x',1.8);
      scene.updateEffects(.75);
      expect(scene.motionState()?.inputs.Head).toMatchObject({name:'B',time:mode==='carry'?.75:.25});
      expect(scene.objects.get('actor')!.position.x).toBe(4);
    } finally {scene.dispose();}
  });

  it('rejects cycles, duplicate names, malformed settings and mixed modes',()=>{
    const g=graph();
    expect(motionInputs(g,'Head')).toEqual(['A','B','C']);
    for (const patch of [{name:'Right'},{clip:'Bad'},{clip:'Head'},{reset:5}]) {
      const g=graph();
      Object.assign(g.states![0].selector!.inputs[0],patch);
      expect(()=>project(g)).toThrow();
    }
    for (const patch of [{seekTime:2},{discrete:'carry'},{selector:{inputs:[]}},{selector:{inputs:[{}],fade:-1}}]) {
      const g=graph();
      Object.assign(g.states![0],patch);
      expect(()=>project(g)).toThrow();
    }
  });
});
