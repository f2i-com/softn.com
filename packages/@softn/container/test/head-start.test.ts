/**
 * What is begun before the app has arrived is what the mount then uses, once, and nothing of
 * it outlives a mount that had no use for it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { ContainerArchive } from '../src/archive';
import { startContainerAhead } from '../src/head-start';
import { engineCovers } from '../src/engine-tier';
import { mountSoftNContainer } from '../src/softn-app';
import type { ContainerNeeds, HostToWorkerMsg } from '../src/types';

class FakeWorker extends EventTarget {
  static made: FakeWorker[] = [];
  /** How long an app takes to start, in milliseconds: at once, unless a test says otherwise. */
  static takes = 0;
  ready = false;
  sent: HostToWorkerMsg[] = [];
  ended = false;
  constructor(readonly url: string | URL) {
    super();
    FakeWorker.made.push(this);
  }
  postMessage(message: HostToWorkerMsg): void {
    this.sent.push(message);
    // An app that starts and shows its page: all this file asks of a session.
    if (message.type !== 'init') return;
    const answer = () => {
      this.ready = true;
      this.dispatchEvent(new MessageEvent('message', { data: { type: 'ready' } }));
    };
    if (FakeWorker.takes) setTimeout(answer, FakeWorker.takes);
    else queueMicrotask(answer);
  }
  terminate(): void {
    this.ended = true;
  }
}

/** The smallest WebAssembly module there is. */
const EMPTY_MODULE = Uint8Array.of(0, 0x61, 0x73, 0x6d, 1, 0, 0, 0);
let asked: string[] = [];
let run = 0;
let runtimeUrl = '';

