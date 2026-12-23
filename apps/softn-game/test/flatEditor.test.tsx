// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createFlatProject, makeNode, type GameProject } from '@softn/game';
import { autosave, draft, draftKey, openEditor, scene, stored, stubBrowser } from './editorHarness';

vi.setConfig({ testTimeout: 30000 });
beforeEach(stubBrowser);
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
type Editor = Awaited<ReturnType<typeof openEditor>>;
type Field = HTMLInputElement | HTMLSelectElement;
async function open(project: GameProject) {
  localStorage.setItem(draftKey, draft(project));
  return openEditor();
}
const select = (editor: Editor, name: string, more: MouseEventInit = {}) => act(async () => {
  [...editor.host.querySelectorAll<HTMLButtonElement>('.tree-list .node')].find(b => b.textContent === name)!.dispatchEvent(new MouseEvent('click', { bubbles: true, ...more }));
});
const find = (editor: Editor, name: string) => {
  const found = [...editor.host.querySelectorAll<Field>('input,select')].find(f => f.getAttribute('aria-label') === name || f.closest('label')?.textContent!.trim().startsWith(name));
  if (!found) throw new Error('No field ' + name);
  return found;
};
async function use(editor: Editor, name: string, value: string | boolean) {
  const target = find(editor, name);
  await act(async () => {
    target.focus();
    if (typeof value === 'boolean') return target.click();
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), 'value')!.set!.call(target, value);
    target.dispatchEvent(new Event(target instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
  await act(async () => target.blur());
}
const press = (key: string, more: KeyboardEventInit = {}) => act(async () => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })); });

it('upgrades the look of a game in one step that one undo takes back', async () => {
  const project = scene('Yard', [makeNode('box', 'wall', { name: 'Brick wall', role: 'solid' }), makeNode('fox', 'fox', { name: 'Fox', role: 'player' })]);
  const editor = await open(project);
  await editor.click('Scene settings');
  await editor.click('Cinematic');
  await use(editor, 'Time of day', 'golden');
  await editor.click('Upgrade the look');
  await autosave();
  expect(stored()).toMatchObject({ environment: { preset: 'sky' }, lens: { edges: 'temporal', toneMapping: 'aces' } });
  expect(stored().nodes[0]).toMatchObject({ surface: { kind: 'brick' }, position: project.nodes[0].position, role: 'solid' });
  expect(editor.host.querySelector('.look-changes')!.textContent).toMatch(/Physically based materials on 2 of 2/);
  await editor.click('Undo');
  await autosave();
  expect(stored().environment).toBeUndefined();
  expect(stored().nodes[0].surface).toBeUndefined();
  await editor.close();
});

it('changes the rules of a 2D game, and shows its lives before Play', async () => {
  const editor = await open(createFlatProject('platformer'));
  const lives = () => [...editor.host.querySelectorAll('.hud-preview div')].map(d => d.shadowRoot?.textContent ?? '').join('');
  expect(lives()).toContain('♥ 3');
  await editor.click('Scene settings');
  await use(editor, 'Lives', '5');
  await use(editor, 'Jump off walls', true);
  await use(editor, 'Jump height value', '4');
  await autosave();
  expect(stored().flat).toMatchObject({ lives: 5, wallJump: true, jump: 4 });
  expect(lives()).toContain('♥ 5');
  await use(editor, 'Count lives', true);
  await autosave();
  expect(stored().flat).not.toHaveProperty('lives');
  await editor.close();
});

it('shows a sprite and a map with the fields that they have', async () => {
  const editor = await open(createFlatProject('platformer'));
  await select(editor, 'Player');
  await use(editor, 'Mirror', true);
  await autosave();
  expect(stored().nodes.find(n => n.role === 'player')!.sprite).toMatchObject({ flip: true });
  await select(editor, 'Level');
  await act(async () => (editor.host.querySelector('[aria-label="Paint #"]') as HTMLElement).click());
  expect(editor.button('Done painting')).toBeDefined();
  await press('Escape');
  expect(editor.button('Done painting')).toBeUndefined();
  await editor.close();
});

it('cuts one shape with another and attaches a part, each as one step', async () => {
  const editor = await open(scene('Parts', [makeNode('box', 'block', { name: 'Block' }), makeNode('cylinder', 'hole', { name: 'Hole', scale: [.5, 2, .5] }), makeNode('box', 'lid', { name: 'Lid', position: [0, 1, 0] })]));
  await select(editor, 'Lid');
  await use(editor, 'Attached to', 'block');
  await autosave();
  expect(stored().nodes.find(n => n.id === 'lid')!.attach).toBe('block');
  await select(editor, 'Block');
  await use(editor, 'Position Y', '3');
  await autosave();
  expect(stored().nodes.find(n => n.id === 'lid')!.position).toEqual([0, 4, 0]);
  await editor.click('Undo');
  await select(editor, 'Hole', { ctrlKey: true });
  await editor.click('Cut');
  await autosave();
  expect(stored().nodes.map(n => n.id)).toEqual(['block', 'lid']);
  expect(stored().nodes[0]).toMatchObject({ kind: 'mesh', name: 'Block' });
  await editor.click('Undo');
  await autosave();
  expect(stored().nodes.map(n => n.kind)).toEqual(['box', 'cylinder', 'box']);
  await editor.close();
});

it('edits sprites in a draft of its own, with the keys of a paint program', async () => {
  const editor = await open(createFlatProject('platformer'));
  await editor.click('Edit sprites');
  const pressed = () => [...editor.host.querySelectorAll('.sprite-editor [aria-pressed=true]')].map(b => (b as HTMLElement).title).filter(t => /\([A-Z]\)/.test(t));
  expect(pressed()).toEqual(['Draw (B)']);
  await press('g');
  expect(pressed()).toEqual(['Fill (G)']);
  await editor.click('New sheet');
  const count = () => editor.host.querySelectorAll('.sprite-editor nav button').length;
  const made = count();
  await press('z', { ctrlKey: true });
  expect(count()).toBe(made - 1);
  await press('y', { ctrlKey: true });
  await use(editor, 'Sheet name', 'gem');
  await editor.click('Save sprites');
  await autosave();
  expect(Object.keys(stored().sprites!)).toContain('gem');
  // A sheet that is renamed keeps its users.
  await editor.click('Edit sprites');
  await editor.click('hero');
  await use(editor, 'Sheet name', 'knight');
  await editor.click('Save sprites');
  await autosave();
  expect(stored().sprites).not.toHaveProperty('hero');
  expect(stored().nodes.find(n => n.role === 'player')!.sprite!.sheet).toBe('knight');
  await editor.close();
});
