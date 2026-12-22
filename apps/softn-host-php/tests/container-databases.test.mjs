/**
 * What a container app's stored data goes through on `apps/softn-host-php`: its databases made,
 * seeded and migrated by whichever of several processes gets there first, the SQL a request may run
 * on them, and the files its backend writes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, cpSync, rmSync, existsSync, readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, dirname} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';

const runtimeDir = fileURLToPath(new URL('../runtime/', import.meta.url));
const coreWasmDir = fileURLToPath(new URL('../../../packages/@softn/core/wasm-zipp/', import.meta.url));
const containerDist = fileURLToPath(new URL('../../../packages/@softn/container/dist/', import.meta.url));
const enginesDir = join(containerDist, 'runtime/engines');
const hasCoreWasm = existsSync(join(coreWasmDir, 'zipp_wasm_bg.wasm'));
const hasPhpWasm = existsSync(join(enginesDir, 'zipp-php.wasm'));
const hasRustWasm = existsSync(join(enginesDir, 'zipp-rust.wasm'));
const hasXdb = existsSync(join(enginesDir, 'xdb-wasm.wasm')) && existsSync(join(containerDist, 'index.js'));
const js = {skip: !hasCoreWasm && 'ZIPP WASM engine not built'};
const php = {skip: (!hasCoreWasm || !hasPhpWasm) && 'ZIPP WASM engines not built'};
const rust = {skip: (!hasCoreWasm || !hasRustWasm) && 'ZIPP WASM engines not built'};
const browser = {skip: (!hasCoreWasm || !hasXdb) && 'The browser container is not built'};

const wait = ms => new Promise(done => setTimeout(done, ms));
const sha256 = text => createHash('sha256').update(text, 'utf8').digest('hex');

/** Runs the steps a request brings, `[operation, SQL, params, database]`, and answers what each gave. */
const SQL_BACKEND = `function handleRequest(req) {
  var out = [], open = {};
  JSON.parse(req.body || '[]').forEach(function (step) {
    try {
      var name = step[3] || 'app.db';
      var db = open[name] || (open[name] = sqlite.open(name));
      out.push(step[0] === 'rows' ? db.query(step[1], step[2]).rawRows : db.execute(step[1], step[2]).rows_affected);
    } catch (e) { out.push('refused: ' + e.message); }
  });
  return {status: 200, json: out};
}`;

