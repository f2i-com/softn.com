// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { makeNode, type GameProject } from '@softn/game';
import { draft, draftKey, openEditor, scene, stubBrowser } from './editorHarness';

beforeEach(stubBrowser);
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const land = makeNode('box', 'land', { name: 'Land', role: 'scenery' });
const open = async (more: Partial<GameProject>) => {
  localStorage.setItem(draftKey, draft({ ...scene('Isles', [land]), ...more }));
  return openEditor();
};
const tab = (editor: Awaited<ReturnType<typeof openEditor>>) => editor.host.querySelector('main')!.dataset.tab;

it('opens a game that its scripts build on its settings, and its scene says where the world is', async () => {
  const editor = await open({ settings: [{ id: 'wind', name: 'Wind strength', value: 4, min: 0, max: 10 }] });
  expect(tab(editor)).toBe('Script');
  expect(editor.host.querySelector('.stage')!.textContent).toContain('Wind strength');
  await act(async () => [...editor.host.querySelectorAll<HTMLButtonElement>('header nav button, header button')].find(b => b.textContent === 'Scene')!.click());
  expect(editor.text()).toContain('The scripts of this game build its world when it plays');
  await editor.click('Open its settings');
  expect(tab(editor)).toBe('Script');
  await editor.close();
});

it('opens a scene that has things to play with on the scene', async () => {
  const editor = await open({ nodes: [land, makeNode('fox', 'fox', { role: 'player' })], settings: [{ id: 'wind', value: 4 }] });
  expect(tab(editor)).toBe('Scene');
  expect(editor.text()).not.toContain('The scripts of this game');
  await editor.close();
});

it('opens a scene without scripts of its own on the scene, scenery or not', async () => {
  const editor = await open({ files: undefined, settings: undefined });
  expect(tab(editor)).toBe('Scene');
  await editor.close();
});

it('lists what runs first, then the folders with scripts, then the others, and loose files last', async () => {
  const rules = Object.fromEntries(Array.from({ length: 16 }, (_, i) => ['rules/part-' + i + '.js', 'export {};']));
  const editor = await open({ preload: ['rules/main.js'], files: { 'about.txt': 'Isles', 'assets/tree.json': '{}', 'helper.js': 'export {};', 'rules/main.js': 'export {};', ...rules } });
  const rows = [...editor.host.querySelectorAll('.file-list .scroll > *')].map(row => row.querySelector('summary span')?.textContent ?? row.querySelector('span')!.textContent);
  expect(rows).toEqual(['Settings', 'game.js', 'rules/main.js', 'helper.js', 'rules', 'assets', 'about.txt']);
  expect(editor.host.querySelector<HTMLDetailsElement>('.file-list details')!.open).toBe(false);
  await editor.close();
});

it('shows the settings in their groups with their explanations, and moves one whose group is changed', async () => {
  const editor = await open({ settings: [
    { id: 'wind', name: 'Wind strength', group: 'Weather', help: 'Ten is a storm.', value: 4, min: 0, max: 10 },
    { id: 'money', name: 'Money', group: 'Shop', value: 100 },
    { id: 'waves', name: 'Waves', group: 'Weather', value: 1 },
  ] });
  const groups = () => [...editor.host.querySelectorAll('.settings-editor section')].map(part => [part.querySelector('h3')!.textContent, ...[...part.querySelectorAll('code')].map(id => id.textContent)]);
  expect(groups()).toEqual([['Weather', 'wind', 'waves'], ['Shop', 'money']]);
  expect(editor.host.querySelector('.settings-editor li small')!.textContent).toBe('Ten is a storm.');
  await editor.click('Change Waves');
  const group = editor.host.querySelector<HTMLInputElement>('[aria-label="Group of waves"]')!;
  await act(async () => { group.focus(); group.value = 'Shop'; group.blur(); });
  expect(groups()).toEqual([['Weather', 'wind'], ['Shop', 'money', 'waves']]);
  await editor.close();
});
