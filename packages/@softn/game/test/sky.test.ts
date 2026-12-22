import { afterEach, expect, it } from 'vitest';
import { Color } from 'three';
import { createProject, GameScene, validateProject, type GameEnvironment, type GameProject } from '../src';

const worlds:GameScene[]=[];
afterEach(()=>{for(const world of worlds.splice(0))world.dispose();});
const environment:GameEnvironment={preset:'alpine',intensity:1,rotation:0,background:true,
  sky:{style:'clouds',zenith:'#2468c2',horizon:'#c9dff0',cover:.4,drift:2}};
const project=(fields:Partial<GameProject>={}):GameProject=>validateProject({...createProject(),environment,...fields});
function build(p:GameProject) {
  const world=new GameScene(p,undefined,true);
  worlds.push(world);
  return world;
}
const row=(world:GameScene,n:number)=>Array.from(world.scene.userData.softnSky as Float64Array).slice(4*n,4*n+4);
const close=(a:number[],b:number[])=>b.forEach((v,i)=>expect(a[i]).toBeCloseTo(v,5));

it('puts the sun of the sky where the light comes from',()=>{
  const world=build(project({sunDirection:{elevation:30,azimuth:90},sunColor:'#ff8040',sun:2}));
  close(row(world,0),[Math.cos(Math.PI/6),.5,0,1]);
  close(row(world,1),[...new Color('#ff8040').toArray(),.4]);
  close(row(world,2),new Color('#2468c2').toArray());
  close(row(world,3),new Color('#c9dff0').toArray());
  // A script that moves the sun moves it in the sky as well.
  world.sun.position.set(0,0,9);
  world.scene.userData.softnSky.fill(0);
  world.updateEffects(1);
  close(row(world,0),[0,0,1,1]);
});

it('moves the clouds with the effect clock alone',()=>{
  const world=build(project());
  expect(world.animated).toBe(true);
  const at=(seconds:number)=>{world.updateEffects(seconds);return [row(world,2)[3],row(world,3)[3]];};
  const ten=at(10);
  expect(ten[0]).toBeGreaterThan(0);
  at(3);
  expect(at(10)).toEqual(ten);
  // An edit does not disturb them. The next picture shows them where they were.
  world.sync(project({name:'Renamed'}));
  expect(at(10)).toEqual(ten);
});

it('draws nothing for a project without a sky, and still skies need no new frames',()=>{
  const plain=build(createProject());
  expect(plain.scene.userData.softnSky).toBeUndefined();
  expect(plain.animated).toBe(false);
  const calm=build(project({environment:{...environment,sky:{...environment.sky!,drift:0}}}));
  expect(calm.animated).toBe(false);
  expect(build(project({environment:{...environment,background:false}})).animated).toBe(false);
  expect(build(project({environment:{...environment,sky:{...environment.sky!,style:'clear'}}})).animated).toBe(false);
  calm.sync(createProject());
  expect(calm.scene.userData.softnSky).toBeUndefined();
});

it('lets weather bring its clouds and colours, and take them away again',()=>{
  const clear={...environment,sky:{...environment.sky!,style:'clear' as const}};
  const world=build(project({environment:clear}));
  expect(row(world,0)[3]).toBe(0);
  world.setWeather('Storm',10);
  world.updateEffects(5);
  const half=row(world,1)[3];
  expect(half).toBeGreaterThan(0);
  world.updateEffects(10);
  expect(row(world,1)[3]).toBeGreaterThan(half);
  expect(row(world,1)[3]).toBeGreaterThan(.7);
  expect(row(world,0)[3]).toBe(1);
  close(row(world,2),new Color('#354765').toArray());
  close(row(world,3),new Color('#3d5275').toArray());
  world.setWeather(null,4);
  world.updateEffects(14);
  expect(row(world,0)[3]).toBe(0);
  close(row(world,2),new Color('#2468c2').toArray());
  close(row(world,3),new Color('#c9dff0').toArray());
});

it('asks an older host for a plain horizon, and keeps the light of the picture',()=>{
  const p=project({background:'#101010'}), world=build(p), {userData,background}=world.scene;
  // Such a host fills the background with the picture when it reads `background: true`.
  expect(userData.softnEnvironment).toEqual({...environment,background:false});
  expect((background as Color).getHexString()).toBe('c9dff0');
  expect(row(world,0)[3]).toBe(1);
  // A long panorama is checked once for each object, so an edit elsewhere keeps it.
  const sent=userData.softnEnvironment;
  world.sync({...p,name:'Renamed'});
  expect(userData.softnEnvironment).toBe(sent);
  // Weather colours the plain background too, and gives it back.
  world.setWeather('Storm');
  world.updateEffects(1);
  expect((world.scene.background as Color).getHexString()).toBe('354765');
  world.setWeather(null);
  world.updateEffects(2);
  expect((world.scene.background as Color).getHexString()).toBe('c9dff0');
});

it('hides the sky without losing its light, and leaves a picture without a sky as it was',()=>{
  const hidden=build(project({background:'#101010',environment:{...environment,background:false}}));
  expect(row(hidden,0)[3]).toBe(-1);
  expect(Math.hypot(...row(hidden,0).slice(0,3))).toBeCloseTo(1);
  expect((hidden.scene.background as Color).getHexString()).toBe('101010');
  const {sky:_,...picture}=environment;
  const old=build(project({background:'#101010',environment:picture}));
  expect(old.scene.userData.softnEnvironment).toBe(picture);
  expect((old.scene.background as Color).getHexString()).toBe('101010');
});

it('refuses a sky with unknown or unbounded settings',()=>{
  for(const sky of [{...environment.sky,cover:2},{...environment.sky,fragment:'x'},{style:'clear'},'clouds'])
    expect(()=>validateProject({...createProject(),environment:{...environment,sky} as GameEnvironment})).toThrow();
});
