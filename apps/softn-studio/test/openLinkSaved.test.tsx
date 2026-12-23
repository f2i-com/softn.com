/** @vitest-environment jsdom */
/**
 * A project opened from a link (`?open=`) is one the autosave hears of. The link was opened as
 * soon as the page was ready and the autosave started a render later: a bundle that arrived in
 * between, from a cache or a quick server, was never saved, and a reload lost it.
 */

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

const order: string[] = [];
vi.mock('../src/lib/projectSession', async (original) => {
  const real = await original<typeof import('../src/lib/projectSession')>();
  return {
    ...real,
    startProjectAutosave: (...args: Parameters<typeof real.startProjectAutosave>) => {
      order.push('autosave');
      return real.startProjectAutosave(...args);
    },
    openRemoteBundle: async (url: URL) => {
      order.push(`open ${url.pathname}`);
    },
  };
});

it('opens a link once the autosave is running, and only once', async () => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState({}, '', '/studio/?open=/examples/Fieldnotes.softn');
  const { default: App } = await import('../src/App');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<App />));
  for (let i = 0; i < 100 && order.length < 2; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
  expect(order).toEqual(['autosave', 'open /examples/Fieldnotes.softn']);
  expect(window.location.search).toBe('');
  act(() => root.unmount());
  container.remove();
  // It loads all of Studio, which takes seconds on a busy computer.
}, 30_000);
