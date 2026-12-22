// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { validateProject } from '@softn/game';
import { autosave, captureDownloads, draft, draftKey, openEditor, scene, stored, stubBrowser } from './editorHarness';

const broken = vi.hoisted(() => ({ shortcuts: false }));
vi.mock('../src/Shortcuts', () => ({ Shortcuts: () => {
  if (broken.shortcuts) throw new Error('Unexpected failure');
  return null;
} }));

/** Open a dialog that throws. React reports the error again without a boundary. */
async function crash(editor: Awaited<ReturnType<typeof openEditor>>) {
  await editor.click('Project menu');
  const trigger = editor.button('Shortcuts');
  expect(trigger).toBeTruthy();
  try { await act(async () => trigger!.click()); } catch { /* Without a boundary, act throws it. */ }
}

beforeEach(() => {
  stubBrowser();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  localStorage.setItem(draftKey, draft(scene('Harbour')));
});
afterEach(() => {
  broken.shortcuts = false;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('edits and applies material nodes without a 3D preview', async () => {
  const editor = await openEditor();
  await editor.click('Create material nodes');
  expect(editor.text()).toContain('No 3D preview');
  await autosave();
  await editor.click('Apply material');
  await autosave();
  expect(stored().nodes[0].shader?.graph?.nodes.length).toBeGreaterThan(1);
  expect(() => validateProject(stored())).not.toThrow();
  await editor.close();
});

it('applies a GLSL program without a 3D preview, and still checks its uniforms', async () => {
  const editor = await openEditor();
  await editor.click('Open GLSL editor');
  expect(editor.text()).toContain('No 3D preview');
  expect(editor.text()).not.toContain('Compiled and linked');
  await editor.click('Uniforms');
  const source = editor.host.querySelector<HTMLTextAreaElement>('textarea[aria-label="uniforms source"]')!;
  const fill = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(source, value);
    source.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const original = source.value;
  await fill('{ nope');
  await editor.click('Apply program');
  await autosave();
  expect(stored().nodes[0].shader).toBeUndefined();
  await fill(original);
  await editor.click('Apply program');
  await autosave();
  expect(stored().nodes[0].shader?.program?.fragment).toBeTruthy();
  await editor.close();
});

it('binds a rig without a 3D preview', async () => {
  const editor = await openEditor();
  await editor.click('Create rig');
  expect(editor.text()).toContain('No 3D preview');
  await editor.type('Head X', '0.1');
  await editor.click('Bind skin');
  await autosave();
  expect(stored().nodes[0].rig?.bones[0].head[0]).toBe(0.1);
  await editor.close();
});

it('writes the last edit when the editor closes before the autosave', async () => {
  const editor = await openEditor();
  await editor.type('Name', 'Last edit');
  await editor.close();
  expect(stored().nodes[0].name).toBe('Last edit');
});

it('offers the open project as a file when the editor stops with an error', async () => {
  const files = captureDownloads();
  const editor = await openEditor();
  await editor.type('Name', 'Last edit');
  broken.shortcuts = true;
  await crash(editor);
  expect(editor.alerts()).toContain('Unexpected failure');
  expect(stored().nodes[0].name).toBe('Last edit');
  await editor.click('Download project');
  expect(files.map(f => f.name)).toEqual(['Harbour.game.json']);
  expect(JSON.parse(await files[0].text()).nodes[0].name).toBe('Last edit');
  await editor.close();
});

it('tells the host app when an embedded editor stops', async () => {
  const port = { postMessage: vi.fn(), onmessage: null } as unknown as MessagePort;
  const editor = await openEditor({ initial: scene('From Builder'), connection: { host: 'Builder', port } });
  broken.shortcuts = true;
  await crash(editor);
  expect(port.postMessage).toHaveBeenLastCalledWith({ type: 'error', message: expect.stringContaining('Unexpected failure') });
  expect(editor.button('Download project')).toBeDefined();
  await editor.close();
});
