// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { createProject, makeNode } from '@softn/game';
import runtime, { agentRuntime } from 'virtual:game-runtime';
import { bundleGame } from '../src/bundle';
import { publishedIsland } from '../src/examples';
import { embeddedLevel } from '../src/projectFile';

afterEach(() => { vi.unstubAllGlobals(); vi.doUnmock('../src/bundle'); vi.resetModules(); });

it('ships the SDK without its layout, and with names an error can be read by', () => {
  for (const sdk of [runtime, agentRuntime()]) {
    // Compared as true or false, for a failure would print the whole SDK.
    expect(/function validateLandscape\(\w+\)\{let /.test(sdk)).toBe(true);
    expect(/\bLandscapeField=class\{/.test(sdk)).toBe(true);
  }
});

it('opens both islands from the published game', async () => {
  const chamber = { ...createProject('Bell chamber'), nodes: [makeNode('gate', 'bell')] };
  const home = { ...createProject('Skybound'), nodes: [makeNode('box', 'ship')], levels: [embeddedLevel('bellspire', bundleGame(chamber))] };
  const answer = (body: BodyInit | null, status = 200) => vi.fn(async (_: URL) => new Response(body, { status }));
  const published = answer(null);
  published.mockImplementation(async () => new Response(new Uint8Array(bundleGame(home))));
  vi.stubGlobal('fetch', published);
  expect((await publishedIsland(undefined, '/game/')).nodes).toEqual(home.nodes);
  const inner = await publishedIsland('bellspire', '/game/');
  expect([inner.name, inner.nodes]).toEqual([chamber.name, chamber.nodes]);
  expect(new URL(published.mock.calls[0][0]).pathname).toMatch(/^\/examples\/Skybound\.softn$/);
  // A site without the example, one that answers with its start page, and one in trouble.
  vi.stubGlobal('fetch', answer('', 404));
  await expect(publishedIsland(undefined, '/game/')).rejects.toThrow('comes without the Skybound example');
  vi.stubGlobal('fetch', answer('<!doctype html>'));
  await expect(publishedIsland(undefined, '/game/')).rejects.toThrow('comes without the Skybound example');
  vi.stubGlobal('fetch', answer('', 503));
  await expect(publishedIsland(undefined, '/game/')).rejects.toThrow('503');
});

it('asks for the exporter again after a failure, and once it is there no more', async () => {
  vi.resetModules();
  const load = vi.fn((): object => { throw new Error('offline'); });
  vi.doMock('../src/bundle', load);
  const { gameBuilder, prepareGameBuilder } = await import('../src/gameBuilder');
  // Getting it ahead of time is nobody's error.
  prepareGameBuilder();
  await expect(gameBuilder()).rejects.toThrow('Check your connection and try again');
  load.mockImplementation(() => ({ bundleGame: () => 'made' }));
  vi.doMock('../src/bundle', load);
  const builder = await gameBuilder();
  expect((builder.bundleGame as unknown as () => string)()).toBe('made');
  expect(gameBuilder()).toBe(gameBuilder());
});
