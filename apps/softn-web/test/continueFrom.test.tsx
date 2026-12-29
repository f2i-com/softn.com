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

const cache = vi.hoisted(() => ({ apps: [] as CachedApp[] }));
vi.mock('../src/lib/appCache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/appCache')>()),
  getCachedApps: vi.fn(async () => [...cache.apps]),
  getCachedAppByOrigin: vi.fn(async (origin: string) => cache.apps.find((app) => app.origin === origin) ?? null),
  cacheApp: vi.fn(async (bytes: Uint8Array) => cache.apps.find((app) => app.bundleData === bytes) ?? null),
  updateLastOpened: vi.fn(async () => {}),
  noteVersion: vi.fn(async (id: string, note: Partial<CachedApp>) => { cache.apps = cache.apps.map((app) => (app.id === id ? { ...app, ...note } : app)); }),
}));

import { ContinueFrom } from '../src/components/ContinueFrom';
import { computeAppOrigin, hasContainerIndexedDbData } from '../src/lib/appCache';
import { containerStoragePrefix } from '../src/lib/appCacheStorage';
import { buildToContinueFrom } from '../src/lib/bringForward';
import { openBundle, type OpenBundleHost, type OpenBundleRequest, type OpenTab } from '../src/lib/openBundle';

const BLOBS = ['softn-container-sqlite', 'blobs'] as const;
let idb: MemoryIndexedDb;
let tabs: OpenTab[];
let insteadOf: Array<[string, string]>;
const blobsOf = (origin: string) => idb.store(...BLOBS).filter(([key]) => String(key).startsWith(containerStoragePrefix(origin)));

