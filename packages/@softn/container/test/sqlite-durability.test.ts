/**
 * What "saved" means: the database that was asked about, with what was committed in it, read
 * back after the page is gone. The real XDB engine; the storage is one that can be held back.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import * as path from 'node:path';
import { LocalBackendTransport, SqlitePersistenceError, type LocalBackendTransportOptions } from '../src/local-backend-transport';
import { BackendWorkerSession, type BackendToHostMsg, type HostToBackendMsg } from '../src/backend-runtime';
import type { DatabaseConfig, SqlitePersistenceStatus } from '../src/types';
import { XdbSqlManager, loadXdbWasm, type LoadedXdbBindings, type XdbSqlManagerOptions } from '../src/xdb-sql-bridge';
import { fakeSqliteIdb, type FakeSqliteIdb } from './fake-sqlite-idb';

const ENGINES = path.resolve(__dirname, '..', 'dist', 'runtime', 'engines');
const XDB_WASM = path.join(ENGINES, 'xdb-wasm.wasm');
const XDB_GLUE = path.join(ENGINES, 'xdb-wasm.glue.js');
const NOTES = 'CREATE TABLE notes(id INTEGER PRIMARY KEY, t TEXT)';

let idb: FakeSqliteIdb;
const transports: LocalBackendTransport[] = [];

function transport(databases: DatabaseConfig[], options: Partial<LocalBackendTransportOptions> = {}): LocalBackendTransport {
  const t = new LocalBackendTransport({
    appId: 'durability',
    storagePrefix: 'durability:',
    runtimeUrl: '/runtime/',
    persistStorage: true,
    isolation: 'inline',
    databases,
    textFiles: {},
    binaryFiles: {},
    xdbModule: XDB_WASM,
    xdbGlueUrl: XDB_GLUE,
    ...options,
  });
  transports.push(t);
  return t;
}

/** Statements against one database, by the name it is opened with. A SELECT answers its first column. */
async function sql(t: LocalBackendTransport, name: string): Promise<{ id: number; run: (text: string) => Promise<unknown[]> }> {
  await t.ready;
  const { id, error } = (await t.sqliteOp('open', [name])) as { id: number; error?: string };
  if (error) throw new Error(error);
  return {
    id,
    run: async (text) => {
      const answer = (await t.sqliteOp(/^SELECT/i.test(text) ? 'query' : 'execute', [id, text])) as { rows?: unknown[][]; error?: string };
      if (answer.error) throw new Error(answer.error);
      return (answer.rows ?? []).map((row) => row[0]);
    },
  };
}

async function manager(options: Partial<XdbSqlManagerOptions> = {}): Promise<{ sql: XdbSqlManager; bindings: LoadedXdbBindings }> {
  const bindings = options.bindings ?? (await loadXdbWasm({ explicitSource: XDB_WASM, glueUrl: XDB_GLUE }));
  return { sql: new XdbSqlManager({ databases: [], ...options, bindings }), bindings };
}

function rows(m: XdbSqlManager, name: string, text = 'SELECT t FROM notes ORDER BY id'): unknown[] {
  const opened = m.open(name);
  if ('error' in opened) throw new Error(opened.error);
  const answer = m.query(opened.id, text);
  if ('error' in answer) throw new Error(answer.error);
  return answer.rows.map((row) => row[0]);
}

function write(m: XdbSqlManager, name: string, text: string): void {
  const opened = m.open(name);
  if ('error' in opened) throw new Error(opened.error);
  const answer = m.execute(opened.id, text);
  if ('error' in answer) throw new Error(answer.error);
}

/** The image of a database with these notes in it, as an older SoftN kept it. */
async function kept(dbKey: string, notes: string[], revision = 1): Promise<Record<string, unknown>> {
  let bytes = new Uint8Array();
  const { sql: m } = await manager({
    databases: [{ name: dbKey, file: dbKey, seedSql: NOTES }],
    onPersist: (_key, image) => void (bytes = image.slice()),
  });
  for (const note of notes) write(m, dbKey, `INSERT INTO notes(t) VALUES ('${note}')`);
  m.preseedConfiguredDatabases();
  m.flushDirty();
  m.dispose();
  const checksum = createHash('sha256').update(bytes).digest('hex');
  return { format: 'softn-sqlite-v1', dbKey, revision, checksum, schemaVersion: 1, updatedAt: 1, tabId: 'an older visit', bytes };
}
const put = (record: Record<string, unknown>) => idb.disk.set(`durability:sqlite:${record.dbKey}`, record);
const onDisk = (dbKey: string) => idb.disk.get(`durability:sqlite:${dbKey}`) as { revision: number; checksum: string; bytes: Uint8Array } | undefined;
const until = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));

/** Close the app, as somebody does right after it said "saved". */
async function closed(t: LocalBackendTransport): Promise<void> {
  t.dispose();
  await until();
}

beforeEach(() => {
  idb = fakeSqliteIdb();
  vi.stubGlobal('indexedDB', idb.factory);
  localStorage.clear();
});

afterEach(async () => {
  vi.useRealTimers();
  idb.beforeCommit = null;
  for (const t of transports.splice(0)) t.dispose();
  await new Promise((resolve) => setTimeout(resolve, 20));
  vi.unstubAllGlobals();
});

describe('DB-01: one declaration is one database', () => {
  it('is the same one under its name and its default file', async () => {
    const { sql: m } = await manager({ databases: [{ name: 'app', engine: 'sqlite', seedSql: NOTES }] });
    m.preseedConfiguredDatabases();
    write(m, 'app', "INSERT INTO notes(t) VALUES ('by name')");
    write(m, 'app.db', "INSERT INTO notes(t) VALUES ('by file')");
    expect(rows(m, 'app')).toEqual(['by name', 'by file']);
    expect(rows(m, 'app.db')).toEqual(['by name', 'by file']);
    expect(m.flushDirty().map((saved) => saved.dbKey)).toEqual(['app.db']);
    m.dispose();
  });
});

describe('DB-01: every name of a declared database', () => {
  it.each([
    ['its name', { name: 'app' }, 'app', 'app.db'],
    ['its name in capitals', { name: 'app' }, 'APP', 'app.db'],
    ['a SQLite address', { name: 'app' }, 'sqlite://app.db?mode=rwc', 'app.db'],
    ['a short SQLite address', { name: 'app' }, 'sqlite:app', 'app.db'],
    ['a file address', { name: 'app' }, 'file:app.db', 'app.db'],
    ['the path it had on a server', { name: 'app' }, '/var/www/app.db', 'app.db'],
    ['a name that is a file already', { name: 'app.db' }, 'app.db', 'app.db'],
    ['a name with another ending', { name: 'notes.sqlite' }, 'notes.sqlite', 'notes.sqlite'],
    ['its name, with a file', { name: 'app', file: 'db/main.db' }, 'app', 'db/main.db'],
    ['its file', { name: 'app', file: 'db/main.db' }, 'db/main.db', 'db/main.db'],
    ['its file from the root', { name: 'app', file: '/db/main.db' }, './db/main.db', 'db/main.db'],
    ['a name in a folder', { name: 'data/app' }, 'data/app', 'data/app.db'],
  ])('opens the one that was seeded, by %s', async (_what, config, name, key) => {
    const { sql: m } = await manager({
      databases: [{ ...config, seedSql: `${NOTES}; INSERT INTO notes(t) VALUES ('seed')` }, { name: 'other', seedSql: NOTES }],
    });
    m.preseedConfiguredDatabases();
    expect(rows(m, name)).toEqual(['seed']);
    write(m, name, "INSERT INTO notes(t) VALUES ('more')");
    expect(rows(m, key)).toEqual(['seed', 'more']);
    expect(m.flushDirty().map((saved) => saved.dbKey).sort()).toEqual([key, 'other.db'].sort());
    m.dispose();
  });

  it('shares a transaction, the schema version and read-only views', async () => {
    const { sql: m } = await manager({ databases: [{ name: 'app', seedSql: NOTES, schemaVersion: 4 }] });
    m.preseedConfiguredDatabases();
    write(m, 'app', 'BEGIN');
    write(m, 'app.db', "INSERT INTO notes(t) VALUES ('undone')");
    write(m, 'app', 'ROLLBACK');
    expect(rows(m, 'app.db')).toEqual([]);
    expect(m.getMigrationStatus('app')).toEqual(m.getMigrationStatus('app.db'));
    expect(m.getMigrationStatus('app')).toMatchObject({ dbKey: 'app.db', currentVersion: 4 });
    const view = m.open('app', { readOnly: true }) as { id: number };
    write(m, 'app.db', "INSERT INTO notes(t) VALUES ('seen')");
    expect(m.query(view.id, 'SELECT t FROM notes')).toMatchObject({ rows: [['seen']] });
    expect(m.execute(view.id, 'DELETE FROM notes')).toMatchObject({ code: 8 });
    expect((m.open('app') as { id: number }).id).toBe((m.open('app.db') as { id: number }).id);
    expect(m.remove('app')).toMatchObject({ error: expect.stringMatching(/cannot remove/) });
    expect(m.copy('app', 'app.db')).toEqual({ bytes: expect.any(Number) });
    expect(m.copy('app', 'copy.db')).toEqual({ bytes: expect.any(Number) });
    expect(rows(m, 'copy.db')).toEqual(['seen']);
    m.dispose();
  });

  it('keeps apart databases whose files have the same name in different folders', async () => {
    const { sql: m } = await manager({
      databases: [{ name: 'main', file: 'data.db', seedSql: NOTES }, { name: 'old', file: 'archive/data.db', seedSql: NOTES }],
    });
    m.preseedConfiguredDatabases();
    write(m, 'data.db', "INSERT INTO notes(t) VALUES ('main')");
    write(m, 'archive/data.db', "INSERT INTO notes(t) VALUES ('old')");
    expect([rows(m, 'main'), rows(m, 'old')]).toEqual([['main'], ['old']]);
    m.dispose();
  });

  it('does not guess between two', async () => {
    const { sql: m } = await manager({
      databases: [{ name: 'data', file: 'a/one.db', seedSql: NOTES }, { name: 'data', file: 'b/two.db', seedSql: NOTES }],
    });
    m.preseedConfiguredDatabases();
    expect(m.open('data')).toMatchObject({ error: expect.stringMatching(/a\/one\.db, b\/two\.db/) });
    write(m, 'b/two.db', "INSERT INTO notes(t) VALUES ('two')");
    expect(rows(m, 'a/one.db')).toEqual([]);
    m.dispose();
  });

  it('is one database under two names that declare the same file', async () => {
    const { sql: m } = await manager({
      databases: [{ name: 'app', file: 'data.db', seedSql: NOTES }, { name: 'users', file: 'data.db' }, { name: 'logs', file: 'logs.db', seedSql: NOTES }],
    });
    m.preseedConfiguredDatabases();
    write(m, 'app', "INSERT INTO notes(t) VALUES ('one')");
    expect([rows(m, 'users'), rows(m, 'data.db'), rows(m, 'logs')]).toEqual([['one'], ['one'], []]);
    expect(m.remove('users')).toMatchObject({ error: expect.stringMatching(/cannot remove/) });
    m.dispose();
  });

  it('takes a path for the database with that file before one with that name', async () => {
    const { sql: m } = await manager({
      databases: [{ name: 'main', file: 'app.db', seedSql: NOTES }, { name: 'app', file: 'archive/x.db', seedSql: NOTES }],
    });
    m.preseedConfiguredDatabases();
    write(m, '/var/www/app.db', "INSERT INTO notes(t) VALUES ('main')");
    expect([rows(m, 'main'), rows(m, 'app')]).toEqual([['main'], []]);
    write(m, 'Archive/X.db', "INSERT INTO notes(t) VALUES ('in other letters')");
    expect([rows(m, 'main'), rows(m, 'app')]).toEqual([['main'], ['in other letters']]);
    m.dispose();
  });

  it('is the declared one, and not a file of the app with the same name in a folder', async () => {
    const { bytes } = (await kept('x.db', ['of the app'])) as { bytes: Uint8Array };
    const { sql: m } = await manager({ databases: [{ name: 'app', file: 'app.db', seedSql: NOTES }], textFiles: {}, binaryFiles: { 'data/app.db': bytes } });
    m.preseedConfiguredDatabases();
    write(m, 'app', "INSERT INTO notes(t) VALUES ('mine')");
    expect(rows(m, 'data/app.db')).toEqual(['mine']);
    m.dispose();
  });
});

