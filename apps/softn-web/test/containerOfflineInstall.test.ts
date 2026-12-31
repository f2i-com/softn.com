/**
 * A web container is installed for offline use: the container's own files for the tiers its
 * pages start on, and what it draws with, fetched through the service worker and reported
 * `ready` only when all of it is held. Such an app's card used to say "Needs connection" for
 * good: no install was ever started for one.
 */
import { describe, expect, it, vi } from 'vitest';
import type { ContainerRuntimeNeeds, ZippEngineTier } from '@softn/container';
import { installContainerOffline, type ContainerInstallModule, type ContainerInstallOptions } from '../src/lib/containerOfflineInstall';

const FOLDER = 'https://softn.test/shared/container-runtime/e03138f892dd/';
const ENGINES: Record<ZippEngineTier, string> = {
  lite: 'zipp-javascript-lite.wasm',
  javascript: 'zipp-javascript.wasm',
  typescript: 'zipp-typescript.wasm',
  python: 'zipp-python-base.wasm',
  'python-torch': 'zipp-python-base.wasm',
  php: 'zipp-php.wasm',
  rust: 'zipp-rust.wasm',
};

function container(needs: Partial<ContainerRuntimeNeeds>, absent: string[] = []): ContainerInstallModule & { preloaded: unknown[] } {
  const preloaded: unknown[] = [];
  return {
    preloaded,
    containerRuntimeNeeds: async () => ({ tiers: ['lite'], three: false, models: false, extensions: [], ...needs }),
    preloadContainerFeatures: async (wanted, options) => {
      preloaded.push({ wanted, hostThree: typeof options?.hostThree });
      return absent;
    },
    engineFileFor: (tier) => ENGINES[tier],
    // As the container has it: an engine that says what it is runs under that variant's bindings.
    glueFileFor: (tier, meta) => (meta?.variant === 'javascript-python-base' ? 'zipp-python-base.glue.js' : ENGINES[tier].replace(/\.wasm$/, '.glue.js')),
  };
}

function serve(missing: string[] = []) {
  return vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const ok = !missing.some((name) => String(input).endsWith(name));
    return { ok, status: ok ? 200 : 404, arrayBuffer: async () => new ArrayBuffer(4) } as unknown as Response;
  });
}

function options(module: ContainerInstallModule, extra: Partial<ContainerInstallOptions> = {}): ContainerInstallOptions {
  return {
    cacheHolder: async () => true,
    container: async () => module,
    host: () => ({ runtimeUrl: FOLDER, hostThree: async () => ({}) }),
    ...extra,
  };
}

const app = (id: string) => ({ id, source: new Uint8Array([1, 2, 3]) });
const asked = (fetch: ReturnType<typeof serve>): string[] => fetch.mock.calls.map(([input]) => String(input).slice(FOLDER.length)).sort();

