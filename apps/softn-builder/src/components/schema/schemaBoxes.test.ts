/** @vitest-environment jsdom */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSchemaStore } from '../../stores/schemaStore';
import { SchemaDesigner } from './SchemaDesigner';

/** What the browser is to measure, and has not yet. */
let waiting: Array<() => void> = [];
let root: Root;
const measure = () => waiting.splice(0).forEach((tell) => tell());
const hidden = () => [...document.querySelectorAll<HTMLElement>('.react-flow__node')].filter((box) => box.style.visibility === 'hidden').length;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('DOMMatrixReadOnly', class { m22 = 1; });
  vi.stubGlobal('ResizeObserver', class {
    constructor(private readonly tell: (entries: unknown[]) => void) {}
    observe(target: Element) { waiting.push(() => this.tell([{ target }])); }
    unobserve() {}
    disconnect() {}
  });
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(220);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(140);
  document.body.innerHTML = '<div id="here"></div>';
  root = createRoot(document.getElementById('here')!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  waiting = [];
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps every list in the diagram when one changes in the moment another is measured', async () => {
  const store = useSchemaStore.getState();
  store.addEntity({ x: 0, y: 0 });
  store.addEntity({ x: 320, y: 0 });
  const [first] = useSchemaStore.getState().entities;
  await act(async () => root.render(createElement(SchemaDesigner)));
  await act(async () => measure());
  expect(document.querySelectorAll('.react-flow__node')).toHaveLength(2);
  expect(hidden()).toBe(0);
  // A list that changes stays where it is seen.
  await act(async () => useSchemaStore.getState().updateEntity(first.id, { name: 'customer' }));
  expect(hidden()).toBe(0);
  await act(async () => {
    measure();
    useSchemaStore.getState().updateEntity(first.id, { name: 'customers' });
  });
  await act(async () => measure());
  expect(hidden()).toBe(0);
  expect(document.querySelector('.react-flow__node')!.textContent).toContain('customers');
});
