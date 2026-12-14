import { Mesh, Vector3 } from 'three';
import { expect, it } from 'vitest';
import {
  createCloth, createPrefab, createProject, createRope, createSoftSurface, Game, instantiatePrefab,
  makeNode, primitiveMesh, triangulate, validateProject, type GameNode, type PhysicsSettings,
} from '../src';

function run(nodes: GameNode[], physics?: PhysicsSettings) {
  const game = new Game({...createProject(),nodes,physics});
  const tick = (n = 1) => { for (let i = 0; i < n; i++) game.step(1/120); };
  return {game,tick,world:game.physics};
}

it('simulates from the project alone, scatters cloth deformation to every UV seam and restarts cleanly', () => {
  const cloth = createCloth('flag',6,5,2,1);
  cloth.rotation = [90,30,0];
  cloth.scale = [1.1,1,.8];
  const document = JSON.stringify(cloth);
  const {game,tick,world} = run([cloth]);
  const object = game.objects.get('flag') as Mesh;
  const geo = object.geometry, pos = geo.getAttribute('position');
  const initial = Array.from(pos.array);
  const pin = world.softPoint('flag',0)!;
  const free = world.softPoint('flag',29)!;
  expect(world.active).toBe(true);
  expect(world.softState('flag')).toMatchObject({pinned:[0,5],particles:30});
  expect(world.setSoftWind('flag',[4,0,2])).toBe(true);
  tick(50);
  expect(world.softPoint('flag',0)).toEqual(pin);
  expect(world.softPoint('flag',29)![1]).toBeLessThan(free[1]-.4);
  expect(Array.from(pos.array)).not.toEqual(initial);
  const ids = cloth.mesh!.faces.flatMap(f=>triangulate(cloth.mesh!.vertices,f).flat());
  ids.forEach((id,i) => {
    const rendered = object.localToWorld(new Vector3().fromBufferAttribute(pos,geo.index!.getX(i)));
    expect(rendered.distanceTo(new Vector3(...world.softPoint('flag',id)!))).toBeLessThan(1e-5);
  });
  expect(Array.from(geo.getAttribute('normal').array).every(Number.isFinite)).toBe(true);
  expect(geo.boundingSphere?.radius).toBeGreaterThan(.5);
  game.restart();
  expect(Array.from(pos.array)).toEqual(initial);
  expect(JSON.stringify(cloth)).toEqual(document);
  game.dispose();
  expect(world.softState('flag')).toBeUndefined();
});

it('parallel transports rope rings, supports target-local and world pins and releases free points', () => {
  const rope = createRope('line',12,3,.08);
  const post = makeNode('box','post',{position:[2,3,0],scale:[2,2,2]});
  rope.softBody!.pins = [{index:0},{index:12,target:'post',offset:[-.25,0,0]}];
  const {game,world,tick} = run([rope,post]);
  const first = world.softPoint('line',0)!;
  tick(90);
  expect(world.softPoint('line',6)![1]).toBeLessThan(2.92);
  const object = game.objects.get('line') as Mesh;
  const pos = object.geometry.getAttribute('position');
  const ids = rope.mesh!.faces.flatMap(f=>triangulate(rope.mesh!.vertices,f).flat());
  ids.forEach((id,i)=>{
    const rendered = object.localToWorld(new Vector3().fromBufferAttribute(pos,object.geometry.index!.getX(i)));
    const center = new Vector3(...world.softPoint('line',Math.floor(id/6))!);
    expect(rendered.distanceTo(center)).toBeCloseTo(.08,5);
  });
  const target = game.objects.get('post')!;
  target.rotation.z = Math.PI/2;
  tick();
  expect(world.softPoint('line',12)![1]).toBeCloseTo(2.5);
  expect(world.softImpulse('line',[0,3,0],0)).toBe(false);
  expect(world.setSoftPin('line',0,null)).toBe(true);
  expect(world.softImpulse('line',[0,-6,0],0)).toBe(true);
  tick(20);
  expect(world.softPoint('line',0)![1]).toBeLessThan(first[1]-.1);
  expect(world.setSoftPin('line',0,[-1,4,0])).toBe(true);
  tick();
  expect(world.softPoint('line',0)).toEqual([-1,4,0]);
  game.restart();
  expect(world.softPoint('line',0)).toEqual(first);
  expect(world.softPoint('line',12)![1]).toBeCloseTo(3);
});

it('binds moving targets without an offset jump and remaps linked pins with a prefab',()=>{
  const rope = createRope('line',4);
  rope.softBody!.pins = [{index:0,target:'hook'}];
  const hook = makeNode('sphere','hook',{position:[5,6,1]});
  const {world,tick,game} = run([rope,hook]);
  const position = world.softPoint('line',0)!;
  game.objects.get('hook')!.position.y += 2;
  tick();
  expect(world.softPoint('line',0)![1]).toBeCloseTo(position[1]+2);
  expect(() => createPrefab('Rope',[rope])).toThrow(/linked/);
  const copy = instantiatePrefab(createProject(),createPrefab('Rope',[rope,hook]),[1,2,3]);
  expect(copy[0].softBody?.pins?.[0].target).toBe(copy[1].id);
});

