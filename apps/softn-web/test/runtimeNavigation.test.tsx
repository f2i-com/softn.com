/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import type { CachedApp } from '../src/lib/appCache';

const cache = vi.hoisted(() => ({ apps: [] as CachedApp[] }));
const cachedAt = vi.hoisted(() => (address: string) =>
  cache.apps.find((app) => app.directorySlug === address) ?? cache.apps.find((app) => app.name === address.replace(/^~/, '')) ?? null);
vi.mock('../src/lib/appCache', async (original) => ({
  ...await original<typeof import('../src/lib/appCache')>(),
  getCachedApps: vi.fn(async () => cache.apps),
  getCachedAppByName: vi.fn(async (name: string) => cache.apps.find((app) => app.name === name) ?? null),
  getCachedAppByAddress: vi.fn(async (address: string) => cachedAt(address)),
  getCachedAppByOrigin: vi.fn(async (origin: string) => cache.apps.find((app) => app.origin === origin) ?? null),
  // Simulate a browser that can run apps but cannot persist a bundle cache.
  cacheApp: vi.fn(async () => null),
  updateLastOpened: vi.fn(async () => {}),
}));

import App from '../src/App';
import { cacheApp, getCachedAppByAddress, getCachedAppByName } from '../src/lib/appCache';

let root: Root;
let container: HTMLDivElement;
const bundle = (name: string) => zipSync({
  'manifest.json': strToU8(JSON.stringify({ name, version: '1.0.0', main: 'ui/main.ui', files: { ui: ['ui/main.ui'] } }), true),
  'ui/main.ui': strToU8(`<App><Text>${name}</Text></App>`, true),
});
const response = (bytes: Uint8Array) => new Response(bytes as BodyInit, { headers: { 'content-type': 'application/octet-stream' } });
const emptyDirectory = () => new Response(JSON.stringify({ ok: true, apps: [], page: 1, pages: 1, total: 0 }));
async function settle() {
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
}
async function mount(url: string) {
  window.history.replaceState({}, '', url);
  act(() => root.render(<App />));
  await settle();
}
async function click(selector: string) {
  const button = container.querySelector<HTMLElement>(selector);
  expect(button, selector).toBeTruthy();
  act(() => button!.click());
  await settle();
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
  localStorage.clear();
  cache.apps = [];
  vi.mocked(getCachedAppByName).mockReset().mockImplementation(async (name: string) => cache.apps.find((app) => app.name === name) ?? null);
  vi.mocked(getCachedAppByAddress).mockReset().mockImplementation(async (address: string) => cachedAt(address));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  act(() => root.unmount());
  await settle();
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  window.history.replaceState({}, '', '/');
});