describe('DB-01: databases that were saved before', () => {
  const app: DatabaseConfig[] = [{ name: 'app', engine: 'sqlite', seedSql: `${NOTES}; INSERT INTO notes(t) VALUES ('seed')` }];
  const notes = async (t: LocalBackendTransport, name: string) => (await sql(t, name)).run('SELECT t FROM notes ORDER BY id');

  it('goes on with the one name it was saved under, where that is', async () => {
    const before = await kept('app', ['mine'], 7);
    put(before);
    const t = transport(app);
    expect(await notes(t, 'app')).toEqual(['mine']);
    expect(await notes(t, 'app.db')).toEqual(['mine']);
    expect(await t.flushAndAck({ dbKey: 'app.db' })).toMatchObject({ dbKey: 'app', state: 'saved', revision: 7 });
    expect(onDisk('app')).toEqual(before);
    await (await sql(t, 'app.db')).run("INSERT INTO notes(t) VALUES ('later')");
    expect(await t.flushAndAck()).toMatchObject({ dbKey: 'app', revision: 8 });
    await closed(t);
    // No second copy, which would need as much room again and be the older one from then on.
    expect([...idb.disk.keys()]).toEqual(['durability:sqlite:app']);
    expect(await notes(transport(app), 'app.db')).toEqual(['mine', 'later']);
  });

  it('leaves the app\'s other tabs alone when it is opened for the first time after an update', async () => {
    put(await kept('app', ['mine'], 7));
    const [one, two] = [transport(app), transport(app)];
    await Promise.all([one.ready, two.ready]);
    expect([await one.flushAndAck(), await two.flushAndAck()]).toMatchObject([{ state: 'saved', revision: 7 }, { state: 'saved', revision: 7 }]);
  });

  it('opens the one it was saved under when that is the one it has now', async () => {
    put(await kept('app.db', ['mine'], 3));
    const t = transport(app);
    expect([await notes(t, 'app'), await notes(t, 'app.db')]).toEqual([['mine'], ['mine']]);
    expect((await t.flushAndAck()).revision).toBe(3);
  });

  it('finds one that was only ever opened by a path with .db after its name', async () => {
    put(await kept('app.db.db', ['mine'], 4));
    const t = transport([{ ...app[0], name: 'app.db' }]);
    expect([await notes(t, 'app.db'), await notes(t, 'app.db.db')]).toEqual([['mine'], ['mine']]);
    expect(await t.listDatabaseVersions()).toMatchObject([{ dbKey: 'app.db.db', current: true }]);
  });

  it.each([['a file', 'data/app.db'], ['the file it had without saying so', 'app.db']])('goes on when a version of the app declares %s for it', async (_what, file) => {
    const first = transport(app);
    await (await sql(first, 'app')).run("INSERT INTO notes(t) VALUES ('mine')");
    await first.flushAndAck();
    await closed(first);
    const t = transport([{ ...app[0], file }]);
    expect([await notes(t, 'app'), await notes(t, file)]).toEqual([['seed', 'mine'], ['seed', 'mine']]);
    // And back to the version before.
    await (await sql(t, 'app')).run("INSERT INTO notes(t) VALUES ('more')");
    await closed(t);
    expect(await notes(transport(app), 'app')).toEqual(['seed', 'mine', 'more']);
  });

  it('takes two that are the same for one', async () => {
    put(await kept('app', ['mine'], 2));
    put(await kept('app.db', ['mine'], 1));
    const t = transport(app);
    await (await sql(t, 'app')).run("INSERT INTO notes(t) VALUES ('more')");
    expect(await notes(t, 'app.db')).toEqual(['mine', 'more']);
    await t.flushAndAck();
    await closed(t);
    const next = transport(app);
    expect(await notes(next, 'app')).toEqual(['mine', 'more']);
    expect((await next.listDatabaseVersions()).map(({ dbKey, current, setAside }) => [dbKey, current, setAside])).toEqual([
      ['app.db', true, false],
      ['app', false, true],
    ]);
  });

  it('compares what is in them, not what was noted beside them', async () => {
    const seeds = await kept('app.db', ['seed']);
    const mine = await kept('app', ['mine']);
    for (const { dbKey, bytes } of [seeds, mine]) {
      localStorage.setItem(`durability:sqlite:${dbKey}`, Buffer.from(bytes as Uint8Array).toString('base64'));
      localStorage.setItem(`durability:sqlite-meta:${dbKey}`, JSON.stringify({ revision: 1, checksum: seeds.checksum, schemaVersion: 1, tabId: 'an older visit' }));
    }
    expect(await notes(transport(app, { storage: localStorage }), 'app')).toEqual(['mine']);
  });

  it('keeps two that differ as they were, and says so', async () => {
    const byFile = await kept('app.db', ['other'], 9);
    put(await kept('app', ['mine'], 5));
    put(byFile);
    const said: string[] = [];
    const t = transport(app, { onConsole: (_level, text) => void said.push(text) });
    expect([await notes(t, 'app'), await notes(t, 'app.db')]).toEqual([['mine'], ['other']]);
    expect(said.filter((text) => /saved more than once/.test(text))).toHaveLength(1);
    expect(t.undecidedDatabases).toEqual(['app']);
    // Neither is written over by the other, whatever is changed in them.
    await (await sql(t, 'app')).run("INSERT INTO notes(t) VALUES ('more')");
    expect(await t.flushAndAck({ dbKey: 'app' })).toMatchObject({ dbKey: 'app', revision: 6 });
    expect(onDisk('app.db')).toEqual(byFile);
    expect((await t.listDatabaseVersions()).map(({ dbKey, current, setAside, revision }) => [dbKey, current, setAside, revision])).toEqual([
      ['app', true, false, 6],
      ['app.db', true, false, 9],
    ]);
    expect(await t.exportDatabaseVersion('app', 'app.db')).toEqual(byFile.bytes);
    await expect(t.exportDatabaseVersion('app', 'nothing.db')).rejects.toThrow(/no copy/);
    await expect(t.recoverDatabase('app', 'nothing.db')).rejects.toThrow(/no copy/);
  });

  it.each([
    ['Notes', 'notes.db', ['Notes', 'Notes.db']],
    ['app', 'APP.DB', ['app', 'app.db']],
    ['app', '/srv/App.db', ['app', 'app.db']],
  ])('opens the one of the name %s, by %s', async (name, opened, [byName, byFile]) => {
    put(await kept(byName, ['mine'], 5));
    put(await kept(byFile, ['seed'], 1));
    expect(await notes(transport([{ ...app[0], name }]), opened)).toEqual(['mine']);
  });

  it('says when the file a version of the app declares has other data than its name had', async () => {
    put(await kept('app', ['mine'], 7));
    put(await kept('app.db', ['seed'], 1));
    const said: string[] = [];
    const t = transport([{ ...app[0], file: 'app.db' }], { onConsole: (_level, text) => void said.push(text) });
    expect([await notes(t, 'app'), await notes(t, 'app.db')]).toEqual([['seed'], ['seed']]);
    expect(said.filter((text) => /"app" is kept as it is/.test(text))).toHaveLength(1);
    await t.recoverDatabase('app', 'app');
    await closed(t);
    expect(await notes(transport([{ ...app[0], file: 'app.db' }]), 'app.db')).toEqual(['mine']);
  });

  it('keeps two apart when what was noted beside one of them is out of date', async () => {
    const older = await kept('app', ['mine'], 1);
    put({ ...(await kept('app', ['mine', 'later'], 2)), checksum: older.checksum });
    put({ ...(await kept('app.db', ['mine', 'more'], 2)), supersedes: { app: older.checksum } });
    const t = transport(app);
    expect([await notes(t, 'app'), await notes(t, 'app.db')]).toEqual([['mine', 'later'], ['mine', 'more']]);
  });

  it('keeps two apart again when an older SoftN has changed the one it left', async () => {
    put(await kept('app', ['mine'], 1));
    put(await kept('app.db', ['mine'], 1));
    const t = transport(app);
    await (await sql(t, 'app')).run("INSERT INTO notes(t) VALUES ('more')");
    await t.flushAndAck();
    await closed(t);
    put(await kept('app', ['mine', 'from the older one'], 2));
    const next = transport(app);
    expect([await notes(next, 'app'), await notes(next, 'app.db')]).toEqual([['mine', 'from the older one'], ['mine', 'more']]);
  });

  it('does not count a copy no name opens in the space the app may use', async () => {
    put(await kept('app', ['mine'], 1));
    put(await kept('app.db', ['mine'], 1));
    const t = transport(app, { maxTotalSqliteBytes: 12288, maxPersistedSqliteDbs: 1 });
    await (await sql(t, 'app')).run("INSERT INTO notes(t) VALUES ('more')");
    expect(await t.flushAndAck()).toMatchObject({ dbKey: 'app.db', state: 'saved' });
    expect(Object.keys(t.getPersistenceStatus() as object)).toEqual(['app.db']);
  });

  it('goes on with it in Web Storage that has no room for another', async () => {
    const { bytes, checksum } = await kept('app', ['mine'], 7);
    const image = Buffer.from(bytes as Uint8Array).toString('base64');
    const storage = new SmallStorage(Math.floor(image.length * 1.8));
    storage.setItem('durability:sqlite:app', image);
    storage.setItem('durability:sqlite-meta:app', JSON.stringify({ revision: 7, checksum, schemaVersion: 1, tabId: 'an older visit' }));
    const t = transport(app, { storage });
    await (await sql(t, 'app')).run("INSERT INTO notes(t) VALUES ('later')");
    expect(await t.flushAndAck()).toMatchObject({ state: 'saved', revision: 8 });
    await closed(t);
    const next = transport(app, { storage });
    expect([await notes(next, 'app'), await notes(next, 'app.db')]).toEqual([['mine', 'later'], ['mine', 'later']]);
  });
});

/** Web Storage that is full, or refuses some keys. */
class SmallStorage implements Storage {
  private readonly kept = new Map<string, string>();
  refuses: (key: string) => boolean = () => false;
  constructor(private readonly room: number) {}
  get length() { return this.kept.size; }
  key(at: number) { return [...this.kept.keys()][at] ?? null; }
  getItem(key: string) { return this.kept.get(key) ?? null; }
  removeItem(key: string) { this.kept.delete(key); }
  clear() { this.kept.clear(); }
  setItem(key: string, value: string) {
    let used = key.length + value.length;
    for (const [other, text] of this.kept) if (other !== key) used += other.length + text.length;
    if (used > this.room || this.refuses(key)) throw Object.assign(new Error('The quota has been exceeded'), { name: 'QuotaExceededError' });
    this.kept.set(key, value);
  }
}

