// @vitest-environment jsdom
/**
 * What a visit with nothing to open is shown, and what it is not shown over.
 *
 * The Builder began on eighteen lines of index.html, whoever came. It asks
 * now what is to be built, and only of somebody who brought nothing: a saved
 * session, a link, a project from Agent or the site that hosts the editor
 * each have a project to show.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DndProvider } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';
import * as hostedEditor from '@softn/editor-shared/hostedEditor';
import * as webStarters from '@softn/editor-shared/webStarters';
import App from './App';
import { useFilesStore } from './stores/filesStore';
import { useProjectStore } from './stores/projectStore';
import { useConfirmStore } from './utils/confirm';
import { LIVE_PREVIEW_KEY, livePreviewWanted, runsBesideCode } from './utils/livePreviewChoice';
import { startBlankProject } from './utils/newProject';
import { SESSION_STORAGE_KEY, clearStoredSession } from './utils/openProject';
import { writeRecoveryCopy } from './utils/recoveryCopy';

vi.mock('./components/feedback/PwaUpdater', () => ({ PwaUpdater: () => null }));
vi.mock('./components/preview/LivePreview', () => ({ LivePreview: ({ beside }: { beside?: boolean }) => React.createElement('div', { 'data-running': beside ? 'beside' : 'alone' }) }));

let host: HTMLDivElement;
let root: Root;
let frames: FrameRequestCallback[] = [];
const width = window.innerWidth;
const setWidth = (value: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, value });

const startScreen = () => host.querySelector('[data-start-screen]');
const running = () => host.querySelector('[data-running]')?.getAttribute('data-running') ?? null;
const choose = (id: string) => act(async () => { host.querySelector<HTMLButtonElement>(`[data-start="${id}"]`)!.click(); });

async function open(): Promise<void> {
  await act(async () => {
    root.render(React.createElement(DndProvider, { backend: HTML5Backend }, React.createElement(App)));
  });
}

/** Work of an earlier visit, as the browser keeps it. */
function keepSession(name: string): void {
  useProjectStore.getState().setName(name);
  writeRecoveryCopy({ view: 'design' });
  startBlankProject();
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  // The page is drawn when a test says so: what waits for that waits once in the page's life.
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState({}, '', '/');
  clearStoredSession();
  startBlankProject();
  useConfirmStore.setState({ queue: [] });
  for (const kind of ['log', 'warn', 'error'] as const) vi.spyOn(console, kind).mockImplementation(() => {});
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setWidth(width);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a visit with nothing to open', () => {
  it('asks what is to be built, with no blank project in the way', async () => {
    await open();
    expect(host.querySelector('h1')?.textContent).toBe('What do you want to build?');
    expect([...host.querySelectorAll('[data-start] strong')].map((name) => name.textContent)).toEqual([
      'Trail Pack', 'Ratio Bar', 'Swatchbook', 'A page I can design by dragging', 'A 3D game', 'Open a file',
    ]);
    // Nothing that is done to a project: there is none.
    for (const label of ['Download .softn', 'Run', 'Publish']) expect(host.querySelector(`button[aria-label="${label}"]`), label).toBeNull();
    expect(host.querySelector('[role="tree"]')).toBeNull();
  });

  it('makes the app that is chosen, and shows it running where it does not fit beside its code', async () => {
    vi.spyOn(webStarters, 'createStarterApp').mockResolvedValue([
      { path: 'manifest.json', content: JSON.stringify({ engine: 2, name: 'Ratio Bar', version: '1.0.0', main: 'index.html', files: { ui: ['index.html'], logic: ['main.jsx'], assets: [] } }) },
      { path: 'index.html', content: '<div id="root"></div>' },
      { path: 'main.jsx', content: '// Ratio Bar' },
    ]);
    setWidth(390);
    await open();
    await choose('react');
    expect(webStarters.createStarterApp).toHaveBeenCalledWith('react');
    expect(startScreen()).toBeNull();
    expect(useProjectStore.getState().name).toBe('Ratio Bar');
    expect(running()).toBe('alone');
  });

  it('opens the canvas on a page with something on it, for somebody who wants to drag', async () => {
    await open();
    await choose('drag');
    expect(startScreen()).toBeNull();
    expect(useProjectStore.getState().projectFormat).toBe('ui');
    expect(host.querySelector('.wb-tabs [aria-pressed="true"]')?.textContent).toBe('Design');
  });

  it('goes to the empty page when that is asked for, which is clean', async () => {
    await open();
    await choose('blank');
    expect(startScreen()).toBeNull();
    expect(host.querySelector('[data-project-name]')?.textContent).toBe('Untitled App');
    expect(useProjectStore.getState().isDirty).toBe(false);
    expect([...useFilesStore.getState().uiFiles.values()][0].originalSource).toContain('Change this line in index.html, then look at the preview.');
  });

  it('says so and stays when an app’s files cannot be had', async () => {
    vi.spyOn(webStarters, 'createStarterApp').mockRejectedValue(new Error('The Ratio Bar files are unavailable.'));
    await open();
    await choose('react');
    expect(startScreen()).not.toBeNull();
    expect(host.textContent).toContain('The Ratio Bar files are unavailable.');
    expect(host.querySelector('[data-start="react"]')?.hasAttribute('aria-disabled')).toBe(false);
  });
});

