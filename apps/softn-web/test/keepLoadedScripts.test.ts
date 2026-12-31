/**
 * @vitest-environment jsdom
 *
 * The scripts an app was opened with before a service worker was there to keep them. On a first
 * visit the worker comes after the app, and asking for a module the page already has fetches
 * nothing, so an install called an app ready whose own chunk was held by nothing: offline it
 * said "This app couldn't start".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepLoadedScripts } from '../src/lib/keepLoadedScripts';

const at = (path: string): string => new URL(path, location.origin).href;
const RUNTIME = '/shared/container-runtime/e03138f892dd/';

let held: Map<string, Set<string>>;
let loaded: string[];
let asked: string;
let answer: ReturnType<typeof vi.fn>;

beforeEach(() => {
  held = new Map([['precache', new Set([at('/shared/assets/AppRunner-a.js')])]]);
  loaded = ['/shared/assets/AppRunner-a.js', '/shared/assets/local-backend-transport-b.js'].map(at);
  asked = 'script';
  answer = vi.fn(async () => new Response('export {}', { headers: { 'content-type': 'text/javascript' } }));
  vi.spyOn(performance, 'getEntriesByType').mockImplementation(() => loaded.map((name) => ({ name, initiatorType: asked }) as unknown as PerformanceEntry));
  vi.stubGlobal('fetch', answer);
  vi.stubGlobal('caches', {
    match: async (address: string) => ([...held.values()].some((names) => names.has(address)) ? new Response('') : undefined),
    open: async (name: string) => {
      const names = held.get(name) ?? held.set(name, new Set()).get(name)!;
      return {
        match: async (address: string) => (names.has(address) ? new Response('') : undefined),
        put: async (address: string) => void names.add(address),
      };
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the scripts a page had before its service worker', () => {
  it('are kept, and those the shell holds are not asked for again', async () => {
    expect(await keepLoadedScripts()).toEqual([]);
    expect(answer.mock.calls.map(([address]) => address)).toEqual([at('/shared/assets/local-backend-transport-b.js')]);
    expect([...held.get('softn-feature-chunks')!]).toEqual([at('/shared/assets/local-backend-transport-b.js')]);
  });

  it('are kept where the worker looks for them, a part of the container beside its engine', async () => {
    loaded = [at(`${RUNTIME}vendor/scene3d-engine.js`)];
    expect(await keepLoadedScripts()).toEqual([]);
    expect([...held.get('softn-container-runtime')!]).toEqual(loaded);
  });

  it('are named when one cannot be fetched, or a page is answered in its place', async () => {
    loaded = ['gone-a.js', 'page-b.js', 'down-c.js', 'here-d.js'].map((name) => at(`/shared/assets/${name}`));
    answer.mockImplementation(async (address: string) => {
      if (address.includes('down')) throw new TypeError('Failed to fetch');
      if (address.includes('page')) return new Response('<!doctype html>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
      return new Response('', { status: address.includes('gone') ? 404 : 200 });
    });
    expect(await keepLoadedScripts()).toEqual(['gone-a.js', 'page-b.js', 'down-c.js']);
    expect([...held.get('softn-feature-chunks')!]).toEqual([at('/shared/assets/here-d.js')]);
  });

  it('are this site’s own scripts: not a picture, an app’s own request, or another site’s file', async () => {
    loaded = [at('/api/apps/a/thumbnail.webp'), at('/web/?n=1/assets/a.js'), 'https://other.example/assets/a.js', at('/web/sw.js')];
    expect(await keepLoadedScripts()).toEqual([]);
    loaded = [at('/shared/assets/made-up.js')];
    asked = 'img';
    expect(await keepLoadedScripts()).toEqual([]);
    expect(answer).not.toHaveBeenCalled();
  });
});
