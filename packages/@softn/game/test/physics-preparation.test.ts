import { Mesh, Object3D } from 'three';
import { afterEach,describe,expect,it,vi } from 'vitest';
import { PhysicsWorld,createCloth,createRope,createSoftSurface,type PhysicsContact } from '../src/physics';
import { createProject,makeNode,type GameNode } from '../src/project';
import { meshGeometry } from '../src/modeling';

function launch(nodes:GameNode[],defer=true) {
  const objects=new Map<string,Object3D>();
  const events:PhysicsContact[]=[];
  for(const node of nodes) {
    const o=node.mesh ? new Mesh(meshGeometry(node.mesh,undefined,true)) : new Object3D();
    o.position.fromArray(node.position);
    o.scale.fromArray(node.scale);
    o.visible=!node.hidden;
    objects.set(node.id,o);
  }
  const world=new PhysicsWorld({...createProject(),nodes,physics:{}},objects,e=>events.push(e),defer);
  return {world,objects,events};
}

function blocks(count:number) {
  return Array.from({length:count},(_,i)=>makeNode('box','block'+i,{
    body:{type:'static'},position:[i*2+4,0,0],
  }));
}

function drain(world:PhysicsWorld) {
  let n=0;
  while(world.preparing && n<2000) {
    const before=world.progress;
    const ready=world.prepare();
    expect(world.progress).toBeGreaterThanOrEqual(before);
    expect(ready).toBe(!world.preparing);
    n++;
  }
  expect(world.progress).toBe(1);
  expect(world.preparing).toBe(false);
  return n;
}

afterEach(()=>vi.restoreAllMocks());

