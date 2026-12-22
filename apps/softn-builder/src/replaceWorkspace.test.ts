// @vitest-environment jsdom
/**
 * What New and Clear take with them, asked of the Builder itself.
 *
 * Clear wiped the workspace, the copy kept in this browser and Export → Recovery without a word,
 * where New and Open ask before unsaved work is lost. And New, which asks about the project it
 * replaces, also deleted work it had said nothing of: the session the Builder had just told the
 * person it kept under Export → Recovery.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DndProvider } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';
import App from './App';
import { useFilesStore } from './stores/filesStore';
import { useProjectStore } from './stores/projectStore';
import { answerConfirm, currentConfirm, useConfirmStore } from './utils/confirm';
import { SESSION_STORAGE_KEY, clearStoredSession, readQuarantinedSession } from './utils/openProject';
import { writeRecoveryCopy } from './utils/recoveryCopy';
import { SESSION_ASSETS_KEY } from './utils/storedAssets';

vi.mock('./components/feedback/PwaUpdater', () => ({ PwaUpdater: () => null }));

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

let host: HTMLDivElement;
let root: Root;

const stored = (): string | null => window.localStorage.getItem(SESSION_STORAGE_KEY);

async function open(): Promise<void> {
  await act(async () => {
    root.render(React.createElement(DndProvider, { backend: HTML5Backend }, React.createElement(App)));
  });
}

async function press(label: string): Promise<void> {
  await act(async () => { host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click(); });
}

async function answer(yes: boolean): Promise<void> {
  await act(async () => { answerConfirm(currentConfirm()!.id, yes); });
}

/** New, with the dialog's own answers. */
async function createApp(): Promise<void> {
  await press('New');
  const { workspaceGeneration } = useProjectStore.getState();
  const create = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Create app')!;
  await act(async () => {
    create.click();
    await vi.waitFor(() => expect(useProjectStore.getState().workspaceGeneration).toBeGreaterThan(workspaceGeneration));
  });
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState({}, '', '/');
  clearStoredSession();
  useProjectStore.getState().reset();
  useFilesStore.getState().reset();
  useConfirmStore.setState({ queue: [] });
  for (const kind of ['log', 'warn', 'error'] as const) vi.spyOn(console, kind).mockImplementation(() => {});
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Clear', () => {
  it('asks before unsaved work is lost, and keeps it on a no', async () => {
    await open();
    act(() => useProjectStore.getState().setName('Field Notes'));
    act(() => { writeRecoveryCopy({ view: 'design' }); });
    const copy = stored();
    expect(copy).toContain('Field Notes');

    await press('Clear');
    expect(currentConfirm()).toMatchObject({ title: 'Unsaved changes', danger: true });
    expect(currentConfirm()!.message).toBe('Clear the workspace? Unsaved changes will be lost.');
    await answer(false);
    expect(useProjectStore.getState().name).toBe('Field Notes');
    expect(stored()).toBe(copy);

    await press('Clear');
    await answer(true);
    expect(useProjectStore.getState().name).toBe('Untitled App');
    expect(stored()).toBeNull();
  });

  it('asks before the work kept under Export → Recovery is lost', async () => {
    window.localStorage.setItem(SESSION_STORAGE_KEY, 'not a session at all');
    await open();
    expect(readQuarantinedSession()).toMatchObject({ payload: 'not a session at all' });

    await press('Clear');
    expect(currentConfirm()!.message).toBe('Clear the workspace? The earlier work kept in this browser for recovery will be lost.');
    await answer(false);
    expect(readQuarantinedSession()).toMatchObject({ payload: 'not a session at all' });

    act(() => useProjectStore.getState().setName('Field Notes'));
    await press('Clear');
    expect(currentConfirm()!.message).toBe('Clear the workspace? Unsaved changes and the earlier work kept in this browser for recovery will be lost.');
    await answer(true);
    expect(readQuarantinedSession()).toBeNull();
  });

  it('asks nothing when nothing would be lost', async () => {
    await open();
    await press('Clear');
    expect(currentConfirm()).toBeNull();
    expect(useProjectStore.getState().name).toBe('Untitled App');
  });
});

describe('New', () => {
  it('leaves what is kept under Export → Recovery', async () => {
    window.localStorage.setItem(SESSION_STORAGE_KEY, 'not a session at all');
    await open();
    expect(readQuarantinedSession()).toMatchObject({ payload: 'not a session at all' });
    await createApp();
    expect(readQuarantinedSession()).toMatchObject({ payload: 'not a session at all' });
  });

  it('leaves a session the page opened over, for the first change to set aside', async () => {
    // Unsaved work of an earlier visit, and a link that is refused: the session is not restored.
    useProjectStore.getState().setName('Field Notes');
    writeRecoveryCopy({ view: 'design' });
    const earlier = stored()!;
    useProjectStore.getState().reset();
    window.history.replaceState({}, '', '/?open=https://elsewhere.test/x.softn');
    await open();
    expect(stored()).toBe(earlier);

    await createApp();
    expect(stored()).toBe(earlier);
    act(() => useProjectStore.getState().setDescription('A first change'));
    expect(writeRecoveryCopy({ view: 'design' })).toMatchObject({ kind: 'written', setAside: 'Field Notes' });
    expect(readQuarantinedSession()).toMatchObject({ payload: earlier });
  });

  it('forgets the copy of the project it replaces', async () => {
    await open();
    act(() => useProjectStore.getState().setName('Field Notes'));
    act(() => { writeRecoveryCopy({ view: 'design' }); });
    expect(stored()).toContain('Field Notes');
    await press('New');
    await answer(true);
    await createApp();
    expect(stored() ?? '').not.toContain('Field Notes');
    expect(window.localStorage.getItem(SESSION_ASSETS_KEY)).toBeNull();
  });
});
