import { describe, expect, it } from 'vitest';
import { Game } from '../src/game';
import { createProject, makeNode, validateProject, type GameNode, type Vec3 } from '../src/project';
import type { BodySettings, PhysicsContact, PhysicsSettings } from '../src/physics';

const box = (id: string, position: Vec3, body: Partial<BodySettings> = {}) =>
  makeNode('box', id, { position, body: { type: 'dynamic', ...body } });
const scene = (nodes: GameNode[], physics: PhysicsSettings = {}) => ({ ...createProject(), nodes, physics });
const run = (game: Game, seconds = 1) => {
  for (let i = 0; i < seconds * 60; i++) game.step(1 / 60);
};
const tick = 1 / 120;

describe('persistent contact patches', () => {
  it('clips a rotated square to an octagon and reports immutable snapshots', () => {
    const top = box('top', [0, 1.5, 0]);
    top.rotation[1] = 35;
    const game = new Game(scene([top, box('base', [0, .5, 0], { type: 'static' })]));
    game.step(tick);
    const [event] = game.physics.contactsFor('base');
    expect(event).toMatchObject({ a: 'top', b: 'base', pointCount: 8 });
    expect(event.point![1]).toBeCloseTo(1, 2);
    expect(event.normalImpulse).toBeCloseTo(.1, 3);
    event.normal[1] = event.point![1] = 12;
    expect(game.physics.contactsFor('top')[0].normal[1]).toBe(1);
    expect(game.physics.contactsFor('top')[0].point![1]).toBeCloseTo(1, 2);
    run(game);
    expect(game.physics.sleeping('top')).toBe(true);
    expect(game.physics.contactsFor('top')[0].pointCount).toBe(8);
  });

  it('sums load over the face, respecting mass, impact speed and contact history', () => {
    const events: PhysicsContact[] = [];
    const game = new Game(scene([box('a', [0,.52,0], { velocity: [0,-4,0], mass: 2 })]), {
      contact(_, event) { events.push(event); },
    });
    run(game);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ phase: 'begin', b: null, pointCount: 4 });
    expect(events[0].normalImpulse).toBeCloseTo(8.2, 2);
    game.physics.impulse('a', [0,8,0]);
    game.step(tick);
    expect(events[1].phase).toBe('end');
    expect(game.physics.contactsFor('a')).toEqual([]);
  });

  it('does not hold a load whose centre of mass extends past a ledge', () => {
    const game = new Game(scene([box('a', [.8,1.5,0]), box('base', [0,.5,0], { type: 'static' })]));
    run(game, 2);
    const a = game.objects.get('a')!;
    expect(a.position.x).toBeGreaterThan(1.2);
    expect(a.position.y).toBeCloseTo(.5, 2);
    expect(Math.abs(a.rotation.z)).toBeGreaterThan(1.4);
  });

  it('rejects invalid stability controls', () => {
    for (const solverIterations of [NaN, 2, 5.1, 25]) {
      expect(() => validateProject(scene([], { solverIterations }))).toThrow();
    }
    expect(() => validateProject(scene([box('a', [0,0,0], { canSleep: 'on' as unknown as boolean })]))).toThrow();
  });
});

