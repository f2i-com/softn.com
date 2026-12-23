import { describe, it, expect } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { Game } from '../src/game';
import { createRagdoll, createVehicleSettings, type BodySettings, type JointSettings } from '../src/physics';
import { createProject, makeNode, validateProject, type GameNode, type Vec3 } from '../src/project';

function step(game: Game, ticks = 120) {
  for (let i = 0; i < ticks; i++) game.step(1 / 120);
}
const project = (nodes: GameNode[], gravity = 12) =>
  ({ ...createProject(), nodes, physics: { gravity, jointIterations: 9 } });
const dynamic = (id: string, position: Vec3, body: Partial<BodySettings> = {}) =>
  makeNode('box', id, { position, body: { type: 'dynamic', ...body } });
const chassis = () => {
  const car = dynamic('car', [0,.84,0], { vehicle: createVehicleSettings() });
  car.scale = [1.8,.6,3];
  return car;
};

describe('raycast vehicle', () => {
  it('suspends its weight on four wheels, drives, brakes and reverses', () => {
    const game = new Game(project([chassis()]));
    const p = game.physics;
    step(game, 180);
    const { wheels } = p.vehicleState('car')!;
    expect(p.grounded('car')).toBe(true);
    expect(wheels.every(w => w.support === null && w.compression > 0 && w.compression < 1)).toBe(true);
    expect(wheels.reduce((sum, w) => sum + w.load, 0)).toBeCloseTo(12, 3);
    expect(game.objects.get('car')!.position.y).toBeGreaterThan(.7);
    expect(p.setVehicleInput('car', 1)).toBe(true);
    step(game);
    expect(p.vehicleState('car')!.speed).toBeGreaterThan(6);
    expect(p.vehicleState('car')!.wheels[2].load).toBeGreaterThan(p.vehicleState('car')!.wheels[0].load);
    expect(game.objects.get('car')!.position.x).toBeCloseTo(0, 6);
    p.setVehicleInput('car', 1, 0, 1);
    step(game);
    expect(Math.abs(p.vehicleState('car')!.speed)).toBeLessThan(.1);
    p.setVehicleInput('car', -1);
    step(game);
    expect(p.vehicleState('car')!.speed).toBeLessThan(-6);
    game.dispose();
  });

  it('steers on the ground, moves wheel visuals with suspension and resets independent snapshots', () => {
    const car = chassis(), tire = makeNode('cylinder', 'tire', { rotation: [0,0,90] });
    car.body!.vehicle!.wheels[0].visual = 'tire';
    const game = new Game(project([car,tire]));
    const p = game.physics;
    expect(p.setVehicleInput('car', 1.01)).toBe(false);
    expect(p.setVehicleInput('car', 1, 0, -1)).toBe(false);
    expect(p.setVehicleInput('tire', 1)).toBe(false);
    p.setVehicleInput('car', .6, .5);
    step(game);
    const state = p.vehicleState('car')!, visual = game.objects.get('tire')!;
    expect(game.objects.get('car')!.position.x).toBeGreaterThan(.35);
    expect(state.steering).toBeCloseTo(15);
    expect(visual.position.toArray()).toEqual(state.wheels[0].position);
    expect(visual.quaternion.angleTo(new Quaternion(...state.wheels[0].rotation)
      .multiply(new Quaternion().setFromAxisAngle(new Vector3(0,0,1), Math.PI / 2)))).toBeLessThan(.0001);
    state.wheels[0].position[0] = 500;
    expect(p.vehicleState('car')!.wheels[0].position[0]).not.toBe(500);
    game.restart();
    expect(p.vehicleState('car')).toMatchObject({ speed: expect.closeTo(0), steering: 0 });
    step(game);
    expect(game.objects.get('car')!.position.z).toBeCloseTo(0);
    game.dispose();
    expect(p.vehicleState('car')).toBeUndefined();
  });

  it('ignores sensor and excluded layers, reacts against moving supports and has no airborne traction', () => {
    const car = chassis();
    car.position[1] += .2;
    const road = makeNode('box','road',{ position:[0,-.3,0], scale:[20,1,20],
      body:{ type:'static', surfaceVelocity:[0,0,-4] } });
    const trigger = makeNode('box','trigger',{ position:[0,.39,0], scale:[20,.1,20],
      body:{ type:'static', sensor:true } });
    const filtered = makeNode('box','filtered',{ ...trigger, body:{ type:'static', mask:0 } });
    const game = new Game(project([car,road,trigger,filtered]));
    game.physics.setVehicleInput('car',0,0,1);
    step(game,90);
    expect(game.physics.vehicleState('car')!.wheels.every(w => w.support === 'road')).toBe(true);
    expect(game.physics.support('car')).toBe('road');
    expect(game.physics.velocity('car')![2]).toBeLessThan(-3);
    game.restart();
    game.objects.get('car')!.position.y = 10;
    game.physics.setVehicleInput('car',1,1);
    step(game,30);
    expect(game.physics.vehicleState('car')!.wheels.every(w => w.support === undefined && !w.load)).toBe(true);
    expect(game.physics.grounded('car')).toBe(false);
    expect(game.physics.velocity('car')![2]).toBe(0);
    game.dispose();
  });

  it('swings its tail out with the handbrake, or with less grip at the back', () => {
    const swing = (rear: number | undefined, handbrake: number) => {
      const car = chassis();
      for (const w of car.body!.vehicle!.wheels) if (!w.steer && rear !== undefined) w.grip = rear;
      const game = new Game(validateProject(project([car]))), p = game.physics;
      step(game, 60);
      p.setVehicleInput('car', 1);
      step(game, 180);
      expect(p.setVehicleInput('car', 0, .6, 0, handbrake)).toBe(true);
      step(game, 120);
      const [vx,,vz] = p.velocity('car')!, nose = new Vector3(0,0,-1).applyQuaternion(game.objects.get('car')!.quaternion);
      const slip = Math.abs(Math.atan2(nose.x * vz - nose.z * vx, nose.x * vx + nose.z * vz)), speed = Math.hypot(vx,vz);
      game.dispose();
      return { slip, speed };
    };
    const calm = swing(undefined, 0);
    expect(calm.slip).toBeLessThan(.2);
    expect(swing(undefined, 1).slip).toBeGreaterThan(calm.slip * 2);
    expect(swing(undefined, 1).speed).toBeLessThan(calm.speed);
    expect(swing(.4, 0).slip).toBeGreaterThan(calm.slip * 1.5);
    const game = new Game(project([chassis()]));
    expect(game.physics.setVehicleInput('car', 0, 0, 0, 1.2)).toBe(false);
    game.dispose();
  });

  it('takes longer to stop on ground that gives less grip, until restart', () => {
    const game = new Game(project([chassis()])), p = game.physics;
    const stopping = (share?: number) => {
      game.restart();
      if (share !== undefined) expect(p.setVehicleGrip('car', share)).toBe(true);
      p.setVelocity('car', [0,0,-10]);
      p.setVehicleInput('car', 0, 0, 1);
      step(game, 90);
      return -game.objects.get('car')!.position.z;
    };
    const firm = stopping();
    expect(stopping(.3)).toBeGreaterThan(firm * 1.3);
    expect(stopping()).toBeCloseTo(firm, 5);
    expect(p.setVehicleGrip('car', -1)).toBe(false);
    expect(p.setVehicleGrip('car', NaN)).toBe(false);
    expect(p.setVehicleGrip('nobody', 1)).toBe(false);
    game.dispose();
  });

  it('validates mounts, wheel counts, rates and unique scenery links', () => {
    const car = chassis(), body = car.body!, config = body.vehicle!;
    const wheel = config.wheels[0];
    for (const vehicle of [{ wheels:[] }, { wheels:Array(9).fill(wheel) },
      { ...config, damping:-3 }, { wheels:[{...wheel, radius:0}] }, { wheels:[{...wheel, grip:-1}] },
      { wheels:[{...wheel, mount:[NaN,0,0] as Vec3}] }]) {
      expect(() => validateProject(project([{ ...car, body:{ ...body, vehicle } }]))).toThrow(/wheel/);
    }
    wheel.visual = 'tire';
    expect(() => validateProject(project([car]))).toThrow(/scenery/);
    expect(() => validateProject(project([car, dynamic('tire', [0,0,0])]))).toThrow(/scenery/);
    config.wheels[1].visual = wheel.visual;
    expect(() => validateProject(project([car, makeNode('cylinder','tire')]))).toThrow(/scenery/);
    expect(() => validateProject(project([{ ...car, body:{ ...body, type:'static' } }]))).toThrow(/dynamic/);
  });
});

