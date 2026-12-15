import { Mesh, Object3D, Quaternion, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { Body, AnchorPair } from '../src/physics-body';
import { Joint } from '../src/physics-joint';
import { Game, makeNode, createProject, createCloth, createRope, createSoftSurface,
  meshGeometry, polygonAt, PhysicsWorld, type BodySettings, type GameNode } from '../src';

function dynamic(settings: Partial<BodySettings>) {
  const node = makeNode('box','test',{body:{type:'dynamic',mass:1.7,...settings}});
  const object = new Object3D();
  object.scale.set(1.3,2.1,.85);
  const body = new Body(node,object);
  body.reset();
  return body;
}

it('keeps the cached inverse inertia equal to rotation into and out of the principal frame',()=>{
  for (const shape of ['box','sphere','capsule'] as const) {
    const body = dynamic({shape});
    for (let i=0;i<24;i++) {
      const axis = new Vector3(1-i,.12*i,1).normalize();
      const q = new Quaternion().setFromAxisAngle(axis,i*.24);
      body.object.quaternion.copy(q);
      body.readPose();
      const torque = new Vector3(.2-i*.15,.8+i*.02,.55);
      const reference = torque.clone().applyQuaternion(q.clone().invert()).multiply(body.inverseInertia).applyQuaternion(q);
      expect(body.inertia(torque).distanceTo(reference)).toBeLessThan(1e-11);
      // Applying a new rotation through a position correction must refresh
      // the inertia even when collider extents are deferred.
      const turn = i%2 ? -.8 : .25;
      body.turn(axis,turn);
      const expected = new Quaternion().setFromAxisAngle(axis,Math.max(-.5,turn)).multiply(q).normalize();
      expect(body.rotation.length()).toBeCloseTo(1,14);
      expect(body.rotation.dot(expected)).toBeCloseTo(1,14);
      const spin = torque.clone().applyQuaternion(body.rotation.clone().invert()).multiply(body.inverseInertia)
        .applyQuaternion(body.rotation);
      expect(body.inertia(torque,torque).distanceTo(spin)).toBeLessThan(1e-11);
    }
  }
});

it('removes all three pivot velocity errors in one coupled solve with rotated inertia and partial locks',()=>{
  const a = dynamic({shape:'capsule',lockLinearAxes:[false,true,false],lockAngularAxes:[true,false,false]});
  const b = dynamic({colliders:[
    {shape:'box',size:[1,2,.6],offset:[.3,-.7,0],rotation:[20,35,10]},
    {shape:'sphere',radius:.56,offset:[-.6,.9,.3]},
  ],lockLinearAxes:[true,false,true]});
  a.rotation.setFromAxisAngle(new Vector3(.53,-.31,.35).normalize(),1.4);
  b.rotation.setFromAxisAngle(new Vector3(1,0,-1).normalize(),-.82);
  a.orient(); b.orient();
  a.velocity.set(.3,0,-1); b.velocity.set(0,1.1,0);
  a.spin.set(0,.43,.15); b.spin.set(.18,.76,-.23);
  const ra = new Vector3(.13,.55,-.41), rb = new Vector3(.21,-.8,.1);
  const link = new Joint({type:'pivot',anchor:ra.toArray(),targetAnchor:rb.toArray()},a,b);
  ra.applyQuaternion(a.rotation); rb.applyQuaternion(b.rotation);
  b.center.subVectors(ra,rb);
  const pair = new AnchorPair(a,b,ra,rb);
  expect(pair.relativeVelocity().length()).toBeGreaterThan(1);
  link.solve(1/120);
  expect(pair.relativeVelocity().length()).toBeLessThan(1e-10);
  expect(a.spin.x).toBe(0);
  expect(b.velocity.x).toBe(0);
});

it.each(['world','dynamic'] as const)('holds an offset hinge against a %s target in one coupled solve',target=>{
  const a = dynamic({shape:'capsule'});
  const b = target==='world' ? undefined : dynamic({shape:'box',mass:3.2});
  a.rotation.setFromAxisAngle(new Vector3(.6,.2,-.5).normalize(),.72);
  a.orient();
  a.velocity.set(.3,.8,-1); a.spin.set(.9,.43,.15);
  const ra = new Vector3(.13,.55,-.41), rb = new Vector3(.21,-.8,.1);
  const axis = new Vector3(.4,.14,.91).normalize();
  if (b) {
    b.rotation.setFromAxisAngle(new Vector3(1,0,-1).normalize(),-.82);
    b.orient();
    b.velocity.set(.37,1.1,.4); b.spin.set(.18,.76,-.23);
  }
  const link = new Joint({type:'hinge',anchor:ra.toArray(),targetAnchor:rb.toArray(),axis:axis.toArray()},a,b);
  ra.applyQuaternion(a.rotation);
  if (b) rb.applyQuaternion(b.rotation);
  a.center.subVectors(rb,ra);
  const pair = new AnchorPair(a,b,ra,b ? rb : undefined);
  link.solve(1/60);
  const spin = a.spin.clone();
  if (b) spin.sub(b.spin);
  expect(pair.relativeVelocity().length()).toBeLessThan(1e-10);
  expect(spin.length()).toBeGreaterThan(.001);
  expect(spin.cross(axis.applyQuaternion(a.rotation)).length()).toBeLessThan(1e-10);
});

it('preserves a sliding contact direction while measuring its effective inverse mass',()=>{
  const a = dynamic({shape:'capsule'}), b = dynamic({shape:'box'});
  a.spin.set(.5,-.8,.2); b.velocity.set(1,.3,1);
  const pair = new AnchorPair(a,b,new Vector3(.2,.3,.8),new Vector3(.7,-.6,.4),true);
  const direction = pair.relativeVelocity().normalize();
  const before = direction.clone();
  const mass = pair.inverseMass(direction);
  expect(direction).toEqual(before);
  const speed = pair.relativeVelocity().dot(before);
  pair.push(before,1);
  expect(pair.relativeVelocity().dot(before)-speed).toBeCloseTo(mass,12);
});

it('does not cull a masked airborne rig as it reaches a raised stage on an offset collider',()=>{
  const rig = makeNode('box','rig',{position:[0,6,0],body:{
    type:'dynamic',layer:2,mask:1,colliders:[{shape:'sphere',radius:.4,offset:[0,-2,0]},
      {shape:'sphere',radius:.4,offset:[0,2,0]}],
    joint:{type:'rope',length:10,targetAnchor:[0,9,0]},
  }});
  const stage = makeNode('box','deck',{position:[0,1,0],scale:[8,.4,8],body:{type:'static'}});
  const game = new Game({...createProject(),nodes:[rig,stage],physics:{floor:null}});
  for (let i=0;i<120;i++) game.step(1/120);
  expect(game.physics.contactsFor('rig')[0]).toMatchObject({b:'deck',colliderA:0});
  expect(game.objects.get('rig')!.position.y).toBeCloseTo(3.6,2);
});

it('detects both fast directions through a stationary sensor, never the passing lane',()=>{
  const gate = makeNode('box','gate',{scale:[.06,1,1],body:{type:'static',sensor:true}});
  const runners = [-1,1,2].map(i=>makeNode('sphere','r'+i,{
    scale:[.1,.1,.1],position:[Math.sign(i)*.45,i===2?1:0,0],
    body:{type:'dynamic',velocity:[-Math.sign(i)*95,0,0],layer:2,mask:1},
  }));
  const entered:string[] = [];
  const game = new Game({...createProject(),nodes:[gate,...runners],physics:{gravity:0,floor:null}},
    {contact:(_,event)=>{if (event.phase==='begin') entered.push(event.a);}});
  game.step(1/120);
  expect(entered.sort()).toEqual(['r-1','r1']);
});

it.each([createRope('rope'),createSoftSurface('ball'),createCloth('cloth')])(
  'packs the $id render buffer without changing UVs, polygon picking or deformed positions',(node:GameNode)=>{
    const game = new Game({...createProject(),nodes:[node]});
    const packed = (game.objects.get(node.id) as Mesh).geometry;
    const expanded = meshGeometry(node.mesh!);
    const object = new Mesh(expanded);
    object.position.fromArray(node.position);
    const other = new PhysicsWorld(game.project,new Map([[node.id,object]]));
    const index = packed.index!;
    expect(index.count).toBe(expanded.getAttribute('position').count);
    expect(packed.getAttribute('position').count).toBeLessThan(index.count/2);
    for (let i=0;i<30;i++) {
      game.step(1/60);
      other.step(1/60);
    }
    for (const name of ['position','normal','uv']) {
      const p = packed.getAttribute(name), q = expanded.getAttribute(name);
      const original = Array.from(q.array);
      const scattered = new Array<number>(original.length);
      for (let i=0;i<index.count;i++) for (let c=0;c<p.itemSize;c++) {
        scattered[i*p.itemSize+c] = p.array[index.getX(i)*p.itemSize+c];
      }
      expect(scattered).toEqual(original);
    }
    for (let i=0;i<index.count/3;i++) expect(polygonAt(packed,i)).toBe(polygonAt(expanded,i));
    game.dispose(); other.dispose(); object.geometry.dispose();
    for (const material of [object.material].flat()) material.dispose();
  });