describe('DB-01: choosing one of the copies of a database', () => {
  const app: DatabaseConfig[] = [{ name: 'app', engine: 'sqlite', seedSql: `${NOTES}; INSERT INTO notes(t) VALUES ('seed')` }];
  const notes = async (t: LocalBackendTransport, name = 'app') => (await sql(t, name)).run('SELECT t FROM notes ORDER BY id');
  const add = async (t: LocalBackendTransport, name: string, note: string) => void (await (await sql(t, name)).run(`INSERT INTO notes(t) VALUES ('${note}')`));
  beforeEach(async () => {
    put(await kept('app', ['mine'], 5));
    put(await kept('app.db', ['other'], 9));
  });

  it.each([['app', 'app.db', ['mine', 'more'], ['other']], ['app.db', 'app', ['other'], ['mine', 'more']]])(
    'opens %s by every name from the next time on, and has %s still', async (chosen, left, there, here) => {
      const t = transport(app);
      await add(t, 'app', 'more');
      await t.recoverDatabase('app', chosen);
      await closed(t);
      const said: string[] = [];
      const next = transport(app, { onConsole: (_level, text) => void said.push(text) });
      expect([await notes(next), await notes(next, 'app.db')]).toEqual([there, there]);
      expect([said, next.undecidedDatabases]).toEqual([[], []]);
      const versions = await next.listDatabaseVersions();
      expect(versions.map(({ dbKey, current, setAside }) => [dbKey, current, setAside])).toEqual([[chosen, true, false], [left, false, true]]);
      // It goes on being the one, and the other can still be chosen.
      await add(next, 'app', 'since');
      await next.flushAndAck();
      await closed(next);
      const third = transport(app);
      expect(await notes(third)).toEqual([...there, 'since']);
      await third.recoverDatabase('app', left);
      await closed(third);
      const last = transport(app);
      expect([await notes(last), await notes(last, 'app.db')]).toEqual([here, here]);
    });

  it.each(['app', 'app.db'])('is not undone by what is still written in %s, here or in another tab', async (name) => {
    for (const chosen of ['app', 'app.db']) {
      const [t, other] = [transport(app), transport(app)];
      await Promise.all([notes(t, name), notes(other, name)]);
      await t.recoverDatabase('app', chosen);
      const there = (onDisk(chosen)!).checksum;
      for (const open of [t, other]) {
        await add(open, name, 'too late');
        await expect(open.flushAndAck({ dbKey: name })).rejects.toMatchObject({ code: 'revision-conflict' });
        await closed(open);
      }
      expect(onDisk(chosen)!.checksum).toBe(there);
      const next = transport(app);
      expect(await notes(next)).toEqual(await notes(next, 'app.db'));
      await closed(next);
    }
  });

  it('does not lose what another tab saves while it is done', async () => {
    const [t, other] = [transport(app), transport(app)];
    await Promise.all([t.ready, notes(other, 'app.db')]);
    await add(other, 'app.db', 'theirs');
    const [, saved] = await Promise.all([t.recoverDatabase('app', 'app'), other.flushAndAck({ dbKey: 'app.db' }).then(() => true, () => false)]);
    const left = Buffer.from(await t.exportDatabaseVersion('app', 'app.db')).includes('theirs');
    // Saved, and in the copy that is kept; or told that it was not.
    expect(left).toBe(saved);
  });

  it('saves what was changed first, and does not choose when that cannot be', async () => {
    const t = transport(app);
    await add(t, 'app', 'more');
    idb.beforeCommit = () => { throw new Error('the disk is full'); };
    await expect(t.recoverDatabase('app', 'app.db')).rejects.toThrow(/Not saved: app: the disk is full/);
    idb.beforeCommit = (keys) => { if (keys.length < 2) throw new Error('the disk is full'); };
    await t.recoverDatabase('app', 'app.db', { leaveUnsaved: true });
    idb.beforeCommit = null;
    expect(onDisk('app')).toMatchObject({ revision: 6 });
  });

  it('says of each whether it is as it was saved', async () => {
    const bytes = onDisk('app')!.bytes.slice();
    bytes[bytes.length - 1] ^= 1;
    put({ ...onDisk('app')!, dbKey: 'app', bytes });
    expect((await transport(app).listDatabaseVersions()).map(({ dbKey, sound }) => [dbKey, sound])).toEqual([['app', false], ['app.db', true]]);
  });

  it('chooses none when it is cut off', async () => {
    const before = new Map(idb.disk);
    const t = transport(app);
    await t.ready;
    idb.beforeCommit = () => { throw new Error('the browser was closed'); };
    await expect(t.recoverDatabase('app', 'app.db')).rejects.toThrow(/closed/);
    expect(idb.disk).toEqual(before);
  });

  it('does not wait for the app\'s other databases', async () => {
    const big = { name: 'cache', file: 'cache.db', seedSql: `${NOTES}; INSERT INTO notes(t) VALUES (hex(zeroblob(20000)))` };
    const t = transport([...app, big], { maxSingleSqliteBytes: 16384 });
    await t.ready;
    await expect(t.flushAndAck()).rejects.toMatchObject({ code: 'quota-exceeded' });
    await t.recoverDatabase('app', 'app.db');
  });

  it('is as good in Web Storage, full as it is, and leaves all that is known of the other', async () => {
    const small = new SmallStorage(1e9);
    for (const [name, revision] of [['app', 5], ['app.db', 9]] as const) {
      const { bytes, checksum } = onDisk(name)!;
      small.setItem(`durability:sqlite:${name}`, Buffer.from(bytes).toString('base64'));
      small.setItem(`durability:sqlite-meta:${name}`, JSON.stringify({ revision, checksum, schemaVersion: 4, updatedAt: 1000 + revision, tabId: 'an older visit' }));
    }
    const t = transport(app, { storage: small });
    await t.ready;
    small.refuses = (key) => key.startsWith('durability:sqlite:');
    await t.recoverDatabase('app', 'app.db');
    await closed(t);
    small.refuses = () => false;
    const next = transport(app, { storage: small });
    expect(await notes(next)).toEqual(['other']);
    expect(JSON.parse(small.getItem('durability:sqlite-meta:app')!)).toMatchObject({ schemaVersion: 4, updatedAt: 1005 });
    // Refused half way: as it was.
    const before = [small.getItem('durability:sqlite-meta:app.db'), small.getItem('durability:sqlite-meta:app')];
    for (const name of ['app', 'app.db']) {
      small.refuses = (key) => key === `durability:sqlite-meta:${name}`;
      await expect(next.recoverDatabase('app', 'app')).rejects.toThrow(/quota/);
      expect([small.getItem('durability:sqlite-meta:app.db'), small.getItem('durability:sqlite-meta:app')]).toEqual(before);
    }
  });
});

describe('DB-02: a save by name is a save', () => {
  it('writes what was committed before it answers', async () => {
    const t = transport([{ name: 'app', engine: 'sqlite', file: 'db/app.db', persist: true, seedSql: NOTES }]);
    const db = await sql(t, 'db/app.db');
    await t.flushAndAck();
    // The save that comes by itself a moment later would hide what this one does.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await db.run("INSERT INTO notes(t) VALUES ('kept')");
    const saved = await t.flushAndAck({ dbKey: 'app' });
    expect(saved).toMatchObject({ dbKey: 'db/app.db', state: 'saved', revision: 2 });
    expect((idb.disk.get('durability:sqlite:db/app.db') as { revision: number }).revision).toBe(2);
  });
});