describe('deferred physics preparation',()=>{
  it('keeps small worlds and manually driven SDK worlds synchronous',()=>{
    const small=launch(blocks(11)).world;
    const sdk=launch(blocks(128),false).world;
    for(const world of [small,sdk]){
      expect(world.preparing).toBe(false);
      world.beginReset();
      expect(world.progress).toBe(1);
      expect(world.overlapSphere([4,0,0],.1)).toEqual(['block0']);
      world.dispose();
    }
  });

  it('uses a clock deadline and a work limit, with no partial ticks or collision queries',()=>{
    const {world}=launch(blocks(128));
    expect(world.progress).toBe(0);
    let time=0;
    const clock=vi.spyOn(performance,'now').mockImplementation(()=>time+=3);
    expect(world.prepare(2)).toBe(false);
    const one=world.progress;
    expect(one).toBeGreaterThan(0);
    clock.mockReturnValue(0);
    expect(world.prepare(2)).toBe(false);
    expect(world.progress).toBeCloseTo(17*one);
    expect(world.overlapSphere([4,0,0],.1)).toEqual([]);
    expect(world.raycast([4,10,0],[0,-1,0])).toBeUndefined();
    expect(world.spatialStats().bodies).toBe(0);
    const tick=vi.fn();
    world.step(1,0,0,tick);
    expect(tick).not.toHaveBeenCalled();
    expect(drain(world)).toBeGreaterThan(6);
    expect(world.spatialStats()).toMatchObject({mode:'tree',nodes:255,bodies:128,rebuilds:1});
    expect(world.raycast([4,10,0],[0,-1,0])?.id).toBe('block0');
    world.step(1/120,0,0,tick);
    expect(tick).toHaveBeenCalledOnce();
    world.dispose();
  });

  it('stops further ticks when a gameplay callback queues a restart',()=>{
    const {world}=launch(blocks(16));
    drain(world);
    const tick=vi.fn(()=>world.beginReset());
    world.step(.1,0,0,tick);
    expect(tick).toHaveBeenCalledOnce();
    expect(world.preparing).toBe(true);
    drain(world);
    expect(world.spatialStats().bodies).toBe(16);
    world.dispose();
  });

  it('resolves forward joint references and player support before the first fixed tick',()=>{
    const nodes=[
      makeNode('box','hero',{role:'player',position:[0,1,0]}),
      makeNode('box','arm',{position:[2,4,0],body:{type:'dynamic',joint:{type:'hinge',target:'support'}}}),
      ...blocks(80),
      makeNode('box','support',{role:'solid',position:[0,0,0],scale:[4,1,4]}),
    ];
    const a=launch(nodes),b=launch(nodes,false);
    drain(a.world);
    expect(a.world.grounded('hero')).toBe(true);
    expect(a.world.support('hero')).toBe('support');
    expect(a.world.jointState('arm')).toMatchObject({broken:false});
    for(const {world} of [a,b]) {
      world.jump();
      world.step(1/24);
    }
    expect(a.events).toEqual(b.events);
    for(const id of ['hero','arm']){
      expect(a.world.velocity(id)).toEqual(b.world.velocity(id));
      expect(a.objects.get(id)!.position).toEqual(b.objects.get(id)!.position);
    }
    expect(a.world.breakJoint('arm')).toBe(true);
    a.world.beginReset();
    expect(a.world.preparing).toBe(true);
    expect(a.world.jointState('arm')).toBeUndefined();
    expect(a.world.impulse('hero',[0,1,0])).toBe(false);
    expect(a.world.prepare(Infinity)).toBe(true);
    expect(a.world.jointState('arm')).toMatchObject({broken:false});
    a.world.beginReset();
    a.world.reset();
    expect(a.world.progress).toBe(1);
    a.world.dispose();
    b.world.dispose();
  });

  it.each([createCloth('cloth',20,20),createRope('rope',100),createSoftSurface('ball')])(
    'slices $id topology and restores the same vertices, pins, normals and contacts as synchronous setup',node=>{
      const a=launch([node]), b=launch([node],false);
      const mesh=a.objects.get(node.id) as Mesh;
      const cpu=b.objects.get(node.id) as Mesh;
      expect(a.world.prepare(0)).toBe(false);
      expect(a.world.softState(node.id)).toBeUndefined();
      expect(a.world.setSoftPin(node.id,0,[0,0,0])).toBe(false);
      expect(drain(a.world)).toBeGreaterThan(0);
      a.world.step(1/60);
      a.world.beginReset();
      drain(a.world);
      expect(a.world.softState(node.id)).toEqual(b.world.softState(node.id));
      for(const world of [a.world,b.world])world.step(1/60);
      expect(a.world.softState(node.id)).toEqual(b.world.softState(node.id));
      for(const name of ['position','normal']) {
        expect(mesh.geometry.getAttribute(name).array).toEqual(cpu.geometry.getAttribute(name).array);
      }
      a.world.dispose();
      b.world.dispose();
    });

  it('reuses cloth constraints on restart until the bind pose or material changes',()=>{
    vi.spyOn(performance,'now').mockReturnValue(0);
    const node=createCloth('banner',32,32);
    node.softBody!.gpu=true;
    const {world,objects}=launch([node]);
    const mesh=objects.get('banner') as Mesh;
    world.setGPUCloth(true);
    drain(world);
    const initial=mesh.userData.softnCloth;
    world.step(1/60);
    expect(initial.frame.tick).toBe(2);
    world.beginReset();
    const cached=drain(world);
    const restarted=mesh.userData.softnCloth;
    expect(restarted).not.toBe(initial);
    expect(restarted.frame.tick).toBe(0);
    expect(restarted.topology.links).toBe(initial.topology.links);

    mesh.scale.multiplyScalar(2);
    world.beginReset();
    expect(drain(world)).toBeGreaterThan(cached);
    const scaled=mesh.userData.softnCloth.topology.links;
    expect(scaled[2]).toBeCloseTo(2*initial.topology.links[2]);
    node.softBody!.stiffness=.25;
    world.beginReset();
    drain(world);
    expect(mesh.userData.softnCloth.topology.links[3]).toBe(.25);
    node.softBody!.bend=0;
    world.beginReset();
    drain(world);
    expect(mesh.userData.softnCloth.topology.links.length).toBeLessThan(scaled.length);
    world.dispose();
  });

  it('stops the old physics tick if a contact restarts a synchronous world',()=>{
    const node=makeNode('box','falling',{body:{type:'dynamic'},position:[0,0,0]});
    const objects=new Map([['falling',new Object3D()]]);
    const contact=vi.fn(()=>world.reset()),afterStep=vi.fn();
    const world:PhysicsWorld=new PhysicsWorld({...createProject(),nodes:[node],physics:{}},objects,contact);
    world.step(1/120,0,0,afterStep);
    expect(contact).toHaveBeenCalledOnce();
    expect(afterStep).not.toHaveBeenCalled();
    world.dispose();
  });

  it('skips publishing a discarded tick and avoids rewriting CPU cloth during teardown',()=>{
    const node=createCloth('banner',16,16);
    node.softBody!.gpu=true;
    const {world,objects}=launch([node]);
    const mesh=objects.get('banner') as Mesh;
    world.setGPUCloth(true);
    drain(world);
    const write=vi.spyOn(mesh.geometry.getAttribute('position'),'setXYZ');
    world.step(1/120,0,0,()=>world.beginReset());
    const {frame}=mesh.userData.softnCloth;
    world.dispose();
    expect(frame.tick).toBe(0);
    expect(world.gpuClothCount).toBe(0);
    expect(mesh.userData.softnCloth).toBeUndefined();
    expect(write).not.toHaveBeenCalled();
  });

  it('publishes complete GPU cloth topology once, and clears a pending restart on disposal',()=>{
    const node=createCloth('banner',32,32);
    node.softBody!.gpu=true;
    const {world,objects}=launch([node]);
    const mesh=objects.get('banner') as Mesh;
    world.setGPUCloth(true);
    expect(world.prepare(0)).toBe(false);
    expect(mesh.userData.softnCloth).toBeUndefined();
    expect(drain(world)).toBeGreaterThan(5);
    expect(world.gpuClothCount).toBe(1);
    const {topology}=mesh.userData.softnCloth;
    expect(topology.points).toHaveLength(3072);
    expect(topology.links.length).toBeGreaterThan(4096);
    expect(topology.links.slice(0,2)).toEqual(node.mesh!.faces[0].slice(0,2));
    world.beginReset();
    expect(world.prepare(0)).toBe(false);
    world.dispose();
    expect(world.preparing).toBe(false);
    expect(world.prepare(Infinity)).toBe(false);
    expect(mesh.userData.softnCloth).toBeUndefined();
    expect(world.spatialStats().bodies).toBe(0);
  });
});
