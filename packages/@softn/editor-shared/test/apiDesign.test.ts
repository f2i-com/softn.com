/** Tables and their API as source, on the real engines: what is written, what is refused, and what stays the person's. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@softn/runtime-shell/uiBackendBridge', async (original) => {
  const real = await original<typeof import('@softn/runtime-shell/uiBackendBridge')>();
  return { ...real, createUiBackendBridge: (options: Parameters<typeof real.createUiBackendBridge>[0]) => real.createUiBackendBridge({ ...options, isolation: 'inline', runtimeUrl: '/runtime/' }) };
});
import { runRequestTest } from '@softn/runtime-shell/requestTests';
import { checkDesign, findSection, migrationBetween, planApi, readApiDesign, type ApiDesign, type ApiTable } from '../src/apiDesign';
import { tryApi, tryMigration } from '../src/apiTrial';

const customers: ApiTable = { name: 'customers', fields: [{ name: 'name', type: 'TEXT', required: true }, { name: 'email', type: 'TEXT', required: true, unique: true }] };
const invoices: ApiTable = { name: 'invoices', fields: [{ name: 'number', type: 'TEXT', required: true, unique: true }, { name: 'total', type: 'REAL', required: true }, { name: 'paid', type: 'BOOLEAN' }], belongsTo: { table: 'customers', field: 'customer_id' } };
const design = (...tables: ApiTable[]): ApiDesign => ({ version: 1, database: 'app', tables });
const NEW = { 'manifest.json': '{"name":"Shop","version":"1.0.0","engine":2,"main":"index.html"}', 'index.html': '<h1>Shop</h1>' };

/** An app somebody wrote: its own table, its own route, and words of theirs before and after. */
const OWN = `// Written by hand.
function handleRequest(req) {
  if (req.path !== '/api/notes') return { status: 404, json: { error: 'Mine says no.' } };
  const db = sqlite.open('shop.db');
  try { return { status: 200, json: { notes: db.query('SELECT text FROM notes').rows } }; } finally { db.close(); }
}
globalThis.handleRequest = handleRequest;
// The last line, without an end`;
const THEIRS = {
  'manifest.json': JSON.stringify({
    name: 'Shop', version: '1.0.0', engine: 2, main: 'index.html', custom: { kept: [1, 2] },
    backend: { runtime: 'typescript', entry: 'server/main.ts', mode: 'api', routes: ['/api/'] },
    databases: [{ name: 'app', engine: 'sqlite', file: 'shop.db', seedSql: 'server/schema.sql', schemaVersion: 2, migrations: [{ version: 2, file: 'server/migrations/002.sql' }] }],
  }),
  'server/main.ts': OWN,
  'server/schema.sql': "CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT); INSERT INTO notes (text) VALUES ('Mine');",
  'server/migrations/002.sql': 'ALTER TABLE notes ADD COLUMN done INTEGER;',
};
const after = (files: Record<string, string>, plan: { changes: Record<string, string>; drops: string[] }): Record<string, string> => {
  const next = { ...files, ...plan.changes };
  for (const path of plan.drops) delete next[path];
  return next;
};
const manifestOf = (files: Record<string, string>) => JSON.parse(files['manifest.json']) as Record<string, never>;

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (url: string | URL) => {
    const engine = /\/@softn\/core\/dist\/([\w.-]+\.wasm)$/.exec(String(url));
    return new Response(readFileSync(resolve('../core/dist', engine![1])), { headers: { 'content-type': 'application/wasm' } });
  }));
});

