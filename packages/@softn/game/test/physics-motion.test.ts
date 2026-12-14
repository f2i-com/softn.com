import { describe, expect, it } from 'vitest';
import { Game } from '../src/game';
import { createProject, makeNode, validateProject, type GameNode, type Vec3 } from '../src/project';
import type { BodySettings, PhysicsContact } from '../src/physics';

const scene = (nodes: GameNode[], gravity = 0) => ({
  ...createProject(), nodes, radius: 20, physics: { floor: null, gravity },
});
const box = (id: string, position: Vec3, body: BodySettings, scale: Vec3 = [1, 1, 1]) =>
  makeNode('box', id, { position, scale, body });
const run = (g: Game, frames: number) => {
  for (let i = 0; i < frames; i++) g.step(1 / 60);
};

describe('slider joints', () => {
  it('locks off-axis motion and rotation, reverses the motor at a stop, and resets', () => {
    const cart = box('cart', [1, 2, 3], {
      type: 'dynamic', angularVelocity: [4, 2, 5], velocity: [2, 0, 2],
      joint: { type: 'slider', limits: [-1, 1.5], motorSpeed: 2, maxForce: 100 },
    });
    const game = new Game(scene([cart]));
    const pose = game.objects.get('cart')!, p = game.physics;
    run(game, 60);
    expect(p.sliderPosition('cart')).toBeCloseTo(1.5, 4);
    expect(p.hingeAngle('cart')).toBeUndefined();
    expect(pose.position.x).toBeCloseTo(1, 5);
    expect(pose.position.z).toBeCloseTo(3, 5);
    expect(pose.quaternion.w).toBeCloseTo(1, 6);
    expect(p.setMotor('cart', -4)).toBe(true);
    run(game, 60);
    expect(p.sliderPosition('cart')).toBeCloseTo(-1, 4);
    game.restart();
    expect(p.sliderPosition('cart')).toBeCloseTo(0);
    run(game, 60);
    expect(p.sliderPosition('cart')).toBeCloseTo(1.5, 4);
    game.dispose();
  });

  it('limits the combined force across iterations and conserves momentum on a movable rail', () => {
    const game = new Game(scene([
      box('cart', [0, 0, 0], { type: 'dynamic', joint: { type: 'slider', axis: [2, 0, 0],
        target: 'rail', motorSpeed: 10, maxForce: 1 } }),
      box('rail', [0, 0, 0], { type: 'dynamic', mass: 2 }),
    ]));
    run(game, 60);
    expect(game.physics.velocity('cart')![0]).toBeCloseTo(1, 5);
    expect(game.physics.velocity('rail')![0]).toBeCloseTo(-.5, 5);
    expect(game.physics.sliderPosition('cart')).toBeCloseTo(.75, 1);
    game.physics.setMotor('cart');
    run(game, 60);
    expect(game.physics.velocity('cart')![0]).toBeCloseTo(1, 5);
    game.dispose();
  });

  it('carries an offset carriage in a rotating reference frame', () => {
    const game = new Game(scene([
      box('cart', [2, 0, 0], { type: 'dynamic', joint: {
        type: 'slider', axis: [1, 0, 0], target: 'rail', motorSpeed: 0,
      } }),
      box('rail', [0, 0, 0], { type: 'kinematic', angularVelocity: [0, Math.PI / 2, 0] }),
    ]));
    run(game, 60);
    const cart = game.objects.get('cart')!;
    expect(cart.position.x).toBeCloseTo(0, 2);
    expect(cart.position.z).toBeCloseTo(-2, 1);
    expect(cart.quaternion.angleTo(game.objects.get('rail')!.quaternion)).toBeLessThan(1e-4);
    game.dispose();
  });

  it('rejects invalid dimensions, motors and kinematic constraints', () => {
    for (const body of [
      { type: 'dynamic', shape: 'capsule', capsuleRadius: 0 },
      { type: 'dynamic', joint: { type: 'slider', maxForce: -1 } },
      { type: 'dynamic', joint: { type: 'slider', limits: [0, Infinity] } },
      { type: 'kinematic', joint: { type: 'slider' } },
    ]) expect(() => validateProject(scene([box('bad', [0, 0, 0], body as BodySettings)]))).toThrow();
  });
});

