// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { makeNode } from '@softn/game';
import { parseGameProject } from '../src/restore';
import { autosave, captureDownloads, draft, draftKey, openEditor, scene, stored, stubBrowser } from './editorHarness';

/** Storage events only reach other tabs. The editors here share one window. */
const announce = (key: string | null = draftKey) => act(async () => {
  window.dispatchEvent(new StorageEvent('storage', { key, storageArea: localStorage }));
});

beforeEach(() => {
  stubBrowser();
  localStorage.setItem(draftKey, draft(scene('Harbour')));
});
afterEach(() => {
  history.replaceState(null, '', '/');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(['/', '/?agent=1'])('never writes over a newer edit from another tab, at %s', async address => {
  history.replaceState(null, '', address);
  const first = await openEditor(), second = await openEditor();
  await first.type('Name', 'Edited first');
  await autosave();
  await second.type('Position X', '3');
  await autosave();
  expect(stored().nodes[0]).toMatchObject({ name: 'Edited first', position: [0, 0, 0] });
  expect(second.alerts()).toContain('another tab');
  expect(second.host.querySelector('.save-state')!.textContent).not.toContain('Saved locally');
  // Closing or hiding the tab that is behind must not write either.
  window.dispatchEvent(new Event('pagehide'));
  await second.close();
  expect(stored().nodes[0].name).toBe('Edited first');
  expect(first.alerts()).toBe('');
  await first.close();
});

it('says so as soon as the other tab saves, and loads that version as one undoable step', async () => {
  const first = await openEditor(), second = await openEditor();
  await second.type('Name', 'Second tab');
  await autosave();
  await first.type('Name', 'Edited first');
  await announce();
  expect(first.alerts()).toContain('another tab');
  await autosave();
  expect(stored().nodes[0].name).toBe('Second tab');
  await first.click('Load the other version');
  const name = () => first.host.querySelector<HTMLInputElement>('input[aria-label="Name"]')!.value;
  expect(name()).toBe('Second tab');
  expect(first.alerts()).toBe('');
  // Autosave resumes from the version that was loaded.
  await first.type('Position X', '2');
  await autosave();
  expect(stored().nodes[0]).toMatchObject({ name: 'Second tab', position: [2, 0, 0] });
  await first.click('Undo');
  await first.click('Undo');
  expect(name()).toBe('Edited first');
  await first.close();
  await second.close();
});

it('saves the tab that is behind as a file', async () => {
  const files = captureDownloads();
  const first = await openEditor(), second = await openEditor();
  await first.type('Name', 'Edited first');
  await autosave();
  await second.type('Name', 'Mine');
  await autosave();
  await second.click('Save this version');
  expect(files[0].name).toBe('Harbour.game.json');
  expect(JSON.parse(await files[0].text()).nodes[0].name).toBe('Mine');
  expect(stored().nodes[0].name).toBe('Edited first');
  await first.close();
  await second.close();
});

it('lets several tabs show the same project, and ignores other keys', async () => {
  const before = localStorage.getItem(draftKey);
  const first = await openEditor(), second = await openEditor();
  await autosave();
  await announce();
  await announce('something.else');
  expect(localStorage.getItem(draftKey)).toBe(before);
  expect(first.alerts() + second.alerts()).toBe('');
  expect(first.host.querySelector('.save-state')!.textContent).toBe('Saved locally');
  await first.close();
  await second.close();
});

it('saves again after the browser store is cleared', async () => {
  const editor = await openEditor();
  localStorage.clear();
  await announce(null);
  expect(editor.alerts()).toBe('');
  await editor.type('Name', 'Still here');
  await autosave();
  expect(stored().nodes[0].name).toBe('Still here');
  await editor.close();
});

it('opens drafts from earlier releases and numbers its own', async () => {
  // The first releases stored the project alone.
  localStorage.setItem(draftKey, JSON.stringify(scene('Bare')));
  const editor = await openEditor();
  expect(editor.text()).toContain('Bare');
  await editor.type('Name', 'Edited');
  await autosave();
  expect(Object.keys(JSON.parse(localStorage.getItem(draftKey)!))).toEqual(['project', 'previewId', 'revision']);
  await editor.close();
});

it('keeps an unreadable draft, says so and offers it as a file', async () => {
  const files = captureDownloads();
  const text = draft({ ...scene('Six weeks of work'), renderScale: 0.4 });
  localStorage.setItem(draftKey, text);
  let editor = await openEditor();
  expect(editor.alerts()).toContain('could not be opened');
  await editor.type('Name', 'New work');
  await autosave();
  const kept = () => Object.entries(localStorage).filter(([, value]) => value === text);
  expect(kept()).toHaveLength(1);
  expect(stored().nodes.some(n => n.name === 'New work')).toBe(true);
  await editor.close();

  // It stays on offer in later sessions until the person removes it.
  editor = await openEditor();
  expect(editor.text()).not.toContain('Six weeks of work');
  expect(editor.alerts()).toContain('could not be opened');
  expect(editor.button('Remove it')).toBeUndefined();
  await editor.click('Download it');
  expect(files[0].name).toBe('Six weeks of work.game.json');
  const saved = JSON.parse(await files[0].text());
  expect(saved.name).toBe('Six weeks of work');
  expect(parseGameProject(new TextEncoder().encode(JSON.stringify({ ...saved, renderScale: 1 }))).nodes).toHaveLength(1);
  expect(kept()).toHaveLength(1);
  await editor.click('Remove it');
  expect(kept()).toHaveLength(0);
  expect(editor.alerts()).toBe('');
  await editor.close();
});

it('keeps every unreadable draft, including one that is not JSON', async () => {
  const files = captureDownloads();
  const texts = ['{"project":{"version":1,"name":"cut sho', draft({ version: 9, name: 'Later' })];
  for (const text of texts) {
    localStorage.setItem(draftKey, text);
    const editor = await openEditor();
    await editor.type('Name', 'New work');
    await autosave();
    await editor.close();
  }
  expect(texts.every(text => Object.values(localStorage).includes(text))).toBe(true);
  const editor = await openEditor();
  for (const text of texts) {
    await editor.click('Download it');
    await editor.click('Remove it');
    expect(Object.values(localStorage)).not.toContain(text);
  }
  expect(await files[0].text()).toBe(texts[0]);
  await editor.close();
});

it('leaves an unreadable draft where it is when the store has no room for a copy', async () => {
  const text = 'x'.repeat(1000);
  localStorage.setItem(draftKey, text);
  const set = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
    if (key !== draftKey) throw new DOMException('Full', 'QuotaExceededError');
    set.call(this, key, value);
  });
  const files = captureDownloads();
  const editor = await openEditor();
  await editor.type('Name', 'New work');
  await autosave();
  expect(localStorage.getItem(draftKey)).toBe(text);
  expect(editor.host.querySelector('.save-state')!.textContent).toContain('Save a copy to keep edits');
  await editor.click('Download it');
  expect(await files[0].text()).toBe(text);
  await editor.close();
});

it('moves an unreadable draft that is too large to keep twice', async () => {
  const text = 'x'.repeat(1000);
  localStorage.setItem(draftKey, text);
  const set = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
    if (Object.entries(this).reduce((n, [k, v]) => n + (k === key ? 0 : v.length), value.length) > 1500) {
      throw new DOMException('Full', 'QuotaExceededError');
    }
    set.call(this, key, value);
  });
  const editor = await openEditor({ initial: scene('Starter', [makeNode('box', 'a')]) , example: 'starter' });
  await editor.close();
  const main = await openEditor();
  await main.close();
  expect(Object.values(localStorage)).toContain(text);
  expect(localStorage.getItem(draftKey)).not.toBe(text);
});
