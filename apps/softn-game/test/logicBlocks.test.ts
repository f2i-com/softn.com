import { expect, it } from 'vitest';
import { createProject, graphActions, graphConditions, graphEvents, makeNode, validateGraph, type GraphNode } from '@softn/game';
import { menuGroups, newBlock } from '../src/LogicBlocks';

const old = ['start', 'update', 'key', 'collect', 'contact', 'win', 'held', 'score', 'visible',
  'speed', 'jump', 'move', 'spin', 'impulse', 'visibility', 'animation', 'motion'];

it('offers every kind of block once, under the right heading', () => {
  const columns = menuGroups.map(groups => groups.flatMap(g => g.kinds).sort());
  expect(columns).toEqual([graphEvents, graphConditions, graphActions].map(list => [...list].sort()));
});

it('adds every new block ready to play, also to an empty scene', () => {
  const full = { ...createProject('Blocks'), nodes: [makeNode('island', 'ground'), makeNode('fox', 'hero', { role: 'player' }), makeNode('gate', 'gate')] };
  for (const project of [full, { ...createProject('Empty'), nodes: [] }]) {
    const nodes = menuGroups.flat().flatMap(g => g.kinds).filter(k => !old.includes(k))
      .map((kind, i) => newBlock(kind, { id: 'b' + i, x: 0, y: 0 }, project)!);
    expect(nodes).toHaveLength(16);
    expect(() => validateGraph({ nodes })).not.toThrow();
    if (project === full) expect(nodes.find(n => n.kind === 'enter')).toMatchObject({ target: 'gate' });
    // Under everything, or a player at the bottom of the scene would lose at once.
    const low = { ...project, nodes: [...project.nodes, makeNode('box', 'cellar', { position: [0, -20, 0] })] };
    expect(newBlock('fall', { id: 'f', x: 0, y: 0 }, low)).toMatchObject({ below: -25 });
  }
});

it('starts Win or lose with the result that is still missing', () => {
  const at = { x: 0, y: 0 };
  const result = (nodes: GraphNode[], after?: string) =>
    (newBlock('end', { id: 'end', ...at }, { ...createProject('Ends'), graph: { nodes } }, after) as { result: string }).result;
  const fall: GraphNode = { id: 'fall', kind: 'fall', below: -5, ...at };
  const nodes: GraphNode[] = [{ ...fall, next: 'lives' }, { id: 'lives', kind: 'number', name: 'lives', compare: '>=', value: 1, next: 'again', otherwise: 'say', ...at },
    { id: 'again', kind: 'restart', ...at }, { id: 'say', kind: 'message', text: 'Oh no!', ...at }, { id: 'arrive', kind: 'enter', target: 'gate', radius: 1, ...at }];
  expect(result([])).toBe('win');
  expect(result([fall], 'fall')).toBe('lose');
  // Also with other blocks between, but not on another path.
  expect(result(nodes, 'say')).toBe('lose');
  expect(result(nodes, 'arrive')).toBe('win');
  expect(result(nodes)).toBe('win');
  const end = (value: 'win' | 'lose'): GraphNode => ({ id: value, kind: 'end', result: value, ...at });
  expect(result([...nodes, end('win')], 'arrive')).toBe('lose');
  expect(result([...nodes, end('lose')], 'arrive')).toBe('win');
  // A path can lead back to where it began.
  expect(result([{ id: 'a', kind: 'wait', seconds: 1, next: 'b', ...at }, { id: 'b', kind: 'wait', seconds: 1, next: 'a', ...at }], 'b')).toBe('win');
});
