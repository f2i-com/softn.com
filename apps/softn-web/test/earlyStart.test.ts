/**
 * @vitest-environment jsdom
 *
 * What an app opened by a link waits for. Its bundle was asked for once the runtime's own
 * scripts had arrived and run, and the engine a `.ui` app's logic runs in once some sixty
 * files that draw it had. index.html now asks for the bundle itself, and openBundle for the
 * engine as soon as it has seen the app's files. Each is still asked for once: a preload
 * link would not do, since Firefox and WebKit fetch what it names a second time for a
 * request with `cache: 'no-cache'`.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveBundleUrl } from '@softn/bundle-format/url';

const engine = vi.hoisted(() => ({ asked: 0, askedBeforeDrawing: 0, drawing: false }));
vi.mock('@softn/core/web-host', async (original) => ({
  ...(await original<object>()),
  zippEngineForWorker: () => {
    engine.asked += 1;
    if (!engine.drawing) engine.askedBeforeDrawing += 1;
    return Promise.reject(new Error('no engine here'));
  },
}));
vi.mock('../src/lib/uiSurfaceLoader', async (original) => {
  const real = await original<typeof import('../src/lib/uiSurfaceLoader')>();
  return { ...real, preloadUiAppSurface: () => ((engine.drawing = true), real.preloadUiAppSurface()) };
});

import { openBundle, type OpenBundleHost } from '../src/lib/openBundle';
import { fetchRemoteBundle } from '../src/lib/remoteBundle';

const html = readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
const early = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((found) => found[1]).find((code) => code.includes('__softnEarlyBundle'));

type Sent = { url: string; init: RequestInit };
let sent: Sent[] = [];
const bytes = new Uint8Array([0x50, 0x4b, 3, 4]);

/** Run index.html's script as a page opened at \`search\` does. */
function pageAt(search: string): void {
  window.history.replaceState(null, '', `/web/${search}`);
  expect(early, 'index.html has the script').toBeTypeOf('string');
  new Function(early!)();
}

beforeEach(() => {
  sent = [];
  Object.assign(engine, { asked: 0, askedBeforeDrawing: 0, drawing: false });
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit) => {
    sent.push({ url: String(url), init });
    return new Promise<Response>((resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      setTimeout(() => resolve(new Response(bytes)), 5);
    });
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete (window as { __softnEarlyBundle?: unknown }).__softnEarlyBundle;
  window.history.replaceState(null, '', '/');
});

describe('a bundle named in the page’s address', () => {
  it('is asked for by the page, and that answer is the one the app opens', async () => {
    pageAt('?open=%2Fdemos%2FNotes.softn%3Fv%3D2&back=%2Fapps');
    expect(sent.map(({ url }) => url)).toEqual([`${location.origin}/demos/Notes.softn?v=2`]);
    const url = resolveBundleUrl('/demos/Notes.softn?v=2', location.origin);
    expect((await fetchRemoteBundle(url)).data).toEqual(bytes);
    expect(sent).toHaveLength(1);
    expect(sent[0].init).toMatchObject({ credentials: 'same-origin', cache: 'no-cache' });
    // Once: opened again, it is asked for again.
    await fetchRemoteBundle(url);
    expect(sent).toHaveLength(2);
    expect(sent[1].init).toMatchObject({ credentials: 'same-origin', cache: 'no-cache' });
  });

  it('is given up with the tab that waits for it, and is not taken for another', async () => {
    pageAt('?open=/demos/Notes.softn');
    const other = fetchRemoteBundle(new URL('/demos/Other.softn', location.origin));
    expect(sent).toHaveLength(2);
    const closed = new AbortController();
    const load = fetchRemoteBundle(new URL('/demos/Notes.softn', location.origin), closed.signal);
    closed.abort();
    await expect(load).rejects.toThrow(/abort/i);
    expect((await other).data).toEqual(bytes);
    expect(sent).toHaveLength(2);
    expect(sent[0].init.signal?.aborted).toBe(true);
  });

  it('is asked for under the rule the app holds it to, and nothing else is', () => {
    const origin = location.origin;
    for (const value of [
      '/demos/Notes.softn', 'demos/Notes.SOFTN', `${origin}/a.softn?x=1#y`, '/api/apps/notes/bundle.softn?client=1',
      'https://evil.example/x.softn', '//evil.example/x.softn', '\\\\evil.example/x.softn', '/\\evil.example/x.softn', 'javascript:1//x.softn',
      `blob:${origin}/9a4d.softn`, 'data:application/zip;base64,UEsDBA==', `http://user:pass@${location.host}/x.softn`, 'handoff', '/etc/passwd',
      '/a.softn.exe', '/a?b=.softn', 'http://', '',
    ]) {
      sent = [];
      pageAt(`?open=${encodeURIComponent(value)}`);
      let allowed: string[] = [];
      try {
        allowed = value ? [resolveBundleUrl(value, origin).href] : [];
      } catch {
        // Refused.
      }
      expect(sent.map(({ url }) => url), value).toEqual(allowed);
    }
    sent = [];
    pageAt('');
    pageAt('notes/about?page=1');
    expect(sent).toEqual([]);
  });
});

describe('the engine of a .ui app', () => {
  const text = (value: string) => strToU8(value, true);
  async function open(files: Record<string, string>): Promise<void> {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 503 })));
    const main = Object.keys(files)[0];
    const data = zipSync({
      'manifest.json': text(JSON.stringify({ name: `Early ${main}`, version: '1.0.0', main })),
      ...Object.fromEntries(Object.entries(files).map(([name, value]) => [name, text(value)])),
    });
    const host = {
      tabs: () => [],
      activeTabId: () => null,
      setOpenTabs: () => {},
      setActiveTabId: () => {},
      showOpening: () => {},
      hideOpening: () => {},
      appsChanged: () => {},
      setError: () => {},
      installOffline: () => {},
    } as unknown as OpenBundleHost;
    await openBundle(host, { data, fileName: 'x.softn', isForeground: () => false }).catch(() => null);
  }

  it('is asked for before what draws the app, where the app has logic', async () => {
    for (const files of [
      { 'ui/main.ui': '<App><Text>x</Text></App>', 'logic/main.logic': 'let n = 1' },
      { 'ui/main.ui': '<App><Text>x</Text></App>', 'logic/main.py': 'n = 1' },
      { 'ui/main.ui': '<logic>\nlet n = 1\n</logic>\n<App><Text>{n}</Text></App>' },
    ] as Record<string, string>[]) {
      Object.assign(engine, { asked: 0, askedBeforeDrawing: 0, drawing: false });
      await open(files);
      expect(engine.drawing, JSON.stringify(files)).toBe(true);
      expect(engine.askedBeforeDrawing, JSON.stringify(files)).toBe(1);
    }
  });

  it('and not for one that has none', async () => {
    await open({ 'ui/main.ui': '<App><Text>The logic of it</Text></App>' });
    expect(engine.drawing).toBe(true);
    expect(engine.asked).toBe(0);
  });
});
