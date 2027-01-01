/**
 * Text between an app's PHP and its SQLite database on this host: PHP's is text in the file, what
 * others stored comes to PHP whole, and what an older SoftN saved the wrong way is put right once.
 * On ZIPP's PHP engine and SQLite's own library, which knows nothing of any of this.
 * The browser's container (packages/@softn/container/test/php-text.test.ts) and the Rust host
 * (src/php_text.rs) are held to the same.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {backup, DatabaseSync} from 'node:sqlite';
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {handleContainerRequest} from '../runtime/container-backend.mjs';
import {convertPackedText, paramsFromPhp, phpText, sqlFromPhp} from '../runtime/php-text.mjs';

const engines = fileURLToPath(new URL('../../../packages/@softn/container/dist/runtime/engines/', import.meta.url));
process.env.SOFTN_CONTAINER_ENGINES_DIR = engines;
const core = fileURLToPath(new URL('../../../packages/@softn/core/wasm-zipp/', import.meta.url));
const skip = ![join(engines, 'zipp-php.wasm'), join(core, 'zipp_wasm_bg.wasm')].every(existsSync) && 'ZIPP WASM engines not built';

const NAME = 'Zoë O’Brien — 日本';
const BYTES = '\u0000\u00ff\u00e2';

/** An app on this host: `ask(body)` is a request, `db(fill)` another program at its database. */
function app(t, {php, js, files = {}, database = {}, config = {}}) {
  const root = mkdtempSync(join(tmpdir(), 'softn-php-text-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const [bundle, data] = [join(root, 'app'), join(root, 'data')];
  mkdirSync(bundle);
  mkdirSync(join(data, 'databases'), {recursive: true});
  const entry = php === undefined ? 'api.js' : 'api.php';
  const manifest = {
    engine: 2, id: 'text', name: 'Text', version: '1.0.0', main: 'index.html',
    backend: {runtime: php === undefined ? 'javascript' : 'php', entry, mode: 'api', routes: ['/api/'], env: {WHO: NAME}},
    databases: [{name: 'app', engine: 'sqlite', file: 'app.db', persist: true, ...database}],
  };
  const source = php === undefined ? js : `<?php
$db = new PDO('sqlite:app.db');
$in = json_decode(file_get_contents('php://input'), true) ?? [];
${php}`;
  for (const [name, text] of Object.entries({...files, [entry]: source})) writeFileSync(join(bundle, name), text);
  const file = config.containerPrimaryDatabase ? join(data, 'application.sqlite') : join(data, 'databases/app.db');
  const request = async (path, body, hostContext) => {
    const answer = await handleContainerRequest({
      root, bundle, data, manifest, hostContext, config: {development: false, appId: 'text', ...config},
      request: {path, method: body ? 'POST' : 'GET', headers: {}, bodyBase64: body ? Buffer.from(JSON.stringify(body)).toString('base64') : '', client_ip: '127.0.0.1'},
    });
    return answer.isMeta ? answer.body : Buffer.from(answer.bodyBase64, 'base64').toString();
  };
  return {
    file,
    mark: () => JSON.parse(readFileSync(`${file}.softn_text`, 'utf8')),
    meta: () => request('/api/meta'),
    async ask(body, hostContext) {
      const text = await request('/api/x', body, hostContext);
      try { return JSON.parse(text); } catch { throw new Error(`answered ${JSON.stringify(text)}`); }
    },
    db(use) {
      const db = new DatabaseSync(file);
      try { return use(db); } finally { db.close(); }
    },
    rows(sql) { return this.db(db => db.prepare(sql).all().map(row => ({...row}))); },
  };
}

test('what PHP saves is text in the file, however it is given, and comes back as it was', {skip}, async t => {
  const it = app(t, {php: `
    $db->exec('CREATE TABLE people (name TEXT, how TEXT)');
    $db->prepare('INSERT INTO people VALUES (?, ?)')->execute([$in['name'], 'bound']);
    $db->prepare('INSERT INTO people VALUES (:name, :how)')->execute([':name' => $in['name'], ':how' => 'named']);
    $db->exec("INSERT INTO people VALUES ('" . $in['name'] . "', 'written')");
    $found = $db->prepare('SELECT how, name, length(name) AS "numéro" FROM people WHERE name LIKE ? ORDER BY rowid');
    $found->execute(['%O’Brien — 日_']);
    echo json_encode($found->fetchAll(PDO::FETCH_ASSOC));`});
  const rows = ['bound', 'named', 'written'].map(how => ({how, name: NAME, numéro: [...NAME].length}));
  assert.deepEqual(await it.ask({name: NAME}), rows);
  assert.deepEqual(it.rows('SELECT how, name, length(name) AS "numéro" FROM people'), rows);
});

test('what a seed, a default and another program stored comes to PHP whole', {skip}, async t => {
  const it = app(t, {
    php: `echo json_encode($db->query('SELECT name, unit FROM people ORDER BY id')->fetchAll(PDO::FETCH_NUM));`,
    files: {'seed.sql': `CREATE TABLE people (id INTEGER PRIMARY KEY, name TEXT, unit TEXT DEFAULT '$4.80/kg · each'); INSERT INTO people (name) VALUES ('${NAME}');`},
    database: {seedSql: 'seed.sql'},
    config: {containerPrimaryDatabase: 'application.sqlite'},
  });
  const unit = '$4.80/kg · each';
  assert.deepEqual(await it.ask(), [[NAME, unit]]);
  // As FormLogic writes the answers of a linked form.
  it.db(db => db.prepare('INSERT INTO people (name) VALUES (?)').run('José Peña'));
  assert.deepEqual(await it.ask(), [[NAME, unit], ['José Peña', unit]]);
});

test('bytes that are no text stay byte for byte, and an error names what it is about', {skip}, async t => {
  const it = app(t, {php: `
    $db->exec('CREATE TABLE files (body BLOB)');
    $s = $db->prepare('INSERT INTO files VALUES (?)');
    $s->bindValue(1, "\\x00\\xff\\xe2", PDO::PARAM_LOB);
    $s->execute();
    $db->exec("INSERT INTO files VALUES ('it''s \\xff')");
    $back = $db->query('SELECT body FROM files ORDER BY rowid')->fetchAll(PDO::FETCH_COLUMN);
    $same = $db->prepare('SELECT count(*) FROM files WHERE body = ?');
    $same->execute(["\\x00\\xff\\xe2"]);
    try { $db->query('SELECT * FROM "été"'); $error = null; } catch (PDOException $e) { $error = $e->getMessage(); }
    echo json_encode([bin2hex($back[0]), bin2hex($back[1]), (int) $same->fetchColumn(), $error]);`});
  const [first, second, same, error] = await it.ask();
  assert.deepEqual([first, second, same], ['00ffe2', '6974277320ff', 1]);
  assert.match(error, /no such table: été/);
  assert.deepEqual(it.rows('SELECT hex(body) AS h FROM files'), [{h: '00FFE2'}, {h: '6974277320FF'}]);
});

test('the environment and the signed-in member come to PHP whole', {skip}, async t => {
  const it = app(t, {php: `echo json_encode([getenv('WHO'), json_decode(getenv('FORMLOGIC_CONTEXT'), true), json_decode($_SERVER['HTTP_X_FORMLOGIC_CONTEXT'], true)]);`});
  const member = {userId: '7', name: NAME, authenticated: true};
  assert.deepEqual(await it.ask(null, member), [NAME, member, member]);
});

test('statements from PHP leave plain text as it is written, and are decoded around a value that is no text', () => {
  const plain = '[1.0, 9007199254740993, "a\\"b", null, true]';
  assert.equal(paramsFromPhp(plain), plain);
  assert.equal(paramsFromPhp(undefined), undefined);
  assert.equal(paramsFromPhp(`{${JSON.stringify(phpText(':é'))}: "\\u00ff"}`), '{":é":{"hex":"ff"}}');
  const sql = `${phpText(`INSERT INTO "é" /* l’été */ VALUES ('à', `)}'\u00ff''')`;
  assert.equal(sqlFromPhp(sql), `INSERT INTO "é" /* l’été */ VALUES ('à', x'ff27')`);
});

/** What an older SoftN's PHP left behind, beside what a seed had stored rightly. */
function older(db) {
  db.exec(`CREATE TABLE people (id INTEGER PRIMARY KEY, -- ${phpText('l’été')}
 name TEXT UNIQUE, note TEXT, photo BLOB, big);
    CREATE TABLE words (word TEXT PRIMARY KEY, n) WITHOUT ROWID;
    CREATE TABLE log (what TEXT);
    CREATE TRIGGER changed AFTER UPDATE ON people BEGIN INSERT INTO log VALUES ('changed'); END;
    BEGIN`);
  const add = db.prepare('INSERT INTO people (name, note, photo, big) VALUES (?, ?, ?, ?)');
  add.run(phpText(NAME), 'plain', BYTES, 9007199254740993n);
  add.run('Café', 'naïve’', null, 1n);
  add.run('ascii', BYTES, phpText('é'), 1);
  for (let i = 0; i < 500; i++) add.run(phpText(`Zoë ${i}`), null, null, i);
  db.prepare('INSERT INTO words VALUES (?, 1), (?, 2)').run(phpText('été'), 'plain');
  db.exec('COMMIT');
}

const SAY = `
  if (isset($in['sql'])) $db->exec($in['sql']);
  if (isset($in['say'])) $db->prepare('INSERT INTO log VALUES (?)')->execute([$in['say']]);
  $find = $db->prepare('SELECT id, note FROM people WHERE name = ?');
  $find->execute(['${NAME}']);
  echo json_encode([$find->fetch(PDO::FETCH_NUM), $db->query('SELECT what FROM log')->fetchAll(PDO::FETCH_COLUMN)]);`;

test('a database an older SoftN saved is put right once', {skip}, async t => {
  const it = app(t, {php: SAY});
  it.db(older);
  assert.deepEqual(await it.ask(), [[1, 'plain'], []]);
  assert.deepEqual(it.rows('SELECT name, note, hex(photo) AS photo, typeof(photo) AS kind, CAST(big AS TEXT) AS big FROM people WHERE id < 3'), [
    {name: NAME, note: 'plain', photo: '00FFE2', kind: 'blob', big: '9007199254740993'},
    {name: 'Café', note: 'naïve’', photo: '', kind: 'null', big: '1'},
  ]);
  assert.deepEqual(it.rows('SELECT hex(note) AS note, photo FROM people WHERE id = 3'), [{note: '00FFE2', photo: 'é'}]);
  assert.deepEqual(it.rows('SELECT word FROM words ORDER BY n'), [{word: 'été'}, {word: 'plain'}]);
  assert.deepEqual(it.rows("SELECT count(*) AS n FROM people WHERE name GLOB 'Zoë [0-9]*'"), [{n: 500}]);
  // The app's trigger is there still, and was not told of this.
  assert.deepEqual(it.rows("SELECT name FROM sqlite_master WHERE type = 'trigger'"), [{name: 'changed'}]);
  assert.deepEqual(it.rows('SELECT count(*) AS n FROM log'), [{n: 0}]);
  assert.deepEqual(it.rows('PRAGMA integrity_check'), [{integrity_check: 'ok'}]);

  // "Ã©" is what somebody may write about such a fault: from now on it is what it says, also once
  // the app has changed its tables.
  await it.ask({say: 'Ã©'});
  await it.ask({sql: 'CREATE TABLE more (a)'});
  assert.deepEqual(await it.ask(), [[1, 'plain'], ['Ã©']]);
  assert.deepEqual(it.rows('SELECT what FROM log'), [{what: 'Ã©'}]);
});

test('one put back from a backup of before is put right again', {skip}, async t => {
  const it = app(t, {php: SAY});
  it.db(older);
  const before = new DatabaseSync(':memory:');
  older(before);
  await it.ask();
  // Into the live file, as SQLite's own backup does it and FormLogic after an update that failed.
  await backup(before, it.file);
  before.close();
  assert.equal(it.rows('SELECT name FROM people WHERE id = 1')[0].name, phpText(NAME));
  assert.deepEqual(await it.ask(), [[1, 'plain'], []]);
  assert.equal(it.rows('SELECT name FROM people WHERE id = 1')[0].name, NAME);
});

test('nor does a request that runs while it is put back speak for it', {skip}, async t => {
  const it = app(t, {php: `
    if (isset($in['wait'])) {
      $db->exec('CREATE TABLE waiting (a)');
      // Until the other program has put the older database back, where there is no such table.
      for ($until = time() + 20; time() < $until;) {
        if (!(int) $db->query("SELECT count(*) FROM sqlite_master WHERE name = 'waiting'")->fetchColumn()) break;
      }
    }
    echo json_encode((int) $db->query("SELECT count(*) FROM people WHERE name = '${NAME}'")->fetchColumn());`});
  it.db(older);
  const before = `${it.file}.before`;
  const copy = new DatabaseSync(before);
  older(copy);
  copy.close();
  // It is another program's to do: this one's only thread is at the request.
  const other = spawn(process.execPath, ['--input-type=module', '-e', `
    import {backup, DatabaseSync} from 'node:sqlite';
    const [file, before] = process.argv.slice(1);
    const live = new DatabaseSync(file, {timeout: 5000});
    const asked = live.prepare("SELECT 1 FROM sqlite_master WHERE name = 'waiting'");
    for (const until = Date.now() + 20_000; !asked.get() && Date.now() < until;) await new Promise(done => setTimeout(done, 5));
    live.close();
    await backup(new DatabaseSync(before), file);`, it.file, before], {stdio: ['ignore', 'ignore', 'inherit']});
  const put = new Promise(done => other.on('close', done));
  await it.ask({wait: true});
  assert.equal(await put, 0);
  assert.equal(it.rows('SELECT name FROM people WHERE id = 1')[0].name, phpText(NAME));
  assert.equal(await it.ask(), 1);
  assert.equal(it.rows('SELECT name FROM people WHERE id = 1')[0].name, NAME);
});

test('it is put right before a migration looks for what is in it, and by the check after an update', {skip}, async t => {
  const it = app(t, {php: SAY, database: {schemaVersion: 2, migrations: [{version: 2, sql: `UPDATE people SET note = 'found' WHERE name = '${NAME}'`}]}});
  it.db(older);
  assert.equal((await it.meta()).backendRuntime, 'php');
  assert.deepEqual(it.rows('SELECT name, note FROM people WHERE id = 1'), [{name: NAME, note: 'found'}]);
  assert.equal(it.mark().text, 'utf-8');
});

test('one that cannot be put right is left, and read, as it is', {skip}, async t => {
  const said = t.mock.method(console, 'error', () => {});
  const packed = phpText('été');
  for (const [why, schema] of [
    ['two rows that must differ', `CREATE TABLE t (a TEXT UNIQUE); INSERT INTO t VALUES ('${packed}'), ('été')`],
    ['a default', `CREATE TABLE t (a TEXT DEFAULT '${packed}'); INSERT INTO t VALUES ('${packed}'), ('été')`],
  ]) {
    const it = app(t, {php: `
      if (isset($in['add'])) $db->prepare('INSERT INTO t VALUES (?)')->execute([$in['add']]);
      echo json_encode([$db->query("SELECT count(*) FROM t WHERE a = 'été'")->fetchColumn(), $db->query('SELECT a FROM t')->fetchAll(PDO::FETCH_COLUMN)]);`});
    it.db(db => db.exec(schema));
    // PHP's own rows and everybody else's are both whole to PHP, and it finds its own.
    assert.deepEqual(await it.ask(), [1, ['été', 'été']], why);
    assert.deepEqual(await it.ask({add: '日本'}), [1, ['été', 'été', '日本']], why);
    assert.deepEqual(it.rows('SELECT a FROM t'), [{a: packed}, {a: 'été'}, {a: phpText('日本')}], why);
    assert.equal(it.mark().text, 'packed', why);
  }
  // Each was looked through, and said so, once.
  assert.equal(said.mock.callCount(), 2);
});

test('a conversion that would take too long changes nothing', t => {
  const dir = mkdtempSync(join(tmpdir(), 'softn-php-text-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const file = join(dir, 'app.db');
  const db = new DatabaseSync(file);
  older(db);
  assert.throws(() => convertPackedText(file, {limitMs: -1}), /too large/);
  assert.equal(db.prepare('SELECT name FROM people WHERE id = 1').get().name, phpText(NAME));
  assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'trigger'").get().n, 1);
  assert.equal(convertPackedText(file), 503);
  // Looked through again, as after a move to another server: a text in a column of bytes stays one.
  assert.equal(convertPackedText(file), 0);
  assert.equal(db.prepare('SELECT photo FROM people WHERE id = 3').get().photo, 'é');
  db.close();
});

test('another language’s text is not touched', {skip}, async t => {
  const it = app(t, {js: `
    function handleRequest() {
      return {status: 200, body: sqlite.open('app.db').first('SELECT name, (SELECT name FROM people WHERE id = 2) AS other FROM people WHERE id = 1')};
    }`});
  it.db(older);
  assert.deepEqual(await it.ask(), {name: phpText(NAME), other: 'Café'});
  assert.equal(it.rows('SELECT name FROM people WHERE id = 1')[0].name, phpText(NAME));
  assert.equal(existsSync(`${it.file}.softn_text`), false);
});
