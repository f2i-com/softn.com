/**
 * Tables of an app's own database and the API over them, designed and written as source.
 *
 * The design is kept in the manifest (`builder.api`). From it come a migration that adds what is
 * new, with the SQL that takes it back; one marked section of the backend's program, which answers
 * `/api/<table>`; and tests of it. All else in the project is the person's: the section is the only
 * part of the program that is ever replaced, and not when somebody has written in it.
 */
import type { RequestStep, RequestTest } from '@softn/runtime-shell/requestTests';
import { isRecord, parseManifest } from './formlogicBackend';
import { migrationTableNames } from './hostedDatabase';

export const API_FIELD_TYPES = { TEXT: 'Text', INTEGER: 'Whole number', REAL: 'Number', BOOLEAN: 'Yes or no' } as const;
export interface ApiField {
  name: string;
  type: keyof typeof API_FIELD_TYPES;
  required?: boolean;
  /** No two rows have the same. */
  unique?: boolean;
}
export interface ApiTable {
  name: string;
  fields: ApiField[];
  /** Each row belongs to one row of another table, whose id is kept in `field`. */
  belongsTo?: { table: string; field: string };
}
export interface ApiDesign {
  version: 1;
  /** The database's `name` in the manifest. */
  database: string;
  tables: ApiTable[];
}
export interface ApiPlan {
  design: ApiDesign;
  /** Every file it writes, whole. */
  changes: Record<string, string>;
  entry: string;
  /** Null when no table changes. */
  migration: { path: string; version: number; up: string; down: string } | null;
  /** What a table loses that goes. */
  removes: string[];
  /** Files it takes away: the tests of a table that goes. */
  drops: string[];
  /** The tests that belong to the design. One the person has changed is theirs, and is not written again. */
  tests: string[];
}

type Files = Readonly<Record<string, string>>;
const BEGIN = '// <softn-api>';
const END = '// </softn-api>';
const quote = (name: string): string => `"${name}"`;
const wordOf = (name: string): string => name.replace(/_/g, ' ');

function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

function identifier(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9_]*$/.test(value) || value.length > 48) throw new Error(`${label} must begin with a small letter and have only small letters, numbers and underscores.`);
  if (/^(?:sqlite_|softn_|pragma_)|^(?:rowid|oid|constructor|prototype)$/.test(value)) throw new Error(`“${value}” is a name SQLite or SoftN keeps for itself.`);
  return value;
}

/** A design that can be written, or an error in the person's words. */
export function checkDesign(value: unknown): ApiDesign {
  if (!isRecord(value) || value.version !== 1 || typeof value.database !== 'string' || !Array.isArray(value.tables)) throw new Error('builder.api in manifest.json is not a design this editor can read.');
  const known = new Set<string>();
  const tables = value.tables.map((table: unknown): ApiTable => {
    if (!isRecord(table)) throw new Error('A table of the design is not an object.');
    const name = identifier(table.name, 'A table’s name');
    if (known.has(name)) throw new Error(`There are two tables called ${name}.`);
    const taken = new Set(['id']);
    const take = (field: string): string => {
      if (taken.has(field)) throw new Error(field === 'id' ? `${name} has an id already: every table gets one.` : `${name} has two fields called ${field}.`);
      taken.add(field);
      return field;
    };
    if (!Array.isArray(table.fields) || table.fields.length === 0 || table.fields.length > 60) throw new Error(`${name} needs from one to 60 fields.`);
    const fields = table.fields.map((field: unknown): ApiField => {
      if (!isRecord(field)) throw new Error(`A field of ${name} is not an object.`);
      const type = field.type as ApiField['type'];
      if (!Object.hasOwn(API_FIELD_TYPES, type)) throw new Error(`Choose a type for ${String(field.name)} in ${name}.`);
      return { name: take(identifier(field.name, `A field of ${name}`)), type, ...(field.required === true ? { required: true } : {}), ...(field.unique === true ? { unique: true } : {}) };
    });
    let belongsTo: ApiTable['belongsTo'];
    if (table.belongsTo !== undefined) {
      const to = isRecord(table.belongsTo) ? table.belongsTo : {};
      if (typeof to.table !== 'string' || !known.has(to.table)) throw new Error(`${name} belongs to ${String(to.table)}, which has to come before it in the design.`);
      belongsTo = { table: to.table, field: take(identifier(to.field, `The link of ${name}`)) };
    }
    known.add(name);
    return { name, fields, ...(belongsTo ? { belongsTo } : {}) };
  });
  return { version: 1, database: value.database, tables };
}

