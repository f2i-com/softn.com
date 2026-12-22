/**
 * @vitest-environment jsdom
 *
 * Home with a saved app, as it arrives. The library is read from the
 * browser's database after the first drawing, and "Try an example", which is
 * for somebody with nothing saved, was drawn until then: everything under it
 * jumped up when it went.
 */

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

vi.mock('idb', () => import('./helpers/fakeIdb'));
// A real library is read from disk, and answers after the shelves could have been drawn.
vi.mock('../src/lib/appCache', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/appCache')>();
  return { ...real, getCachedApps: () => new Promise((resolve) => setTimeout(resolve, 150)).then(real.getCachedApps) };
});

import { resetFakeIdb } from './helpers/fakeIdb';
import App from '../src/App';
import { cacheApp, resetAppCacheAvailability } from '../src/lib/appCache';

let container: HTMLElement;
let root: Root;

beforeEach(async () => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  resetFakeIdb();
  resetAppCacheAvailability();
  for (const method of ['error', 'log', 'warn'] as const) vi.spyOn(console, method).mockImplementation(() => {});
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('no directory here'); }));
  // Loaded before Home is drawn, as they are once the service worker has them.
  await Promise.all([import('../src/components/StarterShelf'), import('../src/components/DirectoryShelf')]);
  window.history.replaceState({}, '', '/');
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function arrive(until: string): Promise<boolean> {
  let startersDrawn = false;
  const seen = new MutationObserver(() => { startersDrawn ||= Boolean(container.querySelector('.softn-starter')); });
  seen.observe(container, { childList: true, subtree: true });
  act(() => root.render(<App />));
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
    expect(container.querySelector(until)).not.toBeNull();
  }, { timeout: 8000 });
  seen.disconnect();
  return startersDrawn;
}

it('does not draw the examples for somebody new before it knows that nothing is saved', async () => {
  await cacheApp(new Uint8Array([1, 2, 3]), { name: 'Tides', version: '1.0.0' });
  expect(await arrive('.softn-explore')).toBe(false);
  expect(container.querySelector('.softn-launcher-card-name')?.textContent).toBe('Tides');
});

it('draws them when nothing is', async () => {
  expect(await arrive('.softn-explore')).toBe(true);
});
