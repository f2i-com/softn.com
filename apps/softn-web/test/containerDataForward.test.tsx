/** @vitest-environment jsdom */
/**
 * "Bring my data forward" for a web container, whose data is in IndexedDB.
 *
 * A container writes a session record, the page it is on, each time it opens, and that alone was
 * taken for data of the person's: the update they had just looked at was never offered their data.
 * Where it was offered, the copy's outcome was not looked at: with the older build's database
 * unreadable, or no room for the copy, the update opened as if the data had come, on none of it.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import type { CachedApp } from '../src/lib/appCache';
import { MemoryIndexedDb, memoryKeyRange } from './helpers/memoryIndexedDb';

const cache = vi.hoisted(() => ({ apps: [] as CachedApp[] }));
vi.mock('../src/lib/appCache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/appCache')>()),
  getCachedApps: vi.fn(async () => [...cache.apps]),
  getCachedApp: vi.fn(async (id: string) => cache.apps.find((app) => app.id === id) ?? null),
  getCachedAppByOrigin: vi.fn(async (origin: string) => cache.apps.find((app) => app.origin === origin) ?? null),
  getCachedAppByName: vi.fn(async () => null),
  getCachedAppByAddress: vi.fn(async () => null),
  cacheApp: vi.fn(async (_bytes: Uint8Array, manifest: { version: string }) => cache.apps.find((app) => app.version === manifest.version) ?? null),
  updateLastOpened: vi.fn(async () => {}),
  setOfflineState: vi.fn(async () => {}),
}));
vi.mock('../src/components/DirectoryShelf', () => ({ DirectoryShelf: () => null }));

import App from '../src/App';
import {
  computeAppOrigin, hasContainerIndexedDbData, hasStoredDataAsync, removeAppDataAsync,
} from '../src/lib/appCache';
import { containerStoragePrefix } from '../src/lib/appCacheStorage';
import { carryData } from '../src/lib/carryData';

const SESSIONS = ['softn-container-session', 'sessions'] as const;
const BLOBS = ['softn-container-sqlite', 'blobs'] as const;
const PARTS = ['softn-container', 'idb'] as const;
const route = { urlPath: '/orders', sessionStorage: {}, localStorage: {}, updatedAt: 1 };

let idb: MemoryIndexedDb;
const blobsOf = (origin: string) => idb.store(...BLOBS).filter(([key]) => String(key).startsWith(containerStoragePrefix(origin)));
const partsOf = (origin: string) => idb.store(...PARTS).filter(([key]) => key[0] === containerStoragePrefix(origin));

/** What a container that has been used keeps: a database, a guest's own IndexedDB, and where it was. */
function use(origin: string, bytes = 8): void {
  const prefix = containerStoragePrefix(origin);
  idb.store(...BLOBS).push([`${prefix}sqlite:app.db`, { bytes: new Uint8Array(bytes).fill(7) }], [`${prefix}sqlite-meta:app.db`, { updatedAt: 1 }]);
  idb.store(...PARTS).push([[prefix, 'notes', '0'], { rows: 1 }]);
  idb.store(...SESSIONS).push([prefix, route]);
}

beforeEach(() => {
  idb = new MemoryIndexedDb();
  vi.stubGlobal('indexedDB', idb);
  vi.stubGlobal('IDBKeyRange', memoryKeyRange);
  localStorage.clear();
});
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('what a container keeps', () => {
  it('is the person\'s data, and the page it was on is not', async () => {
    const prefix = containerStoragePrefix('A');
    expect(await hasContainerIndexedDbData('A')).toBe(false);
    idb.store(...SESSIONS).push([prefix, route]);
    expect(await hasContainerIndexedDbData('A')).toBe(false);
    expect(await hasStoredDataAsync('A')).toBe(false);
    for (const kept of ['sessionStorage', 'localStorage']) {
      idb.store(...SESSIONS)[0][1] = { ...route, [kept]: { draft: 'half a letter' } };
      expect(await hasContainerIndexedDbData('A'), kept).toBe(true);
    }
    idb.store(...SESSIONS)[0][1] = route;
    idb.store(...BLOBS).push([`${containerStoragePrefix('AB')}sqlite:app.db`, {}]);
    expect(await hasContainerIndexedDbData('A')).toBe(false);
    idb.store(...BLOBS).push([`${prefix}sqlite:app.db`, {}]);
    expect(await hasContainerIndexedDbData('A')).toBe(true);
    idb.store(...BLOBS).length = 0;
    idb.store(...PARTS).push([[prefix, 'notes', '0'], {}]);
    expect(await hasContainerIndexedDbData('A')).toBe(true);
  });

  it.each([['with key ranges', true], ['without', false]])('is copied and removed for one build, %s', async (_how, ranges) => {
    if (!ranges) vi.stubGlobal('IDBKeyRange', undefined);
    use('A');
    use('B');
    expect(await carryData('A', 'C', { policy: 'update' })).toMatchObject({ ok: true, copied: 4 });
    expect(blobsOf('C').map(([key]) => key)).toEqual(['sqlite:app.db', 'sqlite-meta:app.db'].map((name) => containerStoragePrefix('C') + name).sort());
    expect(partsOf('C')).toEqual([[[containerStoragePrefix('C'), 'notes', '0'], { rows: 1 }]]);
    await removeAppDataAsync('A');
    expect([blobsOf('A'), partsOf('A')]).toEqual([[], []]);
    expect([blobsOf('B').length, blobsOf('C').length, partsOf('B').length]).toEqual([2, 2, 1]);
  });

  // Home asks this of every build in the library each time the library changes, and read every
  // container's databases whole for each: 1,280 MB for eight apps of 10 MB.
  it('is looked for by its keys, and copied without reading any other build\'s', async () => {
    const builds = Array.from({ length: 8 }, (_, n) => `build${n}`);
    for (const origin of builds) use(origin, 100_000);
    expect(await Promise.all(builds.map((origin) => hasContainerIndexedDbData(origin)))).toEqual(builds.map(() => true));
    expect(idb.bytesRead).toBe(0);
    await carryData('build3', 'other', { policy: 'update' });
    // Its own, and what was written of it to be sure that it is there.
    expect(idb.bytesRead).toBe(200_000);
  });
});

