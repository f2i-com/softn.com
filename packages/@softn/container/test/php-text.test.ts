/**
 * Text PHP saves in a SQLite database is text there, for SQLite and for whatever reads the file
 * next, and what an older SoftN saved the wrong way is put right once. On the real engines.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalBackendTransport } from '../src/local-backend-transport';
import { latin1Packed, paramsFromPhp, phpText, sqlFromPhp } from '../src/php-text';
import { loadXdbWasm, XdbSqlManager, type XdbPersistMeta } from '../src/xdb-sql-bridge';
import { fakeSqliteIdb } from './fake-sqlite-idb';

const NAME = 'Zoë O’Brien — 日本';
const BYTES = '\u0000\u00ff\u00e2';
let bindings: Awaited<ReturnType<typeof loadXdbWasm>>;

beforeAll(async () => {
  bindings = await loadXdbWasm({ runtimeUrl: '/runtime/' });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** An image with SQLite's own library, which knows nothing of any of this. */
function image(fill: (db: DatabaseSync) => void, from?: Uint8Array): Uint8Array {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'softn-php-text-'));
  try {
    const file = path.join(dir, 'app.db');
    if (from) fs.writeFileSync(file, from);
    const db = new DatabaseSync(file);
    db.exec('PRAGMA synchronous = OFF');
    fill(db);
    db.close();
    return new Uint8Array(fs.readFileSync(file));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function read(bytes: Uint8Array, sql: string): unknown[] {
  let rows: unknown[] = [];
  image((db) => {
    rows = db.prepare(sql).all().map((row) => ({ ...(row as object) }));
  }, bytes);
  return rows;
}

function manager(bytes: Uint8Array | null, options: { phpStrings?: boolean; meta?: Partial<XdbPersistMeta> } = {}) {
  const kept: Array<{ bytes: Uint8Array; meta: XdbPersistMeta }> = [];
  const sql = new XdbSqlManager({
    bindings,
    phpStrings: options.phpStrings ?? true,
    databases: [{ name: 'app', engine: 'sqlite', file: 'app.db', persist: true }],
    initialPersistedDbs: bytes ? { 'app.db': bytes } : {},
    initialPersistedMeta: bytes ? { 'app.db': { revision: 4, ...options.meta } } : {},
    onPersist: (_key, image, meta) => kept.push({ bytes: image.slice(), meta }),
  });
  const { call } = sql.createZippSqlBridge();
  const { id } = call('sql.open', ['app.db']) as { id: number };
  const ask = (text: string, params?: unknown[]) =>
    call('sql.query', [String(id), text, JSON.stringify(params ?? [])]) as { columns: string[]; rows: unknown[][]; error?: string };
  return { sql, kept, ask };
}

describe('what PHP saves', () => {
  async function run(script: string, seedSql?: string): Promise<{ answer: unknown; file: Uint8Array }> {
    let file = new Uint8Array();
    const transport = new LocalBackendTransport({
      appId: 'php-text',
      storagePrefix: 'php-text:',
      persistStorage: false,
      runtimeUrl: '/runtime/',
      isolation: 'inline',
      binaryFiles: {},
      backend: { runtime: 'php', entry: 'index.php', mode: 'ssr', env: { WHO: NAME } },
      databases: [{ name: 'app', engine: 'sqlite', file: 'app.db', persist: false, ...(seedSql ? { seedSql } : {}) }],
      textFiles: { 'index.php': `<?php\n$db = new PDO('sqlite:app.db');\n$in = json_decode(file_get_contents('php://input'), true);\n${script}` },
    } as never);
    try {
      await transport.ready;
      const response = await transport.fetch({
        method: 'POST',
        path: '/index.php',
        query: '',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: NAME }),
      } as never);
      const exported = await transport.exportDatabase('app.db');
      file = new Uint8Array(exported as Uint8Array);
      return { answer: JSON.parse(new TextDecoder().decode(response.body as Uint8Array)), file };
    } finally {
      transport.dispose();
    }
  }

  it('is text in the file, bound or written into the statement, and comes back as it was', async () => {
    const { answer, file } = await run(`
      $db->exec('CREATE TABLE people (name TEXT, how TEXT)');
      $db->prepare('INSERT INTO people VALUES (?, ?)')->execute([$in['name'], 'bound']);
      $db->prepare('INSERT INTO people VALUES (:name, :how)')->execute([':name' => $in['name'], ':how' => 'named']);
      $db->exec("INSERT INTO people VALUES ('" . $in['name'] . "', 'written')");
      $found = $db->prepare('SELECT how, name, length(name) AS n FROM people WHERE name LIKE ? ORDER BY rowid');
      $found->execute(['%O’Brien — 日_']);
      echo json_encode($found->fetchAll(PDO::FETCH_ASSOC));
    `);
    const rows = ['bound', 'named', 'written'].map((how) => ({ how, name: NAME, n: [...NAME].length }));
    expect(answer).toEqual(rows);
    expect(read(file, 'SELECT how, name, length(name) AS n FROM people')).toEqual(rows);
  });

  it('meets text a seed stored as the text it is', async () => {
    const { answer } = await run(
      `echo json_encode($db->query("SELECT name AS \\"prénom\\" FROM people")->fetchAll(PDO::FETCH_ASSOC));`,
      `CREATE TABLE people (name TEXT); INSERT INTO people VALUES ('${NAME}'), ('café')`
    );
    expect(answer).toEqual([{ prénom: NAME }, { prénom: 'café' }]);
  });

  it('keeps bytes that are no text byte for byte', async () => {
    const { answer, file } = await run(`
      $db->exec('CREATE TABLE files (body BLOB)');
      $s = $db->prepare('INSERT INTO files VALUES (?)');
      $s->bindValue(1, "\\x00\\xff\\xe2", PDO::PARAM_LOB);
      $s->execute();
      $db->exec("INSERT INTO files VALUES ('it''s \\xff')");
      $back = $db->query('SELECT body FROM files ORDER BY rowid')->fetchAll(PDO::FETCH_COLUMN);
      $same = $db->prepare('SELECT count(*) FROM files WHERE body = ?');
      $same->execute(["\\x00\\xff\\xe2"]);
      echo json_encode([bin2hex($back[0]), bin2hex($back[1]), (int) $same->fetchColumn()]);
    `);
    expect(answer).toEqual(['00ffe2', '6974277320ff', 1]);
    expect(read(file, 'SELECT hex(body) AS h FROM files')).toEqual([{ h: '00FFE2' }, { h: '6974277320FF' }]);
  });

  it('what the manifest puts in the environment comes to PHP whole', async () => {
    const { answer } = await run(`echo json_encode(getenv('WHO'));`);
    expect(answer).toBe(NAME);
  });
});

