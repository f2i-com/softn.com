// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createProject, makeNode, startingLight } from '@softn/game';
import { autosave, draft, draftKey, openEditor, scene, stored, stubBrowser } from './editorHarness';

beforeEach(stubBrowser);
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
type Editor = Awaited<ReturnType<typeof openEditor>>;
const names = () => stored().nodes.map(n => n.name);
const rows = (editor: Editor) => [...editor.host.querySelectorAll<HTMLButtonElement>('.tree-list .node')];
const row = (editor: Editor, name: string) => rows(editor).find(b => b.textContent === name)!;
const press = (key: string, more: KeyboardEventInit = {}) => act(async () => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })); });

it('starts a project from a chosen starter, and brings the old one back with one undo', async () => {
  localStorage.setItem(draftKey, draft(scene('Mine')));
  const editor = await openEditor();
  await editor.menu('New scene');
  const cards = [...editor.host.querySelectorAll<HTMLElement>('.new-scene .sample-open')];
  expect(cards.map(c => c.ariaLabel ?? c.getAttribute('aria-label'))).toEqual(['Empty', 'Collect', 'Platformer', 'Explore', 'Empty 2D', '2D platformer', '2D adventure', '2D shooter']);
  // Closing it changes nothing.
  await act(async () => editor.host.querySelector<HTMLButtonElement>('.new-scene .bar button')!.click());
  expect(editor.host.querySelector('h1')!.textContent).toContain('Mine');
  await editor.menu('New scene');
  await act(async () => (editor.host.querySelector('[aria-label="Collect"]') as HTMLElement).click());
  await autosave();
  expect(stored().name).toBe('Collect');
  expect(editor.host.querySelector('.new-scene')).toBeNull();
  await editor.click('Undo');
  await autosave();
  expect(stored().name).toBe('Mine');
  await editor.menu('New scene');
  await act(async () => (editor.host.querySelector('[aria-label="Empty"]') as HTMLElement).click());
  await autosave();
  expect(stored()).toEqual({ ...createProject(), ...startingLight });
  await editor.close();
});

it('warns of a coin out of reach, widens the area in one step and never stands in the way of Play', async () => {
  const coin = makeNode('coin', 'far', { name: 'Far coin', role: 'pickup', position: [12, .77, 0] });
  localStorage.setItem(draftKey, draft(scene('Walk', [makeNode('fox', 'fox', { role: 'player' }), coin])));
  const editor = await openEditor();
  const warning = () => editor.host.querySelector<HTMLButtonElement>('.play-warnings > button');
  expect(warning()!.title).toBe('1 thing to check before playing');
  expect(editor.button('Play')!.disabled).toBe(false);
  await act(async () => warning()!.click());
  expect(editor.host.querySelector('.play-warnings li')!.textContent).toContain('Far coin is outside the play area');
  await editor.click('Show Far coin');
  expect(row(editor, 'Far coin').getAttribute('aria-pressed')).toBe('true');
  await act(async () => warning()!.click());
  await editor.click('Make the area larger');
  expect(warning()).toBeNull();
  await autosave();
  expect(stored().radius).toBe(12.5);
  await editor.click('Undo');
  expect(warning()).not.toBeNull();
  await editor.close();
});

it('changes several objects in one step each', async () => {
  localStorage.setItem(draftKey, draft(scene('Row', ['a', 'b', 'c'].map((id, i) => makeNode('box', id, { name: 'Box ' + id, position: [i * 2, .5, 0] })))));
  const editor = await openEditor();
  await act(async () => row(editor, 'Box a').click());
  await act(async () => row(editor, 'Box c').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })));
  expect(editor.host.querySelectorAll('.tree-list .row.selected')).toHaveLength(3);
  await press('d', { ctrlKey: true });
  await autosave();
  expect(names()).toEqual(['Box a', 'Box b', 'Box c', 'Box a 2', 'Box b 2', 'Box c 2']);
  await press('g', { ctrlKey: true });
  await autosave();
  expect(stored().nodes.map(n => n.group)).toEqual([undefined, undefined, undefined, 'Group', 'Group', 'Group']);
  expect(editor.host.querySelector('.folder')!.textContent).toContain('Group3');
  await press('Delete');
  await autosave();
  expect(names()).toHaveLength(3);
  // Delete, group and copy: three steps back, and all of it is undone.
  for (const count of [6, 6, 3]) { await press('z', { ctrlKey: true }); await autosave(); expect(names()).toHaveLength(count); }
  expect(stored().nodes.some(n => n.group)).toBe(false);
  await editor.close();
});

it('leads the keyboard to the scene first and names the page after the project', async () => {
  localStorage.setItem(draftKey, draft(scene('Mine')));
  const editor = await openEditor();
  const first = editor.host.querySelector<HTMLElement>('a[href],button,input,select,[tabindex]')!;
  expect(first.textContent).toBe('Skip to the scene');
  await act(async () => first.click());
  expect(editor.host.contains(document.activeElement)).toBe(true);
  expect(document.activeElement!.closest('.stage')).not.toBeNull();
  expect(editor.host.querySelectorAll('h1')).toHaveLength(1);
  await editor.close();
});
