import { afterEach, describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { XdbSqlManager, loadXdbWasm, type XdbSqlManagerOptions } from '../src/index';

/**
 * XDB counts the steps and page reads of a connection for as long as it is open, and the
 * manager keeps one connection of a database for the whole session: the limits are there to
 * stop one statement, not to end a database that has been used for a while.
 */

const ENGINES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'runtime', 'engines');
const managers: XdbSqlManager[] = [];

async function manager(options: Partial<XdbSqlManagerOptions> = {}): Promise<XdbSqlManager> {
  const bindings = await loadXdbWasm({
    explicitSource: path.join(ENGINES, 'xdb-wasm.wasm'),
    glueUrl: path.join(ENGINES, 'xdb-wasm.glue.js'),
  });
  const sql = new XdbSqlManager({ bindings, databases: [{ name: 'app', file: 'app.db' }], ...options });
  managers.push(sql);
  return sql;
}

const open = (sql: XdbSqlManager): number => (sql.open('app.db') as { id: number }).id;
const fill = (rows: number, from = 0): string =>
  `WITH RECURSIVE c(x) AS (SELECT ${from + 1} UNION ALL SELECT x + 1 FROM c WHERE x < ${from + rows}) INSERT INTO t SELECT x, 'row ' || x FROM c`;
const one = (sql: XdbSqlManager, id: number, statement: string): unknown => {
  const res = sql.query(id, statement);
  return 'error' in res ? res.error : res.rows[0]?.[0];
};
const usedSteps = (sql: XdbSqlManager, id: number): number =>
  JSON.parse(
    (sql as unknown as { handles: Map<number, { conn: { meter_usage_json(): string } }> }).handles.get(id)!.conn.meter_usage_json()
  ).steps;

afterEach(() => {
  for (const sql of managers.splice(0)) sql.dispose();
  vi.restoreAllMocks();
});

