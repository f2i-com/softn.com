/**
 * An app with SQLite databases open twice, in one page or as one mount takes over from another:
 * no copy writes over what the other saved, and the person is told when one is not saved.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { mountSoftNContainer, type SoftNContainerHandle } from '../src/index';
import { LocalBackendTransport, SqlitePersistenceError } from '../src/local-backend-transport';
import type { BackendToHostMsg, HostToBackendMsg } from '../src/backend-runtime';
import type { SqlitePersistenceStatus } from '../src/types';

const ENGINES = path.resolve(__dirname, '..', 'dist', 'runtime', 'engines');
const XDB_WASM = path.join(ENGINES, 'xdb-wasm.wasm');
const XDB_GLUE = path.join(ENGINES, 'xdb-wasm.glue.js');
const LITE_WASM = new Uint8Array(fs.readFileSync(path.join(ENGINES, 'zipp-javascript-lite.wasm')));

const transports: LocalBackendTransport[] = [];
const handles: SoftNContainerHandle[] = [];

function transport(storagePrefix: string, isolation: 'inline' | 'worker' = 'inline'): LocalBackendTransport {
  const t = new LocalBackendTransport({
    appId: 'copies',
    storagePrefix,
    runtimeUrl: '/runtime/',
    persistStorage: true,
    storage: localStorage,
    isolation,
    databases: [{ name: 'app', engine: 'sqlite', file: 'db/app.db', persist: true }],
    textFiles: {},
    binaryFiles: {},
    xdbModule: XDB_WASM,
    xdbGlueUrl: XDB_GLUE,
  });
  transports.push(t);
  return t;
}

async function opened(t: LocalBackendTransport): Promise<(sql: string) => Promise<unknown[]>> {
  await t.ready;
  const { id } = (await t.sqliteOp('open', ['db/app.db'])) as { id: number };
  return async (sql) => {
    const read = /^SELECT/i.test(sql);
    const answer = (await t.sqliteOp(read ? 'query' : 'execute', [id, sql])) as { rows?: unknown[][]; error?: string };
    if (answer.error) throw new Error(answer.error);
    return (answer.rows ?? []).map((row) => row[0]);
  };
}

afterEach(async () => {
  for (const handle of handles.splice(0)) handle.dispose();
  for (const t of transports.splice(0)) t.dispose();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  await new Promise((resolve) => setTimeout(resolve, 20));
  localStorage.clear();
});

describe('two copies of one app in one page', () => {
  it('does not write over the database the other copy saved', async () => {
    const a = transport('two-copies:');
    const inA = await opened(a);
    await inA('CREATE TABLE notes (t TEXT)');
    await a.flushAndAck();
    const b = transport('two-copies:');
    const inB = await opened(b);

    await inA("INSERT INTO notes VALUES ('from A')");
    expect((await a.flushAndAck()).state).toBe('saved');
    await inB("INSERT INTO notes VALUES ('from B')");
    const refused = await b.flushAndAck().catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(SqlitePersistenceError);
    expect((refused as SqlitePersistenceError).code).toBe('revision-conflict');
    // The copy that was not refused goes on saving.
    await inA("INSERT INTO notes VALUES ('more from A')");
    expect((await a.flushAndAck()).state).toBe('saved');

    a.dispose();
    b.dispose();
    const next = await opened(transport('two-copies:'));
    expect(await next('SELECT t FROM notes')).toEqual(['from A', 'more from A']);
  });

  it('saves nothing for a copy that opened the database and changed nothing in it', async () => {
    const a = transport('two-idle:');
    const inA = await opened(a);
    await inA('CREATE TABLE IF NOT EXISTS notes (t TEXT)');
    await a.flushAndAck();
    const b = transport('two-idle:');
    const inB = await opened(b);
    // What an app runs each time it starts.
    await inB('CREATE TABLE IF NOT EXISTS notes (t TEXT)');
    expect(await b.flushAndAck()).toMatchObject({ state: 'saved', revision: 1 });
    await inA("INSERT INTO notes VALUES ('from A')");
    expect(await a.flushAndAck()).toMatchObject({ state: 'saved', revision: 2 });
  });

  it('writes the image one copy has waiting before the other copy is held against it', async () => {
    const a = transport('two-waiting:');
    const b = transport('two-waiting:');
    await Promise.all([a.ready, b.ready]);
    const save = (t: LocalBackendTransport, byte: number, revision: number) =>
      (t as unknown as { handleBackendMessage(msg: BackendToHostMsg): void }).handleBackendMessage({
        type: 'sqlite-persist',
        dbKey: 'db/app.db',
        bytes: new Uint8Array([byte]),
        meta: { revision, checksum: '', schemaVersion: 1 } as Extract<BackendToHostMsg, { type: 'sqlite-persist' }>['meta'],
      });
    save(a, 1, 1);
    save(a, 2, 2);
    save(b, 9, 1);
    await expect.poll(() => (b.getPersistenceStatus('db/app.db') as SqlitePersistenceStatus).state).toBe('unsaved-changes');
    expect((a.getPersistenceStatus('db/app.db') as SqlitePersistenceStatus).state).toBe('saved');
    expect(localStorage.getItem('two-waiting:sqlite:db/app.db')).toBe(btoa('\x02'));
  });

  it('tells the person, once, that what they change is not kept', async () => {
    const page = `<!doctype html><html><body><p id="out"></p><button id="add">add</button><script type="module">
      import { sqlite } from 'softn:sqlite';
      const db = await sqlite.open('app');
      await db.execute('CREATE TABLE IF NOT EXISTS notes (t TEXT)');
      const out = document.getElementById('out');
      out.textContent = 'ready';
      document.getElementById('add').addEventListener('click', async () => {
        await db.execute("INSERT INTO notes VALUES ('x')");
        out.textContent = await db.flush().then(() => 'saved', (error) => 'refused ' + error.message);
      });
    </script></body></html>`;
    const mount = async () => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const errors: string[] = [];
      const statuses: SqlitePersistenceStatus[] = [];
      const handle = await mountSoftNContainer(host, {
        appId: 'told-once',
        isolation: 'inline',
        permissionMode: 'preapproved',
        engineWasm: { lite: LITE_WASM },
        xdbWasm: XDB_WASM,
        xdbGlueUrl: XDB_GLUE,
        source: { 'index.html': page },
        onError: (error) => errors.push(error.message),
        onPersistenceChange: (status) => statuses.push(status),
      });
      handles.push(handle);
      const text = () => handle.shadowRoot.getElementById('out')!.textContent ?? '';
      await expect.poll(text, { timeout: 10_000 }).toBe('ready');
      const add = async () => {
        handle.shadowRoot.getElementById('out')!.textContent = '';
        handle.shadowRoot.getElementById('add')!.click();
        await expect.poll(text, { timeout: 10_000 }).not.toBe('');
        return text();
      };
      return { add, errors, statuses };
    };
    const a = await mount();
    expect(await a.add()).toBe('saved');
    const b = await mount();
    expect(await a.add()).toBe('saved');
    expect(await b.add()).toMatch(/^refused/);
    expect(await b.add()).toMatch(/^refused/);
    expect(a.errors).toEqual([]);
    expect(b.errors).toHaveLength(1);
    expect(b.errors[0]).toMatch(/somewhere else.*not kept.*reload/i);
    expect(b.statuses.at(-1)).toMatchObject({ state: 'unsaved-changes', code: 'revision-conflict' });
  });
});

describe('a mount that takes over from one just disposed of', () => {
  it('reads the database after the last of what the other had to save', async () => {
    let started: Extract<HostToBackendMsg, { type: 'init' }> | null = null;
    // A backend Worker that is ready at once and saves as it is let go, a moment later.
    const lastWords: Promise<void>[] = [];
    class BackendWorker extends EventTarget {
      postMessage(msg: HostToBackendMsg): void {
        const say = (data: BackendToHostMsg) => this.dispatchEvent(new MessageEvent('message', { data }));
        if (msg.type === 'init') {
          started = msg;
          say({ type: 'ready' });
        } else if (msg.type === 'dispose') {
          lastWords.push(
            new Promise((resolve) => {
              setTimeout(() => {
                say({ type: 'sqlite-persist', dbKey: 'db/app.db', bytes: new Uint8Array([7]) });
                say({ type: 'disposed' });
                resolve();
              }, 30);
            })
          );
        }
      }
      terminate(): void {}
    }
    vi.stubGlobal('Worker', BackendWorker);
    const first = transport('taken-over:', 'worker');
    await first.ready;
    first.dispose();
    started = null;
    const second = transport('taken-over:', 'worker');
    await second.ready;
    expect(started!.initialPersistedDbs).toEqual({ 'db/app.db': new Uint8Array([7]) });
    // The second is let go here too: its last words came after the page was gone, and failed the run.
    second.dispose();
    await Promise.all(lastWords);
    expect(lastWords).toHaveLength(2);
  });
});