describe('customers and their invoices', () => {
  it('are made in a new app, there and back, with every rule tested', async () => {
    const plan = planApi(NEW, design(customers, invoices));
    expect(Object.keys(plan.changes).sort()).toEqual(['backend/api.js', 'backend/migrations/002_api.sql', 'manifest.json', 'tests/api-customers.requests.json', 'tests/api-invoices.requests.json']);
    const trial = await tryApi({ textFiles: NEW }, plan);
    expect(trial).toEqual({ reversible: true, tests: [
      { name: 'The API of customers', ok: true, statuses: [201, 409, 422, 200, 200, 200, 404] },
      { name: 'The API of invoices', ok: true, statuses: [201, 201, 409, 422, 422, 409, 200, 200, 200, 404] },
    ] });
    expect(readApiDesign(after(NEW, plan))).toEqual(design(customers, invoices));
  }, 60_000);

  it('answer in the types they were designed with, a hundred at a time, and refuse what is not in the design', async () => {
    const files = after(NEW, planApi(NEW, design(customers, invoices)));
    const row = { number: 'A-1', total: 12.5, paid: true, customer_id: 1 };
    const post = (path: string, body: unknown, expectation: object) => ({ method: 'POST', path, body, expect: expectation });
    const result = await runRequestTest(manifestOf(files), { textFiles: files }, { name: 'more', steps: [
      post('/api/customers', { name: 'Zoë', email: 'z@example.com' }, { status: 201, contains: ['Zoë'] }),
      post('/api/invoices', row, { status: 201, contains: ['"paid":true', '"total":12.5', '"customer_id":1'] }),
      post('/api/invoices', { ...row, number: 'A-2', paid: undefined }, { status: 201, contains: ['"paid":null'] }),
      post('/api/invoices', { ...row, number: 'A-3', total: '12' }, { status: 422, contains: ['"field":"total"'] }),
      post('/api/invoices', { ...row, number: 'A-3', extra: 1 }, { status: 422, contains: ['extra'] }),
      post('/api/invoices', { ...row, number: 'A-3', customer_id: null }, { status: 422, contains: ['customer_id'] }),
      post('/api/customers', { name: '  ', email: 'y@example.com' }, { status: 422 }),
      { method: 'PUT', path: '/api/invoices/2', body: { number: 'A-1' }, expect: { status: 409, contains: ['"field":"number"'] } },
      { method: 'DELETE', path: '/api/customers/1', expect: { status: 409, contains: ['It still has invoices.'] } },
      { method: 'PUT', path: '/api/invoices/2', body: { number: 'A-2' }, expect: { status: 200 } },
      { method: 'PUT', path: '/api/invoices/2', body: { customer_id: 7 }, expect: { status: 422 } },
      { method: 'POST', path: '/api/customers', body: 'not json', expect: { status: 400 } },
      { method: 'DELETE', path: '/api/customers', expect: { status: 405 } },
      { method: 'GET', path: '/api/constructor', expect: { status: 404 } },
      ...Array.from({ length: 20 }, (_, i) => post('/api/customers', { name: `n${i}`, email: `${i}@example.com` }, { status: 201 })),
      { method: 'GET', path: '/api/customers?after=20', expect: { status: 200, contains: ['"id":21', '"next":null'], excludes: ['"id":20'] } },
    ] });
    expect(result.why).toBeUndefined();
  }, 60_000);

  it('are answered once they are kept when something changed, and at once when they are only read', async () => {
    const files = after(NEW, planApi(NEW, design(customers)));
    const scope: { handleRequest?: (request: object) => { status: number; headers: Record<string, string> } } = {};
    const db = { execute: () => {}, query: () => ({ rows: [] }), close: () => {} };
    new Function('globalThis', 'sqlite', files['backend/api.js'])(scope, { open: () => db });
    const ask = (method: string, path: string, body = '{}') => scope.handleRequest!({ method, path, query: '', body });
    expect(ask('GET', '/api/customers').headers).toEqual({ 'Cache-Control': 'no-store' });
    expect(ask('POST', '/api/customers').headers).toEqual({ 'Cache-Control': 'no-store', 'X-SoftN-Flush': 'sqlite' });
    expect(ask('GET', '/api/customers').headers).not.toHaveProperty('X-SoftN-Flush');
  });
});

