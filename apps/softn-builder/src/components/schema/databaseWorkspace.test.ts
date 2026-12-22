// @vitest-environment jsdom
import { createElement, act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { HostedTableDesign } from '@softn/editor-shared/hostedDatabase';
import HostedTables from './HostedTables';
import { DataWorkspace } from './DataWorkspace';
import { DataEntryPanel } from './DataEntryPanel';
import { startNewProject } from '../../utils/newProject';
import { useSchemaStore } from '../../stores/schemaStore';
import { buildProjectBundle } from '../../utils/buildProjectBundle';
import { commitProjectSnapshot, prepareProjectSnapshot } from '../../utils/openProject';
import { loadBundle } from '../../utils/bundleLoader';
import { readBuilderBackendFiles } from '../../utils/backendFiles';

vi.mock('./SchemaDesigner', () => ({
  SchemaDesigner: ({ modeSwitch, nameFirst }: { modeSwitch?: ReactNode; nameFirst?: boolean }) =>
    createElement('div', { 'data-diagram': nameFirst ? 'name first' : 'as it was' }, modeSwitch),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function type(control: HTMLInputElement, value: string) {
  act(() => {
    control.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(control, value);
    control.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** The kinds of data the switch offers, the one shown marked with a star; empty where there is no switch. */
const kinds = (host: HTMLElement) => [...host.querySelectorAll('[aria-label="Kind of data"] button')]
  .filter((b) => !b.closest('[hidden]'))
  .map((b) => `${b.textContent}${b.getAttribute('aria-pressed') === 'true' ? '*' : ''}`);
const press = (host: HTMLElement, name: string) => act(async () => {
  [...host.querySelectorAll('button')].find((b) => b.textContent === name && !b.closest('[hidden]'))!.click();
  await new Promise((r) => setTimeout(r, 0));
});

function start() {
  startNewProject({ name: 'Notebook', description: '', theme: 'dark', template: 'blank', format: 'web', language: 'javascript', pythonPackages: [] });
  const host = document.createElement('div');
  document.body.append(host);
  return { host, root: createRoot(host) };
}

it('adds a private table from the designer, reopens its SQL and appends the next table', async () => {
  const { host, root } = start();
  const render = () => act(() => root.render(createElement(HostedTables, { saveLabel: 'Save' })));
  const submit = (design: HostedTableDesign) => {
    type(host.querySelector('input[placeholder="tasks"]')!, design.name);
    type(host.querySelector('input[aria-label="Column 1 name"]')!, design.columns[0].name);
    act(() => host.querySelector<HTMLFormElement>('form')!.requestSubmit());
  };
  try {
    render();
    // The first is filled in, to be changed; the one after it is not.
    expect([...host.querySelectorAll<HTMLInputElement>('.bl-db-col input:not([type=checkbox])')].map((i) => i.value)).toEqual(['title', 'status', 'done']);
    submit({ name: 'notes', columns: [{ name: 'title', type: 'TEXT' }] });
    expect([...host.querySelectorAll<HTMLInputElement>('form input:not([type=checkbox])')].map((i) => i.value)).toEqual(['', '']);
    expect(host.querySelector('[role=status]')?.textContent).toContain('001.sql');
    const bytes = await buildProjectBundle();
    const loaded = await loadBundle(bytes);
    act(() => commitProjectSnapshot(prepareProjectSnapshot(loaded)));
    const original = readBuilderBackendFiles()['server/migrations/001.sql'];
    expect(original).toContain('CREATE TABLE "notes"');
    submit({ name: 'events', columns: [{ name: 'subject', type: 'TEXT' }] });
    expect(host.querySelector('[role=status]')?.textContent).toContain('002.sql');
    const reopened = await loadBundle(await buildProjectBundle());
    expect(reopened.rawManifest.server).toMatchObject({ database: { migrations: ['server/migrations/001.sql', 'server/migrations/002.sql'] } });
    expect(new TextDecoder().decode(reopened.extraEntries.get('server/migrations/001.sql'))).toBe(original);
    expect(new TextDecoder().decode(reopened.extraEntries.get('server/migrations/002.sql'))).toContain('"subject" TEXT');
  } finally { act(() => root.unmount()); host.remove(); }
});

it('keeps the table draft through a look at the lists and focuses the next editable column', async () => {
  const { host, root } = start();
  const name = () => host.querySelector<HTMLInputElement>('input[placeholder=tasks]')!;
  const column = (index: number) => host.querySelector<HTMLInputElement>(`[aria-label="Column ${index} name"]`)!;
  const click = async (selector: string) => act(async () => { host.querySelector<HTMLButtonElement>(selector)!.click(); });
  try {
    await act(async () => root.render(createElement(DataWorkspace, { hosted: true, saveLabel: 'Save', onSave: () => {} })));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    // Inside FormLogic its tables are what opens, the first one filled in.
    expect(kinds(host)).toEqual(['Lists', 'Database', 'FormLogic*']);
    expect(name().value).toBe('tasks');
    await click('[aria-label="Remove column 3"]');
    await click('[aria-label="Remove column 2"]');
    await click('.bl-db-subhead button');
    expect(document.activeElement).toBe(column(2));
    type(column(2), 'details');
    type(name(), 'jobs');
    await press(host, 'Lists');
    expect(host.querySelector('.bl-db-pane')?.hasAttribute('hidden')).toBe(true);
    await press(host, 'FormLogic');
    expect(name().value).toBe('jobs');
    expect(column(2).value).toBe('details');
    await click('[aria-label="Remove column 1"]');
    expect(document.activeElement).toBe(column(1));
    expect(column(1).value).toBe('details');
    await click('[aria-label="Remove column 1"]');
    expect(document.activeElement).toBe(host.querySelector('.bl-db-subhead button'));
    await click('button[type=submit]');
    expect(document.activeElement).toBe(name());
    expect(host.querySelector('[role=status]')?.textContent).toContain('001.sql');
    type(name(), 'unsaved');
    act(() => { startNewProject({ name: 'Other project', description: '', theme: 'light', template: 'blank', format: 'web', language: 'javascript', pythonPackages: [] }); });
    expect(name().value).toBe('tasks');
  } finally { act(() => root.unmount()); host.remove(); }
});

describe('an app that keeps nothing yet', () => {
  const show = async () => {
    const opened = start();
    await act(async () => { opened.root.render(createElement(DataWorkspace)); await new Promise((r) => setTimeout(r, 0)); });
    return opened;
  };

  it('is asked what to add, and gets a list with a name and three fields', async () => {
    const { host, root } = await show();
    try {
      expect(host.querySelector('h2')?.textContent).toBe('This app keeps no data yet');
      expect(kinds(host)).toEqual([]);
      expect(host.textContent).not.toMatch(/SQLite|xdb|collection/i);
      await press(host, 'Add a list');
      const [list] = useSchemaStore.getState().entities;
      expect(list).toMatchObject({ name: 'tasks', alias: 'tasks' });
      expect(list.fields.map((f) => [f.name, f.type, f.required])).toEqual([['title', 'string', true], ['status', 'string', false], ['done', 'boolean', false]]);
      expect(new Set(list.fields.map((f) => f.id)).size).toBe(3);
      expect(host.querySelector('[data-diagram]')?.getAttribute('data-diagram')).toBe('name first');
      expect(kinds(host)).toEqual(['Lists (1)*', 'Database']);
      // Its first name is not one a page uses yet, so the alias goes with it.
      expect(useSchemaStore.getState().updateEntity(list.id, { name: 'orders' })).toBeNull();
      expect(useSchemaStore.getState().entities[0].alias).toBe('orders');
    } finally { act(() => root.unmount()); host.remove(); }
  });

  it('has FormLogic as a third kind only once it was asked for', async () => {
    const { host, root } = await show();
    try {
      await press(host, 'Add FormLogic tables');
      expect(kinds(host)).toEqual(['Lists', 'Database', 'FormLogic*']);
      expect(host.querySelector<HTMLInputElement>('input[placeholder=tasks]')?.value).toBe('tasks');
    } finally { act(() => root.unmount()); host.remove(); }
  });

  it('goes back to what this project was left on, and not another one', async () => {
    const { host, root } = await show();
    try {
      await press(host, 'Add a list');
      await press(host, 'Database');
      act(() => root.render(null));
      await act(async () => { root.render(createElement(DataWorkspace)); await new Promise((r) => setTimeout(r, 0)); });
      expect(kinds(host)).toEqual(['Lists (1)', 'Database*']);
      act(() => { startNewProject({ name: 'Another', description: '', theme: 'light', template: 'blank', format: 'web', language: 'javascript', pythonPackages: [] }); });
      expect(host.querySelector('h2')?.textContent).toBe('This app keeps no data yet');
    } finally { act(() => root.unmount()); host.remove(); }
  });
});

it('keeps the record editor on the diagram selection and edits the underlying filtered row', () => {
  const { host, root } = start();
  const store = useSchemaStore.getState();
  const first = store.addEntity({ x: 0, y: 0 });
  const second = store.addEntity({ x: 30, y: 30 });
  store.updateEntity(second, { name: 'notes' });
  store.setSeedData(second, [{ id: 'first' }, { id: 'second' }]);
  try {
    act(() => root.render(createElement(DataEntryPanel)));
    expect(host.querySelector('table')?.getAttribute('aria-label')).toBe('notes sample records');
    type(host.querySelector('input[type=search]')!, 'second');
    expect(host.querySelectorAll('tbody tr')).toHaveLength(1);
    type(host.querySelector('tbody input')!, 'edited');
    expect(useSchemaStore.getState().seedData.get(second)).toEqual([{ id: 'first' }, { id: 'edited' }]);
    expect(host.querySelectorAll('tbody tr')).toHaveLength(1);
    act(() => useSchemaStore.getState().selectEntity(first));
    expect(host.querySelector('input[type=search]')).toBeNull();
    act(() => useSchemaStore.getState().selectEntity(second));
    expect(host.querySelectorAll('tbody tr')).toHaveLength(2);
  } finally { act(() => root.unmount()); host.remove(); }
});
