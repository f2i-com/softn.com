// @vitest-environment jsdom
/**
 * The first database and the first table in it.
 *
 * The way in asked for the name of a database and then showed one with no tables and nothing
 * about what to do with it. One button makes it now, and it opens on a table that is filled in,
 * ready to be renamed or made as it is.
 *
 * Runs against the real XDB SQLite engine from @softn/container's build.
 */
import fs from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { LoadedXdbBindings } from '@softn/container';

import { SqliteDatabaseAdmin } from '../src/SqliteDatabaseAdmin';
import { SqliteSession, type ProjectSqliteDatabase } from '../src/sqliteDatabase';

let bindings: LoadedXdbBindings;
beforeAll(async () => {
  const engines = path.resolve(__dirname, '../../container/dist/runtime/engines');
  const module = await WebAssembly.compile(new Uint8Array(fs.readFileSync(path.join(engines, 'xdb-wasm.wasm'))));
  const glue = (await import(/* @vite-ignore */ path.join(engines, 'xdb-wasm.glue.js'))) as {
    initSync: (arg: { module: WebAssembly.Module }) => void;
    WasmConnection: LoadedXdbBindings['WasmConnection'];
  };
  glue.initSync({ module });
  bindings = { WasmConnection: glue.WasmConnection, module };
});

const EMPTY: ProjectSqliteDatabase = { id: 'db:app:app.db', name: 'app', file: 'app.db', seedSqlPaths: [], hasBinary: true, initialBytes: null, walBytes: null, journalBytes: null };
let host: HTMLDivElement;
let root: Root;
let databases: ProjectSqliteDatabase[];
const createDatabase = vi.fn<(name: string) => Promise<ProjectSqliteDatabase>>();
const persistBytes = vi.fn((_db: ProjectSqliteDatabase, bytes: Uint8Array) => { databases = [{ ...EMPTY, initialBytes: bytes }]; show(); });

const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
const show = () => root.render(
  <SqliteDatabaseAdmin host={{ projectId: 'p1', databases, readTextFile: () => null, persistBytes, createDatabase }} />,
);
const press = async (name: string) => {
  act(() => [...host.querySelectorAll('button')].find((b) => b.textContent === name)!.click());
  await settle();
};
const field = (label: string) => host.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const open = SqliteSession.open.bind(SqliteSession);
  vi.spyOn(SqliteSession, 'open').mockImplementation((db, read, options) => open(db, read, { ...options, bindings }));
  databases = [];
  createDatabase.mockReset();
  persistBytes.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

it('is made with one button, and opens on a table filled in with its name chosen', async () => {
  createDatabase.mockImplementation(async () => { databases = [EMPTY]; show(); return EMPTY; });
  act(show);
  expect(host.textContent).not.toMatch(/SQLite|XDB|WASM/);
  await press('Add a database');
  expect(createDatabase).toHaveBeenCalledWith('app', expect.anything());

  expect(field('New table name').value).toBe('tasks');
  expect(document.activeElement).toBe(field('New table name'));
  expect([1, 2, 3, 4].map((n) => field(`Column ${n} name`).value)).toEqual(['id', 'title', 'status', 'done']);

  await press('Create table');
  const session = await SqliteSession.open(databases[0], () => null, {});
  try {
    expect(session.getTableStructure('tasks').columns.map((c) => [c.name, c.type, Boolean(c.notnull)])).toEqual([
      ['id', 'INTEGER', expect.anything()], ['title', 'TEXT', true], ['status', 'TEXT', false], ['done', 'INTEGER', true],
    ]);
  } finally { session.close(); }
  expect(document.activeElement?.textContent).toBe('Browse');

  // The one after it is a person's own.
  await press('New table');
  expect(field('New table name').value).toBe('');
  expect(document.activeElement).toBe(field('New table name'));
});

it('says why when it could not be made, and can be tried again', async () => {
  createDatabase.mockRejectedValue(new Error('The engine could not be loaded.'));
  act(show);
  await press('Add a database');
  expect(host.querySelector('[role=alert]')?.textContent).toBe('The engine could not be loaded.');
  expect([...host.querySelectorAll('button')].find((b) => b.textContent === 'Add a database')?.disabled).toBe(false);
});
