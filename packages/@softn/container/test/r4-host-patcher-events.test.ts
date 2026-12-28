/**
 * Round 4: what the page tells the app's script of an event the person made.
 *
 * - A touch event's points (`touches`, `targetTouches`, `changedTouches`) were never told:
 *   a touch event has no `clientX` of its own, so the app's handler got none of them and
 *   `e.touches[0].clientX` threw in every touch handler.
 * - `movementX`/`movementY` (a drag's or a pointer-locked look's deltas) and a key's
 *   `keyCode`/`which`/`charCode`/`location` were never told either: code that reads them got
 *   `undefined`.
 * - A radio button the person picked told the app's document only that it was now checked: the
 *   one of its group that had been checked stayed checked there, so `:checked`, the group's
 *   value and a FormData of the form read both.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { ContainerArchive } from '../src/archive';
import { HostDomPatcher } from '../src/dom-patcher';
import type { ShellOp } from '../src/types';

interface Heard {
  nodeId: number;
  type: string;
  props: Record<string, unknown>;
  sync: unknown[];
  answered?: (eventBits: number) => void;
}

async function patcher() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const page = host.attachShadow({ mode: 'open' });
  const docRootEl = document.createElement('div');
  const headEl = document.createElement('div');
  const viewportEl = document.createElement('div');
  docRootEl.append(headEl, viewportEl);
  page.appendChild(docRootEl);
  const archive = await ContainerArchive.open({ 'index.html': '<!doctype html><p>x</p>' });
  const heard: Heard[] = [];
  const synced: unknown[][] = [];
  const sent: string[] = [];
  const made = new HostDomPatcher({
    viewportEl,
    docRootEl,
    headEl,
    archive,
    entryPath: 'index.html',
    permissions: {},
    netGranted: false,
    callbacks: {
      onEvent: (nodeId, type, props, sync, answered) => heard.push({ nodeId, type, props, sync, answered }),
      onSync: (changes) => synced.push(changes),
      onFormSubmit: (req) => sent.push(req.encoded),
    },
  });
  made.nodes.set(0, docRootEl);
  made.nodes.set(1, viewportEl);
  return { made, viewportEl, docRootEl, archive, heard, synced, sent };
}

/** A touch point as a browser's Touch reads. */
function point(identifier: number, clientX: number, clientY: number, target: EventTarget) {
  return { identifier, clientX, clientY, pageX: clientX, pageY: clientY, screenX: clientX + 500, screenY: clientY + 300, radiusX: 4, radiusY: 5, rotationAngle: 0, force: 0.5, target };
}

/** A list of touch points, as a TouchList reads: by index, `length` and `item()`. */
function touchList(points: ReturnType<typeof point>[]) {
  const list: Record<string, unknown> = { length: points.length, item: (i: number) => points[i] ?? null };
  points.forEach((p, i) => (list[i] = p));
  return list;
}

function touchEvent(type: string, touches: ReturnType<typeof point>[], changed: ReturnType<typeof point>[]): Event {
  const e = new TouchEvent(type, { bubbles: true, cancelable: true, composed: true });
  Object.defineProperty(e, 'touches', { value: touchList(touches) });
  Object.defineProperty(e, 'targetTouches', { value: touchList(touches) });
  Object.defineProperty(e, 'changedTouches', { value: touchList(changed) });
  return e;
}

