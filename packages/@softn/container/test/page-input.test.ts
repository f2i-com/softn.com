/**
 * When an app may hold the person's mouse and read their gamepads, as the page decides it
 * (page-input.ts, page-gamepads.ts, person-asked.ts): neither is asked about, so each rule here
 * is what stands in place of a question.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContainerArchive } from '../src/archive';
import { renderConsentBar } from '../src/consent-bar';
import { HostDomPatcher } from '../src/dom-patcher';
import { asking } from '../src/person-asked';
import { AppPlace } from '../src/person-in-app';
import type { ShellOp } from '../src/types';
import { pad, settle, useGamepads, useMouseCapture, view, windowFocus } from './fake-input';

interface Heard { type: string; props: Record<string, unknown>; answered?: (bits: number) => void }

/** An app on the page: its own element, its page in closed roots, a canvas (id 10) and a field (id 11). */
async function app(at: Element | ShadowRoot = document.body, more: { attended?: boolean; place?: AppPlace } = {}) {
  const appEl = document.createElement('div');
  at.append(appEl);
  const boxEl = document.createElement('div');
  appEl.attachShadow({ mode: 'open' }).append(boxEl);
  const docRootEl = document.createElement('div');
  const root = boxEl.attachShadow({ mode: 'closed' });
  root.append(docRootEl);
  const viewportEl = document.createElement('div');
  docRootEl.append(viewportEl);
  const heard: Heard[] = [];
  const links: string[] = [];
  const made = new HostDomPatcher({
    viewportEl, docRootEl, ...more,
    archive: await ContainerArchive.open({ 'index.html': '<!doctype html><p>x</p>' }),
    entryPath: 'index.html', permissions: {}, netGranted: false, embeds: { frames: true, apps: true },
    callbacks: {
      onEvent: (_id, type, props, _sync, answered) => heard.push({ type, props, answered }),
      onSync: () => undefined,
      onExternalLink: (href) => links.push(href),
    },
  });
  made.nodes.set(0, docRootEl);
  made.nodes.set(1, viewportEl);
  made.applyOps([['e', 10, 'canvas', {}], ['e', 11, 'input', {}], ['e', 12, 'a', { href: 'https://example.com/' }], ['c', 1, [10, 11, 12]], ['l', 'keydown']] as ShellOp[]);
  const [canvas, field, link] = Array.from(viewportEl.children) as HTMLElement[];
  apps.push(made);
  if (more.place) places.push(more.place);
  let token = 0;
  return {
    made, appEl, root, viewportEl, canvas, field, link, heard, links,
    ask: (...ops: unknown[][]) => made.applyOps(ops.map((op) => ['input', ...op]) as ShellOp[]),
    lock: async (id = 10) => {
      made.applyOps([['input', 'lock', ++token, id, 0]] as ShellOp[]);
      await settle();
      return token;
    },
    /** What the app was told of the mouse, each once: held by which element, or refused as what. */
    mouse: () => heard.splice(0).filter((one) => one.type === 'softn:pointer-lock').map((one) => one.props.error ?? one.props.id),
    /** The pads the app was told of since last asked, each answered as its Worker answers. */
    pads: () => {
      const told: unknown[] = [];
      for (let one = heard.shift(); one; one = heard.shift()) {
        if (one.type === 'softn:gamepads') told.push(...(one.props.p as unknown[]));
        one.answered?.(0);
      }
      return told;
    },
  };
}

const apps: HostDomPatcher[] = [];
/** A place handed to the page is not the page's to close: the app that made it does (softn-app.ts), here the test. */
const places: AppPlace[] = [];
const press = (el: EventTarget): void => { el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true })); };
const click = (el: EventTarget): void => { press(el); el.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true })); };
const key = (el: EventTarget, name: string, more: KeyboardEventInit = {}): boolean =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, composed: true, cancelable: true, ...more }));

beforeEach(() => { document.body.innerHTML = ''; });
afterEach(() => {
  for (const one of apps.splice(0)) one.dispose();
  for (const place of places.splice(0)) place.dispose();
  document.body.innerHTML = '';
});

