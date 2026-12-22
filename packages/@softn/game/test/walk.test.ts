import { describe, expect, it } from 'vitest';
import { LogicDebugger } from '../src/graph';
import { Game } from '../src/game';
import { createProject, makeNode, type GameNode } from '../src/project';

const play = (nodes: GameNode[], radius = 50) => {
  const game = new Game({ ...createProject('Walk'), radius, speed: 4, nodes, camera: { position: [0, 5, 10], target: [0, 0, 0] } }, {}, undefined, false, true);
  game.restart();
  const walk = (key: string, seconds: number) => {
    game.setKey(key, true);
    for (let i = 0; i < seconds * 60; i++) game.step(1 / 60);
    game.setKey(key, false);
    return [game.player!.position.x, game.player!.position.z].map(v => Math.round(v * 100) / 100 + 0);
  };
  return { game, walk };
};
const hero = (position: [number, number, number] = [0, 0, 0]) => makeNode('fox', 'hero', { role: 'player', position });

describe('walking among Solids without physics', () => {
  it('walks on a Solid floor, off it and back on', () => {
    const floor = makeNode('box', 'floor', { role: 'solid', position: [0, -0.5, 0], scale: [6, 1, 6] });
    const { game, walk } = play([hero(), floor]);
    expect(walk('w', 1)).toEqual([0, -4]);
    expect(walk('s', 2)).toEqual([0, 4]);
    expect(walk('d', 0.5)).toEqual([2, 4]);
    game.dispose();
  });

  it('walks from one platform to the next, also from the end of a long one', () => {
    const plank = (id: string, x: number) => makeNode('box', id, { role: 'solid', position: [x, -0.5, 0], scale: [5, 1, 20] });
    // The circle around the first one ends at 8.25, short of the player.
    const { game, walk } = play([hero([0, 0, 9]), plank('one', 0), plank('two', 5)]);
    expect(walk('w', 2)).toEqual([0, 1]);
    expect(walk('d', 1)).toEqual([4, 1]);
    game.dispose();
  });

  it('keeps a flat Solid as a fence for a player who begins beside it', () => {
    const pond = makeNode('cylinder', 'pond', { role: 'solid', position: [0, -0.04, -6], scale: [4, 0.02, 4] });
    const { game, walk } = play([hero(), pond]);
    // The circle has a radius of 1.85.
    expect(walk('w', 3)[1]).toBeCloseTo(-4.15, 0);
    expect(walk('w', 1)[1]).toBeGreaterThan(-4.16);
    game.dispose();
  });

  it('is stopped by a Solid that rises above the feet, jumping or not', () => {
    const wall = makeNode('box', 'wall', { role: 'solid', position: [0, 0.2, -3], scale: [1, 0.4, 1] });
    const { game, walk } = play([hero(), makeNode('box', 'floor', { role: 'solid', position: [0, -0.5, 0], scale: [6, 1, 6] }), wall]);
    // The circle around the box has a radius of 0.65.
    expect(walk('w', 2)[1]).toBeCloseTo(-2.35, 0);
    game.jump();
    expect(walk('w', 0.5)[1]).toBeGreaterThan(-2.36);
    wall.position[1] = -3;
    game.objects.get('wall')!.position.y = -0.3;
    expect(walk('w', 1)[1]).toBeLessThan(-5);
    game.dispose();
  });

  it('lets a player who is inside a Solid out, but not further in', () => {
    const { game, walk } = play([hero([1, 0, 0]), makeNode('box', 'rock', { role: 'solid', scale: [6, 6, 6] })]);
    expect(walk('a', 1)).toEqual([1, 0]);
    // Outwards only. The circle has a radius of 2.65.
    expect(walk('d', 1)).toEqual([5, 0]);
    expect(walk('a', 1)[0]).toBeCloseTo(2.65, 0);
    game.dispose();
  });
});

describe('a drag while the game does not run', () => {
  it('is forgotten after a pause and while a breakpoint holds the game', () => {
    const debug = new LogicDebugger();
    const game = new Game({ ...createProject('Look'), nodes: [hero()], controls: { look: 'drag' },
      camera: { position: [0, 5, 10], target: [0, 0, 0], follow: { mode: 'first-person', distance: 0, height: 1, smoothing: 0 } } },
    { debugger: debug }, undefined, false, true);
    game.restart();
    game.step(1 / 60);
    const facing = () => game.player!.rotation.y, start = facing();
    game.paused = true;
    game.input.look(400, 0);
    game.paused = false;
    game.step(1 / 60);
    expect(facing()).toBe(start);
    debug.pause();
    game.input.look(400, 0);
    debug.resume();
    game.step(1 / 60);
    expect(facing()).toBe(start);
    game.input.look(90, 0);
    game.step(1 / 60);
    expect(Math.abs(facing() - start)).toBeCloseTo(Math.PI / 6, 6);
    game.dispose();
  });
});