/** The design an app has, or null for one that was not made here. */
export function readApiDesign(files: Files): ApiDesign | null {
  const { builder } = parseManifest(files['manifest.json']);
  return isRecord(builder) && builder.api !== undefined ? checkDesign(builder.api) : null;
}

const columnSql = (field: ApiField): string =>
  `${quote(field.name)} ${field.type === 'BOOLEAN' ? 'INTEGER' : field.type}${field.required ? ' NOT NULL' : ''}${field.type === 'BOOLEAN' ? ` CHECK (${quote(field.name)} IN (0, 1))` : ''}`;
const uniqueSql = (table: string, field: string): string => `CREATE UNIQUE INDEX ${quote(`${table}_${field}_unique`)} ON ${quote(table)} (${quote(field)});`;
const linkSql = ({ table, field }: NonNullable<ApiTable['belongsTo']>, required: boolean): string => `${quote(field)} INTEGER${required ? ' NOT NULL' : ''} REFERENCES ${quote(table)} ("id") ON DELETE RESTRICT`;
const linkIndex = (table: string, field: string): string => `CREATE INDEX ${quote(`${table}_${field}`)} ON ${quote(table)} (${quote(field)});`;

/** The statements that make a table. Its indexes go with it, so the way back is one statement. */
function makeTable({ name, fields, belongsTo }: ApiTable): string[] {
  const lines = ['"id" INTEGER PRIMARY KEY', ...fields.map(columnSql), ...(belongsTo ? [linkSql(belongsTo, true)] : [])];
  return [
    `CREATE TABLE ${quote(name)} (\n  ${lines.join(',\n  ')}\n);`,
    ...fields.filter(({ unique }) => unique).map((field) => uniqueSql(name, field.name)),
    ...(belongsTo ? [linkIndex(name, belongsTo.field)] : []),
  ];
}
const dropTable = (table: ApiTable): string => `DROP TABLE ${quote(table.name)};`;

const EMPTY: Record<ApiField['type'], string> = { TEXT: "''", INTEGER: '0', REAL: '0', BOOLEAN: '0' };

