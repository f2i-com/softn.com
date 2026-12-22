// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Menu } from '../src/Menu';

let root: Root;
let host: HTMLElement;
let frames: FrameRequestCallback[] = [];
const frame = () => act(async () => { for (const run of frames.splice(0)) run(0); });
const down = () => act(async () => {
  document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
});

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<Menu title="Share" label="Share"><button>One</button><button>Two</button><button>Three</button></Menu>));
  host.querySelector('button')!.focus();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  frames = [];
  vi.unstubAllGlobals();
});

it('stays open while an item is pressed in Safari, which focuses what is around it', async () => {
  await down();
  await frame();
  await act(async () => { host.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); });
  expect(host.querySelectorAll('button')).toHaveLength(4);
  await act(async () => { host.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
  expect(host.querySelectorAll('button')).toHaveLength(1);
});

it('moves one item for each press, also when two come before the page is drawn again', async () => {
  await down();
  await frame();
  expect(document.activeElement?.textContent).toBe('One');
  await down();
  await down();
  await frame();
  expect(document.activeElement?.textContent).toBe('Three');
});