describe('the limits of a SQLite connection that is kept', () => {
  it('answers past its step budget, and saves what is written after it', async () => {
    const saved: number[] = [];
    const sql = await manager({ maxStepsPerConnection: 400_000n, onPersist: (_key, bytes) => saved.push(bytes.byteLength) });
    const id = open(sql);
    sql.execute(id, 'CREATE TABLE t(id INTEGER PRIMARY KEY, v TEXT)');
    expect(sql.execute(id, fill(1000))).toMatchObject({ rows_affected: 1000 });
    for (let i = 0; i < 200; i++) expect(one(sql, id, "SELECT COUNT(*) FROM t WHERE v LIKE '%99%'")).toBe(19);
    expect(sql.execute(id, "INSERT INTO t(v) VALUES ('after')")).toMatchObject({ rows_affected: 1, last_insert_rowid: 1001 });
    expect(sql.flushDirty()).toHaveLength(1);
    expect(saved).toHaveLength(1);
    expect(one(sql, id, 'SELECT COUNT(*) FROM t')).toBe(1001);
  });

  it('keeps the settings, the last row id and an open transaction of the connection', async () => {
    const sql = await manager({ maxStepsPerConnection: 400_000n });
    const id = open(sql);
    const view = (sql.open('app.db', { readOnly: true }) as { id: number }).id;
    for (const s of ['PRAGMA foreign_keys = ON', 'PRAGMA recursive_triggers = ON', 'PRAGMA case_sensitive_like = ON']) sql.execute(id, s);
    sql.execute(id, 'CREATE TABLE t(id INTEGER PRIMARY KEY, v TEXT)');
    sql.execute(id, fill(1000));
    sql.execute(id, "INSERT INTO t VALUES (4242, 'last')");
    let exchanges = 0;
    let before = 0;
    for (let i = 0; i < 100; i++) {
      // Through the read-only view too: both are the one database.
      expect(one(sql, i % 2 ? id : view, "SELECT COUNT(*) FROM t WHERE v LIKE '%99%'")).toBe(19);
      if (usedSteps(sql, id) < before) exchanges++;
      before = usedSteps(sql, id);
    }
    expect(exchanges).toBeGreaterThan(1);
    expect(one(sql, id, 'SELECT last_insert_rowid()')).toBe(4242);
    expect(one(sql, id, 'PRAGMA foreign_keys')).toBe(1);
    expect(one(sql, id, 'PRAGMA recursive_triggers')).toBe(1);
    expect(one(sql, id, "SELECT 'a' LIKE 'A'")).toBe(0);
    expect(one(sql, id, 'SELECT COUNT(*) FROM sqlite_master')).toBe(1);

    // A transaction is one connection's: it is not taken from under it.
    sql.execute(id, 'BEGIN');
    sql.execute(id, 'DELETE FROM t');
    while (usedSteps(sql, id) < 220_000) sql.query(id, 'SELECT COUNT(*) FROM t');
    sql.execute(id, 'ROLLBACK');
    expect(one(sql, id, 'SELECT COUNT(*) FROM t')).toBe(1001);
  });

  it('goes on in temporary databases, and holds a workspace to the budget its app named', async () => {
    const sql = await manager();
    const temp = (sql.createDatabase({ temporary: true }) as { id: number }).id;
    sql.execute(temp, 'CREATE TABLE t(id INTEGER PRIMARY KEY, v TEXT)');
    sql.execute(temp, fill(1000));
    // (Its real budget takes a quarter of a minute to use up: said to be half used already.)
    const managed = (sql as unknown as { handles: Map<number, { limits: { steps: bigint } }> }).handles.get(temp)!;
    managed.limits.steps = 1000n;
    const used = usedSteps(sql, temp);
    expect(one(sql, temp, 'SELECT COUNT(*) FROM t')).toBe(1000);
    expect(usedSteps(sql, temp)).toBeLessThan(used);

    const ws = sql.createWorkspace({ maxSteps: 400_000 }) as { id: string };
    const db = (sql.createDatabase({ workspaceId: ws.id }) as { id: number }).id;
    sql.execute(db, 'CREATE TABLE t(id INTEGER PRIMARY KEY, v TEXT)');
    sql.execute(db, fill(1000));
    let answer: unknown;
    for (let i = 0; i < 200 && (answer = one(sql, db, "SELECT COUNT(*) FROM t WHERE v LIKE '%99%'")) === 19; i++);
    expect(answer).toMatch(/step budget exceeded/);
  });

  it('is opened again from its last saved image when one statement spends everything', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sql = await manager({ maxStepsPerConnection: 400_000n });
    const id = open(sql);
    sql.execute(id, 'PRAGMA foreign_keys = ON');
    sql.execute(id, 'CREATE TABLE t(id INTEGER PRIMARY KEY, v TEXT)');
    sql.execute(id, fill(1000));
    expect(sql.flushDirty()).toHaveLength(1);
    expect(one(sql, id, 'SELECT COUNT(*) FROM t a, t b WHERE a.v < b.v')).toMatch(/resource limit exceeded/);
    expect(warn).not.toHaveBeenCalled();
    expect(one(sql, id, 'SELECT COUNT(*) FROM t')).toBe(1000);
    expect(one(sql, id, 'PRAGMA foreign_keys')).toBe(1);

    sql.execute(id, "INSERT INTO t(v) VALUES ('not saved yet')");
    expect(one(sql, id, 'SELECT COUNT(*) FROM t a, t b WHERE a.v < b.v')).toMatch(/resource limit exceeded/);
    expect(String(warn.mock.calls[0]?.[0])).toMatch(/app\.db.*lost/);
    expect(one(sql, id, 'SELECT COUNT(*) FROM t')).toBe(1000);
    sql.execute(id, "INSERT INTO t(v) VALUES ('again')");
    expect(sql.flushDirty()[0].meta.revision).toBe(2);
  });

  // The engine gathers the rows of a join before it counts them. Up to XDB v0.1.8 it ran out of
  // memory there, which ended the engine: every database of the app, and not one statement.
  it('is opened again when a join asks for more rows than there is memory for', async () => {
    const sql = await manager({ databases: [{ name: 'app', file: 'app.db' }, { name: 'other', file: 'other.db' }] });
    const id = open(sql);
    const other = (sql.open('other.db') as { id: number }).id;
    sql.execute(other, 'CREATE TABLE t(id INTEGER PRIMARY KEY, v TEXT)');
    sql.execute(other, fill(3));
    sql.execute(id, 'CREATE TABLE t(id INTEGER PRIMARY KEY, v TEXT)');
    sql.execute(id, fill(1000));
    expect(sql.flushDirty()).toHaveLength(2);
    for (let i = 0; i < 2; i++) {
      expect(one(sql, id, 'SELECT count(*) FROM t a, t b, t c')).toMatch(/resource limit exceeded.*memory/);
      expect(one(sql, id, 'SELECT count(*) FROM t')).toBe(1000);
      expect(one(sql, other, 'SELECT count(*) FROM t')).toBe(3);
    }
    sql.execute(id, "INSERT INTO t(v) VALUES ('after')");
    expect(sql.flushDirty()).toHaveLength(1);
    expect(one(sql, id, 'SELECT count(*) FROM t')).toBe(1001);
  });
});

describe('a write whose answer is too large to give', () => {
  it('is saved, as it has been made', async () => {
    const sql = await manager();
    const id = open(sql);
    sql.execute(id, 'CREATE TABLE t(id INTEGER PRIMARY KEY, v TEXT)');
    sql.execute(id, fill(25_000));
    sql.execute(id, fill(25_001, 25_000));
    sql.flushDirty();
    expect(sql.query(id, "UPDATE t SET v = 'new' RETURNING id")).toMatchObject({ code: 18 });
    expect(one(sql, id, "SELECT COUNT(*) FROM t WHERE v = 'new'")).toBe(50_001);
    expect(sql.flushDirty()).toHaveLength(1);

    // The same through `execute`, whose limit is the size of the answer.
    const wide = "UPDATE t SET v = 'x' || id RETURNING printf('%0400d', id)";
    expect(sql.execute(id, wide)).toMatchObject({ code: 18 });
    expect(sql.flushDirty()).toHaveLength(1);
  });
});
