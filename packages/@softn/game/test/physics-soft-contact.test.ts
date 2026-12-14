import { expect, it } from 'vitest';
import { createProject, createRope, Game, makeNode, type BodySettings, type SoftBodySettings, type Vec3 } from '../src';

// A two-point rope isolates a single free particle. The other, pinned, point
// is well outside the box. Both count toward the authored total mass.
function impact(settings: Partial<SoftBodySettings> = {}, rigid: Partial<BodySettings> = {}, y=0, x=-.6) {
  const rope = createRope('line',1,2,.1);
  rope.position = [x-1,y,0];
  rope.softBody = {mode:'rope',twoWay:true,stiffness:0,bend:0,radius:.1,mass:2,damping:0,pins:[{index:0}],...settings};
  const box = makeNode('box','box',{body:{type:'dynamic',mass:1,lockRotation:true,...rigid}});
  const game = new Game({...createProject(),physics:{gravity:0,floor:null},nodes:[rope,box]});
  const world = game.physics;
  const tick = () => game.step(1/120);
  function shoot(velocity: Vec3 = [6,0,0]) {
    world.softImpulse('line',velocity,1);
    tick();
    return world.softState('line')!;
  }
  return {game,world,tick,shoot};
}

it.each([1,2,8])('conserves momentum with total soft mass %i kg across repeated solver passes',mass=>{
  const {world,shoot,game} = impact({mass,iterations:12});
  const state = shoot();
  const m = mass/2;
  const expected = 6*m/(1+m);
  expect(world.velocity('box')![0]).toBeCloseTo(expected,6);
  // The mean rate includes the stationary pin.
  expect(state.velocity[0]*2).toBeCloseTo(expected,6);
  expect(state.velocity[0]*mass+world.velocity('box')![0]).toBeCloseTo(6*m,6);
  expect(state.contacts).toEqual(['box']);
  expect(state.reactions).toHaveLength(1);
  expect(state.reactions[0].normalImpulse).toBeCloseTo(expected,6);
  state.reactions[0].impulse[0] = 55;
  expect(world.softState('line')!.reactions[0].impulse[0]).toBeCloseTo(expected,6);
  game.restart();
  expect(world.softState('line')!.reactions).toEqual([]);
  expect(world.velocity('box')).toEqual([0,0,0]);
});

it('couples the impulse to off-center torque, respecting rigid axis locks',()=>{
  const shot = impact({friction:0},{lockRotation:false},.3);
  const state = shot.shoot();
  const r = state.reactions[0];
  expect(r.angularImpulse[2]).toBeCloseTo(-.3*r.impulse[0],6);
  expect(shot.world.angularVelocity('box')![2]).toBeCloseTo(6*r.angularImpulse[2],6);
  const locked = impact({friction:0},{lockRotation:false,lockAngularAxes:[false,false,true]},.3);
  locked.shoot();
  expect(locked.world.angularVelocity('box')![2]).toBe(0);
  expect(locked.world.velocity('box')![0]).toBeCloseTo(3);
  const blocked = impact({}, {lockLinearAxes:[true,false,false]});
  expect(blocked.shoot().velocity[0]).toBeCloseTo(0);
  expect(blocked.world.velocity('box')![0]).toBe(0);
});

it('transfers bounded tangent momentum, restitution, and no impulse from an initial overlap',()=>{
  const {world,shoot} = impact({friction:1},{friction:1});
  const state = shoot([6,3,0]);
  expect(world.velocity('box')![1]).toBeCloseTo(1.5,6);
  expect(state.velocity[1]*2).toBeCloseTo(1.5,6);
  const slick = impact({friction:0},{friction:1,restitution:1});
  const after = slick.shoot([6,3,0]);
  expect(slick.world.velocity('box')![1]).toBe(0);
  expect(slick.world.velocity('box')![0]).toBeCloseTo(6);
  expect(after.velocity[0]).toBeCloseTo(0);
  const deep = impact({}, {}, 0,-.12);
  expect(deep.shoot([0,0,0]).reactions).toEqual([]);
  expect(deep.world.velocity('box')).toEqual([0,0,0]);
  expect(deep.world.softState('line')?.velocity).toEqual([0,0,0]);
});

