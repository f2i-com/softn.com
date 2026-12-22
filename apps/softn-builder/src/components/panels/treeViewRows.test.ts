// @vitest-environment jsdom
/**
 * A press on one row of the hierarchy draws that row and the one selected
 * before it. Every row read the whole store, so each selection, and each
 * change to one element, drew them all.
 */

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useCanvasStore } from '../../stores/canvasStore';
import { TreeView } from './TreeView';

/** The rows drawn, by what each is called. */
const drawn = vi.hoisted(() => [] as string[]);
vi.mock('../../utils/blocks', async (original) => {
  const actual = await original<typeof import('../../utils/blocks')>();
  return {
    ...actual,
    elementLabel: (element: Parameters<typeof actual.elementLabel>[0]) => {
      drawn.push(element.id);
      return actual.elementLabel(element);
    },
  };
});

let host: HTMLDivElement;
let root: Root;
const canvas = () => useCanvasStore.getState();
const rows = (change: () => void): Set<string> => {
  drawn.length = 0;
  act(change);
  return new Set(drawn);
};

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  canvas().reset();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it('draws only the rows that changed', () => {
  const stack = canvas().addElement('Stack', canvas().rootId);
  const texts = Array.from({ length: 40 }, () => canvas().addElement('Text', stack));
  act(() => canvas().selectElement(texts[0]));
  expect(rows(() => root.render(React.createElement(TreeView))).size).toBe(42);

  expect(rows(() => canvas().selectElement(texts[7]))).toEqual(new Set([texts[0], texts[7]]));
  expect(host.querySelector(`[data-hierarchy-row="${texts[7]}"]`)!.getAttribute('aria-selected')).toBe('true');

  // One element's words: its row, and no other.
  expect(rows(() => canvas().updateElementProps(texts[3], { children: 'Hello' }))).toEqual(new Set([texts[3]]));
  // One element fewer: its row is gone, and its neighbours are as they were.
  expect([...rows(() => canvas().deleteElement(texts[20]))].filter((id) => id !== stack)).toEqual([]);
  expect(host.querySelectorAll('[data-hierarchy-row]')).toHaveLength(41);
});
