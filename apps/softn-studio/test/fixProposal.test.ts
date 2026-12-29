/**
 * A proposed fix, from what the developer panel saw to the change of the project. The model is
 * a stand-in that answers what the test gives it; the backend and its database are the real ones.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import type { RequestTrace } from '@softn/container';

vi.mock('@softn/runtime-shell/uiBackendBridge', async (original) => {
  const real = await original<typeof import('@softn/runtime-shell/uiBackendBridge')>();
  return { ...real, createUiBackendBridge: (options: Parameters<typeof real.createUiBackendBridge>[0]) => real.createUiBackendBridge({ ...options, isolation: 'inline', runtimeUrl: '/runtime/' }) };
});
import { applyFix, changedTexts, doubtOf, evidenceOf, proposeFix, readProposal, sourceToSend, tryFix, type FixProposal } from '../src/lib/fixProposal';
import { useVFSStore } from '../src/stores/vfsStore';
import type { ProviderConfig } from '../src/types/studio';

const BACKEND = `function handleRequest(req) {
  const db = sqlite.open('app.db');
  try {
    if (req.method === 'POST') db.execute('INSERT INTO customers (nmae) VALUES (?)', [JSON.parse(req.body).name]);
    return { status: 200, json: { customers: db.query('SELECT name FROM customers ORDER BY id').rows } };
  } catch (error) {
    return { status: 500, json: { error: String(error) } };
  } finally { db.close(); }
}
globalThis.handleRequest = handleRequest;
`;
const APP = {
  'manifest.json': JSON.stringify({
    name: 'Customers', version: '1.0.0', engine: 2, main: 'index.html',
    backend: { runtime: 'javascript', entry: 'backend/api.js', mode: 'api', routes: ['/api/'] },
    databases: [{ name: 'app', engine: 'sqlite', file: 'app.db', seedSql: 'backend/schema.sql' }],
  }),
  'index.html': '<!doctype html><title>Customers</title>',
  'backend/api.js': BACKEND,
  'backend/schema.sql': 'CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL);',
  'permission.json': '{"permissions":{}}',
  'builder/notes.json': '{"private":true}',
};
const TEST = { name: 'A customer can be added', steps: [{ method: 'POST', path: '/api/customers', body: { name: 'Ada' }, expect: { status: 200, contains: ['Ada'] } }] };
const FIX: FixProposal = { diagnosis: 'The column is called name.', changes: [{ path: 'backend/api.js', find: '(nmae)', replace: '(name)' }], test: TEST };
const provider = { id: 'mine', name: 'My model', type: 'openai', baseUrl: 'http://localhost:9999/v1', modelId: 'a-model', apiKey: '' } as unknown as ProviderConfig;
const failed: RequestTrace = {
  id: 1, method: 'POST', path: '/api/customers', query: ['token'], at: 0, status: 500, ms: 3, engineMs: 2, sqlMs: 1, more: 0, wrote: [], saves: [],
  statements: [{ dbKey: 'app.db', text: 'INSERT INTO customers (nmae) VALUES (?)', ms: 1, error: 1 }],
};

const store = () => useVFSStore.getState();
const files = () => new Map(store().files);
const everything = () => JSON.stringify([[...store().files].map(([path, file]) => [path, file.version, file.content]), store().history.length, store().journal.length]);
/** The model's answers in their order, and what it was sent. */
function model(...answers: unknown[]): Array<{ messages: Array<{ role: string; content: string }> }> {
  const sent: Array<{ messages: Array<{ role: string; content: string }> }> = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init: RequestInit) => {
    const engine = /\/@softn\/core\/dist\/([\w.-]+\.wasm)$/.exec(String(url));
    if (engine) return new Response(readFileSync(new URL(`../../../packages/@softn/core/dist/${engine[1]}`, import.meta.url)), { headers: { 'content-type': 'application/wasm' } });
    sent.push(JSON.parse(String(init.body)));
    const answer = answers.shift();
    if (answer === undefined) return new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)));
    return new Response(JSON.stringify({ choices: [{ message: { content: typeof answer === 'string' ? answer : JSON.stringify(answer) }, finish_reason: 'stop' }] }), { headers: { 'content-type': 'application/json' } });
  }));
  return sent;
}

