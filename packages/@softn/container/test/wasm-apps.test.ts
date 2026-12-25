/**
 * `softn.wasm` in a web app: the modules it ships, called from its scripts, the whole way. The
 * script's call goes to the container's worker, from there to the page, and the page starts the
 * module in a worker of its own from a `blob:` address (a Node thread here, running the same source).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import { ContainerArchive, mountSoftNContainer } from '../src/index';
import type { SoftNContainerHandle } from '../src/index';
import { WebAppWasm } from '../src/wasm-apps';
import { nodeWasmWorker } from '../../core/test/helpers/wasm-node-worker';
import { buildModule, op } from '../../core/test/helpers/wasm-builder';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LITE_WASM = path.join(PKG_ROOT, 'dist', 'runtime', 'engines', 'zipp-javascript-lite.wasm');
const CALC = new Uint8Array(readFileSync(path.join(PKG_ROOT, '../core/test/fixtures/wasm/calc.wasm')));

type Thread = ReturnType<typeof nodeWasmWorker>;
let threads: Array<{ inner: Thread; stopped: boolean }> = [];
let mounted: SoftNContainerHandle[] = [];

class ThreadWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { message?: string }) => void) | null = null;
  readonly #thread = { inner: nodeWasmWorker(), stopped: false };
  constructor() {
    threads.push(this.#thread);
    this.#thread.inner.onmessage = (event) => this.onmessage?.(event);
    this.#thread.inner.onerror = (event) => this.onerror?.(event);
  }
  postMessage(message: unknown, transfer?: Transferable[]): void { this.#thread.inner.postMessage(message, transfer); }
  terminate(): void { this.#thread.stopped = true; this.#thread.inner.terminate(); }
}

/** Runs `code` as the app's script; what it puts in `out` comes back once it is done. */
async function run(code: string, files: Record<string, string | Uint8Array> = {}, onConsole?: (level: string, text: string) => void): Promise<Record<string, unknown>> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const handle = await mountSoftNContainer(host, {
    isolation: 'inline',
    engineWasm: { lite: LITE_WASM },
    permissionMode: 'deny',
    ...(onConsole ? { onConsole } : {}),
    source: {
      'manifest.json': JSON.stringify({ name: 'Modules', version: '1.0.0', engine: 2, main: 'index.html' }),
      'index.html': '<!doctype html><html><body><p id="out">waiting</p><script type="module" src="app.js"></script></body></html>',
      'app.js': `const out = {}; try { ${code} } catch (error) { out.threw = String(error); } document.getElementById('out').textContent = JSON.stringify(out);`,
      'parts/calc.wasm': CALC,
      'data/words.txt': 'one two three',
      ...files,
    },
  });
  mounted.push(handle);
  const text = () => handle.shadowRoot.querySelector('#out')?.textContent ?? '';
  await expect.poll(text, { timeout: 10_000 }).not.toBe('waiting');
  return JSON.parse(text()) as Record<string, unknown>;
}

