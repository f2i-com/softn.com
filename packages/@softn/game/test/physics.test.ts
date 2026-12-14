import { describe, expect, it } from 'vitest';
import { Raycaster, Vector3 } from 'three';
import stunt from '../../../../examples/game-studio/Stunt-Lab.game.json';
import { Game } from '../src/game';
import { createProject, makeNode, validateProject, type GameNode, type Vec3 } from '../src/project';
import type { BodySettings, PhysicsContact, PhysicsSettings } from '../src/physics';

const level = (nodes: GameNode[], physics?: PhysicsSettings) => ({ ...createProject(), nodes, physics });
const ball = (id: string, position: Vec3, settings: Partial<BodySettings> = {}) =>
  makeNode('sphere', id, { position, body: { type: 'dynamic', ...settings } });
const run = (game: Game, frames: number, dt = 1 / 60) => {
  for (let i = 0; i < frames; i++) game.step(dt);
};

const space = { gravity: 0, floor: null };

describe('fixed physics tick rate', () => {
  it('holds the current pose without queuing catch-up ticks and resumes on reset', () => {
    const game=new Game(level([ball('ball',[0,2,0],{velocity:[6,0,0]})],{...space,tickRate:60}));
    const {physics}=game;
    try {
      const p=game.objects.get('ball')!.position;
      physics.step(.1,0,0,()=>{ physics.paused=true; });
      expect(p.x).toBeCloseTo(.1);
      run(game,30);
      expect(p.x).toBeCloseTo(.1);
      expect(game.time).toBeCloseTo(.5);
      physics.paused=false;
      game.step(1/60);
      expect(p.x).toBeCloseTo(.2);
      physics.paused=true;
      game.restart();
      expect(physics.paused).toBe(false);
    } finally {game.dispose();}
  });

  it.each([30,60,144])('keeps Stunt Lab steering and the unassisted landing at %i display updates per second', fps => {
    const project=validateProject(stunt);
    expect(project.physics?.tickRate).toBe(60);
    function drop(direction:number) {
      let surface:string|undefined, impactX=0, launched=false;
      const game=new Game(project,{contact(g,hit){
        if(!launched || surface || hit.phase!=='begin' || (hit.b!=='pad' && hit.b!=='deck'))return;
        surface=hit.b;
        impactX=g.objects.get('dummy')!.position.x;
      }});
      try {
        run(game,fps,1/fps);
        expect(game.physics.jointState('dummy')?.broken).toBe(false);
        launched=true;
        game.physics.impulse('dummy',[25,-42,6]);
        for(let i=0;i<fps*3 && !surface;i++) {
          game.step(1/fps);
          game.physics.setForce('dummy',[direction*116,0,0]);
        }
        expect(surface).toBeDefined();
        expect(game.physics.jointState('dummy')?.broken).toBe(true);
        game.restart();
        expect(game.physics.jointState('dummy')?.broken).toBe(false);
        return {surface,impactX};
      } finally {game.dispose();}
    }
    const centre=drop(0);
    expect(centre.surface).toBe('pad');
    expect(drop(-1).impactX).toBeLessThan(centre.impactX);
    expect(drop(1).impactX).toBeGreaterThan(centre.impactX);
  });

  it.each([undefined, 60, 120] as const)('accumulates partial frames at %s Hz and advances the same game time', tickRate => {
    const project=level([ball('traveller',[0,2,0],{velocity:[6,0,0]})],{...space,tickRate});
    const game=new Game(validateProject(project));
    try {
      let ticks=0;
      const advance=(dt:number)=>game.physics.step(dt,0,0,()=>{ticks++;});
      advance(1/120);
      expect(ticks).toBe(tickRate===60?0:1);
      for(let i=1;i<120;i++)advance(1/120);
      expect(ticks).toBe(tickRate??120);
      expect(game.objects.get('traveller')!.position.x).toBeCloseTo(6,6);
      game.restart();
      expect(game.objects.get('traveller')!.position.x).toBe(0);
      advance(.1);
      expect(ticks).toBe((tickRate??120)+(tickRate===60?6:12));
    } finally { game.dispose(); }
  });

  it('rejects unsupported rates before stepping imported projects', () => {
    for(const tickRate of [0,-60,90,1e9,'60',null]) {
      expect(()=>validateProject({...createProject(),physics:{tickRate}})).toThrow(/tick rate/);
    }
  });
});