describe('articulated constraints', () => {
  const fixture = (joint: JointSettings, gravity = 0) =>
    new Game(project([dynamic('body',[0,5,0],{ joint:{ targetAnchor:[0,5,0], ...joint } })],gravity));

  it('measures support loads once per tick and retains the reaction that released a joint', () => {
    const game = fixture({ type:'pivot', breakForce:30 },12);
    const p = game.physics;
    step(game);
    expect(p.jointState('body')).toMatchObject({ broken:false, force:expect.closeTo(12) });
    p.impulse('body',[2,0,0]);
    step(game,15);
    expect(p.jointState('body')!.broken).toBe(true);
    expect(p.jointState('body')!.force).toBeGreaterThan(230);
    expect(game.objects.get('body')!.position.x).toBeCloseTo(.25);
    expect(p.breakJoint('body')).toBe(false);
    game.restart();
    expect(p.jointState('body')).toEqual({ broken:false, force:0, torque:0 });
    expect(p.breakJoint('body')).toBe(true);
    expect(p.breakJoint('missing')).toBe(false);
    step(game,20);
    expect(game.objects.get('body')!.position.y).toBeLessThan(5);
    game.dispose();
  });

  it('unlocks broken motors and detaches an overloaded spring', () => {
    const game = fixture({ type:'hinge', breakTorque:10 });
    game.physics.setAngularVelocity('body',[3,0,0]);
    step(game,1);
    expect(game.physics.jointState('body')!.torque).toBeGreaterThan(10);
    expect(game.physics.setMotor('body',1)).toBe(false);
    expect(game.physics.angularVelocity('body')![0]).toBeGreaterThan(2.9);
    game.restart();
    expect(game.physics.setMotor('body',1)).toBe(true);
    game.dispose();
    const spring = fixture({ type:'spring', targetAnchor:[0,7,0], length:.5, breakForce:20 });
    step(spring,2);
    expect(spring.physics.jointState('body')!.broken).toBe(true);
    expect(spring.physics.velocity('body')).toEqual([0,0,0]);
    spring.dispose();
  });

  it('restores collision between linked bodies after detachment', () => {
    const target = makeNode('box','target',{ position:[0,3,0], body:{ type:'static' } });
    const body = dynamic('body',[0,3,0],{ joint:{ type:'pivot', target:'target' } });
    const game = new Game(project([body,target],0));
    step(game,1);
    expect(game.physics.contactsFor('body')).toHaveLength(0);
    game.physics.breakJoint('body');
    step(game,1);
    expect(game.physics.contactsFor('body')).toHaveLength(1);
    game.restart();
    step(game,1);
    expect(game.physics.contactsFor('body')).toHaveLength(0);
    game.dispose();
  });

  it('bounds cone swing and signed twist separately around the original orientation', () => {
    for (const [axis,limit] of [[0,30],[1,17],[2,30]] as const) {
      const game = fixture({ type:'cone', swingLimit:30, limits:[-12,17] });
      const spin: Vec3 = [0,0,0];
      spin[axis] = 3;
      game.physics.setAngularVelocity('body',spin);
      step(game,90);
      const rotation = game.objects.get('body')!.quaternion;
      expect(rotation.angleTo(new Quaternion()) * 180 / Math.PI).toBeCloseTo(limit,2);
      game.dispose();
    }
  });

  it('keeps a whole moving ragdoll connected through impact and validates its settings', () => {
    const nodes = createRagdoll('demo',[1,3,0],1.2);
    expect(nodes).toHaveLength(11);
    const game = new Game(project(nodes));
    game.physics.impulse('demo',[20,0,9]);
    step(game,220);
    for (const n of nodes.slice(1)) {
      const joint = n.body!.joint!;
      const point = (id: string, offset: Vec3) => {
        const o = game.objects.get(id)!;
        return new Vector3(...offset).applyQuaternion(o.quaternion).add(o.position);
      };
      expect(point(n.id,joint.anchor!).distanceTo(point(joint.target!,joint.targetAnchor!))).toBeLessThan(.06);
    }
    expect(game.objects.get('demo')!.position.x).toBeGreaterThan(1.2);
    game.dispose();
    expect(() => createRagdoll('bad id')).toThrow();
    expect(() => fixture({ type:'cone', swingLimit:182 })).toThrow(/joint/);
    expect(() => fixture({ type:'hinge', breakTorque:0 })).toThrow(/joint/);
    expect(() => fixture({ type:'pivot', breakForce:NaN })).toThrow(/joint/);
  });
});