function makeApp(t, databases, files = {}, backend = {runtime: 'javascript', entry: 'backend/api.js'}) {
  const root = mkdtempSync(join(tmpdir(), 'softn-container-db-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  for (const dir of ['wasm', 'private/data', 'app']) mkdirSync(join(root, dir), {recursive: true});
  cpSync(runtimeDir, root, {recursive: true});
  copyFileSync(join(coreWasmDir, 'zipp_wasm.js'), join(root, 'wasm/zipp_wasm.mjs'));
  copyFileSync(join(coreWasmDir, 'zipp_wasm_bg.wasm'), join(root, 'wasm/zipp_wasm_bg.wasm'));
  writeFileSync(join(root, 'private/config.json'), JSON.stringify({
    development: false, keyHex: 'a'.repeat(64), appId: 'data-test', capabilities: [],
    cryptoDomains: {hmac: 'data-test:hmac:v1', seal: 'data-test:seal:v1'}, trustedProxies: [],
  }));
  const app = {
    root,
    data: join(root, 'private/data'),
    database: join(root, 'private/data/databases/app.db'),
    /** Put a version of the app in place: its declared databases and its files. */
    release(declared, more = {}) {
      const manifest = {
        engine: 2, id: 'data-test', name: 'Data test', version: '1.0.0', main: 'public/index.html', frontendRoot: 'public',
        backend: {mode: 'api', routes: ['/api/'], ...backend},
        ...(declared ? {databases: declared} : {}),
      };
      for (const [name, content] of Object.entries({'manifest.json': JSON.stringify(manifest), 'public/index.html': '<!doctype html>', ...more})) {
        const file = join(root, 'app', name);
        mkdirSync(dirname(file), {recursive: true});
        writeFileSync(file, content);
      }
    },
  };
  app.release(databases, {...(backend.runtime === 'javascript' ? {'backend/api.js': SQL_BACKEND} : {}), ...files});
  return app;
}

/** One request, in a process of its own as PHP starts it. */
function start(app, {path = '/api/data', body = '', env = {}} = {}) {
  const child = spawn(process.execPath, [join(app.root, 'runner.mjs')], {
    env: {...process.env, SOFTN_BACKEND_ROOT: app.root, SOFTN_CONTAINER_ENGINES_DIR: enginesDir, NODE_NO_WARNINGS: '1', ...env},
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', text => { stdout += text; });
  child.stderr.setEncoding('utf8').on('data', text => { stderr += text; });
  child.stdin.on('error', () => {});
  child.stdin.end(JSON.stringify({
    path, method: body ? 'POST' : 'GET', queryString: '', headers: {}, bodyBase64: Buffer.from(body).toString('base64'), client_ip: '127.0.0.1',
  }));
  const answer = new Promise(done => child.on('close', () => {
    const parsed = stdout ? JSON.parse(stdout) : {status: 0};
    done({
      status: parsed.status, stderr, diagnostic: parsed.body?.diagnostic, code: parsed.body?.code,
      text: typeof parsed.bodyBase64 === 'string' ? Buffer.from(parsed.bodyBase64, 'base64').toString('utf8') : JSON.stringify(parsed.body),
    });
  }));
  return {child, answer};
}
const ask = (app, options) => start(app, options).answer;

/** The steps' results, each request answering 200. */
async function sql(app, ...steps) {
  const answer = await ask(app, {body: JSON.stringify(steps)});
  assert.equal(answer.status, 200, answer.text + answer.stderr);
  return JSON.parse(answer.text);
}

/** Read the database itself, past the app. */
function inspect(file, read) {
  const db = new DatabaseSync(file);
  try { return read(db); } finally { db.close(); }
}
const plain = rows => rows.map(row => ({...row}));

// ── Made and seeded once ──

const NOTES = "CREATE TABLE notes(id INTEGER PRIMARY KEY, title TEXT);INSERT INTO notes(title) VALUES('one'),('two'),('three');";

test('first requests that arrive together seed a new database once, and none is refused', js, async t => {
  for (let round = 0; round < 3; round += 1) {
    const app = makeApp(t, [{name: 'app', file: 'app.db', seedSql: NOTES}]);
    const answers = await Promise.all([1, 2, 3, 4, 5, 6].map(() => ask(app, {body: JSON.stringify([['rows', 'SELECT title FROM notes ORDER BY id']])})));
    assert.deepEqual(answers.map(a => a.status), [200, 200, 200, 200, 200, 200], answers.map(a => a.text + a.stderr).join('\n'));
    for (const answer of answers) assert.deepEqual(JSON.parse(answer.text), [[['one'], ['two'], ['three']]]);
  }
});

test('a request that finds a new database file in use waits for it', js, async t => {
  const app = makeApp(t, [{name: 'app', file: 'app.db', seedSql: NOTES}]);
  // As when two requests are the first to come: the other one has made the rate limiter's database and is writing it.
  const other = new DatabaseSync(join(app.data, 'container-rate.sqlite'));
  other.exec('PRAGMA busy_timeout=3000; CREATE TABLE t(a); BEGIN IMMEDIATE; INSERT INTO t VALUES(1);');
  const asked = ask(app, {body: JSON.stringify([['rows', 'SELECT count(*) FROM notes']])});
  await wait(1500);
  other.exec('COMMIT');
  other.close();
  const answer = await asked;
  assert.equal(answer.status, 200, answer.text + answer.stderr);
});

test('a request that waits for another process to set a database up is told to retry, and removes nothing', js, async t => {
  const app = makeApp(t, [{name: 'app', file: 'app.db', seedSql: NOTES}]);
  mkdirSync(join(app.data, 'container-locks'), {recursive: true});
  mkdirSync(dirname(app.database), {recursive: true});
  const other = new DatabaseSync(join(app.data, 'container-locks/app.db.lock'));
  other.exec('BEGIN IMMEDIATE');
  // Where the other process has got to: its database half made.
  writeFileSync(`${app.database}.softn_new`, 'unfinished');
  const refused = await ask(app);
  assert.equal(refused.status, 503, refused.text);
  assert.equal(refused.code, 'database_busy');
  assert.equal(readFileSync(`${app.database}.softn_new`, 'utf8'), 'unfinished');
  other.close();
  // The other process ended without finishing: the next request starts again and loses nothing.
  assert.deepEqual(await sql(app, ['rows', 'SELECT count(*) FROM notes']), [[[3]]]);
  assert.ok(!existsSync(`${app.database}.softn_new`));
});

test('a process killed in the middle of a seed shuts nobody out and leaves nothing half made', js, async t => {
  const endless = "CREATE TABLE notes(id INTEGER PRIMARY KEY, title TEXT);INSERT INTO notes(title) VALUES('half');"
    + 'CREATE TABLE sink(n);INSERT INTO sink WITH RECURSIVE c(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM c WHERE n<900000000) SELECT count(*) FROM c;';
  const app = makeApp(t, [{name: 'app', file: 'app.db', seedSql: endless}]);
  const killed = start(app);
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline && !(existsSync(dirname(app.database)) && readdirSync(dirname(app.database)).some(name => name.startsWith('app.db')))) await wait(20);
  await wait(300);
  killed.child.kill('SIGKILL');
  await killed.answer;
  assert.ok(!existsSync(app.database), 'the unfinished database is not in place');
  app.release([{name: 'app', file: 'app.db', seedSql: NOTES}]);
  const started = Date.now();
  assert.deepEqual(await sql(app, ['rows', 'SELECT title FROM notes ORDER BY id']), [[['one'], ['two'], ['three']]]);
  assert.ok(Date.now() - started < 4000, 'its lock went with it');
  assert.deepEqual(readdirSync(dirname(app.database)).filter(name => name.includes('softn_new')), []);
});

test('a seed that fails leaves no database, and one that already holds records is not seeded again', js, async t => {
  const app = makeApp(t, [{name: 'app', file: 'app.db', seedSql: `${NOTES}INSERT INTO nowhere VALUES(1);`}]);
  assert.equal((await ask(app)).status, 503);
  assert.ok(!existsSync(app.database));
  app.release([{name: 'app', file: 'app.db', seedSql: NOTES}]);
  await sql(app, ['run', "INSERT INTO notes(title) VALUES('mine')"]);
  // As after a restore: the records are there, the host's own mark is not.
  rmSync(`${app.database}.softn_seeded`);
  assert.deepEqual(await sql(app, ['rows', 'SELECT title FROM notes ORDER BY id']), [[['one'], ['two'], ['three'], ['mine']]]);
});

// ── Declared migrations ──

const ADD_DONE = 'ALTER TABLE notes ADD COLUMN done INTEGER NOT NULL DEFAULT 0;';
const ADD_TAG = "ALTER TABLE notes ADD COLUMN tag TEXT;\nUPDATE notes SET tag='seen';";
const MIGRATED = {
  name: 'app', file: 'app.db', seedSql: NOTES, schemaVersion: 3,
  migrations: [{version: 3, file: 'backend/migrations/003.sql'}, {version: 2, sql: ADD_DONE}],
};
const ledger = file => inspect(file, db => ({
  rows: plain(db.prepare('SELECT version, checksum, file FROM _softn_migrations ORDER BY version').all()),
  version: db.prepare('PRAGMA user_version').get().user_version,
}));

test('a new database gets its seeds and then every declared migration, in order', js, async t => {
  const app = makeApp(t, [MIGRATED], {'backend/migrations/003.sql': `\ufeff${ADD_TAG}`});
  assert.deepEqual(await sql(app, ['rows', 'SELECT title, done, tag FROM notes WHERE id=1']), [[['one', 0, 'seen']]]);
  assert.deepEqual(ledger(app.database), {
    version: 3,
    // The checksum is of the text, without a byte order mark: the browser's container writes the same one.
    rows: [{version: 2, checksum: sha256(ADD_DONE), file: null}, {version: 3, checksum: sha256(ADD_TAG), file: 'backend/migrations/003.sql'}],
  });
});

test('an update that declares a migration upgrades the live database once, whoever asks first', js, async t => {
  const app = makeApp(t, [{name: 'app', file: 'app.db', seedSql: NOTES}]);
  await sql(app, ['run', "INSERT INTO notes(title) VALUES('mine')"]);
  app.release([MIGRATED], {'backend/migrations/003.sql': ADD_TAG});
  const answers = await Promise.all([1, 2, 3, 4].map(() => ask(app, {body: JSON.stringify([['rows', 'SELECT title, done, tag FROM notes ORDER BY id']])})));
  for (const answer of answers) {
    assert.equal(answer.status, 200, answer.text + answer.stderr);
    assert.deepEqual(JSON.parse(answer.text), [[['one', 0, 'seen'], ['two', 0, 'seen'], ['three', 0, 'seen'], ['mine', 0, 'seen']]]);
  }
  assert.equal(ledger(app.database).version, 3);
  // Not run again: a migration's UPDATE would undo what the app has changed since.
  await sql(app, ['run', "UPDATE notes SET tag='changed'"]);
  assert.deepEqual(await sql(app, ['rows', 'SELECT DISTINCT tag FROM notes']), [[['changed']]]);
});

test('a migration that fails puts back the ones before it, and the live database serves again once it is right', js, async t => {
  const app = makeApp(t, [{name: 'app', file: 'app.db', seedSql: NOTES}]);
  await sql(app, ['run', "INSERT INTO notes(title) VALUES('mine')"]);
  app.release([MIGRATED], {'backend/migrations/003.sql': 'ALTER TABLE notes ADD COLUMN tag TEXT;UPDATE missing SET a=1;'});
  const failed = await ask(app);
  assert.equal(failed.status, 503);
  assert.equal(failed.diagnostic, 'database_migrations');
  assert.match(failed.stderr, /startup stage database_migrations: Migration v3 \(003\.sql\) for database "app\.db" failed: no such table: missing/);
  assert.deepEqual(inspect(app.database, db => ({
    columns: db.prepare('PRAGMA table_info(notes)').all().map(column => column.name),
    ledger: db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='_softn_migrations'").get().n,
    version: db.prepare('PRAGMA user_version').get().user_version,
    rows: db.prepare('SELECT count(*) AS n FROM notes').get().n,
  })), {columns: ['id', 'title'], ledger: 0, version: 0, rows: 4});
  app.release([MIGRATED], {'backend/migrations/003.sql': ADD_TAG});
  assert.deepEqual(await sql(app, ['rows', "SELECT title, done, tag FROM notes WHERE title='mine'"]), [[['mine', 0, 'seen']]]);
});

test('a migration changed after it was applied is refused, and one that ends the transaction it runs in', js, async t => {
  const app = makeApp(t, [MIGRATED], {'backend/migrations/003.sql': ADD_TAG});
  await sql(app, ['rows', 'SELECT 1']);
  app.release([MIGRATED], {'backend/migrations/003.sql': `${ADD_TAG} -- edited`});
  const changed = await ask(app);
  assert.deepEqual([changed.status, changed.diagnostic], [503, 'database_migrations']);
  assert.match(changed.stderr, /Migration v3 checksum mismatch for database "app\.db"/);

  for (const text of ['COMMIT;', 'BEGIN;', 'SAVEPOINT mine;', 'CREATE TABLE _mine(a);', 'ALTER TABLE notes RENAME TO "_notes";', 'DROP TABLE _softn_migrations;', "UPDATE _softn_migrations SET checksum='x';"]) {
    app.release([{...MIGRATED, migrations: [...MIGRATED.migrations, {version: 4, sql: `UPDATE notes SET tag='left';${text}`}]}], {'backend/migrations/003.sql': ADD_TAG});
    const refused = await ask(app);
    assert.deepEqual([refused.status, refused.diagnostic], [503, 'database_migrations'], text);
    assert.deepEqual(inspect(app.database, db => plain(db.prepare('SELECT DISTINCT tag FROM notes').all())), [{tag: 'seen'}], text);
    assert.equal(ledger(app.database).version, 3, text);
  }
});

test('a seed written in the manifest is no file name, however long it is', js, async t => {
  // Past what any system takes for a path: Linux refused one of 256 bytes, and the app never started.
  const titles = Array.from({length: 4000}, (_, i) => `note ${i}`);
  const count = [['rows', 'SELECT count(*) FROM notes']];
  const inSql = `CREATE TABLE notes(id INTEGER PRIMARY KEY, title TEXT);INSERT INTO notes(title) VALUES${titles.map(title => `('${title}')`).join(',')};`;
  assert.deepEqual(await sql(makeApp(t, [{name: 'app', file: 'app.db', seedSql: inSql}]), ...count), [[[4000]]]);
  const inJson = JSON.stringify({notes: titles.map((title, i) => ({id: i + 1, title}))});
  assert.deepEqual(await sql(makeApp(t, [{name: 'app', file: 'app.db', seedJson: inJson}]), ...count), [[[4000]]]);
});

test('a parent rebuilt by a migration keeps its children', js, async t => {
  const seedSql = `CREATE TABLE lists(id INTEGER PRIMARY KEY, name TEXT, kind TEXT);
    CREATE TABLE items(id INTEGER PRIMARY KEY, list_id INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE, text TEXT);
    INSERT INTO lists VALUES(1,'home','h'),(2,'work','w');
    INSERT INTO items(list_id, text) VALUES(1,'milk'),(1,'bread'),(2,'report');`;
  // The usual way to change a column in SQLite: a new table, the rows, the old one dropped, its name.
  const rebuild = `CREATE TABLE lists_new(id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL);
    INSERT INTO lists_new SELECT id, name, CASE kind WHEN 'h' THEN 'private' ELSE 'shared' END FROM lists;
    DROP TABLE lists;
    ALTER TABLE lists_new RENAME TO lists;`;
  const live = makeApp(t, [{name: 'app', file: 'app.db', seedSql}]);
  await sql(live, ['run', "INSERT INTO items(list_id, text) VALUES(2,'mine')"]);
  const next = [{name: 'app', file: 'app.db', seedSql, migrations: [{version: 2, sql: rebuild}]}];
  live.release(next);
  const read = ['rows', 'SELECT l.kind, i.text FROM items i JOIN lists l ON l.id=i.list_id ORDER BY i.id'];
  assert.deepEqual(await sql(live, read), [[['private', 'milk'], ['private', 'bread'], ['shared', 'report'], ['shared', 'mine']]]);
  assert.deepEqual(await sql(makeApp(t, next), read), [[['private', 'milk'], ['private', 'bread'], ['shared', 'report']]]);

  // On again for the app: the request that migrated and the ones after it.
  const fresh = makeApp(t, next);
  for (let i = 0; i < 2; i += 1) {
    assert.match((await sql(fresh, ['run', "INSERT INTO items(list_id, text) VALUES(99,'orphan')"]))[0], /refused: FOREIGN KEY constraint failed/);
  }
  assert.deepEqual(await sql(fresh, ['run', 'DELETE FROM lists WHERE id=1'], ['rows', 'SELECT text FROM items']), [1, [['report']]]);
});

test('an app cannot write the ledger of its migrations', js, async t => {
  const app = makeApp(t, [MIGRATED], {'backend/migrations/003.sql': ADD_TAG});
  await sql(app, ['rows', 'SELECT 1']);
  const before = ledger(app.database);
  const attempts = [
    'DELETE FROM _softn_migrations', "UPDATE _softn_migrations SET checksum='x'", 'DROP TABLE _softn_migrations',
    "INSERT INTO _softn_migrations VALUES(9,'x',NULL,'x')", 'ALTER TABLE _softn_migrations RENAME TO mine',
    'ALTER TABLE _softn_migrations ADD COLUMN mine', 'CREATE TRIGGER t AFTER INSERT ON _softn_migrations BEGIN DELETE FROM notes; END',
    'CREATE INDEX i ON _softn_migrations(version)',
  ];
  const steps = attempts.flatMap(text => [['run', text], ['rows', text]]);
  steps.push(['rows', "INSERT INTO _softn_migrations VALUES(9,'x',NULL,'x') RETURNING version"], ['run', "INSERT INTO notes(title) VALUES('after')"]);
  const answers = await sql(app, ...steps);
  assert.equal(answers.pop(), 1);
  for (const [i, answer] of answers.entries()) assert.match(String(answer), /^refused: /, steps[i][1]);
  // SQLite takes this one as it is written, and it may do nothing when it is set off.
  const trigger = await sql(app, ['run', 'CREATE TRIGGER t AFTER INSERT ON notes BEGIN DELETE FROM _softn_migrations; END'], ['run', "INSERT INTO notes(title) VALUES('x')"]);
  assert.match(String(trigger[1]), /^refused: /);
  assert.deepEqual(ledger(app.database), before);
});

test('a migration the deadline stops is written down, and after three stops waits for the operator', js, async t => {
  const slow = 'CREATE TABLE sums AS WITH RECURSIVE c(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM c WHERE n<900000000) SELECT count(*) AS n FROM c;';
  const app = makeApp(t, [{name: 'app', file: 'app.db', seedSql: NOTES}]);
  await sql(app, ['run', "INSERT INTO notes(title) VALUES('mine')"]);
  app.release([{name: 'app', file: 'app.db', seedSql: NOTES, migrations: [{version: 2, file: 'backend/002.sql'}]}], {'backend/002.sql': slow});
  const note = join(app.data, 'migration-stopped.json');
  for (let stops = 1; stops <= 3; stops += 1) {
    await ask(app, {env: {SOFTN_RUNNER_DEADLINE_MS: '1500'}});
    assert.deepEqual(JSON.parse(readFileSync(note, 'utf8')), {name: 'app.db v2', sha256: sha256(slow), stops});
  }
  const refused = await ask(app);
  assert.deepEqual([refused.status, refused.diagnostic], [503, 'migration_stopped']);
  assert.match(refused.stderr, /startup stage migration_stopped: Migration 002\.sql was stopped at the deadline 3 times and is not started again until it changes/);
  // Changed, it is another migration: it runs, and the note goes.
  app.release([{name: 'app', file: 'app.db', seedSql: NOTES, migrations: [{version: 2, file: 'backend/002.sql'}]}], {'backend/002.sql': ADD_DONE});
  assert.deepEqual(await sql(app, ['rows', "SELECT title, done FROM notes WHERE title='mine'"]), [[['mine', 0]]]);
  assert.ok(!existsSync(note));
});

test('a database moves between this host and the browser container with nothing left to migrate', browser, async t => {
  const {XdbSqlManager, loadXdbWasm} = await import(pathToFileURL(join(containerDist, 'index.js')).href);
  const bindings = await loadXdbWasm({explicitSource: join(enginesDir, 'xdb-wasm.wasm'), glueUrl: pathToFileURL(join(enginesDir, 'xdb-wasm.glue.js')).href});
  const declared = {...MIGRATED, engine: 'sqlite', persist: true};
  const textFiles = {'backend/migrations/003.sql': ADD_TAG};
  const describe = file => inspect(file, db => ({
    ledger: plain(db.prepare('SELECT version, checksum, file FROM _softn_migrations ORDER BY version').all()),
    ledgerTable: plain(db.prepare('PRAGMA table_info(_softn_migrations)').all()),
    version: db.prepare('PRAGMA user_version').get().user_version,
    notes: plain(db.prepare('SELECT * FROM notes ORDER BY id').all()),
  }));

  // From the browser to this host.
  const made = new XdbSqlManager({bindings, databases: [declared], textFiles});
  const handle = made.open('app.db').id;
  assert.equal(made.execute(handle, "UPDATE notes SET tag='browser'").rows_affected, 3);
  const app = makeApp(t, [MIGRATED], textFiles);
  mkdirSync(dirname(app.database), {recursive: true});
  writeFileSync(app.database, made.exportBytes('app.db'));
  const arrived = describe(app.database);
  assert.deepEqual(await sql(app, ['rows', 'SELECT DISTINCT tag FROM notes']), [[['browser']]]);
  assert.deepEqual(describe(app.database), arrived);

  // And from this host to the browser.
  const own = makeApp(t, [MIGRATED], textFiles);
  await sql(own, ['run', "UPDATE notes SET tag='host'"]);
  assert.deepEqual(describe(own.database).ledger, arrived.ledger);
  assert.deepEqual(describe(own.database).ledgerTable, arrived.ledgerTable);
  const bytes = inspect(own.database, db => {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    return new Uint8Array(readFileSync(own.database));
  });
  // The browser's engine reads a database in rollback mode; the header says which one it is in.
  bytes[18] = bytes[19] = 1;
  const moved = new XdbSqlManager({bindings, databases: [declared], textFiles, initialPersistedDbs: {'app.db': bytes}});
  const there = moved.open('app.db');
  assert.equal(there.error, undefined);
  assert.deepEqual(moved.query(there.id, 'SELECT DISTINCT tag FROM notes').rows, [['host']]);
});

// ── Which database a name is ──

test('another name reaches the one declared database, and a copy is the copy', js, async t => {
  const bundled = join(mkdtempSync(join(tmpdir(), 'softn-bundled-db-')), 'maps.db');
  t.after(() => rmSync(dirname(bundled), {recursive: true, force: true}));
  inspect(bundled, db => db.exec("PRAGMA page_size=1024;CREATE TABLE places(name);INSERT INTO places VALUES('here')"));
  const app = makeApp(t, [{name: 'shop', file: 'shop.db', seedSql: NOTES}], {
    'maps.db': readFileSync(bundled),
    'backend/api.js': SQL_BACKEND.replace('var out = []', "if (req.path === '/api/copy') return {status: 200, json: JSON.parse(__zippHostCall('app.sql.copy', req.body || 'shop.db', 'shop-draft.db', ''))};\n  var out = []"),
  });
  const titles = 'SELECT count(*) FROM notes';
  // A name with "sim" in it too, which used to be taken for a copy.
  assert.deepEqual(await sql(app, ['rows', titles, [], 'simplecrm'], ['rows', titles, [], 'my_database'], ['rows', titles, [], 'shop']), [[[3]], [[3]], [[3]]]);
  assert.match((await ask(app, {path: '/api/copy'})).text, /^\{"bytes":\d+\}$/);
  assert.deepEqual(await sql(app, ['run', 'DELETE FROM notes', [], 'shop-draft.db'], ['rows', titles, [], 'shop-draft.db'], ['rows', titles, [], 'shop.db']), [3, [[0]], [[3]]]);
  // The bundle's own, never opened, over a copy whose pages have another size.
  assert.match((await ask(app, {path: '/api/copy', body: 'maps.db'})).text, /^\{"bytes":\d+\}$/);
  const places = 'SELECT name FROM places';
  assert.deepEqual(await sql(app, ['rows', places, [], 'shop-draft.db'], ['rows', places, [], 'maps.db']), [[['here']], [['here']]]);
});

test('a copy taken while others read and write is whole, and goes over an earlier one', js, async t => {
  const app = makeApp(t, [{name: 'shop', file: 'shop.db', seedSql: NOTES}], {
    'backend/api.js': SQL_BACKEND.replace('var out = []', "if (req.path === '/api/copy') return {status: 200, json: JSON.parse(__zippHostCall('app.sql.copy', 'shop.db', 'shop-draft.db', ''))};\n  var out = []"),
  });
  const count = 'SELECT count(*) FROM notes';
  assert.deepEqual(await sql(app, ['rows', count]), [[[3]]]);
  // Another request that is reading keeps what is written after it in the database's log.
  const live = join(app.data, 'databases/shop.db');
  const reader = new DatabaseSync(live);
  try {
    reader.exec('BEGIN');
    reader.prepare(count).get();
    for (const total of [4, 5]) {
      await sql(app, ['run', "INSERT INTO notes(title) VALUES('later')"]);
      assert.match((await ask(app, {path: '/api/copy'})).text, /^\{"bytes":\d+\}$/);
      assert.deepEqual(await sql(app, ['rows', count, [], 'shop-draft.db'], ['run', 'DELETE FROM notes', [], 'shop-draft.db'], ['rows', count]), [[[total]], total, [[total]]]);
    }
  } finally {
    // Before the app's folder is removed: Windows keeps a file that is open.
    reader.close();
  }
  assert.deepEqual(readdirSync(join(app.data, 'databases')).filter(name => name.includes('softn_new')), []);
});

// ── What a statement answers ──

/** A PHP backend that answers what `$steps` gave, by name. */
const phpSteps = steps => `<?php
$pdo = new PDO('sqlite:app.db');
$pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_SILENT);
$out = [];
${steps}
echo json_encode($out);`;
const PHP = {runtime: 'php', entry: 'backend/index.php'};

test('a write with RETURNING through PDO answers its rows, rowCount() and lastInsertId()', php, async t => {
  const app = makeApp(t, [{name: 'app', file: 'app.db', seedSql: NOTES}], {'backend/index.php': phpSteps(`
$s = $pdo->query("INSERT INTO notes(title) VALUES('four') RETURNING id, title");
$out['query'] = [$s->fetchAll(PDO::FETCH_ASSOC), $s->rowCount(), $pdo->lastInsertId()];
$s = $pdo->prepare("INSERT INTO notes(title) VALUES(?),(?) RETURNING id");
$s->execute(['five', 'six']);
$out['prepared'] = [$s->fetchAll(PDO::FETCH_COLUMN), $s->rowCount(), $pdo->lastInsertId()];
$s = $pdo->prepare("UPDATE notes SET title='x' WHERE id>:id RETURNING id");
$s->execute([':id' => 4]);
$out['update'] = [$s->fetchAll(PDO::FETCH_COLUMN), $s->rowCount(), $pdo->lastInsertId()];
$s = $pdo->query("WITH v(t) AS (SELECT 'seven') INSERT INTO notes(title) SELECT t FROM v RETURNING id");
$out['with'] = [$s->fetchAll(PDO::FETCH_COLUMN), $s->rowCount(), $pdo->lastInsertId()];
$s = $pdo->query("DELETE FROM notes WHERE id=99 RETURNING id");
$out['none'] = [$s->fetchAll(PDO::FETCH_COLUMN), $s->rowCount(), $pdo->lastInsertId()];
$s = $pdo->query("SELECT id FROM notes WHERE title='insert' OR id=1");
$out['read'] = [$s->fetchAll(PDO::FETCH_COLUMN), $s->rowCount(), $pdo->lastInsertId()];
$out['reserved'] = $pdo->query("INSERT INTO _mine(a) VALUES(1) RETURNING a") === false;
$out['count'] = $pdo->query("SELECT count(*) FROM notes")->fetchColumn();`)}, PHP);
  const answer = await ask(app);
  assert.equal(answer.status, 200, answer.text + answer.stderr);
  assert.deepEqual(JSON.parse(answer.text), {
    query: [[{id: 4, title: 'four'}], 1, '4'],
    prepared: [[5, 6], 2, '6'],
    update: [[5, 6], 2, '6'],
    with: [[7], 1, '7'],
    none: [[], 0, '7'],
    read: [[1], 1, '7'],
    reserved: true,
    count: 7,
  });
});

test('a write whose rows are too large to give is undone, as the app is told it failed', js, async t => {
  const app = makeApp(t, [{name: 'app', file: 'app.db', seedSql: NOTES}]);
  const many = 'WITH RECURSIVE c(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM c WHERE n<10001) INSERT INTO notes(title) SELECT n FROM c';
  const answers = await sql(app,
    ['rows', many + ' RETURNING id'], ['rows', 'SELECT count(*) FROM notes'],
    // In the app's own transaction only that statement is.
    ['run', 'BEGIN'], ['run', "INSERT INTO notes(title) VALUES('mine')"], ['rows', many + ' RETURNING id'], ['run', 'COMMIT'],
    ['rows', 'SELECT count(*) FROM notes']);
  assert.match(answers[0], /^refused: SQL query exceeded row limit/);
  assert.match(answers[4], /^refused: SQL query exceeded row limit/);
  assert.deepEqual([answers[1], answers[6]], [[[3]], [[4]]]);
});

test('a statement asked as a query cannot put a table in the host\'s namespace', js, async t => {
  const app = makeApp(t, [{name: 'app', file: 'app.db', seedSql: NOTES}]);
  const answers = await sql(app,
    ['rows', 'ALTER TABLE notes RENAME TO _notes'],
    ['rows', 'ALTER TABLE notes RENAME TO "\t_notes"'],
    ['rows', 'CREATE TABLE _mine(a)'],
    ['rows', 'CREATE TABLE " _mine"(a)'],
    ['rows', "SELECT name FROM sqlite_master WHERE type='table'"]);
  for (const answer of answers.slice(0, 4)) assert.match(String(answer), /^refused: /);
  assert.deepEqual(answers[4], [['notes']]);
});

test('every statement given to PDO exec() runs, a trigger among them', php, async t => {
  const app = makeApp(t, [{name: 'app', file: 'app.db', seedSql: NOTES}], {'backend/index.php': phpSteps(`
$out['two'] = [$pdo->exec("INSERT INTO notes(title) VALUES('a;b'); INSERT INTO notes(title) VALUES('c'),('d');"), $pdo->lastInsertId()];
$out['schema'] = $pdo->exec("CREATE TABLE log(n); /* ; */ CREATE TRIGGER count_notes AFTER INSERT ON notes BEGIN INSERT INTO log VALUES(new.id); UPDATE log SET n=n+1; END; -- done;") !== false;
$out['trigger'] = $pdo->exec("CREATE TRIGGER gone AFTER DELETE ON notes BEGIN INSERT INTO log VALUES(0); END") !== false;
$out['one'] = [$pdo->exec("INSERT INTO notes(title) VALUES('e') ; "), $pdo->lastInsertId()];
$out['reserved'] = $pdo->exec("INSERT INTO notes(title) VALUES('f'); ALTER TABLE notes RENAME TO ' _x'") === false;
$out['transaction'] = $pdo->exec("BEGIN; INSERT INTO notes(title) VALUES('g'); ROLLBACK;") !== false;
$out['log'] = $pdo->query("SELECT n FROM log")->fetchAll(PDO::FETCH_COLUMN);
$out['titles'] = $pdo->query("SELECT title FROM notes ORDER BY id")->fetchAll(PDO::FETCH_COLUMN);`)}, PHP);
  const answer = await ask(app);
  assert.equal(answer.status, 200, answer.text + answer.stderr);
  assert.deepEqual(JSON.parse(answer.text), {
    two: [2, '6'], schema: true, trigger: true, one: [1, '7'], reserved: true, transaction: true, log: [8],
    titles: ['one', 'two', 'three', 'a;b', 'c', 'd', 'e'],
  });
});

// ── The files a backend writes ──

const FILES_PHP = `<?php
$do = json_decode(file_get_contents('php://input'), true) ?: [];
$out = [];
foreach ($do as $step) {
  if ($step[0] === 'write') $out[] = file_put_contents($step[1], isset($step[3]) ? str_repeat($step[2], $step[3]) : $step[2]) !== false;
  if ($step[0] === 'many') { for ($i = 0; $i < $step[2]; $i++) file_put_contents($step[1] . $i . '.txt', 'x'); $out[] = true; }
  if ($step[0] === 'delete') $out[] = unlink($step[1]);
  if ($step[0] === 'read') $out[] = file_exists($step[1]) ? substr(file_get_contents($step[1]), 0, 20) : null;
}
echo json_encode($out);`;
const files = (app, ...steps) => ask(app, {body: JSON.stringify(steps)});
const store = app => join(app.data, 'php-overlay.json');
/** The backend's own folder holds `data/`: PHP's relative names start from the script. */
const FILES_APP = {'server.php': FILES_PHP, 'data/shipped.txt': 'shipped'};
const FILES_BACKEND = {runtime: 'php', entry: 'server.php'};
const NOT_SAVED = {error: 'The files this request wrote could not be saved.', code: 'files_not_saved'};

test('files past the size kept are refused with a 500, and the ones saved before stay', php, async t => {
  const app = makeApp(t, null, FILES_APP, FILES_BACKEND);
  // 11 MB is 14.7 MB as it is stored, of the 16 there are.
  assert.equal((await files(app, ['write', 'data/large.bin', 'a', 11_000_000], ['write', 'data/small.txt', 'first'])).status, 200);
  const saved = readFileSync(store(app), 'utf8');
  const refused = await files(app, ['write', 'data/more.bin', 'b', 2_000_000], ['write', 'data/small.txt', 'second']);
  assert.equal(refused.status, 500);
  assert.deepEqual(JSON.parse(refused.text), NOT_SAVED);
  assert.match(refused.stderr, /softn: container files not saved: the app's files would take \d+ bytes, more than the 16777216 kept/);
  assert.equal(readFileSync(store(app), 'utf8'), saved);

  // Written over and deleted as before, a file of the bundle too.
  const changed = await files(app, ['write', 'data/small.txt', 'third'], ['delete', 'data/shipped.txt']);
  assert.deepEqual([changed.status, JSON.parse(changed.text)], [200, [true, true]]);
  assert.deepEqual(JSON.parse((await files(app, ['read', 'data/small.txt'], ['read', 'data/shipped.txt'], ['read', 'data/large.bin'])).text), ['third', null, 'a'.repeat(20)]);
  assert.equal((await files(app, ['delete', 'data/large.bin'])).status, 200);
  assert.equal((await files(app, ['write', 'data/more.bin', 'b', 2_000_000])).status, 200);
});

test('files past the number kept are refused with a 500, and a full store can still be changed', php, async t => {
  const app = makeApp(t, null, FILES_APP, FILES_BACKEND);
  const names = Array.from({length: 4096}, (_, i) => `data/${i}.txt`);
  writeFileSync(store(app), JSON.stringify({writes: Object.fromEntries(names.map(name => [name, 'eA=='])), deleted: [], dirs: []}));
  const saved = readFileSync(store(app), 'utf8');
  const refused = await files(app, ['write', 'data/0.txt', 'changed'], ['write', 'data/new.txt', 'x']);
  assert.deepEqual([refused.status, JSON.parse(refused.text)], [500, NOT_SAVED]);
  assert.equal(readFileSync(store(app), 'utf8'), saved);
  assert.equal((await files(app, ['write', 'data/0.txt', 'changed'], ['delete', 'data/shipped.txt'])).status, 200);
  assert.equal((await files(app, ['delete', 'data/1.txt'], ['delete', 'data/2.txt'])).status, 200);
  assert.equal((await files(app, ['write', 'data/new.txt', 'new'])).status, 200);
  assert.deepEqual(JSON.parse((await files(app, ['read', 'data/0.txt'], ['read', 'data/1.txt'], ['read', 'data/new.txt'], ['read', 'data/4095.txt'])).text), ['changed', null, 'new', 'x']);
});

test('files that cannot be put in the store are refused with a 500', php, async t => {
  const app = makeApp(t, null, FILES_APP, FILES_BACKEND);
  // A folder in the place of the store's lock file: nobody can take it, whoever the test runs as.
  mkdirSync(`${store(app)}.lock`);
  const refused = await files(app, ['write', 'data/a.txt', 'x']);
  assert.deepEqual([refused.status, JSON.parse(refused.text)], [500, NOT_SAVED]);
  assert.match(refused.stderr, /softn: container files not saved: /);
  assert.ok(!existsSync(store(app)));
  // A request that changes no file has nothing to save.
  assert.equal((await files(app, ['read', 'data/shipped.txt'])).status, 200);
});

test('files an app makes and deletes again do not fill its store', php, async t => {
  const app = makeApp(t, null, FILES_APP, FILES_BACKEND);
  await files(app, ['write', 'data/tmp-1.txt', 'x'], ['write', 'data/kept.txt', 'x']);
  await files(app, ['delete', 'data/tmp-1.txt'], ['delete', 'data/shipped.txt']);
  await files(app, ['write', 'data/tmp-2.txt', 'x']);
  await files(app, ['delete', 'data/tmp-2.txt']);
  const kept = JSON.parse(readFileSync(store(app), 'utf8'));
  assert.deepEqual([Object.keys(kept.writes), kept.deleted], [['data/kept.txt'], ['data/shipped.txt']]);
  assert.deepEqual(JSON.parse((await files(app, ['read', 'data/shipped.txt'], ['read', 'data/tmp-1.txt'])).text), [null, null]);
});

test('the files a Rust backend writes are there after a request that writes none, and after one that writes others', rust, async t => {
  const app = makeApp(t, null, {
    'data/shipped.txt': 'shipped',
    'src/main.rs': `use axum::{routing::get, Router};
use std::fs;
fn text(path: &str) -> String { fs::read_to_string(path).unwrap_or("none".to_string()) }
async fn first() -> String { match fs::write("data/a.txt", "one") { Ok(_) => "ok".to_string(), Err(e) => format!("{}", e) } }
async fn second() -> String { match fs::write("data/b.txt", "two") { Ok(_) => "ok".to_string(), Err(e) => format!("{}", e) } }
async fn remove() -> String { match fs::remove_file("data/shipped.txt") { Ok(_) => "ok".to_string(), Err(e) => format!("{}", e) } }
async fn undo() -> String { match fs::remove_file("data/a.txt") { Ok(_) => "ok".to_string(), Err(e) => format!("{}", e) } }
async fn read() -> String { format!("{} {} {}", text("data/a.txt"), text("data/b.txt"), text("data/shipped.txt")) }
#[tokio::main]
async fn main() {
  let app = Router::new().route("/api/first", get(first)).route("/api/second", get(second)).route("/api/remove", get(remove)).route("/api/undo", get(undo)).route("/api/read", get(read));
  let listener = tokio::net::TcpListener::bind("0.0.0.0:3000").await.unwrap();
  axum::serve(listener, app).await.unwrap();
}`,
  }, {runtime: 'rust', entry: 'src/main.rs'});
  const seen = [];
  for (const path of ['first', 'read', 'second', 'read', 'remove', 'read', 'undo', 'read']) {
    const answer = await ask(app, {path: `/api/${path}`});
    assert.equal(answer.status, 200, answer.text + answer.stderr);
    if (path === 'read') seen.push(answer.text);
  }
  assert.deepEqual(seen, ['one none shipped', 'one two shipped', 'one two none', 'none two none']);
});
