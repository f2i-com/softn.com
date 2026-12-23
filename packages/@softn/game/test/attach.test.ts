import { afterEach, describe, expect, it } from 'vitest';
import { Game } from '../src/game';
import { attachedTo, carryAttached, createProject, makeNode, validateProject, type GameNode } from '../src/index';

let game: Game | undefined;
afterEach(() => { game?.dispose(); game = undefined; });
const body = makeNode('box', 'body', { name: 'Body', role: 'player', position: [0, 0, 0] });
const arm = makeNode('box', 'arm', { name: 'Arm', attach: 'body', position: [1, 0, 0] });
const hand = makeNode('box', 'hand', { name: 'Hand', attach: 'arm', position: [2, 0, 0] });
const project = (nodes: GameNode[]) => ({ ...createProject('Attach'), radius: 50, speed: 4, nodes });

it('takes the arm and the hand along while the player walks, and back with a new run', () => {
  game = new Game(validateProject(project([hand, arm, body])), {}, false, false, true);
  game.restart();
  game.setKey('d', true);
  for (let i = 0; i < 60; i++) game.step(1 / 60);
  const at = (id: string) => game!.objects.get(id)!.position;
  expect(at('body').length()).toBeGreaterThan(3);
  expect(at('arm').distanceTo(at('body'))).toBeCloseTo(1, 5);
  expect(at('hand').distanceTo(at('body'))).toBeCloseTo(2, 5);
  game.setKey('d', false);
  game.restart();
  expect(at('hand').toArray().map(n => Math.round(n * 1e6) / 1e6 + 0)).toEqual([2, 0, 0]);
});

describe('while editing', () => {
  it('moves and turns what hangs on an object, however far down', () => {
    const moved = carryAttached([hand, arm, body], new Map([['body', { position: [0, 3, 0] as GameNode['position'], rotation: [0, 90, 0] as GameNode['rotation'] }]]));
    expect(moved.get('arm')!.position!.map(n => n + 0)).toEqual([0, 3, -1]);
    expect(moved.get('hand')!.position!.map(n => n + 0)).toEqual([0, 3, -2]);
    expect(moved.get('hand')!.rotation![1]).toBeCloseTo(90, 3);
  });
  it('leaves a part alone that is moved itself, and one whose parent stays', () => {
    const own = { position: [9, 9, 9] as GameNode['position'] };
    expect(carryAttached([arm, body], new Map([['body', { position: [1, 1, 1] as GameNode['position'] }], ['arm', own]])).get('arm')).toBe(own);
    expect(carryAttached([arm, body], new Map([['body', { color: '#ffffff' }]])).has('arm')).toBe(false);
  });
  it('finds everything that is attached', () => {
    expect(attachedTo([hand, arm, body], 'body')).toEqual(new Set(['arm', 'hand']));
    expect(attachedTo([hand, arm, body], 'hand')).toEqual(new Set());
  });
});

it('refuses circles, missing objects and parts that move by themselves', () => {
  const check = (...nodes: GameNode[]) => () => validateProject(project(nodes));
  expect(check(body, arm, hand)).not.toThrow();
  expect(check({ ...arm, attach: 'hand' }, hand)).toThrow(/circle/);
  expect(check(arm)).toThrow(/object of the scene/);
  expect(check(body, { ...arm, role: 'pickup' })).toThrow(/cannot be attached/);
});