describe('joints and collision settings', () => {
  it('checks joint parameters and references after loading all nodes', () => {
    const target = makeNode('box', 'other', { body: { type: 'static' } });
    const check = (body: unknown) => validateProject({ ...createProject(), nodes: [
      { ...ball('a', [0, 0, 0]), body }, target, makeNode('sphere', 'scenery'),
    ] });
    expect(() => check({ type: 'dynamic', joint: { type: 'pivot', target: 'other' } })).not.toThrow();
    for (const invalid of [
      { type: 'static', joint: { type: 'pivot' } }, { mask: 256 }, { layer: 1.1 }, { layer: 0 },
      { sensor: 'yes' }, { continuous: 1 }, { linearDamping: -1 }, { angularDamping: NaN },
    ]) expect(() => check({ type: 'dynamic', ...invalid })).toThrow();
    for (const invalid of [
      { type: 'unknown' }, { target: 'other!' }, { target: 'missing' }, { target: 'a' },
      { target: 'scenery' }, { anchor: [1, 2] }, { targetAnchor: [0, Infinity, 0] },
      { length: -1 }, { damping: NaN }, { stiffness: -1 }, { collide: 0 },
      { axis: [0, 0, 0] }, { axis: [0, NaN, 1] }, { limits: [90, -90] }, { limits: [0] },
      { limits: [-181, 0] }, { motorSpeed: Infinity }, { maxTorque: -1 },
    ]) expect(() => check({ type: 'dynamic', joint: { type: 'rope', ...invalid } })).toThrow(/joint/);
    expect(() => check({ type: 'dynamic', lockRotation: true, joint: { type: 'hinge' } })).toThrow(/rotation/);
  });

  it('keeps an off-center pivot fixed in world space as the pendulum swings', () => {
    const game = new Game(level([makeNode('box', 'pendulum', {
      position: [0, 1, 0], scale: [0.5, 4, 0.5], body: {
        type: 'dynamic', velocity: [2, 0, 0], joint: { type: 'pivot', anchor: [0, 2, 0], targetAnchor: [0, 3, 0] },
      },
    })], { floor: null }));
    const bob = game.objects.get('pendulum')!;
    run(game, 30);
    expect(bob.position.x).toBeGreaterThan(0.5);
    expect(bob.rotation.z).toBeGreaterThan(0.2);
    for (let i = 0; i < 120; i++) {
      game.step(1 / 60);
      const anchor = new Vector3(0, 2, 0).applyQuaternion(bob.quaternion).add(bob.position);
      expect(anchor.distanceTo(new Vector3(0, 3, 0))).toBeLessThan(0.001);
    }
    game.dispose();
  });

  it('lets rope go slack, pulling only when it reaches the maximum length', () => {
    const game = new Game(level([ball('a', [1, 0, 0], {
      velocity: [2, 0, 0], joint: { type: 'rope', length: 2, targetAnchor: [0, 0, 0] },
    })], space));
    const p = game.objects.get('a')!.position;
    run(game, 15);
    expect(p.x).toBeCloseTo(1.5);
    run(game, 60);
    expect(p.x).toBeCloseTo(2);
    game.physics.impulse('a', [-1, 0, 0]);
    run(game, 30);
    expect(p.x).toBeCloseTo(1.5);
    game.dispose();
  });

  it('preserves the initial distance and momentum of unequal connected masses', () => {
    const game = new Game(level([
      ball('a', [0, 0, 0], { velocity: [-1, 0, 0], joint: { type: 'distance', target: 'b' } }),
      ball('b', [2, 0, 0], { mass: 3 }),
    ], space));
    run(game, 60);
    expect(game.objects.get('a')!.position.x).toBeCloseTo(-0.25);
    expect(game.objects.get('b')!.position.x).toBeCloseTo(1.75);
    game.physics.impulse('a', [4, 0, 0]);
    run(game, 60);
    expect(game.objects.get('b')!.position.x).toBeCloseTo(2.5);
    game.dispose();
  });

  it('follows a rotated anchor on a static target without mutual collisions', () => {
    const events: PhysicsContact[] = [];
    const game = new Game(level([
      ball('a', [0, 0, 0], { joint: { type: 'pivot', target: 'base', targetAnchor: [0.2, 0, 0] } }),
      makeNode('box', 'base', { body: { type: 'static' }, rotation: [0, 0, 90] }),
    ], space), { contact: (_, e) => events.push(e) });
    run(game, 6);
    const p = game.objects.get('a')!.position;
    expect(p.x).toBeCloseTo(0);
    expect(p.y).toBeCloseTo(0.2);
    game.objects.get('base')!.position.x = 2;
    run(game, 6);
    expect(p.x).toBeCloseTo(2);
    expect(events).toEqual([]);
    game.dispose();
  });

  it('settles a damped spring under gravity and restores its initial state on restart', () => {
    const game = new Game(level([ball('a', [0, 0, 0], {
      joint: { type: 'spring', targetAnchor: [0, 3, 0], length: 1, stiffness: 50, damping: 6 },
    })], { floor: null }));
    run(game, 240);
    // Equilibrium spring extension is mass * gravity / stiffness.
    expect(game.objects.get('a')!.position.y).toBeCloseTo(3 - 1 - 12 / 50, 3);
    expect(game.physics.velocity('a')![1]).toBeCloseTo(0, 3);
    game.restart();
    expect(game.objects.get('a')!.position.y).toBe(0);
    expect(game.physics.velocity('a')![1]).toBe(0);
    game.dispose();
  });

  it('damps linear and angular motion per second', () => {
    const game = new Game(level([ball('spin', [0, 0, 0], {
      velocity: [2, 0, 0], linearDamping: Math.log(2), angularVelocity: [0, 0, 1], angularDamping: 2,
    })], space));
    run(game, 60);
    expect(game.physics.velocity('spin')![0]).toBeCloseTo(1, 5);
    expect(game.objects.get('spin')!.rotation.z).toBeCloseTo((1 - Math.exp(-2)) / 2);
    game.dispose();
  });
});

