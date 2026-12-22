// @vitest-environment jsdom
/**
 * Which listing the Builder offers to update.
 *
 * It was the one last published from a project of the same name: a second "Untitled App", or a
 * "Notes" that has nothing to do with the first, opened on "Push new version" with the first one's
 * listing chosen, and one press put it in that app's place. A project is its own now, for as long
 * as it is open; after that the listing is chosen by hand.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useProjectStore } from '../../stores/projectStore';
import { useFilesStore } from '../../stores/filesStore';
import { BuilderPublishDialog } from './BuilderPublishDialog';

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const app = { slug: 'notes', name: 'Notes', category: 'tools', version: 1, urls: { page: '/app/notes', run: '/play/notes' } };
let host: HTMLDivElement;
let root: Root;

const show = async (isOpen: boolean) => {
  await act(async () => {
    root.render(React.createElement(BuilderPublishDialog, { isOpen, onClose: () => {} }));
    await new Promise((resolve) => setTimeout(resolve, 60));
  });
};
const button = (text: string) => [...document.querySelectorAll('button')].find((one) => one.textContent?.trim() === text);
const chosen = () => document.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim();

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => new Response(JSON.stringify(
    url === '/api/apps' && init?.method === 'POST'
      ? { ok: true, app, editKey: 'k'.repeat(40), page: '/app/notes' }
      : { ok: true, categories: [{ id: 'tools', name: 'Tools', description: '', emoji: '', status: 'approved', suggested: false, apps: 0, subcategories: [] }] }
  ))));
  useProjectStore.getState().reset();
  useFilesStore.getState().reset();
  useProjectStore.getState().setName('Notes');
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it('offers to update the listing this project was published to, and not one of a project with its name', async () => {
  await show(true);
  await act(async () => { button('Publish app')!.click(); await new Promise((resolve) => setTimeout(resolve, 60)); });
  expect(document.body.textContent).toContain('Notes is live!');
  await show(false);

  await show(true);
  expect(chosen()).toBe('Push new version');
  expect(document.querySelector<HTMLSelectElement>('select')!.value).toBe('notes');
  await show(false);

  // Another project, of the same name.
  useProjectStore.getState().reset();
  useFilesStore.getState().reset();
  useProjectStore.getState().setName('Notes');
  await show(true);
  expect(chosen()).toBe('Publish new app');
  // Choosing to update asks which listing, and guesses none.
  await act(async () => { button('Push new version')!.click(); });
  expect(document.querySelector<HTMLSelectElement>('select')!.value).toBe('');
  expect(button('Publish new version')!.disabled).toBe(true);
});
