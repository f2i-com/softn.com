// @vitest-environment jsdom
/**
 * An HTML page on the canvas. It was grey boxes one in another, each saying
 * "Native div element. Use Preview to run its styles and behavior."; its
 * elements are drawn as themselves, and are picked, moved and typed in there.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseSource } from '../../utils/sourceParser';
import { generateSource } from '../../utils/sourceGenerator';
import { useCanvasStore } from '../../stores/canvasStore';
import { useFilesStore } from '../../stores/filesStore';
import { useHistoryStore } from '../../stores/historyStore';
import { undoCanvas } from '../../utils/canvasHistory';
import * as drawing from '../../utils/nativeDrawing';
import { isHtmlPage } from './htmlSurroundings';
import { Canvas } from './Canvas';

let root: Root | undefined;
let host: HTMLDivElement;
const canvas = () => useCanvasStore.getState();

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => setTimeout(() => act(() => run(0))) as unknown as number);
  canvas().reset();
  useFilesStore.getState().reset();
  useHistoryStore.getState().clear();
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  host.remove();
  vi.unstubAllGlobals();
});

function open(source: string): void {
  const parsed = parseSource(source);
  canvas().loadState(parsed.elements, parsed.rootId);
  root = createRoot(host);
  act(() => root!.render(React.createElement(Canvas)));
}
const page = () => host.querySelector<HTMLElement>('[data-html-page]')!;
const drawn = <T extends Element = HTMLElement>(selector: string) => page().querySelector<T>(selector)!;
const of = (find: (type: string, children: unknown) => boolean) => [...canvas().elements.values()].find((el) => find(el.componentType, el.props.children))!;
const byType = (type: string) => of((t) => t === type);
const byText = (text: string) => of((_t, words) => words === text);
const row = (id: string) => host.querySelector<HTMLElement>(`[data-canvas-element-id="${id}"]`)!;
const fire = (node: Element, event: Event) => act(() => void node.dispatchEvent(event));
const press = (node: Element, options: MouseEventInit = {}) => fire(node, new MouseEvent('click', { bubbles: true, cancelable: true, ...options }));
const key = (node: Element, name: string, options: KeyboardEventInit = {}) => fire(node, new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...options }));
const settle = () => act(() => new Promise<void>((done) => setTimeout(done, 5)));
const source = () => generateSource(canvas().elements, canvas().rootId, '');
/** Give what is drawn a place, as a browser would. */
function lay(selector: string | Element, left: number, top: number, width: number, height: number): void {
  const node = typeof selector === 'string' ? drawn(selector) : selector;
  node.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) });
}
const pointAt = (node: Element, x: number, y: number) => fire(node, new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: y }));

