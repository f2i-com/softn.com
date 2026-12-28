/**
 * The search that follows the typing, and what a row says about an app.
 *
 * Typing used to change nothing until Search or Enter. Now the list is asked
 * for once the typing rests, in the same history entry, and the box is never
 * overwritten by its own search coming back in the address.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppCard as AppCardData } from '../src/lib/api';

const listApps = vi.fn();
vi.mock('../src/lib/api', async () => ({
  ...(await vi.importActual<typeof import('../src/lib/api')>('../src/lib/api')),
  listApps: (...args: unknown[]) => listApps(...args),
}));

import { useRoute } from '../src/lib/router';
import { DirectoryPage } from '../src/pages/DirectoryPage';
import { SEARCH_DELAY } from '../src/components/directory/Controls';
import { thumbSrcSet } from '@softn/bundle-format/links';
import { AppCard, Thumb } from '../src/components/directory/AppCard';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function card(slug: string, over: Partial<AppCardData> = {}): AppCardData {
  return {
    slug, name: slug, description: '', author: 'Sam', category: 'games', tags: [], capabilities: [], storagePolicies: {}, execution: 'main',
    version: 1, size: 1000, primary: null, thumbnail: '', thumbnailKind: 'placeholder', icon: null, runs: 0, launches: 0, remixes: 0,
    rating: { average: 0, count: 0 }, comments: 0, parent: null, source: 'upload', external: null, trusted: false,
    createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
    urls: { page: `/app/${slug}`, run: '', play: '', runtime: '', bundle: '', download: '', studio: '', builder: '', remix: '' },
    ...over,
  };
}
const reply = (items: AppCardData[]) => ({ items, page: 1, perPage: 24, total: items.length, pages: 1, sort: 'trending' });

/** The page as the site draws it: the filters are read from the address. */
function Page(): React.ReactElement {
  return <DirectoryPage route={useRoute()} categories={[]} categoriesError={null} onRetryCategories={() => {}} />;
}

let container: HTMLDivElement;
let root: Root;
const box = () => container.querySelector<HTMLInputElement>('input[type="search"]')!;
const asked = () => listApps.mock.calls.map(([params]) => (params as { q: string }).q);

function type(text: string, init: InputEventInit = {}): void {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box(), text);
    box().dispatchEvent(new InputEvent('input', { bubbles: true, ...init }));
  });
}
const rest = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  window.scrollTo = vi.fn();
  listApps.mockReset();
  listApps.mockImplementation(async (params: { q?: string }) => reply([card(params.q || 'everything')]));
  window.history.replaceState({}, '', '/apps');
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(<Page />));
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the search box', () => {
  it('asks once the typing rests, and adds nothing to the history', async () => {
    const push = vi.spyOn(window.history, 'pushState');
    type('s');
    type('sn');
    await rest(SEARCH_DELAY - 1);
    expect(asked()).toEqual(['']);
    type('snake ');
    await rest(SEARCH_DELAY);
    expect(asked()).toEqual(['', 'snake']);
    expect(window.location.search).toBe('?q=snake');
    // What was typed stays as it was typed, though the address has it trimmed.
    expect(box().value).toBe('snake ');
    expect(push).not.toHaveBeenCalled();
    expect(container.querySelector('.app-card-name')?.textContent).toBe('snake');
  });

  it('asks at once for Enter, and only once', async () => {
    type('snake');
    act(() => container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(window.location.search).toBe('?q=snake');
    await rest(SEARCH_DELAY * 2);
    expect(asked()).toEqual(['', 'snake']);
  });

  it('keeps a filter pressed while a search waits', async () => {
    act(() => container.querySelector<HTMLButtonElement>('.directory-filter-button')!.click());
    type('snake');
    act(() => container.querySelector<HTMLButtonElement>('button.pill-cap')!.click());
    await rest(SEARCH_DELAY);
    expect(window.location.search).toBe('?q=snake&cap=none');
  });

  it('does not search for half a word in an input method', async () => {
    type('に', { isComposing: true });
    await rest(SEARCH_DELAY * 2);
    expect(asked()).toEqual(['']);
    act(() => box().dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'に' })));
    await rest(SEARCH_DELAY);
    expect(asked()).toEqual(['', 'に']);
  });

  it('shows the search of an address the visitor goes back to, in place of a search that was waiting', async () => {
    type('sna');
    window.history.pushState({}, '', '/apps?q=notes');
    act(() => { window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(box().value).toBe('notes');
    await rest(SEARCH_DELAY * 2);
    expect(window.location.search).toBe('?q=notes');
  });

  it('clears the search with its button and keeps focus in the box', async () => {
    type('snake');
    await rest(SEARCH_DELAY);
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Clear search"]')!.click());
    expect(window.location.search).toBe('');
    expect(document.activeElement).toBe(box());
  });

  it('reads out the count when it changes and not a word for every letter', async () => {
    await rest(0);
    const count = container.querySelector('.directory-count')!;
    expect(count.getAttribute('aria-live')).toBe('polite');
    expect(count.textContent).toBe('1 app');
    listApps.mockImplementation(() => new Promise(() => {}));
    type('snake');
    await rest(SEARCH_DELAY);
    expect(container.querySelector('.app-grid')?.getAttribute('aria-busy')).toBe('true');
    expect(count.textContent).toBe('1 app');
  });
});

