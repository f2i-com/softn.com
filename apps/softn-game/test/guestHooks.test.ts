// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import { createProject, type Game, type GameHooks } from '@softn/game';
import { play } from '../src/guest';

const mounted = vi.hoisted(() => ({ hooks: undefined as unknown }));
vi.mock('@softn/game', async load => ({ ...await load<typeof import('@softn/game')>(),
  mountGame: (_canvas: unknown, _project: unknown, hooks: unknown) => {
    mounted.hooks = hooks;
    return { pause() {}, resume() {}, game: { project: {}, pickups: [], interactions: () => [], input: { device: 'keys' } } };
  } }));

beforeEach(() => {
  document.body.innerHTML = ['message', 'score', 'frame-times', 'destinations', 'level-error'].map(id => '<div id="' + id + '"></div>').join('') +
    ['restart', 'levels', 'w', 'a', 's', 'd', 'use', 'jump'].map(id => '<button id="' + id + '"></button>').join('') + '<canvas id="view"></canvas>';
});

it.each([undefined, true])('runs createHooks in ordinary Play when agent simulation is %s', agent => {
  const start = vi.fn(), update = vi.fn(), createHooks = vi.fn(() => ({ start, update }));
  play({ ...createProject('Hooks'), agent }, { createHooks });
  const hooks = mounted.hooks as GameHooks, game = { pickups: [], keys: new Set() } as unknown as Game;
  hooks.start!(game);
  hooks.update!(game, 1 / 60);
  expect(createHooks).toHaveBeenCalledOnce();
  expect(start).toHaveBeenCalledOnce();
  expect(update).toHaveBeenCalledOnce();
});

it('still runs hooks exported by name', () => {
  const start = vi.fn();
  play(createProject('Hooks'), { start });
  (mounted.hooks as GameHooks).start!({ pickups: [], keys: new Set() } as unknown as Game);
  expect(start).toHaveBeenCalledOnce();
});