describe('a visit with something to open', () => {
  it('goes straight to the saved session', async () => {
    keepSession('Field Notes');
    await open();
    expect(startScreen()).toBeNull();
    expect(host.querySelector('[data-project-name]')?.textContent).toBe('Field Notes');
  });

  it('says a link’s project is on its way, not that a blank one is open', async () => {
    window.history.replaceState({}, '', '/?open=/apps/fieldnotes.softn');
    vi.stubGlobal('fetch', () => new Promise(() => {}));
    await open();
    expect(startScreen()).toBeNull();
    expect(host.querySelector('[data-project-name]')).toBeNull();
    expect(host.querySelector('main')?.textContent).toBe('Opening your project…');
  });

  it('offers the kept session where the link is refused, and goes on with it', async () => {
    keepSession('Field Notes');
    const kept = window.localStorage.getItem(SESSION_STORAGE_KEY);
    window.history.replaceState({}, '', '/?open=https://elsewhere.test/x.softn');
    await open();
    expect(startScreen()?.textContent).toContain('Your work on Field Notes is still in this browser.');
    expect(window.localStorage.getItem(SESSION_STORAGE_KEY)).toBe(kept);
    await act(async () => { [...host.querySelectorAll('button')].find((button) => button.textContent === 'Continue with it')!.click(); });
    expect(startScreen()).toBeNull();
    expect(useProjectStore.getState().name).toBe('Field Notes');
  });

  it('is what a page that hosts the editor has', async () => {
    vi.spyOn(hostedEditor, 'isHostedEditor').mockReturnValue(true);
    await open();
    expect(startScreen()).toBeNull();
  });
});

describe('the running app beside a web project’s code', () => {
  it('is wanted from 1100 pixels, until the person says otherwise', () => {
    expect([1099, 1100].map((wide) => livePreviewWanted(null, wide))).toEqual([false, true]);
    expect(livePreviewWanted(false, 1440)).toBe(false);
    expect(livePreviewWanted(true, 1000)).toBe(true);
    // Wanted, and no room for it beside the files and the code.
    window.localStorage.setItem(LIVE_PREVIEW_KEY, 'on');
    expect(runsBesideCode(900)).toBe(false);
  });

  it('is there without being asked for, waits for the first drawing, and stays away once it is put away', async () => {
    setWidth(1440);
    await open();
    await choose('blank');
    // The page has not been drawn: its place is kept, and nothing has started.
    expect(running()).toBeNull();
    expect(host.querySelector('[data-panel="Preview"]')?.textContent).toBe('Starting the preview…');
    await act(async () => {
      for (const frame of frames.splice(0)) frame(0);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(running()).toBe('beside');

    const toggle = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Live preview')!;
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    await act(async () => { toggle.click(); });
    expect(running()).toBeNull();
    expect(window.localStorage.getItem(LIVE_PREVIEW_KEY)).toBe('off');

    // The next visit has the project as it was left, and the preview put away.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    act(() => root.unmount());
    root = createRoot(host);
    await open();
    expect(startScreen()).toBeNull();
    expect(running()).toBeNull();
  });
});