/** From one design to the next, and back. */
export function migrationBetween(before: ApiDesign | null, after: ApiDesign): { up: string; down: string; removes: string[] } | null {
  const was = new Map((before?.tables ?? []).map((table) => [table.name, table]));
  const is = new Map(after.tables.map((table) => [table.name, table]));
  const up: string[] = [];
  const down: string[] = [];
  const removes: string[] = [];
  for (const table of after.tables) {
    const old = was.get(table.name);
    if (!old) {
      up.push(...makeTable(table));
      down.unshift(dropTable(table));
      continue;
    }
    const oldFields = new Map(old.fields.map((field) => [field.name, field]));
    for (const field of old.fields) {
      const now = table.fields.find(({ name }) => name === field.name);
      if (!now) throw new Error(`${field.name} of ${table.name} is in people’s databases by now, and this editor cannot take a field out yet.`);
      if (now.type !== field.type || Boolean(now.required) !== Boolean(field.required) || Boolean(now.unique) !== Boolean(field.unique)) throw new Error(`${field.name} of ${table.name} is in people’s databases by now, and this editor cannot change a field yet.`);
    }
    if (old.belongsTo && (old.belongsTo.table !== table.belongsTo?.table || old.belongsTo.field !== table.belongsTo.field)) throw new Error(`What ${table.name} belongs to is in people’s databases by now, and this editor cannot change it yet.`);
    const t = quote(table.name);
    for (const field of table.fields) {
      if (oldFields.has(field.name)) continue;
      // The rows that are there have to have something in it.
      if (field.unique && field.required) throw new Error(`${table.name} has rows already, which cannot all get a ${field.name} of their own. Leave it not required.`);
      up.push(`ALTER TABLE ${t} ADD COLUMN ${columnSql(field).replace(' NOT NULL', ` NOT NULL DEFAULT ${EMPTY[field.type]}`)};`);
      down.unshift(`ALTER TABLE ${t} DROP COLUMN ${quote(field.name)};`);
      if (field.unique) {
        up.push(uniqueSql(table.name, field.name));
        down.unshift(`DROP INDEX ${quote(`${table.name}_${field.name}_unique`)};`);
      }
    }
    if (table.belongsTo && !old.belongsTo) {
      up.push(`ALTER TABLE ${t} ADD COLUMN ${linkSql(table.belongsTo, false)};`, linkIndex(table.name, table.belongsTo.field));
      down.unshift(`DROP INDEX ${quote(`${table.name}_${table.belongsTo.field}`)};`, `ALTER TABLE ${t} DROP COLUMN ${quote(table.belongsTo.field)};`);
    }
  }
  for (const table of [...(before?.tables ?? [])].reverse()) {
    if (is.has(table.name)) continue;
    up.push(dropTable(table));
    down.unshift(...makeTable(table));
    removes.push(table.name);
  }
  return up.length ? { up: `${up.join('\n')}\n`, down: `${down.join('\n')}\n`, removes } : null;
}