describe('hinges', () => {
  it('pins an offset axle, rejecting rotation perpendicular to it', () => {
    const game = new Game(level([makeNode('box', 'arm', {
      position: [0, -2, 0], scale: [.5, 4, .5], body: {
        type: 'dynamic', joint: { type: 'hinge', axis: [0, 0, 2], anchor: [0, 2, 0] },
      },
    })], { floor: null }));
    const arm = game.objects.get('arm')!;
    expect(game.physics.setAngularVelocity('arm', [11, 14, 4])).toBe(true);
    run(game, 20);
    expect(game.physics.hingeAngle('arm')!).toBeGreaterThan(10);
    expect(game.physics.angularVelocity('arm')![0]).toBeCloseTo(0, 5);
    expect(game.physics.angularVelocity('arm')![1]).toBeCloseTo(0, 5);
    for (let i = 0; i < 120; i++) {
      game.step(1 / 60);
      expect(new Vector3(0, 2, 0).applyQuaternion(arm.quaternion).add(arm.position).length()).toBeLessThan(.001);
      expect(arm.position.z).toBeCloseTo(0, 5);
    }
    game.dispose();
  });

  it('limits torque once per tick and drives equal and opposite spins about the local axle', () => {
    const game = new Game(level([
      { ...ball('wheel', [0, 0, 0], { angularDamping: 0,
        joint: { type: 'hinge', target: 'axle', motorSpeed: 4, maxTorque: .1 } }), rotation: [0, 0, -90] },
      ball('axle', [0, 0, 0], { angularDamping: 0 }),
    ], space));
    // A unit-mass sphere of radius 0.5 has moment of inertia 0.1.
    run(game, 60);
    expect(game.physics.angularVelocity('wheel')![0]).toBeCloseTo(1, 5);
    expect(game.physics.angularVelocity('axle')![0]).toBeCloseTo(-1, 5);
    run(game, 120);
    expect(game.physics.angularVelocity('wheel')![0]).toBeCloseTo(2, 5);
    expect(game.physics.angularVelocity('axle')![0]).toBeCloseTo(-2, 5);
    expect(game.physics.setMotor('axle', 1)).toBe(false);
    expect(game.physics.setMotor('wheel', Infinity)).toBe(false);
    expect(game.physics.setMotor('wheel', 1, -1)).toBe(false);
    expect(game.physics.setMotor('wheel')).toBe(true);
    game.physics.setAngularVelocity('wheel', [0, 0, 0]);
    run(game, 30);
    expect(game.physics.angularVelocity('wheel')![0]).toBeCloseTo(0, 5);
    game.dispose();
  });

  it('holds both stops even across ±180°, reverses, and restores the authored motor', () => {
    const game = new Game(level([ball('wheel', [0, 0, 0], {
      joint: { type: 'hinge', limits: [-177, 172], motorSpeed: 36, maxTorque: 1000 },
    })], space));
    run(game, 30);
    expect(game.physics.hingeAngle('wheel')).toBeCloseTo(172, 4);
    expect(game.physics.setMotor('wheel', -36)).toBe(true);
    run(game, 30);
    expect(game.physics.hingeAngle('wheel')).toBeCloseTo(-177, 4);
    expect(game.physics.angularVelocity('wheel')![1]).toBeCloseTo(0);
    game.restart();
    expect(game.physics.hingeAngle('wheel')).toBeCloseTo(0);
    run(game, 30);
    expect(game.physics.hingeAngle('wheel')).toBeCloseTo(172, 4);
    game.dispose();
  });
});

