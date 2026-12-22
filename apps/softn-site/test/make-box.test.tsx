/**
 * The front page's box and its way to Agent (the box itself: packages/@softn/brand/test/makeBox.test.tsx).
 *
 * What is typed goes to Agent in the address, where it only fills Agent's own box, so the words must arrive as they
 * were typed. The page is sent as HTML and taken over later: what was typed before that must count too.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ideaFromHash, MAX_IDEA_LENGTH } from '@softn/bundle-format/links';
import { HomeMakeBox } from '../src/components/home/HomeMakeBox';
import { STUDIO_HREF } from '../src/lib/appUrls';

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<HomeMakeBox />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const box = () => host.querySelector('textarea')!;
const start = () => [...host.querySelectorAll('a')].find((a) => a.textContent === 'Build it')!;
const sent = () => ideaFromHash(new URL(start().href).hash);
const type = (text: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(), text);
  box().dispatchEvent(new Event('input', { bubbles: true }));
});
/** Presses a link without leaving the page; says whether the browser would have followed it. */
function press(link: HTMLElement): boolean {
  let followed = false;
  const stay = (event: Event) => { followed = !event.defaultPrevented; event.preventDefault(); };
  window.addEventListener('click', stay);
  act(() => link.click());
  window.removeEventListener('click', stay);
  return followed;
}

it('takes what was typed to Agent, as it was typed', () => {
  const text = 'A list of plants & when to water them: 100% offline #garden\nwith a photo of each';
  type(text);
  expect(start().href.startsWith(new URL(STUDIO_HREF, window.location.href).href)).toBe(true);
  expect(sent()).toEqual({ text, kind: 'app' });
  expect(press(start())).toBe(true);
  // Not where a server would write it down.
  expect(new URL(start().href).search).toBe('');
  expect(box().maxLength).toBe(MAX_IDEA_LENGTH);
});

it('says which kind, and keeps the words when the kind changes', () => {
  type('A fox in a forest');
  act(() => host.querySelector<HTMLInputElement>('input[value="game"]')!.click());
  expect(sent()).toEqual({ text: 'A fox in a forest', kind: 'game' });
  act(() => host.querySelector<HTMLInputElement>('input[value="app"]')!.click());
  expect(sent()).toEqual({ text: 'A fox in a forest', kind: 'app' });
});

it('says what building needs before it is pressed', () => {
  expect(host.querySelector('.softn-make')!.lastElementChild!.textContent).toBe('Building it needs an AI key of your own, or an AI model on your computer.');
});

it('counts what the browser put back in the box on the way back to the page', () => {
  box().value = 'A tide table';
  host.querySelector<HTMLInputElement>('input[value="game"]')!.checked = true;
  act(() => { window.dispatchEvent(new Event('pageshow')); });
  expect(sent()).toEqual({ text: 'A tide table', kind: 'game' });
});