describe('DB-02: what a save that is asked for answers', () => {
  const app: DatabaseConfig[] = [{ name: 'app', engine: 'sqlite', file: 'db/app.db', persist: true, seedSql: NOTES }];

  /** An app with its seeds saved, in which nothing is saved by itself any more. */
  async function settled(databases = app, options: Partial<LocalBackendTransportOptions> = {}) {
    const t = transport(databases, options);
    const db = await sql(t, databases[0].file ?? databases[0].name);
    await t.flushAndAck();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    return { t, db };
  }

  it('is the same by its name, its file and its handle, and is there when the app is opened again', async () => {
    const { t, db } = await settled();
    await db.run("INSERT INTO notes(t) VALUES ('kept')");
    const byHandle = await t.flushAndAck({ handleId: db.id });
    expect(byHandle).toMatchObject({ dbKey: 'db/app.db', state: 'saved', revision: 2 });
    const { checksum } = onDisk('db/app.db')!;
    expect(byHandle.checksum).toBe(checksum);
    // Nothing has changed since: the same answer, and nothing is written for it.
    idb.beforeCommit = () => { throw new Error('nothing was to be written'); };
    expect(await t.flushAndAck({ dbKey: 'app' })).toEqual(byHandle);
    expect(await t.flushAndAck({ dbKey: 'db/app.db' })).toEqual(byHandle);
    expect(await t.flushAndAck()).toEqual(byHandle);
    expect(t.getPersistenceStatus('app')).toEqual(byHandle);
    vi.useRealTimers();
    await closed(t);
    expect(await (await sql(transport(app), 'app')).run('SELECT t FROM notes')).toEqual(['kept']);
  });

  it('waits for the storage, and rejects when that gives up', async () => {
    const { t, db } = await settled();
    await db.run("INSERT INTO notes(t) VALUES ('kept')");
    let commit = () => {};
    idb.beforeCommit = () => new Promise<void>((resolve) => { commit = resolve; });
    let answer = 'waiting';
    const save = t.flushAndAck({ dbKey: 'app' }).then(() => { answer = 'saved'; });
    vi.useRealTimers();
    await until(30);
    expect([answer, onDisk('db/app.db')!.revision]).toEqual(['waiting', 1]);
    commit();
    await save;
    expect([answer, onDisk('db/app.db')!.revision]).toEqual(['saved', 2]);

    idb.beforeCommit = () => { throw Object.assign(new Error('no room'), { name: 'QuotaExceededError' }); };
    await db.run("INSERT INTO notes(t) VALUES ('too much')");
    await expect(t.flushAndAck({ dbKey: 'app' })).rejects.toMatchObject({
      name: 'SqlitePersistenceError', state: 'storage-limit-reached', code: 'quota-exceeded', dbKeys: ['db/app.db'],
    });
    expect(onDisk('db/app.db')!.revision).toBe(2);
    // A browser can say so of the write itself, while the transaction has no error yet.
    idb.refusePut = Object.assign(new Error('no room'), { name: 'QuotaExceededError' });
    idb.beforeCommit = null;
    await db.run("INSERT INTO notes(t) VALUES ('still')");
    await expect(t.flushAndAck({ dbKey: 'app' })).rejects.toMatchObject({ state: 'storage-limit-reached', code: 'quota-exceeded' });
    idb.refusePut = null;
    await t.flushAndAck({ dbKey: 'app' });
    expect(onDisk('db/app.db')!.revision).toBeGreaterThan(2);
  });

  it('refuses what is no database, and never saves all of them for it', async () => {
    const { t, db } = await settled();
    await db.run("INSERT INTO notes(t) VALUES ('kept')");
    const other = transport([...app, { name: 'orders', file: 'orders.db', seedSql: NOTES }], { storagePrefix: 'other:' });
    await other.ready;
    for (const dbKey of ['nothing.db', '', ':memory:']) await expect(other.flushAndAck({ dbKey })).rejects.toThrow(/no SQLite database/);
    for (const handleId of [999, Number.NaN]) await expect(t.flushAndAck({ handleId })).rejects.toThrow(/closed or was never open/);
    await expect(t.flushAndAck({})).rejects.toThrow(/name or the handle/);
    const { id } = (await t.sqliteOp('create', [{ temporary: true }])) as { id: number };
    await t.sqliteOp('dispose', [id]);
    await expect(t.flushAndAck({ handleId: id })).rejects.toThrow(/closed/);
  });

  it('is no save in another place when the storage cannot be opened again', async () => {
    const { t, db } = await settled();
    await db.run("INSERT INTO notes(t) VALUES ('kept')");
    idb.shut(true);
    await expect(t.flushAndAck({ dbKey: 'app' })).rejects.toMatchObject({ code: 'io-error' });
    expect(localStorage.length).toBe(0);
    idb.shut(false);
    expect(await t.flushAndAck({ dbKey: 'app' })).toMatchObject({ state: 'saved', revision: onDisk('db/app.db')!.revision });
  });

  it('says of a database with nothing in it, one that is temporary and one that is not kept what they are', async () => {
    const { t } = await settled([{ name: 'empty', file: 'empty.db' }, { name: 'cache', file: 'cache.db', persist: false, seedSql: NOTES }]);
    expect(await t.flushAndAck({ dbKey: 'empty' })).toEqual({ dbKey: 'empty.db', state: 'saved', revision: 0, byteLength: 0 });
    expect(await t.flushAndAck({ dbKey: 'cache' })).toMatchObject({ dbKey: 'cache.db', temporary: true });
    const { id } = (await t.sqliteOp('create', [{ temporary: true }])) as { id: number };
    expect(await t.flushAndAck({ handleId: id })).toMatchObject({ temporary: true, revision: 0 });
    const preview = transport(app, { persistStorage: false, storagePrefix: 'preview:' });
    expect(await preview.flushAndAck({ dbKey: 'app' })).toMatchObject({ dbKey: 'db/app.db', temporary: true, revision: 0 });
    await expect(preview.flushAndAck({ dbKey: 'nothing' })).resolves.toMatchObject({ dbKey: 'db/app.db' });
    expect(idb.disk.size).toBe(0);
  });

  it('does not commit a transaction for it, and does not say that it is saved', async () => {
    const { t, db } = await settled();
    await db.run('BEGIN');
    await db.run("INSERT INTO notes(t) VALUES ('not yet')");
    vi.useRealTimers();
    await expect(t.flushAndAck({ dbKey: 'app' })).rejects.toMatchObject({ code: 'transaction-open', dbKeys: ['db/app.db'] });
    await expect(t.flushAndAck()).rejects.toMatchObject({ code: 'transaction-open' });
    expect(onDisk('db/app.db')!.revision).toBe(1);
    await db.run('ROLLBACK');
    await t.flushAndAck();
    expect(await db.run('SELECT t FROM notes')).toEqual([]);
  });

  it('waits a moment for a transaction that ends', async () => {
    const { t, db } = await settled();
    vi.useRealTimers();
    await db.run('BEGIN');
    await db.run("INSERT INTO notes(t) VALUES ('kept')");
    const save = t.flushAndAck({ dbKey: 'app' });
    await until(60);
    await db.run('COMMIT');
    expect(await save).toMatchObject({ state: 'saved', revision: 2 });
    await closed(t);
    expect(await (await sql(transport(app), 'app')).run('SELECT t FROM notes')).toEqual(['kept']);
  });
});

describe('DB-03: a snapshot that fails leaves the database unsaved', () => {
  const app: DatabaseConfig[] = [{ name: 'app', engine: 'sqlite', file: 'app.db', persist: true, seedSql: NOTES }];
  type Broken = { inlineSession: { sqlManager: { byKey: Map<string, { conn: { export_bytes(): Uint8Array } }> } } };

  it.each(['an image cannot be made', 'the storage gives up'])('saves it when it is asked again, without another change (%s)', async (what) => {
    const events: SqlitePersistenceStatus[] = [];
    const t = transport(app, { onPersistenceChange: (s) => void events.push(s) });
    const db = await sql(t, 'app');
    await t.flushAndAck();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { conn } = (t as unknown as Broken).inlineSession.sqlManager.byKey.get('app.db')!;
    const exports = conn.export_bytes;
    if (what === 'an image cannot be made') conn.export_bytes = () => { throw new Error('out of memory'); };
    else idb.beforeCommit = () => { throw new Error('out of memory'); };
    await db.run("INSERT INTO notes(t) VALUES ('once')");
    for (let i = 0; i < 2; i++) {
      await expect(t.flushAndAck({ dbKey: 'app' })).rejects.toMatchObject({ message: expect.stringMatching(/app\.db.*out of memory/), dbKeys: ['app.db'] });
      expect(t.getPersistenceStatus('app')).toMatchObject({ state: 'unsaved-changes', revision: 1 });
    }
    expect(events[events.length - 1]).toEqual(t.getPersistenceStatus('app'));
    conn.export_bytes = exports;
    idb.beforeCommit = null;
    const saved = await t.flushAndAck({ dbKey: 'app' });
    expect(saved.state).toBe('saved');
    expect(saved.revision).toBe(onDisk('app.db')!.revision);
    vi.useRealTimers();
    await closed(t);
    expect(await (await sql(transport(app), 'app')).run('SELECT t FROM notes')).toEqual(['once']);
  });

  it('saves it when the app is closed, when it was not kept before', async () => {
    const t = transport(app);
    const db = await sql(t, 'app');
    await t.flushAndAck();
    idb.beforeCommit = () => { throw new Error('not now'); };
    await db.run("INSERT INTO notes(t) VALUES ('once')");
    await expect(t.flushAndAck()).rejects.toThrow(/not now/);
    idb.beforeCommit = null;
    await closed(t);
    expect(await (await sql(transport(app), 'app')).run('SELECT t FROM notes')).toEqual(['once']);
  });

  it('saves it when the page goes out of sight, when it was not kept before', async () => {
    const t = transport([{ name: 'app', file: 'app.db', seedSql: NOTES }]);
    const db = await sql(t, 'app');
    await t.flushAndAck();
    idb.beforeCommit = () => { throw new Error('the disk said no'); };
    await db.run("INSERT INTO notes(t) VALUES ('mine')");
    await until(320);
    expect((t.getPersistenceStatus('app') as SqlitePersistenceStatus).state).toBe('unsaved-changes');
    idb.beforeCommit = null;
    // What the page sends as it is hidden; it may never run again.
    t.flush();
    await until(30);
    expect(Buffer.from(onDisk('app.db')!.bytes).includes('mine')).toBe(true);
  });

  it('keeps what it was, with the reason, when it cannot be handed over', async () => {
    const failures: unknown[] = [];
    let refuse = false;
    const { sql: m } = await manager({
      databases: app,
      onPersist: () => { if (refuse) throw new Error('the host is gone'); },
      onFlushFailure: (failure) => void failures.push(failure),
    });
    write(m, 'app', "INSERT INTO notes(t) VALUES ('once')");
    expect(m.flushDirty()[0].meta.revision).toBe(1);
    write(m, 'app', "INSERT INTO notes(t) VALUES ('twice')");
    refuse = true;
    expect(m.flushDirty()).toEqual([]);
    expect(m.flush('app')).toMatchObject({ flushed: [], failures: [{ dbKey: 'app.db', stage: 'hand-over' }] });
    expect(failures).toHaveLength(2);
    expect(failures[0]).toEqual({ dbKey: 'app.db', stage: 'hand-over', error: expect.stringMatching(/the host is gone/) });
    refuse = false;
    expect(m.flushDirty()[0].meta.revision).toBe(2);
    m.dispose();
  });

  it('keeps the change to save again when the settings cannot be read', async () => {
    const saved: string[] = [];
    const { sql: m, bindings } = await manager();
    const Real = bindings.WasmConnection;
    let broken = false;
    const Breaking = function (...args: ConstructorParameters<typeof Real>) {
      const conn = new Real(...args);
      const execute = conn.execute_json.bind(conn);
      conn.execute_json = (text: string, params: string | null) => {
        if (broken && /^PRAGMA (foreign_keys|recursive_triggers|query_only)$/.test(text)) throw new Error('settings cannot be read');
        return execute(text, params);
      };
      return conn;
    } as unknown as typeof Real;
    m.dispose();
    const { sql: n } = await manager({
      bindings: { ...bindings, WasmConnection: Breaking },
      databases: [{ name: 'app', engine: 'sqlite', file: 'app.db', seedSql: NOTES }],
      onPersist: (key) => void saved.push(key),
    });
    write(n, 'app.db', "INSERT INTO notes(t) VALUES ('kept')");
    broken = true;
    n.flushDirty();
    expect(saved).toEqual([]);
    broken = false;
    expect(n.flushDirty().map((s) => s.dbKey)).toEqual(['app.db']);
    n.dispose();
  });
});

describe('DB-04: saving all of them answers for each', () => {
  const both: DatabaseConfig[] = [
    { name: 'inventory', engine: 'sqlite', file: 'inventory.db', persist: true, seedSql: NOTES },
    { name: 'orders', engine: 'sqlite', file: 'orders.db', persist: true, seedSql: NOTES },
  ];

  it('does not pass over a database whose last save failed', async () => {
    const t = transport(both);
    const inventory = await sql(t, 'inventory.db');
    const orders = await sql(t, 'orders.db');
    await t.flushAndAck();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    idb.beforeCommit = (keys) => {
      if (keys.some((key) => key.includes('inventory'))) throw new Error('the disk said no');
    };
    await inventory.run("INSERT INTO notes(t) VALUES ('one')");
    await expect(t.flushAndAck({ dbKey: 'inventory.db' })).rejects.toThrow(/the disk said no/);
    await orders.run("INSERT INTO notes(t) VALUES ('two')");
    await expect(t.flushAndAck()).rejects.toThrow(/inventory/);
    // What was asked for by its name is kept, whatever the others are.
    await orders.run("INSERT INTO notes(t) VALUES ('three')");
    expect(await t.flushAndAck({ dbKey: 'orders' })).toMatchObject({ dbKey: 'orders.db', state: 'saved' });
    await expect(t.flushAndAck()).rejects.toMatchObject({ dbKeys: ['inventory.db'] });
    idb.beforeCommit = null;
    expect((await t.flushAndAck()).state).toBe('saved');
    vi.useRealTimers();
    await closed(t);
    const next = transport(both);
    expect(await (await sql(next, 'inventory')).run('SELECT t FROM notes')).toEqual(['one']);
    expect(await (await sql(next, 'orders')).run('SELECT t FROM notes')).toEqual(['two', 'three']);
  });

  it.each([['inventory', 'orders'], ['orders', 'inventory']])('waits for both, when %s ends before %s', async (first, second) => {
    const t = transport(both);
    const inventory = await sql(t, 'inventory.db');
    const orders = await sql(t, 'orders.db');
    await t.flushAndAck();
    const commits = new Map<string, () => void>();
    idb.beforeCommit = ([key]) => new Promise<void>((resolve) => void commits.set(key.replace(/.*:|\.db$/g, ''), resolve));
    await inventory.run("INSERT INTO notes(t) VALUES ('one')");
    const own = t.flushAndAck({ dbKey: 'inventory' });
    await orders.run("INSERT INTO notes(t) VALUES ('two')");
    let ended = false;
    const all = t.flushAndAck().then((status) => { ended = true; return status; });
    await until(30);
    commits.get(first)!();
    await until(30);
    expect(ended).toBe(false);
    commits.get(second)!();
    expect((await all).state).toBe('saved');
    expect((await own).dbKey).toBe('inventory.db');
  });

  it('names each that is not saved', async () => {
    const t = transport(both);
    await sql(t, 'inventory.db');
    idb.beforeCommit = () => { throw new Error('no'); };
    await expect(t.flushAndAck()).rejects.toMatchObject({ dbKeys: ['inventory.db', 'orders.db'] });
  });

  it('ends, with an app that goes on writing', async () => {
    const t = transport(both);
    const orders = await sql(t, 'orders.db');
    await t.flushAndAck();
    let commits = 0;
    let going = true;
    idb.beforeCommit = async () => {
      commits++;
      await until(5);
      // Each write is followed by another change before it has ended.
      if (going) void orders.run(`INSERT INTO notes(t) VALUES ('${commits}')`).then(() => t.flush());
    };
    try {
      await orders.run("INSERT INTO notes(t) VALUES ('asked')");
      expect((await t.flushAndAck()).state).toBe('saved');
      expect(commits).toBeLessThan(4);
    } finally {
      going = false;
    }
  });
});

