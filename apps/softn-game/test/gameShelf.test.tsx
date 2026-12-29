// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createGrove, makeNode } from '@softn/game';
import { GameCards } from '../src/GameCards';
import type { Stage } from '../src/Viewport';
import { autosave, draft, draftKey, openEditor, scene, stored, stubBrowser } from './editorHarness';

type Editor = Awaited<ReturnType<typeof openEditor>>;
let editor: Editor | undefined;
beforeEach(() => { stubBrowser(); editor = undefined; });
afterEach(() => editor?.close());

const tab = () => editor!.host.querySelector('.library .bar [aria-pressed=true]')!.textContent;
const cards = () => [...editor!.host.querySelectorAll('.cards button b')].map(b => b.textContent);
const card = (name: string) => [...editor!.host.querySelectorAll<HTMLButtonElement>('.cards button')].find(b => b.textContent!.startsWith(name))!;

it('shows the things of the open game, and what is ready-made when asked', async () => {
  editor = await openEditor({ initial: scene('Harbour', [makeNode('box', 'quay', { name: 'Quay' }), makeNode('box', 'c1', { name: 'Crate 1' }), makeNode('box', 'c2', { name: 'Crate 2' })]) });
  expect(tab()).toBe('This game');
  expect(cards()).toEqual(['Quay', 'Crate']);
  expect(card('Crate').querySelector('small')!.textContent).toBe('2');
  expect(card('Maple')).toBeUndefined();
  await editor!.click('Ready-made');
  expect(card('Maple')).toBeDefined();
  expect(card('Quay')).toBeUndefined();
});

it('starts an empty scene with what is ready-made', async () => {
  editor = await openEditor({ initial: scene('New', []) });
  expect(tab()).toBe('Ready-made');
  await editor!.click('This game');
  expect(editor!.host.querySelector('.no-assets')!.textContent).toContain('Nothing is in this game yet');
});

it('goes to the things of the next game', async () => {
  editor = await openEditor({ initial: scene('New', []) });
  await editor!.click('Primitives');
  await editor!.menu('Browse examples');
  await act(async () => { await expect.poll(() => document.querySelector('[aria-label="Open Maple Shrine"]')).not.toBeNull(); });
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Open Maple Shrine"]')!.click());
  await act(async () => { await expect.poll(cards).toEqual(['Fox', 'Floating island', 'Torii gate', 'Red maple', 'Golden maple', 'Stone lantern', 'Coin']); });
  expect(tab()).toBe('This game');
});

it('puts another copy into the scene, with what is attached to it, and shows a hidden one', async () => {
  localStorage.setItem(draftKey, draft(scene('Kitchen', [makeNode('box', 'chef', { name: 'Chef', hidden: true }), makeNode('box', 'hat', { name: 'Hat', attach: 'chef', position: [0, 2, 0] })])));
  editor = await openEditor();
  await act(async () => card('Chef').click());
  await autosave();
  const { nodes } = stored();
  expect(nodes.map(n => [n.name, !!n.hidden])).toEqual([['Chef', true], ['Hat', false], ['Chef 2', false], ['Hat 2', false]]);
  expect(nodes[3].attach).toBe(nodes[2].id);
  expect(nodes[3].position[1] - nodes[2].position[1]).toBe(2 - nodes[0].position[1]);
});

it('lists the files of a game that its scripts build, and opens them', async () => {
  const pictures = Object.fromEntries(Array.from({ length: 50 }, (_, i) => ['art/p' + i + '.png', new Uint8Array([1])]));
  editor = await openEditor({ initial: { ...createGrove(), files: { 'main.js': '', 'models/world.glb': new Uint8Array([1]), ...pictures, 'step.mp3': new Uint8Array([1]) } } });
  await editor!.click('Scene');
  const groups = [...editor!.host.querySelectorAll('.card-group')].map(g => [g.getAttribute('aria-label'), g.querySelectorAll('button').length]);
  expect(groups).toEqual([['Objects', 7], ['Models', 1], ['Pictures', 49], ['Sounds', 1]]);
  expect(card('2 more')).toBeDefined();
  await act(async () => card('step.mp3').click());
  expect(editor!.host.querySelector<HTMLInputElement>('input[aria-label="File name"]')!.value).toBe('step.mp3');
});

it('draws a thing once, and again when it or what is attached to it looks different', async () => {
  let drawings = 0;
  const stage = { current: { portrait: async () => 'data:image/webp;base64,' + ++drawings } as unknown as Stage };
  const chef = makeNode('box', 'chef', { name: 'Chef' }), hat = makeNode('box', 'hat', { name: 'Hat', attach: 'chef' });
  const host = document.createElement('div');
  let root = createRoot(host);
  const show = async (...nodes: Parameters<typeof scene>[1] & object) => {
    await act(async () => root.render(<GameCards project={scene('Kitchen', nodes)} stage={stage} openFile={() => {}} hold={() => {}} pick={() => {}}/>));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    return host.querySelector('img')!.src.split(',')[1];
  };
  expect(await show(chef, hat)).toBe('1');
  expect(await show({ ...chef, position: [3, 0, 0] }, hat)).toBe('1');
  expect(await show({ ...chef, color: '#ff0000' }, hat)).toBe('2');
  // Closed and opened again, as when somebody looks at the scripts in between.
  const closeAndOpen = async () => { await act(async () => root.unmount()); root = createRoot(host); };
  expect(await show(chef, hat)).toBe('3');
  await closeAndOpen();
  expect(await show(chef, hat)).toBe('3');
  await closeAndOpen();
  expect(await show(chef, { ...hat, color: '#00ff00' })).toBe('4');
  await act(async () => root.unmount());
});
