// @vitest-environment jsdom
/**
 * The database admin shows the database the project holds, also when it is
 * changed while the admin is still opening it.
 *
 * The first database opened in a page waits for the engine to load. One
 * changed in that time (Studio's agent adding rows, an undo) was not opened
 * again: the change was looked for only once a session was open, and the open
 * under way was of the old bytes. The old rows stayed on screen, and the next
 * edit made there was saved over the change.
 *
 * Runs against the real XDB SQLite engine from @softn/container's build.
 */
import fs from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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

let host: HTMLDivElement;
let root: Root;
const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

async function holding(...labels: string[]): Promise<ProjectSqliteDatabase> {
  const database: ProjectSqliteDatabase = { id: 'db:app:app.db', name: 'app', file: 'app.db', seedSqlPaths: ['s'], hasBinary: true, initialBytes: null, walBytes: null, journalBytes: null };
  const seed = `CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT); ${labels.map((l) => `INSERT INTO items (label) VALUES ('${l}');`).join(' ')}`;
  const session = await SqliteSession.open(database, () => seed, { bindings });
  try {
    return { ...database, seedSqlPaths: [], initialBytes: session.exportBytes() };
  } finally {
    session.close();
  }
}
const show = (database: ProjectSqliteDatabase) =>
  act(() =>
    root.render(
      <SqliteDatabaseAdmin
        host={{
          projectId: 'p1',
          databases: [database],
          readTextFile: () => null,
          persistBytes: () => {},
          createDatabase: async () => database,
          notify: { success: () => {}, info: () => {}, error: () => {} },
        }}
      />,
    ),
  );

describe('a database changed from outside', () => {
  it.each([
    ['while the engine is loading', false],
    ['once it is open', true],
  ])('is shown as it is now, changed %s', async (_when, settled) => {
    const before = await holding('first');
    const after = await holding('first', 'added by the agent');
    let arrive!: () => void;
    const loading = new Promise<void>((resolve) => { arrive = resolve; });
    const open = SqliteSession.open.bind(SqliteSession);
    const opened = vi.spyOn(SqliteSession, 'open').mockImplementation(async (db, read) => {
      await loading;
      return open(db, read, { bindings });
    });

    show(before);
    if (settled) {
      arrive();
      await settle();
      expect(host.textContent).toContain('first');
    }
    show(after);
    arrive();
    await settle();
    expect(host.textContent).toContain('added by the agent');
    // Once for each version, and not again for a render that changes nothing.
    show({ ...after });
    await settle();
    expect(opened).toHaveBeenCalledTimes(2);
  });
});