describe('DB-05: the newest save is the one that counts', () => {
  it('stays failed when an older write finishes after it', async () => {
    const events: string[] = [];
    const t = transport([], { maxSingleSqliteBytes: 8192, onPersistenceChange: (s) => void events.push(s.state) });
    await t.ready;
    let commit = () => {};
    idb.beforeCommit = () => new Promise<void>((resolve) => { commit = resolve; });
    const persist = (size: number, revision: number) =>
      (t as unknown as { handleBackendMessage(msg: BackendToHostMsg): void }).handleBackendMessage({
        type: 'sqlite-persist',
        dbKey: 'app.db',
        bytes: new Uint8Array(size),
        meta: { revision, checksum: `image-${size}`, schemaVersion: 1 },
      });
    persist(4096, 1);
    await new Promise((resolve) => setTimeout(resolve, 10));
    persist(12288, 2);
    expect(events).toEqual(['saving', 'storage-limit-reached']);
    commit();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect((t.getPersistenceStatus('app.db') as SqlitePersistenceStatus).state).toBe('storage-limit-reached');
    await expect(t.flushAndAck({ dbKey: 'app.db' })).rejects.toThrow();
  });
});

describe.each(['the worker', 'the page'])('DB-05: writes that end in another order than they began, digested by %s', (digester) => {
  type Session = { handleBackendMessage(msg: BackendToHostMsg): void };
  const persist = (t: LocalBackendTransport, content: string, size = 64, dbKey = 'app.db') =>
    (t as unknown as Session).handleBackendMessage({
      type: 'sqlite-persist',
      dbKey,
      bytes: imageOf(content, size),
      meta: { revision: 0, checksum: digester === 'the worker' ? content : '', schemaVersion: 1 },
    });
  const imageOf = (content: string, size: number) => Uint8Array.from(content.padEnd(size, '.'), (letter) => letter.charCodeAt(0));
  /** What an image is known by: a worker's word is taken, the page makes its own. */
  const sum = (content: string, size = 64) =>
    digester === 'the worker' ? content : createHash('sha256').update(imageOf(content, size)).digest('hex');
  const state = (t: LocalBackendTransport) => t.getPersistenceStatus('app.db') as SqlitePersistenceStatus;
  /** Holds each write back until it is let go, or made to fail. */
  function held() {
    const waiting: Array<{ end: () => void; fail: (why: string) => void }> = [];
    idb.beforeCommit = () => new Promise<void>((resolve, reject) => void waiting.push({ end: resolve, fail: (why) => reject(new Error(why)) }));
    return async (how: 'end' | 'fail') => {
      await until(5);
      const write = waiting.shift()!;
      if (how === 'end') write.end();
      else write.fail('the disk said no');
      await until(5);
    };
  }
  async function opened(options: Partial<LocalBackendTransportOptions> = {}) {
    const events: SqlitePersistenceStatus[] = [];
    const t = transport([], { maxSingleSqliteBytes: 8192, onPersistenceChange: (s) => void events.push(s), ...options });
    await t.ready;
    return { t, events };
  }

  it('says what the storage holds beside a failure that stands, and recovers with one that fits', async () => {
    const { t, events } = await opened();
    const write = held();
    persist(t, 'small', 4096);
    persist(t, 'large', 12288);
    await write('end');
    expect(state(t)).toMatchObject({ state: 'storage-limit-reached', revision: 1, code: 'quota-exceeded', byteLength: 12288 });
    expect(events.map((event) => event.state)).toEqual(['saving', 'storage-limit-reached']);
    persist(t, 'smaller', 2048);
    await write('end');
    expect(state(t)).toMatchObject({ state: 'saved', revision: 2, checksum: sum('smaller', 2048) });
    expect(onDisk('app.db')).toMatchObject({ revision: 2, checksum: sum('smaller', 2048) });
    expect(events[events.length - 1]).toEqual(state(t));
  });

  it('takes an image that is kept already for saved, and only when no other is on its way', async () => {
    const { t } = await opened();
    const write = held();
    persist(t, 'one');
    await write('end');
    persist(t, 'large', 12288);
    expect(state(t).state).toBe('storage-limit-reached');
    persist(t, 'one');
    // (The page has to digest it to know.)
    if (digester === 'the page') await until();
    expect(state(t)).toMatchObject({ state: 'saved', revision: 1, checksum: sum('one') });
    expect(onDisk('app.db')!.revision).toBe(1);
    // Changed, and changed back while that is being written: it has to be written back too.
    persist(t, 'two');
    await until(5);
    persist(t, 'one');
    await write('end');
    expect(state(t).state).toBe('saving');
    await write('end');
    expect(state(t)).toMatchObject({ state: 'saved', checksum: sum('one') });
    expect(onDisk('app.db')!.checksum).toBe(sum('one'));
  });

  it('writes the newest of several quick ones, and answers for each with that', async () => {
    const { t, events } = await opened();
    const write = held();
    for (const content of ['one', 'two', 'three', 'four']) persist(t, content);
    await write('end');
    expect(state(t)).toMatchObject({ state: 'saving', revision: 1, checksum: digester === 'the worker' ? 'four' : undefined });
    await write('end');
    expect(state(t)).toMatchObject({ state: 'saved', checksum: sum('four') });
    expect(onDisk('app.db')!.checksum).toBe(sum('four'));
    expect(events.filter((event) => event.state === 'saved').map((event) => event.checksum)).toEqual([sum('four')]);
  });

  it('is saved by a newer one when an older one fails', async () => {
    const { t, events } = await opened();
    const write = held();
    persist(t, 'one');
    const save = t.flushAndAck();
    await until(5);
    persist(t, 'two');
    await write('fail');
    expect(events.some((event) => event.state === 'unsaved-changes')).toBe(false);
    await write('end');
    expect(await save).toMatchObject({ state: 'saved', checksum: sum('two') });
    expect(state(t)).toMatchObject({ state: 'saved', checksum: sum('two') });
  });

  it('is gone when it is removed while it is being written, and is not when it is made again', async () => {
    const { t, events } = await opened();
    const write = held();
    persist(t, 'one');
    const save = t.flushAndAck();
    await until(5);
    (t as unknown as Session).handleBackendMessage({ type: 'sqlite-remove', dbKey: 'app.db' });
    await write('end');
    await write('end');
    await save;
    expect([state(t), onDisk('app.db')]).toEqual([null, undefined]);
    expect(events.map((event) => event.code ?? event.state)).toEqual(['saving', 'removed']);

    persist(t, 'two');
    await write('end');
    (t as unknown as Session).handleBackendMessage({ type: 'sqlite-remove', dbKey: 'app.db' });
    persist(t, 'three');
    await write('end');
    await write('end');
    expect(state(t)).toMatchObject({ state: 'saved', checksum: sum('three') });
    expect(onDisk('app.db')!.checksum).toBe(sum('three'));
  });

  it('does not count the space of an image that was not kept', async () => {
    const { t } = await opened({ maxTotalSqliteBytes: 8192, maxPersistedSqliteDbs: 1 });
    const write = held();
    persist(t, 'one', 4096);
    await until(5);
    persist(t, 'large', 12288);
    await write('fail');
    idb.beforeCommit = null;
    persist(t, 'other', 4096, 'other.db');
    await until();
    expect([...idb.disk.keys()]).toEqual(['durability:sqlite:other.db']);
  });

  it('does not take an image for kept that Web Storage took without what goes beside it', async () => {
    const storage = new SmallStorage(1e9);
    const { t } = await opened({ storage });
    const image = () => Buffer.from(storage.getItem('durability:sqlite:app.db')!, 'base64').toString().replace(/\.+$/, '');
    persist(t, 'one');
    await until();
    storage.refuses = (key) => key.includes('sqlite-meta:');
    persist(t, 'two');
    await until();
    expect([state(t).state, image()]).toEqual(['storage-limit-reached', 'one']);
    // The image before could not be put back either.
    storage.refuses = (key) => key.includes('sqlite-meta:') || image() === 'two';
    persist(t, 'two');
    await until();
    expect([state(t).state, image()]).toEqual(['storage-limit-reached', 'two']);
    storage.refuses = () => false;
    persist(t, 'one');
    await until();
    expect([state(t).state, image()]).toEqual(['saved', 'one']);
  });

  it('is gone when the app removed it as the last thing before it was closed', async () => {
    const { t } = await opened();
    persist(t, 'one');
    await until();
    (t as unknown as { disposing: boolean }).disposing = true;
    (t as unknown as Session).handleBackendMessage({ type: 'sqlite-remove', dbKey: 'app.db' });
    await until();
    expect(onDisk('app.db')).toBeUndefined();
  });

  it('tells nothing to an app that is closed, and still writes what it had', async () => {
    const { t, events } = await opened();
    const write = held();
    persist(t, 'one');
    await until(5);
    t.dispose();
    await write('end');
    expect(events.map((event) => event.state)).toEqual(['saving']);
    expect(onDisk('app.db')!.checksum).toBe(sum('one'));
  });

  it('still gives way to another tab, also with the image it had before', async () => {
    const { t } = await opened();
    persist(t, 'one');
    await until();
    idb.disk.set('durability:sqlite:app.db', { ...onDisk('app.db'), revision: 5, checksum: 'theirs', tabId: 'another tab' });
    persist(t, 'two');
    await until();
    expect(state(t)).toMatchObject({ state: 'unsaved-changes', code: 'revision-conflict' });
    persist(t, 'one');
    await until();
    expect(state(t).code).toBe('revision-conflict');
    await expect(t.flushAndAck()).rejects.toBeInstanceOf(SqlitePersistenceError);
    expect(onDisk('app.db')!.checksum).toBe('theirs');
  });
});

