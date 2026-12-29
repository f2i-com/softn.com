/**
 * The host's side of one app using another: the copy of an app that answers without its page, on the
 * real engines, beside the person who opens that app, and what is kept of who may use what. What an
 * app is handed is in connections.test.ts, the question the person is asked in
 * connectionQuestion.test.tsx, and browsers are in e2e/tests/connections.spec.ts.
 */
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSqliteIdb, type FakeSqliteIdb } from '../../../packages/@softn/container/test/fake-sqlite-idb';
import { filesOf, pack } from '../../../examples/connected-apps/pack.mjs';
import type { CachedApp } from '../src/lib/appCache';
import type { AppRequest } from '../src/connections/answering';
import { memoryLocks } from './helpers/locks';

vi.mock('idb', () => import('./helpers/fakeIdb'));
const library = vi.hoisted(() => ({ apps: [] as unknown[] }));
vi.mock('../src/lib/appCache', () => ({
  getCachedApps: async () => library.apps,
  getCachedAppByOrigin: async (origin: string) => (library.apps as { origin: string }[]).find((app) => app.origin === origin) ?? null,
}));
vi.mock('../src/lib/editIndex', () => ({ hasDraft: () => false }));
vi.mock('@softn/runtime-shell/uiBackendBridge', async (real) => {
  const all = await real<typeof import('@softn/runtime-shell/uiBackendBridge')>();
  // The engines, on this thread: there is no Worker here.
  return { ...all, createUiBackendBridge: (options: Parameters<typeof all.createUiBackendBridge>[0]) => all.createUiBackendBridge({ ...options, isolation: 'inline', runtimeUrl: '/runtime/' }) };
});
const { createUiBackendBridge } = await import('@softn/runtime-shell/uiBackendBridge');
const { containerStoragePrefix } = await import('../src/lib/appCacheStorage');
const provider = await import('../src/connections/provider');
const store = await import('../src/connections/store');
const { undisturbed, whileOpen } = await import('../src/connections/hold');
const { answerFrom, whileAnswering } = await import('../src/connections/answering');

const CORE = path.resolve(__dirname, '../../../packages/@softn/core/dist');
const files = filesOf('customers') as Record<string, string>;
const bytes = pack(files) as Uint8Array;
const app = (origin: string, more: Partial<CachedApp> = {}): CachedApp =>
  ({ id: origin, origin, name: 'Customers', version: '1.0.0', bundleData: bytes, lastOpened: 1, ...more }) as unknown as CachedApp;
/** Each test has an app of its own: the copy that answered last is up for a moment after. */
const until = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));
let idb: FakeSqliteIdb;
const ends: (() => void)[] = [];

beforeEach(() => {
  idb = fakeSqliteIdb();
  library.apps = [];
  vi.stubGlobal('indexedDB', idb.factory);
  vi.stubGlobal('fetch', async (url: string) => new Response(readFileSync(path.join(CORE, /\/@softn\/core\/dist\/([\w.-]+\.wasm)$/.exec(String(url))![1])), { headers: { 'content-type': 'application/wasm' } }));
  vi.stubGlobal('navigator', { ...globalThis.navigator, locks: memoryLocks(), userActivation: { isActive: true } });
});
afterEach(async () => {
  for (const end of ends.splice(0)) end();
  await until(60);
  vi.unstubAllGlobals();
});

