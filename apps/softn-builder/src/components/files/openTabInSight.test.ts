// @vitest-environment jsdom
/**
 * The open file's tab is in sight. A web project opens with the page and the
 * app's code in tabs, the code in front: at 320 pixels the strip held the
 * first and a sliver of the one that was open.
 */

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useFilesStore } from '../../stores/filesStore';
import { startBlankProject } from '../../utils/newProject';
import { FileTabs } from './FileTabs';

const STRIP = 150;
const TAB = 120;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  startBlankProject();
  // Tabs of one width side by side, in a strip that shows one and a part of the next.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.getAttribute('role') !== 'tab') return new DOMRect(0, 0, STRIP, 36);
    const strip = this.parentElement!;
    return new DOMRect([...strip.children].indexOf(this) * TAB - strip.scrollLeft, 0, TAB, 36);
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

it('is brought into the strip, and no further than it has to be', () => {
  act(() => root.render(React.createElement(FileTabs)));
  const { nodes, openFile } = useFilesStore.getState();
  const files = [...nodes.values()].filter((node) => node.type === 'file');
  expect(files.length).toBeGreaterThan(2);
  for (const file of files) act(() => openFile(file.id));
  const strip = host.querySelector('[role="tablist"]')!;
  const tabs = [...strip.querySelectorAll('[role="tab"]')];
  expect(tabs.at(-1)!.getAttribute('aria-selected')).toBe('true');
  expect(strip.scrollLeft).toBe(tabs.length * TAB - STRIP);

  act(() => useFilesStore.getState().setActiveFile(tabs[0].getAttribute('data-tab-file')!));
  expect(strip.scrollLeft).toBe(0);
});