describe('an HTML page', () => {
  it('is drawn as itself, with nothing of the canvas among its elements', () => {
    open('<App><main class="page"><h1>Plan the day</h1><p>Words with <b>bold</b> ones.</p><ul><li>One</li><li>Two</li></ul><input placeholder="Name" /></main></App>');
    expect(drawn('main.page > h1').textContent).toBe('Plan the day');
    expect(drawn('main.page > p').textContent).toBe('Words with bold ones.');
    expect(drawn('ul > li:last-child').textContent).toBe('Two');
    expect([...drawn('main').children].map((child) => child.localName)).toEqual(['h1', 'p', 'ul', 'input']);
    expect(host.textContent).not.toMatch(/Native|Use Preview/);
  });

  it('has the look its attributes give it, and nothing that acts', () => {
    open('<App><main><a href="https://a.test/" role="tab" aria-selected="true" data-kind="x" onclick="alert(1)" @click={go()}>Prices</a><button disabled style="color: red; background: url(https://a.test/x.png)">Buy</button><img src="https://a.test/p.png" alt="Us" /><iframe src="https://a.test/"></iframe><div id="root" class={busy ? "a" : "b"}></div></main></App>');
    const link = drawn('a');
    expect(link.getAttribute('href')).toBe('#');
    expect([link.getAttribute('role'), link.getAttribute('aria-selected'), link.dataset.kind]).toEqual(['tab', 'true', 'x']);
    expect(link.hasAttribute('onclick')).toBe(false);
    const button = drawn<HTMLButtonElement>('button');
    expect([button.disabled, button.hasAttribute('data-canvas-off'), button.style.color]).toEqual([false, true, 'red']);
    expect(drawn('div.b').id).toBe('');
    expect(page().outerHTML).not.toContain('a.test');
    expect(page().querySelector('iframe')).toBeNull();
    // Tab reaches the canvas's rows and nothing the page draws.
    for (const node of page().querySelectorAll<HTMLElement>('a, button, input, [data-canvas-node]')) expect(node.tabIndex).toBe(-1);
  });

  it('draws the branch a block starts with, and another when something in it is selected', async () => {
    open('<App><main><p>Always</p>#if (ready)<h2>The page</h2><p>and its words</p>#else<p>Loading</p>#end</main></App>');
    expect(page().textContent).toBe('AlwaysThe pageand its words');
    act(() => canvas().selectElement(byText('Loading').id));
    expect(page().textContent).toBe('AlwaysLoading');
    act(() => canvas().selectElement(byText('Always').id));
    expect(page().textContent).toBe('AlwaysLoading');
    act(() => canvas().selectElement(byText('The page').id));
    expect(page().textContent).toBe('AlwaysThe pageand its words');
  });

  it('leaves a page of components as it was', () => {
    open('<App><Stack><Text>One</Text><Button>Two</Button></Stack></App>');
    expect(host.querySelector('[data-html-page], [data-html-width]')).toBeNull();
    expect(row(byType('Button').id).textContent).toContain('Two');
  });

  it('draws HTML among components as itself, on their page', () => {
    open('<App><Stack><Text>One</Text><Button>Two</Button><Card><Text>Three</Text><p>In <b>HTML</b></p></Card></Stack></App>');
    expect(host.querySelector('[data-html-width]')).toBeNull();
    expect(drawn('p').textContent).toBe('In HTML');
    press(drawn('b'));
    expect(canvas().selectedIds).toEqual([byType('b').id]);
  });

  it('stays the kind of page it is until it is mostly the other', () => {
    const page = (types: string[]) => new Map(types.map((componentType, i) => [String(i), { id: String(i), componentType, props: {}, children: [], parentId: null }]));
    const mixed = page(['App', 'p', 'Card', 'Card']);
    expect([isHtmlPage(mixed, false), isHtmlPage(mixed, true)]).toEqual([false, true]);
    expect(isHtmlPage(page(['App']), true)).toBe(false);
  });
});

describe('picking and typing', () => {
  beforeEach(() => open('<App><main><h1>Plan the day</h1><button @click={go()}>Go</button><label><input type="checkbox" /> Yes</label></main></App>'));

  it('a press picks the element, and does not press it', () => {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    fire(drawn('input'), event);
    expect(canvas().selectedIds).toEqual([byType('input').id]);
    expect(event.defaultPrevented).toBe(true);
    press(drawn('h1'), { shiftKey: true });
    expect(canvas().selectedIds).toEqual([byType('input').id, byType('h1').id]);
    expect(document.activeElement).toBe(row(byType('h1').id));
    // A press that would focus a field of the page is not let to.
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    fire(drawn('input'), down);
    fire(drawn('input'), new MouseEvent('mouseup', { bubbles: true }));
    expect(down.defaultPrevented).toBe(true);
  });

  const typed = (text: string) => {
    const field = drawn('[data-canvas-typing]');
    field.textContent = text;
    return field;
  };

  it('words are typed where they stand, as one step to undo', () => {
    fire(drawn('h1'), new MouseEvent('dblclick', { bubbles: true }));
    expect(drawn('[data-canvas-typing]').textContent).toBe('Plan the day');
    key(typed('Plan the week'), 'Enter');
    expect(drawn('h1').textContent).toBe('Plan the week');
    expect(source()).toContain('<h1>Plan the week</h1>');
    act(() => void undoCanvas());
    expect(drawn('h1').textContent).toBe('Plan the day');
    expect(useHistoryStore.getState().canUndo()).toBe(false);
  });

  it('Escape leaves them, and a letter typed is no key of the canvas', () => {
    act(() => canvas().selectElement(byType('button').id));
    fire(drawn('button'), new MouseEvent('dblclick', { bubbles: true }));
    key(drawn('[data-canvas-typing]'), 'Backspace');
    expect(byType('button')).toBeDefined();
    key(typed('Stop'), 'Escape');
    expect(drawn('button').textContent).toBe('Go');
    expect(useHistoryStore.getState().canUndo()).toBe(false);
  });

  it('the keyboard goes through the page, picks and types', () => {
    const h1 = row(byType('h1').id);
    act(() => h1.focus());
    key(h1, 'ArrowDown');
    expect(document.activeElement).toBe(row(byType('button').id));
    key(document.activeElement!, 'ArrowLeft');
    expect(document.activeElement).toBe(row(byType('main').id));
    key(document.activeElement!, 'ArrowRight');
    key(document.activeElement!, 'Enter');
    expect(canvas().selectedIds).toEqual([byType('h1').id]);
    key(document.activeElement!, 'Enter');
    expect(drawn('h1 [data-canvas-typing]')).not.toBeNull();
    // One row of the page is a stop for Tab.
    expect(host.querySelectorAll('[data-canvas-row][tabindex="0"]').length).toBe(1);
    expect(h1.getAttribute('aria-label')).toBe('h1, Plan the day');
  });

  it('Delete takes the element away, and the focus to what is beside it', async () => {
    press(drawn('button'));
    key(row(byType('button').id), 'Delete');
    await settle();
    expect(page().querySelector('button')).toBeNull();
    expect((document.activeElement as HTMLElement).dataset.canvasRow).toBe('');
  });
});

