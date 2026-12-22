/** @vitest-environment jsdom */
/**
 * The Data tab of an app that keeps nothing yet, and the kinds of data it is about after that.
 *
 * It opened on "SQLite" and "Collections & FormLogic", and said which file formats each was.
 * What a person has to choose between is where the data is kept: on each device, or in a
 * database the app's own API uses. FormLogic is a third kind only where it is used.
 */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StudioDataWorkspace } from '../src/components/canvas/StudioDataWorkspace';
import { useAIStore, useVFSStore, useWorkspaceStore } from '../src/stores';

const hosted = vi.hoisted(() => ({ value: false }));
vi.mock('@softn/editor-shared/hostedEditor', async (original) => ({ ...(await original<object>()), isHostedEditor: () => hosted.value }));
const makeDatabase = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/studioSqlite', async (original) => ({ ...(await original<object>()), createStudioSqliteDatabase: makeDatabase }));
vi.mock('@softn/editor-shared/SqliteDatabaseAdmin', () => ({
  SqliteDatabaseAdmin: ({ modeSwitch, guide }: { modeSwitch: React.ReactNode; guide: React.ReactNode }) => <div data-admin="">{modeSwitch}{guide}</div>,
}));

const MANIFEST = { path: 'manifest.json', content: JSON.stringify({ name: 'Notes', version: '1.0.0', formatVersion: 2, engine: 2, main: 'index.html' }) };
const LIST = { path: 'xdb/notes.xdb', content: JSON.stringify({ collection: 'notes', schema: { fields: [{ name: 'title', type: 'string' }] }, records: [] }) };
const DATABASE = { path: 'app.db', content: new Uint8Array(0) };

let root: Root;
let container: HTMLDivElement;
let project = 0;

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
/** The dialog, which loads the first time it is asked for. */
const dialog = () => vi.waitFor(async () => {
  await settle();
  const opened = document.querySelector('[role=dialog]');
  if (!opened) throw new Error('No dialog yet.');
  return opened;
});
const buttons = () => [...document.querySelectorAll('button')];
const press = async (name: string) => {
  await act(async () => buttons().find((b) => b.textContent === name)!.click());
  await settle();
};
const kinds = () => [...container.querySelectorAll('[aria-label="Kind of data"] button')].map((b) => `${b.textContent}${b.getAttribute('aria-pressed') === 'true' ? '*' : ''}`);
const value = (label: string) => document.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)?.value;

async function show(...files: Array<{ path: string; content: string | Uint8Array }>) {
  useVFSStore.getState().hydrateFiles([MANIFEST, ...files]);
  await act(async () => root.render(<StudioDataWorkspace />));
  await settle();
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  hosted.value = false;
  makeDatabase.mockReset();
  useAIStore.getState().setAgentState('idle');
  useWorkspaceStore.getState().reset();
  // What a project was left on is kept for as long as the page is open, so each test has its own.
  useWorkspaceStore.setState({ projectId: `p${++project}` });
  useVFSStore.getState().reset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('an app that keeps nothing yet', () => {
  it('offers a list and a database in words that need no guide, and links to one', async () => {
    await show();
    expect(container.querySelector('h2')?.textContent).toBe('This app keeps no data yet');
    expect(buttons().map((b) => b.textContent)).toEqual(['Add a list', 'Add a database', 'Add FormLogic tables']);
    expect(container.textContent).not.toMatch(/SQLite|xdb|collection|db\./i);
    expect(kinds()).toEqual([]);
    expect(container.querySelector('a')?.getAttribute('href')).toMatch(/\/docs\/xdb-data\/$/);
  });

  it('fills in the first list, writes it, and opens it', async () => {
    await show();
    await press('Add a list');
    const opened = await dialog();
    expect(opened.querySelector('h2')?.textContent).toBe('Add a list');
    // Where it goes was said by the button.
    expect(opened.textContent).not.toContain('Keep it');
    expect([1, 2, 3, 4].map((n) => value(`Field ${n} name`))).toEqual(['title', 'status', 'done', undefined]);
    await press('Add list');
    const file = JSON.parse(String(useVFSStore.getState().readFile('xdb/tasks.xdb')));
    expect(file.collection).toBe('tasks');
    expect(file.schema.fields.map((f: { name: string; type: string }) => [f.name, f.type])).toEqual([['title', 'string'], ['status', 'string'], ['done', 'boolean']]);
    expect(kinds()).toEqual(['Lists (1)*', 'Database']);
    // The next one is a person's own.
    await press('New list');
    await dialog();
    expect([1, 2].map((n) => value(`Field ${n} name`))).toEqual(['', undefined]);
  });

  it('makes the database when asked for one, and says why when it cannot', async () => {
    await show();
    makeDatabase.mockRejectedValueOnce(new Error('The engine could not be loaded.'));
    await press('Add a database');
    expect(container.querySelector('[role=alert]')?.textContent).toBe('The engine could not be loaded.');
    makeDatabase.mockImplementationOnce(async () => { useVFSStore.getState().hydrateFiles([MANIFEST, DATABASE]); });
    await press('Add a database');
    expect(makeDatabase).toHaveBeenLastCalledWith('app', expect.anything());
    expect(container.querySelector('[data-admin]')).not.toBeNull();
    expect(kinds()).toEqual(['Lists', 'Database (1)*']);
  });

  it('waits while the AI is working', async () => {
    useAIStore.getState().setAgentState('building');
    await show();
    expect(buttons().every((b) => b.disabled)).toBe(true);
    expect(container.querySelector('[role=status]')?.textContent).toContain('The AI is working');
  });
});

describe('the kinds of data', () => {
  it('open on one the project has', async () => {
    await show(DATABASE);
    expect(kinds()).toEqual(['Lists', 'Database (1)*']);
    act(() => useVFSStore.getState().hydrateFiles([MANIFEST, LIST]));
    expect(kinds()).toEqual(['Lists (1)*', 'Database']);
  });

  it('stay on what a person chose when the project is given another', async () => {
    await show(LIST);
    await press('Lists (1)');
    act(() => useVFSStore.getState().hydrateFiles([MANIFEST, LIST, DATABASE]));
    expect(kinds()).toEqual(['Lists (1)*', 'Database (1)']);
    // And when the tab is left and come back to.
    act(() => root.render(null));
    act(() => root.render(<StudioDataWorkspace />));
    expect(kinds()).toEqual(['Lists (1)*', 'Database (1)']);
  });

  it('have FormLogic among them where the project uses it, and inside FormLogic', async () => {
    const migration = { path: 'server/migrations/001.sql', content: 'CREATE TABLE notes (id INTEGER);' };
    const manifest = JSON.stringify({ ...JSON.parse(MANIFEST.content), server: { entry: 'server/main.logic', database: { kind: 'private-sqlite', migrations: [migration.path] } } });
    await show({ path: 'manifest.json', content: manifest }, migration);
    expect(kinds()).toEqual(['Lists', 'Database', 'FormLogic (1)*']);
    act(() => useVFSStore.getState().hydrateFiles([MANIFEST, LIST]));
    expect(kinds()).toEqual(['Lists (1)*', 'Database']);
    hosted.value = true;
    act(() => root.render(null));
    act(() => root.render(<StudioDataWorkspace />));
    expect(kinds()).toEqual(['Lists (1)*', 'Database', 'FormLogic']);
  });

  it('offer FormLogic tables beside the other two inside FormLogic', async () => {
    hosted.value = true;
    await show();
    expect(buttons().map((b) => b.textContent)).toEqual(['Add a list', 'Add a database', 'Add a FormLogic table']);
  });
});
