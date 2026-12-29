/** @vitest-environment jsdom */
/** Mount the actual runtime and launcher; only the IndexedDB bundle cache is
 * substituted. App-data reads, import/copy/delete and localStorage stay real. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import type { CachedApp } from '../src/lib/appCache';
import { pressInMenu } from './helpers/menus';

const cache = vi.hoisted(() => ({ apps: [] as CachedApp[] }));
vi.mock('../src/lib/appCache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/appCache')>();
  return {
    ...actual,
    getCachedApps: vi.fn(async () => [...cache.apps]),
    getCachedApp: vi.fn(async (id: string) => cache.apps.find((app) => app.id === id) ?? null),
    getCachedAppByOrigin: vi.fn(async (origin: string) => cache.apps.find((app) => app.origin === origin) ?? null),
    getCachedAppByName: vi.fn(async (name: string) => cache.apps.find((app) => app.name === name) ?? null),
    getCachedAppByAddress: vi.fn(async (address: string) => cache.apps.find((app) => app.name === address.replace(/^~/, '')) ?? null),
    cacheApp: vi.fn(async (_bytes: Uint8Array, manifest: { version: string }) => cache.apps.find((app) => app.version === manifest.version) ?? null),
    updateLastOpened: vi.fn(async () => {}),
    setOfflineState: vi.fn(async () => {}),
    removeCachedApp: vi.fn(async (id: string) => { cache.apps = cache.apps.filter((app) => app.id !== id); }),
    restoreCachedApp: vi.fn(async (app: CachedApp) => {
      cache.apps = [...cache.apps.filter((item) => item.id !== app.id), app];
      return true;
    }),
  };
});

import App from '../src/App';
import { computeAppOrigin, exportAppData, removeCachedApp } from '../src/lib/appCache';

let root: Root;
let container: HTMLDivElement;
let current: CachedApp;
let older: CachedApp;
let confirm: ReturnType<typeof vi.spyOn>;
const dataKey = (app: CachedApp) => `softn:${app.origin}:saved-note`;

async function makeApp(version: string, lastOpened: number): Promise<CachedApp> {
  const manifest = { name: 'Data guard test', version, main: 'ui/main.ui', files: { ui: ['ui/main.ui'] } };
  const bundleData = zipSync({
    'manifest.json': strToU8(JSON.stringify(manifest), true),
    'ui/main.ui': strToU8('<App><Text>Data guard test</Text></App>', true),
  });
  return { id: version, name: manifest.name, version, bundleData, origin: await computeAppOrigin(bundleData), cachedAt: 1, lastOpened };
}

async function settle() {
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
async function mount() {
  act(() => root.render(<App />));
  await settle();
}
async function click(selector: string) {
  // What a click waits for can take more turns than settle() gives it on a
  // loaded machine (the directory's listing is a fetch, then a render), so
  // the button is waited for, within a bound.
  let button = container.querySelector<HTMLElement>(selector);
  for (let i = 0; !button && i < 25; i++) {
    await settle();
    button = container.querySelector<HTMLElement>(selector);
  }
  expect(button, selector).toBeTruthy();
  act(() => button!.click());
  await settle();
}
async function startAndReturnHome() {
  await click('[aria-label="Run Data guard test"]');
  expect(container.querySelector('[aria-label="Stop Data guard test"]')).toBeTruthy();
  await click('.softn-frame-home');
}
function dataFile(app: CachedApp, text?: () => Promise<string>): File {
  const snapshot = exportAppData(app)!;
  snapshot.stores.local['saved-note'] = 'imported note';
  const file = new File([], 'data-backup.json', { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: text ?? (async () => JSON.stringify(snapshot)) });
  return file;
}
const CARD_MENU = '[aria-label="More for Data guard test"]';
/** Presses Remove and waits, within a bound, for what the page then says: that it removed the app, or why not. */
async function pressRemove() {
  const said = () => container.querySelector('.softn-shell-notice, .softn-toast')?.textContent ?? '';
  const before = said();
  await pressInMenu(container, CARD_MENU, 'Remove');
  for (let i = 0; i === 0 || (said() === before && i < 25); i++) await settle();
}
async function chooseImport(file: File) {
  await pressInMenu(container, CARD_MENU, 'Import data…');
  const input = container.querySelector<HTMLInputElement>('input[accept=".json,application/json"]')!;
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  act(() => input.dispatchEvent(new Event('change', { bubbles: true })));
  await settle();
}

