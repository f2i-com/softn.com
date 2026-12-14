import { describe,expect,it } from 'vitest';
import { blendTriangles2D,blendWeights2D,createProject,GameScene,makeNode,validateProject,
  type GameProject,type MotionClip,type BlendTree2D } from '../src';

const tree:BlendTree2D={x:'horizontal',y:'vertical',points:[
  {x:0,y:0,clip:'Rest'}, {x:1,y:0,clip:'East'}, {x:0,y:1,clip:'North'},
  {x:-1,y:0,clip:'West'}, {x:0,y:-1,clip:'South'}
]};
function project(): GameProject {
  const clips:MotionClip[]=tree.points.map(({x,y,clip},i)=>({name:clip,duration:i+1,tracks:[
    {node:'actor',keys:[{time:0,position:[0,0,0]},{time:i+1,position:[4*x,0,-4*y]}]},
    {node:'marker',keys:[{time:0,rotation:[0,0,x*90],scale:[1,1+y,1],visible:x===0}]}
  ]}));
  return {...createProject(),nodes:[makeNode('box','actor'),makeNode('sphere','marker')],
    motion:{clips,current:'Fly',states:[{name:'Fly',clip:'Rest',blend2D:tree}],
      parameters:{horizontal:.25,vertical:.5},root:{node:'actor',axes:5}}};
}

describe('2D blend trees',()=>{
  it('triangulates cardinal points and projects outside samples onto the hull',()=>{
    expect(blendTriangles2D(tree.points)).toHaveLength(4);
    expect(blendWeights2D(tree.points,.25,.5)).toEqual([.25,.25,.5,0,0]);
    expect(blendWeights2D(tree.points,1,1)).toEqual([0,.5,.5,0,0]);
    expect(blendWeights2D(tree.points,0,-3)).toEqual([0,0,0,0,1]);
    expect(blendWeights2D(tree.points,0,0)).toEqual([1,0,0,0,0]);
    expect(blendWeights2D([tree.points[0],tree.points[1],tree.points[3]],-.5,3)).toEqual([.5,0,.5]);
  });

  it('reproduces affine functions across a grid with interior points and shared edges',()=>{
    const points=[{x:0,y:0},{x:1,y:1},{x:0,y:1},{x:1,y:0},{x:.64,y:.41},{x:.5,y:0},{x:.18,y:.72}];
    for(let i=0;i<=10;i++) for(let j=0;j<=10;j++) {
      const x=i/10,y=j/10;
      const w=blendWeights2D(points,x,y);
      expect(w.every(n=>n>=0)).toBe(true);
      expect(w.reduce((a,b)=>a+b,0)).toBeCloseTo(1,10);
      expect(w.reduce((sum,n,k)=>sum+n*(3*points[k].x-5*points[k].y),0)).toBeCloseTo(3*x-5*y,9);
    }
  });

  it('synchronizes unlike durations across root movement, rotation, visibility and scale',()=>{
    const scene=new GameScene(validateProject(project()));
    const actor=scene.objects.get('actor')!, marker=scene.objects.get('marker')!;
    expect(scene.motionState()?.weights).toEqual([{clip:'Rest',weight:.25},{clip:'East',weight:.25},{clip:'North',weight:.5}]);
    scene.updateEffects(1.5);
    expect(actor.position.toArray()).toEqual([1.5,0,-3]);
    expect(marker.rotation.z).toBeCloseTo(Math.PI/8);
    expect(marker.scale.y).toBe(1.5);
    expect(marker.visible).toBe(true);
    scene.setMotionParameter('horizontal',-1);
    scene.setMotionParameter('vertical',0);
    scene.updateEffects(2);
    expect(actor.position.toArray()).toEqual([-.5,0,-3]);
    expect(marker.visible).toBe(false);
    scene.dispose();
  });

  it('rejects repeated axes, missing clips, coincident points and mixed 1D/2D definitions',()=>{
    for (const patch of [{x:tree.y},{points:[tree.points[1],tree.points[1]]},
      {points:[tree.points[1],{...tree.points[0],clip:'Missing'}]},{points:[tree.points[0]]}]) {
      const p=project();
      p.motion!.states![0].blend2D={...tree,...patch};
      expect(()=>validateProject(p)).toThrow(/2D blend/);
    }
    const p=project();
    p.motion!.states![0].blend={parameter:'speed',points:[{at:0,clip:'Rest'},{at:1,clip:'East'}]};
    expect(()=>validateProject(p)).toThrow(/2D blend/);
  });
});