describe('moving supports', () => {
  const rider = makeNode('box', 'rider', { role: 'player', position: [0, 1.5, 0], scale: [.6, 2, .6],
    body: { type: 'dynamic', shape: 'capsule' } });

  it('rides a descending kinematic platform, follows reversals and detaches on jump', () => {
    const game = new Game(scene([
      rider, box('deck', [0, 0, 0], { type: 'kinematic', velocity: [2, -1, 0] }, [4, 1, 2]),
    ], 12));
    const p = game.physics;
    expect(p.support('rider')).toBe('deck');
    expect(p.impulse('deck', [0, 10, 0])).toBe(false);
    run(game, 60);
    expect(game.player!.position.x).toBeCloseTo(2, 3);
    expect(game.player!.position.y).toBeCloseTo(.5, 3);
    expect(p.setVelocity('deck', [-2, 1, 0])).toBe(true);
    run(game, 60);
    expect(game.player!.position.x).toBeCloseTo(0, 3);
    expect(game.player!.position.y).toBeCloseTo(1.5, 3);
    game.jump();
    expect(p.support('rider')).toBeUndefined();
    run(game, 5);
    expect(game.player!.position.y).toBeGreaterThan(1.8);
    game.dispose();
  });

  it('carries a capsule player to a motorized slider stop under gravity', () => {
    const game = new Game(scene([rider, box('deck', [0, 0, 0], { type: 'dynamic', mass: 3, joint: {
      type: 'slider', axis: [1, 0, 0], limits: [0, 3], motorSpeed: 2, maxForce: 300,
    } }, [4, 1, 3])], 12));
    run(game, 120);
    expect(game.physics.support('rider')).toBe('deck');
    expect(game.player!.position.x).toBeCloseTo(3, 2);
    expect(game.player!.position.y).toBeCloseTo(1.5, 3);
    game.dispose();
  });

  it('sweeps a kinematic mover through a sensor and pushes a dynamic body', () => {
    const events: PhysicsContact[] = [];
    const game = new Game(scene([
      box('drive', [-.4, 0, 0], { type: 'kinematic', velocity: [100, 0, 0] }, [.02, 1, 1]),
      box('beam', [-.2, 0, 0], { type: 'static', sensor: true }, [.02, 1, 1]),
      box('crate', [0, 0, 0], { type: 'dynamic' }, [.04, .1, .1]),
    ]), { contact: (_, e) => events.push(e) });
    game.step(1 / 120);
    expect(events.some(e => e.sensor)).toBe(true);
    expect(game.physics.velocity('crate')![0]).toBeCloseTo(100);
    expect(game.objects.get('drive')!.position.x).toBeCloseTo(100 / 120 - .4);
    game.dispose();
  });
});

describe('platform contacts', () => {
  it.each(['capsule','box'] as const)('keeps the same %s impact on a level face and a rotated square', shape => {
    const land = (yaw: number, side: number) => {
      const pad = box('pad', [0, 0, 0], { type: 'static' }, [8, 1, 8]);
      pad.rotation[1] = yaw;
      const limb = box('limb', [0, side * (shape === 'capsule' ? 1.86 : 1.17), 0],
        { type: 'dynamic', shape, velocity: [0, -side, 0] }, [1, shape === 'capsule' ? 3 : 1, 1]);
      limb.rotation[2] = 30;
      const game = new Game(scene([limb, pad]));
      try {
        game.step(1 / 120);
        return game.physics.contactsFor('limb')[0];
      } finally { game.dispose(); }
    };
    for (const side of [-1, 1]) {
      const hit = land(0, side);
      const reference = land(90, side);
      expect(hit.normal[1]).toBeCloseTo(side);
      expect(hit.pointCount).toEqual(reference.pointCount);
      expect(hit.normalImpulse).toBeCloseTo(reference.normalImpulse!, 7);
      hit.point!.forEach((v, i) => expect(v).toBeCloseTo(reference.point![i], 7));
    }
  });
});

describe('capsule colliders', () => {
  const pole = box('pole', [0, 0, 0], { type: 'static', shape: 'capsule', capsuleRadius: .5 }, [1, 4, 1]);

  it('distinguishes rounded caps, straight sides and outward exits', () => {
    const game = new Game(scene([pole])), p = game.physics;
    expect(p.raycast([.4, 3, 0], [0, -1, 0])?.distance).toBeCloseTo(1.2);
    expect(p.raycast([2, .6, 0], [-1, 0, 0])?.distance).toBeCloseTo(1.5);
    expect(p.raycast([0, 0, 0], [0, 1, 0])?.distance).toBeCloseTo(2);
    expect(p.overlapSphere([.5, 2, 0], .1)).toEqual([]);
    expect(p.overlapSphere([.5, 1, 0], .1)).toEqual(['pole']);
    game.objects.get('pole')!.rotation.z = Math.PI / 2;
    expect(p.raycast([3, 0, 0], [-1, 0, 0])?.distance).toBeCloseTo(1);
    game.dispose();
  });

  it.each(['sphere', 'capsule', 'box'] as const)('sweeps a narrow capsule into a %s', shape => {
    const game = new Game(scene([
      box('mover', [-.4, 0, 0], { type: 'dynamic', shape: 'capsule', velocity: [100, 0, 0] }, [.04, 2, .04]),
      box('stop', [0, .7, 0], { type: 'static', shape }, [.04, shape === 'sphere' ? .04 : .25, .04]),
    ]));
    game.step(1 / 120);
    expect(game.objects.get('mover')!.position.x).toBeLessThanOrEqual(-.039);
    expect(game.physics.velocity('mover')![0]).toBeLessThan(.01);
    game.dispose();
  });
});
