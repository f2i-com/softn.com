// @vitest-environment jsdom
/**
 * The page's head asks the directory for what the page will ask for (scripts/build/page-preloads.mjs). A browser gives
 * the page that answer only if the two addresses are the same to the letter; otherwise it is fetched twice.
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { DIRECTORY_FIRST, preloadScript } from '../../../scripts/build/page-preloads.mjs';
import App from '../src/App';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function requestsOf(address: string): Promise<string[]> {
  const asked = vi.fn((_input: unknown, _init?: RequestInit) => new Promise<Response>(() => {}));
  vi.stubGlobal('fetch', asked);
  window.scrollTo = vi.fn();
  window.history.replaceState({}, '', address);
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<App />));
  await act(async () => { await vi.dynamicImportSettled(); });
  act(() => root.unmount());
  return asked.mock.calls.map(([input]) => String(input));
}

/** What the head's script asks for at the address the window is at. */
function early(): string[] {
  document.head.replaceChildren();
  new Function(preloadScript({ app: [], publish: [], runtimes: [] }))();
  return [...document.head.querySelectorAll<HTMLLinkElement>('link[rel=preload]')].filter((link) => link.as === 'fetch').map((link) => link.getAttribute('href')!);
}

it.each([
  ['/apps', DIRECTORY_FIRST],
  ['/app/tide-table', '/api/apps/tide-table'],
])('%s is given what its head asked for', async (address, wanted) => {
  const asked = await requestsOf(address);
  expect(early()).toEqual([wanted]);
  expect(asked).toContain(wanted);
});
