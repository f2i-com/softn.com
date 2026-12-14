import { describe, expect, it } from 'vitest';
import { Game } from '../src/game';
import { colliderCenter, type ColliderSettings, type PhysicsContact } from '../src/physics';
import { createProject, makeNode, validateProject, type GameNode } from '../src/project';

const scene = (...nodes: GameNode[]) => ({ ...createProject(), nodes, physics: { gravity: 0, floor: null } });
const posts: ColliderSettings[] = [
  { shape: 'box', size: [.05,1,.2], offset: [0,0,2] },
  { shape: 'capsule', radius: .05, height: 1, offset: [0,0,-2] },
];

describe('compound rigid bodies', () => {
  it('keeps gaps open and finds only the matching rotated part, even after a pose change', () => {
    const game = new Game(scene(makeNode('box', 'gate', { scale: [9,9,9],
      body: { type: 'static', colliders: [...posts, { shape: 'sphere', radius: .2, offset: [0,0,-2] }] },
    })));
    const p = game.physics;
    expect(p.overlapSphere([0,0,-2], .05)).toEqual(['gate']);
    expect(p.overlapSphere([0,0,0], .5)).toEqual([]);
    expect(p.raycast([-1,0,0], [1,0,0])).toBeUndefined();
    expect(p.raycast([-1,0,2], [1,0,0])).toMatchObject({ id: 'gate', collider: 0, distance: .975 });
    game.objects.get('gate')!.rotation.y = Math.PI / 2;
    expect(p.raycast([-3,0,0], [1,0,0])).toMatchObject({ id: 'gate', collider: 2, distance: expect.closeTo(.8) });
    expect(p.raycast([-3,.4,0], [1,0,0])).toMatchObject({ id: 'gate', collider: 1, distance: expect.closeTo(.95) });
    game.dispose();
  });

  it.each([2, -2, 0])('sweeps the body against the correct part at z=%i', z => {
    const events: PhysicsContact[] = [];
    const game = new Game(scene(
      makeNode('box', 'gate', { body: { type: 'static', colliders: posts } }),
      makeNode('sphere', 'marble', { position: [-.4,0,z], scale: [.05,.05,.05], body: { type: 'dynamic', velocity: [100,0,0] } }),
    ), { contact: (_,e) => events.push(e) });
    game.step(1 / 120);
    const x = game.objects.get('marble')!.position.x;
    if (z) {
      expect(x).toBeLessThan(0);
      expect(events).toMatchObject([{ a: 'marble', b: 'gate', colliderB: z > 0 ? 0 : 1 }]);
    } else {
      expect(x).toBeGreaterThan(.4);
      expect(events).toHaveLength(0);
    }
    game.dispose();
  });

  it('sweeps a sensor sphere along a rotating arm and emits a single begin/end pair', () => {
    const events: PhysicsContact[] = [];
    const game = new Game(scene(
      makeNode('box', 'arm', { body: { type: 'kinematic', angularVelocity: [0,0,48], sensor: true, colliders: [
        { shape: 'sphere', offset: [3,0,0], radius: .02 }, { shape: 'sphere', offset: [3,0,0], radius: .02 },
      ] } }),
      makeNode('sphere', 'mark', { position: [3 * Math.cos(.2),3 * Math.sin(.2),0],
        scale: [.04,.04,.04], body: { type: 'static' } }),
    ), { contact: (_,e) => events.push(e) });
    game.step(1 / 60);
    expect(events).toMatchObject([{ phase: 'begin', sensor: true, colliderA: 0 }, { phase: 'end', sensor: true }]);
    game.dispose();
  });

  it('computes mass-weighted centers and integrates moments about the actual center of mass', () => {
    const colliders: ColliderSettings[] = [
      { shape: 'sphere', radius: .5, offset: [1,0,0] }, { shape: 'sphere', radius: .5, offset: [3,0,0] },
    ];
    expect(colliderCenter(colliders)).toEqual([2,0,0]);
    const game = new Game(scene(makeNode('box', 'axle', { body: { type: 'dynamic', mass: 2, colliders } })));
    const p = game.physics;
    p.impulse('axle', [0,1,0], [2,0,0]);
    expect(p.angularVelocity('axle')).toEqual([0,0,0]);
    p.impulse('axle', [0,1,0], [3,0,0]);
    expect(p.angularVelocity('axle')![2]).toBeCloseTo(1 / 2.2, 6);
    game.step(.1);
    expect(game.objects.get('axle')!.position.y).toBeCloseTo(.01,2);
    game.restart();
    expect(p.overlapSphere([3,0,0], .01)).toEqual(['axle']);
    game.dispose();
  });

  it('includes local part rotation in the full inertia tensor and floor contacts', () => {
    const game = new Game({ ...createProject(), physics: { gravity: 10 }, nodes: [
      makeNode('box', 'beam', { position: [0,3,0], body: { type: 'dynamic', colliders: [
        { shape: 'box', size: [4,.5,.5], rotation: [0,0,45] },
      ] } }),
      makeNode('box', 'feet', { position: [4,1,0], body: { type: 'dynamic', lockRotation: true, colliders: [
        { shape: 'box', size: [.5,.2,.5], offset: [0,-.5,0] }, { shape: 'sphere', radius: .2, offset: [0,.2,0] },
      ] } }),
    ] });
    game.physics.impulse('beam', [0,0,1], [0,4,0]);
    expect(game.physics.angularVelocity('beam')![1]).toBeGreaterThan(1);
    for (let i = 0; i < 120; i++) game.step(1 / 120);
    expect(game.objects.get('feet')!.position.y).toBeCloseTo(.6, 3);
    expect(game.physics.support('feet')).toBeNull();
    game.dispose();
  });

  it('rejects malformed, sparse and oversized custom shapes', () => {
    for (const colliders of [[], Array(1), Array(9).fill(posts[0]), [null], [{ shape: 'sphere', radius: NaN }],
      [{ shape: 'box', size: [1,0,1] }], [{ ...posts[1], height: .01 }], [{ ...posts[0], rotation: [] }]]) {
      expect(() => validateProject(scene(makeNode('box', 'bad', { body: { type: 'static', colliders } })))).toThrow();
    }
  });
});