beforeEach(() => {
  FakeWorker.made = [];
  FakeWorker.takes = 0;
  asked = [];
  // A folder of its own: the page compiles an engine once for as long as it lives.
  runtimeUrl = `https://host.example/runtime-${++run}/`;
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(String(url));
    return new Response(EMPTY_MODULE, { headers: { 'content-type': 'application/octet-stream' } });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const engines = () => asked.map((url) => url.split('/engines/')[1]).filter(Boolean).sort();
const ahead = (needs: ContainerNeeds, more = {}) => startContainerAhead(needs, { runtimeUrl, ...more });
const prepared = (worker: FakeWorker) => worker.sent[0] as Extract<HostToWorkerMsg, { type: 'prepare' }>;

describe('a head start', () => {
  it('fetches the engine and starts the Worker with the parts the app is said to use', () => {
    ahead({ engine: 'lite', parts: ['extras', 'three'] });
    expect(engines()).toEqual(['zipp-javascript-lite.wasm']);
    expect(FakeWorker.made.map((w) => String(w.url))).toEqual([`${runtimeUrl}container-worker.js`]);
    expect(prepared(FakeWorker.made[0])).toEqual({
      type: 'prepare',
      runtimeUrl,
      bindings: ['zipp-javascript-lite.glue.js'],
      parts: ['extras', 'three'],
    });
  });

  it('starts one engine for an app whose backend runs its page too, and both where it cannot', () => {
    ahead({ engine: 'lite', backend: 'php' });
    expect(engines()).toEqual(['xdb-wasm.wasm', 'zipp-php.wasm']);
    expect(FakeWorker.made.map((w) => prepared(w).bindings)).toEqual([['zipp-php.glue.js', 'xdb-wasm.glue.js'], ['zipp-php.glue.js']]);
    asked = [];
    ahead({ engine: 'typescript', backend: 'php' }, { runtimeUrl: `${runtimeUrl}b/` });
    expect(engines()).toEqual(['xdb-wasm.wasm', 'zipp-php.wasm', 'zipp-typescript.wasm']);
    expect(engineCovers('python', 'python-torch')).toBe(true);
    expect(engineCovers('python-torch', 'lite')).toBe(false);
  });

  it('asks the host for an engine the host lends, and names the bindings of that one', async () => {
    const lent = vi.fn(async () => new WebAssembly.Module(EMPTY_MODULE));
    ahead({ engine: 'javascript' }, { engineWasm: { javascript: lent } });
    expect(lent).toHaveBeenCalledTimes(1);
    expect(engines()).toEqual([]);
    expect(prepared(FakeWorker.made[0]).bindings).toEqual(['zipp-python-base.glue.js']);
  });

  it('gives a Worker once, for its own address, and not one that failed', () => {
    const start = ahead({ engine: 'lite' });
    const url = `${runtimeUrl}container-worker.js`;
    expect(start.takeWorker('https://host.example/another.js')).toBeNull();
    expect(start.takeWorker(url)).toBe(FakeWorker.made[0]);
    expect(start.takeWorker(url)).toBeNull();
    start.dispose();
    expect(FakeWorker.made[0].ended).toBe(false);

    const failed = ahead({ engine: 'lite' });
    FakeWorker.made[1].dispatchEvent(new Event('error'));
    expect(failed.takeWorker(url)).toBeNull();
    expect(FakeWorker.made[1].ended).toBe(true);
  });

  it('begins nothing for a host that runs the app in the page itself', () => {
    const start = ahead({ engine: 'lite', backend: 'php' }, { isolation: 'inline' });
    expect([asked.length, FakeWorker.made.length]).toEqual([0, 0]);
    expect(start.takeWorker(`${runtimeUrl}container-worker.js`)).toBeNull();
  });
});

describe('a mount given a head start', () => {
  const mount = async (html: string, needs: ContainerNeeds) => {
    const host = document.createElement('div');
    document.body.append(host);
    const headStart = ahead(needs);
    const handle = await mountSoftNContainer(host, {
      source: { 'index.html': html },
      runtimeUrl,
      headStart,
      isolation: 'worker',
      persistStorage: false,
      permissionMode: 'deny',
    });
    return { handle, headStart };
  };

  it('runs the app in the Worker that was waiting for it, on the engine already there', async () => {
    const { handle } = await mount('<h1>Hi</h1><script>document.title = "x"</script>', { engine: 'lite' });
    expect(FakeWorker.made).toHaveLength(1);
    expect(FakeWorker.made[0].sent.map((m) => m.type).slice(0, 2)).toEqual(['prepare', 'init']);
    expect(engines()).toEqual(['zipp-javascript-lite.wasm']);
    expect(FakeWorker.made[0].ended).toBe(false);
    handle.dispose();
  });

  it('goes by the app where the hint was wrong', async () => {
    const { handle } = await mount('<script>new Intl.NumberFormat()</script>', { engine: 'lite', backend: 'php' });
    expect(engines()).toContain('zipp-javascript.wasm');
    const init = FakeWorker.made.flatMap((w) => w.sent).find((m) => m.type === 'init') as Extract<HostToWorkerMsg, { type: 'init' }>;
    expect(init.engineTier).toBe('javascript');
    // The backend's Worker was for a backend the app does not have.
    expect(FakeWorker.made[0].ended).toBe(true);
    handle.dispose();
  });

  it('lets go of the Worker for a page with no script, and for an app that does not open', async () => {
    const { handle } = await mount('<h1>Only text</h1>', { engine: 'lite' });
    expect(FakeWorker.made[0].ended).toBe(true);
    handle.dispose();
    const headStart = ahead({ engine: 'lite' });
    await expect(
      mountSoftNContainer(document.createElement('div'), { source: Uint8Array.of(1, 2, 3), runtimeUrl, headStart })
    ).rejects.toThrow();
    expect(FakeWorker.made.at(-1)!.ended).toBe(true);
  });
});

it('waits for the page of a link that is followed while the app is still being unpacked', async () => {
  FakeWorker.takes = 100;
  let unpacked!: () => void;
  const reading = vi.spyOn(ContainerArchive.prototype, 'readAhead').mockImplementationOnce(() => new Promise<void>((resolve) => { unpacked = resolve; }));
  const roots: ShadowRoot[] = [];
  const attach = Element.prototype.attachShadow;
  const shadow = vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (this: Element, init) {
    const made = attach.call(this, init);
    roots.push(made);
    return made;
  });
  const mounting = mountSoftNContainer(document.body.appendChild(document.createElement('div')), {
    source: zipSync({ 'index.html': strToU8('<a href="other.html">Other</a><script>1</script>'), 'other.html': strToU8('<h1>Other</h1><script>2</script>') }),
    runtimeUrl, isolation: 'worker', persistStorage: false, permissionMode: 'deny',
  });
  await vi.waitFor(() => expect(reading).toHaveBeenCalledTimes(1));
  roots.map((root) => root.querySelector('a')).find(Boolean)!.click();
  await vi.waitFor(() => expect(FakeWorker.made).toHaveLength(1));
  unpacked();
  const handle = await mounting;
  expect(FakeWorker.made.map((worker) => worker.ready)).toEqual([true]);
  expect(handle.currentPath).toContain('other.html');
  handle.dispose();
  reading.mockRestore();
  shadow.mockRestore();
});