describe('fast contacts and sensors', () => {
  const wall = makeNode('box', 'wall', { scale: [0.02, 2, 2], body: { type: 'static' } });
  const fast = (kind: 'sphere' | 'box', extra?: Partial<BodySettings>) => makeNode(kind, 'fast', {
    scale: [0.04, 0.04, 0.04], position: [-0.4, 0, 0],
    body: { type: 'dynamic', velocity: [100, 0, 0], ...extra },
  });

  it.each(['box', 'sphere'] as const)('keeps a fast %s on the near side of a thin rotated wall', kind => {
    const game = new Game(level([fast(kind), { ...wall, rotation: [0, 0, 15] }], space));
    game.step(1 / 120);
    const point = game.objects.get('fast')!.position;
    const normal = new Vector3(1, 0, 0).applyQuaternion(game.objects.get('wall')!.quaternion);
    expect(point.dot(normal)).toBeLessThan(-0.029);
    game.dispose();
  });

  it('detects crossing bodies moving in opposite directions', () => {
    const game = new Game(level([fast('sphere', { restitution: 1 }), {
      ...fast('sphere', { velocity: [-100, 0, 0] }), id: 'other', position: [0.4, 0, 0],
    }], space));
    game.step(1 / 120);
    expect(game.physics.velocity('other')![0]).toBeCloseTo(100);
    expect(game.physics.velocity('fast')![0]).toBeCloseTo(-100);
    game.dispose();
  });

  it.each(['box', 'sphere'] as const)('resolves four successive %s rebounds inside one tick', kind => {
    const events: PhysicsContact[] = [];
    const game = new Game(level([
      { ...fast(kind, { restitution: 1 }), position: [0, 0, 0] },
      { ...wall, id: 'left', position: [-.13, 0, 0] },
      { ...wall, id: 'right', position: [.13, 0, 0] },
    ], space), { contact: (_, e) => events.push(e) });
    game.step(1 / 120);
    // The center moves between ±0.1. Two round trips cover 0.8 units.
    expect(game.objects.get('fast')!.position.x).toBeCloseTo(100 / 120 - .8, 5);
    expect(game.physics.velocity('fast')![0]).toBeCloseTo(100);
    expect(events.map(e => e.b)).toEqual(['right', 'left']);
    run(game, 60);
    expect(Math.abs(game.objects.get('fast')!.position.x)).toBeLessThanOrEqual(.101);
    game.dispose();
  });

  it.each(['box', 'sphere'] as const)('sweeps a rotating bar through a small %s between poses', kind => {
    const bar = makeNode('box', 'bar', { scale: [4, .02, .2],
      body: { type: 'dynamic', angularVelocity: [0, 0, 50], angularDamping: 0 } });
    const pin = makeNode(kind, 'pin', { position: [1.6, .3, 0], scale: [.05, .05, .05] });
    for (const sensor of [true, false]) {
      const events: PhysicsContact[] = [];
      const game = new Game(level([bar, { ...pin, body: { type: 'static', sensor } }], space),
        { contact: (_, e) => events.push(e) });
      game.step(1 / 120);
      expect(events).toHaveLength(1);
      expect(events[0].b).toBe('pin');
      expect(game.physics.grounded('pin')).toBe(false);
      if (sensor) {
        expect(events[0].sensor).toBe(true);
        expect(game.objects.get('bar')!.rotation.z).toBeCloseTo(50 / 120);
      } else {
        expect(game.physics.angularVelocity('bar')![2]).toBeLessThan(25);
        expect(game.objects.get('bar')!.position.y).toBeLessThan(-.05);
      }
      game.dispose();
    }
  });

  it('reports a transient sensor crossing without blocking it and filters both masks', () => {
    const sensor = (id: string, x: number, layer: number, mask: number) => makeNode('box', id, {
      scale: wall.scale, position: [x, 0, 0], body: { type: 'static', sensor: true, layer, mask },
    });
    const events: PhysicsContact[] = [];
    const game = new Game(level([
      fast('sphere', { layer: 8, mask: 1 }),
      sensor('ignored', -0.2, 2, 255), sensor('gate', 0, 1, 128), sensor('muted', 0.2, 1, 127),
    ], space), { contact: (_, e) => events.push(e) });
    run(game, 2, 1 / 120);
    expect(game.physics.velocity('fast')![0]).toBe(100);
    expect(events.map(e => [e.phase, e.b, e.sensor])).toEqual([['begin', 'gate', true], ['end', 'gate', true]]);
    game.dispose();
  });

  it('stops at the first wall and does not trigger a sensor beyond it', () => {
    const events: PhysicsContact[] = [];
    const game = new Game(level([
      makeNode('box', 'behind', { body: { type: 'static', sensor: true }, position: [.2, 0, 0], scale: wall.scale }),
      fast('sphere'), wall,
    ], space), { contact: (_, e) => events.push(e) });
    run(game, 6);
    expect(game.objects.get('fast')!.position.x).toBeCloseTo(-0.03);
    expect(events.map(e => e.b)).toEqual(['wall']);
    game.dispose();
  });
});