/** The section of the program. It is plain JavaScript, which a TypeScript backend takes as well. */
export function apiSection(design: ApiDesign, databaseFile: string): string {
  const tables = Object.fromEntries(design.tables.map((table) => [table.name, {
    fields: [
      ...table.fields.map(({ name, type, required, unique }) => ({ name, type, required: Boolean(required), unique: Boolean(unique) })),
      ...(table.belongsTo ? [{ name: table.belongsTo.field, type: 'INTEGER', required: true, unique: false, of: table.belongsTo.table }] : []),
    ],
    has: design.tables.filter(({ belongsTo }) => belongsTo?.table === table.name).map(({ name, belongsTo }) => ({ table: name, field: belongsTo!.field })),
  }]));
  const body = `(function () {
  // As the runtime would have chosen it.
  var own = typeof globalThis.handleRequest === 'function' ? globalThis.handleRequest : globalThis.fetch;
  var file = ${JSON.stringify(databaseFile)};
  var tables = ${JSON.stringify(tables, null, 2).replace(/\n/g, '\n  ')};
  // What changes something is answered once the browser has it; reading waits for nothing.
  var changes = false;
  function answer(status, json) {
    return { status: status, headers: changes ? { 'Cache-Control': 'no-store', 'X-SoftN-Flush': 'sqlite' } : { 'Cache-Control': 'no-store' }, json: json };
  }
  function refuse(status, error, field) {
    return answer(status, field ? { error: error, field: field } : { error: error });
  }
  function words(name) { return name.replace(/_/g, ' '); }
  // What is wrong with a value, or nothing.
  function wrong(field, value) {
    if (value === null || value === undefined || (field.type === 'TEXT' && field.required && typeof value === 'string' && !value.trim())) return field.required ? 'Give a ' + words(field.name) + '.' : null;
    if (field.type === 'TEXT') return typeof value === 'string' && value.length <= 10000 ? null : words(field.name) + ' must be a text of at most 10000 characters.';
    if (field.type === 'BOOLEAN') return typeof value === 'boolean' ? null : words(field.name) + ' must be true or false.';
    if (field.type === 'INTEGER') return Number.isSafeInteger(value) ? null : words(field.name) + ' must be a whole number.';
    return typeof value === 'number' && Number.isFinite(value) ? null : words(field.name) + ' must be a number.';
  }
  function shown(table, row) {
    var out = { id: row.id };
    table.fields.forEach(function (field) { out[field.name] = field.type === 'BOOLEAN' && row[field.name] !== null ? row[field.name] === 1 : row[field.name]; });
    return out;
  }
  function api(req, name, id) {
    var table = tables[name];
    var q = '"' + name + '"';
    var columns = ['"id"'].concat(table.fields.map(function (field) { return '"' + field.name + '"'; })).join(', ');
    var db = sqlite.open(file);
    function find(which) { return db.query('SELECT ' + columns + ' FROM ' + q + ' WHERE "id" = ?', [which]).rows[0]; }
    try {
      db.execute('PRAGMA foreign_keys = ON');
      if (req.method === 'GET' && id === null) {
        var after = Number(/(?:^|[?&])after=(\\d+)/.exec(String(req.query || ''))?.[1] || 0);
        var rows = db.query('SELECT ' + columns + ' FROM ' + q + ' WHERE "id" > ? ORDER BY "id" LIMIT 101', [after]).rows;
        var list = {};
        list[name] = rows.slice(0, 100).map(function (row) { return shown(table, row); });
        list.next = rows.length > 100 ? rows[99].id : null;
        return answer(200, list);
      }
      if (id !== null && !find(id)) return refuse(404, 'There is no ' + words(name) + ' with the id ' + id + '.');
      if (req.method === 'GET') return answer(200, shown(table, find(id)));
      if (req.method === 'DELETE' && id !== null) {
        for (var i = 0; i < table.has.length; i++) {
          var child = table.has[i];
          if (db.query('SELECT "id" FROM "' + child.table + '" WHERE "' + child.field + '" = ? LIMIT 1', [id]).rows.length) return refuse(409, 'It still has ' + words(child.table) + '.');
        }
        db.execute('DELETE FROM ' + q + ' WHERE "id" = ?', [id]);
        return answer(200, { deleted: id });
      }
      if (!(req.method === 'POST' && id === null) && !(req.method === 'PUT' && id !== null)) return refuse(405, 'Use GET, POST, PUT or DELETE.');
      var data;
      try { data = JSON.parse(req.body); } catch (error) { return refuse(400, 'Send a JSON object.'); }
      if (!data || typeof data !== 'object' || Array.isArray(data)) return refuse(400, 'Send a JSON object.');
      var unknown = Object.keys(data).find(function (key) { return !table.fields.some(function (field) { return field.name === key; }); });
      if (unknown !== undefined) return refuse(422, 'There is no field called ' + String(unknown).slice(0, 60) + '.');
      var given = table.fields.filter(function (field) { return id === null || Object.prototype.hasOwnProperty.call(data, field.name); });
      if (!given.length) return refuse(422, 'Give at least one field to change.');
      var values = [];
      for (var g = 0; g < given.length; g++) {
        var field = given[g];
        var value = data[field.name];
        var why = wrong(field, value);
        if (why) return refuse(422, why, field.name);
        if (value === undefined || value === null) value = null;
        else if (field.of && !db.query('SELECT "id" FROM "' + field.of + '" WHERE "id" = ?', [value]).rows.length) return refuse(422, 'There is no ' + words(field.of) + ' with the id ' + value + '.', field.name);
        else if (field.unique && db.query('SELECT "id" FROM ' + q + ' WHERE "' + field.name + '" = ? AND "id" <> ?', [value, id === null ? 0 : id]).rows.length) return refuse(409, 'That ' + words(field.name) + ' is already used.', field.name);
        values.push(typeof value === 'boolean' ? (value ? 1 : 0) : value);
      }
      if (id === null) {
        db.execute('INSERT INTO ' + q + ' (' + given.map(function (field) { return '"' + field.name + '"'; }).join(', ') + ') VALUES (' + given.map(function () { return '?'; }).join(', ') + ')', values);
        id = db.query('SELECT last_insert_rowid() AS id').rows[0].id;
        return answer(201, shown(table, find(id)));
      }
      db.execute('UPDATE ' + q + ' SET ' + given.map(function (field) { return '"' + field.name + '" = ?'; }).join(', ') + ' WHERE "id" = ?', values.concat([id]));
      return answer(200, shown(table, find(id)));
    } catch (error) {
      // Somebody else was quicker: the database itself holds to the same rules.
      if (/UNIQUE constraint failed/i.test(String(error))) return refuse(409, 'That is already used.');
      if (/FOREIGN KEY constraint failed/i.test(String(error))) return refuse(409, 'It belongs to something that is not there, or something still belongs to it.');
      throw error;
    } finally {
      db.close();
    }
  }
  globalThis.handleRequest = function (req) {
    changes = req.method !== 'GET';
    var asked = /^\\/api\\/([a-z][a-z0-9_]*)(?:\\/(\\d{1,15}))?\\/?$/.exec(req.path);
    if (asked && Object.prototype.hasOwnProperty.call(tables, asked[1])) return api(req, asked[1], asked[2] === undefined ? null : Number(asked[2]));
    return typeof own === 'function' ? own.apply(this, arguments) : refuse(404, 'Unknown route.');
  };
})();`;
  return `${BEGIN} ${hash(body)} Written by the API editor. What is between these lines is replaced by it, so write your own above them.\n${body}\n${END}`;
}