describe('bringing it forward on Home', () => {
  let root: Root;
  let container: HTMLDivElement;
  let current: CachedApp;
  let older: CachedApp;

  async function makeApp(version: string, lastOpened: number): Promise<CachedApp> {
    const manifest = { name: 'Till', version, main: 'ui/main.ui', files: { ui: ['ui/main.ui'] } };
    const bundleData = zipSync({
      'manifest.json': strToU8(JSON.stringify(manifest), true),
      'ui/main.ui': strToU8('<App><Text>Till</Text></App>', true),
    });
    return { id: version, name: manifest.name, version, bundleData, origin: await computeAppOrigin(bundleData), cachedAt: 1, lastOpened };
  }
  const turn = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  /** Home fetches what brings data forward when it is asked to, which takes as long as the machine needs. */
  const until = async (there: () => boolean) => {
    for (const end = Date.now() + 15_000; !there() && Date.now() < end;) await turn();
    for (let i = 0; i < 40; i++) await turn();
  };
  const offer = () => container.querySelector<HTMLButtonElement>('.softn-launcher-adopt');
  const alert = () => container.querySelector('[role="alert"]');
  const bringForward = async () => {
    act(() => root.render(<App />));
    await until(() => offer() !== null);
    expect(offer()?.textContent).toBe('Bring my data forward from v1.0.0');
    act(() => offer()!.click());
    await until(() => opened() || alert() !== null);
  };
  const opened = () => container.querySelector('[aria-label="Stop Till"]') !== null;

  beforeEach(async () => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => [] })));
    for (const kind of ['log', 'error', 'warn', 'info'] as const) vi.spyOn(console, kind).mockImplementation(() => {});
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    window.history.replaceState({}, '', '/');
    current = await makeApp('2.0.0', 200);
    older = await makeApp('1.0.0', 100);
    cache.apps = [current, older];
    use(older.origin!);
    // The update was opened once: it knows the page it was on, and nothing else.
    idb.store(...SESSIONS).push([containerStoragePrefix(current.origin!), { ...route, urlPath: '/' }]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    window.history.replaceState({}, '', '/');
  });

  it('is offered for an update that was only opened, and opens it with the data', async () => {
    await bringForward();
    expect(alert()).toBeNull();
    expect(opened()).toBe(true);
    expect(blobsOf(current.origin!)).toHaveLength(2);
    expect(partsOf(current.origin!)).toHaveLength(1);
    expect(blobsOf(older.origin!)).toHaveLength(2);
  });

  it.each([
    ['the older build\'s databases cannot be read', () => idb.refusesToOpen.add(PARTS[0])],
    ['there is no room for the copy', () => idb.refusesToWrite.add(BLOBS[0])],
  ])('says so when %s, and leaves both builds as they were', async (_when, breakIt) => {
    localStorage.setItem(`softn:${older.origin}:theme`, 'dark');
    act(() => root.render(<App />));
    await until(() => offer() !== null);
    expect(offer()).not.toBeNull();
    breakIt();
    act(() => offer()!.click());
    await until(() => opened() || alert() !== null);
    expect(alert()?.textContent).toContain('Your data could not be brought forward from v1.0.0 to v2.0.0');
    expect(alert()?.textContent).toContain('Nothing was changed');
    expect(opened()).toBe(false);
    expect(blobsOf(current.origin!)).toEqual([]);
    expect(partsOf(current.origin!)).toEqual([]);
    expect(idb.store(...SESSIONS).find(([key]) => key === containerStoragePrefix(current.origin!))?.[1]).toEqual({ ...route, urlPath: '/' });
    expect(localStorage.getItem(`softn:${current.origin}:theme`)).toBeNull();
    expect(localStorage.getItem(`softn:${older.origin}:theme`)).toBe('dark');
    expect([blobsOf(older.origin!).length, partsOf(older.origin!).length]).toEqual([2, 1]);
  });
});
