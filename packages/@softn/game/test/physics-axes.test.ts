import { describe, expect, it } from 'vitest';
import { Game } from '../src/game';
import { createProject, makeNode, validateProject, type GameNode, type Vec3 } from '../src/project';
import type { BodySettings } from '../src/physics';

const fixed = 1 / 120;
const box = (id: string, position: Vec3, body: Partial<BodySettings> = {}) =>
  makeNode('box', id, { position, body: { type: 'dynamic', ...body } });
const scene = (nodes: GameNode[], gravity = 0) => ({ ...createProject(), nodes, physics: { gravity, floor: null } });
const run = (game: Game, ticks = 120) => {
  for (let i = 0; i < ticks; i++) game.step(fixed);
};
const conveyor = (opts: Partial<BodySettings> = {}) => makeNode('box', 'belt', {
  position: [0,-.5,0], scale: [10,1,10], body: { type: 'static', friction: 1, ...opts },
});

describe('world-space axis constraints', () => {
  it('masks initial and scripted movement, off-centre impulses, sustained force, torque and gravity', () => {
    const node = box('a', [0,2,0], {
      lockLinearAxes: [true,true,false], lockAngularAxes: [true,false,true],
      velocity: [2,3,4], angularVelocity: [1,2,3], angularDamping: 0,
    });
    const game = new Game(scene([node], 20)), p = game.physics;
    expect(p.velocity('a')).toEqual([0,0,4]);
    expect(p.angularVelocity('a')).toEqual([0,2,0]);
    p.setVelocity('a', [30,40,0]);
    p.setAngularVelocity('a', [12,0,7]);
    p.impulse('a', [2,3,1], [1,2,0]);
    expect(p.velocity('a')).toEqual([0,0,1]);
    expect(p.angularVelocity('a')).toEqual([0,-6,0]);
    p.setForce('a', [3,4,5]);
    p.setTorque('a', [1,0,1]);
    run(game);
    const body = game.objects.get('a')!;
    expect(body.position.x).toBe(0);
    expect(body.position.y).toBe(2);
    expect(body.position.z).toBeGreaterThan(3);
    expect(body.quaternion.x).toBe(0);
    expect(body.quaternion.z).toBe(0);
    expect(p.angularVelocity('a')![1]).toBeCloseTo(-6);
  });

  it('constrains the world moment of a rotated asymmetric box before inverting it', () => {
    const node = box('rotor', [0,0,0], { lockLinearAxes: [true,true,true], lockAngularAxes: [false,true,true] });
    node.scale = [4,2,1];
    node.rotation[2] = 45;
    const game = new Game(scene([node]));
    game.physics.impulse('rotor', [0,0,1], [0,1,0]);
    // Ixx in the rotated frame is the mean of 5/12 and 17/12.
    expect(game.physics.angularVelocity('rotor')![0]).toBeCloseTo(12/11, 6);
    expect(game.physics.velocity('rotor')).toEqual([0,0,0]);
  });

  it('keeps the active axis of a hinge motor and a constrained slider solvable', () => {
    const rotor = box('rotor', [0,0,0], {
      lockLinearAxes: [true,true,true], lockAngularAxes: [true,false,true],
      joint: { type: 'hinge', motorSpeed: 1.5, targetAnchor: [0,0,0] },
    });
    const rail = box('rail', [5,0,0], {
      lockLinearAxes: [false,false,true], lockAngularAxes: [true,true,false],
      joint: { type: 'slider', targetAnchor: [5,0,0], axis: [1,0,0], motorSpeed: 2 },
    });
    const game = new Game(scene([rotor,rail], 12));
    run(game);
    expect(game.physics.hingeAngle('rotor')).toBeGreaterThan(80);
    expect(game.physics.sliderPosition('rail')).toBeCloseTo(2, 1);
    expect(game.objects.get('rail')!.position.y).toBeCloseTo(0, 3);
    expect(game.objects.get('rail')!.position.z).toBe(0);
  });

  it('resolves a swept impact against a dynamic body immovable along only the collision axis', () => {
    const wall = box('stop', [1,0,0], { lockLinearAxes: [true,false,false], lockRotation: true });
    wall.scale = [.06,2,2];
    const puck = box('puck', [0,0,0], { velocity: [100,0,0], lockRotation: true, restitution: 1 });
    puck.scale = [.16,.16,.16];
    const game = new Game(scene([wall,puck]));
    run(game, 2);
    expect(game.physics.velocity('puck')![0]).toBeCloseTo(-100);
    expect(game.objects.get('stop')!.position.x).toBe(1);
    expect(game.physics.velocity('stop')![0]).toBe(0);
  });

  it('limits correction of a shallow overlap when the normal is almost entirely locked', () => {
    const floor = conveyor();
    floor.rotation[2] = .001;
    const game = new Game(scene([floor, box('rail', [0,.42,0], {
      lockLinearAxes: [false,true,true], lockRotation: true,
    })]));
    run(game);
    const pos = game.objects.get('rail')!.position;
    expect(pos.y).toBe(.42);
    expect(Math.abs(pos.x)).toBeLessThan(.02);
  });

  it('combines global and directional drag at the fixed rate', () => {
    const game = new Game(scene([box('a', [0,0,0], {
      velocity: [2,2,2], angularVelocity: [3,3,3], linearDamping: 1, angularDamping: .5,
      linearDampingAxes: [0,1,2], angularDampingAxes: [2,0,1],
    })]));
    run(game);
    const v = game.physics.velocity('a')!, w = game.physics.angularVelocity('a')!;
    expect(v[0]).toBeCloseTo(2 * Math.exp(-1), 5);
    expect(v[2]).toBeCloseTo(2 * Math.exp(-3), 5);
    expect(w[0]).toBeCloseTo(3 * Math.exp(-2.5), 5);
    expect(w[1]).toBeCloseTo(3 * Math.exp(-.5), 5);
  });

  it('checks axis masks, surface speed and drag ranges when reading projects', () => {
    for (const body of [
      { lockLinearAxes: [true,false] }, { lockAngularAxes: [true,0,false] }, { lockLinearAxes: Array(3) },
      { linearDampingAxes: [-1,0,0] }, { angularDampingAxes: [0,101,0] }, { surfaceVelocity: [0,0,101] },
      { surfaceAngularVelocity: [51,0,0] }, { surfaceVelocity: [NaN,0,0] },
    ]) expect(() => validateProject(scene([conveyor(body as Partial<BodySettings>)]))).toThrow(/rigid body/);
  });
});