describe('world queries', () => {
  it('finds the nearest surface with world distances, masks, triggers and exclusions', () => {
    const game = new Game(level([
      ball('ball', [3, 0, 0]),
      ball('hidden', [1, 0, 0]),
      ball('sensor', [2, 0, 0], { sensor: true, layer: 2 }),
    ], space));
    const { physics } = game;
    game.objects.get('hidden')!.visible = false;
    const from: Vec3 = [0, 0, 0], dir: Vec3 = [2, 0, 0];
    expect(physics.raycast(from, dir)).toEqual({
      id: 'ball', distance: 2.5, normal: [-1, 0, 0], point: [2.5, 0, 0], sensor: false,
    });
    expect(physics.raycast(from, dir, 2)).toBeUndefined();
    expect(physics.raycast(from, dir, 2, { sensors: true })?.id).toBe('sensor');
    expect(physics.raycast(from, dir, 4, { sensors: true, mask: 1 })?.id).toBe('ball');
    expect(physics.raycast(from, dir, 4, { ignore: 'ball' })).toBeUndefined();
    expect(physics.raycast(from, from)).toBeUndefined();
    expect(physics.raycast([3, 0, 0], dir)?.distance).toBe(.5);
    expect(physics.overlapSphere(from, 2.5)).toEqual(['ball']);
    expect(physics.overlapSphere(from, 3, { mask: 2, sensors: true })).toEqual(['sensor']);
    expect(physics.overlapSphere(from, NaN)).toEqual([]);
    game.dispose();
  });

  it('uses the oriented box rather than its world bounding box and sees scripted transforms', () => {
    const game = new Game(level([makeNode('box', 'bar', {
      rotation: [0, 0, 45], scale: [6, .2, 1], body: { type: 'static' },
    })], space));
    const { physics } = game;
    const hit = physics.raycast([0, 2, 0], [0, -1, 0])!;
    expect(hit.distance).toBeCloseTo(2 - .1 * Math.SQRT2);
    expect(hit.normal[0]).toBeCloseTo(-Math.SQRT1_2);
    expect(hit.normal[1]).toBeCloseTo(Math.SQRT1_2);
    expect(physics.overlapSphere([1, -1, 0], .4)).toEqual([]);
    expect(physics.overlapSphere([1, 1, 0], .1)).toEqual(['bar']);
    game.objects.get('bar')!.position.z = 8;
    expect(physics.raycast([0, 0, 0], [0, 0, 1])?.distance).toBeCloseTo(7.5);
    game.dispose();
  });

  it('matches the transformed terrain triangles and only uses the floor outside terrain', () => {
    const terrain = { size: 4, resolution: 2, heights: [-2, 0, 1, 1, -2, 1, -1, 0, 1] };
    const game = new Game(level([makeNode('terrain', 'hills', {
      terrain, scale: [1.5, 2, .8], rotation: [0, 30, 0], position: [2, 1, 1],
    })], { floor: -10 }));
    const down: Vec3 = [0, -1, 0];
    const { physics } = game;
    expect(physics.raycast([2, 10, 1], down)?.distance).toBeCloseTo(13);
    expect(physics.raycast([9, 10, 1], down)?.id).toBeNull();
    expect(physics.raycast([2, 10, 1], down, 50, { ground: false })).toBeUndefined();
    const hills = game.objects.get('hills')!;
    hills.updateMatrixWorld();
    for (let i = -8; i <= 8; i++) {
      const from: Vec3 = [-4, 3, i / 2 + 1], dir: Vec3 = [1, -.45, 0];
      const ray = new Raycaster(new Vector3(...from), new Vector3(...dir).normalize());
      const surface = ray.intersectObject(hills)[0];
      const hit = physics.raycast(from, dir);
      if (surface) expect(hit?.distance).toBeCloseTo(surface.distance, 5);
      else expect(hit?.id).toBeNull();
    }
    game.dispose();
  });
});