beforeEach(() => {
  store().reset();
  model();
  store().openFiles(Object.entries(APP).map(([path, content]) => ({ path, content })));
});
afterEach(() => { vi.unstubAllGlobals(); });

it('is tried on a copy, shows the fault and its cure there, and becomes one change that can be undone', async () => {
  const sent = model('Here it is:\n```json\n' + JSON.stringify(FIX) + '\n```');
  const before = everything();
  const evidence = evidenceOf(failed, [{ id: 1, level: 'error', text: 'no such column for ada@example.com', count: 1 }], undefined);
  const tried = await proposeFix(provider, files(), evidence);
  expect(everything()).toBe(before);
  expect(tried.before).toMatchObject({ ok: false, statuses: [500] });
  expect(tried.after).toEqual({ name: TEST.name, ok: true, statuses: [200] });
  expect(doubtOf(tried)).toBeNull();
  expect(tried.diff.map(({ path, added, removed }) => [path, added, removed])).toEqual([['backend/api.js', 1, 1], ['tests/a-customer-can-be-added.requests.json', expect.any(Number), 0]]);

  expect(sent).toHaveLength(1);
  const asked = sent[0].messages.map(({ content }) => content).join('\n');
  expect(asked).toContain('failed with SQLite error 1');
  expect(asked).toContain('no such column for …');
  expect(asked).not.toContain('ada@example.com');
  expect(asked).not.toContain('"private":true');

  applyFix(tried);
  expect(store().readFile('backend/api.js')).toBe(BACKEND.replace('nmae', 'name'));
  expect(JSON.parse(String(store().readFile('tests/a-customer-can-be-added.requests.json')))).toEqual(TEST);
  store().undoLast();
  expect(store().readFile('backend/api.js')).toBe(BACKEND);
  expect(store().files.has('tests/a-customer-can-be-added.requests.json')).toBe(false);
}, 30_000);

it('asks once more when the change does not mend it, with what was wrong', async () => {
  const wrong = { ...FIX, changes: [{ path: 'backend/api.js', find: '(nmae)', replace: '(title)' }] };
  const sent = model(wrong, FIX);
  const tried = await proposeFix(provider, files(), evidenceOf(failed, [], undefined));
  expect(sent).toHaveLength(2);
  expect(sent[1].messages.at(-1)!.content).toContain('answered 500, and 200 was expected');
  expect(doubtOf(tried)).toBeNull();
}, 30_000);

it('says so when its test shows nothing, or another test of the app breaks', async () => {
  const shows = await tryFix(files(), { ...FIX, test: { name: 'It lists', steps: [{ method: 'GET', path: '/api/customers', expect: { status: 200 } }] } });
  expect(doubtOf(shows)).toMatch(/passes without the change too/);
  store().createFile('tests/list.requests.json', JSON.stringify({ name: 'The list is there', steps: [{ method: 'GET', path: '/api/customers', expect: { contains: ['customers'] } }] }));
  const breaks = await tryFix(files(), { ...FIX, changes: [...FIX.changes, { path: 'backend/api.js', find: 'json: { customers:', replace: 'json: { people:' }] });
  expect(breaks.after.ok).toBe(true);
  expect(doubtOf(breaks)).toMatch(/another test of the app fails: The list is there/);
}, 30_000);

it('leaves the app untouched when it is cancelled, while it asks and while it tries', async () => {
  const before = everything();
  model();
  const asking = new AbortController();
  const first = proposeFix(provider, files(), evidenceOf(failed, [], undefined), { signal: asking.signal });
  setTimeout(() => asking.abort(), 20);
  await expect(first).rejects.toThrow();
  model(FIX);
  const trying = new AbortController();
  await expect(proposeFix(provider, files(), evidenceOf(failed, [], undefined), { signal: trying.signal, onStep: (step) => { if (step === 'trying') queueMicrotask(() => trying.abort()); } })).rejects.toThrow();
  expect(everything()).toBe(before);
}, 30_000);

