/** @vitest-environment jsdom */
/**
 * The code editor Agent and Builder share: a text field over the same text in
 * colour. What is pinned is that the two never disagree, that a long file
 * draws the lines on the screen and not all of them, and that it gives the
 * colours up where they would slow the typing down.
 */

import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CodeEditor, type CodeEditorProps } from '../src/CodeEditor';

let root: Root;
let host: HTMLDivElement;
const seen = vi.fn();

function Typed({ initial, ...rest }: { initial: string } & Partial<CodeEditorProps>) {
  const [value, setValue] = useState(initial);
  return <CodeEditor label="Edit a.js" language="javascript" value={value} onChange={(next) => { seen(next); setValue(next); }} {...rest} />;
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  seen.mockReset();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const field = () => host.querySelector('textarea')!;
const layer = () => host.querySelector<HTMLElement>('[data-softn-code-highlight]');
const drawn = () => [...layer()!.children].map((line) => line.textContent === '\n' ? '' : line.textContent).join('\n');
const gutter = () => host.querySelector('[data-softn-code-gutter]')?.textContent ?? '';

function type(value: string): void {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), value);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function key(init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => { field().dispatchEvent(event); });
  return event;
}

describe('the text and its colours', () => {
  it('draws what the field holds, line for line, as text and never as markup', () => {
    const source = "const a = '<b>no</b>'; // hi\n\nreturn a;";
    act(() => root.render(<Typed initial={source} />));
    expect(field().value).toBe(source);
    expect(drawn()).toBe(source);
    expect(host.querySelector('b')).toBeNull();
    expect(host.querySelector('.softn-code-keyword')?.textContent).toBe('const');
    expect(host.querySelector('.softn-code-comment')?.textContent).toBe('// hi');
    expect(gutter()).toBe('1\n2\n3');

    type(`${source}\nlet b;`);
    expect(drawn()).toBe(`${source}\nlet b;`);
    expect(gutter()).toBe('1\n2\n3\n4');
  });

  it('draws some of a long file, and holds all of it', () => {
    const source = Array.from({ length: 3000 }, (_, i) => `let v${i} = ${i};`).join('\n');
    act(() => root.render(<Typed initial={source} />));
    expect(field().value).toBe(source);
    expect(layer()!.children.length).toBeLessThan(400);
    expect(drawn().startsWith('let v0 = 0;\nlet v1 = 1;')).toBe(true);

    // Scrolled to line 2,000, the lines there are the ones drawn, at their own height.
    const scroller = host.querySelector<HTMLElement>('[data-softn-code-scroller]')!;
    Object.defineProperty(scroller, 'clientHeight', { value: 600 });
    act(() => {
      scroller.scrollTop = 1999 * 20;
      scroller.dispatchEvent(new Event('scroll'));
    });
    expect(gutter().split('\n')).toContain('2000');
    expect(gutter().split('\n')).not.toContain('1');
    expect(layer()!.children.length).toBeLessThan(160);
    const first = Number(gutter().split('\n')[0]);
    expect(layer()!.style.top).toBe(`${(first - 1) * 20}px`);
    expect(layer()!.children[0].textContent).toBe(`let v${first - 1} = ${first - 1};`);
  });

  it('shows a file written with \\r\\n without writing the field again on every draw', () => {
    act(() => root.render(<CodeEditor label="x" value={'a\r\nb\r\n'} onChange={seen} />));
    expect(field().value).toBe('a\nb\n');
    expect(gutter()).toBe('1\n2\n3');
    const write = vi.spyOn(HTMLTextAreaElement.prototype, 'value', 'set');
    act(() => root.render(<CodeEditor label="y" value={'a\r\nb\r\n'} onChange={seen} />));
    expect(write).not.toHaveBeenCalled();
  });
});

describe('the keyboard', () => {
  it('indents with Tab, takes the indent back with Shift+Tab, and lets go after Escape', () => {
    act(() => root.render(<Typed initial={'a\nb'} />));
    field().setSelectionRange(0, 0);
    expect(key({ key: 'Tab' }).defaultPrevented).toBe(true);
    expect(field().value).toBe('  a\nb');
    expect(field().selectionStart).toBe(2);
    expect(key({ key: 'Tab', shiftKey: true }).defaultPrevented).toBe(true);
    expect(field().value).toBe('a\nb');
    // Every line the selection touches.
    field().setSelectionRange(0, 3);
    key({ key: 'Tab' });
    expect(field().value).toBe('  a\n  b');

    expect(key({ key: 'Escape' }).defaultPrevented).toBe(true);
    expect(key({ key: 'Tab' }).defaultPrevented).toBe(false);
    expect(field().value).toBe('  a\n  b');
    // Escape again is for whatever is around the editor; and typing takes the release back.
    key({ key: 'Escape' });
    expect(key({ key: 'Escape' }).defaultPrevented).toBe(false);
    key({ key: 'x' });
    expect(key({ key: 'Tab' }).defaultPrevented).toBe(true);
  });

  it('begins the next line where this one begins', () => {
    act(() => root.render(<Typed initial={'  if (a) {'} />));
    field().setSelectionRange(10, 10);
    key({ key: 'Enter' });
    expect(field().value).toBe('  if (a) {\n  ');
    expect(field().selectionStart).toBe(13);
  });

  it('leaves the keys of an input method alone', () => {
    act(() => root.render(<Typed initial="  a" />));
    expect(key({ key: 'Tab', isComposing: true }).defaultPrevented).toBe(false);
    expect(key({ key: 'Enter', isComposing: true }).defaultPrevented).toBe(false);
  });

  it('says how to leave to whoever came in with Tab, and not to whoever clicked', () => {
    act(() => root.render(<Typed initial="a" />));
    const hint = document.getElementById(field().getAttribute('aria-describedby')!)!;
    expect(hint.textContent).toMatch(/Escape, then Tab/);
    expect(hint.hidden).toBe(true);
    act(() => { field().dispatchEvent(new KeyboardEvent('keyup', { key: 'Tab', bubbles: true })); });
    expect(hint.hidden).toBe(false);
    type('ab');
    expect(hint.hidden).toBe(true);
  });
});

describe('where colouring would be slow', () => {
  it('shows a very large file as an ordinary box, with its own words, and says so', () => {
    const onPlain = vi.fn();
    act(() => root.render(<Typed initial={'x'.repeat(30_000)} onPlain={onPlain} />));
    expect(onPlain).toHaveBeenLastCalledWith(true);
    expect(layer()).toBeNull();
    expect(host.querySelector('.softn-editor')!.hasAttribute('data-plain')).toBe(true);
  });

  it('gives the colours up once keys go on taking more than 8 ms, and keeps the same field', () => {
    const onPlain = vi.fn();
    act(() => root.render(<Typed initial="a" onPlain={onPlain} />));
    const box = field();
    let time = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (time += 5));
    for (let i = 0; i < 3; i++) type(`a${'b'.repeat(i + 1)}`);
    // Not for a key or two: that is the browser doing something else.
    expect(onPlain).toHaveBeenLastCalledWith(false);
    for (let i = 3; i < 9; i++) type(`a${'b'.repeat(i + 1)}`);
    expect(onPlain).toHaveBeenLastCalledWith(true);
    expect(field()).toBe(box);
    expect(field().value).toBe(`a${'b'.repeat(9)}`);
  });
});