describe('fast ground collisions', () => {
  it('bounces from the floor at impact time, without triggering a sensor behind the floor', () => {
    const events: PhysicsContact[] = [];
    const game = new Game({ ...scene(
      makeNode('sphere','drop',{ position: [0,.3,0], scale: [.1,.1,.1],
        body: { type: 'dynamic', velocity: [0,-90,0], restitution: 1 } }),
      makeNode('box','sensor',{ position: [0,-.2,0], scale: [1,.1,1], body: { type: 'static', sensor: true } }),
    ), physics: { gravity: 0, floor: 0 } }, { contact: (_, e) => events.push(e) });
    game.step(1 / 120);
    expect(game.objects.get('drop')!.position.y).toBeCloseTo(.55, 5);
    expect(events).toMatchObject([{ phase: 'begin', a: 'drop', b: null }]);
    game.dispose();
  });

  it('reports a swept sensor across terrain even if both ends miss the surface', () => {
    const events: PhysicsContact[] = [];
    const game = new Game({ ...scene(
      makeNode('box','probe',{ position: [0,-.1,0], body: { type: 'dynamic', velocity: [0,-90,0], sensor: true,
        colliders: [{ shape: 'box', size: [.1,.1,.1] }] } }),
      makeNode('terrain','valley',{ terrain: { size: 3, resolution: 1, heights: [-.4,-.4,-.4,-.4] } }),
    ), physics: { gravity: 0, floor: 0 } }, { contact: (_, e) => events.push(e) });
    game.step(1 / 60);
    expect(events).toMatchObject([{ phase: 'begin', b: 'valley', sensor: true, colliderA: 0 }, { phase: 'end' }]);
    expect(game.objects.get('probe')!.position.y).toBeCloseTo(-1.6);
    game.dispose();
  });

  it('detects a thin ridge crossed horizontally within one tick', () => {
    const game = new Game(scene(
      makeNode('sphere','marble',{ position: [-.35,.2,0], scale: [.05,.05,.05],
        body: { type: 'dynamic', velocity: [90,0,0], restitution: .5 } }),
      makeNode('terrain','ridge',{ terrain: { size: 2, resolution: 2, heights: [0,.5,0, 0,.5,0, 0,.5,0] },
        scale: [.15,1,1] }),
    ));
    game.step(1 / 120);
    expect(game.objects.get('marble')!.position.x).toBeLessThan(-.1);
    expect(game.physics.velocity('marble')![0]).toBeLessThan(0);
    game.dispose();
  });
});

describe('persistent forces', () => {
  it.each([10, 60, 120])('scales gravity and applies sustained force and torque independently of %i FPS', fps => {
    const game = new Game({ ...scene(makeNode('box', 'test', { body: {
      type: 'dynamic', gravityScale: -.5, angularDamping: 0, mass: 2,
    } })), physics: { gravity: 10, floor: null } });
    const p = game.physics;
    expect(p.setTorque('test', [0,0,1])).toBe(true);
    expect(p.setForce('test', [4,0,0])).toBe(true);
    for (let i = 0; i < fps; i++) game.step(1 / fps);
    expect(p.angularVelocity('test')![2]).toBeCloseTo(3,5);
    expect(p.velocity('test')![0]).toBeCloseTo(2,5);
    expect(p.velocity('test')![1]).toBeCloseTo(5,5);
    game.restart();
    game.step(1 / 60);
    expect(p.angularVelocity('test')![2]).toBe(0);
    expect(p.velocity('test')![0]).toBe(0);
    game.dispose();
  });

  it('applies off-center forces and ignores invalid and locked commands', () => {
    const game = new Game(scene(
      makeNode('box', 'test', { body: { type: 'dynamic', angularDamping: 0 } }),
      makeNode('box', 'fixed', { position: [4,0,0], body: { type: 'kinematic' } }),
    ));
    const p = game.physics;
    expect(p.setForce('test', [0,1,0], [1,0,0])).toBe(true);
    expect(p.setForce('test', [0,1,0], [0,NaN,0])).toBe(false);
    expect(p.setTorque('test', [Infinity,0,0])).toBe(false);
    expect(p.setForce('fixed', [1,0,0])).toBe(false);
    expect(p.setTorque('fixed', [1,0,0])).toBe(false);
    game.step(.1);
    expect(p.angularVelocity('test')![2]).toBeCloseTo(.6, 6);
    game.dispose();
  });
});