beforeEach(() => {
  threads = [];
  mounted = [];
  vi.stubGlobal('Worker', ThreadWorker);
  if (typeof URL.createObjectURL !== 'function') Object.assign(URL, { createObjectURL: () => 'blob:test', revokeObjectURL: () => undefined });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(async () => {
  for (const handle of mounted) await handle.dispose();
  for (const thread of threads) thread.inner.terminate();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('softn.wasm in a web app', () => {
  it('starts a module from the app’s files, calls it, and answers with promises or a callback', async () => {
    const out = await run(`
      const m = await softn.wasm.load('parts/calc.wasm');
      out.exports = m.exports.length;
      out.sum = (await softn.wasm.call(m.handle, 'add', [2, 40])).value;
      out.loud = (await softn.wasm.call(m.handle, 'shout', ['quiet please'], { returns: 'text' })).value;
      await softn.wasm.call(m.handle, 'add', [1, 2], (r) => { out.called = r.value; });
      const { wasm } = await import('softn:wasm');
      out.same = wasm === softn.wasm && window.softn.wasm === wasm;
      out.gone = (await softn.wasm.release(m.handle)).released;
      out.after = (await softn.wasm.call(m.handle, 'add', [1, 2])).error;`);
    expect(out).toMatchObject({ sum: 42, loud: 'QUIET PLEASE', called: 3, same: true, gone: true });
    expect(out.exports).toBeGreaterThan(5);
    expect(out.after).toMatch(/released/);
  });

  it('gives a module a file of the app’s, or the bytes a script holds, without writing them out', async () => {
    const out = await run(`
      const m = await softn.wasm.load('parts/calc.wasm');
      const shout = async (arg) => { const r = await softn.wasm.call(m.handle, 'shout', [arg], { returns: 'text' }); return r.value ?? r.error; };
      out.file = await shout({ bundle: 'data/words.txt' });
      out.bytes = await shout(new Uint8Array([104, 105]));
      out.none = await shout({ bundle: 'data/other.txt' });
      out.away = await shout({ bundle: '../data/words.txt' });
      out.hidden = await shout({ bundle: '.env' });
      const ptr = (await softn.wasm.call(m.handle, 'alloc', [16])).value;
      out.written = (await softn.wasm.write(m.handle, ptr, { bundle: 'data/words.txt' })).written;
      out.read = (await softn.wasm.read(m.handle, ptr, 13, 'text')).value;`, { '.env': 'API_KEY=secret-123' });
    expect(out).toMatchObject({ file: 'ONE TWO THREE', bytes: 'HI', written: 13, read: 'one two three' });
    expect(out.none).toMatch(/no file "data\/other\.txt"/);
    expect(out.away).toMatch(/not a valid bundle path/);
    expect(out.hidden).toMatch(/no file "\.env"/);
  });

  it('fetches nothing from an address, and answers every failure as { error }', async () => {
    const fetched = vi.fn(() => Promise.reject(new Error('fetched')));
    vi.stubGlobal('fetch', fetched);
    const out = await run(`
      out.address = (await softn.wasm.load('https://example.com/calc.wasm')).error;
      out.missing = (await softn.wasm.load('parts/none.wasm')).error;
      out.text = (await softn.wasm.load('data/words.txt')).error;
      out.handle = (await softn.wasm.call('wasm-none', 'add', [1, 2])).error;`);
    expect(out.address).toMatch(/read from its own files/);
    expect(out.missing).toMatch(/no file "parts\/none\.wasm"/);
    expect(typeof out.text).toBe('string');
    expect(out.handle).toMatch(/No module is running/);
    expect(fetched).not.toHaveBeenCalled();
    expect(threads.length).toBe(0);
  });

  it('answers { error } for what cannot be sent, takes a BigInt as a 64-bit number, and bytes for a command', async () => {
    const out = await run(`
      const m = await softn.wasm.load('parts/calc.wasm');
      out.large = (await softn.wasm.load(new Uint8Array(4 * 1048576))).error;
      const ring = {}; ring.ring = ring;
      out.ring = (await softn.wasm.call(m.handle, 'shout', [ring], (r) => { out.heard = r.error; })).error;
      const wide = await softn.wasm.load('parts/wide.wasm');
      out.wide = (await softn.wasm.call(wide.handle, 'twice', [2n ** 60n])).value;
      out.run = (await softn.wasm.run('parts/calc.wasm', { stdin: new Uint8Array([1]), files: { 'a.bin': new Uint8Array([2, 3]).buffer } })).error;`, {
      'parts/wide.wasm': buildModule({ types: [{ params: ['i64'], results: ['i64'] }], funcs: [{ type: 0, code: [...op.localGet(0), ...op.localGet(0), 0x7c] }], memory: { min: 1 }, exports: [{ name: 'twice', kind: 'func', index: 0 }] }),
    });
    expect(out.threw).toBeUndefined();
    expect(out.large).toMatch(/at most 3 MB at once/);
    expect(typeof out.ring).toBe('string');
    expect(out.heard).toBe(out.ring);
    expect(out.wide).toBe(String(2n ** 61n));
    // The bytes were taken: what is wrong is only that this module is no command.
    expect(out.run).toMatch(/no main function/);
  });

  it('uses the archive’s own copy of a file, however many calls name it', async () => {
    const model = new Uint8Array(1 << 20), part = new Uint8Array(new ArrayBuffer(64), 8, 4);
    const app = new WebAppWasm((path) => (path === 'model.bin' ? model : part));
    const reader = (app as unknown as { host: { readBundleFile(path: string): Promise<Uint8Array> } }).host;
    expect(await reader.readBundleFile('model.bin')).toBe(model);
    expect((await reader.readBundleFile('part.bin')).buffer.byteLength).toBe(4);
    app.dispose();
  });

  it('stops a call that never ends, and starts nothing that was asked for before the app closed', async () => {
    const spin = buildModule({ types: [{ params: [], results: [] }], funcs: [{ type: 0, code: [0x03, 0x40, 0x0c, 0x00, 0x0b] }], memory: { min: 1 }, exports: [{ name: 'spin', kind: 'func', index: 0 }] });
    await run("const m = await softn.wasm.load('parts/spin.wasm'); softn.wasm.call(m.handle, 'spin'); softn.wasm.load('parts/calc.wasm'); out.handle = m.handle;", { 'parts/spin.wasm': spin });
    await mounted[0].dispose();
    await new Promise((done) => setTimeout(done, 200));
    expect(threads.length).toBeGreaterThan(0);
    expect(threads.every((thread) => thread.stopped)).toBe(true);
  });

  it('gives an app and the apps nested in it one app’s number of modules together', async () => {
    const inner = zipSync({
      'manifest.json': strToU8(JSON.stringify({ name: 'Inner', version: '1.0.0', engine: 2, main: 'index.html' })),
      'index.html': strToU8("<!doctype html><html><body><script type=\"module\">const all = await Promise.all(Array.from({ length: 8 }, () => softn.wasm.load('calc.wasm'))); console.log('inner loaded ' + all.filter((m) => m.handle).length);</script></body></html>"),
      'calc.wasm': CALC,
    });
    const said: string[] = [];
    await run(`
      for (let i = 0; i < 5; i++) await softn.wasm.load('parts/calc.wasm');
      const nested = document.createElement('softn-app'); nested.setAttribute('src', 'inner.softn'); document.body.appendChild(nested);`, { 'inner.softn': inner }, (_, text) => said.push(text));
    await expect.poll(() => said, { timeout: 10_000 }).toContain('inner loaded 3');
    expect(threads.length).toBe(8);
    await mounted[0].dispose();
    expect(threads.every((thread) => thread.stopped)).toBe(true);
  });

  it('stops every module when the app closes', async () => {
    await run(`const m = await softn.wasm.load('parts/calc.wasm'); out.handle = m.handle;`);
    expect(threads.map((thread) => thread.stopped)).toEqual([false]);
    await mounted[0].dispose();
    expect(threads.map((thread) => thread.stopped)).toEqual([true]);
  });

  it('reaches none of the files that are its server’s alone', async () => {
    const archive = await ContainerArchive.open({
      'manifest.json': JSON.stringify({ name: 'Two halves', version: '1.0.0', engine: 2, main: 'index.html', backend: { runtime: 'php', entry: 'backend/index.php', env: { SECRET_KEY: 'top-secret' } } }),
      'index.html': '<p>front</p>',
      'backend/index.php': '<?php $key = "secret";',
      'data/words.txt': 'one two three',
    });
    expect(new TextDecoder().decode(archive.readFrontendBytes('data/words.txt') ?? new Uint8Array())).toBe('one two three');
    expect(archive.readFrontendBytes('backend/index.php')).toBeNull();
    const app = new WebAppWasm((path) => archive.readFrontendBytes(path));
    expect(await app.call('load', ['backend/index.php'])).toMatchObject({ error: expect.stringContaining('no file "backend/index.php"') });
    app.dispose();
    expect(new TextDecoder().decode(archive.readFrontendBytes('manifest.json') ?? new Uint8Array())).not.toContain('top-secret');
  });
});
