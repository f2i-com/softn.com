import { describe, it, expect } from 'vitest';
import { canNestMotion, createProject, GameScene, makeNode, motionInputs, motionRoute, validateProject,
  type MotionGraph, type MotionState } from '../src';

function graph(): MotionGraph {
  return {
    clips:['A','B','C'].map((name,i)=>({name,duration:i+1,tracks:[{node:'actor',keys:[
      {time:0,position:[0,0,0]},{time:i+1,position:[4*i,0,0]}
    ]}]})),
    current:'Flight',
    parameters:{tilt:.25,x:.5,y:.25},
    states:[{name:'Flight',clip:'A',blend2D:{x:'x',y:'y',points:[
      {x:0,y:0,clip:'Lift'},{x:1,y:0,clip:'C'},{x:0,y:1,clip:'Lift'}
    ]}}, {name:'Lift',clip:'B',blend:{parameter:'tilt',points:[{at:0,clip:'A'},{at:1,clip:'C'}]}}]
  };
}

function project(motion:MotionGraph) {
  return validateProject({...createProject(),nodes:[makeNode('box','actor')],motion});
}

describe('nested motion mixes and travel',()=>{
  it('shares subtrees, merges repeated leaves and samples the outer cycle phase',()=>{
    const motion=graph();
    expect(motionInputs(motion,'Lift')).toEqual(['A','B','C']);
    expect(motionInputs(motion,'Flight')).toEqual(['A','B','C','Lift']);
    const scene = new GameScene(project(motion));
    expect(scene.motionState()?.weights).toEqual([{clip:'A',weight:.375},{clip:'C',weight:.625}]);
    scene.updateEffects(.5);
    expect(scene.objects.get('actor')!.position.x).toBeCloseTo(2.5);
    scene.setMotionParameter('tilt',1);
    scene.updateEffects(.75);
    expect(scene.motionState()?.weights).toEqual([{clip:'C',weight:1}]);
    expect(scene.objects.get('actor')!.position.x).toBeCloseTo(6);
    scene.dispose();
  });

  it('guards indirect cycles and deep chains before playback',()=>{
    const m=graph();
    m.states![1].blend!.points[0].clip='Flight';
    expect(()=>project(m)).toThrow(/circular/i);
    const states = Array.from({length:33},(_,i):MotionState=>({
      name:'Level'+i,clip:'A',blend:{parameter:'tilt',points:[{at:0,clip:i ? 'Level'+(i-1) : 'A'},{at:1,clip:'C'}]}
    }));
    expect(()=>project({...m,current:'Level32',states})).toThrow(/32 nested/);
    const full = project({...m,current:'Level31',states:states.slice(0,-1)}).motion!;
    expect(canNestMotion(full,'Level0')).toBe(false);
    expect(canNestMotion(full,'Level1')).toBe(true);
    expect(motionInputs(full,'Level0')).toEqual(['A','B','C']);
  });

  it('waits at manual exits and follows the lowest-priority route with normalized phase sync',()=>{
    const m=graph();
    m.current='A';
    m.transitions=[
      {from:'A',to:'C',manual:true,priority:6},
      {from:'A',to:'B',manual:true,priority:2,fade:.2,sync:true},
      {from:'B',to:'C',manual:true,priority:1,fade:0,exitTime:.75}
    ];
    expect(motionRoute(m,'A','C').map(edge=>edge.to)).toEqual(['B','C']);
    const scene=new GameScene(project(m));
    scene.updateEffects(.5);
    expect(scene.motionState()?.current).toBe('A');
    expect(scene.travelMotion('C')).toBe(true);
    expect(scene.motionState()).toMatchObject({time:1,current:'B',transition:{from:'A'}});
    scene.updateEffects(.8);
    expect(scene.motionState()?.current).toBe('B');
    scene.updateEffects(1.1);
    expect(scene.motionState()?.current).toBe('C');
    expect(scene.travelMotion('Missing')).toBe(false);
    scene.dispose();
  });

  it('uses priority for competing automatic edges and rejects non-integer costs',()=>{
    const m=graph();
    m.transitions=[{from:'Flight',to:'C',priority:2,exitTime:0},{from:'Flight',to:'B',priority:1,exitTime:0}];
    const scene=new GameScene(project(m));
    scene.updateEffects(.1);
    expect(scene.motionState()?.current).toBe('B');
    scene.dispose();
    m.transitions[0].priority=.5;
    expect(()=>project(m)).toThrow(/transition/);
  });
});
