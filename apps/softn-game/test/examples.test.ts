import { expect, it, onTestFinished, vi } from 'vitest';
import { Game, validateProject, type GameHooks, type InputDevice } from '@softn/game';
import { examples, findExamples } from '../src/examples';
import { bundleGame } from '../src/bundle';
import { projectFromBundle } from '../src/restore';

it('finds editable scenes by category, partial title and gameplay feature', () => {
  expect(findExamples(' xDb ').map(item => item.name)).toEqual(['Skybound', 'Amber Run']);
  expect(findExamples('cat flight', 'Gameplay').map(item => item.name)).toEqual(['Skybound']);
  expect(findExamples('linked dungeon', 'Worlds').map(item => item.name)).toEqual(['Bellspire']);
  expect(findExamples('cloth', 'Physics').map(item => item.name)).toEqual(['Silk Sky']);
  expect(findExamples('water REFLECTIONS', 'Rendering').map(item => item.name)).toContain('Mirror Lake');
  expect(findExamples('swimming pearls', 'Animation').map(item => item.name)).toEqual(['Manta School']);
  expect(findExamples('mantra reef').map(item => item.name)).toEqual(['Manta School']);
  expect(findExamples('animated characters distance').map(item => item.name)).toEqual(['Manta School']);
  expect(findExamples('physics', 'Animation')).toEqual([]);
  expect(findExamples('')).toEqual(examples);
});

it.each(examples)('opens $name as a valid editable project', async ({ name, load }) => {
  // Three's glTF loader needs browser image APIs to read Flutter Meadow's embedded texture.
  onTestFinished(() => { vi.unstubAllGlobals(); });
  vi.stubGlobal('self', globalThis);
  vi.stubGlobal('ProgressEvent', Event);
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }));
  expect(examples.filter(item => item.name === name)).toHaveLength(1);
  const scene = validateProject(await load());
  expect(scene.nodes.length).toBeGreaterThan(0);
  expect(new Set(scene.nodes.map(node => node.id)).size).toBe(scene.nodes.length);
}, 30000);

it('names the button of what the player has in hand, and no key to who holds a gamepad', async ({ onTestFinished }) => {
  onTestFinished(() => { vi.unstubAllGlobals(); });
  vi.stubGlobal('self', globalThis);
  vi.stubGlobal('ProgressEvent', Event);
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }));
  // Amber Run asks its server for the best score.
  const fetch = globalThis.fetch;
  vi.stubGlobal('fetch', (url: string) => url === '/api/scores' ? new Promise(() => {}) : fetch(url));
  const page: Record<string, { textContent: string }> = {}, said = () => page.message?.textContent ?? '';
  vi.stubGlobal('document', { getElementById: (id: string) => page[id] ??= { textContent: '' } });
  const key = /WASD|\bSpace\b|\bShift\b|\bHold [ADEWS]\b(?! \/ Cross)|\b[ADERWS] (?:to|or|\/ (?!Cross))|[Aa]rrows/;
  let named = 0;
  // These draw their own display. What Offshore, Dune Rally, Snowcap Sprint, Motor Works, Cargo Drop, Tilt Garden, Parcel Express and Skyport write there is read in their own tests.
  for (const { name, load } of examples) if (!['Skybound', 'Bellspire', 'Offshore', 'Dune Rally', 'Snowcap Sprint', 'Motor Works', 'Cargo Drop', 'Tilt Garden', 'Parcel Express', 'Skyport'].includes(name)) {
    const project = await load(), code = project.code ?? '';
    const texts = code.match(/'(?:[^'\\\n]|\\.)*'/g) ?? [];
    expect(texts.filter(text => key.test(text) && !/^'(?:Shift|Arrows)'$/.test(text)), name).toEqual([]);
    const hooks = await import(/* @vite-ignore */ 'data:text/javascript;charset=utf-8,' + encodeURIComponent(code) + '#device') as GameHooks;
    page.message = { textContent: '' };
    const game = new Game(project, hooks);
    // Some write their line in every frame.
    const use = (device: InputDevice) => { game.input.device = device; hooks.device?.(game, device); game.step(1 / 60); return said(); };
    try {
      game.restart();
      const before = use('keys');
      if (key.test(before)) named++;
      expect(use('gamepad'), name).not.toMatch(key);
      expect(use('keys'), name).toBe(before);
    } finally { game.dispose(); }
  }
  expect(named).toBeGreaterThan(11);
}, 60000);

it('restores both Skybound sound banks, scripts and linked data on an editor re-import', async () => {
  const home = await examples.find(item => item.name === 'Skybound')!.load();
  const child = await examples.find(item => item.name === 'Bellspire')!.load();
  for (const scene of [home, child]) {
    const restored = projectFromBundle(bundleGame(scene));
    expect(restored.sounds?.meow?.startsWith('data:audio/mpeg;base64,')).toBe(true);
    expect(restored.sounds).toEqual(scene.sounds);
    expect(restored.code).toBe(scene.code);
    expect(restored.backend).toEqual(scene.backend);
    expect(restored.levels).toEqual(scene.levels);
    expect(restored.nodes.map(n => n.id)).toEqual(scene.nodes.map(n => n.id));
  }
  expect(home.levels?.map(link => link.id)).toEqual(['bellspire']);
  const linked = projectFromBundle(Buffer.from(home.levels![0].bundle!, 'base64'));
  expect(linked.sounds).toEqual(child.sounds);
  expect(linked.nodes.find(n => n.id === 'bell_feather')?.position).toEqual(child.nodes.find(n => n.id === 'bell_feather')?.position);
}, 30000);
