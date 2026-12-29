/** What somebody who builds an app is shown of it while it runs. On the real engines. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { containerDiagnostics, MAX_TRACED_REQUESTS, MAX_TRACED_STATEMENTS, redactPath, redactSql, RequestLog, type ContainerDiagnostics } from '../src/diagnostics';
import { LocalBackendTransport } from '../src/local-backend-transport';
import { fakeSqliteIdb, type FakeSqliteIdb } from './fake-sqlite-idb';

const SEED = `CREATE TABLE people (id INTEGER PRIMARY KEY, name TEXT); CREATE INDEX by_name ON people (name); INSERT INTO people (name) VALUES ('Ada'), ('Grace')`;
const PHP = `<?php
$db = new PDO('sqlite:app.db');
$in = json_decode(file_get_contents('php://input'), true);
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
  $db->prepare('INSERT INTO people (name) VALUES (?)')->execute([$in['name']]);
  for ($i = 0; $i < ($in['more'] ?? 0); $i++) $db->query("SELECT 'secret " . $in['name'] . "', $i, x'00ff' FROM people");
}
if (isset($_GET['bad'])) foreach (['SELECT nothing FROM people', 'SELECT "id" FROM "people" WHERE name = "Ada"', 'SELECT "name" FROM people'] as $sql) { try { $db->query($sql); } catch (PDOException $e) {} }
echo json_encode($db->query('SELECT count(*) FROM people')->fetchColumn());
`;

let idb: FakeSqliteIdb;
const open: LocalBackendTransport[] = [];

async function app(): Promise<{ transport: LocalBackendTransport; look: ContainerDiagnostics }> {
  const transport = new LocalBackendTransport({
    appId: 'looked-at',
    storagePrefix: 'looked-at:',
    persistStorage: true,
    runtimeUrl: '/runtime/',
    isolation: 'inline',
    binaryFiles: {},
    backend: { runtime: 'php', entry: 'index.php', mode: 'ssr' },
    databases: [{ name: 'app', engine: 'sqlite', file: 'app.db', persist: true, seedSql: SEED }],
    textFiles: { 'index.php': PHP },
  } as never);
  open.push(transport);
  await transport.ready;
  return { transport, look: containerDiagnostics({ pageEngine: 'lite', backend: 'php' }, transport) };
}
const post = (transport: LocalBackendTransport, body: object, path = '/people', query = '') =>
  transport.fetch({ method: 'POST', path, query, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } as never);

beforeEach(() => {
  idb = fakeSqliteIdb();
  vi.stubGlobal('indexedDB', idb.factory);
});
afterEach(async () => {
  for (const transport of open.splice(0)) transport.dispose();
  await new Promise((resolve) => setTimeout(resolve, 20));
  vi.unstubAllGlobals();
});

describe('an app’s requests', () => {
  it('are followed from the program through its database to the storage', async () => {
    const { transport, look } = await app();
    await transport.flushAndAck();
    const changed = vi.fn();
    const stop = look.record(changed);
    let kept: (() => void) | undefined;
    idb.beforeCommit = () => new Promise<void>((resolve) => { kept = resolve; });
    await post(transport, { name: 'Zoë O’Brien' }, '/people', 'from=form&token=abc');
    await vi.waitFor(() => expect(kept).toBeDefined());
    expect(look.requests()[0].saves[0].state).toBe('saving');
    idb.beforeCommit = null;
    kept!();
    await vi.waitFor(() => expect(look.requests()[0].saves[0].state).toBe('saved'));
    const [request] = look.requests();
    expect(request).toMatchObject({
      method: 'POST', path: '/people', query: ['from', 'token'], status: 200, more: 0, wrote: ['app.db'],
      statements: [
        { dbKey: 'app.db', text: 'INSERT INTO people (name) VALUES (?)', rows: 1 },
        { dbKey: 'app.db', text: 'SELECT count(*) FROM people', rows: 1 },
      ],
      saves: [{ dbKey: 'app.db', state: 'saved', revision: 2, byteLength: (idb.disk.get('looked-at:sqlite:app.db') as { bytes: Uint8Array }).bytes.byteLength }],
    });
    expect(request.ms!).toBeGreaterThanOrEqual(request.engineMs!);
    expect(request.engineMs!).toBeGreaterThan(request.sqlMs!);
    expect(request.sqlMs!).toBeGreaterThan(0);
    expect(request.saves[0].ms!).toBeGreaterThan(0);
    expect(JSON.stringify(look.requests())).not.toMatch(/Zo|Brien|abc/);
    expect(changed).toHaveBeenCalled();
    await post(transport, { name: 'Ada' }, '/people/ada@example.com/notes');
    expect(look.requests()[1].path).toBe('/people/…/notes');
    stop();
  });

  it('say what the storage would not take', async () => {
    const { transport, look } = await app();
    await transport.flushAndAck();
    look.record(() => {});
    idb.beforeCommit = () => { throw new Error('the disk said no'); };
    await post(transport, { name: 'Lin' });
    await vi.waitFor(() => expect(look.requests()[0].saves[0]).toMatchObject({ dbKey: 'app.db', state: 'unsaved-changes' }));
  });

  it('name a statement that failed by its number, and only so many of them', async () => {
    const { transport, look } = await app();
    look.record(() => {});
    await transport.fetch({ method: 'GET', path: '/people', query: 'bad', headers: {} } as never);
    expect(look.requests()[0]).toMatchObject({ statements: [
      { text: 'SELECT nothing FROM people', error: 1 },
      { text: 'SELECT ? FROM "people" WHERE name = ?', error: 1 },
      { text: 'SELECT "name" FROM people', rows: 2 },
      {},
    ], wrote: [], saves: [] });
    await post(transport, { name: 'Lin', more: MAX_TRACED_STATEMENTS + 5 });
    const { statements, more } = look.requests()[1];
    expect([statements!.length, more]).toEqual([MAX_TRACED_STATEMENTS, 7]);
    expect(statements![1].text).toBe('SELECT ?, ?, ? FROM people');
  });

  it('are not recorded before they are asked for, nor after, and are forgotten then', async () => {
    const { transport, look } = await app();
    await post(transport, { name: 'before' });
    expect(look.requests()).toEqual([]);
    const stop = look.record(() => {});
    await post(transport, { name: 'during' });
    expect(look.requests()).toHaveLength(1);
    stop();
    expect(look.requests()).toEqual([]);
    const said: string[] = [];
    const handle = transport as unknown as { handleBackendMessage(msg: { type: string }): void };
    const real = handle.handleBackendMessage.bind(transport);
    handle.handleBackendMessage = (msg) => { said.push(msg.type); real(msg); };
    await post(transport, { name: 'after' });
    expect(said).not.toContain('request-trace');
  });

  it('are kept to the newest', () => {
    const log = new RequestLog(() => {});
    for (let id = 1; id <= MAX_TRACED_REQUESTS + 3; id++) log.begin(id, 'GET', '/', '');
    expect([log.requests().length, log.requests()[0].id]).toEqual([MAX_TRACED_REQUESTS, 4]);
    log.end(1, 200, 5);
    expect(log.requests()[0].status).toBeNull();
  });
});

describe('an app’s databases', () => {
  it('are read, with how SQLite goes about it, and never changed', async () => {
    const { transport, look } = await app();
    await transport.flushAndAck();
    expect(look.databases()).toHaveProperty(['app.db']);
    expect((await look.schema('app.db')).tables.map(({ name }) => name)).toEqual(['people']);
    expect(await look.read('app.db', 'SELECT name FROM people ORDER BY id')).toEqual({ columns: ['name'], rows: [['Ada'], ['Grace']], cut: false });
    expect(await look.plan('app.db', "SELECT * FROM people WHERE name = 'Ada'")).toEqual([expect.stringMatching(/by_name/)]);
    for (const sql of ["INSERT INTO people (name) VALUES ('x')", 'DROP TABLE people', 'DELETE FROM people RETURNING id', 'PRAGMA user_version = 9', "WITH x AS (SELECT 1) UPDATE people SET name = 'x'"]) {
      await expect(look.read('app.db', sql), sql).rejects.toThrow();
    }
    expect((await look.read('app.db', 'SELECT count(*) FROM people')).rows).toEqual([[2]]);
    const many = 'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 500) SELECT i FROM n';
    const some = await look.read('app.db', many);
    expect([some.rows.length, some.cut]).toEqual([200, true]);
  });

  it('answer the app after a question that was too much for them', async () => {
    const { transport, look } = await app();
    expect((await post(transport, { name: 'typed' })).status).toBe(200);
    // Three tables and no join between them: more rows than any memory has room for.
    const heavy = 'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1500) SELECT count(*) FROM n a, n b, n c';
    await expect(look.read('app.db', heavy)).rejects.toThrow('This asks for more than a look at an app may take.');
    expect((await post(transport, { name: 'and again' })).status).toBe(200);
    await transport.flushAndAck();
    expect((await look.read('app.db', 'SELECT name FROM people ORDER BY id')).rows).toEqual([['Ada'], ['Grace'], ['typed'], ['and again']]);
    // Nothing is left open of any of these, or the ninth would be refused.
    for (let i = 0; i < 12; i++) await look.schema('app.db');
  });

  it('are not there for an app without one here', async () => {
    const look = containerDiagnostics({ pageEngine: 'lite', backend: null }, null);
    expect(look).toMatchObject({ local: false, versions: { softn: null, zipp: null, xdb: null, pageEngine: 'lite' } });
    expect([look.requests(), look.databases()]).toEqual([[], {}]);
    look.record(() => {})();
    await expect(look.schema('app.db')).rejects.toThrow('no database in this browser');
  });
});

describe('what is taken out', () => {
  it('is every value in a statement', () => {
    expect(redactSql(`SELECT "name", [a b] FROM t1 -- for O'Brien\n WHERE x = 'it''s' AND y = -12.5e3 AND z = x'00FF' AND q = ?12 AND n = :name AND "Mr. O'Brien, 12 High St" = 1`))
      .toBe('SELECT ?, ? FROM t1 WHERE x = ? AND y = -? AND z = ? AND q = ? AND n = :name AND ? = ?');
    // One that ran has names in its quotes. In one that did not, only those that can be nothing else are sure.
    expect(redactSql('SELECT "u"."name", [a b] FROM "u" WHERE x = 1', true)).toBe('SELECT "u"."name", [a b] FROM "u" WHERE x = ?');
    expect(redactSql('UPDATE "users" SET "pw" = "Tr0ub4dor" WHERE "users"."mail" = "ada" AND n = `Ada Lovelace` AND m = [Ada]')).toBe('UPDATE "users" SET ? = ? WHERE ?."mail" = ? AND n = ? AND m = ?');
    expect(redactSql(`INSERT INTO t VALUES ('never ended`)).toBe('INSERT INTO t VALUES (?');
    const long = redactSql(`SELECT ${'a, '.repeat(5000)} b`);
    expect(long.length).toBeLessThanOrEqual(601);
    expect(long).toMatch(/…$/);
  });

  it('is what may be somebody’s in an address', () => {
    expect(redactPath('/users/ada%40example.com/orders/12/9f799fc155dd25a0035d6d6b')).toBe('/users/…/orders/12/…');
    for (const [path, shown] of [
      ['/api/v2/line-items/123456/oauth2.php', '/api/v2/line-items/123456/oauth2.php'], ['/', '/'], ['/a//b/', '/a//b/'], ['/files/index.html', '/files/index.html'],
      ['/u/0412345678/x', '/u/…/x'], ['/u/+61412345678', '/u/…'], ['/reset/8F3K9Q', '/reset/…'], ['/people/Ada%20Lovelace', '/people/…'], ['/t/550e8400-e29b-41d4-a716-446655440000', '/t/…'],
    ]) expect(redactPath(path), path).toBe(shown);
    const log = new RequestLog(() => {});
    log.begin(1, 'GET', '/api/x', 'q=1&ada@example.com&0412345678&page[size]=2&after=3');
    expect(log.requests()[0].query).toEqual(['q', '…', 'page[size]', 'after']);
  });
});