it('preserves enclosed volume during a fall and inflates closed surfaces without moving the authored transform',()=>{
  const shell = createSoftSurface('blob');
  const {world,tick,game} = run([shell]);
  const volume = world.softState('blob')!.volume!;
  expect(volume).toBeGreaterThan(.45);
  tick(250);
  const state = world.softState('blob')!;
  expect(state.contacts).toContain(null);
  expect(state.volume).toBeCloseTo(volume,2);
  expect(game.objects.get('blob')!.position.toArray()).toEqual(shell.position);
  expect(world.setSoftPressure('blob',1.55)).toBe(true);
  tick(35);
  expect(world.softState('blob')!.volume).toBeGreaterThan(1.38*volume);
  game.restart();
  tick(10);
  expect(world.softState('blob')!.volume).toBeCloseTo(volume,4);
  const open = primitiveMesh('box');
  open.faces.pop();
  const other = run([createSoftSurface('open',open)]);
  expect(other.world.setSoftPressure('open',2)).toBe(false);
  expect(other.world.softState('open')?.volume).toBeUndefined();
});

it.each(['box','sphere','capsule'] as const)('resolves %s compound parts with layer filtering and ignores sensors', shape=>{
  const sample = createRope('line',2,1,.04);
  sample.softBody = {mode:'rope',radius:.04,stiffness:0,bend:0,mask:2};
  const obstacle = makeNode('box','part',{position:[1,1,0],body:{type:'static',layer:2,colliders:[
    shape === 'box' ? {shape,size:[3,1,1],offset:[-1,0,0]} :
      shape === 'capsule' ? {shape,height:2,radius:.5,offset:[-1,0,0],rotation:[0,0,90]} :
        {shape,radius:.5,offset:[-1,0,0]},
  ]}});
  const sensor = makeNode('box','sensor',{position:[0,2.1,0],body:{type:'static',sensor:true,layer:2}});
  const ignored = makeNode('box','ignored',{position:[0,2.2,0],role:'solid'});
  const {world,tick} = run([sample,obstacle,sensor,ignored],{floor:null});
  tick(120);
  expect(world.softState('line')?.contacts).toEqual(['part']);
  expect(world.softPoint('line',1)![1]).toBeCloseTo(1.54,4);
});

it('projects onto terrain before considering the global floor and transfers conveyor friction',()=>{
  const rope = createRope('line',6);
  rope.softBody!.pins = [];
  const terrain = makeNode('terrain','hill',{terrain:{size:8,resolution:1,heights:[1,1,1,1]}});
  const a = run([rope,terrain],{floor:2});
  a.tick(125);
  expect(a.world.softPoint('line',3)![1]).toBeCloseTo(1.04);
  expect(a.world.softState('line')?.contacts).toEqual(['hill']);
  const belt = makeNode('box','belt',{position:[0,1,0],scale:[9,.5,4],
    body:{type:'static',surfaceVelocity:[2,0,0],friction:1}});
  const b = run([rope,belt]);
  b.tick(165);
  expect(b.world.softState('line')!.center[0]).toBeGreaterThan(.5);
  expect(b.world.softState('line')!.contacts).toContain('belt');
});

it('separates opt-in particle pairs symmetrically and leaves nonparticipants untouched',()=>{
  const [low,high,other] = ['low','high','other'].map(id=>createRope(id,4,2,.1));
  low.softBody = {...low.softBody!,pins:[],softCollision:true};
  high.softBody = {...high.softBody!,pins:[],softCollision:true};
  high.position[1] += .1;
  const {world,tick} = run([low,high,other],{gravity:0,floor:null});
  tick();
  expect(world.softPoint('low',2)![1]).toBeCloseTo(2.95,5);
  expect(world.softPoint('high',2)![1]).toBeCloseTo(3.15,5);
  expect(world.softState('low')?.contacts).toEqual(['high']);
  expect(world.softState('high')?.contacts).toEqual(['low']);
  expect(world.softState('other')?.contacts).toEqual([]);
});

it('prevents self overlap at a folded rope tip and never moves the pinned end',()=>{
  const rope = createRope('line',2,2,.1);
  rope.softBody = {...rope.softBody!,pins:[],stiffness:0,bend:0,selfCollision:true};
  const {world,tick} = run([rope],{gravity:0,floor:null});
  world.setSoftPin('line',0,[.95,3,0]);
  tick();
  expect(world.softPoint('line',0)).toEqual([.95,3,0]);
  expect(world.softPoint('line',2)![0]).toBeCloseTo(1.15,5);
  expect(world.softState('line')?.contacts).toEqual(['line']);
});

it('is invariant to frame grouping and rejects invalid settings, attachments and runtime requests',()=>{
  const cloth = createCloth('c',4,3);
  const a = run([cloth]), b = run([cloth]);
  a.tick(120);
  for (let i=0;i<10;i++) b.game.step(.1);
  expect(a.world.softPoint('c',7)).toEqual(b.world.softPoint('c',7));
  expect(a.world.setSoftWind('c',[NaN,0,0])).toBe(false);
  expect(a.world.setSoftPin('c',12,[0,0,0])).toBe(false);
  expect(a.world.softImpulse('c',[0,0,0],-1)).toBe(false);
  expect(a.world.setSoftPressure('c',1)).toBe(false);
  expect(()=>createCloth('c',33,33)).toThrow();
  for (const settings of [
    {iterations:0},{mode:'silk'},{radius:-1},{gravityScale:NaN},{wind:[1,2]},{mask:333},{softCollision:4},
    {pins:[{index:1,target:'c'}]},{pins:[{index:1,target:'missing'}]},
    {pins:[{index:1},{index:1}]},{pins:[{index:13}]},
  ]) expect(()=>validateProject({...createProject(),nodes:[{...cloth,softBody:{...cloth.softBody,...settings}}]})).toThrow();
  expect(()=>run([{...cloth,body:{type:'static'}}])).toThrow(/scenery/);
});
