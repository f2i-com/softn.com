/**
 * Where focus goes when the page changes.
 *
 * Navigation scrolled to the top and left focus on the link that was
 * clicked, which by then was gone; a screen reader was told nothing and a
 * keyboard user's next Tab started from the body. Pinned here: a change of
 * path puts focus on the new page's main content; a change of query on the
 * same page — a search, a filter, a retry — leaves focus where the visitor
 * put it, so a refresh never steals it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const listApps = vi.fn();
vi.mock('../src/lib/api', async () => {
  const actual = await vi.importActual<typeof import('../src/lib/api')>('../src/lib/api');
  return { ...actual, listApps: (...args: unknown[]) => listApps(...args), getCategories: async () => [] };
});

import App from '../src/App';
import { navigate } from '../src/lib/router';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement;
let root: Root;

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

beforeEach(() => {
  // jsdom has no layout; navigate() scrolls to the top.
  window.scrollTo = vi.fn();
  listApps.mockReset();
  listApps.mockResolvedValue({ items: [], page: 1, perPage: 24, total: 0, pages: 1, sort: 'trending' });
  localStorage.clear();
  window.history.replaceState({}, '', '/');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(<App />);
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('focus on navigation', () => {
  it('resolves a cross-page fragment after the destination renders', async () => {
    const frames: FrameRequestCallback[] = [];
    const scroll = vi.fn(() => expect(document.documentElement.dataset.whole, 'laid out before it is measured').toBe(''));
    delete document.documentElement.dataset.whole;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.push(callback); return frames.length; });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scroll;
    try {
      act(() => navigate('/apps'));
      await settle();
      expect(document.documentElement.dataset.whole).toBeUndefined();
      act(() => navigate('/#how'));
      await settle();
      act(() => frames.forEach((callback) => callback(0)));
      expect(document.activeElement?.id).toBe('how');
      expect(scroll).toHaveBeenCalledWith({ block: 'start' });
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
      vi.unstubAllGlobals();
    }
  });

  it('moves to the main content when the path changes', async () => {
    await settle();
    expect(document.activeElement).toBe(document.body);
    act(() => navigate('/apps'));
    await settle();
    const main = document.activeElement;
    expect(main?.tagName).toBe('MAIN');
    expect(main?.closest('.directory')).not.toBeNull();
  });

  // The publish page is fetched the first time it is visited, so there is no
  // main to move to when the path changes; focus goes to it once it arrives.
  it('moves to the main content of a page fetched on demand, once it has arrived', async () => {
    await settle();
    act(() => navigate('/publish'));
    await vi.waitFor(async () => {
      await settle();
      expect(document.activeElement?.tagName).toBe('MAIN');
    }, { timeout: 10_000 });
    expect(container.contains(document.activeElement)).toBe(true);
  });

  it('stays put when only the query changes on the same page', async () => {
    act(() => navigate('/apps'));
    await settle();
    const search = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    act(() => search.focus());
    expect(document.activeElement).toBe(search);

    // A filter chip is a navigation to the same path with another query,
    // which refreshes the list; the visitor's focus is not taken from them.
    act(() => container.querySelector<HTMLButtonElement>('.directory-filter-button')!.click());
    const chip = [...container.querySelectorAll<HTMLButtonElement>('button.pill-cap')][0];
    act(() => chip.focus());
    act(() => chip.click());
    await settle();
    expect(window.location.search).toContain('cap=');
    expect(listApps.mock.calls.length).toBeGreaterThan(1);
    expect(document.activeElement).toBe(chip);
  });

  it('does not take focus on the first render', async () => {
    await settle();
    expect(document.activeElement).toBe(document.body);
  });
});

describe('the skip link', () => {
  it('is the first thing Tab reaches, and takes focus past the bar to the page', async () => {
    act(() => navigate('/apps'));
    await settle();
    const first = container.querySelector('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])');
    expect(first?.classList.contains('skip-link')).toBe(true);
    expect(first?.textContent).toBe('Skip to content');
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    act(() => (first as HTMLAnchorElement).click());
    expect(document.activeElement?.tagName).toBe('MAIN');
    expect(document.activeElement?.closest('.directory')).not.toBeNull();
    // The address is left alone: the router does not go looking for #main.
    expect(window.location.hash).toBe('');
  });
});
