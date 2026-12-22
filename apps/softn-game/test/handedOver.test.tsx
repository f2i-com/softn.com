// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createGrove } from '@softn/game';

const { take } = vi.hoisted(() => ({ take: vi.fn() }));
vi.mock('@softn/bundle-format/handoff', async importOriginal => ({ ...(await importOriginal<object>()), takeBundleHandoff: take }));

import { bundleGame } from '../src/bundle';
import { openHandedOver } from '../src/handedOver';
import { autosave, captureDownloads, draft, draftKey, openEditor, scene, stored, stubBrowser } from './editorHarness';

const id = 'a'.repeat(36);
let host: HTMLElement, root: Root, edits: (File | undefined)[];
const start = async () => {
  await act(async () => openHandedOver((page: ReactNode) => root.render(page), file => { edits.push(file); }));
};
const press = async (name: string) => {
  const button = [...host.querySelectorAll('button')].find(b => b.textContent === name);
  if (!button) throw new Error('No button ' + name + ' in ' + host.textContent);
  await act(async () => button.click());
};

beforeEach(() => {
  stubBrowser();
  history.replaceState(null, '', '/game/?open=handoff&handoff=' + id);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  edits = [];
  take.mockReset().mockResolvedValue({ ok: true, handoff: { bytes: bundleGame(scene('Harbour')), name: 'Harbour.softn', from: 'runtime' } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  history.replaceState(null, '', '/');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('opens the copy, and leaves an address that can be reloaded', async () => {
  await start();
  expect(take).toHaveBeenCalledWith(id, 'game');
  expect(location.pathname + location.search).toBe('/game/');
  expect(edits.map(file => file?.name)).toEqual(['Harbour.softn']);
  // jsdom's File cannot be read.
  const bytes = bundleGame(scene('Harbour'));
  const editor = await openEditor({ open: Object.assign(edits[0]!, { arrayBuffer: async () => bytes.slice().buffer }) });
  await autosave();
  expect(editor.alerts()).toBe('');
  expect(editor.host.querySelector('h1')!.textContent).toContain('Harbour');
  expect(stored().name).toBe('Harbour');
  await editor.close();
});

it('asks before it takes the place of a scene somebody made, and can save that one first', async () => {
  localStorage.setItem(draftKey, draft(scene('My island')));
  const files = captureDownloads();
  await start();
  expect(edits).toEqual([]);
  expect(host.textContent).toContain('Game Studio keeps one scene in this browser, and My island is in it.');
  await press('Save My island');
  expect(files.map(f => f.name)).toEqual(['My island.game.json']);
  expect(JSON.parse(await files[0].text()).name).toBe('My island');
  expect(edits).toEqual([]);
  await press('Open Harbour in its place');
  expect(edits.map(file => file?.name)).toEqual(['Harbour.softn']);
});

it('keeps the scene that is there when told to', async () => {
  localStorage.setItem(draftKey, draft(scene('My island')));
  await start();
  await press('Keep My island');
  expect(edits).toEqual([undefined]);
  expect(stored().name).toBe('My island');
});

it('does not ask about the scene a first visit starts with, nor about a draft it cannot read', async () => {
  localStorage.setItem(draftKey, draft(createGrove()));
  await start();
  expect(edits).toHaveLength(1);
  localStorage.setItem(draftKey, '{');
  history.replaceState(null, '', '/game/?open=handoff&handoff=' + id);
  await start();
  expect(edits).toHaveLength(2);
});

it('says why a copy cannot be opened, and still leads into the editor', async () => {
  take.mockResolvedValue({ ok: false, reason: 'expired' });
  await start();
  expect(host.querySelector('[role=alert]')!.textContent).toContain('more than ten minutes ago');
  expect(host.textContent).toContain('open its .softn file here');
  await press('Open Game Studio');
  expect(edits).toEqual([undefined]);
});
