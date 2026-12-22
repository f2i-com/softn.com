/**
 * Which keys pressed on the page an app that listens on its window is told of.
 *
 * A game is played with the focus on nothing in particular, so the app hears the page's keys
 * where they are aimed at it, or at nothing. They were withheld only for a list of the host's
 * tags, and a field inside a web component of the host's own is none of them:
 * `document.activeElement` is the component. The app was told everything typed there, a
 * password included, and an app with a canvas kept the spaces out of it.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ContainerArchive } from '../src/archive';
import { HostDomPatcher } from '../src/dom-patcher';
import type { ShellOp } from '../src/types';

let heard: string[] = [];
let made: HostDomPatcher;
/** The app's own element on the host's page, as `<softn-app>` is. */
let appEl: HTMLElement;

/** A web component of the host's, with a field in a closed root. */
class HostField extends HTMLElement {
  readonly field: HTMLInputElement;
  constructor() {
    super();
    const root = this.attachShadow({ mode: 'closed' });
    root.innerHTML = '<input type="password"><slot></slot>';
    this.field = root.querySelector('input')!;
  }
}
/** One with an open root, which holds the app beside its field. */
class HostPane extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML = '<input><slot></slot>';
  }
}
customElements.define('host-field', HostField);
customElements.define('host-pane', HostPane);

beforeEach(async () => {
  heard = [];
  appEl = document.createElement('div');
  document.body.append(appEl);
  const boxEl = document.createElement('div');
  appEl.attachShadow({ mode: 'open' }).append(boxEl);
  const docRootEl = document.createElement('div');
  boxEl.attachShadow({ mode: 'closed' }).append(docRootEl);
  const viewportEl = document.createElement('div');
  docRootEl.append(viewportEl);
  made = new HostDomPatcher({
    viewportEl,
    docRootEl,
    archive: await ContainerArchive.open({ 'index.html': '<!doctype html><p>x</p>' }),
    entryPath: 'index.html',
    permissions: {},
    netGranted: false,
    callbacks: {
      onEvent: (_id, type, props) => {
        if (type === 'keydown') heard.push(String((props as { key?: unknown }).key));
      },
      onSync: () => undefined,
    },
  });
  made.nodes.set(0, docRootEl);
  made.nodes.set(1, viewportEl);
  made.applyOps([['e', 10, 'canvas', {}], ['c', 1, [10]], ['l', 'keydown']] as ShellOp[]);
  viewportEl.getBoundingClientRect = () => ({ width: 100, height: 100 }) as DOMRect;
});

afterEach(() => {
  made.dispose();
  document.body.innerHTML = '';
});

/** Press a key where the focus is, as a browser does; false where the page's own answer to it was cancelled. */
function press(key: string, at: Element = document.activeElement ?? document.body): boolean {
  return at.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true }));
}

describe('the keys of the page an app hears', () => {
  it('are those pressed with the focus on nothing', () => {
    expect(document.activeElement).toBe(document.body);
    expect(press('w')).toBe(true);
    expect(press(' ')).toBe(false);
    expect(heard).toEqual(['w', ' ']);
  });

  it('and not what is typed in a field inside a web component of the host’s', () => {
    const own = document.createElement('host-field') as HostField;
    document.body.append(own);
    own.field.focus();
    expect(document.activeElement).toBe(own);
    expect(press('s', own.field)).toBe(true);
    expect(press(' ', own.field)).toBe(true);
    expect(heard).toEqual([]);
  });

  it('nor in one that holds the app beside its field', () => {
    for (const tag of ['host-field', 'host-pane']) {
      const own = document.createElement(tag);
      document.body.append(own);
      own.append(appEl);
      const field = own instanceof HostField ? own.field : own.shadowRoot!.querySelector('input')!;
      field.focus();
      press('s', field);
      expect(heard, tag).toEqual([]);
    }
  });

  it('nor in any other place of the host’s, whatever its tag', () => {
    const others = document.createElement('div');
    others.innerHTML =
      '<input><textarea></textarea><button>b</button><a href="#x">a</a><div contenteditable="true" tabindex="0">e</div><ul tabindex="0" role="listbox"></ul>';
    document.body.append(others);
    for (const el of Array.from(others.children) as HTMLElement[]) {
      // jsdom has no isContentEditable.
      if (el.hasAttribute('contenteditable')) Object.defineProperty(el, 'isContentEditable', { value: true });
      el.focus();
      expect(document.activeElement, el.outerHTML).toBe(el);
      expect(press(' '), el.outerHTML).toBe(true);
    }
    expect(heard).toEqual([]);
  });

  it('nor one whose field let go of the focus as it answered the key', () => {
    const field = document.createElement('input');
    field.addEventListener('keydown', () => field.blur());
    document.body.append(field);
    field.focus();
    press('9');
    expect(document.activeElement).toBe(document.body);
    expect(heard).toEqual([]);
  });

  it('are those pressed on a box that holds the app, unless it is marked as the host’s own', () => {
    // SoftN Web rests the focus on the app's tab, and an editor on its preview.
    const tab = document.createElement('div');
    tab.tabIndex = 0;
    document.body.append(tab);
    tab.append(appEl);
    tab.focus();
    press('w');
    expect(heard).toEqual(['w']);

    tab.setAttribute('data-softn-host', '');
    press('a');
    tab.removeAttribute('data-softn-host');
    Object.defineProperty(tab, 'isContentEditable', { value: true });
    press('s');
    expect(heard).toEqual(['w']);
  });

  it('and those pressed on a component of the host’s that holds the app, with none of its own fields in use', () => {
    const own = document.createElement('host-pane');
    document.body.append(own);
    own.append(appEl);
    own.tabIndex = 0;
    own.focus();
    expect(own.shadowRoot!.activeElement).toBeNull();
    press('w');
    expect(heard).toEqual(['w']);
  });
});
