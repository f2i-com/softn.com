import { expect, it } from 'vitest';
import { Game, createProject, makeNode, validateProject, type BodySettings, type GameNode } from '../src';

function pool(parts:Partial<GameNode>={},body:Partial<BodySettings>={},water:Partial<BodySettings>={}) {
  const project=createProject('Tank');
  project.physics={floor:null,gravity:10};
  const tank=makeNode('box','pool',{position:[0,-5,0],scale:[30,10,30],
    body:{type:'static',sensor:true,shape:'box',fluid:{density:1,drag:5},...water}});
  const float=makeNode('box','raft',{...parts,body:{ type:'dynamic',mass:.5,...body }});
  project.nodes.push(tank,float);
  const game=new Game(project);
  const move=(frames=1)=>{for(let i=0;i<frames;i++)game.step(1/120);return game.physics.fluidState('raft');};
  return {game,move,physics:game.physics,raft:game.objects.get('raft')!,water:game.objects.get('pool')!};
}
it('applies hydrostatic pressure at the centroid of half a cube, a rolling hull and a hemisphere',()=>{
  const box=pool(),flat=box.move()!;
  expect(flat).toMatchObject({fluid:'pool',fraction:.5,center:[0,-.25,0]});
  expect(box.physics.contactsFor('raft')[0].sensor).toBe(true);
  const tilted=pool({rotation:[0,0,45]});
  expect(tilted.move()!.center[1]).toBeCloseTo(-Math.SQRT2/6,6);
  const round=pool({scale:[2,2,2]},{shape:'sphere'});
  const sphere=round.move()!;
  expect(sphere.volume).toBeCloseTo(2*Math.PI/3);
  expect(sphere.center[1]).toBeCloseTo(-.375);
  expect(pool({scale:[1,3,1]},{shape:'capsule'}).move()!.fraction).toBeCloseTo(.5);
});
it('restores a listing raft, sinks dense loads and supports separated compound pontoons',()=>{
  const boat=pool({rotation:[0,0,12],scale:[3,.7,1.6]},{mass:1.68});
  expect(boat.move()!.center[0]).toBeLessThan(-.2);
  expect(boat.physics.angularVelocity('raft')![2]).toBeLessThan(0);
  boat.move(600);
  expect(Math.abs(boat.raft.rotation.z)).toBeLessThan(.01);
  expect(Math.abs(boat.raft.position.y)).toBeLessThan(.01);
  const heavy=pool({},{mass:4});
  expect(heavy.move(120)!.fraction).toBe(1);
  expect(heavy.raft.position.y).toBeLessThan(-.8);
  const compound=pool({},{colliders:[
    {shape:'box',size:[1,1,1],offset:[-1,0,0]},{shape:'box',size:[1,1,1],offset:[1,0,0]}]});
  expect(compound.move()!.volume).toBe(1);
});
it('bounds flow by sensors, respects collisions, movement and axis locks and resets currents',()=>{
  const {game,move,physics,raft,water}=pool();
  expect(physics.setFluidCurrent('missing',[1,0,0])).toBe(false);
  expect(physics.setFluidCurrent('pool',[1,NaN,0])).toBe(false);
  expect(physics.setFluidCurrent('pool',[3,0,0])).toBe(true);
  move(90);
  expect(raft.position.x).toBeGreaterThan(.6);
  water.position.y=-20;
  expect(move()).toBeUndefined();
  game.restart();
  expect(physics.fluidState('raft')).toBeUndefined();
  move(60);
  expect(raft.position.x).toBeCloseTo(0);
  expect(pool({},{mask:0}).move()).toBeUndefined();
  expect(pool({position:[15,0,0]}).move()!.fraction).toBeCloseTo(.25);
  expect(pool({position:[16,0,0]}).move()).toBeUndefined();
  const locked=pool({},{lockLinearAxes:[true,false,false]},{type:'kinematic',velocity:[1,0,0]});
  locked.move(10);
  expect(locked.raft.position.x).toBe(0);
  expect(pool({},{},{type:'kinematic',velocity:[1,0,0]}).physics.active).toBe(true);
});
it('rejects invalid or solid fluid volumes',()=>{
  for(const body of [{sensor:false},{type:'dynamic' as const},{shape:'sphere' as const},{fluid:{density:-1}},
    {fluid:{drag:NaN}},{fluid:{angularDrag:-2}},{fluid:{current:[1,2,500] as [number,number,number]}}])
    expect(()=>pool({}, {},body)).toThrow(/water/);
});
it('conserves displaced volume across tile seams without double counting a duplicate pool',()=>{
  const project=createProject();
  for(const [index,x] of [-2,2,2].entries()) project.nodes.push(makeNode('box','tank'+index,{
    position:[x,-2,0],scale:[4,4,4],body:{type:'static',sensor:true,shape:'box',fluid:{}}}));
  project.nodes.push(makeNode('box','raft',{position:[.13,0,0],rotation:[0,33,0],body:{type:'dynamic',mass:.5}}));
  const game=new Game(project);
  game.step(1/120);
  const state=game.physics.fluidState('raft')!;
  expect(state.fraction).toBeCloseTo(.5,8);
  expect(state.center[0]).toBeCloseTo(.13,8);
  expect(state.center[1]).toBeCloseTo(-.25,8);
  expect(game.physics.velocity('raft')![1]).toBeCloseTo(0,8);
});
it('changes focus along the camera axis and restores grading on restart',()=>{
  const project=createProject();
  project.lens={exposure:-1,filmic:true};
  project.camera={position:[0,0,8],target:[0,0,0]};
  project.nodes.push(makeNode('box','item',{position:[5,0,2]}));
  const game=new Game(project);
  expect(game.setLens({aperture:12})).toBe(true);
  expect(game.focusOn('item')).toBe(true);
  expect(game.scene.userData.softnLens).toMatchObject({focusDistance:6,aperture:12,exposure:-1});
  expect(game.focusOn('other')).toBe(false);
  expect(game.setLens({exposure:NaN})).toBe(false);
  game.setLens(null);
  expect(game.scene.userData.softnLens).toBeUndefined();
  game.restart();
  expect(game.scene.userData.softnLens).toEqual({exposure:-1,filmic:true});
  for(const lens of [{aperture:25},{focusDistance:0},{exposure:7},{contrast:-1},{warmth:Infinity},{filmic:'true'}]) {
    expect(()=>validateProject({...project,lens})).toThrow(/focus/);
  }
});
