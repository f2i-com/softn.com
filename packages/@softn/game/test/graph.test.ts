import { describe, expect, it, vi } from 'vitest';
import { Object3D } from 'three';
import { createGraphHooks, maxGraphNodes, validateGraph, type GameGraph, type GraphNode } from '../src/graph';
import { Game } from '../src/game';
import { createProject, makeNode, validateProject } from '../src/project';

const pos = { x: 0, y: 0 };
const hero = makeNode('box', 'hero', { role: 'player' });

function harness(...nodes: GraphNode[]) {
  const player = new Object3D();
  const keys = new Set<string>();
  const jump = vi.fn();
  const impulse = vi.fn();
  const game = {
    keys, jump, physics: { impulse }, objects: new Map([['hero', player]]), playerNode: hero,
    disposed: false, score: 0, speed: 3,
  } as unknown as Game;
  const hooks = createGraphHooks({ nodes });
  const tick = () => hooks.update?.(game, 0.05);
  return { player, game, impulse, jump, hooks, keys, tick };
}

describe('visual scripts', () => {
  it('refuses broken wires, cycles, duplicate IDs, unsafe fields and excessive complexity', () => {
    const action = { ...pos, id: 'a', kind: 'speed', value: 3 };
    const entry = { ...pos, id: 'b', kind: 'start' };
    const test = { ...pos, id: 'c', kind: 'score', value: 2 };
    for (const invalid of [
      null, [], {}, { nodes: null },
      { nodes: Array.from({ length: maxGraphNodes + 1 }, (_, i) => ({ ...action, id: 'a' + i })) },
      { nodes: [action, action] }, { nodes: [{ ...entry, key: null }] },
      { nodes: [{ ...action, next: 'missing' }] }, { nodes: [entry, { ...action, next: 'b' }] },
      { nodes: [{ ...action, otherwise: 'a' }] }, { nodes: [{ ...action, value: Infinity }] },
      { nodes: [{ ...action, value: -5 }] }, { nodes: [{ ...action, x: NaN }] },
      { nodes: [{ ...action, kind: 'run', code: 'bad()' }] }, { nodes: [{ ...test, value: 1.5 }] },
      { nodes: [{ ...action, kind: 'move', target: 'hero', axis: 'constructor' }] },
    ]) expect(() => validateGraph(invalid)).toThrow();
    expect(() => validateGraph({ nodes: [{ ...test, otherwise: 'c' }] })).toThrow(/loop/);
    expect(() => validateGraph({ nodes: [{ ...test, otherwise: 'a' }, { ...action, next: 'c' }] })).toThrow(/loop/);
    expect(() => validateProject({ ...createProject(), graph: { nodes: [{ ...action, next: 'a' }] } })).toThrow(/loop/);
  });

  it('preserves a Shift sprint rule across JSON and runs it after JavaScript', () => {
    const graph: GameGraph = { nodes: [
      { ...pos, id: 'frame', kind: 'update', next: 'check' },
      { ...pos, id: 'check', kind: 'held', key: 'Shift', next: 'fast', otherwise: 'slow' },
      { ...pos, id: 'fast', kind: 'speed', value: 7 },
      { ...pos, id: 'slow', kind: 'speed', value: 3 },
    ] };
    const project = validateProject(JSON.parse(JSON.stringify({ ...createProject(), nodes: [hero], graph })));
    const game = new Game(project, { update: g => { g.speed = 2; } });
    game.restart();
    game.step(.05);
    expect(game.speed).toBe(3);
    game.keys.add('shift');
    game.step(.05);
    expect(game.speed).toBe(7);
    game.keys.delete('shift');
    game.step(.05);
    expect(game.speed).toBe(3);
    expect(project.graph).toEqual(graph);
    game.dispose();
  });

  it('integrates update movement per second, with single steps on other events', () => {
    const { hooks, game, player, tick } = harness(
      { ...pos, id: 'a', kind: 'start', next: 'b' },
      { ...pos, id: 'b', kind: 'move', target: '$player', axis: 'x', value: 3, next: 'c' },
      { ...pos, id: 'c', kind: 'spin', target: 'hero', axis: 'y', value: 180 },
      { ...pos, id: 'd', kind: 'update', next: 'b' },
    );
    hooks.start?.(game);
    expect(player.position.x).toBe(3);
    expect(player.rotation.y).toBeCloseTo(Math.PI);
    tick();
    expect(player.position.x).toBeCloseTo(3.15);
    expect(player.rotation.y).toBeCloseTo(Math.PI * 1.05);
  });

  it('fires once per key press and resets edge detection on restart', () => {
    const { game, jump, keys, hooks, tick } = harness(
      { ...pos, id: 'input', kind: 'key', key: 'E', next: 'hop' },
      { ...pos, id: 'hop', kind: 'jump' },
    );
    keys.add('e');
    tick();
    tick();
    expect(jump).toHaveBeenCalledOnce();
    keys.clear();
    tick();
    keys.add('e');
    tick();
    expect(jump).toHaveBeenCalledTimes(2);
    hooks.start?.(game);
    tick();
    expect(jump).toHaveBeenCalledTimes(3);
  });

  it('skips removed targets, branches on score and visibility, and chains actions', () => {
    const { game, player, jump, hooks } = harness(
      { ...pos, id: 'a', kind: 'collect', next: 'check' },
      { ...pos, id: 'check', kind: 'score', value: 2, next: 'removed', otherwise: 'hide' },
      { ...pos, id: 'removed', kind: 'visibility', mode: 'toggle', target: 'gone', next: 'test' },
      { ...pos, id: 'test', kind: 'visible', target: 'gone', otherwise: 'toggle' },
      { ...pos, id: 'hide', kind: 'visibility', mode: 'hide', target: 'hero' },
      { ...pos, id: 'toggle', kind: 'visibility', mode: 'toggle', target: 'hero' },
      { ...pos, id: 'b', kind: 'win', next: 'ok' },
      { ...pos, id: 'ok', kind: 'visible', target: '$player', next: 'hop' },
      { ...pos, id: 'hop', kind: 'jump' },
    );
    hooks.collect?.(game, hero);
    expect(player.visible).toBe(false);
    hooks.win?.(game);
    expect(jump).not.toHaveBeenCalled();
    game.score = 2;
    hooks.collect?.(game, hero);
    expect(player.visible).toBe(true);
    hooks.win?.(game);
    expect(jump).toHaveBeenCalledOnce();
  });

  it('routes the beginning of contact to a selected dynamic body', () => {
    const { hooks, game, impulse } = harness(
      { ...pos, id: 'a', kind: 'contact', target: 'hero', next: 'b' },
      { ...pos, id: 'b', kind: 'impulse', target: '$player', axis: 'y', value: 6 },
    );
    hooks.contact?.(game, { phase: 'begin', a: 'other', b: null, normal: [0, 1, 0] });
    hooks.contact?.(game, { phase: 'end', a: 'hero', b: null, normal: [0, 1, 0] });
    expect(impulse).not.toHaveBeenCalled();
    hooks.contact?.(game, { phase: 'begin', a: 'other', b: 'hero', normal: [0, 1, 0] });
    expect(impulse).toHaveBeenCalledExactlyOnceWith('hero', [0, 6, 0]);
  });
});
