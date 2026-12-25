// @vitest-environment jsdom
/** What is too large for the browser's text store is in its database, and in the project again after a reload. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { makeNode, type GameProject } from '@softn/game';
import { installFakeIndexedDB, type FakeIndexedDB } from '../../../packages/@softn/test-utils/src/fake-indexeddb';
import { scene } from './editorHarness';

const key = 'softn.game.project.v1';
let database: FakeIndexedDB;
/** A page that has just been opened. */
const page = async () => { vi.resetModules(); return import('../src/fileStore'); };
const kept = () => database.records('softn-game-files', 'contents');
const boat = (letter: string, size = 700_000) => makeNode('gltf', 'boat', { model: { source: letter.repeat(size), bones: [], clips: [], size: [1, 1, 1] } });
const large = (letter = 'm'): GameProject => ({ ...scene('Isles', [makeNode('box', 'land'), boat(letter)]), sounds: { wind: 'data:audio/wav;base64,' + 'wwww'.repeat(125_000), click: 'data:audio/wav;base64,cccc' },
  files: { 'land/heights.txt': '7'.repeat(300_000) } });

beforeEach(() => { localStorage.clear(); database = installFakeIndexedDB(); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('keeps models and sounds of a large scene apart from its draft, and finds them again', async () => {
  const project = large(), store = await page();
  expect(store.filesWait(project)).toBe(true);
  await store.storeFiles(project);
  expect(store.filesWait(project)).toBe(false);
  const draft = JSON.stringify({ project: store.draftProject(project) });
  // The height file came first and has room in it.
  expect(draft.length).toBeLessThan(310_000);
  expect(kept().size).toBe(2);
  localStorage.setItem(key, draft);

  const next = await page();
  expect(next.namesFiles(draft)).toBe(true);
  expect(() => next.draftFiles(JSON.parse(draft).project)).toThrow('no longer has a model, picture or sound of its scene');
  await next.loadFiles(draft);
  expect(next.draftFiles(JSON.parse(draft).project)).toEqual(project);
});

it('leaves a small scene in its draft, whole', async () => {
  const project: GameProject = { ...scene('Isles', [boat('m', 200_000)]), sounds: { wind: 'w'.repeat(200_000) } };
  const store = await page();
  expect(store.filesWait(project)).toBe(false);
  expect(store.draftProject(project)).toEqual(project);
  expect(store.namesFiles(JSON.stringify(project))).toBe(false);
});

it('writes only what is new, and clears what no draft has named for a day', async () => {
  const store = await page(), first = large('a'), second = large('b');
  await store.storeFiles(first);
  await store.storeFiles(second);
  expect(kept().size).toBe(3);
  localStorage.setItem(key, JSON.stringify({ project: store.draftProject(second) }));
  await store.sweepFiles(key);
  expect(kept().size).toBe(3);
  const now = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(now + 25 * 3600 * 1000);
  await store.sweepFiles(key);
  expect([...kept().values()].map(text => (text as string).slice(-1)).sort()).toEqual(['b', 'w']);
});

it('is written by the editor in short once it is stored, and whole when the page closes before that', async () => {
  vi.resetModules();
  const { autosave, draft, openEditor, stored, stubBrowser } = await import('./editorHarness');
  stubBrowser();
  localStorage.setItem(key, draft(large()));
  const editor = await openEditor(), length = () => localStorage.getItem(key)!.length;
  await editor.type('Name', 'Shore');
  window.dispatchEvent(new Event('pagehide'));
  expect(stored().nodes[0].name).toBe('Shore');
  expect(length()).toBeGreaterThan(1_500_000);
  await editor.type('Name', 'Beach');
  await autosave();
  await vi.waitFor(() => expect(stored().nodes[0].name).toBe('Beach'));
  expect(length()).toBeLessThan(320_000);
  expect(editor.host.querySelector('.save-state')!.textContent).toBe('Saved locally');
  await editor.close();
});
