// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { draft, draftKey, openEditor, scene, stubBrowser } from './editorHarness';

beforeEach(() => {
  stubBrowser();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  localStorage.setItem(draftKey, draft(scene('Harbour')));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('leads to the other parts of SoftN from its logo', async () => {
  const editor = await openEditor();
  const menu = editor.host.querySelector<HTMLDetailsElement>('header details')!;
  expect(menu.open).toBe(false);
  expect(menu.querySelector('summary')!.getAttribute('aria-label')).toBe('SoftN Game Studio menu');
  await act(async () => menu.querySelector('summary')!.click());
  expect(menu.open).toBe(true);
  const names = [...menu.querySelectorAll('a')].map(a => a.querySelector('strong')!.textContent);
  expect(names).toEqual(expect.arrayContaining(['SoftN home', 'Apps', 'Agent', 'Builder', 'Docs']));
  expect(menu.querySelector('[aria-current=page] strong')!.textContent).toBe('Game Studio');
  await editor.close();
});

it('shows only the logo inside another editor, which has its own way there', async () => {
  const { port1, port2 } = new MessageChannel();
  const editor = await openEditor({ initial: scene('From Builder'), connection: { host: 'Builder', port: port1 } });
  expect(editor.host.querySelector('header .brand')).not.toBeNull();
  expect(editor.host.querySelector('header details')).toBeNull();
  await editor.close();
  port1.close();
  port2.close();
});
