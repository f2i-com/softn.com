/**
 * Splitting a SQL script into its statements (sqliteDatabase.ts), which is
 * how a project's seed and migration files are run when Builder or Studio
 * opens its database.
 *
 * A trigger's body is BEGIN … END, with semicolons inside it, and the splitter
 * counted that END. It counted the END of a CASE expression inside the body
 * as the trigger's: the statement was cut at the next semicolon and the
 * engine was handed half a trigger and then a stray END. (The editors' XDB
 * engine refuses CREATE TRIGGER today, so for now this decides which error a
 * seed with one gives; an engine that runs triggers got a broken schema.)
 */
import { describe, expect, it } from 'vitest';
import { SqliteSession, isMutatingSql, isReadOnlySql, splitSqlStatements } from '../src/sqliteDatabase';

describe('splitSqlStatements', () => {
  it('keeps a trigger whole when its body has a CASE expression', () => {
    const script = `
      CREATE TABLE orders (id INTEGER PRIMARY KEY, total REAL, band TEXT);
      CREATE TRIGGER orders_band AFTER INSERT ON orders BEGIN
        UPDATE orders SET band = CASE WHEN new.total > 100 THEN 'large' ELSE 'small' END WHERE id = new.id;
        UPDATE orders SET total = CASE new.total WHEN 0 THEN NULL ELSE new.total END WHERE id = new.id;
      END;
      INSERT INTO orders (total) VALUES (120);
    `;
    const statements = splitSqlStatements(script);
    expect(statements).toHaveLength(3);
    expect(statements[1]).toMatch(/^CREATE TRIGGER orders_band/);
    expect(statements[1]).toMatch(/new\.total END WHERE id = new\.id;\s+END$/);
    expect(statements[2]).toBe('INSERT INTO orders (total) VALUES (120)');
  });

  it('keeps a trigger whole when its WHEN clause has a CASE expression', () => {
    const script = `CREATE TRIGGER t BEFORE UPDATE ON a WHEN CASE WHEN new.x > 0 THEN 1 ELSE 0 END BEGIN
        SELECT RAISE(ABORT, 'no; never');
      END;
      SELECT 1;`;
    const statements = splitSqlStatements(script);
    expect(statements).toHaveLength(2);
    expect(statements[0]).toMatch(/END$/);
    expect(statements[1]).toBe('SELECT 1');
  });

  it('still splits statements that use CASE outside any trigger', () => {
    expect(splitSqlStatements("SELECT CASE WHEN 1 THEN 'a' END; SELECT 'b;c'; SELECT casement FROM t")).toEqual([
      "SELECT CASE WHEN 1 THEN 'a' END",
      "SELECT 'b;c'",
      'SELECT casement FROM t',
    ]);
    expect(isReadOnlySql("SELECT CASE WHEN 1 THEN 'a' END; SELECT 2")).toBe(true);
    expect(isMutatingSql("CREATE TRIGGER t AFTER INSERT ON a BEGIN UPDATE a SET x = CASE WHEN 1 THEN 2 END; END;")).toBe(true);
  });

  it('blocks argument-less mutating PRAGMAs while allowing read-only inspection PRAGMAs', () => {
    expect(isReadOnlySql('PRAGMA table_info(users)')).toBe(true);
    expect(isReadOnlySql('PRAGMA table_info(users) -- inspect columns')).toBe(true);
    expect(isReadOnlySql('PRAGMA journal_mode')).toBe(true);
    expect(isReadOnlySql('PRAGMA optimize')).toBe(false);
    expect(isReadOnlySql('PRAGMA incremental_vacuum')).toBe(false);
    expect(isReadOnlySql('PRAGMA wal_checkpoint')).toBe(false);
    expect(isReadOnlySql('PRAGMA user_version = 42')).toBe(false);
    expect(isMutatingSql('PRAGMA user_version = 42')).toBe(true);
    expect(isMutatingSql('PRAGMA optimize')).toBe(true);
    expect(isMutatingSql('ANALYZE')).toBe(true);
    expect(isMutatingSql('   -- comment only')).toBe(false);
  });

  it('prevents bracket/backtick quote desync and string CREATE TRIGGER bypasses', () => {
    expect(splitSqlStatements("SELECT 1 AS [a'b]; DROP TABLE users;")).toEqual([
      "SELECT 1 AS [a'b]",
      'DROP TABLE users',
    ]);
    expect(splitSqlStatements("SELECT 1 AS `a'b`; DROP TABLE users;")).toEqual([
      "SELECT 1 AS `a'b`",
      'DROP TABLE users',
    ]);
    expect(isReadOnlySql("SELECT 1 AS [a'b]; DROP TABLE users;")).toBe(false);
    expect(isReadOnlySql("SELECT 'CREATE TRIGGER' AS x; BEGIN; DROP TABLE users;")).toBe(false);
    // Valid CTE calling SQLite scalar replace() is read-only; CTE with REPLACE INTO is mutating
    expect(isReadOnlySql("WITH t AS (SELECT replace(name, '-', ' ') FROM items) SELECT * FROM t")).toBe(true);
    expect(isReadOnlySql('WITH t AS (SELECT 1) REPLACE INTO items VALUES (1)')).toBe(false);
  });

  it('validates column types against DDL injection and formats defaults safely', () => {
    expect(() =>
      SqliteSession.buildCreateTableSql('users', [
        { name: 'id', type: 'TEXT); DROP TABLE users; --' },
      ])
    ).toThrow(/Invalid SQLite column type/);
    expect(() =>
      SqliteSession.buildCreateTableSql('users', [
        { name: 'id', type: 'TEXT CHECK(1=1)' },
      ])
    ).toThrow(/Invalid SQLite column type/);
    const sql = SqliteSession.buildCreateTableSql('items', [
      { name: 'id', type: 'INTEGER', primaryKey: true, autoIncrement: true },
      { name: 'code', type: 'VARCHAR(32)', defaultValue: '(none)' },
      { name: 'empty_parens', type: 'TEXT', defaultValue: '()' },
      { name: 'flag', type: 'INTEGER', defaultValue: 'TRUE' },
      { name: 'raw', type: 'BLOB', defaultValue: "X'00ff'" },
      { name: 'ts', type: 'TEXT', defaultValue: "(strftime('%s','now'))" },
    ]);
    expect(sql).toContain("DEFAULT '(none)'");
    expect(sql).toContain("DEFAULT '()'");
    expect(sql).toContain('DEFAULT TRUE');
    expect(sql).toContain("DEFAULT X'00ff'");
    expect(sql).toContain("DEFAULT (strftime('%s','now'))");
  });
});
