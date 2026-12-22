// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { makeNode, type GameNode, type GamePrefab } from '@softn/game';
import { bundleGame } from '../src/bundle';
import { projectFile } from '../src/projectFile';
import { autosave, captureDownloads, draft, draftKey, openEditor, scene, stored, stubBrowser } from './editorHarness';

const MB = 1024 * 1024;
function asset(id: string, size: number): GameNode {
  return makeNode('gltf', id, { model: { source: id + 'x'.repeat(size * MB), bones: [], clips: [], size: [1, 1, 1] } });
}
const prefab = (id: string, size: number): GamePrefab => ({ id, name: 'Model ' + id, nodes: [asset(id, size)] });
const library = (count: number, size: number) => Array.from({ length: count }, (_, i) => prefab('p' + i, size));

beforeEach(() => {
  stubBrowser();
  // Drafts of this size only fit a store without a quota.
  const items = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => { items.set(key, value); }, removeItem: (key: string) => { items.delete(key); },
    key: (i: number) => [...items.keys()][i] ?? null, get length() { return items.size; }, clear: () => items.clear() });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function importPrefab(editor: Awaited<ReturnType<typeof openEditor>>, value: GamePrefab) {
  const input = editor.host.querySelector<HTMLInputElement>('input[aria-label="Prefab JSON"]')!;
  const file = { name: 'model.prefab.json', size: 1, text: async () => JSON.stringify(value) };
  Object.defineProperty(input, 'files', { value: [file] });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
}

it('counts prefabs in the model budget and says why one was refused', async () => {
  localStorage.setItem(draftKey, draft({ ...scene('Cast', [asset('hero', 10)]), prefabs: [prefab('p1', 10)] }));
  const editor = await openEditor();
  await editor.menu('Prefabs');
  await importPrefab(editor, prefab('p2', 6));
  expect(editor.host.querySelector('.prefabs [role=alert]')?.textContent).toMatch(/24 MB/);
  await autosave();
  expect(stored().prefabs).toHaveLength(1);
  await editor.close();
});

it('counts the prefab library when a model is added to the scene', async () => {
  localStorage.setItem(draftKey, draft({ ...scene('Cast', [asset('hero', 10)]), prefabs: [prefab('p1', 10)] }));
  const editor = await openEditor();
  await editor.click('Duplicate');
  expect(editor.alerts()).toMatch(/30.0 MB.*24 MB/s);
  await editor.type('Name', 'Renamed');
  await autosave();
  expect(stored().nodes.map(n => n.name)).toEqual(['Renamed']);
  await editor.close();
});

it('opens a project that is already over the budget, and lets it shrink but not grow', async () => {
  localStorage.setItem(draftKey, draft({ ...scene('Cast'), prefabs: library(3, 10) }));
  const editor = await openEditor();
  expect(editor.text()).toContain('Cast');
  await editor.type('Name', 'Still editable');
  await autosave();
  expect(stored().nodes[0].name).toBe('Still editable');
  await editor.menu('Prefabs');
  await editor.click('Remove');
  await autosave();
  expect(stored().prefabs).toHaveLength(2);
  await editor.menu('Prefabs');
  await importPrefab(editor, prefab('extra', 5));
  expect(editor.host.querySelector('.prefabs [role=alert]')?.textContent).toMatch(/24 MB/);
  await editor.close();
});

it('refuses to save a project file that Open project would reject', async () => {
  const files = captureDownloads();
  localStorage.setItem(draftKey, draft({ ...scene('Cast'), prefabs: library(7, 14) }));
  const editor = await openEditor();
  await editor.menu('Save project');
  expect(files).toHaveLength(0);
  expect(editor.alerts()).toMatch(/99 MB.*96 MB/s);
  await editor.close();
});

it('measures a project in bytes, not in characters', () => {
  // Each of these letters takes two bytes in the file.
  const accents = (millions: number) => ({ ...scene('Cast'), code: 'é'.repeat(millions * MB) });
  expect(() => projectFile(accents(49))).toThrow(/99 MB.*96 MB/s);
  expect(JSON.parse(projectFile(accents(47))).code).toHaveLength(47 * MB);
});

it('refuses to export a game that players would reject', () => {
  expect(() => bundleGame({ ...scene('Cast'), prefabs: library(5, 14) })).toThrow(/71 MB.*64 MB/s);
});
