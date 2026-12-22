/**
 * What jsdom has none of and page-input.ts needs: a page whose mouse can be captured, as a
 * browser does it (the answer comes a moment after the asking, each shadow root says which of
 * its own elements holds it, and an element taken off the page lets go of it), and gamepads.
 */
import { vi } from 'vitest';

export const view = document.defaultView!;
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
export const settle = async (ms = 0): Promise<void> => { await tick(); if (ms) await new Promise((resolve) => setTimeout(resolve, ms)); await tick(); };

/** The page has the window's focus, or not. */
export const windowFocus = { on: true };

export function useMouseCapture(options: { promises?: boolean } = {}) {
  const promises = options.promises !== false;
  let held: Element | null = null;
  const asked: Array<{ el: Element; options: unknown }> = [];
  const set = (el: Element | null): void => {
    if (held === el) return;
    held = el;
    document.dispatchEvent(new Event('pointerlockchange', { bubbles: true }));
  };
  const seenFrom = (root: Node): Element | null => {
    for (let at: Element | null = held; at; at = (at.getRootNode() as ShadowRoot).host ?? null) if (at.getRootNode() === root) return at;
    return null;
  };
  const undo: Array<() => void> = [];
  const define = (on: object, name: string, what: PropertyDescriptor): void => {
    Object.defineProperty(on, name, { configurable: true, ...what });
    undo.push(() => { delete (on as Record<string, unknown>)[name]; });
  };
  /** How the browser answers the next asking, and what it waits for first. */
  const next: { refuse?: string; before?: () => void } = {};
  const request = (el: Element, how: unknown): Promise<void> | undefined => {
    asked.push({ el, options: how });
    const answer = tick().then(() => {
      const { refuse, before } = next;
      delete next.refuse;
      delete next.before;
      before?.();
      if (refuse || !el.isConnected) {
        document.dispatchEvent(new Event('pointerlockerror', { bubbles: true }));
        throw new DOMException('No.', refuse ?? 'WrongDocumentError');
      }
      set(el);
    });
    if (promises) return answer;
    answer.catch(() => undefined);
    return undefined;
  };
  define(Element.prototype, 'requestPointerLock', { value: function (this: Element, how?: unknown) { return request(this, how); } });
  for (const proto of [Document.prototype, ShadowRoot.prototype]) {
    define(proto, 'pointerLockElement', { get(this: Node) { return seenFrom(this); } });
  }
  define(Document.prototype, 'exitPointerLock', { value: () => { void tick().then(() => set(null)); } });
  vi.spyOn(document, 'hasFocus').mockImplementation(() => windowFocus.on);
  windowFocus.on = true;
  return {
    get held() {
      if (held && !held.isConnected) set(null);
      return held;
    },
    asked,
    next,
    /** The browser takes the mouse back itself, as it does at Escape. */
    takeBack: () => set(null),
    restore: () => { for (const fn of undo) fn(); vi.restoreAllMocks(); },
  };
}

export interface FakePad {
  id: string; index: number; mapping: string; connected: boolean; timestamp: number;
  buttons: Array<{ pressed: boolean; touched: boolean; value: number }>;
  axes: number[];
  vibrationActuator?: { playEffect: (...args: unknown[]) => Promise<unknown>; reset?: () => Promise<unknown> } | null;
  [more: string]: unknown;
}

export function pad(index = 0, more: Partial<FakePad> = {}): FakePad {
  return {
    id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13 Serial: 7c1e52)', index, mapping: 'standard', connected: true, timestamp: 5,
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })), axes: [0, 0, 0, 0], ...more,
  };
}

/** The page's gamepads, and its frames: one at each call of `frame()`. */
export function useGamepads() {
  const pads: Array<FakePad | null> = [null, null, null, null];
  const read = vi.fn(() => pads);
  Object.defineProperty(view.navigator, 'getGamepads', { configurable: true, value: read });
  let waiting = new Map<number, FrameRequestCallback>();
  let count = 0;
  vi.spyOn(view, 'requestAnimationFrame').mockImplementation((fn) => { waiting.set(++count, fn); return count; });
  vi.spyOn(view, 'cancelAnimationFrame').mockImplementation((id) => { waiting.delete(id); });
  return {
    pads,
    read,
    plug: (one: FakePad) => { pads[one.index] = one; view.dispatchEvent(new Event('gamepadconnected')); },
    unplug: (index: number) => { pads[index] = null; view.dispatchEvent(new Event('gamepaddisconnected')); },
    press: (index: number, button: number, value = 1) => { pads[index]!.buttons[button] = { pressed: value > 0.5, touched: value > 0, value }; },
    frame: () => { const due = waiting; waiting = new Map(); for (const fn of due.values()) fn(0); },
    get waiting() { return waiting.size; },
    restore: () => { delete (view.navigator as unknown as Record<string, unknown>).getGamepads; vi.restoreAllMocks(); },
  };
}