describe('an app somebody wrote', () => {
  it('keeps every line of theirs, its own route and its rows, and is changed in the same place again', async () => {
    const first = planApi(THEIRS, design(customers));
    const one = after(THEIRS, first);
    expect(first.migration).toMatchObject({ path: 'server/migrations/003_api.sql', version: 3 });
    expect(one['server/main.ts'].startsWith(OWN + '\n\n// <softn-api>')).toBe(true);
    expect(manifestOf(one)).toMatchObject({ custom: { kept: [1, 2] }, databases: [{ schemaVersion: 3, migrations: [{ version: 2 }, { version: 3, file: 'server/migrations/003_api.sql' }] }] });
    expect(one['server/migrations/002.sql']).toBe(THEIRS['server/migrations/002.sql']);

    // They write on, above it and below it.
    one['server/main.ts'] = `// Mine, above.\n${one['server/main.ts']}\n// Mine, below.\n`;
    const more: ApiTable = { ...customers, fields: [...customers.fields, { name: 'phone', type: 'TEXT' }, { name: 'vip', type: 'BOOLEAN', required: true }] };
    const second = planApi(one, design(more, invoices));
    expect(second.migration!.up).toMatch(/ALTER TABLE "customers" ADD COLUMN "phone" TEXT;[\s\S]*"vip" INTEGER NOT NULL DEFAULT 0/);
    const two = after(one, second);
    const section = findSection(two['server/main.ts'])!;
    expect(two['server/main.ts'].slice(0, section.from)).toBe(`// Mine, above.\n${OWN}\n\n`);
    expect(two['server/main.ts'].slice(section.to)).toBe('\n\n// Mine, below.\n');

    const trial = await tryApi({ textFiles: one }, second);
    expect(trial.reversible).toBe(true);
    expect(trial.tests.map(({ ok, why }) => why ?? ok)).toEqual([true, true]);
    const own = await runRequestTest(manifestOf(two), { textFiles: two }, { name: 'theirs', steps: [
      { method: 'GET', path: '/api/notes', expect: { status: 200, contains: ['Mine'] } },
      { method: 'GET', path: '/api/else', expect: { status: 404, contains: ['Mine says no.'] } },
    ] });
    expect(own.why).toBeUndefined();
    // The same design again changes nothing.
    expect(planApi(two, design(more, invoices)).changes).toEqual({});
  }, 60_000);

  it('is not written over: not in the section, not in a test, not a table or a route of theirs', () => {
    const files = after(THEIRS, planApi(THEIRS, design(customers)));
    const touched = { ...files, 'server/main.ts': files['server/main.ts'].replace('at most 10000', 'at most 20000') };
    expect(() => planApi(touched, design(customers, invoices))).toThrow(/written between the <softn-api> lines of server\/main\.ts/);
    expect(planApi(touched, design(customers, invoices), { replaceEdited: true }).changes['server/main.ts']).toContain('at most 10000');
    const test = 'tests/api-customers.requests.json';
    const theirs = files[test].replace('"status": 409', '"status": 418');
    expect(planApi({ ...files, [test]: theirs }, design({ ...customers, fields: [...customers.fields, { name: 'phone', type: 'TEXT' }] })).changes[test]).toBeUndefined();
    expect(() => planApi(THEIRS, design({ ...customers, name: 'notes' }))).toThrow(/a table called notes already/);
    const answers = { ...THEIRS, 'server/main.ts': OWN.replaceAll('/api/notes', '/api/customers') };
    expect(() => planApi(answers, design(customers))).toThrow(/answers \/api\/customers itself/);
    expect(() => planApi({ ...THEIRS, 'manifest.json': THEIRS['manifest.json'].replace('typescript', 'php') }, design(customers))).toThrow(/written in php/);
    expect(() => planApi({ ...THEIRS, 'server/main.ts': `${OWN}\nPRAGMA user_version` }, design(customers))).toThrow(/user_version/);
  });

  it.each([
    ['globalThis.fetch = (req) =>', ';'],
    ['globalThis.handleRequest = (req) =>', ';'],
    ['function handleRequest(req) { return', '; }'],
  ])('goes on answering its own routes from %s', async (from, to) => {
    const files = { ...THEIRS, 'server/main.ts': `${from} ({ status: 200, json: { mine: req.path } })${to}` };
    const mine = { name: 'Mine', steps: [{ method: 'GET', path: '/api/mine', expect: { status: 200, contains: ['/api/mine'] } }] };
    const run = (textFiles: Record<string, string>) => runRequestTest(manifestOf(textFiles), { textFiles }, mine as never);
    expect(await run(files)).toMatchObject({ ok: true });
    expect(await run(after(files, planApi(files, design(customers))))).toMatchObject({ ok: true });
  });

  it('is asked for another name where the program makes the table itself', () => {
    for (const sql of ["'CREATE TABLE IF NOT EXISTS customers (tel TEXT)'", '"CREATE TABLE \\"customers\\" (tel TEXT)"', '`create table\n  Customers (tel TEXT)`']) {
      const line = `sqlite.open('shop.db').execute(${sql});`;
      for (const files of [{ ...THEIRS, 'server/main.ts': `${line}\n${OWN}` }, { ...THEIRS, 'server/tables.js': line }]) {
        expect(() => planApi(files, design(customers)), sql).toThrow('The app’s program makes a table called customers itself');
      }
    }
    expect(() => planApi({ ...THEIRS, 'server/main.ts': `${OWN}\n// customers are not made here: DROP TABLE customers` }, design(customers))).not.toThrow();
  });

  it('keeps Windows line ends', () => {
    const files = { ...THEIRS, 'server/main.ts': OWN.replace(/\n/g, '\r\n') };
    const one = after(files, planApi(files, design(customers)));
    expect(/[^\r]\n/.test(one['server/main.ts'])).toBe(false);
    expect(findSection(one['server/main.ts'])!.edited).toBe(false);
  });
});

