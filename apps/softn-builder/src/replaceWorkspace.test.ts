// @vitest-environment jsdom
/**
 * What New and Close project take with them, asked of the Builder itself.
 *
 * "Clear" stood beside New and Open, and one press of it wiped the workspace, the copy kept in this
 * browser and Recovery. It is Close project, in a menu, and closes that project and nothing
 * else: for ten seconds Undo has it back as it was. And New, which asks about the project it
 * replaces, also deleted work it had said nothing of: the session the Builder had just told the
 * person it kept under Recovery.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DndProvider } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';
import App from './App';
import { useCanvasStore } from './stores/canvasStore';
import { useFilesStore } from './stores/filesStore';
import { useHistoryStore } from './stores/historyStore';
import { useProjectStore } from './stores/projectStore';
import { answerConfirm, currentConfirm, useConfirmStore } from './utils/confirm';
import { SESSION_STORAGE_KEY, clearStoredSession, readQuarantinedSession } from './utils/openProject';
import { recoveryOf, writeRecoveryCopy } from './utils/recoveryCopy';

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

/** Close project, which is in the "..." menu. */
async function closeProject(): Promise<void> {
  await press('More project actions');
  await act(async () => { host.querySelector<HTMLButtonElement>('[role="menuitem"][data-action="close"]')!.click(); });
}
const undo = () => [...host.querySelectorAll('button')].find((button) => button.textContent === 'Undo' && button.closest('[data-panel="Toolbar"]') === null);
const startScreen = () => host.querySelector('[data-start-screen]');

async function answer(yes: boolean): Promise<void> {
  await act(async () => { answerConfirm(currentConfirm()!.id, yes); });
}

/** New, with the dialog's own answers. */
async function createApp(): Promise<void> {
  // The start screen has no toolbar: its own way to the same window is "More choices".
  const more = host.querySelector<HTMLButtonElement>('[data-start="more"]');
  if (more) await act(async () => { more.click(); });
  else await press('New');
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

describe('Close project', () => {
  it('asks before unsaved work is lost, and keeps it on a no', async () => {
    await open();
    act(() => useProjectStore.getState().setName('Field Notes'));
    act(() => { writeRecoveryCopy({ view: 'design' }); });
    const copy = stored();
    expect(copy).toContain('Field Notes');

    await closeProject();
    // It is saved on this device, and says what closing it does to that.
    expect(currentConfirm()).toMatchObject({ title: 'Close Field Notes?', confirmLabel: 'Close it', danger: true });
    expect(currentConfirm()!.message).toBe('It is kept only in this browser, which holds one project at a time. To come back to it later, download the .softn file first.');
    await answer(false);
    expect(useProjectStore.getState().name).toBe('Field Notes');
    expect(stored()).toBe(copy);

    await closeProject();
    await answer(true);
    expect(useProjectStore.getState().name).toBe('Untitled App');
    expect(stored()).toBeNull();
    expect(startScreen()).not.toBeNull();
  });

  it('is taken back by Undo, with what was unsaved, its undo steps and the copy this browser keeps', async () => {
    await open();
    await act(async () => { host.querySelector<HTMLButtonElement>('[data-start="drag"]')!.click(); });
    act(() => {
      useProjectStore.getState().setName('Field Notes');
      useFilesStore.getState().createFile('', 'notes.md', 'logic');
    });
    act(() => { writeRecoveryCopy({ view: 'design' }); });
    // An edit of the page on the canvas, which the page's file has not been given yet.
    const { elements, rootId, deleteElement } = useCanvasStore.getState();
    const [first] = elements.get(rootId)!.children;
    act(() => {
      useHistoryStore.getState().push(elements, rootId);
      deleteElement(first);
    });
    const left = useCanvasStore.getState().elements.size;
    const copy = stored();
    const { workspaceGeneration, projectId } = useProjectStore.getState();
    await closeProject();
    await answer(true);
    expect(host.textContent).toContain('Closed Field Notes');
    expect(stored()).toBeNull();

    await act(async () => { undo()!.click(); });
    expect(startScreen()).toBeNull();
    expect(useProjectStore.getState()).toMatchObject({ name: 'Field Notes', isDirty: true, projectId });
    expect(useProjectStore.getState().workspaceGeneration).toBeGreaterThan(workspaceGeneration);
    expect([...useFilesStore.getState().logicFiles.values()].map((file) => file.path)).toContain('notes.md');
    expect(useCanvasStore.getState().elements.size).toBe(left);
    expect(useCanvasStore.getState().elements.has(first)).toBe(false);
    expect(useHistoryStore.getState().past).toHaveLength(1);
    expect(stored()).toBe(copy);
    expect(host.textContent).not.toContain('Closed Field Notes');
  });

  it('is not taken back over a project opened since, nor after ten seconds', async () => {
    await open();
    act(() => useProjectStore.getState().setName('Field Notes'));
    await closeProject();
    await answer(true);
    expect(undo()).toBeDefined();
    await createApp();
    expect(undo()).toBeUndefined();

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      // As it was made, there is nothing of the person's in it to ask about.
      await closeProject();
      expect(currentConfirm()).toBeNull();
      await act(async () => { vi.advanceTimersByTime(9_000); });
      expect(undo()).toBeDefined();
      await act(async () => { vi.advanceTimersByTime(1_500); });
      expect(undo()).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves the work kept under Recovery', async () => {
    window.localStorage.setItem(SESSION_STORAGE_KEY, 'not a session at all');
    await open();
    expect(readQuarantinedSession()).toMatchObject({ payload: 'not a session at all' });

    act(() => useProjectStore.getState().setName('Field Notes'));
    await closeProject();
    expect(currentConfirm()!.title).toBe('Close Field Notes?');
    await answer(true);
    expect(readQuarantinedSession()).toMatchObject({ payload: 'not a session at all' });
  });

  it('asks nothing when nothing would be lost', async () => {
    await open();
    act(() => host.querySelector<HTMLButtonElement>('[data-start="blank"]')!.click());
    await closeProject();
    expect(currentConfirm()).toBeNull();
    expect(startScreen()).not.toBeNull();
  });
});

describe('New', () => {
  it('leaves what is kept under Recovery', async () => {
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
    // Nothing is left of it but the new one's own copy, which is kept from the start and is no unsaved work.
    await act(async () => { await vi.waitFor(() => expect(stored()).not.toBeNull()); });
    expect(JSON.parse(stored()!).project.name).toBe(useProjectStore.getState().name);
    expect(recoveryOf(stored()!)).toBeNull();
    expect(host.querySelector('[data-saved]')?.textContent).toBe('Saved on this device');
  });
});