it('is not applied over a file that has changed since, or was added', async () => {
  const tried = await tryFix(files(), FIX);
  store().updateFile('index.html', '<!doctype html><title>Mine</title>');
  const before = everything();
  expect(() => applyFix(tried)).toThrow(/index\.html was changed since/);
  const again = await tryFix(files(), FIX);
  store().createFile('extra.js', '');
  expect(() => applyFix(again)).toThrow(/did not have/);
  store().undoLast();
  expect(everything()).toBe(before);
}, 30_000);

it('may not change what the app is allowed, Agent’s notes, a test, or anything it does not name exactly', async () => {
  const now = files();
  const change = (path: string, find = 'x', replace = 'y') => () => changedTexts(now, [{ path, find, replace }]);
  expect(change('permission.json')).toThrow(/permission\.json/);
  const manifest = JSON.parse(APP['manifest.json']) as Record<string, unknown>;
  for (const part of ['permissions', 'connections']) {
    const asks = JSON.stringify({ ...manifest, [part]: { network: true, uses: [] } });
    expect(() => changedTexts(now, [{ path: 'manifest.json', content: asks }])).toThrow(`"${part}" in manifest.json`);
    // Nor may it take one out.
    const had = new Map(now).set('manifest.json', { ...now.get('manifest.json')!, content: asks });
    expect(() => changedTexts(had, [{ path: 'manifest.json', content: APP['manifest.json'] }])).toThrow(`"${part}" in manifest.json`);
    expect([...changedTexts(had, [{ path: 'manifest.json', content: JSON.stringify({ ...JSON.parse(asks), version: '9.9.9' }) }]).keys()]).toEqual(['manifest.json']);
  }
  expect(change('builder/notes.json')).toThrow(/not part of the app/);
  expect(change('gone.js')).toThrow(/not there/);
  expect(change('backend/api.js', 'not in it')).toThrow(/not in it/);
  expect(change('backend/api.js', 'db')).toThrow(/more than once/);
  for (const path of ['../out.js', '/etc/out.js', 'a/../../out.js']) expect(() => changedTexts(now, [{ path, content: '' }])).toThrow(/cannot be done/);
  expect(() => changedTexts(now, [{ path: 'index.html', content: APP['index.html'] }])).toThrow(/changes nothing/);
  await expect(tryFix(now, { ...FIX, changes: [{ path: 'tests/one.requests.json', content: '{}' }] })).rejects.toThrow(/a test of the app/);
  // A file with Windows line ends keeps them.
  store().updateFile('index.html', 'one\r\ntwo\r\nthree');
  expect(changedTexts(files(), [{ path: 'index.html', find: 'one\ntwo', replace: 'one\nand two' }]).get('index.html')).toBe('one\r\nand two\r\nthree');
});

it('takes an answer apart strictly', () => {
  expect(readProposal(JSON.stringify(FIX))).toEqual(FIX);
  expect(() => readProposal('I cannot say.')).toThrow(/not the JSON/);
  expect(() => readProposal(JSON.stringify({ ...FIX, changes: [] }))).toThrow(/changes nothing/);
  expect(() => readProposal(JSON.stringify({ ...FIX, test: { name: 'x', steps: [{ path: '/api/x' }] } }))).toThrow(/expects something/);
  expect(() => readProposal(JSON.stringify({ ...FIX, test: { name: 'x', steps: [{ path: 'https://example.com/', expect: { status: 200 } }] } }))).toThrow(/begins with/);
});

it('sends the backend first, and says what there was no room for', () => {
  store().createFile('long.js', 'x'.repeat(170_000));
  expect(sourceToSend(files())).toEqual({ sent: ['manifest.json', 'backend/api.js', 'backend/schema.sql', 'index.html', 'permission.json'], left: ['long.js'] });
});