describe('installing a web container for offline use', () => {
  it('follows a game renderer’s shared chunk imports once, even if they are absent from the entry', async () => {
    const scripts: Record<string, string> = {
      'container-worker.js': `import('./worker-chunks/three-worker-host-a.js'); import('./worker-chunks/guest-react-vendor-a.js');`,
      'worker-chunks/three-worker-host-a.js': `import {a}from'./chunk-common.js';import('./studio-webgpu-b.js')`,
      'worker-chunks/studio-webgpu-b.js': `import "./chunk-common.js";import "./chunk-light.js";`,
      'worker-chunks/chunk-common.js': `import './chunk-light.js';import '../chunk-outside.js';`,
      'worker-chunks/chunk-light.js': `import './chunk-common.js';`,
    };
    const fetch = serve();
    fetch.mockImplementation(async (input) => new Response(scripts[String(input).slice(FOLDER.length)] ?? ''));
    const result = await installContainerOffline(app('game-shared'), options(container({
      three: true, sqlite: true, workerFeatures: ['webgpu'],
    }), { fetch }));
    expect(result.ready).toBe(true);
    expect(asked(fetch).filter((p) => p.startsWith('worker-chunks/'))).toEqual([
      'worker-chunks/chunk-common.js', 'worker-chunks/chunk-light.js',
      'worker-chunks/studio-webgpu-b.js', 'worker-chunks/three-worker-host-a.js',
    ]);
    expect(asked(fetch)).toEqual(expect.arrayContaining(['vendor/three-webgpu.js', 'backend-worker.js', 'engines/xdb-wasm.wasm']));
  });

  it('holds the parts of a browser an app may name, which its files are not read for here', async () => {
    const fetch = serve();
    fetch.mockImplementation(async (input) => new Response(String(input).endsWith('/container-worker.js') ? `import('./worker-chunks/guest-web-extras-a.js'); import('./worker-chunks/guest-indexeddb-a.js');` : ''));
    const result = await installContainerOffline(app('plain'), options(container({}), { fetch }));
    expect(result.ready).toBe(true);
    expect(asked(fetch).filter((p) => p.startsWith('worker-chunks/'))).toEqual(['worker-chunks/guest-web-extras-a.js']);
  });

  it('does not report a game ready when its renderer imports a missing shared chunk', async () => {
    const fetch = serve(['chunk-missing.js']);
    fetch.mockImplementation(async (input) => {
      if (String(input).endsWith('/container-worker.js')) return new Response(`import('./worker-chunks/three-worker-host-a.js')`);
      if (String(input).endsWith('three-worker-host-a.js')) return new Response(`import './chunk-missing.js'`);
      return new Response('', { status: String(input).endsWith('chunk-missing.js') ? 404 : 200 });
    });
    const result = await installContainerOffline(app('game-missing'), options(container({ three: true }), { fetch }));
    expect(result).toMatchObject({ ready: false, missing: ['worker-chunks/chunk-missing.js'] });
  });

  it('caches both renderers for a Studio game on a different device',async()=>{
    const fetch=serve();
    fetch.mockImplementationOnce(async()=>new Response('import("./worker-chunks/studio-webgpu-demo.js")'));
    const result=await installContainerOffline(app('game'),options(container({three:true,workerFeatures:['webgpu']}),
      {fetch:fetch as unknown as typeof globalThis.fetch}));
    expect(asked(fetch)).toEqual(expect.arrayContaining(['vendor/three.js','vendor/three-webgpu.js','worker-chunks/studio-webgpu-demo.js']));
    expect(result.ready).toBe(true);
  });
  it('is not ready while a script the app was opened with is held by nothing', async () => {
    const order: string[] = [];
    const module = container({ sqlite: true });
    const preload = module.preloadContainerFeatures;
    module.preloadContainerFeatures = async (...given) => { order.push('asked for'); return preload(...given); };
    const keepLoadedScripts = vi.fn(async (): Promise<string[]> => { order.push('looked for'); return ['local-backend-transport-a.js']; });
    const setup = options(module, { fetch: serve(), keepLoadedScripts });
    expect(await installContainerOffline(app('orders'), setup)).toMatchObject({ ready: false, missing: ['local-backend-transport-a.js'] });
    // Last, when everything the install loads by itself has been loaded.
    expect(order).toEqual(['asked for', 'looked for']);
    keepLoadedScripts.mockResolvedValue([]);
    expect(await installContainerOffline(app('orders'), setup)).toMatchObject({ ready: true, missing: [] });
  });

  it('holds the Worker, and the lite engine with its bindings, for an app of plain script', async () => {
    const fetch = serve();
    const result = await installContainerOffline(app('plain'), options(container({}), { fetch: fetch as unknown as typeof globalThis.fetch }));
    expect(result).toMatchObject({ ready: true, missing: [], features: ['engine:lite'], workerAssets: 'not-needed', optionalOnline: [] });
    expect(asked(fetch)).toEqual(['container-worker.js', 'engines/zipp-javascript-lite.glue.js', 'engines/zipp-javascript-lite.wasm']);
    // Past the HTTP cache, so that each request reaches the service worker's route.
    for (const [, init] of fetch.mock.calls) expect(init).toMatchObject({ cache: 'reload', credentials: 'same-origin' });
  });

  it('installs the shared full engine once across pages needing JavaScript and Python', async () => {
    const fetch = serve();
    const installFullEngine = vi.fn(async () => {});
    const result = await installContainerOffline(
      app('formats'),
      options(container({ tiers: ['javascript', 'python'] }), { fetch: fetch as unknown as typeof globalThis.fetch, installFullEngine })
    );
    expect(result.ready).toBe(true);
    expect(installFullEngine).toHaveBeenCalledOnce();
    expect(asked(fetch)).toEqual(['container-worker.js', 'engines/zipp-python-base.glue.js']);
  });

  it('reports the full engine when it could not be installed, and retries the next time', async () => {
    const install = vi.fn().mockRejectedValueOnce(new Error('storage unavailable')).mockResolvedValue(undefined);
    const setup = options(container({ tiers: ['lite', 'javascript'] }), { fetch: serve(), installFullEngine: install });
    expect(await installContainerOffline(app('mixed'), setup)).toMatchObject({ ready: false, missing: ['engine:full'] });
    expect(await installContainerOffline(app('mixed'), setup)).toMatchObject({ ready: true, missing: [] });
  });

  it('holds every tier a page of the app starts on', async () => {
    const fetch = serve();
    await installContainerOffline(app('two-tiers'), options(container({ tiers: ['lite', 'typescript'] }), { fetch: fetch as unknown as typeof globalThis.fetch }));
    expect(asked(fetch)).toEqual([
      'container-worker.js',
      'engines/zipp-javascript-lite.glue.js',
      'engines/zipp-javascript-lite.wasm',
      'engines/zipp-typescript.glue.js',
      'engines/zipp-typescript.wasm',
    ]);
  });

  it('holds backend-worker and xdb-wasm for full-stack embedded backends (including JS/TS/Python)', async () => {
    const fetch = serve();
    const result = await installContainerOffline(
      app('fullstack-ts'),
      options(container({ tiers: ['lite', 'typescript'], sqlite: true }), { fetch: fetch as unknown as typeof globalThis.fetch })
    );
    expect(result.ready).toBe(true);
    expect(asked(fetch)).toEqual([
      'backend-worker.js',
      'container-worker.js',
      'engines/xdb-wasm.glue.js',
      'engines/xdb-wasm.wasm',
      'engines/zipp-javascript-lite.glue.js',
      'engines/zipp-javascript-lite.wasm',
      'engines/zipp-typescript.glue.js',
      'engines/zipp-typescript.wasm',
    ]);
  });

  it('loads what a 3D scene and the built-in elements need, with the host’s own Three.js', async () => {
    const module = container({ three: true, models: true, extensions: ['softn-chart'] });
    const result = await installContainerOffline(app('scene'), options(module, { fetch: serve() as unknown as typeof globalThis.fetch }));
    expect(result.ready).toBe(true);
    expect(result.features).toEqual(['engine:lite', 'softn-chart', 'three']);
    expect(module.preloaded).toEqual([{ wanted: { tiers: ['lite'], three: true, models: true, extensions: ['softn-chart'] }, hostThree: 'function' }]);
  });

  it('is not ready, and says what is missing, when a file or a part did not arrive', async () => {
    const lost = await installContainerOffline(
      app('lost-engine'),
      options(container({}), { fetch: serve(['zipp-javascript-lite.wasm']) as unknown as typeof globalThis.fetch })
    );
    expect(lost.ready).toBe(false);
    expect(lost.missing).toEqual(['engines/zipp-javascript-lite.wasm']);

    const noThree = await installContainerOffline(
      app('lost-three'),
      options(container({ three: true }, ['Three.js']), { fetch: serve() as unknown as typeof globalThis.fetch })
    );
    expect(noThree.ready).toBe(false);
    expect(noThree.missing).toEqual(['Three.js']);

    // A request that fails outright is a file not held.
    const down = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    const offline = await installContainerOffline(app('down'), options(container({}), { fetch: down as unknown as typeof globalThis.fetch }));
    expect(offline.ready).toBe(false);
    expect(offline.missing).toHaveLength(3);
  });

  it('fetches nothing when nothing would keep it', async () => {
    const fetch = serve();
    const load = vi.fn(async () => container({}));
    const result = await installContainerOffline(app('no-worker'), {
      cacheHolder: async () => false,
      container: load,
      fetch: fetch as unknown as typeof globalThis.fetch,
    });
    expect(result.ready).toBe(false);
    expect(result.error).toMatch(/service worker/);
    expect(fetch).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
  });

  it('runs once for two opens of one app, and says so when its tab was closed', async () => {
    const fetch = serve();
    const opts = options(container({}), { fetch: fetch as unknown as typeof globalThis.fetch });
    const [first, second] = await Promise.all([installContainerOffline(app('twice'), opts), installContainerOffline(app('twice'), opts)]);
    expect(first).toBe(second);
    expect(fetch).toHaveBeenCalledTimes(3);

    const closed = new AbortController();
    closed.abort();
    const cancelled = await installContainerOffline(app('closed'), options(container({}), { signal: closed.signal, fetch: serve() as unknown as typeof globalThis.fetch }));
    expect(cancelled).toMatchObject({ ready: false, error: 'The install was cancelled.' });
  });

  it('an archive that cannot be read is an install that did not finish, not an exception', async () => {
    const broken: ContainerInstallModule = {
      ...container({}),
      containerRuntimeNeeds: async () => {
        throw new Error('not a zip');
      },
    };
    const result = await installContainerOffline(app('broken'), options(broken, { fetch: serve() as unknown as typeof globalThis.fetch }));
    expect(result.ready).toBe(false);
    expect(result.error).toMatch(/could not be read: not a zip/);
  });
});