describe('what the page tells the app of an event (round 4)', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('tells a touch event’s points, from the corner of the app’s box', async () => {
    const { made, viewportEl, docRootEl, archive, heard } = await patcher();
    made.applyOps([['e', 10, 'div', { id: 'pad' }], ['c', 1, [10]], ['l', 'touchstart'], ['l', 'touchend']] as ShellOp[]);
    const pad = viewportEl.querySelector('#pad')!;
    // The app's box is 40 by 25 from the window's corner.
    docRootEl.getBoundingClientRect = () => ({ left: 40, top: 25, right: 440, bottom: 325, width: 400, height: 300, x: 40, y: 25, toJSON: () => ({}) });
    const first = point(7, 140, 125, pad);
    pad.dispatchEvent(touchEvent('touchstart', [first], [first]));
    const second = point(8, 60, 45, pad);
    pad.dispatchEvent(touchEvent('touchend', [first], [second]));
    expect(heard.map((h) => h.type)).toEqual(['touchstart', 'touchend']);
    const start = heard[0].props as { touches: Array<Record<string, number>>; changedTouches: Array<Record<string, number>>; targetTouches: unknown[] };
    expect(heard[0].nodeId).toBe(10);
    expect(start.touches).toHaveLength(1);
    expect(start.touches[0]).toMatchObject({ identifier: 7, clientX: 100, clientY: 100, pageX: 100, pageY: 100, radiusX: 4, radiusY: 5, force: 0.5 });
    // A swipe is read from screenX: told from the box's corner too, as clientX is (the box is
    // the app's screen; where the page is on the person's screen is not the app's to know).
    expect(start.touches[0].screenX).toBe(100);
    expect(start.changedTouches[0].identifier).toBe(7);
    expect(start.targetTouches).toHaveLength(1);
    const end = heard[1].props as { touches: unknown[]; changedTouches: Array<Record<string, number>> };
    expect(end.changedTouches[0]).toMatchObject({ identifier: 8, clientX: 20, clientY: 20 });
    // What crosses to the app's Worker is data, never the page's own elements.
    expect(() => structuredClone(heard.map((h) => h.props))).not.toThrow();
    made.dispose();
    archive.dispose();
  });

  it('leaves native scrolling alone outside a drag surface and after removing its class', async () => {
    const { made, viewportEl, archive } = await patcher();
    made.applyOps([
      ['e', 10, 'div', { class: 'softn-drag-surface' }],
      ['e', 11, 'span', {}], ['c', 10, [11]], ['c', 1, [10]],
    ] as ShellOp[]);
    const label = viewportEl.querySelector('span')!;
    const scroll = (target: Element) => target.dispatchEvent(new Event('touchmove', { bubbles: true, cancelable: true }));
    expect(scroll(label)).toBe(false);
    expect(scroll(viewportEl)).toBe(true);
    made.applyOps([['a', 10, 'class', 'disabled']] as ShellOp[]);
    expect(scroll(label)).toBe(true);
    made.dispose();
    archive.dispose();
  });

  it('reports drag rectangles from the app origin and measures sortable row stride on pointerdown', async () => {
    const { made, viewportEl, docRootEl, archive, heard } = await patcher();
    made.applyOps([
      ['e', 10, 'div', { class: 'softn-sortable' }],
      ['e', 11, 'div', { class: 'softn-sortable-item' }],
      ['e', 12, 'span', { class: 'softn-drag-handle' }],
      ['e', 13, 'div', { class: 'softn-sortable-item' }],
      ['e', 14, 'span', { class: 'softn-drag-handle' }],
      ['c', 11, [12]], ['c', 13, [14]], ['c', 10, [11, 13]], ['c', 1, [10]],
      ['l', 'pointerdown'], ['l', 'pointerup'],
    ] as ShellOp[]);
    // The app has scrolled. Only pageY includes that scroll, and the row
    // stride includes the 8px gap whether measured forward or backward.
    docRootEl.getBoundingClientRect = () => new DOMRect(40, 25, 400, 300);
    docRootEl.scrollTop = 145;
    const list = viewportEl.querySelector('.softn-sortable')!;
    list.getBoundingClientRect = () => new DOMRect(70, 95, 320, 132);
    const rows = list.querySelectorAll('.softn-sortable-item');
    rows.forEach((row, i) => { row.getBoundingClientRect = () => new DOMRect(80, 105 + i * 60, 300, 52); });
    rows.forEach((row, i) => {
      const handle = row.querySelector('.softn-drag-handle')!;
      for (const type of ['pointerdown', 'pointerup']) {
        const event = new MouseEvent(type, { bubbles: true, composed: true, clientX: 90, clientY: 120 + i * 60 });
        Object.assign(event, { pointerId: 7, pointerType: 'touch', isPrimary: true });
        handle.dispatchEvent(event);
      }
      expect(heard[2 * i]).toMatchObject({
        nodeId: 12 + i * 2, type: 'pointerdown',
        props: {
          clientX: 50, clientY: 95 + i * 60, pageY: 240 + i * 60,
          dragRect: { left: 40, top: 80 + i * 60, width: 300, height: 52 },
          parentRect: { left: 30, top: 70, width: 320, height: 132 },
          itemHeight: 52, itemStride: 60,
        },
      });
      expect(heard[2 * i + 1].props).not.toHaveProperty('itemStride');
    });
    made.dispose();
    archive.dispose();
  });

  it('tells a move’s movementX/movementY and a key’s keyCode, which, charCode and location', async () => {
    const { made, viewportEl, archive, heard } = await patcher();
    made.applyOps([['e', 10, 'div', { id: 'pad' }], ['c', 1, [10]], ['l', 'mousemove'], ['l', 'keydown']] as ShellOp[]);
    const pad = viewportEl.querySelector('#pad')!;
    const move = new MouseEvent('mousemove', { bubbles: true, composed: true, clientX: 5, clientY: 6 });
    Object.defineProperty(move, 'movementX', { value: 3 });
    Object.defineProperty(move, 'movementY', { value: -4 });
    pad.dispatchEvent(move);
    pad.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, composed: true, key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37, which: 37, location: 0 } as KeyboardEventInit));
    expect(heard.map((h) => h.type)).toEqual(['mousemove', 'keydown']);
    expect(heard[0].props).toMatchObject({ movementX: 3, movementY: -4 });
    expect(heard[1].props).toMatchObject({ key: 'ArrowLeft', keyCode: 37, which: 37, charCode: 0, location: 0 });
    made.dispose();
    archive.dispose();
  });

  it('tells offsetX/offsetY from the target’s padding edge, as a browser does, on a move and on a click', async () => {
    // A drawing on a canvas with a border: the point drawn was the border's width off the pointer.
    const { made, viewportEl, archive, heard } = await patcher();
    made.applyOps([['e', 10, 'canvas', { width: '100', height: '100' }], ['c', 1, [10]], ['l', 'mousemove'], ['l', 'mousedown']] as ShellOp[]);
    const canvas = viewportEl.querySelector('canvas')!;
    // 3px of border; the canvas's box at 40 by 30 from the window's corner.
    Object.defineProperty(canvas, 'clientLeft', { configurable: true, value: 3 });
    Object.defineProperty(canvas, 'clientTop', { configurable: true, value: 3 });
    canvas.getBoundingClientRect = () => ({ left: 40, top: 30, right: 146, bottom: 136, width: 106, height: 106, x: 40, y: 30, toJSON: () => ({}) });
    for (const type of ['mousemove', 'mousedown']) {
      const e = new MouseEvent(type, { bubbles: true, composed: true, clientX: 50, clientY: 45 });
      // What a browser says: from the padding edge, inside the border.
      Object.defineProperty(e, 'offsetX', { value: 7 });
      Object.defineProperty(e, 'offsetY', { value: 12 });
      canvas.dispatchEvent(e);
    }
    expect(heard.map((h) => [h.type, h.props.offsetX, h.props.offsetY])).toEqual([
      ['mousemove', 7, 12],
      ['mousedown', 7, 12],
    ]);
    made.dispose();
    archive.dispose();
  });

  it('scrolls to the place a link names only once the app’s script has not cancelled its click', async () => {
    // `<a href="#">` is how much code makes a button (`onclick` cancels it): each click on one
    // scrolled the app's page to its top before its script had heard of the click.
    const { made, viewportEl, docRootEl, archive, heard } = await patcher();
    made.applyOps([['e', 10, 'a', { href: '#' }], ['x', 11, 'Load more'], ['c', 10, [11]], ['c', 1, [10]], ['l', 'click']] as ShellOp[]);
    let top = 500;
    Object.defineProperty(docRootEl, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => (top = v) });
    Object.defineProperty(docRootEl, 'scrollHeight', { configurable: true, value: 2000 });
    Object.defineProperty(docRootEl, 'clientHeight', { configurable: true, value: 500 });
    const box = (y: number, h: number) => ({ left: 0, top: y, right: 400, bottom: y + h, width: 400, height: h, x: 0, y, toJSON: () => ({}) });
    docRootEl.getBoundingClientRect = () => box(0, 500);
    viewportEl.getBoundingClientRect = () => box(-top, 2000);
    const link = viewportEl.querySelector('a')!;
    const click = () => link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true }));
    expect(click()).toBe(false);
    // Not before the script has answered, nor when it cancelled the click.
    expect(top).toBe(500);
    expect(heard).toHaveLength(1);
    heard[0].answered?.(1);
    expect(top).toBe(500);
    // Not cancelled: to the top of the page, as a browser goes.
    click();
    heard[1].answered?.(0);
    expect(top).toBe(0);
    made.dispose();
    archive.dispose();
  });

  it('tells a form’s submit before what the person did after pressing its button, and keeps no form that is gone', async () => {
    const { made, viewportEl, archive, heard, sent } = await patcher();
    made.applyOps([
      ['e', 10, 'form', { id: 'f' }],
      ['e', 11, 'input', { id: 'field', name: 'a', value: 'x' }],
      ['e', 12, 'button', { id: 'save' }],
      ['e', 13, 'button', { id: 'next', type: 'button' }],
      ['c', 10, [11, 12]],
      ['c', 1, [10, 13]],
      ...['click', 'submit', 'keydown', 'pointermove'].map((type) => ['l', type]),
    ] as ShellOp[]);
    const on = (id: string) => viewportEl.querySelector<HTMLElement>(id)!;
    const told = () => heard.map((h) => `${h.type} ${h.nodeId}`);
    const move = (x: number) => on('#next').dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x }));

    // Pressed one after the other while the app is busy: a browser would have sent the form in between.
    on('#save').click();
    move(1);
    move(2);
    on('#next').click();
    expect(told()).toEqual(['click 12']);
    heard[0].answered!(0);
    expect(told()).toEqual(['click 12', 'submit 10', 'pointermove 13', 'pointermove 13', 'click 13']);
    expect(heard.slice(2, 4).map((h) => h.props.clientX)).toEqual([1, 2]);
    // The app cancels it, and the page goes nowhere.
    heard[1].answered!(1);
    expect(sent).toEqual([]);

    // A press the app cancels sends nothing, and what waited goes on.
    heard.length = 0;
    on('#save').click();
    on('#next').click();
    heard[0].answered!(1);
    expect(told()).toEqual(['click 12', 'click 13']);

    // Enter presses the button: what follows waits for the key, the press and the form.
    heard.length = 0;
    on('#field').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    on('#next').click();
    on('#save').click();
    on('#next').click();
    heard[0].answered!(0);
    expect(told()).toEqual(['keydown 11', 'click 12']);
    heard[1].answered!(0);
    expect(told()).toEqual(['keydown 11', 'click 12', 'submit 10', 'click 13', 'click 12']);
    heard[4].answered!(0);
    expect(told().slice(5)).toEqual(['submit 10', 'click 13']);

    // Taken off the page while the app heard of the submit, it is sent nowhere, as in a browser.
    made.applyOps([['c', 1, [13]]] as ShellOp[]);
    heard[5].answered!(0);
    expect(sent).toEqual([]);
    made.applyOps([['c', 1, [10, 13]]] as ShellOp[]);
    heard[2].answered!(0);
    expect(sent).toEqual(['a=x']);
    made.dispose();
    archive.dispose();
  });

  it('keeps the browser’s menu shut over an app that hears right clicks, but where a person needs it', async () => {
    const { made, viewportEl, archive, heard } = await patcher();
    made.applyOps([
      ['e', 10, 'canvas', {}], ['e', 11, 'p', {}], ['x', 12, 'A word'], ['c', 11, [12]], ['e', 13, 'input', {}],
      ['e', 14, 'a', { href: '#x' }], ['e', 15, 'b', {}], ['c', 14, [15]], ['c', 1, [10, 11, 13, 14]],
    ] as ShellOp[]);
    const [canvas, words, field, link] = Array.from(viewportEl.children) as HTMLElement[];
    /** Whether the browser's menu opens. */
    const menu = (el: Element) => el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, composed: true, button: 2 }));
    // An app that does nothing with right clicks leaves them to the browser.
    expect([canvas, words, field, link].map(menu)).toEqual([true, true, true, true]);
    made.applyOps([['l', 'contextmenu']] as ShellOp[]);
    expect([canvas, words, field, link.firstElementChild!].map(menu)).toEqual([false, false, true, true]);
    expect(heard.map((one) => one.type)).toEqual(Array(4).fill('contextmenu'));
    // What the app says of each: its own menu on the canvas and the field, none on the words.
    heard.splice(0).forEach((one, i) => one.answered?.(i === 0 || i === 2 ? 1 : 0));
    expect([canvas, words, field].map(menu)).toEqual([false, true, false]);
    heard.splice(0).forEach((one) => one.answered?.(0));
    expect([canvas, words, field].map(menu)).toEqual([true, true, true]);
    made.dispose();
    archive.dispose();
  });

  it('gives the right click back to the browser once the app has shown that it only listens', async () => {
    // React listens for every event there is on its root.
    const { made, viewportEl, archive, heard } = await patcher();
    made.applyOps([['e', 10, 'p', {}], ['e', 11, 'input', {}], ['e', 12, 'p', {}], ['e', 13, 'p', {}], ['c', 1, [10, 11, 12, 13]], ['l', 'contextmenu']] as ShellOp[]);
    const [first, field, second, third] = Array.from(viewportEl.children);
    const menu = (el: Element) => el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, composed: true, button: 2 }));
    expect(menu(field)).toBe(true);
    heard.pop()!.answered?.(0);
    // A field says nothing of the rest: an app with a menu of its own leaves those alone.
    expect(menu(first)).toBe(false);
    heard.pop()!.answered?.(0);
    expect(menu(second)).toBe(true);
    // It does have one after all: from here on it has the first of them on every element.
    heard.pop()!.answered?.(1);
    expect(menu(third)).toBe(false);
    heard.pop()!.answered?.(0);
    expect([menu(third), menu(second)]).toEqual([true, false]);
    made.dispose();
    archive.dispose();
  });

  it('leaves the browser’s menu to text the person has marked, to copy it', async () => {
    const { made, viewportEl, docRootEl, archive } = await patcher();
    made.applyOps([['e', 11, 'p', {}], ['x', 12, 'A word'], ['c', 11, [12]], ['c', 1, [11]], ['l', 'contextmenu']] as ShellOp[]);
    let marked = 'word';
    (docRootEl.getRootNode() as unknown as { getSelection: () => unknown }).getSelection = () => ({ isCollapsed: !marked, toString: () => marked });
    const menu = () => viewportEl.firstElementChild!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, composed: true, button: 2 }));
    expect(menu()).toBe(true);
    marked = '';
    expect(menu()).toBe(false);
    made.dispose();
    archive.dispose();
  });

  it('tells the app’s document a <details> the person opened or closed, with the toggle and without it', async () => {
    // The page opens a <details> by itself when its summary is clicked, and its document never
    // heard: `details.open` read false in the toggle the click made, and a React
    // `<details open={open} onToggle={(e) => setOpen(e.target.open)}>` closed it at once.
    const { made, viewportEl, archive, heard, synced } = await patcher();
    made.applyOps([['e', 10, 'details', {}], ['e', 11, 'summary', {}], ['x', 12, 'More'], ['c', 11, [12]], ['c', 10, [11]], ['c', 1, [10]]] as ShellOp[]);
    const details = viewportEl.querySelector('details')!;
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    expect(synced.flat()).toContainEqual(['A', 10, 'open', '']);
    made.applyOps([['l', 'toggle']] as ShellOp[]);
    details.open = false;
    const toggle = new Event('toggle');
    Object.defineProperty(toggle, 'newState', { value: 'closed' });
    Object.defineProperty(toggle, 'oldState', { value: 'open' });
    details.dispatchEvent(toggle);
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatchObject({ nodeId: 10, type: 'toggle', props: { newState: 'closed', oldState: 'open' } });
    expect(heard[0].sync).toContainEqual(['A', 10, 'open', null]);
    made.dispose();
    archive.dispose();
  });

  it('tells the app’s document the fields a form’s reset put back', async () => {
    // A reset button puts a form's fields back as its markup has them, and says nothing of
    // them: the app's document kept what the person had typed and ticked.
    const { made, viewportEl, archive, synced } = await patcher();
    made.applyOps([
      ['e', 10, 'form', {}],
      ['e', 11, 'input', { type: 'text', value: 'start' }],
      ['e', 12, 'input', { type: 'checkbox' }],
      ['e', 13, 'button', { type: 'reset' }],
      ['c', 10, [11, 12, 13]],
      ['c', 1, [10]],
    ] as ShellOp[]);
    const form = viewportEl.querySelector('form')!;
    const [text, box] = Array.from(form.querySelectorAll('input'));
    text.value = 'typed';
    box.checked = true;
    form.reset();
    expect(text.value).toBe('start');
    await new Promise((resolve) => setTimeout(resolve, 10));
    const told = synced.flat();
    expect(told).toContainEqual(['v', 11, 'start']);
    expect(told).toContainEqual(['k', 12, false]);
    made.dispose();
    archive.dispose();
  });

  it('sends a field’s text with what can change it, not with every move of the pointer over it', async () => {
    // A move, a wheel or a scroll changes no field: the text of a large textarea under the
    // pointer was read and sent to the app's Worker with each one.
    const { made, viewportEl, archive, heard } = await patcher();
    made.applyOps([['e', 10, 'textarea', {}], ['c', 1, [10]], ['l', 'mousemove'], ['l', 'pointermove'], ['l', 'wheel'], ['l', 'keydown']] as ShellOp[]);
    const area = viewportEl.querySelector('textarea')!;
    area.value = 'x'.repeat(1_000_000);
    area.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, composed: true }));
    area.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, composed: true }));
    area.dispatchEvent(new WheelEvent('wheel', { bubbles: true, composed: true, deltaY: 5 }));
    area.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, composed: true, key: 'a' }));
    expect(heard.map((h) => h.type)).toEqual(['mousemove', 'pointermove', 'wheel', 'keydown']);
    const sent = heard.map((h) => JSON.stringify(h.sync).length);
    expect(sent[0]).toBeLessThan(100);
    expect(sent[1]).toBeLessThan(100);
    expect(sent[2]).toBeLessThan(100);
    // A key may change it: what it holds goes with the key, as before.
    expect(heard[3].sync).toContainEqual(['v', 10, area.value]);
    made.dispose();
    archive.dispose();
  });

  it('tells the app’s document that the radio a picked one took over from is no longer checked', async () => {
    const { made, viewportEl, archive, heard, synced } = await patcher();
    made.applyOps([
      ['e', 10, 'form', {}],
      ['e', 11, 'input', { type: 'radio', name: 'size', value: 's', checked: '' }],
      ['e', 12, 'input', { type: 'radio', name: 'size', value: 'm' }],
      ['e', 13, 'input', { type: 'radio', name: 'size', value: 'l' }],
      // Another group, and a radio of the same name outside the form: neither is the group's.
      ['e', 14, 'input', { type: 'radio', name: 'colour', value: 'red', checked: '' }],
      ['e', 15, 'input', { type: 'radio', name: 'size', value: 'xl', checked: '' }],
      ['c', 10, [11, 12, 13, 14]],
      ['c', 1, [10, 15]],
    ] as ShellOp[]);
    const radios = Array.from(viewportEl.querySelectorAll('input')) as HTMLInputElement[];
    // The person picks "m": the page ticks it and unticks "s", and says change.
    radios[1].checked = true;
    radios[1].dispatchEvent(new Event('change', { bubbles: true }));
    expect(radios[0].checked).toBe(false);
    // No script listens for change: the field's state goes as a sync of its own.
    const told = synced.flat() as Array<[string, number, unknown]>;
    expect(told).toContainEqual(['k', 12, true]);
    expect(told).toContainEqual(['k', 11, false]);
    // Only the radios of its own group: not another group's, nor one of the same name outside its form.
    expect(told.some((c) => c[1] === 14 || c[1] === 15)).toBe(false);

    // With a script listening for change, the same goes with the event.
    made.applyOps([['l', 'change']] as ShellOp[]);
    radios[2].checked = true;
    radios[2].dispatchEvent(new Event('change', { bubbles: true }));
    const change = heard.find((h) => h.type === 'change')!;
    expect(change.nodeId).toBe(13);
    expect(change.sync).toContainEqual(['k', 13, true]);
    expect(change.sync).toContainEqual(['k', 12, false]);
    expect(change.sync).toContainEqual(['k', 11, false]);
    made.dispose();
    archive.dispose();
  });
});
