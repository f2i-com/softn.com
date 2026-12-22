/**
 * @vitest-environment jsdom
 *
 * "Change it": which editors an app is offered in, what is handed to them,
 * and that the app stays where it is. Nobody could change the app they were
 * playing: Edit was given to one kind of app only, showed while any app was
 * opening, went again, and the menu said to publish the app first.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { strToU8, zipSync } from 'fflate';

vi.mock('idb', () => import('./helpers/fakeIdb'));
// One site, as it is served: in development the apps can be on ports of their own, which share no storage.
vi.mock('../src/lib/siteUrls', async () => ({ productUrls: (await import('@softn/brand')).DEFAULT_URLS, appDetailsBase: '/app/' }));
const { stage, take } = vi.hoisted(() => ({ stage: vi.fn(), take: vi.fn() }));
vi.mock('@softn/bundle-format/handoff', async (importOriginal) => ({ ...(await importOriginal<object>()), stageBundleHandoff: stage, takeBundleHandoff: take }));

import { resetFakeIdb } from './helpers/fakeIdb';
import { pressInMenu } from './helpers/menus';
import App from '../src/App';
import { cacheApp, computeAppOrigin, getCachedApps, resetAppCacheAvailability } from '../src/lib/appCache';
import { changeWays, handOver, savedAppFile } from '../src/lib/changeApp';
import { bundleText } from '../src/edit/bundle';
import { resetDraftStore, writeDraft } from '../src/edit/drafts';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ascii = (text: string) => strToU8(text, true);
const PAGE = '<div><h1 id="title">Tides</h1></div>\n';
const bundle = (extra: object = {}) =>
  zipSync({
    'manifest.json': ascii(JSON.stringify({ name: 'Tides', version: '1.0.0', main: 'ui/main.ui', files: { ui: ['ui/main.ui'], logic: [] }, ...extra })),
    'ui/main.ui': ascii(PAGE),
  });

let container: HTMLElement;
let root: Root;
/** What the site answers with; anything else is not found. */
let site: Map<string, { bytes: Uint8Array } | { json: unknown }>;
let opened: { opener: unknown; closed: boolean; close: ReturnType<typeof vi.fn>; location: { replace: ReturnType<typeof vi.fn> } };

async function until(what: () => unknown, label: string): Promise<void> {
  for (let i = 0; i < 400 && !what(); i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
  expect(what(), label).toBeTruthy();
}
async function mount(url: string): Promise<void> {
  window.history.replaceState({}, '', url);
  await act(async () => root.render(<App />));
}
const change = () => container.querySelector<HTMLButtonElement>('.softn-frame-change');

beforeEach(() => {
  resetFakeIdb();
  resetAppCacheAvailability();
  resetDraftStore();
  localStorage.clear();
  for (const method of ['error', 'log', 'warn'] as const) vi.spyOn(console, method).mockImplementation(() => {});
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  site = new Map();
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), location.origin);
    const answer = site.get(url.pathname);
    const bytes = answer && 'bytes' in answer ? answer.bytes : new Uint8Array();
    return {
      ok: Boolean(answer), status: answer ? 200 : 404, statusText: '', url: url.href, body: null,
      headers: new Headers({ 'content-type': 'application/octet-stream' }),
      arrayBuffer: async () => bytes.slice().buffer,
      json: async () => (answer && 'json' in answer ? answer.json : {}),
      text: async () => (answer && 'json' in answer ? JSON.stringify(answer.json) : ''),
    } as unknown as Response;
  }));
  stage.mockReset().mockResolvedValue({ id: 'handoff-id', to: 'builder', digest: '' });
  opened = { opener: window, closed: false, close: vi.fn(), location: { replace: vi.fn() } };
  vi.spyOn(window, 'open').mockReturnValue(opened as unknown as Window);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState({}, '', '/');
});

describe('where a copy of an app can be changed', () => {
  it('is Agent and Builder, but for an app that is not all here, or that Builder cannot show', () => {
    expect(changeWays({})).toEqual(['studio', 'builder']);
    expect(changeWays({ compiled: true })).toEqual(['studio']);
    expect(changeWays({ gameStudio: true })).toEqual(['game', 'studio', 'builder']);
    expect(changeWays({ gameStudio: true, compiled: true })).toEqual(['studio']);
    expect(changeWays({ withheld: true })).toEqual([]);
    expect(changeWays({ withheld: false, backendUrl: '/api/apps/desk/backend' })).toEqual(['studio', 'builder']);
    // Kept by a build that did not ask what of it is withheld.
    expect(changeWays({ backendUrl: '/api/apps/desk/backend' })).toEqual([]);
  });
});