describe('what a row says about where an app reaches', () => {
  const tags = (app: AppCardData) => {
    act(() => root.render(<AppCard app={app} />));
    return [...container.querySelectorAll('.app-card-badges > *')].map((tag) => tag.textContent);
  };
  it('names the exception and says nothing for an app that stays on the device', () => {
    expect(tags(card('a', { backendRuntime: 'php', capabilities: ['files'] }))).toEqual([]);
    expect(tags(card('b', { capabilities: ['net', 'files'] }))).toEqual(['uses internet']);
    expect(container.querySelector('.app-card-net')?.getAttribute('title')).toContain('You are asked before');
  });
  it('says when part of an app runs on a server', () => {
    const hosting = { mode: 'server' as const, serverHosted: true, browserSupported: false, backendUrl: null, customBackendUrl: null, withholdBackend: false, sandbox: 'zipp-safe-sandbox' as const };
    expect(tags(card('c', { hosting, capabilities: ['net'] }))).toEqual(['hosted on SoftN', 'uses internet']);
  });
});

describe('the size of a picture', () => {
  it('offers the smaller copies the directory makes of a picture, and never the whole of it', () => {
    expect(thumbSrcSet('/api/apps/snake/thumbnail?v=17')).toBe(
      [200, 320, 640, 960].map((w) => `/api/apps/snake/thumbnail.webp?v=17&w=${w} ${w}w`).join(', '),
    );
    expect(thumbSrcSet('/api/apps/snake/thumbnail')).toContain('/api/apps/snake/thumbnail.webp?w=320 320w');
    // The widths are the server's: any other is answered with the whole picture.
    const widths = /const WIDTHS = \[([\d, ]+)\]/.exec(readFileSync(resolve(__dirname, '../../softn-api/lib/http.php'), 'utf8'))![1].split(', ');
    expect([...thumbSrcSet('/api/apps/snake/thumbnail')!.matchAll(/ (\d+)w/g)].map((m) => m[1])).toEqual(widths);
    act(() => root.render(<Thumb app={card('a', { thumbnail: '/api/apps/a/thumbnail?v=1', thumbnailKind: 'image' })} />));
    const img = container.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('/api/apps/a/thumbnail?v=1');
    expect(img.getAttribute('sizes')).toBeTruthy();
  });
  it('asks for no copy of a picture from elsewhere, or of an icon', () => {
    expect(thumbSrcSet('https://example.com/api/apps/a/thumbnail')).toBeUndefined();
    expect(thumbSrcSet('data:image/png;base64,AA')).toBeUndefined();
    act(() => root.render(<Thumb app={card('a', { thumbnail: '/api/apps/a/thumbnail?v=1', thumbnailKind: 'icon' })} />));
    expect(container.querySelector('img')?.hasAttribute('srcset')).toBe(false);
  });
});
