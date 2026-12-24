/** @vitest-environment jsdom */
/**
 * An update of an app from the directory, opened at its address, goes on with what the version
 * before it saved.
 *
 * Home offers to bring an earlier version's data along while the update holds nothing of its
 * own. A person who plays a game at its address meets Home only afterwards, if at all, and by
 * then the update's first start had made its database: nothing was offered, ever, and the saved
 * game was as good as lost. The app is not started until they have answered.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import type { CachedApp } from '../src/lib/appCache';
import { MemoryIndexedDb, memoryKeyRange } from './helpers/memoryIndexedDb';

const cache = vi.hoisted(() => ({ apps: [] as CachedApp[], fresh: [] as string[] }));
vi.mock('../src/lib/appCache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/appCache')>()),
  getCachedApps: vi.fn(async () => [...cache.apps]),
  getCachedAppByOrigin: vi.fn(async (origin: string) => cache.apps.find((app) => app.origin === origin) ?? null),
  cacheApp: vi.fn(async (bytes: Uint8Array) => cache.apps.find((app) => app.bundleData === bytes) ?? null),
  updateLastOpened: vi.fn(async () => {}),
  noteStartedAfresh: vi.fn(async (id: string) => { cache.fresh.push(id); }),
}));

import { ContinueFrom } from '../src/components/ContinueFrom';
import { computeAppOrigin, hasContainerIndexedDbData } from '../src/lib/appCache';
import { containerStoragePrefix } from '../src/lib/appCacheStorage';
import { buildToContinueFrom } from '../src/lib/bringForward';
import { openBundle, type OpenBundleHost, type OpenBundleRequest, type OpenTab } from '../src/lib/openBundle';

const BLOBS = ['softn-container-sqlite', 'blobs'] as const;
let idb: MemoryIndexedDb;
let tabs: OpenTab[];
const blobsOf = (origin: string) => idb.store(...BLOBS).filter(([key]) => String(key).startsWith(containerStoragePrefix(origin)));

async function build(version: string, cachedAt: number, extra: Partial<CachedApp> = {}): Promise<CachedApp> {
  const manifest = { name: 'Deep Dig', version, engine: 2, main: 'index.html' };
  const bundleData = zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest), true), 'index.html': strToU8('<!doctype html><h1>Deep Dig</h1>', true) });
  return { id: `dig-${version}`, name: manifest.name, version, bundleData, origin: await computeAppOrigin(bundleData), cachedAt, lastOpened: cachedAt, directorySlug: 'deep-dig', ...extra };
}
const keepSave = (origin: string) => idb.store(...BLOBS).push([`${containerStoragePrefix(origin)}sqlite:game.db`, { bytes: new Uint8Array(8).fill(7) }]);
const host = (): OpenBundleHost => ({
  tabs: () => tabs, activeTabId: () => null,
  setOpenTabs: (next) => { tabs = typeof next === 'function' ? next(tabs) : next; },
  setActiveTabId: () => {}, setError: (error) => { if (error) throw error; },
  showOpening: () => {}, hideOpening: () => {}, appsChanged: () => {}, installOffline: () => {},
});
const open = async (app: CachedApp, request: Partial<OpenBundleRequest> = {}): Promise<OpenTab> => {
  await openBundle(host(), { data: app.bundleData, fileName: 'deep-dig.softn', directorySlug: app.directorySlug, fromLink: true, isForeground: () => true, ...request } as OpenBundleRequest);
  return tabs.at(-1)!;
};

beforeEach(() => {
  idb = new MemoryIndexedDb();
  vi.stubGlobal('indexedDB', idb);
  vi.stubGlobal('IDBKeyRange', memoryKeyRange);
  localStorage.clear();
  tabs = [];
  cache.apps = [];
  cache.fresh = [];
});
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('an update from the directory, opened for the first time', () => {
  it('waits for the answer, and brings the saved game along', async () => {
    const older = await build('1.0.0', 1), update = await build('2.0.0', 2);
    cache.apps = [update, older];
    keepSave(older.origin!);
    localStorage.setItem(`softn:${older.origin}:settings`, 'loud');
    const tab = await open(update);
    expect(tab.continueFrom?.version).toBe('1.0.0');
    expect(blobsOf(update.origin!)).toHaveLength(0);
    expect(await tab.continueFrom!.answer(true)).toBeUndefined();
    expect(tabs.at(-1)!.continueFrom).toBeUndefined();
    expect(blobsOf(update.origin!)).toHaveLength(1);
    expect(localStorage.getItem(`softn:${update.origin}:settings`)).toBe('loud');
    // The earlier version keeps its own, to go back to.
    expect(blobsOf(older.origin!)).toHaveLength(1);
    // It has data of its own now, so it is not asked again.
    expect((await open(update)).continueFrom).toBeUndefined();
  });

  it('starts fresh when the person says so, and remembers it', async () => {
    const older = await build('1.0.0', 1), update = await build('2.0.0', 2);
    cache.apps = [update, older];
    keepSave(older.origin!);
    expect(await (await open(update)).continueFrom!.answer(false)).toBeUndefined();
    expect(tabs.at(-1)!.continueFrom).toBeUndefined();
    expect(await hasContainerIndexedDbData(update.origin!)).toBe(false);
    expect(cache.fresh).toEqual([update.id]);
    expect(await buildToContinueFrom([{ ...update, startedAfresh: true }, older], { ...update, startedAfresh: true })).toBeNull();
  });

  it('says what went wrong and asks again, with both versions as they were', async () => {
    const older = await build('1.0.0', 1), update = await build('2.0.0', 2);
    cache.apps = [update, older];
    keepSave(older.origin!);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const tab = await open(update);
    idb.refusesToWrite.add(BLOBS[0]);
    expect(await tab.continueFrom!.answer(true)).toMatch(/could not be brought along.*Nothing was changed/);
    expect(tabs.at(-1)!.continueFrom).toBeDefined();
    expect(blobsOf(update.origin!)).toHaveLength(0);
    expect(blobsOf(older.origin!)).toHaveLength(1);
  });
});

describe('what an app is not asked to go on from', () => {
  const asked = async (update: CachedApp, ...others: CachedApp[]) => (await buildToContinueFrom([update, ...others], update))?.version;
  it('is an app from another address, or a file that bears its name', async () => {
    const update = await build('2.0.0', 2);
    const stranger = await build('1.0.0', 1, { directorySlug: 'another' }), file = await build('1.1.0', 1, { directorySlug: undefined });
    keepSave(stranger.origin!);
    keepSave(file.origin!);
    expect(await asked(update, stranger, file)).toBeUndefined();
    expect(await asked({ ...update, directorySlug: undefined }, file)).toBeUndefined();
  });
  it('is a version that kept nothing, or a newer one the person went back from', async () => {
    const update = await build('2.0.0', 2), older = await build('1.0.0', 1), newer = await build('3.0.0', 3);
    keepSave(newer.origin!);
    expect(await asked(update, older, newer)).toBeUndefined();
    keepSave(older.origin!);
    expect(await asked(update, older, newer)).toBe('1.0.0');
  });
});

describe('the question', () => {
  let root: Root, container: HTMLDivElement;
  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('names the version, shows a failure and can be answered again', async () => {
    const answer = vi.fn(async (bring: boolean) => (bring ? 'No room.' : undefined));
    act(() => root.render(<ContinueFrom tabId="t" appName="Deep Dig" version="2.0.0" active request={{ version: '1.0.0', answer }} />));
    expect(container.textContent).toContain('Version 1.0.0 saved data on this device');
    const [bring, fresh] = container.querySelectorAll('button');
    expect(document.activeElement).toBe(bring);
    await act(async () => { bring.click(); });
    expect(container.querySelector('[role=alert]')?.textContent).toBe('No room.');
    expect(bring.disabled).toBe(false);
    await act(async () => { fresh.click(); });
    expect(answer.mock.calls.map(([b]) => b)).toEqual([true, false]);
  });
});