describe('handing an app over', () => {
  it('opens the window in the press itself, and gives it the address once the copy is staged', async () => {
    let read!: (bytes: Uint8Array) => void;
    const done = handOver(() => new Promise((resolve) => { read = resolve; }), 'Tides', 'builder', 'tides');
    expect(window.open).toHaveBeenCalledTimes(1);
    expect(opened.location.replace).not.toHaveBeenCalled();
    read(new Uint8Array([1]));
    expect(await done).toEqual({ kind: 'opened' });
    expect(stage).toHaveBeenCalledWith(new Uint8Array([1]), 'Tides', 'runtime', 'builder', undefined, { remixOf: 'tides' });
    expect(opened.location.replace).toHaveBeenCalledWith('/builder/?open=handoff&handoff=handoff-id');
    expect(opened.opener).toBeNull();
  });

  it('offers the address where the browser kept the window from opening, and leaves no empty window where there is none', async () => {
    vi.mocked(window.open).mockReturnValueOnce(null);
    expect(await handOver(async () => new Uint8Array([1]), 'Tides', 'publish')).toEqual({ kind: 'blocked', url: '/publish?from=handoff&handoff=handoff-id' });
    stage.mockResolvedValueOnce(null);
    expect(await handOver(async () => new Uint8Array([1]), 'Tides', 'studio')).toEqual({ kind: 'failed' });
    expect(opened.close).toHaveBeenCalledTimes(1);
    await expect(handOver(async () => { throw new Error('gone'); }, 'Tides', 'studio')).rejects.toThrow('gone');
    expect(opened.close).toHaveBeenCalledTimes(2);
  });

  it('takes a saved app with the changes the person made to it here', async () => {
    const bytes = bundle();
    const record = (await cacheApp(bytes, { name: 'Tides', version: '1.0.0' }))!;
    expect(await savedAppFile(record)).toBe(record.bundleData);
    await writeDraft({ origin: await computeAppOrigin(bytes), files: { 'ui/main.ui': PAGE.replace('Tides', 'High water') }, removed: [] }, 0);
    expect(bundleText(await savedAppFile(record)).get('ui/main.ui')).toContain('High water');
    // One from the directory opens as it was published, and is handed over so.
    const listed = { ...record, directorySlug: 'tides' };
    expect(await savedAppFile(listed)).toBe(record.bundleData);
  });
});

describe('“Change it” over a running app', () => {
  it('is not there while the app is opening, and hands over the file that runs, with nothing to credit', async () => {
    const bytes = bundle();
    site.set('/demos/tides.softn', { bytes });
    let drawnWhileOpening = false;
    const seen = new MutationObserver(() => {
      if (container.querySelector('.softn-frame-bar') && !container.querySelector('#title') && change()) drawnWhileOpening = true;
    });
    seen.observe(container, { childList: true, subtree: true });
    await mount('/?open=/demos/tides.softn');
    await until(() => container.querySelector('#title') && change(), 'the app runs and can be changed');
    seen.disconnect();
    expect(drawnWhileOpening).toBe(false);
    await pressInMenu(container, '.softn-frame-change', 'By hand');
    await until(() => opened.location.replace.mock.calls.length, 'Builder is given its address');
    const [sent, name, from, to, , extras] = stage.mock.calls[0];
    expect([Array.from(sent as Uint8Array), name, from, to, extras]).toEqual([Array.from(bytes), 'Tides', 'runtime', 'builder', {}]);
    expect(container.querySelector('#title')?.textContent).toBe('Tides');
  });

  it('credits the app of the directory', async () => {
    site.set('/api/apps/tides/bundle.softn', { bytes: bundle() });
    site.set('/api/apps/tides', { json: { app: { slug: 'tides', hosting: { serverHosted: false } } } });
    await mount('/?open=/api/apps/tides/bundle.softn');
    await until(change, 'the app can be changed');
    await pressInMenu(container, '.softn-frame-change', 'With AI');
    await until(() => stage.mock.calls.length, 'a copy is staged');
    expect(stage.mock.calls[0].slice(3)).toEqual(['studio', undefined, { remixOf: 'tides' }]);
  });

  it('keeps the credit of a copy an editor handed back, on this device too', async () => {
    take.mockResolvedValue({ ok: true, handoff: { bytes: bundle(), name: 'Tides', from: 'builder', remixOf: 'tides' } });
    await mount('/?open=handoff&handoff=0123456789abcdef');
    await until(change, 'the app can be changed');
    await pressInMenu(container, '.softn-frame-change', 'By hand');
    await until(() => stage.mock.calls.length, 'a copy is staged');
    expect(stage.mock.calls[0][5]).toEqual({ remixOf: 'tides' });
    expect((await getCachedApps())[0].remixOf).toBe('tides');
  });

  it('is not offered where the directory keeps a part of the app on its server, now or when it is opened again', async () => {
    site.set('/api/apps/desk/bundle.softn', { bytes: bundle() });
    site.set('/api/apps/desk', { json: { app: { slug: 'desk', hosting: { serverHosted: true, withholdBackend: true, backendUrl: '/api/apps/desk/backend' } } } });
    await mount('/?open=/api/apps/desk/bundle.softn');
    await until(() => container.querySelector('#title'), 'the app runs');
    expect(change()).toBeNull();
    const [saved] = await getCachedApps();
    expect(saved.withheld).toBe(true);
    expect(changeWays(saved)).toEqual([]);
  });

  it('says where the copy is when the browser keeps the window from opening', async () => {
    vi.mocked(window.open).mockReturnValue(null);
    site.set('/demos/tides.softn', { bytes: bundle() });
    await mount('/?open=/demos/tides.softn');
    await until(change, 'the app can be changed');
    await pressInMenu(container, '.softn-frame-change', 'By hand');
    await until(() => container.querySelector('.softn-shell-notice--over-app a'), 'a link to it');
    const link = container.querySelector<HTMLAnchorElement>('.softn-shell-notice--over-app a')!;
    expect([link.textContent, link.getAttribute('href'), link.target]).toEqual(['Open Builder', '/builder/?open=handoff&handoff=handoff-id', '_blank']);
  });
});