it('hands a mail address or a phone number the person clicks to the host, as it does a web address', async () => {
  const one = await app();
  for (const href of ['mailto:ada@example.com?subject=Hi', 'tel:+61290004200']) {
    one.made.applyOps([['a', 12, 'href', href]] as ShellOp[]);
    click(one.link);
  }
  one.made.applyOps([['a', 12, 'href', 'sms:+61290004200']] as ShellOp[]);
  click(one.link);
  expect(one.links).toEqual(['mailto:ada@example.com?subject=Hi', 'tel:+61290004200']);
});

describe('the mouse is an app’s to hold', () => {
  let mouse: ReturnType<typeof useMouseCapture>;
  beforeEach(() => { mouse = useMouseCapture(); });
  afterEach(() => { vi.useRealTimers(); mouse.restore(); });

  it('just after the person’s own click, touch or key in it', async () => {
    const one = await app();
    const token = await one.lock();
    expect(mouse.asked).toEqual([]);
    expect(one.heard.splice(0)).toMatchObject([{ type: 'softn:pointer-lock', props: { t: [token], error: 'NotAllowedError' } }]);
    for (const act of [() => click(one.canvas), () => key(one.canvas, 'w'), () => one.canvas.dispatchEvent(new Event('touchstart', { bubbles: true, composed: true }))]) {
      act();
      const granted = await one.lock();
      expect(mouse.held).toBe(one.canvas);
      expect(one.heard.splice(0).filter((h) => h.type === 'softn:pointer-lock')).toMatchObject([{ props: { t: [granted], id: 10 } }]);
      one.ask(['unlock']);
      await settle();
      expect(mouse.held).toBeNull();
      expect(one.mouse()).toEqual([0]);
    }
  });

  it('not five seconds later, nor for a click outside it or a key held down', async () => {
    const one = await app();
    const outside = document.createElement('button');
    document.body.append(outside);
    click(outside);
    await one.lock();
    key(one.canvas, 'w', { repeat: true });
    await one.lock();
    key(one.canvas, 'Escape');
    await one.lock();
    expect(one.mouse()).toEqual(['NotAllowedError', 'NotAllowedError', 'NotAllowedError']);
    const now = vi.spyOn(performance, 'now').mockReturnValue(1_000_000);
    click(one.canvas);
    now.mockReturnValue(1_005_001);
    await one.lock();
    expect(one.mouse()).toEqual(['NotAllowedError']);
    now.mockReturnValue(1_004_999);
    await one.lock();
    expect(one.mouse()).toEqual([10]);
    expect(mouse.asked).toHaveLength(1);
  });

  it('never while the person is being asked something, and it is let go of when a question comes', async () => {
    const one = await app();
    const bar = renderConsentBar(['net'], 'A game', () => undefined, {});
    const hosts = document.createElement('div');
    let settleIt = (): void => undefined;
    const questions: Array<[string, () => void, () => void]> = [
      ['a bar of the container’s', () => { document.body.append(bar); asking(bar); }, () => bar.remove()],
      ['one of the host’s', () => { hosts.setAttribute('data-softn-consent', 'asking'); document.body.append(hosts); }, () => hosts.setAttribute('data-softn-consent', '')],
      ['the same, unfolded again', () => hosts.setAttribute('data-softn-consent', 'asking'), () => hosts.remove()],
      ['one with no element of ours', () => { void asking(new Promise<void>((done) => { settleIt = done; })); }, () => settleIt()],
    ];
    for (const [name, ask, answer] of questions) {
      click(one.canvas);
      await one.lock();
      expect(one.mouse(), name).toEqual([10]);
      ask();
      await settle();
      expect(mouse.held, name).toBeNull();
      expect(one.mouse(), name).toEqual([0]);
      click(one.canvas);
      await one.lock();
      expect(one.mouse(), name).toEqual(['NotAllowedError']);
      answer();
      await settle();
      await one.lock();
      expect(one.mouse(), name).toEqual([10]);
      one.ask(['unlock']);
      await settle();
      one.mouse();
    }
    // The bar of an app behind another tab asks nobody.
    const behind = renderConsentBar(['net'], 'Another game', () => undefined, {});
    Object.assign(behind, { checkVisibility: () => false });
    document.body.append(behind);
    asking(behind);
    click(one.canvas);
    await one.lock();
    expect(one.mouse()).toEqual([10]);
  });

  it('until the window loses the focus, the app is hidden, stopped or closed, or the element goes', async () => {
    const one = await app();
    const shown = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const ends: Array<[string, () => void, () => void]> = [
      ['another window', () => { windowFocus.on = false; view.dispatchEvent(new Event('blur')); }, () => { windowFocus.on = true; view.dispatchEvent(new Event('focus')); }],
      ['hidden', () => { shown.mockReturnValue('hidden'); document.dispatchEvent(new Event('visibilitychange')); }, () => { shown.mockReturnValue('visible'); document.dispatchEvent(new Event('visibilitychange')); }],
      ['off screen', () => one.made.input.setActive(false), () => one.made.input.setActive(true)],
      ['a link out', () => click(one.link), () => undefined],
      ['the element', () => one.made.applyOps([['c', 1, [11, 12]]] as ShellOp[]), () => one.made.applyOps([['c', 1, [10, 11, 12]]] as ShellOp[])],
      ['closed', () => one.made.dispose(), () => undefined],
    ];
    for (const [name, end, back] of ends) {
      click(one.canvas);
      await one.lock();
      expect(mouse.held, name).toBe(one.canvas);
      one.mouse();
      end();
      await settle();
      expect(mouse.held, name).toBeNull();
      expect(one.mouse(), name).toEqual(name === 'closed' ? [] : [0]);
      back();
      if (name === 'closed') break;
      // Not taken back without a new press.
      key(one.canvas, 'w');
      await one.lock();
      expect(one.mouse(), name).toEqual(['NotAllowedError']);
    }
    expect(one.links).toEqual(['https://example.com/']);
  });

  it('and until Escape, which it does not hear, and after which only a new press gives it back', async () => {
    const one = await app();
    const page = vi.fn();
    document.addEventListener('keydown', page);
    click(one.canvas);
    await one.lock();
    one.heard.length = 0;
    // A browser that lets the page hear the key: the page lets go itself.
    expect(key(one.canvas, 'Escape')).toBe(false);
    await settle();
    expect(mouse.held).toBeNull();
    expect(one.heard.map((h) => h.type)).toEqual(['softn:pointer-lock']);
    expect(page).not.toHaveBeenCalled();
    // Not at once, and not at a key: a key held down through the Escape is not the person giving it back.
    await one.lock();
    key(one.canvas, 'w');
    await one.lock();
    expect(one.mouse()).toEqual([0, 'NotAllowedError', 'NotAllowedError']);
    click(one.canvas);
    await one.lock();
    expect(one.mouse()).toEqual([10]);
    // A browser that takes it back itself, and says no more than that it is gone.
    mouse.takeBack();
    await settle();
    key(one.canvas, 'w');
    await one.lock();
    expect(one.mouse()).toEqual([0, 'NotAllowedError']);
    // One that asks again as it lets go has not got ahead of the key.
    click(one.canvas);
    await one.lock();
    one.ask(['unlock']);
    await settle();
    key(one.canvas, 'Escape');
    await one.lock();
    expect(one.mouse()).toEqual([10, 0, 'NotAllowedError']);
    document.removeEventListener('keydown', page);
  });

  it('and keeps the browser’s menu shut meanwhile, whether it hears right clicks or not', async () => {
    const one = await app();
    const menu = () => one.canvas.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, composed: true, button: 2 }));
    expect(menu()).toBe(true);
    click(one.canvas);
    await one.lock();
    expect(menu()).toBe(false);
    one.ask(['unlock']);
    await settle();
    expect(menu()).toBe(true);
  });

  it('let go of by its own word, it may take it again for the same press, and may move it', async () => {
    const one = await app();
    click(one.canvas);
    await one.lock();
    await one.lock(11);
    expect(mouse.held).toBe(one.field);
    one.ask(['unlock']);
    await settle();
    await one.lock();
    expect(one.mouse()).toEqual([10, 11, 0, 10]);
  });

  it('not granted late: a question asked meanwhile, or the app closed, ends it as it comes', async () => {
    const one = await app();
    const bar = renderConsentBar(['net'], 'A game', () => undefined, {});
    click(one.canvas);
    mouse.next.before = () => { document.body.append(bar); asking(bar); };
    await one.lock();
    await settle();
    expect(mouse.held).toBeNull();
    expect(one.mouse()).toEqual(['AbortError']);
    bar.remove();
    // Answered, the press that came before the question is spent.
    await one.lock();
    expect(one.mouse()).toEqual(['NotAllowedError']);
    click(one.canvas);
    mouse.next.before = () => one.made.dispose();
    await one.lock();
    await settle();
    expect(mouse.held).toBeNull();
    expect(one.mouse()).toEqual([]);
  });

  it('as the browser answers: refused, or with no promise at all', async () => {
    const one = await app();
    click(one.canvas);
    mouse.next.refuse = 'SecurityError';
    await one.lock();
    expect(one.mouse()).toEqual(['SecurityError']);
    one.ask(['lock', 'raw', 10, 1]);
    await settle();
    expect(mouse.asked.map((each) => each.options)).toEqual([undefined, { unadjustedMovement: true }]);
    expect(one.mouse()).toEqual([10]);
    mouse.restore();
    mouse = useMouseCapture({ promises: false });
    const old = await app();
    one.made.dispose();
    click(old.canvas);
    mouse.next.refuse = 'SecurityError';
    await old.lock();
    await old.lock();
    expect(old.mouse()).toEqual(['NotAllowedError', 10]);
  });

  it('never of an element that is gone, a frame, or an app nested in it: that app has its own', async () => {
    const one = await app();
    one.made.applyOps([['e', 20, 'iframe', {}], ['e', 21, 'softn-app', {}], ['c', 1, [10, 11, 12, 20, 21]]] as ShellOp[]);
    const box = one.made.nodes.get(21) as HTMLElement;
    click(one.canvas);
    for (const id of [99, 20, 21]) await one.lock(id);
    expect(mouse.asked).toEqual([]);
    expect(one.mouse()).toEqual(['WrongDocumentError', 'NotSupportedError', 'NotSupportedError']);
    const inner = await app(box.attachShadow({ mode: 'open' }));
    click(inner.canvas);
    // Pressed in the nested app: its to ask for, and not the one's around it.
    await one.lock();
    expect(one.mouse()).toEqual(['NotAllowedError']);
    await inner.lock();
    expect(inner.mouse()).toEqual([10]);
    expect(mouse.held).toBe(inner.canvas);
    expect(one.mouse()).toEqual([]);
    one.ask(['unlock']);
    await settle();
    expect(mouse.held).toBe(inner.canvas);
    // And pressed in the one around it, it is the nested one's no more.
    click(one.canvas);
    await settle();
    expect(mouse.held).toBeNull();
    await inner.lock();
    expect(inner.mouse()).toEqual([0, 'NotAllowedError']);
  });

  it('a scene SoftN draws for the app is held to the same', async () => {
    const one = await app();
    // As <softn-scene3d pointerlock> asks: of the browser, on the page's side.
    click(one.canvas);
    void one.canvas.requestPointerLock();
    await settle();
    expect(one.mouse()).toEqual([10]);
    windowFocus.on = false;
    view.dispatchEvent(new Event('blur'));
    await settle();
    expect(mouse.held).toBeNull();
    windowFocus.on = true;
    view.dispatchEvent(new Event('focus'));
    one.mouse();
    void one.canvas.requestPointerLock();
    await settle();
    await settle();
    expect(mouse.held).toBeNull();
  });

  it('in a preview, whose page is a frame’s, a key pressed on nothing leaves it as it is', async () => {
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const inner = frame.contentDocument!;
    vi.spyOn(inner, 'hasFocus').mockReturnValue(true);
    const one = await app(inner.body);
    expect(one.canvas.ownerDocument).toBe(inner);
    let let_go = 0;
    Object.defineProperty(inner, 'exitPointerLock', { value: () => { let_go++; } });
    Object.defineProperty(one.root, 'pointerLockElement', { value: one.canvas });
    click(one.canvas);
    inner.dispatchEvent(new Event('pointerlockchange'));
    key(inner.body, 'w');
    expect(let_go).toBe(0);
    expect(one.mouse()).toEqual([10]);
    key(inner.body, 'Escape');
    expect(let_go).toBe(1);
  });

  it('where nobody is at the app, it is told there is none', async () => {
    const one = await app(document.body, { attended: false });
    click(one.canvas);
    await one.lock();
    expect(one.mouse()).toEqual(['NotSupportedError']);
    expect(mouse.asked).toEqual([]);
  });
});