describe('conveyors and turntables', () => {
  it.each(['box','capsule','sphere'] as const)('wakes and transports a resting %s, then reverses and resets', shape => {
    const game = new Game(scene([conveyor(), box('parcel',[0,.5,0], {
      shape, friction: 1, lockRotation: shape !== 'box',
    })], 12));
    const p = game.physics;
    run(game);
    expect(p.sleeping('parcel')).toBe(true);
    expect(p.setSurfaceVelocity('belt', [2,0,0])).toBe(true);
    run(game);
    expect(p.sleeping('parcel')).toBe(false);
    expect(game.objects.get('parcel')!.position.x).toBeGreaterThan(1.7);
    expect(p.velocity('parcel')![0]).toBeCloseTo(2);
    expect(p.setSurfaceVelocity('belt', [-2,0,0])).toBe(true);
    run(game);
    expect(p.velocity('parcel')![0]).toBeCloseTo(-2);
    expect(game.objects.get('belt')!.position.toArray()).toEqual([0,-.5,0]);
    expect(p.velocity('belt')).toEqual([0,0,0]);
    game.restart();
    expect(p.surfaceVelocity('belt')).toEqual([0,0,0]);
  });

  it('rotates a box around a stationary turntable and reports world-point speeds', () => {
    const game = new Game(scene([conveyor({ surfaceAngularVelocity: [0,1,0] }),
      box('parcel', [1,.5,0], { friction: 1 })], 12));
    const p = game.physics;
    expect(p.surfaceVelocity('belt', [2,0,0])).toEqual([0,0,-2]);
    run(game);
    const pos = game.objects.get('parcel')!.position;
    expect(pos.z).toBeLessThan(-.7);
    expect(Math.hypot(pos.x,pos.z)).toBeCloseTo(1, 1);
    expect(p.angularVelocity('parcel')![1]).toBeCloseTo(1, 2);
    expect(game.objects.get('belt')!.rotation.y).toBe(0);
    expect(p.setSurfaceAngularVelocity('belt', [0,-1,0])).toBe(true);
    expect(p.setSurfaceVelocity('parcel',[3,0,0])).toBe(false);
    expect(p.setSurfaceVelocity('belt',[2,0,0],[0,60,0])).toBe(false);
    expect(p.surfaceVelocity('belt')).toEqual([0,0,0]);
    expect(p.surfaceAngularVelocity('belt')).toEqual([0,-1,0]);
    expect(p.setSurfaceVelocity('belt',[2,0,0],[0,-2,0])).toBe(true);
    expect(p.surfaceVelocity('belt',[1,0,0])).toEqual([2,0,2]);
    game.restart();
    expect(p.surfaceAngularVelocity('belt')).toEqual([0,1,0]);
  });

  it('carries an idle player without defeating a locked direction or vertical jump lock', () => {
    const pilot = box('pilot', [0,.5,0], { lockLinearAxes: [false,true,true] });
    pilot.role = 'player';
    const game = new Game(scene([conveyor({ surfaceVelocity: [1,0,2] }), pilot], 12));
    game.jump();
    run(game);
    expect(game.player!.position.x).toBeCloseTo(1, 2);
    expect(game.player!.position.y).toBe(.5);
    expect(game.player!.position.z).toBe(0);
  });
});