describe('a tab that is behind', () => {
  const app: DatabaseConfig[] = [{ name: 'app', seedSql: NOTES }];
  const note = (t: string) => `INSERT INTO notes(t) VALUES ('${t}')`;
  const notesNow = async (): Promise<unknown[]> => {
    const t = transport(app);
    const found = await (await sql(t, 'app')).run('SELECT t FROM notes ORDER BY id');
    await closed(t);
    return found;
  };
  const five = async () => {
    const t = transport(app);
    const db = await sql(t, 'app');
    for (let i = 0; i < 5; i++) {
      await db.run(note(`here ${i}`));
      await t.flushAndAck();
    }
    return { t, db };
  };

  it('does not write over a backup that was put back, which has a lower number', async () => {
    const { t, db } = await five();
    put(await kept('app.db', ['from the backup'], 2));
    await db.run(note('stale'));
    await expect(t.flushAndAck()).rejects.toMatchObject({ code: 'revision-conflict' });
    await closed(t);
    expect(await notesNow()).toEqual(['from the backup']);
  });

  it('does not write over one of its own that was put back', async () => {
    const { t, db } = await five();
    const backup = { ...onDisk('app.db')! };
    await db.run(note('later'));
    await t.flushAndAck();
    idb.disk.set('durability:sqlite:app.db', backup);
    await db.run(note('stale'));
    await expect(t.flushAndAck()).rejects.toMatchObject({ code: 'revision-conflict' });
    expect(onDisk('app.db')!.checksum).toBe(backup.checksum);
  });

  it('does not write over an app that was removed and opened again, nor bring back one that was removed', async () => {
    const { t, db } = await five();
    idb.disk.delete('durability:sqlite:app.db');
    await db.run(note('stale'));
    await expect(t.flushAndAck()).rejects.toMatchObject({ code: 'revision-conflict' });
    expect(onDisk('app.db')).toBeUndefined();
    const other = transport(app);
    await (await sql(other, 'app')).run(note('new work'));
    await other.flushAndAck();
    await expect(t.flushAndAck()).rejects.toMatchObject({ code: 'revision-conflict' });
    await closed(t);
    await closed(other);
    expect(await notesNow()).toEqual(['new work']);
  });

  it('is told the same in Web Storage', async () => {
    const store = localStorage;
    const t = transport(app, { storage: store });
    const db = await sql(t, 'app');
    for (const t2 of ['one', 'two']) {
      await db.run(note(t2));
      await t.flushAndAck();
    }
    const keys = ['durability:sqlite:app.db', 'durability:sqlite-meta:app.db'];
    store.setItem(keys[1], JSON.stringify({ ...JSON.parse(store.getItem(keys[1])!), revision: 1, tabId: 'an older visit' }));
    await db.run(note('stale'));
    await expect(t.flushAndAck()).rejects.toMatchObject({ code: 'revision-conflict' });
    for (const key of keys) store.removeItem(key);
    await expect(t.flushAndAck()).rejects.toMatchObject({ code: 'revision-conflict' });
    expect(store.getItem(keys[0])).toBeNull();
  });

  it('saves nothing the person went back from, not when the app is closed either', async () => {
    const { t, db } = await five();
    idb.beforeCommit = () => { throw new Error('a hiccup'); };
    await db.run('DELETE FROM notes');
    await expect(t.flushAndAck()).rejects.toBeInstanceOf(SqlitePersistenceError);
    idb.beforeCommit = null;
    expect(await t.databaseVersions.letGo(['app.db'])).toBe(true);
    await closed(t);
    expect(await notesNow()).toHaveLength(5);
  });

  it('writes no image that waited when the person went back, and says so when one was saved after all', async () => {
    const { t, db } = await five();
    idb.beforeCommit = () => { throw new Error('a hiccup'); };
    await db.run('DELETE FROM notes');
    await expect(t.flushAndAck()).rejects.toBeInstanceOf(SqlitePersistenceError);
    // One is with the storage already, and cannot be called back. Another waits for it.
    let commit = () => {};
    idb.beforeCommit = () => new Promise<void>((resolve) => (commit = resolve));
    await db.run(note('with the storage'));
    t.flush();
    await until();
    await db.run(note('waits'));
    t.flush();
    await until();
    const back = t.databaseVersions.letGo(['app.db']);
    commit();
    // What waits is not written: it was let go of. The one before it is the last save now.
    idb.beforeCommit = null;
    expect(await back).toBe(false);
    // And as that is what there is, the app's work goes on being saved.
    await t.flushAndAck();
    await closed(t);
    expect(await notesNow()).toEqual(['with the storage', 'waits']);
  });

  it('breaks off what is not with the storage yet, and goes back to the save there was', async () => {
    const { t, db } = await five();
    await db.run('DELETE FROM notes');
    t.flush();
    expect(await t.databaseVersions.letGo(['app.db'])).toBe(true);
    await db.run(note('more'));
    await closed(t);
    expect(await notesNow()).toHaveLength(5);
  });

  it('breaks off a write that has begun and waits for another tab, without waiting for that', async () => {
    const { t, db } = await five();
    let commit = () => {};
    idb.beforeCommit = () => new Promise<void>((resolve) => (commit = resolve));
    const open = idb.factory.open('softn-container-sqlite');
    await new Promise<void>((resolve) => (open.onsuccess = () => resolve()));
    open.result.transaction('blobs', 'readwrite').objectStore('blobs').put(onDisk('app.db'), 'durability:sqlite:app.db');
    await until();
    await db.run('DELETE FROM notes');
    t.flush();
    await until();
    expect(await Promise.race([t.databaseVersions.letGo(['app.db']), until(500).then(() => 'still waits')])).toBe(true);
    idb.beforeCommit = null;
    commit();
    await closed(t);
    expect(await notesNow()).toHaveLength(5);
  });
});

describe('storage that cannot be read when the app is opened', () => {
  const app: DatabaseConfig[] = [{ name: 'app', seedSql: NOTES }];

  it('says so, saves nothing in another place or over what is there, and has it all the next time', async () => {
    put(await kept('app.db', ['from before'], 3));
    idb.shut(true);
    const heard: SqlitePersistenceStatus[] = [];
    const t = transport(app, { onPersistenceChange: (status) => heard.push(status) });
    const db = await sql(t, 'app');
    expect(heard).toEqual([expect.objectContaining({ dbKey: 'app.db', state: 'unsaved-changes', code: 'unreadable' })]);
    await db.run("INSERT INTO notes(t) VALUES ('meanwhile')");
    await expect(t.flushAndAck()).rejects.toMatchObject({ code: 'unreadable' });
    idb.shut(false);
    await expect(t.flushAndAck()).rejects.toMatchObject({ code: 'unreadable' });
    await expect(t.saveAll()).rejects.toMatchObject({ code: 'unreadable' });
    await closed(t);
    expect(localStorage.length).toBe(0);
    const again = transport(app);
    expect(await (await sql(again, 'app')).run('SELECT t FROM notes')).toEqual(['from before']);
  });

  it('is read by a second try when the first one fails', async () => {
    put(await kept('app.db', ['from before'], 3));
    idb.shut(true);
    setTimeout(() => idb.shut(false), 60);
    const t = transport(app);
    expect(await (await sql(t, 'app')).run('SELECT t FROM notes')).toEqual(['from before']);
  });

  it('is Web Storage where the browser never gives a page IndexedDB', async () => {
    vi.stubGlobal('indexedDB', { open: () => { throw new DOMException('not here', 'SecurityError'); } });
    const t = transport(app);
    await (await sql(t, 'app')).run("INSERT INTO notes(t) VALUES ('kept')");
    expect(await t.flushAndAck()).toMatchObject({ state: 'saved' });
    await closed(t);
    expect(localStorage.getItem('durability:sqlite:app.db')).not.toBeNull();
    const again = transport(app);
    expect(await (await sql(again, 'app')).run('SELECT t FROM notes')).toEqual(['kept']);
  });
});

describe('what the engine can no longer give', () => {
  it('is no save, when a statement used up the limits after a row was committed', async () => {
    const bindings = await loadXdbWasm({ explicitSource: XDB_WASM, glueUrl: XDB_GLUE });
    const Real = bindings.WasmConnection;
    // The app's own ceiling takes a minute to reach.
    (bindings as { WasmConnection: unknown }).WasmConnection = function (...[image, wal, journal, page, , memory, reads]: ConstructorParameters<typeof Real>) {
      return new Real(image, wal, journal, page, 300_000n, memory, reads);
    };
    try {
      const { sql: m } = await manager({ bindings, databases: [{ name: 'app', seedSql: NOTES }] });
      write(m, 'app', "INSERT INTO notes(t) VALUES ('first')");
      expect(m.flush().failures).toEqual([]);
      write(m, 'app', "INSERT INTO notes(t) VALUES ('committed')");
      expect(() => rows(m, 'app', 'SELECT count(*) FROM (WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c WHERE x < 100000000) SELECT x FROM c)')).toThrow(/limit/);
      expect(rows(m, 'app')).toEqual(['first']);
      // The save after a request asks nobody, and does not use the answer up.
      expect(m.flushDirty()).toEqual([]);
      const said = m.flush('app');
      expect(said).toMatchObject({ flushed: [], failures: [{ dbKey: 'app.db', stage: 'lost' }] });
      m.toldOfLost(said.failures);
      expect(m.flush('app').failures).toEqual([]);
      m.dispose();
    } finally {
      bindings.WasmConnection = Real;
    }
  });

  it('is told to who asked for the save', async () => {
    const t = transport([{ name: 'app', seedSql: NOTES }]);
    await t.ready;
    const { sqlManager } = (t as unknown as { inlineSession: { sqlManager: XdbSqlManager } }).inlineSession;
    (sqlManager as unknown as { byKey: Map<string, { lost?: boolean }> }).byKey.get('app.db')!.lost = true;
    await expect(t.flushAndAck()).rejects.toMatchObject({ code: 'changes-lost', dbKeys: ['app.db'] });
    expect(await t.flushAndAck()).toMatchObject({ state: 'saved' });
  });

  it.each([
    ['the page goes out of sight first', async (t: LocalBackendTransport) => { t.flush(); await until(); }],
    ['its state is asked for by its handle first', async (t: LocalBackendTransport, id: number) => {
      expect(await t.sqliteOp('persistence_status', [id])).toMatchObject({ dbKey: 'app.db', state: 'unsaved-changes', code: 'changes-lost' });
    }],
    ['another database has a transaction open for a moment', async (t: LocalBackendTransport) => {
      const other = await sql(t, 'other');
      await other.run('BEGIN');
      setTimeout(() => void other.run('COMMIT'), 60);
    }],
  ])('is told to who asked for the save, also when %s', async (_what, first) => {
    const t = transport([{ name: 'app', seedSql: NOTES }, { name: 'other', seedSql: NOTES }]);
    const { id } = await sql(t, 'app');
    const { sqlManager } = (t as unknown as { inlineSession: { sqlManager: XdbSqlManager } }).inlineSession;
    (sqlManager as unknown as { byKey: Map<string, { lost?: boolean }> }).byKey.get('app.db')!.lost = true;
    await first(t, id);
    await expect(t.flushAndAck()).rejects.toMatchObject({ code: 'changes-lost', dbKeys: ['app.db'] });
    expect(await t.flushAndAck()).toMatchObject({ state: 'saved' });
  });

  it('keeps no other database from being saved', async () => {
    const told: string[] = [];
    const { sql: m } = await manager({
      databases: [{ name: 'a', seedSql: NOTES }, { name: 'b', seedSql: NOTES }],
      onFlushFailure: ({ dbKey }) => void told.push(dbKey),
    });
    m.preseedConfiguredDatabases();
    const { conn } = (m as unknown as { byKey: Map<string, { conn: { in_transaction: () => boolean; export_bytes: () => Uint8Array } }> }).byKey.get('a.db')!;
    conn.in_transaction = conn.export_bytes = () => { throw new Error('unreachable'); };
    expect(m.flushDirty().map(({ dbKey }) => dbKey)).toEqual(['b.db']);
    write(m, 'b', "INSERT INTO notes(t) VALUES ('more')");
    expect(m.flush()).toMatchObject({ flushed: [{ dbKey: 'b.db' }], failures: [{ dbKey: 'a.db', stage: 'export' }] });
    expect(told).toEqual(['a.db', 'a.db']);
  });
});