describe('one app of the page is in use at a time', () => {
  let mouse: ReturnType<typeof useMouseCapture>;
  beforeEach(() => { mouse = useMouseCapture(); });
  afterEach(() => { mouse.restore(); });

  it('and after Escape a new page of the app’s needs a new click too', async () => {
    const place = new AppPlace();
    const box = document.createElement('div');
    document.body.append(box);
    const first = await app(box, { place });
    click(first.canvas);
    await first.lock();
    key(first.canvas, 'Escape');
    await settle();
    expect(mouse.held).toBeNull();
    first.made.dispose();
    box.replaceChildren();
    const second = await app(box, { place });
    key(second.canvas, 'w');
    await second.lock();
    expect(second.mouse()).toEqual(['NotAllowedError']);
    click(second.canvas);
    await second.lock();
    expect(mouse.held).toBe(second.canvas);
  });

  it('and its neighbour’s focus() takes neither the mouse nor the keys from it', async () => {
    const game = await app();
    const thief = await app();
    click(game.canvas);
    await game.lock();
    thief.made.applyOps([['p', 11, 'focus', null]] as ShellOp[]);
    await thief.lock();
    expect(thief.mouse()).toEqual(['NotAllowedError']);
    expect(mouse.held).toBe(game.canvas);
    game.heard.length = 0;
    thief.heard.length = 0;
    key(document.body, 'w');
    expect(game.heard.map((one) => one.type)).toEqual(['keydown']);
    expect(thief.heard).toEqual([]);
  });

  it('and however often it asks in a turn, the browser is asked once', async () => {
    const one = await app();
    click(one.canvas);
    one.ask(...Array.from({ length: 500 }, (_, i) => ['lock', 1000 + i, 10, 0]));
    await settle();
    expect(mouse.asked).toHaveLength(1);
    const answers = one.heard.filter((h) => h.type === 'softn:pointer-lock');
    expect(answers).toHaveLength(1);
    expect(answers[0].props.t).toHaveLength(500);
  });
});