describe('resting bodies', () => {
  it('retains quiet contact events and detects a teleported obstacle outside the resting island',()=>{
    const events: PhysicsContact[] = [];
    const game = new Game(scene([
      box('crate',[0,.5,0]),box('other',[5,.5,0],{type:'static'}),
    ]),{contact:(_,event)=>events.push(event)});
    run(game,2);
    expect(game.physics.sleeping('crate')).toBe(true);
    expect(game.physics.contactsFor('crate')[0]).toMatchObject({b:null,normalImpulse:0});
    expect(events).toHaveLength(1);
    game.objects.get('other')!.position.x=.96;
    game.step(tick);
    expect(game.physics.sleeping('crate')).toBe(false);
    expect(events.at(-1)).toMatchObject({phase:'begin',a:'crate',b:'other'});
    game.objects.get('other')!.visible=false;
    game.step(tick);
    expect(events.at(-1)).toMatchObject({phase:'end',a:'crate',b:'other'});
  });

  it('invalidates a quiet scene when a hidden dynamic body becomes visible',()=>{
    const game = new Game(scene([box('base',[0,.5,0]),{...box('load',[0,2,0]),hidden:true}]));
    run(game,2);
    game.objects.get('load')!.visible=true;
    game.step(tick);
    expect(game.physics.velocity('load')![1]).toBeLessThan(0);
    run(game,.35);
    expect(game.physics.contactsFor('load').some(hit=>hit.a==='base' || hit.b==='base')).toBe(true);
  });

  it('settles successive off-centre drops without alternating between face and edge contacts', () => {
    const crates = [0,1,2].map(i => ({ ...box('cargo-' + (i+1), [0,4.4,0],
      { shape:'box', friction:.66, restitution:.015, angularDamping:.7 }),
      hidden:i > 0, scale:[2.4,1.12,1.35] as Vec3 }));
    const dock = box('dock',[0,-.23,0],{type:'static',friction:.72});
    dock.scale = [3.5,.46,2.5];
    const game = new Game(scene([...crates,dock], { gravity:14, floor:null, solverIterations:18 }));
    let current = 0;
    for (let frame=1; frame<=120; frame++) {
      game.step(.1);
      if (!crates[current]) continue;
      const { id } = crates[current];
      const obj = game.objects.get(id)!;
      obj.visible = true;
      obj.position.set(.32*Math.sin(game.time*(2+current*.4)),4.4,0);
      game.physics.setVelocity(id,[0,0,0]);
      if (frame === [6,31,59][current]) current++;
    }
    for (const [i,n] of crates.entries()) {
      expect(game.physics.sleeping(n.id)).toBe(true);
      expect(game.objects.get(n.id)!.position.y).toBeCloseTo((i+.5)*1.12,1);
    }
    game.dispose();
  });

  it('settles an eight-box stack, then wakes the entire stack on a top impulse', () => {
    const stack = Array.from({ length: 8 }, (_, i) => box('box' + i, [i * .02, .5 + i, 0]));
    const game = new Game(scene(stack, { solverIterations: 18 }));
    run(game, 2);
    for (const { id, position } of stack) {
      expect(game.physics.sleeping(id)).toBe(true);
      expect(game.objects.get(id)!.position.distanceTo({ x: position[0], y: position[1], z: 0 })).toBeLessThan(.04);
    }
    const top = game.objects.get('box7')!;
    const before = top.position.clone();
    run(game, 2);
    expect(top.position.equals(before)).toBe(true);
    game.physics.impulse('box7', [3,3,0]);
    expect(stack.every(n => !game.physics.sleeping(n.id))).toBe(true);
    run(game, .1);
    expect(top.position.x).toBeGreaterThan(before.x + .15);
  });

  it('wakes when support is hidden or moved, on override, and on restart', () => {
    const game = new Game(scene([box('a', [0,1.5,0]), box('b', [0,.5,0], { type: 'kinematic' })]));
    for (const change of [
      () => { game.objects.get('b')!.visible = false; },
      () => { game.objects.get('b')!.position.y = -3; },
      () => game.physics.setVelocity('b', [0,-2,0]),
      () => game.physics.setVelocity('a', [0,3,0]),
      () => game.physics.setForce('a', [0,20,0]),
      () => game.physics.setTorque('a', [1,0,0]),
      () => game.physics.setAngularVelocity('a', [0,2,0]),
      () => game.physics.wake('a'),
    ]) {
      game.restart();
      expect(game.physics.sleeping('a')).toBe(false);
      run(game);
      expect(game.physics.sleeping('a')).toBe(true);
      change();
      game.step(tick);
      expect(game.physics.sleeping('a')).toBe(false);
    }
    expect(game.physics.wake('b')).toBe(false);
  });

  it('wakes on impact while sensors, floating pairs and disabled bodies stay active', () => {
    const game = new Game(scene([
      box('a', [0,.5,0]), box('b', [0,5,0], { gravityScale: 0 }),
      box('sensor', [0,.6,0], { sensor: true, gravityScale: 0 }),
      box('c', [3,.5,0], { canSleep: false }),
      box('d', [6,2,0], { gravityScale: 0 }), box('e', [6,3,0], { gravityScale: 0 }),
    ]));
    run(game);
    expect(game.physics.sleeping('a')).toBe(true);
    for (const id of ['b','sensor','c','d','e']) expect(game.physics.sleeping(id)).toBe(false);
    game.physics.setVelocity('b', [0,-10,0]);
    run(game, .4);
    expect(game.physics.sleeping('a')).toBe(false);
    expect(game.physics.contactsFor('a').some(c => c.b === 'b')).toBe(true);
  });
});