describe('a database the app made itself, and removed', () => {
  const early = async () => {
    const t = transport([]);
    const db = await sql(t, 'scratch.db');
    await db.run(NOTES);
    await db.run("INSERT INTO notes(t) VALUES ('old')");
    await t.flushAndAck();
    await closed(t);
  };
  const remove = (t: LocalBackendTransport, key: string) =>
    (t as unknown as { inlineSession: { sqlManager: XdbSqlManager } }).inlineSession.sqlManager.remove(key);

  it.each([['opened', true], ['not opened', false]])('is gone from the storage and does not come back, %s before', async (_what, first) => {
    await early();
    const t = transport([]);
    await t.ready;
    if (first) await sql(t, 'scratch.db');
    expect(remove(t, 'scratch.db')).toEqual({ ok: true, removed: true });
    expect(remove(t, 'scratch.db')).toEqual({ ok: true, removed: false });
    await until();
    expect(onDisk('scratch.db')).toBeUndefined();
    const db = await sql(t, 'scratch.db');
    await expect(db.run('SELECT t FROM notes')).rejects.toThrow(/no such table/);
  });

  it.each([
    ['the storage does not open', () => idb.shut(true), () => idb.shut(false)],
    ['its transaction is broken off', () => { idb.beforeCommit = () => { throw new Error('a hiccup'); }; }, () => { idb.beforeCommit = null; }],
  ])('is said to be there still when %s, and is removed at the next save', async (_what, fails, works) => {
    await early();
    const t = transport([]);
    await sql(t, 'scratch.db');
    fails();
    remove(t, 'scratch.db');
    await until();
    await expect(t.flushAndAck()).rejects.toMatchObject({ dbKeys: ['scratch.db'], message: expect.stringContaining('could not be removed') });
    works();
    await t.flushAndAck();
    expect(onDisk('scratch.db')).toBeUndefined();
  });

  it.each([['could not be removed', true], ['was removed', false]])('gives way to the one the app makes in its place, when it %s', async (_what, fails) => {
    await early();
    const t = transport([]);
    await sql(t, 'scratch.db');
    idb.shut(fails);
    remove(t, 'scratch.db');
    await until();
    idb.shut(false);
    const db = await sql(t, 'scratch.db');
    await db.run(NOTES);
    await db.run("INSERT INTO notes(t) VALUES ('new')");
    expect(await t.flushAndAck()).toMatchObject({ state: 'saved' });
    await closed(t);
    expect(await (await sql(transport([]), 'scratch.db')).run('SELECT t FROM notes')).toEqual(['new']);
  });

  it.each([['IndexedDB', undefined], ['Web Storage', localStorage]])('is not removed later when another tab has saved it since (%s)', async (_what, storage) => {
    const open = () => transport([], storage ? { storage } : {});
    const first = open();
    await (await sql(first, 'scratch.db')).run(NOTES);
    await first.flushAndAck();
    await closed(first);
    const a = open();
    await sql(a, 'scratch.db');
    const b = open();
    const other = await sql(b, 'scratch.db');
    const refuses = storage && vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('a hiccup'); });
    if (!storage) idb.beforeCommit = () => { throw new Error('a hiccup'); };
    remove(a, 'scratch.db');
    await until();
    refuses?.mockRestore();
    idb.beforeCommit = null;
    await other.run("INSERT INTO notes(t) VALUES ('work of the other tab')");
    expect(await b.flushAndAck()).toMatchObject({ state: 'saved' });
    a.flush();
    await until();
    // It is the other tab's now, and nothing is left to do here.
    await a.flushAndAck();
    await closed(a);
    await closed(b);
    expect(await (await sql(open(), 'scratch.db')).run('SELECT t FROM notes')).toEqual(['work of the other tab']);
  });

  it('is removed at the next save when its own first save got there before a removal that failed', async () => {
    const t = transport([]);
    const db = await sql(t, 'scratch.db');
    await db.run(NOTES);
    let commit = () => {};
    idb.beforeCommit = () => new Promise<void>((resolve) => (commit = resolve));
    const first = t.flushAndAck({ dbKey: 'scratch.db' }).catch(() => undefined);
    await until();
    remove(t, 'scratch.db');
    idb.beforeCommit = () => { throw new Error('a hiccup'); };
    commit();
    await first;
    await until();
    expect(onDisk('scratch.db')).toBeDefined();
    idb.beforeCommit = null;
    await t.flushAndAck();
    expect(onDisk('scratch.db')).toBeUndefined();
  });

  it('is removed as the app closes, when it could not be before', async () => {
    await early();
    const t = transport([]);
    await sql(t, 'scratch.db');
    idb.beforeCommit = () => { throw new Error('a hiccup'); };
    remove(t, 'scratch.db');
    await until();
    idb.beforeCommit = null;
    await closed(t);
    expect(onDisk('scratch.db')).toBeUndefined();
  });

  it.each([['', false], [', also when that was removed again as it was saved', true]])('gives way to every save of the one made in its place%s', async (_what, again) => {
    const t = transport([]);
    let db = await sql(t, 'scratch.db');
    await db.run(NOTES);
    // Its number is higher than those of the new one will be.
    for (const text of ['1', '2', '3']) {
      await db.run(`INSERT INTO notes(t) VALUES ('${text}')`);
      await t.flushAndAck();
    }
    const fails = () => { throw new Error('a hiccup'); };
    idb.beforeCommit = fails;
    remove(t, 'scratch.db');
    await until();
    let commit = () => {};
    idb.beforeCommit = () => new Promise<void>((resolve) => (commit = resolve));
    db = await sql(t, 'scratch.db');
    await db.run(NOTES);
    await db.run("INSERT INTO notes(t) VALUES ('new')");
    // (To save everything would try the removal again first.)
    const first = t.flushAndAck({ dbKey: 'scratch.db' }).catch(() => undefined);
    await until();
    if (again) {
      remove(t, 'scratch.db');
      idb.beforeCommit = fails;
      commit();
      await until();
      expect(onDisk('scratch.db')).toBeDefined();
      db = await sql(t, 'scratch.db');
      await db.run(NOTES);
    }
    await db.run("INSERT INTO notes(t) VALUES ('newer')");
    const saved = again ? null : t.flushAndAck({ dbKey: 'scratch.db' });
    await until();
    idb.beforeCommit = null;
    commit();
    await first;
    expect(await (saved ?? t.flushAndAck())).toMatchObject({ state: 'saved' });
    await closed(t);
    expect(await (await sql(transport([]), 'scratch.db')).run('SELECT t FROM notes')).toEqual(again ? ['newer'] : ['new', 'newer']);
  });

  it('takes what was said about it away', async () => {
    const heard: SqlitePersistenceStatus[] = [];
    const t = transport([], { onPersistenceChange: (status) => heard.push(status) });
    const db = await sql(t, 'scratch.db');
    await db.run(NOTES);
    idb.beforeCommit = () => { throw new Error('a hiccup'); };
    await expect(t.flushAndAck()).rejects.toBeInstanceOf(SqlitePersistenceError);
    remove(t, 'scratch.db');
    expect(heard.at(-1)).toMatchObject({ dbKey: 'scratch.db', code: 'removed' });
    expect(t.getPersistenceStatus()).toEqual({});
  });
});

describe('two declared databases that could go on from one', () => {
  it.each<[string, DatabaseConfig[], string]>([
    ['of one name in two folders', [{ name: 'app', file: 'archive/app.db' }, { name: 'app', file: 'data/app.db' }], 'app.db'],
    ['of one name and two files', [{ name: 'data', file: 'a/one.db' }, { name: 'data', file: 'b/two.db' }], 'data.db'],
    ['of a name and that name with .db', [{ name: 'app', file: 'main.db' }, { name: 'app.db', file: 'other.db' }], 'app.db'],
  ])('stay two: %s', async (_what, databases, before) => {
    put(await kept(before, ['whose?']));
    const said: string[] = [];
    const t = transport(databases.map((one) => ({ ...one, seedSql: NOTES })), { onConsole: (_level, text) => said.push(text) });
    const files = databases.map(({ file }) => file!);
    for (const file of files) await (await sql(t, file)).run(`INSERT INTO notes(t) VALUES ('${file}')`);
    for (const file of files) expect(await (await sql(t, file)).run('SELECT t FROM notes')).toEqual([file]);
    await t.flushAndAck();
    expect(onDisk(before)).toMatchObject({ tabId: 'an older visit' });
    expect(said.join('\n')).toContain(`The saved database "${before}" could be ${files.join(' or ')}`);
  });

  it('stay two when one declares the file the other has by default', async () => {
    put(await kept('app', ['mine']));
    const t = transport([{ name: 'main', file: 'app.db', seedSql: 'CREATE TABLE other(x)' }, { name: 'app', seedSql: NOTES }]);
    expect(await (await sql(t, 'app')).run('SELECT t FROM notes')).toEqual(['mine']);
    expect(await (await sql(t, 'main')).run('SELECT x FROM other')).toEqual([]);
    expect(await (await sql(t, 'app.db')).run('SELECT x FROM other')).toEqual([]);
  });

  it('leaves it to the one that declares it', async () => {
    put(await kept('app.db', ['mine']));
    const t = transport([{ name: 'app', file: 'other/app.db', seedSql: NOTES }, { name: 'data', file: 'app.db', seedSql: NOTES }]);
    expect(await (await sql(t, 'app.db')).run('SELECT t FROM notes')).toEqual(['mine']);
    expect(await (await sql(t, 'other/app.db')).run('SELECT t FROM notes')).toEqual([]);
  });
});