it('preserves one-way defaults, filters both layers and excludes sensors, static and kinematic reactions',()=>{
  const oneWay = impact({twoWay:undefined});
  expect(oneWay.shoot().contacts).toEqual(['box']);
  expect(oneWay.world.velocity('box')).toEqual([0,0,0]);
  expect(impact({layer:2},{mask:1}).shoot().contacts).toEqual([]);
  expect(impact({mask:2},{layer:1}).shoot().contacts).toEqual([]);
  expect(impact({layer:3,mask:2},{layer:2,mask:4}).shoot().reactions).toHaveLength(1);
  expect(impact({},{sensor:true}).shoot().contacts).toEqual([]);
  expect(impact({},{type:'kinematic'}).shoot().reactions).toEqual([]);
  expect(impact({},{type:'static'}).shoot().reactions).toEqual([]);
  for (const bad of [{mass:0},{mass:Infinity},{layer:9},{layer:1.2},{twoWay:1}]) {
    expect(()=>impact(bad as SoftBodySettings)).toThrow(/settings/);
  }
});

it('uses a pinned particle as an immovable support and a moving world pin as a driver',()=>{
  const still = impact({pins:[{index:0},{index:1}]},{velocity:[-4,0,0]});
  still.tick();
  expect(still.world.velocity('box')![0]).toBeCloseTo(0);
  expect(still.world.softPoint('line',1)![0]).toBeCloseTo(-.6);
  const moving = impact();
  moving.world.setSoftPin('line',1,[-.55,0,0]);
  moving.tick();
  expect(moving.world.velocity('box')![0]).toBeCloseTo(6);
});

it('wakes a whole sleeping stack on impact',()=>{
  const rope = createRope('line',1,2,.1);
  rope.position = [-1.6,.5,0];
  rope.softBody = {mode:'rope',twoWay:true,stiffness:0,bend:0,radius:.1,mass:2,damping:0,gravityScale:0,pins:[{index:0}]};
  const boxes = [0,1].map(i=>makeNode('box','box'+i,{position:[0,i+.5,0],body:{type:'dynamic'}}));
  const game = new Game({...createProject(),nodes:[rope,...boxes]});
  for (let i=0;i<90;i++) game.step(1/120);
  expect(game.physics.sleeping('box0')).toBe(true);
  expect(game.physics.sleeping('box1')).toBe(true);
  game.physics.softImpulse('line',[6,0,0],1);
  game.step(1/120);
  expect(game.physics.sleeping('box0')).toBe(false);
  expect(game.physics.sleeping('box1')).toBe(false);
  expect(game.physics.velocity('box0')![0]).toBeGreaterThan(2);
});

it('keeps a gravity-loaded box on a stationary pin without sinking through it',()=>{
  const rope = createRope('line',1,2,.1);
  rope.position = [1,0,0];
  rope.softBody!.twoWay = true;
  const box = makeNode('box','load',{position:[0,.6,0],body:{type:'dynamic',lockRotation:true}});
  const game = new Game({...createProject(),physics:{floor:null,gravity:12},nodes:[rope,box]});
  for (let i=0;i<210;i++) game.step(1/60);
  expect(game.objects.get('load')!.position.y).toBeCloseTo(.6,5);
  expect(game.physics.softState('line')!.reactions[0].normalImpulse).toBeCloseTo(.1,5);
});

it('weights soft-to-soft corrections by each point mass',()=>{
  const a = createRope('a',4,2,.1), b = createRope('b',4,2,.1);
  a.softBody = {...a.softBody!,pins:[],softCollision:true,mass:3};
  b.softBody = {...b.softBody!,pins:[],softCollision:true,mass:1};
  b.position[1] += .1;
  const game = new Game({...createProject(),nodes:[a,b],physics:{gravity:0,floor:null}});
  game.step(1/120);
  expect(game.physics.softPoint('a',2)![1]).toBeCloseTo(2.975,5);
  expect(game.physics.softPoint('b',2)![1]).toBeCloseTo(3.175,5);
});
