/**
 * What the person types while the app is still answering the key before.
 *
 * The app's script runs beside the page, so the next letter goes into a field the app is about
 * to draw again, or to write in: it was lost with the field, or written over. In a browser it
 * waits for the script and goes where the answer leaves the person. These run the real mount
 * with a stand-in Worker: the test is the app, and answers each key when it says so.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountSoftNContainer, type SoftNContainerHandle } from '../src/index';
import type { ShellOp } from '../src/types';

type Told = { type: string; turnId: number; nodeId: number; eventType: string; syncChanges: unknown[][] };

class FakeWorker {
  static last: FakeWorker;
  readonly told: Told[] = [];
  private readonly listeners = new Set<(ev: unknown) => void>();
  constructor() {
    FakeWorker.last = this;
  }
  addEventListener(type: string, fn: (ev: unknown) => void): void {
    if (type === 'message') this.listeners.add(fn);
  }
  removeEventListener(_type: string, fn: (ev: unknown) => void): void {
    this.listeners.delete(fn);
  }
  postMessage(msg: Told): void {
    if (msg.type === 'event') this.told.push(msg);
    if (msg.type === 'init') queueMicrotask(() => this.emit({ type: 'ready' }));
  }
  emit(data: unknown): void {
    for (const fn of [...this.listeners]) fn({ data });
  }
  terminate(): void {}
}

const EMPTY_WASM = new WebAssembly.Module(new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]));
let handle: SoftNContainerHandle | null = null;
let next = 100;

async function open(listens = ['input']) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  handle = await mountSoftNContainer(host, {
    isolation: 'worker',
    engineWasm: { lite: EMPTY_WASM, javascript: EMPTY_WASM, typescript: EMPTY_WASM },
    permissionMode: 'deny',
    persistStorage: false,
    source: { 'index.html': '<!doctype html><html><body><div id="box"></div><script>void 0</script></body></html>' },
  });
  const app = FakeWorker.last;
  const box = Number(handle.shadowRoot.getElementById('box')!.getAttribute('data-softn-id'));
  /** The field drawn again, with what the app knows in it, the focus and the caret. */
  const redraw = (value: string, caret = value.length): ShellOp[] => {
    const id = next++;
    return [['e', id, 'input', {}], ['p', id, 'value', value], ['c', box, [id]], ['p', id, 'focus', true], ['p', id, 'selection', [caret, caret, 'none']]];
  };
  app.emit({ type: 'ops', ops: [...listens.map((type): ShellOp => ['l', type]), ...redraw('')] });
  const field = () => handle!.shadowRoot.querySelector('input')!;
  expect(handle.shadowRoot.activeElement).toBe(field());
  return {
    field,
    redraw,
    /** The events the app has not answered, oldest first, each with the text it was told. */
    waiting: () => app.told.map((ev) => ({ turnId: ev.turnId, onIt: ev.nodeId === Number(field().getAttribute('data-softn-id')), nodeId: ev.nodeId, text: ev.syncChanges.find((change) => change[0] === 'v')?.[2] })),
    answer: (ops: ShellOp[]) => app.emit({ type: 'ops', ops, turnId: app.told.shift()!.turnId, eventBits: 0 }),
    timer: (ops: ShellOp[]) => app.emit({ type: 'ops', ops }),
  };
}

/** A key as a browser does it: the field told of before, changed, and told of after. No letter: the one before is deleted. */
function key(field: HTMLInputElement, letter: string): void {
  const at = field.selectionStart!;
  field.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, composed: true }));
  if (letter) field.setRangeText(letter, at, field.selectionEnd!, 'end');
  else field.setRangeText('', at - 1, at, 'end');
  field.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }));
}
const type = (field: HTMLInputElement, text: string) => {
  for (const letter of text) key(field, letter);
};

beforeEach(() => vi.stubGlobal('Worker', FakeWorker));
afterEach(() => {
  handle?.dispose();
  handle = null;
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('typing faster than the app answers', () => {
  it('goes on in the field the app drew in place of the one typed in, and the app is told', async () => {
    const { field, redraw, waiting, answer } = await open();
    const first = field();
    type(first, 'qui');
    answer(redraw('q'));
    expect(field()).not.toBe(first);
    expect([field().value, field().selectionStart]).toEqual(['qui', 3]);
    // What was told of the field that is gone, then what the new one holds.
    expect(waiting().map(({ onIt, text }) => [onIt, text])).toEqual([[false, 'qu'], [false, 'qui'], [true, 'qui']]);
    answer([]);
    answer([]);
    type(field(), 'ck');
    answer(redraw('qui'));
    expect(field().value).toBe('quick');
  });

  it('is put where the app left the caret, and takes away what was deleted', async () => {
    const { field, redraw, answer } = await open();
    type(field(), 'ac');
    answer(redraw('a'));
    answer([]);
    answer(redraw('ac', 1));
    type(field(), 'bxy');
    key(field(), '');
    answer(redraw('abc', 2));
    expect([field().value, field().selectionStart]).toEqual(['abxc', 3]);
  });

  it('is not written over by what the app made of the letters before', async () => {
    const { field, answer } = await open();
    const el = field();
    const id = Number(el.getAttribute('data-softn-id'));
    type(el, 'ab');
    answer([['p', id, 'value', 'A']]);
    expect(el.value).toBe('Ab');
    type(el, 'c');
    answer([['p', id, 'value', 'AB']]);
    expect(el.value).toBe('ABc');
    answer([['p', id, 'value', 'ABC']]);
    expect(el.value).toBe('ABC');
    // Answered, the field is the app's to empty.
    type(el, '!');
    answer([['p', id, 'value', '']]);
    expect(el.value).toBe('');
  });

  it('keeps the caret after the last letter, where the app put it back after the one before', async () => {
    const { field, answer } = await open();
    const el = field();
    type(el, 'ab');
    answer([['p', Number(el.getAttribute('data-softn-id')), 'selection', [1, 1, 'none']]]);
    expect(el.selectionStart).toBe(2);
  });

  it('stays through what the app draws of its own, and leaves an ordinary redraw alone', async () => {
    const { field, redraw, waiting, answer, timer } = await open();
    type(field(), 'a');
    timer(redraw(''));
    expect(field().value).toBe('a');
    answer([]);
    answer(redraw('a'));
    timer(redraw('other'));
    expect(field().value).toBe('other');
    expect(waiting()).toEqual([]);
  });

  it('is not typed twice for an app that reads the field without listening to it', async () => {
    const { field, redraw, timer } = await open([]);
    type(field(), 'abc');
    timer(redraw('abc'));
    expect(field().value).toBe('abc');
  });
});