async function build(version: string, cachedAt: number, extra: Partial<CachedApp> = {}, databases?: unknown): Promise<CachedApp> {
  const manifest = { name: 'Deep Dig', version, engine: 2, main: 'index.html', ...(databases ? { databases } : {}) };
  const bundleData = zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest), true), 'index.html': strToU8('<!doctype html><h1>Deep Dig</h1>', true) });
  return { id: `dig-${version}`, name: manifest.name, version, bundleData, origin: await computeAppOrigin(bundleData), cachedAt, lastOpened: cachedAt, directorySlug: 'deep-dig', ...extra };
}
const keepSave = (origin: string, schemaVersion = 1) => idb.store(...BLOBS).push([`${containerStoragePrefix(origin)}sqlite:game.db`, { bytes: new Uint8Array(8).fill(7), schemaVersion }]);
const host = (): OpenBundleHost => ({
  tabs: () => tabs, activeTabId: () => null,
  setOpenTabs: (next) => { tabs = typeof next === 'function' ? next(tabs) : next; },
  setActiveTabId: () => {}, setError: (error) => { if (error) throw error; },
  showOpening: () => {}, hideOpening: () => {}, appsChanged: () => {}, installOffline: () => {},
  openInstead: (tabId, app) => { insteadOf.push([tabId, app.version]); },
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
  insteadOf = [];
  cache.apps = [];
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
    expect(cache.apps[0]).toMatchObject({ id: update.id, startedAfresh: true });
    expect(await buildToContinueFrom(cache.apps, cache.apps[0])).toBeNull();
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

describe('an update that turns out wrong', () => {
  it('knows the version whose data it went on with, and asks at its address once the person went back', async () => {
    const older = await build('1.0.0', 1), update = await build('2.0.0', 2);
    cache.apps = [update, older];
    keepSave(older.origin!);
    await (await open(update)).continueFrom!.answer(true);
    expect(tabs.at(-1)!.earlier).toBe('1.0.0');
    expect(cache.apps[0].continuedFrom).toMatchObject({ origin: older.origin, version: '1.0.0' });
    tabs = [];
    expect((await open(update)).earlier).toBe('1.0.0');

    // They go back (App's goBack). The address in the directory still has the update.
    cache.apps = cache.apps.map((app) => (app.id === update.id ? { ...app, wentBackTo: older.origin } : app));
    tabs = [];
    const asked = await open(update);
    expect(asked.continueFrom).toMatchObject({ version: '1.0.0', wentBack: true });
    expect(await asked.continueFrom!.answer(true)).toBeUndefined();
    expect(insteadOf).toEqual([[asked.id, '1.0.0']]);
    // Nothing is copied over what either has.
    expect([blobsOf(older.origin!).length, blobsOf(update.origin!).length]).toEqual([1, 1]);
    await asked.continueFrom!.answer(false);
    expect(tabs.at(-1)!.continueFrom).toBeUndefined();
    tabs = [];
    expect((await open(update)).continueFrom).toBeUndefined();
  });

  it('is opened from Home without a question, by who pressed it there', async () => {
    const older = await build('1.0.0', 1), update = await build('2.0.0', 2, { wentBackTo: older.origin });
    cache.apps = [update, older];
    keepSave(update.origin!);
    expect((await open(update, { cachedAppId: update.id })).continueFrom).toBeUndefined();
    expect(cache.apps[0].wentBackTo).toBeUndefined();
  });

  it('is not offered to go back to a version that is gone', async () => {
    const update = await build('2.0.0', 2, { continuedFrom: { origin: 'removed', version: '1.0.0', at: 1 }, wentBackTo: 'removed' });
    cache.apps = [update];
    const tab = await open(update);
    expect([tab.earlier, tab.continueFrom]).toEqual([undefined, undefined]);
  });
});

describe('what the update does to the data', () => {
  const tables = (schemaVersion: number) => [{ name: 'game', file: './game.db', schemaVersion }];
  it('is said before it is done', async () => {
    const older = await build('1.0.0', 1), update = await build('2.0.0', 2, {}, tables(3));
    cache.apps = [update, older];
    keepSave(older.origin!);
    localStorage.setItem(`softn:${older.origin}:settings`, 'loud');
    expect(await (await open(update)).continueFrom!.preview!()).toEqual([
      '1 saved value and 1 database (1 KB) come along.',
      'This version changes how game.db is laid out. Your copy of it is changed when the app starts.',
    ]);
  });
  it('is nothing, where the data is of a newer version than it', async () => {
    const older = await build('1.0.0', 1), update = await build('2.0.0', 2, {}, tables(3));
    cache.apps = [update, older];
    keepSave(older.origin!, 4);
    const tab = await open(update);
    expect(await tab.continueFrom!.answer(true)).toMatch(/game\.db is from a newer version of the app.*Nothing was changed/);
    expect(blobsOf(update.origin!)).toHaveLength(0);
    expect(tabs.at(-1)!.continueFrom).toBeDefined();
  });
  it('is nothing when the person stops it', async () => {
    const older = await build('1.0.0', 1), update = await build('2.0.0', 2);
    cache.apps = [update, older];
    keepSave(older.origin!);
    const tab = await open(update), call = new AbortController();
    idb.wrote = () => call.abort();
    expect(await tab.continueFrom!.answer(true, call.signal)).toBe('Stopped. Nothing was changed.');
    idb.wrote = undefined;
    expect(blobsOf(update.origin!)).toHaveLength(0);
    expect(tabs.at(-1)!.continueFrom).toBeDefined();
    expect(cache.apps[0].continuedFrom).toBeUndefined();
  });
  it('is cleared, and asked about again, when it was cut short', async () => {
    const older = await build('1.0.0', 1), update = await build('2.0.0', 2);
    cache.apps = [update, older];
    keepSave(older.origin!);
    // As a tab closed half way leaves it: a mark, and some of the data.
    localStorage.setItem(`softn-web:carrying:${update.origin}`, '{"id":"x","state":"writing"}');
    localStorage.setItem(`softn:${update.origin}:settings`, 'loud');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await open(update)).continueFrom?.version).toBe('1.0.0');
    expect(localStorage.length).toBe(0);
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
  const button = (words: string) => [...container.querySelectorAll('button')].find((one) => one.textContent === words);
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

  it('says what would come along, and can be stopped', async () => {
    let signal: AbortSignal | undefined;
    const answer = vi.fn((_bring: boolean, given?: AbortSignal) => new Promise<string | undefined>((resolve) => {
      signal = given;
      given?.addEventListener('abort', () => resolve('Stopped.'));
    }));
    await act(async () => root.render(<ContinueFrom tabId="t" appName="Deep Dig" active request={{ version: '1.0.0', preview: async () => ['3 records come along.'], answer }} />));
    expect(container.querySelector('li')?.textContent).toBe('3 records come along.');
    await act(async () => { button('Continue with my data')!.click(); });
    expect(button('Start fresh')).toBeUndefined();
    await act(async () => { button('Cancel')!.click(); });
    expect(signal?.aborted).toBe(true);
    expect(container.querySelector('[role=alert]')?.textContent).toBe('Stopped.');
    expect(button('Start fresh')!.disabled).toBe(false);
  });

  it('is which of the two versions, for one the person went back from', async () => {
    const answer = vi.fn(async (_bring: boolean): Promise<string | undefined> => undefined);
    act(() => root.render(<ContinueFrom tabId="t" appName="Deep Dig" version="2.0.0" active request={{ version: '1.0.0', wentBack: true, answer }} />));
    expect(container.querySelector('h2')?.textContent).toBe('You went back to version 1.0.0');
    await act(async () => { button('Use version 2.0.0')!.click(); });
    await act(async () => { button('Open version 1.0.0')!.click(); });
    expect(answer.mock.calls.map(([bring]) => bring)).toEqual([false, true]);
  });
});