describe('dropping', () => {
  beforeEach(() => {
    open('<App><main><div class="row"><i>A</i><i>B</i><i>C</i></div><div class="empty"></div></main></App>');
    lay('main', 0, 0, 300, 200);
    lay('.row', 0, 0, 300, 50);
    [...page().querySelectorAll('i')].forEach((node, at) => lay(node, at * 100, 0, 100, 50));
    lay('.empty', 0, 100, 300, 40);
  });
  const release = (node: Element) => fire(node, new MouseEvent('mouseup', { bubbles: true }));
  const letters = () => drawn('.row').textContent;

  it('goes before or after what lies side by side by how far across it the pointer is', () => {
    act(() => canvas().setDraggedElementId(byText('C').id));
    const a = drawn('i');
    pointAt(a, 20, 45);
    expect(canvas().dropIndicator).toMatchObject({ parentId: byText('A').parentId, index: 0 });
    pointAt(a, 80, 5);
    expect(canvas().dropIndicator).toMatchObject({ index: 1 });
    release(a);
    expect(letters()).toBe('ACB');
    expect(canvas().selectedIds).toEqual([byText('C').id]);
    act(() => void undoCanvas());
    expect(letters()).toBe('ABC');
  });

  it('into an empty container, which has a size to be found by', () => {
    const empty = drawn('.empty');
    act(() => canvas().setDraggedType('Button'));
    pointAt(empty, 150, 120);
    const id = byText('A').parentId!;
    const parent = canvas().elements.get(canvas().dropIndicator!.parentId)!;
    expect([parent.props.class ?? parent.props.className, canvas().dropIndicator!.index]).toEqual(['empty', 0]);
    release(empty);
    expect(canvas().elements.get(byType('Button').parentId!)).toBe(canvas().elements.get(parent.id));
    expect(id).not.toBe(parent.id);
  });

  it('beside a container at its edge, and never into what is being moved', () => {
    act(() => canvas().setDraggedElementId(byText('A').id));
    pointAt(drawn('.empty'), 150, 102);
    expect(canvas().dropIndicator).toMatchObject({ parentId: byType('main').id, index: 1 });
    pointAt(drawn('i'), 50, 25);
    expect(canvas().dropIndicator).toBeNull();
  });
});

it('an element that cannot be drawn is said to be, and the page around it is drawn', () => {
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
  open('<App><main><h1>Here</h1><p>There</p></main></App>');
  // React refuses a style that is text; nothing a page writes gets that far, so it is put there.
  const attributes = vi.spyOn(drawing, 'drawnAttributes').mockImplementation(() => ({ style: 'color: red' }));
  act(() => canvas().updateElementProps(byType('p').id, { className: 'x' }));
  expect([drawn('h1').textContent, drawn('[data-canvas-draw-failed]').dataset.canvasNode]).toEqual(['Here', byType('p').id]);
  attributes.mockRestore();
  act(() => canvas().updateElementProps(byType('p').id, { className: 'y' }));
  expect(drawn('p.y').textContent).toBe('There');
  quiet.mockRestore();
  warned.mockRestore();
});

it('gives an empty container a size only where it has none', () => {
  open('<App><main><div class="none"></div></main></App>');
  expect(drawn('.none').getAttribute('data-canvas-empty')).toBe('block');
  const box = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 6, height: 6, right: 6, bottom: 6, x: 0, y: 0, toJSON: () => ({}) });
  act(() => canvas().updateElementProps(byType('div').id, { className: 'dot' }));
  expect(drawn('.dot').hasAttribute('data-canvas-empty')).toBe(false);
  box.mockRestore();
});