interface Section { from: number; to: number; edited: boolean }
/** Where the section is in a program, and whether somebody has written in it. */
export function findSection(source: string): Section | null {
  const from = source.indexOf(BEGIN);
  if (from < 0) return null;
  const close = source.indexOf(END, from);
  if (close < 0 || source.indexOf(BEGIN, from + 1) >= 0) throw new Error(`The program needs one line “${BEGIN}” and one line “${END}” after it.`);
  const text = source.slice(from, close).replace(/\r\n/g, '\n');
  const line = text.indexOf('\n');
  const made = /<softn-api> ([0-9a-f]{8}) /.exec(text.slice(0, line))?.[1];
  return { from, to: close + END.length, edited: made !== hash(text.slice(line + 1).replace(/\n$/, '')) };
}

const sample = ({ name, type }: ApiField, nth = 1): unknown => (type === 'TEXT' ? `Test ${wordOf(name)} ${nth}` : type === 'INTEGER' ? nth : type === 'REAL' ? nth + 0.5 : true);
const sampleRow = (table: ApiTable, nth = 1): Record<string, unknown> => ({ ...Object.fromEntries(table.fields.map((field) => [field.name, sample(field, nth)])), ...(table.belongsTo ? { [table.belongsTo.field]: 1 } : {}) });

/** The rules of a table as requests: made, read, changed, refused, and taken out again. */
export function testOf(design: ApiDesign, table: ApiTable): RequestTest {
  const at = (name: string) => `/api/${name}`;
  const parents: ApiTable[] = [];
  for (let up = table.belongsTo; up; ) {
    const parent = design.tables.find(({ name }) => name === up!.table)!;
    parents.unshift(parent);
    up = parent.belongsTo;
  }
  const steps: RequestStep[] = parents.map((parent) => ({ method: 'POST', path: at(parent.name), body: sampleRow(parent), expect: { status: 201 } }));
  const here = at(table.name);
  steps.push({ method: 'POST', path: here, body: sampleRow(table), expect: { status: 201, contains: ['"id":1'] } });
  const key = table.fields.find(({ unique }) => unique);
  if (key) steps.push({ method: 'POST', path: here, body: { ...sampleRow(table, 2), [key.name]: sample(key) }, expect: { status: 409, contains: ['already used'] } });
  const needed = table.fields.find(({ required }) => required);
  if (needed) steps.push({ method: 'POST', path: here, body: { ...sampleRow(table, 2), [needed.name]: null }, expect: { status: 422, contains: [`"${needed.name}"`] } });
  if (table.belongsTo) {
    steps.push({ method: 'POST', path: here, body: { ...sampleRow(table, 2), [table.belongsTo.field]: 999999 }, expect: { status: 422, contains: ['999999'] } });
    steps.push({ method: 'DELETE', path: `${at(table.belongsTo.table)}/1`, expect: { status: 409 } });
  }
  const [first] = table.fields;
  steps.push(
    { method: 'PUT', path: `${here}/1`, body: { [first.name]: sample(first, 3) }, expect: { status: 200, contains: [JSON.stringify(sample(first, 3))] } },
    { method: 'GET', path: here, expect: { status: 200, contains: ['"id":1'], excludes: ['"id":2'] } },
    { method: 'DELETE', path: `${here}/1`, expect: { status: 200 } },
    { method: 'GET', path: `${here}/1`, expect: { status: 404 } }
  );
  return { name: `The API of ${wordOf(table.name)}`, steps };
}
const testPath = (table: ApiTable): string => `tests/api-${table.name}.requests.json`;
function testText(design: ApiDesign, table: ApiTable): string {
  const { name, steps } = testOf(design, table);
  return `${JSON.stringify({ name, madeByApiEditor: hash(JSON.stringify(steps)), steps }, null, 2)}\n`;
}
function madeHere(text: string): boolean {
  try {
    const test = JSON.parse(text) as { steps?: unknown; madeByApiEditor?: unknown };
    return test.madeByApiEditor === hash(JSON.stringify(test.steps));
  } catch {
    return false;
  }
}