describe('statements from PHP', () => {
  it('leave numbers, names and plain text as they are written', () => {
    const plain = '[1.0, 9007199254740993, "a\\"b", null, true]';
    expect(paramsFromPhp(plain)).toBe(plain);
    expect(paramsFromPhp(`[1.0,9007199254740993,${JSON.stringify(phpText('é'))}]`)).toBe('[1.0,9007199254740993,"é"]');
    expect(paramsFromPhp(`{${JSON.stringify(phpText(':é'))}: "\\u00ff"}`)).toBe('{":é": {"hex":"ff"}}');
  });

  it('are decoded also around a value that is no text', () => {
    const sql = phpText(`INSERT INTO "é" /* l’été */ VALUES ('à', `) + `'\u00ff''')`;
    expect(sqlFromPhp(sql)).toBe(`INSERT INTO "é" /* l’été */ VALUES ('à', x'ff27')`);
  });
});

describe('a database an older SoftN saved for PHP', () => {
  const older = (extra?: (db: DatabaseSync) => void) => image((db) => {
    db.exec(`CREATE TABLE people (id INTEGER PRIMARY KEY, -- ${phpText('l’été')}
 name TEXT UNIQUE, note TEXT, photo BLOB, big)`);
    db.exec(`CREATE TABLE words (word TEXT PRIMARY KEY, n) WITHOUT ROWID`);
    db.exec(`CREATE TABLE log (what TEXT)`);
    db.exec(`CREATE TRIGGER changed AFTER UPDATE ON people BEGIN INSERT INTO log VALUES ('changed'); END`);
    db.exec('BEGIN');
    const add = db.prepare('INSERT INTO people (name, note, photo, big) VALUES (?, ?, ?, ?)');
    add.run(phpText(NAME), 'plain', BYTES, 9007199254740993n);
    // Stored by a seed, which was right.
    add.run('Café', 'naïve’', null, 1n);
    add.run('ascii', BYTES, phpText('é'), 1);
    for (let i = 0; i < 4100; i++) add.run(phpText(`Zoë ${i}`), null, null, i);
    db.prepare('INSERT INTO words VALUES (?, 1), (?, 2)').run(phpText('été'), 'plain');
    extra?.(db);
    db.exec('COMMIT');
  });

  it('is put right once, and says so in what is saved', () => {
    const { sql, kept, ask } = manager(older());
    expect(ask('SELECT id, note, big FROM people WHERE name = ?', [phpText(NAME)]).rows).toEqual([[1, 'plain', expect.anything()]]);
    expect(ask('SELECT count(*) FROM people WHERE name LIKE ?', [phpText('Zoë _%')]).rows).toEqual([[4101]]);
    expect(sql.flush().failures).toEqual([]);
    expect(kept).toHaveLength(1);
    expect(kept[0].meta).toMatchObject({ revision: 5, phpText: 'utf-8' });
    const file = kept[0].bytes;
    expect(read(file, 'SELECT name, note, hex(photo) AS photo, typeof(photo) AS kind, CAST(big AS TEXT) AS big FROM people WHERE id < 3')).toEqual([
      { name: NAME, note: 'plain', photo: '00FFE2', kind: 'blob', big: '9007199254740993' },
      { name: 'Café', note: 'naïve’', photo: '', kind: 'null', big: '1' },
    ]);
    expect(read(file, 'SELECT hex(note) AS note, photo FROM people WHERE id = 3')).toEqual([{ note: '00FFE2', photo: 'é' }]);
    expect(read(file, 'SELECT word FROM words ORDER BY n')).toEqual([{ word: 'été' }, { word: 'plain' }]);
    expect(read(file, "SELECT count(*) AS n FROM people WHERE name GLOB 'Zoë [0-9]*'")).toEqual([{ n: 4100 }]);
    // The app's trigger is there still, and was not told of this.
    expect(read(file, 'SELECT count(*) AS n FROM log')).toEqual([{ n: 0 }]);
    expect(read(file, "SELECT count(*) AS n FROM sqlite_master WHERE type = 'trigger'")).toEqual([{ n: 1 }]);
    expect(read(file, 'PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
    sql.dispose();

    // "Ã©" is what somebody may write about such a fault: from now on it is what it says.
    const next = manager(file, { meta: kept[0].meta });
    next.ask('INSERT INTO log VALUES (?)', [phpText('Ã©')]);
    next.sql.flush();
    const again = manager(next.kept[0].bytes, { meta: next.kept[0].meta });
    expect(again.ask('SELECT what FROM log').rows).toEqual([[phpText('Ã©')]]);
    again.sql.flush();
    expect(again.kept).toEqual([]);
    next.sql.dispose();
    again.sql.dispose();
  });

  it('is left, and read, as it is when it cannot be put right', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const both = older((db) => db.prepare('INSERT INTO people (name) VALUES (?)').run(NAME));
    const named = image((db) => db.exec(`CREATE TABLE people (name TEXT DEFAULT '${phpText('été')}'); INSERT INTO people VALUES ('${phpText(NAME)}')`));
    for (const bytes of [both, named]) {
      const { sql, kept, ask } = manager(bytes);
      expect(ask('SELECT name FROM people WHERE name = ?', [phpText(NAME)]).rows).toEqual([[phpText(NAME)]]);
      sql.flush();
      expect(kept).toEqual([]);
      ask('INSERT INTO people (name) VALUES (?)', [phpText('Åsa')]);
      sql.flush();
      expect(kept[0].meta.phpText).toBeUndefined();
      expect(read(kept[0].bytes, `SELECT count(*) AS n FROM people WHERE name = '${phpText('Åsa')}'`)).toEqual([{ n: 1 }]);
      sql.dispose();
    }
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('is nobody else’s: another language’s text is not touched', () => {
    const bytes = older();
    const { sql, kept, ask } = manager(bytes, { phpStrings: false });
    expect(ask('SELECT name FROM people WHERE id = 1').rows).toEqual([[phpText(NAME)]]);
    sql.flush();
    expect(kept).toEqual([]);
    sql.dispose();
  });
});

describe('over visits', () => {
  /** One visit: what the page answers, once what it wrote is kept. */
  async function visit(storagePrefix: string, storage?: Storage): Promise<unknown> {
    const transport = new LocalBackendTransport({
      appId: 'php-text',
      storagePrefix,
      persistStorage: true,
      ...(storage ? { storage } : {}),
      runtimeUrl: '/runtime/',
      isolation: 'inline',
      binaryFiles: {},
      backend: { runtime: 'php', entry: 'index.php', mode: 'ssr' },
      databases: [{ name: 'app', engine: 'sqlite', file: 'app.db', persist: true }],
      textFiles: { 'index.php': `<?php
        $db = new PDO('sqlite:app.db');
        $db->exec('CREATE TABLE IF NOT EXISTS said (what TEXT)');
        $db->prepare('INSERT INTO said VALUES (?)')->execute(['Ã©']);
        echo json_encode($db->query('SELECT what FROM said')->fetchAll(PDO::FETCH_COLUMN));` },
    } as never);
    try {
      await transport.ready;
      const { body } = await transport.fetch({ method: 'GET', path: '/index.php', query: '', headers: {} } as never);
      await transport.flush();
      return JSON.parse(new TextDecoder().decode(body as Uint8Array));
    } finally {
      transport.dispose();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  it.each(['IndexedDB', 'Web Storage'])('what was saved as text in %s is not taken for an older SoftN’s', async (where) => {
    if (where === 'IndexedDB') vi.stubGlobal('indexedDB', fakeSqliteIdb().factory);
    const storage = where === 'IndexedDB' ? undefined : localStorage;
    expect(await visit(`${where}:`, storage)).toEqual(['Ã©']);
    expect(await visit(`${where}:`, storage)).toEqual(['Ã©', 'Ã©']);
  });
});

it('packs a string a byte to a character', () => {
  expect(latin1Packed(new Uint8Array([0, 255, 65]))).toBe('\u0000\u00ffA');
});