/** Customers as the person opens it: once nobody else has its data. */
async function opened(origin: string) {
  await new Promise<void>((ready) => { ends.push(whileOpen(origin, ready)); });
  let databases: { saveAll?(): Promise<unknown> } | null = null;
  const states: string[] = [];
  const bridge = createUiBackendBridge({
    appId: origin, storagePrefix: containerStoragePrefix(origin), manifest: JSON.parse(files['manifest.json']), bundleBytes: bytes, persistStorage: true,
    onDatabases: (now) => { databases = now; }, onPersistenceChange: ({ state, code }) => states.push(code ?? state),
  })!;
  const ask = async (method: 'GET' | 'POST', to: string, body?: object) => {
    const got = await bridge.netFetchHandler(to, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    return JSON.parse(String(got!.body));
  };
  return {
    states,
    names: async () => ((await ask('GET', '/api/customers')).customers as { name: string }[]).map(({ name }) => name),
    add: async (name: string) => { await ask('POST', '/api/customers', { name, email: `${name}@example.com` }); await databases!.saveAll!(); },
    close: async () => { bridge.dispose(); ends.pop()!(); await until(60); },
  };
}
const told = (id: string): AppRequest => ({ method: 'POST', path: '/api/activity', headers: { 'content-type': 'application/json', 'x-softn-delivery': id, 'x-softn-from': 'Invoicing' }, body: JSON.stringify({ customer_id: 1, what: `Invoice ${id}` }) });
const list: AppRequest = { method: 'GET', path: '/api/customers', headers: {} };

describe('an app that answers without its page', () => {
  it('is gone, with what it was told, before the person has the app open, and does not come back beside them', async () => {
    library.apps = [app('customers-a')];
    const first = await opened('customers-a');
    await first.add('Ada');
    await first.close();
    await until(1100);
    const delivered = provider.requestApp(app('customers-a'), told('1'));
    await until(330);
    const person = await opened('customers-a');
    expect(await delivered).toMatchObject({ status: 200 });
    // This one is open and says nothing: it is not gone round.
    await expect(provider.requestApp(app('customers-a'), told('2'))).rejects.toThrow('Customers is open, and does not answer now.');
    await person.add('Grace');
    expect(await person.names()).toEqual(['Ada', 'Grace']);
    expect(person.states.filter((state) => !['saving', 'saved'].includes(state))).toEqual([]);
    await person.close();
    await until(1100);
    const again = await provider.requestApp(app('customers-a'), list);
    expect(JSON.parse(again.body).customers).toHaveLength(2);
  }, 30_000);

  it('makes way at once when it has nothing to do', async () => {
    library.apps = [app('customers-f')];
    await provider.requestApp(app('customers-f'), list);
    const from = performance.now();
    await new Promise<void>((ready) => { ends.push(whileOpen('customers-f', ready)); });
    expect(performance.now() - from).toBeLessThan(700);
  }, 30_000);

  it('has saved what it was sent before it says that it has it', async () => {
    const plain = {
      'manifest.json': JSON.stringify({ name: 'Plain', version: '1.0.0', engine: 2, main: 'index.html', backend: { runtime: 'javascript', entry: 'b.js', mode: 'api', routes: ['/api/'] }, databases: [{ name: 'app', engine: 'sqlite', file: 'app.db', persist: true, seedSql: 'CREATE TABLE things (id INTEGER PRIMARY KEY)' }] }),
      'index.html': '',
      // It says nothing of saving, as most do not.
      'b.js': "globalThis.handleRequest = (q) => { const d = sqlite.open('app.db'); try { if (q.method === 'POST') d.execute('INSERT INTO things DEFAULT VALUES'); return { status: 200, json: d.query('SELECT count(*) AS n FROM things').rows[0].n }; } finally { d.close(); } };",
    };
    library.apps = [app('plain', { bundleData: pack(plain) as Uint8Array })];
    // The browser takes its time, as it does on a slow disk.
    let writing = 0;
    idb.beforeCommit = async () => { writing++; await until(300); writing--; };
    expect(await provider.requestApp(app('plain'), { ...told('1'), path: '/api/things' })).toEqual({ status: 200, body: '1' });
    expect([writing, idb.disk.size > 0]).toEqual([0, true]);
  }, 30_000);

  // A message sent while it starts can be missed, so it also looks who waits.
  it.each([['', false], [', also when it is not told', true]])('makes way at once, however often it is asked%s', async (_said, untold) => {
    const origin = `customers-b-${untold}`;
    if (untold) vi.stubGlobal('BroadcastChannel', undefined);
    library.apps = [app(origin)];
    let over = false;
    const reader = (async () => { while (!over) { await provider.requestApp(app(origin), list).catch(() => until(50)); await until(5); } })();
    await until(700);
    const from = performance.now();
    const release = await new Promise<number>((ready) => { ends.push(whileOpen(origin, () => ready(performance.now()))); });
    over = true;
    expect(release - from).toBeLessThan(1000);
    await reader;
  }, 30_000);

  it('does not bring back data that was removed while it waited, nor the app', async () => {
    library.apps = [app('customers-c')];
    const first = await opened('customers-c');
    await first.add('Ada');
    await first.close();
    await until(1100);
    let asked: Promise<unknown> | undefined;
    await undisturbed(['customers-c'], async () => {
      asked = provider.requestApp(app('customers-c'), told('1')).then(() => 'answered', (error: Error) => error.message);
      await until(400);
      idb.disk.clear();
      library.apps = [];
    });
    expect(await asked).toBe('Customers is not on this device any more.');
    await until(50);
    expect([...idb.disk.keys()]).toEqual([]);
  }, 30_000);

  it('waits for the person’s answer to what the app asks for', async () => {
    library.apps = [app('customers-d', { requestedCapabilities: ['net'] })];
    await expect(provider.requestApp(app('customers-d'), list)).rejects.toThrow('has a question for the person first');
    library.apps = [app('customers-d', { requestedCapabilities: ['net'], permissionsPromptedAt: 1 })];
    expect(await provider.requestApp(app('customers-d'), list)).toMatchObject({ status: 200 });
  }, 30_000);

  it('is asked in its own page while that is open', async () => {
    library.apps = [app('customers-e')];
    ends.push(whileOpen('customers-e', () => {}), whileAnswering('customers-e', async ({ path: to }) => ({ status: 200, body: `from the page: ${to}` })));
    expect(await provider.requestApp(app('customers-e'), list)).toEqual({ status: 200, body: 'from the page: /api/customers' });
  });
});

describe('an app that runs', () => {
  const save = vi.fn(async () => {});
  beforeEach(() => { save.mockClear(); });
  it('answers through the bridge of one SoftN draws, and saves what it was sent first', async () => {
    const netFetchHandler = vi.fn(async () => ({ status: 201, body: '{}' })) as never;
    expect(await answerFrom({ name: 'Customers', pending: false, bridge: { netFetchHandler }, save }, told('1'))).toEqual({ status: 201, body: '{}' });
    expect(save).toHaveBeenCalledTimes(1);
    expect(await answerFrom({ name: 'Customers', pending: false, bridge: { netFetchHandler }, save }, list)).toMatchObject({ status: 201 });
    expect(save).toHaveBeenCalledTimes(1);
  });
  it('answers through the backend of one with a page', async () => {
    const fetch = vi.fn(async () => ({ status: 200, body: new TextEncoder().encode('{"ü":1}') }));
    expect(await answerFrom({ name: 'Customers', pending: false, backend: { fetch } as never, save }, { ...list, path: '/api/customers?after=3' })).toEqual({ status: 200, body: '{"ü":1}' });
    expect(fetch.mock.calls).toMatchObject([[{ method: 'GET', path: '/api/customers', query: 'after=3' }]]);
  });
  it('says that it cannot yet, so that what is sent waits', async () => {
    await expect(answerFrom({ name: 'Customers', pending: true, bridge: null, save }, told('1'))).rejects.toThrow('waits for an answer to what it asks for');
    await expect(answerFrom({ name: 'Customers', pending: false, bridge: null, save }, told('1'))).rejects.toThrow('does not answer at /api/activity');
    await expect(answerFrom({ name: 'Customers', pending: false, save }, told('1'))).rejects.toThrow('is still starting');
    expect(save).not.toHaveBeenCalled();
  });
});

describe('which app is meant', () => {
  it('shows every app with the module, also one that took the name of another', async () => {
    library.apps = [app('newer', { lastOpened: 2 }), app('older'), app('other', { name: 'People' })];
    expect((await provider.providersOf('customers', 'invoicing')).map((one) => one.app.origin)).toEqual(['newer', 'older', 'other']);
    expect((await provider.providersOf('customers', 'older')).map((one) => one.app.origin)).toEqual(['newer', 'other']);
  });

  it('is the version the person went on with, or back to', async () => {
    const from = { origin: 'v1', version: '1.0.0', at: 1 };
    library.apps = [app('v2', { continuedFrom: from }), app('v1')];
    expect((await provider.providersOf('customers', 'x')).map((one) => one.app.origin)).toEqual(['v2']);
    library.apps = [app('v1'), app('v2', { continuedFrom: from, wentBackTo: 'v1' })];
    expect((await provider.providersOf('customers', 'x')).map((one) => one.app.origin)).toEqual(['v1']);
  });

  it('knows an app that sends over its versions, also when the first of them is gone', async () => {
    library.apps = [app('s1')];
    expect(await provider.historyOf('s1')).toEqual({ earlier: [], sender: 's1' });
    library.apps = [app('s2', { continuedFrom: { origin: 's1', version: '1', at: 1 } }), app('s1')];
    expect(await provider.historyOf('s2')).toEqual({ earlier: ['s1'], sender: 's1' });
    library.apps = [app('s3', { continuedFrom: { origin: 's2', version: '2', at: 1 } })];
    expect(await provider.historyOf('s3')).toEqual({ earlier: ['s2'], sender: 's1' });
  });
});

describe('what is kept of who may use what', () => {
  const grant = (consumer: string, of = 'customers', sender = 'invoicing') => ({ consumer, consumerName: 'Invoicing', sender, module: 'customers', provider: of, providerName: 'Customers', read: ['id'], send: ['what'], at: 1 });
  const waits = (consumer: string, id: string, of = 'customers', sender = 'invoicing') => ({ consumer, sender, provider: of, module: 'customers', id, data: {}, at: 1, tries: 0 });
  afterEach(async () => { for (const one of ['invoicing', 'invoicing-2', 'other']) await store.forgetConnections(one); });

  it('is taken back for every version of the app, and for no other', async () => {
    await store.writeGrant(grant('invoicing'));
    await store.writeGrant(grant('invoicing-2'));
    await store.writeGrant(grant('other', 'customers', 'other'));
    await store.writeDelivery(waits('invoicing', 'a'));
    await store.writeDelivery(waits('other', 'a', 'customers', 'other'));
    expect(await store.waitingOf({ sender: 'invoicing', module: 'customers' })).toBe(1);
    await store.revoke({ sender: 'invoicing', module: 'customers' });
    expect((await store.grantsOf('customers')).map(({ consumer }) => consumer)).toEqual(['other']);
    expect(await store.deliveriesOf('invoicing')).toEqual([]);
    expect(await store.deliveriesOf('other')).toHaveLength(1);
  });

  it('goes on to the version the person takes their data to, with what waits for it', async () => {
    await store.writeGrant(grant('invoicing'));
    await store.writeDelivery(waits('invoicing', 'a'));
    await store.writeDelivery(waits('invoicing', 'b', 'elsewhere'));
    await store.followVersion('customers', 'customers-2');
    expect(await store.readGrant('invoicing', 'customers')).toMatchObject({ provider: 'customers-2' });
    expect((await store.deliveriesOf('invoicing')).map(({ id, provider: of }) => [id, of])).toEqual([['a', 'customers-2'], ['b', 'elsewhere']]);
  });
});