describe('runtime entry and navigation ownership', () => {
  it('refreshes a cached directory app by its stored slug, even when the display name differs', async () => {
    const bytes = bundle('A Friendly Name');
    cache.apps = [{ id: 'cached', name: 'A Friendly Name', version: '1.0.0', directorySlug: 'real-directory-key', bundleData: bytes, cachedAt: 1, lastOpened: 1 }];
    const fetcher = vi.fn(async (input: string | URL) => String(input).endsWith('/api/apps/real-directory-key/bundle.softn') ? response(bytes) : emptyDirectory());
    vi.stubGlobal('fetch', fetcher);
    await mount('/app/A%20Friendly%20Name');
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/api/apps/real-directory-key/bundle.softn'))).toBe(true);
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('/api/apps/A%20Friendly%20Name/'))).toBe(false);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('keeps the validated return path through canonical URLs and Home navigation', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => String(input).endsWith('/Example.softn') ? response(bundle('Example')) : emptyDirectory()));
    await mount('/?open=/Example.softn&back=%2Fapp%2Fexample%3Ffrom%3Ddirectory%23details');
    expect(window.location.pathname).toBe('/app/~Example');
    expect(new URLSearchParams(window.location.search).get('back')).toBe('/app/example?from=directory#details');
    expect(new URLSearchParams(window.location.search).has('open')).toBe(false);
    // Named by its visible label; where it goes is its description.
    expect(container.querySelector('.softn-frame-close')?.getAttribute('aria-label')).toBe('Close');
    expect(container.querySelector('.softn-frame-close')?.getAttribute('title')).toBe('Stop the app and return to the page that opened it');
    await click('.softn-frame-home');
    expect(new URLSearchParams(window.location.search).get('back')).toBe('/app/example?from=directory#details');
  });

  it('returns only the app opened by the site to its original page', async () => {
    const local = bundle('Local game');
    cache.apps = [{ id: 'local', name: 'Local game', version: '1.0.0', bundleData: local, cachedAt: 1, lastOpened: 1 }];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => String(input).endsWith('/Example.softn') ? response(bundle('Example')) : emptyDirectory()));
    await mount('/?open=/Example.softn&back=%2F%23games');
    await click('.softn-frame-home');
    await click('[aria-label="Open Local game"]');
    expect(window.location.pathname).toBe('/app/~Local%20game');
    expect(new URLSearchParams(window.location.search).has('back')).toBe(false);
    expect(container.querySelector('.softn-frame-close')?.getAttribute('title')).toContain('runtime');
    await click('.softn-frame-close');
    await click('.softn-launcher-run-open');
    expect(window.location.pathname).toBe('/app/~Example');
    expect(new URLSearchParams(window.location.search).get('back')).toBe('/#games');
    expect(container.querySelector('.softn-frame-close')?.getAttribute('title')).toContain('return to the page');
  });

  it('leaves Home selected when an initial download completes in the background', async () => {
    let deliver!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => { deliver = resolve; });
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => String(input).endsWith('/Slow.softn') ? pending : emptyDirectory()));
    await mount('/?open=/Slow.softn');
    await click('.softn-frame-home');
    await act(async () => deliver(response(bundle('Slow app'))));
    await settle();
    expect(container.querySelector('[aria-label="Stop Slow app"]')).toBeTruthy();
    expect(container.querySelector('.softn-frame-home')).toBeNull();
    expect(window.location.pathname).toBe('/');
    expect(window.location.search).toBe('');
  });

  it('keeps a newer app selected when an older download finishes', async () => {
    const local = bundle('Newer selection');
    cache.apps = [{ id: 'newer', name: 'Newer selection', version: '1.0.0', bundleData: local, cachedAt: 1, lastOpened: 1 }];
    let deliver!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => { deliver = resolve; });
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => String(input).endsWith('/Slow.softn') ? pending : emptyDirectory()));
    await mount('/?open=/Slow.softn');
    await click('.softn-frame-home');
    await click('[aria-label="Open Newer selection"]');
    await act(async () => deliver(response(bundle('Older download'))));
    await settle();
    expect(container.querySelectorAll('.softn-launcher-run')).toHaveLength(2);
    expect(window.location.pathname).toBe('/app/~Newer%20selection');
    expect(document.title).toBe('Newer selection');
  });

  it('retains embed mode while rejecting an external return destination', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => String(input).endsWith('/Example.softn') ? response(bundle('Example')) : emptyDirectory()));
    await mount('/?open=/Example.softn&embed=1&back=%2F%2Fevil.example%2Fapp');
    expect(window.location.pathname).toBe('/app/~Example');
    expect(window.location.search).toBe('?embed=1&from=%2FExample.softn');
    expect(container.querySelector('.softn-frame-home')).toBeNull();
  });

  it('rejects a return destination that becomes another host once its dot segment is removed', async () => {
    // `/.//evil.example/app` is this origin's as parsed, and its path is
    // `//evil.example/app`, which location.assign() took to evil.example.
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => String(input).endsWith('/Example.softn') ? response(bundle('Example')) : emptyDirectory()));
    await mount('/?open=/Example.softn&embed=1&back=%2F.%2F%2Fevil.example%2Fapp');
    expect(window.location.pathname).toBe('/app/~Example');
    expect(window.location.search).toBe('?embed=1&from=%2FExample.softn');
  });

  it('keeps a cached local app’s initial page in its canonical URL', async () => {
    const bytes = bundle('Local notes');
    cache.apps = [{ id: 'local', name: 'Local notes', version: '1.0.0', bundleData: bytes, cachedAt: 1, lastOpened: 1 }];
    vi.stubGlobal('fetch', vi.fn(async () => emptyDirectory()));
    await mount('/app/Local%20notes/Archive');
    expect(window.location.pathname).toBe('/app/~Local%20notes/Archive');
  });

  it('keeps a newer selection when the initial by-name cache lookup finishes late', async () => {
    const older: CachedApp = { id: 'older', name: 'Older cached app', version: '1.0.0', bundleData: bundle('Older cached app'), cachedAt: 1, lastOpened: 1 };
    const newer: CachedApp = { id: 'newer', name: 'Newer selection', version: '1.0.0', bundleData: bundle('Newer selection'), cachedAt: 1, lastOpened: 1 };
    cache.apps = [older, newer];
    let deliver!: (app: CachedApp) => void;
    vi.mocked(getCachedAppByAddress).mockImplementationOnce(() => new Promise((resolve) => { deliver = resolve; }));
    vi.stubGlobal('fetch', vi.fn(async () => emptyDirectory()));
    await mount('/app/Older%20cached%20app');
    await click('[aria-label="Open Newer selection"]');
    await act(async () => deliver(older));
    await settle();
    expect(container.querySelectorAll('.softn-launcher-run')).toHaveLength(2);
    expect(document.title).toBe('Newer selection');
    expect(window.location.pathname).toBe('/app/~Newer%20selection');
  });

  // The address a person passes on. The manifest's name is the bundle's own: as
  // the address, it sent the link to another app of the directory, or to none.
  it.each([
    ['names itself after another app', 'my-team-board', 'notes'],
    ['has a name no listing has', 'shopping-list', 'My Groceries'],
  ])('keeps the address a directory app was opened from when it %s', async (_, slug, name) => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      if (!String(input).endsWith(`/api/apps/${slug}/bundle.softn`)) return emptyDirectory();
      // Not within the turn its placeholder is drawn in, as no network is.
      await new Promise((done) => setTimeout(done, 0));
      return response(bundle(name));
    }));
    await mount(`/app/${slug}`);
    await vi.waitFor(() => expect(document.title).toBe(name));
    expect(window.location.pathname).toBe(`/app/${slug}`);
  });

  it('gives an app from a file no address the directory could answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => String(input).endsWith('/Spoof.softn') ? response(bundle('notes')) : emptyDirectory()));
    await mount('/?open=/Spoof.softn');
    await vi.waitFor(() => expect(document.title).toBe('notes'));
    expect(window.location.pathname).toBe('/app/~notes');
  });

  it('keeps where an app opened by a link came from, so that its address is good in another browser', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => String(input).endsWith('/Spoof.softn') ? response(bundle('notes')) : emptyDirectory()));
    await mount('/?open=/Spoof.softn');
    await vi.waitFor(() => expect(new URLSearchParams(window.location.search).get('from')).toBe('/Spoof.softn'));
    expect(window.location.pathname).toBe('/app/~notes');
  });

  it('opens that address from the link in a browser with no saved copy', async () => {
    const fetcher = vi.fn(async (input: string | URL) => String(input).endsWith('/Spoof.softn') ? response(bundle('notes')) : emptyDirectory());
    vi.stubGlobal('fetch', fetcher);
    await mount('/app/~notes?from=%2FSpoof.softn');
    await vi.waitFor(() => expect(document.title).toBe('notes'));
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(`${window.location.pathname}${window.location.search}`).toBe('/app/~notes?from=%2FSpoof.softn');
  });

  it('takes no address of another site as where an app came from', async () => {
    const fetcher = vi.fn(async (_input: string | URL) => emptyDirectory());
    vi.stubGlobal('fetch', fetcher);
    await mount('/app/~notes?from=https%3A%2F%2Fevil.example%2Fx.softn');
    await vi.waitFor(() => expect(container.textContent).toContain('This app isn’t saved in this browser'));
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('evil.example'))).toBe(false);
  });

  it('opens the saved copy when the link cannot be reached', async () => {
    cache.apps = [{ id: 'saved', name: 'notes', version: '1.0.0', bundleData: bundle('notes'), cachedAt: 1, lastOpened: 1 }];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      if (String(input).endsWith('/Spoof.softn')) throw new TypeError('Failed to fetch');
      return emptyDirectory();
    }));
    await mount('/app/~notes?from=%2FSpoof.softn');
    await vi.waitFor(() => expect(document.title).toBe('notes'));
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('takes a directory app\'s slug from the directory, for an old address that only spells it', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      if (!String(input).endsWith('/api/apps/Twenty48/bundle.softn')) return emptyDirectory();
      // Not within the turn its placeholder is drawn in, as no network is.
      await new Promise((done) => setTimeout(done, 0));
      return new Response(bundle('The Twenty48 app') as BodyInit, { headers: { 'content-location': '/api/apps/twenty48/bundle.softn' } });
    }));
    await mount('/app/Twenty48');
    await vi.waitFor(() => expect(document.title).toBe('The Twenty48 app'));
    expect(window.location.pathname).toBe('/app/twenty48');
    expect(vi.mocked(cacheApp).mock.calls.at(-1)?.[3]).toBe('twenty48');
  });

  it('gives a slug to the directory\'s app, ahead of a file of that name', async () => {
    cache.apps = [{ id: 'mine', name: 'notes', version: '1.0.0', bundleData: bundle('My own notes'), cachedAt: 1, lastOpened: 1 }];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      if (!String(input).endsWith('/api/apps/notes/bundle.softn')) return emptyDirectory();
      await new Promise((done) => setTimeout(done, 0));
      return new Response(bundle('The directory\'s notes') as BodyInit, { headers: { 'content-location': '/api/apps/notes/bundle.softn' } });
    }));
    await mount('/app/notes');
    await vi.waitFor(() => expect(document.title).toBe('The directory\'s notes'));
    expect(window.location.pathname).toBe('/app/notes');
  });

  it('still finds a file from an old bookmark when the directory has no such app', async () => {
    cache.apps = [{ id: 'mine', name: 'notes', version: '1.0.0', bundleData: bundle('notes'), cachedAt: 1, lastOpened: 1 }];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => String(input).endsWith('/api/apps/notes/bundle.softn') ? new Response('{}', { status: 404 }) : emptyDirectory()));
    await mount('/app/notes');
    await vi.waitFor(() => expect(document.title).toBe('notes'));
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(window.location.pathname).toBe('/app/~notes');
  });

  it('opens a saved directory app from its slug when the directory cannot be reached', async () => {
    cache.apps = [{ id: 'saved', name: 'Twenty48', directorySlug: 'twenty48', version: '1.0.0', bundleData: bundle('Twenty48'), cachedAt: 1, lastOpened: 1 }];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      if (String(input).includes('/api/apps/twenty48/')) throw new TypeError('Failed to fetch');
      return emptyDirectory();
    }));
    await mount('/app/twenty48');
    await vi.waitFor(() => expect(document.title).toBe('Twenty48'));
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(window.location.pathname).toBe('/app/twenty48');
  });

  it('asks the directory nothing for an address of an app saved in another browser', async () => {
    const fetcher = vi.fn(async (_input: string | URL) => emptyDirectory());
    vi.stubGlobal('fetch', fetcher);
    await mount('/app/~notes');
    await vi.waitFor(() => expect(container.textContent).toContain('This app isn’t saved in this browser'));
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('bundle.softn'))).toBe(false);
  });

  it.each(['Home', 'newer app'])('keeps %s selected when an initial directory load falls back to its cached bytes', async (destination) => {
    const older: CachedApp = { id: 'older', name: 'Older published app', directorySlug: 'older-published', version: '1.0.0', bundleData: bundle('Older published app'), cachedAt: 1, lastOpened: 1 };
    const newer: CachedApp = { id: 'newer', name: 'Newer selection', version: '1.0.0', bundleData: bundle('Newer selection'), cachedAt: 1, lastOpened: 1 };
    cache.apps = [older, newer];
    let deliver!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => { deliver = resolve; });
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => String(input).endsWith('/api/apps/older-published/bundle.softn') ? pending : emptyDirectory()));
    await mount('/app/Older%20published%20app');
    await click('.softn-frame-home');
    if (destination === 'newer app') await click('[aria-label="Open Newer selection"]');
    await act(async () => deliver(new Response('offline', { status: 503 })));
    await settle();
    expect(container.querySelector('[aria-label="Stop Older published app"]')).toBeTruthy();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(document.title).toBe(destination === 'Home' ? 'SoftN Web' : 'Newer selection');
    expect(window.location.pathname).toBe(destination === 'Home' ? '/' : '/app/~Newer%20selection');
  });

  it('downloads the running bytes even when IndexedDB could not save their cache record', async () => {
    const bytes = bundle('Uncached app');
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => String(input).endsWith('/Uncached.softn') ? response(bytes) : emptyDirectory()));
    const NativeURL = URL;
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:download');
    vi.stubGlobal('URL', class extends NativeURL { static createObjectURL = createObjectURL; static revokeObjectURL = vi.fn(); });
    const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await mount('/?open=/Uncached.softn');
    await click('[aria-haspopup="menu"]');
    const menu = [...container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((item) => item.textContent?.includes('Download Uncached app.softn'))!;
    expect(menu).toBeTruthy();
    act(() => menu.click());
    await settle();
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(createObjectURL.mock.calls[0]?.[0]).toMatchObject({ size: bytes.byteLength, type: 'application/octet-stream' });
    expect(download).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a double click', (card: HTMLElement) => { card.click(); card.click(); }],
    // The card's open control is a real button now, and a browser turns each
    // Enter keydown on a button into a click, the auto-repeated ones too;
    // jsdom does not, so the clicks are what is dispatched here.
    ['Enter held down', (card: HTMLElement) => {
      expect(card.tagName).toBe('BUTTON');
      for (let press = 0; press < 3; press++) card.click();
    }],
  ])('opens a card on Home once for %s', async (_, press) => {
    // Two tabs of one app ran two copies over one database, each listed as
    // running, each installed for offline use.
    cache.apps = [{ id: 'notes', name: 'Notes', version: '1.0.0', bundleData: bundle('Notes'), cachedAt: 1, lastOpened: 1 }];
    vi.stubGlobal('fetch', vi.fn(async () => emptyDirectory()));
    await mount('/');
    const card = container.querySelector<HTMLElement>('[aria-label="Open Notes"]')!;
    act(() => press(card));
    await settle();
    await click('.softn-frame-home');
    expect(container.querySelectorAll('.softn-launcher-run')).toHaveLength(1);
  });

  it('shows the app whose card was pressed last, when its first press is still loading', async () => {
    // Alpha, then Beta, then Alpha again before either has opened. The
    // second press on Alpha opens nothing more, but it is the person's latest
    // navigation: dropped whole, it left Beta in front of the app they asked
    // for last.
    cache.apps = [
      { id: 'a', name: 'Alpha', version: '1.0.0', bundleData: bundle('Alpha'), cachedAt: 1, lastOpened: 2 },
      { id: 'b', name: 'Beta', version: '1.0.0', bundleData: bundle('Beta'), cachedAt: 1, lastOpened: 1 },
    ];
    vi.stubGlobal('fetch', vi.fn(async () => emptyDirectory()));
    await mount('/');
    const alpha = container.querySelector<HTMLElement>('[aria-label="Open Alpha"]')!;
    const beta = container.querySelector<HTMLElement>('[aria-label="Open Beta"]')!;
    act(() => {
      alpha.click();
      beta.click();
      alpha.click();
    });
    await settle();
    await vi.waitFor(() => expect(document.title).toBe('Alpha'));
    expect(window.location.pathname).toBe('/app/~Alpha');
    await click('.softn-frame-home');
    expect(container.querySelectorAll('.softn-launcher-run')).toHaveLength(2);
  });

  it('gives the next app its own address after Back lands on one that is no longer open', async () => {
    cache.apps = [
      { id: 'a', name: 'Alpha', version: '1.0.0', bundleData: bundle('Alpha'), cachedAt: 1, lastOpened: 2 },
      { id: 'b', name: 'Beta', version: '1.0.0', bundleData: bundle('Beta'), cachedAt: 1, lastOpened: 1 },
    ];
    vi.stubGlobal('fetch', vi.fn(async () => emptyDirectory()));
    await mount('/');
    await click('[aria-label="Open Alpha"]');
    expect(window.location.pathname).toBe('/app/~Alpha');
    await click('.softn-frame-close');
    expect(window.location.pathname).toBe('/');
    // Back lands on Alpha's entry, and Alpha is closed: Home stays.
    window.history.replaceState({}, '', '/app/~Alpha');
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await settle();
    expect(container.querySelector('[aria-label="Open Beta"]')).toBeTruthy();
    await click('[aria-label="Open Beta"]');
    // Opening reads the cached bundle first, which on a loaded machine (CI)
    // takes more turns than settle() gives it.
    await vi.waitFor(() => expect(document.title).toBe('Beta'));
    expect(window.location.pathname).toBe('/app/~Beta');
  });
});