beforeEach(async () => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => [] })));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
  confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  vi.mocked(removeCachedApp).mockClear();
  window.history.replaceState({}, '', '/');
  localStorage.clear();
  current = await makeApp('2.0.0', 200);
  older = await makeApp('1.0.0', 100);
  cache.apps = [current, older];
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState({}, '', '/');
});

describe('runtime app-data actions', () => {
  it('opens a directory app in the same runtime and preserves the app already running', async () => {
    const requests: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = String(input);
      requests.push(url);
      if (url.endsWith('/api/apps/older-build/bundle.softn')) return new Response(older.bundleData as BodyInit);
      if (url.startsWith('/api/apps?')) return new Response(JSON.stringify({ ok: true, apps: [{ slug: 'older-build', name: 'Earlier build', description: '', urls: { bundle: '/api/apps/older-build/bundle.softn' } }], page: 1, pages: 1, total: 1, perPage: 6 }));
      return new Response(JSON.stringify({ ok: true }));
    }));
    await mount();
    await startAndReturnHome();
    await click('[aria-label="Play Earlier build"]');
    expect(container.querySelector('[role="alert"]')).toBeNull();
    await click('.softn-frame-home');
    expect(container.querySelectorAll('.softn-launcher-run')).toHaveLength(2);
    const requestCount = requests.filter((url) => url.endsWith('/api/apps/older-build/bundle.softn')).length;
    expect(requestCount).toBe(1);
    await click('[aria-label="Play Earlier build"]');
    await click('.softn-frame-home');
    expect(container.querySelectorAll('.softn-launcher-run')).toHaveLength(2);
    expect(requests.filter((url) => url.endsWith('/api/apps/older-build/bundle.softn'))).toHaveLength(1);
  });

  /** The line Home shows instead of the error card it used to be replaced by. */
  const notice = () => container.querySelector('.softn-shell-notice');

  it('keeps running app data and bundle when Remove is pressed from Home', async () => {
    localStorage.setItem(dataKey(current), 'original note');
    await mount();
    await startAndReturnHome();
    await pressRemove();
    // Said on Home, in the words of the section it names, not as an error card over it.
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(notice()?.textContent).toContain('“Data guard test” is still running. Stop it under Running now');
    expect(container.querySelector('.softn-launcher-title')).not.toBeNull();
    expect(localStorage.getItem(dataKey(current))).toBe('original note');
    expect(removeCachedApp).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
  });

  it('offers to stop the running app, after which Remove removes it immediately with an Undo toast', async () => {
    localStorage.setItem(dataKey(current), 'original note');
    await mount();
    await startAndReturnHome();
    await pressRemove();
    const stop = [...(notice()?.querySelectorAll('button') ?? [])].find((button) => button.textContent === 'Stop “Data guard test”');
    expect(stop).toBeDefined();
    await act(async () => stop!.click());
    await settle();
    expect(notice()).toBeNull();
    expect(container.querySelectorAll('.softn-launcher-run')).toHaveLength(0);
    await pressRemove();
    expect(confirm).not.toHaveBeenCalled();
    expect(removeCachedApp).toHaveBeenCalledWith(current.id);
    expect(localStorage.getItem(dataKey(current))).toBeNull();
    expect(container.querySelector('.softn-toast')?.textContent).toContain('Removed “Data guard test” v2.0.0');
  });

  it('rejects importing into a running app before even reading the file', async () => {
    localStorage.setItem(dataKey(current), 'original note');
    await mount();
    await startAndReturnHome();
    const read = vi.fn(async () => 'unused');
    await chooseImport(dataFile(current, read));
    expect(read).not.toHaveBeenCalled();
    expect(notice()?.textContent).toContain('its saved data is changed or removed only once it has stopped');
    expect(localStorage.getItem(dataKey(current))).toBe('original note');
  });

  it('rejects bringing data forward into a running target, preserving the old build', async () => {
    localStorage.setItem(dataKey(older), 'older saved note');
    await mount();
    await startAndReturnHome();
    await click('.softn-launcher-adopt');
    expect(notice()?.textContent).toContain('“Data guard test” is still running');
    expect(localStorage.getItem(dataKey(current))).toBeNull();
    expect(localStorage.getItem(dataKey(older))).toBe('older saved note');
  });

  // The records came forward and the room did not: the update no longer went
  // back to the room the older build was in, and a shared room started again
  // without options opened private, away from its peers.
  it('brings the room the older build was in forward with its data', async () => {
    localStorage.setItem(dataKey(older), 'older saved note');
    localStorage.setItem(`xdb-sync-active-room:${older.origin}`, 'lobby');
    localStorage.setItem(`xdb-sync-shared:${older.origin}:lobby`, 'true');
    confirm.mockReturnValue(true);
    await mount();
    await click('.softn-launcher-adopt');
    // The other tabs are asked first whether they have the app open.
    await act(async () => { await vi.waitFor(() => expect(localStorage.getItem(`xdb-sync-active-room:${current.origin}`)).toBe('lobby')); });
    expect(localStorage.getItem(dataKey(current))).toBe('older saved note');
    expect(localStorage.getItem(`xdb-sync-shared:${current.origin}:lobby`)).toBe('true');
    // Copied: the older build still has its own.
    expect(localStorage.getItem(`xdb-sync-active-room:${older.origin}`)).toBe('lobby');
  });

  it('checks again when the app starts while the backup is being read', async () => {
    localStorage.setItem(dataKey(current), 'original note');
    const snapshot = exportAppData(current)!;
    snapshot.stores.local['saved-note'] = 'replacement';
    let finish!: (text: string) => void;
    const pending = new Promise<string>((resolve) => { finish = resolve; });
    await mount();
    await chooseImport(dataFile(current, () => pending));
    await startAndReturnHome();
    await act(async () => finish(JSON.stringify(snapshot)));
    await settle();
    expect(notice()?.textContent).toContain('“Data guard test” is still running');
    expect(localStorage.getItem(dataKey(current))).toBe('original note');
  });

  it('removes a stopped app immediately without confirm and restores it + its data on Undo (last removal only)', async () => {
    localStorage.setItem(dataKey(current), 'original note');
    localStorage.setItem(dataKey(older), 'older note');
    await mount();
    await startAndReturnHome();
    await click('[aria-label="Stop Data guard test"]');

    // Remove current version — no confirm box, instant removal + toast with Undo.
    await pressRemove();
    expect(confirm).not.toHaveBeenCalled();
    expect(localStorage.getItem(dataKey(current))).toBeNull();
    expect(removeCachedApp).toHaveBeenCalledWith(current.id);
    expect(container.querySelector('.softn-toast')?.textContent).toContain('Removed “Data guard test” v2.0.0');

    // Undo restores the removed app and its saved data.
    await click('.softn-toast-undo');
    expect(cache.apps.some((a) => a.id === current.id)).toBe(true);
    expect(localStorage.getItem(dataKey(current))).toBe('original note');
    expect(container.querySelector('.softn-toast')?.textContent).toContain('Restored “Data guard test” v2.0.0');

    // Removing two apps in sequence only allows undoing the last one removed.
    await pressRemove();
    await pressRemove();
    expect(cache.apps).toHaveLength(0);
    await click('.softn-toast-undo');
    expect(cache.apps.map((a) => a.id)).toEqual([older.id]);
    expect(localStorage.getItem(dataKey(older))).toBe('older note');
    expect(localStorage.getItem(dataKey(current))).toBeNull();
  });

  it('closes all running apps and removes all saved apps with Undo', async () => {
    localStorage.setItem(dataKey(current), 'current note');
    localStorage.setItem(dataKey(older), 'older note');
    await mount();
    await startAndReturnHome();
    expect(container.querySelectorAll('.softn-launcher-run')).toHaveLength(1);

    // Close all stops running apps while keeping saved apps.
    const closeAll = [...container.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Close all')!;
    expect(closeAll).toBeDefined();
    act(() => closeAll.click());
    await settle();
    expect(container.querySelectorAll('.softn-launcher-run')).toHaveLength(0);
    expect(cache.apps).toHaveLength(2);

    // Remove all clears running and saved apps without prompting, and Undo restores them.
    await startAndReturnHome();
    const removeAll = [...container.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Remove all')!;
    expect(removeAll).toBeDefined();
    act(() => removeAll.click());
    await settle();
    expect(confirm).not.toHaveBeenCalled();
    expect(container.querySelectorAll('.softn-launcher-run')).toHaveLength(0);
    expect(cache.apps).toHaveLength(0);
    expect(localStorage.getItem(dataKey(current))).toBeNull();
    expect(localStorage.getItem(dataKey(older))).toBeNull();
    expect(container.querySelector('.softn-toast')?.textContent).toContain('Removed 2 apps');

    await click('.softn-toast-undo');
    expect(cache.apps).toHaveLength(2);
    expect(localStorage.getItem(dataKey(current))).toBe('current note');
    expect(localStorage.getItem(dataKey(older))).toBe('older note');
  });

  it("removing a stopped app removes what its sync rooms kept: their keys and offline caches", async () => {
    const deleted: string[] = [];
    vi.stubGlobal('indexedDB', {
      databases: async () => [`xdb-sync:${current.origin}:lobby`, `xdb-sync:${older.origin}:lobby`].map((name) => ({ name, version: 1 })),
      deleteDatabase(name: string) {
        const request: { onsuccess: (() => void) | null } = { onsuccess: null };
        deleted.push(name);
        setTimeout(() => request.onsuccess?.(), 0);
        return request;
      },
    });
    localStorage.setItem(`xdb-sync-active-room:${current.origin}`, 'lobby');
    localStorage.setItem(`xdb-sync-shared:${current.origin}:lobby`, 'true');
    localStorage.setItem(`xdb-sync-collections:${current.origin}:lobby`, '["scores"]');
    localStorage.setItem(`xdb-sync-active-room:${older.origin}`, 'lobby');
    confirm.mockReturnValue(true);
    await mount();
    await pressRemove();
    expect(removeCachedApp).toHaveBeenCalledWith(current.id);
    expect(localStorage.getItem(`xdb-sync-active-room:${current.origin}`)).toBeNull();
    expect(localStorage.getItem(`xdb-sync-shared:${current.origin}:lobby`)).toBeNull();
    expect(localStorage.getItem(`xdb-sync-collections:${current.origin}:lobby`)).toBeNull();
    expect(deleted).toEqual([`xdb-sync:${current.origin}:lobby`]);
    // The other build's are its own.
    expect(localStorage.getItem(`xdb-sync-active-room:${older.origin}`)).toBe('lobby');
  });

  it('cancelled backup replacement keeps data; a confirmed stopped-app import replaces it', async () => {
    localStorage.setItem(dataKey(current), 'original note');
    await mount();
    await chooseImport(dataFile(current));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Replace the data'));
    expect(localStorage.getItem(dataKey(current))).toBe('original note');
    confirm.mockReturnValue(true);
    await chooseImport(dataFile(current));
    expect(localStorage.getItem(dataKey(current))).toBe('imported note');
    // Records counted as records, and what the app kept for itself as values.
    expect(container.textContent).toContain('Imported 0 records and 1 saved value');
  });
});