describe('rigid bodies', () => {
  it('does not enable gravity in existing scenes, and rejects invalid settings', () => {
    const game = new Game(level([makeNode('box', 'old', { position: [0, 4, 0] })]));
    run(game, 60);
    expect(game.physics.active).toBe(false);
    expect(game.objects.get('old')!.position.y).toBe(4);
    game.dispose();
    for (const fields of [
      { type: 'ghost' }, { mass: 0 }, { velocity: [0, Infinity, 1] }, { angularVelocity: [1, 2] },
      { shape: 'mesh' }, { lockRotation: 0 }, { restitution: -0.2 }, { friction: 2 },
    ]) {
      const node = { ...ball('b', [0, 0, 0]), body: { type: 'dynamic', ...fields } };
      expect(() => validateProject({ ...createProject(), nodes: [node] })).toThrow(/body/);
    }
    for (const physics of [null, [], 'on', { gravity: -1 }, { floor: NaN }]) {
      expect(() => validateProject({ ...createProject(), physics })).toThrow(/gravity/);
    }
  });

  it('steps independently of render rate and permits open space below the origin', () => {
    const project = level([ball('a', [0, 1, 0], { velocity: [2, 0, 0] })], { gravity: 8, floor: null });
    const slow = new Game(project), fast = new Game(project);
    run(slow, 20, 1 / 20);
    run(fast, 144, 1 / 144);
    const position = fast.objects.get('a')!.position;
    expect(position.toArray()).toEqual(slow.objects.get('a')!.position.toArray());
    expect(position.x).toBeCloseTo(2);
    expect(position.y).toBeCloseTo(-3, 1);
    expect(fast.physics.velocity('a')![1]).toBeCloseTo(-8);
    slow.dispose();
    fast.dispose();
  });

  it('uses mass for linear impulses and a world-space lever arm for spin, then resets both', () => {
    const body: BodySettings = { type: 'dynamic', mass: 2 };
    const game = new Game(level([makeNode('box', 'block', { body })], { gravity: 0, floor: null }));
    expect(game.physics.impulse('block', [4, 0, 0], [0, 0.5, 0])).toBe(true);
    expect(game.physics.velocity('block')).toEqual([2, 0, 0]);
    game.step(0.1);
    const block = game.objects.get('block')!;
    expect(block.position.x).toBeCloseTo(0.2);
    expect(block.rotation.z).toBeLessThan(-0.4);
    game.restart();
    game.step(0.1);
    expect(block.position.x).toBe(0);
    expect(block.rotation.z).toBe(0);
    expect(game.physics.velocity('block')).toEqual([0, 0, 0]);
    game.dispose();
  });

  it('bounces spheres, emitting a single begin and end per contact', () => {
    const events: PhysicsContact[] = [];
    const game = new Game(level([
      ball('a', [-1, 0, 0], { restitution: 1, velocity: [2, 0, 0] }),
      ball('b', [1, 0, 0], { velocity: [-2, 0, 0] }),
    ], { gravity: 0, floor: null }), { contact: (_, event) => events.push(event) });
    run(game, 30);
    expect(game.physics.velocity('a')![0]).toBeCloseTo(-2);
    expect(game.physics.velocity('b')![0]).toBeCloseTo(2);
    expect(events.map(e => [e.phase, e.a, e.b])).toEqual([['begin', 'a', 'b'], ['end', 'a', 'b']]);
    expect(events[0].normal[0]).toBeCloseTo(-1);
    game.dispose();
  });

  it('uses an oriented ramp normal and rolls the sphere downhill', () => {
    const ramp = makeNode('box', 'ramp', { body: { type: 'static' }, rotation: [0, 0, 15],
      position: [0, 1, 0], scale: [6, 0.5, 4] });
    const events: PhysicsContact[] = [];
    const game = new Game(level([ramp, ball('ball', [0, 3, 0])]), { contact: (_, event) => events.push(event) });
    run(game, 45);
    expect(events[0].b).toBe('ramp');
    expect(events[0].normal[0]).toBeCloseTo(-Math.sin(Math.PI / 12));
    expect(game.objects.get('ball')!.rotation.z).toBeGreaterThan(0.3);
    expect(game.physics.velocity('ball')![0]).toBeLessThan(-1);
    expect(game.physics.impulse('ramp', [1, 0, 0])).toBe(false);
    game.dispose();
  });

  it('supports a box stack and slows sliding boxes according to friction', () => {
    const box = (id: string, y: number, z: number, velocity: number, friction: number) =>
      makeNode('box', id, { position: [0, y, z],
        body: { type: 'dynamic', velocity: [velocity, 0, 0], friction, lockRotation: true } });
    const game = new Game(level([
      box('lower', 0.5, 0, 0, 0.5), box('upper', 2.5, 0, 0, 0.5),
      box('rough', 0.5, 2, 3, 1), box('smooth', 0.5, -2, 3, 0),
    ]));
    run(game, 90);
    expect(game.objects.get('upper')!.position.y).toBeCloseTo(1.5, 2);
    expect(game.physics.grounded('upper')).toBe(true);
    expect(game.physics.velocity('rough')![0]).toBeCloseTo(0);
    expect(game.physics.velocity('smooth')![0]).toBeCloseTo(3);
    game.dispose();
  });

  it('lets an upright player jump up from a wall, land on a platform, walk off and land again', () => {
    const hero = makeNode('box', 'hero', { role: 'player', position: [-2, 0.5, 0] });
    const step = makeNode('box', 'step', { body: { type: 'static' }, position: [0, 0.5, 0], scale: [2, 1, 2] });
    const game = new Game(level([hero, step]));
    game.camera.position.set(0, 5, 10);
    game.keys.add('d');
    run(game, 15);
    expect(game.player!.position.x).toBeCloseTo(-1.5);
    game.jump();
    run(game, 12);
    const vy = game.physics.velocity('hero')![1];
    game.jump();
    expect(game.physics.velocity('hero')![1]).toBe(vy);
    run(game, 28);
    game.keys.clear();
    run(game, 30);
    expect(game.player!.position.y).toBeCloseTo(1.5);
    expect(game.physics.grounded('hero')).toBe(true);
    game.keys.add('d');
    run(game, 75);
    expect(game.player!.position.y).toBeCloseTo(0.5);
    expect(game.physics.grounded('hero')).toBe(true);
    game.dispose();
  });

  it('uses visible terrain in place of the plane, including valleys below zero', () => {
    const terrain = { size: 5, resolution: 1, heights: [-1, -1, -1, -1] };
    const game = new Game(level([
      makeNode('terrain', 'valley', { terrain, scale: [1, 2, 1] }),
      makeNode('terrain', 'hidden', { terrain, position: [0, 5, 0], hidden: true }),
      makeNode('box', 'hero', { role: 'player', position: [0, 1, 0] }),
      ball('outside', [5, 1, 0]),
    ]));
    run(game, 60);
    expect(game.player!.position.y).toBeCloseTo(-1.5);
    expect(game.objects.get('outside')!.position.y).toBeCloseTo(0.5);
    game.dispose();
  });

  it('runs graph actions alongside script hooks and releases contacts on restart', () => {
    const seen: PhysicsContact[] = [];
    const game = new Game({
      ...level([ball('ball', [0, 0.5, 0])]),
      graph: { nodes: [
        { id: 'hit', kind: 'contact', x: 0, y: 0, target: 'ball', next: 'kick' },
        { id: 'kick', kind: 'impulse', x: 1, y: 0, target: 'ball', axis: 'y', value: 3 },
      ] },
    }, { contact: (_, event) => seen.push(event) });
    for (let i = 0; i < 2; i++) {
      game.restart();
      run(game, 6);
      expect(game.physics.velocity('ball')![1]).toBeGreaterThan(1);
    }
    expect(seen.map(e => e.phase)).toEqual(['begin', 'end', 'begin', 'end']);
    expect(seen.every(e => e.b === null)).toBe(true);
    game.dispose();
  });
});