describe('the way back', () => {
  it('is there for a table that goes, which says so, and takes its test with it', async () => {
    const files = after(NEW, planApi(NEW, design(customers, invoices)));
    const plan = planApi(files, design(customers));
    expect(plan.removes).toEqual(['invoices']);
    expect(plan.drops).toEqual(['tests/api-invoices.requests.json']);
    expect(plan.migration!.down).toContain('CREATE TABLE "invoices"');
    expect(await tryMigration({ textFiles: files }, plan)).toBe(true);
  }, 30_000);

  it('leads there again: a table that went can be made anew', async () => {
    const one = after(NEW, planApi(NEW, design(customers, invoices)));
    const two = after(one, planApi(one, design(customers)));
    const plan = planApi(two, design(customers, invoices));
    expect(await tryApi({ textFiles: two }, plan)).toMatchObject({ reversible: true, tests: [{ ok: true }, { ok: true }] });
  });

  it('is refused when it does not lead back, and a migration that breaks leaves nothing', async () => {
    const plan = planApi(NEW, design(customers));
    expect(await tryMigration({ textFiles: NEW }, { ...plan, migration: { ...plan.migration!, down: 'SELECT 1;' } })).toBe(false);
    await expect(tryMigration({ textFiles: NEW }, { ...plan, migration: { ...plan.migration!, up: `${plan.migration!.up}CREATE TABLE "customers" (x);` } })).rejects.toThrow(/already exists/);
  }, 30_000);

  it('does not take out or change a field people have, or link rows to nothing', () => {
    const was = design(customers, invoices);
    const less = design({ ...customers, fields: [customers.fields[0]] }, invoices);
    expect(() => migrationBetween(was, less)).toThrow(/cannot take a field out yet/);
    expect(() => migrationBetween(was, design({ ...customers, fields: [customers.fields[0], { ...customers.fields[1], type: 'REAL' }] }, invoices))).toThrow(/cannot change a field yet/);
    expect(() => migrationBetween(was, design(customers, { ...invoices, belongsTo: undefined }))).toThrow(/what invoices belongs to/i);
    expect(() => checkDesign(design(invoices, customers))).toThrow(/has to come before it/);
    expect(() => checkDesign(design(customers))).not.toThrow();
    for (const [table, why] of [
      [{ ...customers, name: 'Customers' }, /small letter/], [{ ...customers, name: 'sqlite_x' }, /keeps for itself/],
      [{ ...customers, fields: [] }, /from one to 60/], [{ ...customers, fields: [{ name: 'id', type: 'TEXT' }] }, /has an id already/],
      [{ ...customers, fields: [customers.fields[0], customers.fields[0]] }, /two fields/],
    ] as const) expect(() => checkDesign(design(table as ApiTable))).toThrow(why);
    expect(() => checkDesign(design(customers, customers))).toThrow(/two tables/);
  });
});