describe('an app is told of the gamepads', () => {
  let game: ReturnType<typeof useGamepads>;
  let mouse: ReturnType<typeof useMouseCapture>;
  beforeEach(() => { mouse = useMouseCapture(); game = useGamepads(); });
  afterEach(() => { game.restore(); mouse.restore(); });

  const still = [1, 0, 0, 0, Array(17).fill(0), [0, 0, 0, 0]];

  it('once it asks, and of nothing that names one', async () => {
    const one = await app();
    game.plug(pad(0, { hand: 'left', pose: { position: [1, 2, 3] }, touches: [{}] }));
    click(one.canvas);
    game.frame();
    expect(game.read).not.toHaveBeenCalled();
    expect(game.waiting).toBe(0);
    one.ask(['pads']);
    const told = JSON.stringify(one.heard.map((h) => h.props));
    expect(one.pads()).toEqual([[0, still]]);
    expect(told).not.toMatch(/xbox|045e|7c1e52|left|pose|touches/i);
    // Listening for one asks as well.
    const other = await app();
    click(other.canvas);
    other.made.applyOps([['l', 'gamepadconnected']] as ShellOp[]);
    expect(other.pads()).toEqual([[0, still]]);
  });

  it('only of what changed, one telling at a time, a press between two of them included', async () => {
    const one = await app();
    game.plug(pad(1));
    click(one.canvas);
    one.ask(['pads']);
    expect(one.pads()).toEqual([[1, still]]);
    for (let i = 0; i < 5; i++) game.frame();
    expect(one.heard).toEqual([]);
    game.press(1, 0);
    game.pads[1]!.axes[2] = 0.123456;
    game.frame();
    expect(one.heard).toHaveLength(1);
    // Not answered yet: a button pressed and let go of meanwhile is not lost, and nothing piles up.
    game.press(1, 3);
    game.frame();
    game.press(1, 3, 0);
    for (let i = 0; i < 5; i++) game.frame();
    expect(one.heard).toHaveLength(1);
    const values = Array(17).fill(0);
    values[0] = 1;
    const both = [...values];
    both[3] = 1;
    expect(one.pads()).toEqual([[1, [1, 0, 1, 1, values, [0, 0, 0.123, 0]]], [1, [1, 0, 0b1001, 1, both, [0, 0, 0.123, 0]]], [1, [1, 0, 1, 1, values, [0, 0, 0.123, 0]]]]);
    game.frame();
    expect(one.pads()).toEqual([]);
  });

  it('in numbers within bounds, whatever the browser says', async () => {
    const one = await app();
    game.plug(pad(0, {
      mapping: 'xr-standard',
      buttons: Array.from({ length: 40 }, (_, at) => ({ pressed: at === 31, touched: false, value: at === 0 ? 7 : at === 1 ? NaN : at === 2 ? -1 : 0.33333 })),
      axes: [1.05, -1.05, 3.2857, NaN, Infinity, -0.0004, ...Array(20).fill(0.5)],
    }));
    game.pads.push(pad(4));
    click(one.canvas);
    one.ask(['pads']);
    const [[at, told]] = one.pads() as Array<[number, [number, number, number, number, number[], number[]]]>;
    expect(at).toBe(0);
    expect(told[0]).toBe(0);
    expect(told[2]).toBe(2 ** 31);
    expect(told[4]).toHaveLength(32);
    expect(told[4].slice(0, 4)).toEqual([1, 0, 0, 0.333]);
    expect(told[5]).toEqual([1, -1, 0, 0, 0, 0, ...Array(10).fill(0.5)]);
    game.pads.length = 4;
  });

  it('while the person is using it, and with everything let go of when they are not', async () => {
    const outside = document.createElement('button');
    const frame = document.createElement('iframe');
    document.body.append(outside, frame);
    const one = await app();
    const two = await app();
    game.plug(pad());
    game.press(0, 0);
    game.pads[0]!.axes[0] = 1;
    one.ask(['pads']);
    game.frame();
    // Nobody has touched it yet.
    expect(one.pads()).toEqual([]);
    const pressed = [1, 0, 1, 1, [1, ...Array(16).fill(0)], [1, 0, 0, 0]];
    const shown = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const ends: Array<[string, () => void, () => void]> = [
      ['a press on the site around it', () => press(outside), () => undefined],
      ['the focus on the site around it', () => outside.focus(), () => undefined],
      ['a press in another app', () => press(two.canvas), () => undefined],
      ['another window', () => { windowFocus.on = false; view.dispatchEvent(new Event('blur')); }, () => { windowFocus.on = true; view.dispatchEvent(new Event('focus')); }],
      // The window's focus goes to a frame on the page, and the document says it still has it.
      ['a frame', () => { frame.focus(); view.dispatchEvent(new Event('blur')); }, () => frame.blur()],
      ['hidden', () => { shown.mockReturnValue('hidden'); document.dispatchEvent(new Event('visibilitychange')); }, () => { shown.mockReturnValue('visible'); document.dispatchEvent(new Event('visibilitychange')); }],
      ['off screen', () => one.made.input.setActive(false), () => one.made.input.setActive(true)],
    ];
    for (const [name, end, back] of ends) {
      press(one.canvas);
      expect(one.pads(), name).toEqual([[0, pressed]]);
      end();
      expect(one.pads(), name).toEqual([[0, still]]);
      game.read.mockClear();
      game.frame();
      expect(game.read, name).not.toHaveBeenCalled();
      expect(game.waiting, name).toBe(0);
      back();
      one.pads();
      outside.blur();
      press(outside);
      one.pads();
    }
    // An app that gives itself the focus has not been touched.
    one.made.applyOps([['p', 11, 'focus', null]] as ShellOp[]);
    expect(one.pads()).toEqual([]);
  });

  it('where the focus rests on the box that holds it, or the page before it was in use', async () => {
    const tab = document.createElement('div');
    tab.tabIndex = -1;
    document.body.append(tab);
    tab.focus();
    game.plug(pad());
    const one = await app(tab);
    one.ask(['pads']);
    expect(one.pads()).toEqual([[0, still]]);
    // Closed first: a person in one app is not moved to another that opens beside it.
    one.made.dispose();
    tab.blur();
    document.body.append(document.createElement('hr'));
    // On a page it is a part of, a key pressed on nothing is the page's; where it is the whole page, the app's.
    const part = await app();
    part.ask(['pads']);
    key(document.body, ' ');
    expect(part.pads()).toEqual([]);
    part.made.dispose();
    const whole = await app(document.body, { place: new AppPlace(true) });
    whole.ask(['pads']);
    expect(whole.pads()).toEqual([[0, still]]);
  });

  it('and with the focus resting around it, a whole page’s app may focus its own field, and no other app may', async () => {
    const tab = document.createElement('div');
    tab.tabIndex = -1;
    const beside = document.createElement('input');
    document.body.append(tab, beside);
    const focuses = async (place: AppPlace, on: HTMLElement) => {
      const one = await app(tab, { place });
      on.focus();
      one.made.applyOps([['p', 11, 'focus', null]] as ShellOp[]);
      const has = (one.root as ShadowRoot).activeElement === one.field;
      one.made.dispose();
      place.dispose();
      one.appEl.remove();
      (document.activeElement as HTMLElement)?.blur();
      return has;
    };
    tab.focus();
    expect(await focuses(new AppPlace(true), tab)).toBe(true);
    // An app that is a part of a page, and the person typing somewhere else on it.
    tab.focus();
    expect(await focuses(new AppPlace(), tab)).toBe(false);
    expect(await focuses(new AppPlace(true), beside)).toBe(false);
  });

  it('as they come and go, and reads none while there is none', async () => {
    const one = await app();
    click(one.canvas);
    one.ask(['pads']);
    game.frame();
    expect(game.waiting).toBe(0);
    game.plug(pad(2));
    expect(one.pads()).toEqual([[2, still]]);
    expect(game.waiting).toBe(1);
    // Another in the same place: the first goes before the second comes.
    game.plug(pad(2, { id: 'Other', axes: [0, 0] }));
    expect(one.pads()).toEqual([[2, null]]);
    game.frame();
    expect(one.pads()).toEqual([[2, still]]);
    game.unplug(2);
    expect(one.pads()).toEqual([[2, null]]);
    game.frame();
    expect(game.waiting).toBe(0);
    one.made.dispose();
    game.read.mockClear();
    game.plug(pad(2));
    expect(game.read).not.toHaveBeenCalled();
  });

  it('or of none, with no error, on a page that is not allowed them or where nobody is at it', async () => {
    const one = await app();
    game.read.mockImplementation(() => { throw new DOMException('disallowed by permissions policy', 'SecurityError'); });
    click(one.canvas);
    one.ask(['pads'], ['rumble', 1, 0, 0, 100, 1, 1]);
    expect(one.heard.splice(0)).toMatchObject([{ type: 'softn:gamepad-effect', props: { t: 1, r: 'preempted' } }]);
    game.read.mockImplementation(() => game.pads);
    game.read.mockClear();
    const nobody = await app(document.body, { attended: false });
    game.plug(pad());
    click(nobody.canvas);
    nobody.ask(['pads'], ['rumble', 1, 0, 0, 100, 1, 1]);
    expect(nobody.heard.map((h) => h.type)).toEqual(['softn:gamepad-effect']);
  });

  it('which rumble only then: no stronger than one, no longer than five seconds, and stopped with it', async () => {
    const one = await app();
    const play = vi.fn(() => new Promise<unknown>(() => undefined));
    const reset = vi.fn(() => Promise.resolve('complete'));
    game.plug(pad(0, { vibrationActuator: { playEffect: play, reset } }));
    one.ask(['pads'], ['rumble', 1, 0, 0, 100, 1, 1]);
    expect(play).not.toHaveBeenCalled();
    click(one.canvas);
    expect(one.pads()).toEqual([[0, [1, 1, 0, 0, Array(17).fill(0), [0, 0, 0, 0]]]]);
    one.ask(['rumble', 2, 0, 1000, 60_000, 9, -4], ['rumble', 3, 0, NaN, '7', null, 0.25], ['rumble', 4, 3, 0, 100, 1, 1]);
    expect(play.mock.calls).toEqual([
      ['dual-rumble', { startDelay: 1000, duration: 4000, strongMagnitude: 1, weakMagnitude: 0 }],
      ['dual-rumble', { startDelay: 0, duration: 0, strongMagnitude: 0, weakMagnitude: 0.25 }],
    ]);
    await settle();
    expect(one.heard.splice(0).filter((h) => h.type === 'softn:gamepad-effect').map((h) => h.props)).toEqual([{ t: 4, r: 'preempted' }]);
    one.ask(['still', 5, 0]);
    expect(reset).toHaveBeenCalledTimes(1);
    one.ask(['rumble', 6, 0, 0, 5000, 1, 1]);
    windowFocus.on = false;
    view.dispatchEvent(new Event('blur'));
    expect(reset).toHaveBeenCalledTimes(2);
    windowFocus.on = true;
    view.dispatchEvent(new Event('focus'));
    one.ask(['rumble', 7, 0, 0, 5000, 1, 1]);
    one.made.dispose();
    expect(reset).toHaveBeenCalledTimes(3);
  });
});