/** The tables there are after some statements, in small letters. */
function tablesAfter(statements: readonly string[]): Set<string> {
  const there = new Set<string>();
  for (const sql of statements) {
    // One statement after the other: a table can be taken out and made again.
    for (const [part] of sql.replace(/--[^\r\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'/g, ' ').matchAll(/[^;]+/g)) {
      for (const name of migrationTableNames(part)) there.add(name.toLowerCase());
      const gone = /^\s*DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?["`[]?([\w$]+)/i.exec(part)?.[1];
      if (gone) there.delete(gone.toLowerCase());
    }
  }
  return there;
}
/** Those a program makes itself, in the texts it hands to its database. */
const tablesMadeIn = (program: string): string[] =>
  Array.from(program.matchAll(/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?\\?["'`[]?([\w$]+)/gi), ([, name]) => name.toLowerCase());

const highestOf = (database: Record<string, unknown>): number => {
  const listed = Array.isArray(database.migrations) ? database.migrations.map((one) => (isRecord(one) ? Number(one.version) : 0)) : [];
  return Math.max(1, Number(database.schemaVersion) || 1, ...listed);
};

/**
 * What changes in a project for a design, whole and at once. Throws, and changes nothing, where it
 * would write over what is somebody's: `replaceEdited` is their word that a section they wrote in may go.
 */
export function planApi(files: Files, wanted: ApiDesign, { replaceEdited = false } = {}): ApiPlan {
  const design = checkDesign(wanted);
  if (design.tables.length === 0 && !readApiDesign(files)) throw new Error('Add a table first.');
  const manifest = parseManifest(files['manifest.json']);
  const before = readApiDesign(files);
  const changes: Record<string, string> = {};

  // The program.
  if (manifest.backend !== undefined && !isRecord(manifest.backend)) throw new Error('Check "backend" in manifest.json.');
  const backend: Record<string, unknown> = { ...(manifest.backend ?? { runtime: 'javascript', entry: 'backend/api.js', mode: 'api', routes: ['/api/'] }) };
  if (backend.runtime !== 'javascript' && backend.runtime !== 'typescript') throw new Error(`The app’s backend is written in ${String(backend.runtime)}, and this editor writes JavaScript and TypeScript only.`);
  const entry = String(backend.entry);
  if (manifest.backend !== undefined && !Object.hasOwn(files, entry)) throw new Error(`Restore ${entry}, which manifest.json names as the backend.`);
  if (manifest.backend === undefined && Object.hasOwn(files, entry)) throw new Error(`${entry} is there already, and manifest.json does not name it as the backend.`);
  const routes = Array.isArray(backend.routes) ? backend.routes : [];
  if (backend.mode === 'api' && routes.length && !routes.some((route) => ['/', '/api', '/api/'].includes(String(route)))) backend.routes = [...routes, '/api/'];
  const source = files[entry] ?? '';
  const section = findSection(source);
  if (section?.edited && !replaceEdited) throw new Error(`Somebody has written between the <softn-api> lines of ${entry}. Move that out of them first, or have the section written anew.`);
  const theirs = section ? source.slice(0, section.from) + source.slice(section.to) : source;

  // The database.
  if (manifest.databases !== undefined && !Array.isArray(manifest.databases)) throw new Error('Check "databases" in manifest.json.');
  const databases = ((manifest.databases ?? []) as unknown[]).map((one) => (isRecord(one) ? { ...one } : {}) as Record<string, unknown>);
  let database = databases.find((one) => one.name === design.database);
  if (!database) {
    if (before) throw new Error(`manifest.json has no database called ${design.database} any more.`);
    database = { name: design.database, engine: 'sqlite', file: `${identifier(design.database, 'The database’s name')}.db`, persist: true };
    databases.push(database);
  }
  const migrations = Array.isArray(database.migrations) ? [...(database.migrations as Array<Record<string, unknown>>)] : [];
  const made = new Set(before?.tables.map(({ name }) => name));
  const inOrder = [...migrations].sort((a, b) => Number(a.version) - Number(b.version));
  const elsewhere = tablesAfter([database.seedSql, ...inOrder.map((one) => one.file ?? one.sql)].filter((text) => typeof text === 'string').map((text) => files[text] ?? text));
  const program = new Set([theirs, ...Object.keys(files).filter((path) => path !== entry && /\.[cm]?[jt]s$/i.test(path)).map((path) => files[path])].flatMap(tablesMadeIn));
  for (const { name } of design.tables) {
    if (made.has(name)) continue;
    if (program.has(name)) throw new Error(`The app’s program makes a table called ${name} itself, which was not made here. Choose another name.`);
    if (elsewhere.has(name)) throw new Error(`The database has a table called ${name} already, which was not made here. Choose another name.`);
    if (new RegExp(`/api/${name}(?![\\w-])`).test(theirs)) throw new Error(`${entry} answers /api/${name} itself. Choose another name.`);
  }
  const step = migrationBetween(before, design);
  let migration: ApiPlan['migration'] = null;
  if (step) {
    if (/user_version/i.test(theirs)) throw new Error('The backend counts the versions of its database itself (user_version), so its tables have to be changed there.');
    const version = highestOf(database) + 1;
    const folder = entry.includes('/') ? entry.slice(0, entry.lastIndexOf('/') + 1) : '';
    let path = `${folder}migrations/${String(version).padStart(3, '0')}_api.sql`;
    for (let i = 2; Object.hasOwn(files, path); i++) path = `${folder}migrations/${String(version).padStart(3, '0')}_api_${i}.sql`;
    migration = { path, version, up: step.up, down: step.down };
    changes[path] = step.up;
    database.migrations = [...migrations, { version, file: path }];
    database.schemaVersion = version;
  }

  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const text = apiSection(design, String(database.file ?? `${design.database}.db`)).replace(/\n/g, eol);
  const next = section ? source.slice(0, section.from) + text + source.slice(section.to) : `${source}${source && !source.endsWith('\n') ? eol : ''}${source ? eol : ''}${text}${eol}`;
  if (next !== source) changes[entry] = next;
  const manifestText = `${JSON.stringify({ ...manifest, backend, databases, builder: { ...(isRecord(manifest.builder) ? manifest.builder : {}), api: design } }, null, 2)}\n`;
  if (JSON.stringify(JSON.parse(manifestText)) !== JSON.stringify(manifest)) changes['manifest.json'] = manifestText;
  const tests = design.tables.map(testPath);
  for (const table of design.tables) {
    const path = testPath(table);
    const test = testText(design, table);
    if ((files[path] === undefined || madeHere(files[path])) && files[path] !== test) changes[path] = test;
  }
  const removes = step?.removes ?? [];
  const drops = removes.map((name) => testPath({ name, fields: [] })).filter((path) => files[path] !== undefined && madeHere(files[path]));
  return { design, changes, drops, entry, migration, removes, tests };
}
