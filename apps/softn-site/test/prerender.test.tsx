/**
 * The front page as the site's build writes it into index.html, and as the browser takes it over.
 *
 * React draws a page again from nothing where what is there differs from what it would have drawn: the pictures
 * blink, and what somebody had typed is gone. So the first draw may not depend on the window, the storage or the
 * day, and the notice that a page could not load must stand down once it has.
 */
import { act, StrictMode } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ideaFromHash } from '@softn/bundle-format/links';
import { fillHome } from '../../../scripts/build/prerender-home.mjs';
import App from '../src/App';
import { renderHome, SHELF_URL } from '../src/prerender';

const PAGE = '<!DOCTYPE html>\n<html lang="en">\n<head></head><body>\n<div id="root"><!--softn:ssr-->\n  <main id="boot">words</main>\n<!--/softn:ssr--></div></body></html>';

let root: Root | null = null;
const errors: unknown[] = [];

/** The page as the browser has it before the script runs. */
function arrive(): HTMLElement {
  const sent = new DOMParser().parseFromString(fillHome(PAGE, renderHome(), SHELF_URL), 'text/html');
  document.body.replaceChildren(...sent.body.childNodes);
  return document.getElementById('root')!;
}
async function takeOver(at: HTMLElement): Promise<void> {
  await act(async () => {
    root = hydrateRoot(at, <StrictMode><App /></StrictMode>, { onRecoverableError: (error) => errors.push(error) });
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // A directory that has not answered: the page is the one that was sent.
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  window.scrollTo = vi.fn();
  localStorage.clear();
  errors.length = 0;
  window.history.replaceState({}, '', '/');
  document.documentElement.dataset.theme = 'dark';
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('has the whole page in what is sent, first screen first', () => {
  arrive();
  expect(document.querySelector('h1')?.textContent?.replace(/\s+/g, ' ')).toBe('Open an app. Change it. Share it as one file.');
  expect([...document.querySelectorAll('#main > .band')].map((band) => band.id)).toEqual(['create', 'games', 'how', 'formats', 'developers', 'faq']);
  // Room for the shelf, which waits for the directory.
  expect(document.querySelectorAll('.hero-shelf .stage-skeleton .thumb')).toHaveLength(1);
  expect(document.getElementById('boot')).not.toBeNull();
});

it('is taken over as it is: nothing is drawn again, and what was typed is still there', async () => {
  const at = arrive();
  const complaints = vi.spyOn(console, 'error').mockImplementation(() => {});
  const heading = document.querySelector('h1');
  const box = document.querySelector('textarea')!;
  box.value = 'A tide table';
  await takeOver(at);
  expect(errors).toEqual([]);
  // React's development build names every difference. The mark is the one there should be.
  expect(complaints.mock.calls.map((said) => said.join(' ')).filter((said) => !/^Warning: Extra attributes from the server: %s%s id/.test(said))).toEqual([]);
  expect(document.querySelector('h1')).toBe(heading);
  expect(document.querySelector('textarea')).toBe(box);
  const start = [...document.querySelectorAll<HTMLAnchorElement>('a')].find((a) => a.textContent === 'Build it')!;
  expect(ideaFromHash(new URL(start.href).hash)?.text).toBe('A tide table');
  // A script that fails to arrive later no longer replaces the page (scripts/build/script-policy.mjs).
  expect(document.getElementById('boot')).toBeNull();
});

it('is taken over as it is in light mode too, with the switch put right in its place', async () => {
  const at = arrive();
  const complaints = vi.spyOn(console, 'error').mockImplementation(() => {});
  const bar = document.querySelector('nav[aria-label="SoftN"]');
  const theme = document.querySelector('.softn-theme-toggle');
  document.documentElement.dataset.theme = 'light';
  await takeOver(at);
  expect(errors).toEqual([]);
  expect(complaints.mock.calls.map((said) => said.join(' ')).filter((said) => !/^Warning: Extra attributes from the server: %s%s id/.test(said))).toEqual([]);
  expect(theme?.getAttribute('aria-label')).toBe('Switch to dark mode');
  // The very same ones: the bar used to be thrown away and drawn a second time.
  expect(document.querySelector('.softn-theme-toggle')).toBe(theme);
  expect(document.querySelector('nav[aria-label="SoftN"]')).toBe(bar);
});