describe('saving all an app’s backend has, for who copies it', () => {
  /** What the backend's own side says when the files it wrote have changed. */
  const wrote = (t: LocalBackendTransport, overlayJson: string) =>
    (t as unknown as { handleBackendMessage: (msg: BackendToHostMsg) => void }).handleBackendMessage({ type: 'php-overlay-persist', overlayJson });

  it('waits until its databases and its files are in the browser’s storage', async () => {
    const t = transport([{ name: 'notes', file: 'notes.db', seedSql: NOTES }]);
    const db = await sql(t, 'notes');
    await db.run("INSERT INTO notes(t) VALUES ('kept')");
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    idb.beforeCommit = (keys) => (keys[0].endsWith('php-overlay') ? held : undefined);
    wrote(t, '{"writes":{"photo.txt":"YQ=="}}');
    let done = false;
    const saved = t.saveAll().then(() => { done = true; });
    await until(30);
    expect(done).toBe(false);
    idb.beforeCommit = null;
    release();
    await saved;
    expect(onDisk('notes.db')).toBeDefined();
    expect(idb.disk.get('durability:php-overlay')).toBe('{"writes":{"photo.txt":"YQ=="}}');
  });

  it('does not say so of files that were not kept, until they are', async () => {
    const t = transport([{ name: 'notes', file: 'notes.db', seedSql: NOTES }]);
    await t.ready;
    idb.beforeCommit = (keys) => { if (keys[0].endsWith('php-overlay')) throw new DOMException('full', 'QuotaExceededError'); };
    wrote(t, '{"writes":{"photo.txt":"YQ=="}}');
    await expect(t.saveAll()).rejects.toThrow('could not keep the files');
    idb.beforeCommit = null;
    wrote(t, 'x'.repeat(16 * 1024 * 1024 + 1));
    await expect(t.saveAll()).rejects.toThrow('could not keep the files');
    wrote(t, '{"writes":{}}');
    await t.saveAll();
  });

  it('does not say so when the worker holds them back for their size', async () => {
    const t = transport([{ name: 'notes', file: 'notes.db', seedSql: NOTES }]);
    await t.ready;
    const session = (t as unknown as { inlineSession: Record<string, unknown> & { persistRustOverlayIfChanged(): void } }).inlineSession;
    let overlay = JSON.stringify({ writes: { 'a.txt': 'YQ==' }, deleted: [], dirs: [] });
    session.rustEngine = { exportRustOverlayJson: () => overlay };
    session.persistRustOverlayIfChanged();
    await t.saveAll();
    const small = overlay;
    overlay = JSON.stringify({ writes: { 'a.txt': 'YQ==', 'photo.jpg': 'A'.repeat(17 * 1024 * 1024) }, deleted: [], dirs: [] });
    session.persistRustOverlayIfChanged();
    await expect(t.saveAll()).rejects.toThrow('could not keep the files');
    // As they were before: that is what is kept already, and now it is so again.
    overlay = small;
    session.persistRustOverlayIfChanged();
    await t.saveAll();
    session.rustEngine = null;
  });
});

describe('who digests what is saved', () => {
  const digestOf = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
  async function saved(): Promise<string[]> {
    const said: string[] = [];
    const handle = LocalBackendTransport.prototype as unknown as { handleBackendMessage(msg: BackendToHostMsg): void };
    const real = handle.handleBackendMessage;
    vi.spyOn(handle, 'handleBackendMessage').mockImplementation(function (this: unknown, msg) {
      if (msg.type === 'sqlite-persist') said.push(msg.meta!.checksum);
      return real.call(this, msg);
    });
    const t = transport([{ name: 'app', file: 'app.db', seedSql: NOTES }]);
    await (await sql(t, 'app')).run("INSERT INTO notes(t) VALUES ('kept')");
    expect(await t.flushAndAck()).toMatchObject({ state: 'saved', checksum: digestOf(onDisk('app.db')!.bytes) });
    expect(onDisk('app.db')!.checksum).toBe(digestOf(onDisk('app.db')!.bytes));
    vi.restoreAllMocks();
    return said;
  }

  it('is the page, with the browser’s own SHA-256', async () => {
    const said = await saved();
    expect(said.length).toBeGreaterThan(0);
    expect(new Set(said)).toEqual(new Set(['']));
  });

  it('is the worker, for a page that has none', async () => {
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
    for (const sum of await saved()) expect(sum).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is asked of the storage to be on the disk before it is called saved', async () => {
    await saved();
    expect(idb.durability('durability:sqlite:app.db')).toBe('strict');
  });
});

describe('the path a program was written with elsewhere', () => {
  it.each([['app', '/var/www/data/app'], ['shop', 'data/shop'], ['db.sq3', '/srv/db.sq3'], ['notes.sqlite', '/srv/notes.sqlite'], ['app', '/var/www/APP.db']])('opens the database %s as %s, of several', async (name, path) => {
    put(await kept(name, ['mine']));
    const t = transport([{ name, seedSql: NOTES }, { name: 'logs', seedSql: NOTES }]);
    expect(await (await sql(t, path)).run('SELECT t FROM notes')).toEqual(['mine']);
  });
});

/** Where v0.0.67 saved what an app wrote under each name, for each way to declare its databases. */
const SAVED_BY_V0067: Array<[string, Array<[name: string, file?: string]>, Record<string, string>]> = [
  ['one', [['app']], { app: 'app', 'app.db': 'app.db', APP: 'app', main: 'app', 'x/app': 'app', 'x/app.db': 'app', 'other.db': 'app' }],
  ['two', [['app'], ['logs']], { app: 'app', 'app.db': 'app.db', APP: 'app', main: 'main', logs: 'logs', 'x/app': 'app', 'x/app.db': 'app', 'x/logs': 'logs', 'x/main': 'x/main', 'other.db': 'other.db' }],
  ['two with files', [['app', 'app.db'], ['logs', 'logs.db']], { app: 'app.db', 'app.db': 'app.db', APP: 'app.db', logs: 'logs.db', 'x/app': 'x/app', 'x/app.db': 'app.db', 'x/logs': 'x/logs', 'x/main': 'x/main' }],
  ['a file of another name', [['app', 'data/main.db'], ['logs']], { app: 'data/main.db', 'app.db': 'data/main.db', main: 'main', 'x/app': 'x/app', 'x/app.db': 'data/main.db', 'x/logs': 'logs', 'x/main': 'x/main' }],
  ['the other one\'s file, before it', [['main', 'app.db'], ['app']], { app: 'app', 'app.db': 'app.db', main: 'app.db', 'x/app': 'app', 'x/app.db': 'app.db', 'x/main': 'x/main' }],
  ['the other one\'s file, after it', [['app'], ['main', 'app.db']], { app: 'app', 'app.db': 'app.db', main: 'app.db', 'x/app': 'app', 'x/app.db': 'app', 'x/main': 'x/main' }],
  ['one in memory', [['app', ':memory:']], { app: 'app', 'app.db': 'app.db', APP: 'APP', main: 'main', 'x/app': 'x/app', 'x/app.db': 'x/app.db', 'other.db': 'other.db' }],
  ['one in memory, and another', [['app', ':memory:'], ['logs']], { app: 'app', 'app.db': 'app.db', APP: 'APP', logs: 'logs', 'x/app': 'x/app', 'x/app.db': 'x/app.db', 'x/logs': 'logs', 'other.db': 'other.db' }],
  ['a name that is a file\'s', [['app.db'], ['logs']], { app: 'app', 'app.db': 'app.db', 'x/app': 'x/app', 'x/app.db': 'app.db', 'x/logs': 'logs' }],
  ['a name that is a file\'s, and a file', [['app.db', 'x.db'], ['app']], { app: 'app', 'app.db': 'app.db', 'x/app': 'app', 'x/app.db': 'app', 'x.db': 'x.db', 'other.db': 'other.db' }],
];

describe('what v0.0.67 saved', () => {
  it.each(SAVED_BY_V0067)('is found by the name it was saved with: %s', async (_what, databases, names) => {
    const declared: DatabaseConfig[] = databases.map(([name, file]) => ({ name, ...(file ? { file } : {}), seedSql: NOTES }));
    const image = await kept('any.db', ['mine']);
    const found: Record<string, unknown> = {};
    for (const [name, dbKey] of Object.entries(names)) {
      idb.disk.clear();
      put({ ...image, dbKey });
      const t = transport(declared);
      found[name] = await (await sql(t, name)).run('SELECT t FROM notes');
      await closed(t);
    }
    expect(found).toEqual(Object.fromEntries(Object.keys(names).map((name) => [name, ['mine']])));
  }, 20_000);
});

describe('an app whose only database is declared to be in memory', () => {
  const app: DatabaseConfig[] = [{ name: 'app', file: ':memory:', seedSql: NOTES }];

  it('finds what it kept under the names it opens', async () => {
    put(await kept('notes.db', ['mine']));
    const t = transport(app);
    expect(await (await sql(t, 'notes.db')).run('SELECT t FROM notes')).toEqual(['mine']);
    // Another name is another database, which begins as the declared one does.
    const other = await sql(t, 'other.db');
    await other.run("INSERT INTO notes(t) VALUES ('of the other')");
    await t.flushAndAck();
    await closed(t);
    const again = transport(app);
    expect(await (await sql(again, 'other.db')).run('SELECT t FROM notes')).toEqual(['of the other']);
    expect(await (await sql(again, 'notes.db')).run('SELECT t FROM notes')).toEqual(['mine']);
  });
});

describe('an app that is closed', () => {
  /** The backend in a Worker: what each side says arrives a moment later. */
  class WorkerBeside {
    static hello: (() => void) | null = null;
    private readonly heard: Array<(event: { data: unknown }) => void> = [];
    private ended = false;
    private readonly session = new BackendWorkerSession((msg) => {
      if (msg.type === 'ready') WorkerBeside.hello?.();
      setTimeout(() => { if (!this.ended) for (const one of this.heard) one({ data: msg }); }, 5);
    });
    addEventListener(type: string, one: (event: { data: unknown }) => void) { if (type === 'message') this.heard.push(one); }
    postMessage(msg: HostToBackendMsg) { setTimeout(() => { if (!this.ended) void this.session.handleMessage(msg); }, 0); }
    terminate() { this.ended = true; }
  }

  it('as it starts has saved what it began with before the next one reads it', async () => {
    vi.stubGlobal('Worker', WorkerBeside);
    const app: DatabaseConfig[] = [{ name: 'app', file: 'app.db', seedSql: NOTES }];
    const open = () => transport(app, { isolation: 'worker', takeWorker: () => new WorkerBeside() as unknown as Worker });
    const started = new Promise<void>((resolve) => (WorkerBeside.hello = resolve));
    const first = open();
    first.ready.catch(() => undefined);
    await started;
    first.dispose();
    const again = open();
    await (await sql(again, 'app')).run("INSERT INTO notes(t) VALUES ('work')");
    expect(await again.flushAndAck()).toMatchObject({ state: 'saved' });
    again.dispose();
    expect(await (await sql(open(), 'app')).run('SELECT t FROM notes')).toEqual(['work']);
  });

  it('in a transaction keeps what was committed before it, and nothing of it', async () => {
    const app: DatabaseConfig[] = [{ name: 'app', file: 'app.db', seedSql: NOTES }];
    const t = transport(app);
    const db = await sql(t, 'app');
    await t.flushAndAck();
    await db.run("INSERT INTO notes(t) VALUES ('committed')");
    await db.run('BEGIN');
    await db.run("INSERT INTO notes(t) VALUES ('not')");
    await closed(t);
    expect(await (await sql(transport(app), 'app')).run('SELECT t FROM notes')).toEqual(['committed']);
  });

  it('with nothing in its database can save the next time, in Web Storage too', async () => {
    const open = () => transport([], { storage: localStorage });
    const t = open();
    await (await sql(t, 'fresh.db')).run('PRAGMA foreign_keys = ON');
    await t.flushAndAck();
    await closed(t);
    expect(localStorage.getItem('durability:sqlite:fresh.db')).toBe('');
    const again = open();
    const db = await sql(again, 'fresh.db');
    await db.run(NOTES);
    await db.run("INSERT INTO notes(t) VALUES ('work')");
    expect(await again.flushAndAck()).toMatchObject({ state: 'saved' });
    await closed(again);
    expect(await (await sql(open(), 'fresh.db')).run('SELECT t FROM notes')).toEqual(['work']);
  });
});
