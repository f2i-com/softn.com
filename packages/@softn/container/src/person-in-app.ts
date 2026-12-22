/**
 * Which app of the page the person is in: one at most, and one answer for them all.
 *
 * The mouse held for an app and the gamepads read for it (page-input.ts), and the keys pressed
 * on nothing in particular (dom-patcher.ts), go to that app and to no other. Each app used to
 * decide for itself, and took a key pressed on the page around it for its own, or another
 * app's focus() of its own field for the person leaving.
 *
 * The person puts themselves in an app by a press of a button or a finger in it, or by moving
 * the focus into it with Tab. The focus an app gives itself never counts, for it or against
 * another. A host may put them there: it rests the focus on a box that holds the app and
 * nothing else (a preview, as its Play button is pressed), or says that the app is the whole
 * page (a runtime's tab, a page that shows one app, a window of its own). Only there is a key
 * pressed on nothing the app's before the app was touched. On a page the app is a part of,
 * such a key is the page's, which the person scrolls with it.
 *
 * They leave for another app, for the page around it, or for a frame of another site. An app
 * that is not drawn or is out of view is not in use meanwhile, whatever its host says.
 */
import { isNestedAppElement } from './host-policy';

export const PRESSES: readonly string[] = ['pointerdown', 'mousedown', 'touchstart'];

/** A page of an app's, while it is the one shown (page-input.ts). */
export interface AppPage {
  /** The scroller in the app's box. */
  readonly root: HTMLElement;
  /** On screen, as its host says, and with a script to hear it. */
  readonly active: boolean;
  /** The person pressed something in the app. */
  pressed(e: Event): void;
  /** The person came to the app or left it, or may have. */
  moved(): void;
  /** Escape was pressed: whether the app held the mouse, and gives it back. */
  escaped(): boolean;
  /** Who holds the mouse has changed, or could not be. */
  mouseChanged(): void;
  mouseRefused(): void;
}

/** The app the person is in, and the one that was last told so. */
let current: AppPlace | null = null;
let told: AppPlace | null = null;
/** An app is giving an element of its own the focus. */
let byApp = false;
/** Tab was pressed, and the browser is moving the focus for it. */
let tabbing = false;
/** The pages in a frame whose focus an app took from the page around the frame. */
const taken = new WeakSet<Document>();
/** The documents apps are drawn in: each is listened to once, for all of them. */
const pages = new Map<Document, { places: Set<AppPlace>; stop: () => void }>();

/** The host's own chrome (its bars, its controls), marked by the host. */
const HOST_CHROME = '[data-softn-host], [data-softn-consent]';
/** What holds a document of its own: a person whose focus is in one is not in the app around it. */
const FRAMES: readonly string[] = ['iframe', 'frame', 'object', 'embed'];
const UNSEEN: readonly string[] = ['script', 'style', 'link', 'template', 'meta', 'title', 'base', 'noscript'];

/** The element an event is aimed at. By its type and not its class: a preview's page is a frame's, whose elements are of classes of their own. */
const elementAt = (target: EventTarget | null): Element | null => ((target as Partial<Node> | null)?.nodeType === 1 ? (target as Element) : null);

/** The element a shadow tree is attached to; null for any other. */
const hostOf = (tree: Node): Element | null => (tree.nodeType === 11 ? (tree as Partial<ShadowRoot>).host ?? null : null);

const isNothing = (el: Element): boolean => el === el.ownerDocument.body || el === el.ownerDocument.documentElement;

/**
 * Whether `el`, of the page around `app`, does no more than hold it: not a field, a bar of the
 * host's, or a component with a field of its own in use. The same rule as appHears of
 * @softn/core's runtime/key-capture.ts.
 */
function holds(el: Element, app: Element): boolean {
  if (!el.contains(app) || (el as HTMLElement).isContentEditable === true || ['true', ''].includes(el.getAttribute('contenteditable') ?? '-') || el.matches(HOST_CHROME)) return false;
  // A web component may have a closed root, and what is in use in one cannot be told.
  return el.shadowRoot ? el.shadowRoot.activeElement === null : !el.localName.includes('-');
}

/** Whether something is there to be seen, and so to be meant by a key pressed on the box it is in. */
function isSeen(node: Node): boolean {
  if (node.nodeType === 3) return /\S/.test((node as Text).data);
  const el = elementAt(node) as HTMLElement | null;
  if (!el || UNSEEN.includes(el.localName) || el.hidden || (typeof el.checkVisibility === 'function' && !el.checkVisibility())) return false;
  // A place for what may come, with nothing in it and no size.
  return !(['div', 'span'].includes(el.localName) && !el.firstChild && !el.shadowRoot && el.offsetHeight === 0);
}

/** Whether `box` holds `app` and nothing else a person sees. */
function holdsOnly(box: Element, app: Element): boolean {
  for (let at: Node = app; at !== box; at = at.parentNode) {
    if (!at.parentNode) return false;
    for (let node = at.parentNode.firstChild; node; node = node.nextSibling) if (node !== at && isSeen(node)) return false;
  }
  return true;
}

const goTo = (place: AppPlace | null): void => { current = place; };

/** The person moved, or may have: who was left is told first. */
function settle(): void {
  const left = told;
  told = current;
  if (left !== current) left?.page?.moved();
  current?.page?.moved();
}

/** The app the focus puts the person in, where it is now. */
function placeOfFocus(doc: Document, how: { tab?: boolean; key?: boolean }): AppPlace | null {
  for (const place of [...(pages.get(doc)?.places ?? [])].reverse()) if (place.takes(how)) return place;
  return null;
}

/** Listen to a page, once for all the apps in it. */
function listenTo(doc: Document, places: Set<AppPlace>): () => void {
  const view = doc.defaultView ?? window;
  const cleanups: Array<() => void> = [];
  const on = (target: EventTarget, types: readonly string[], fn: (e: Event) => void, capture = true): void => {
    for (const type of types) {
      // Escape alone is kept from the page (below).
      const options = { capture, passive: type !== 'keydown' };
      target.addEventListener(type, fn, options);
      cleanups.push(() => target.removeEventListener(type, fn, options));
    }
  };
  const each = (what: (page: AppPage) => void): void => { for (const place of [...places]) if (place.page) what(place.page); };
  const moved = (): void => each((page) => page.moved());

  // The app pressed in says so next, at its own page (enter): what reaches only this is the page's around it.
  on(view, PRESSES, () => {
    taken.delete(doc);
    current = null;
  });
  on(view, PRESSES, settle, false);
  on(view, ['focusin'], () => {
    if (byApp) return;
    if (tabbing || !current?.keeps(doc)) current = placeOfFocus(doc, { tab: tabbing });
    settle();
  });
  on(view, ['keydown'], (e) => {
    const { key } = e as KeyboardEvent;
    if (key === 'Escape' && escape()) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (key === 'Tab') {
      tabbing = true;
      setTimeout(() => { tabbing = false; });
    }
    if (!current?.keeps(doc)) current = placeOfFocus(doc, { key: true });
    if (current?.hears(e)) current.page?.pressed(e);
    settle();
  });
  on(view, ['focus', 'blur'], (e) => {
    // An element's own, on its way down.
    if ((e.target as Partial<Node> | null)?.nodeType) return;
    moved();
    // The focus gone into a frame: some browsers say where only a moment later.
    setTimeout(moved);
  });
  on(doc, ['visibilitychange'], moved);
  on(doc, ['pointerlockchange'], () => each((page) => page.mouseChanged()));
  on(doc, ['pointerlockerror'], () => each((page) => page.mouseRefused()));
  return () => { for (const fn of cleanups) fn(); };
}

/**
 * Escape gives the mouse back. A browser sees to it before the page hears the key, and the
 * page hears neither: where it does not (a browser driven from outside, a web view), the key
 * is taken here, and nothing of the app's or the page's hears it either. A game that opens
 * its menu when it loses the mouse and closes it at Escape would do both.
 */
function escape(): boolean {
  let held = false;
  for (const { places } of pages.values()) {
    for (const place of places) {
      // Between two captures too: an app that lets go and asks again all the time is not one step ahead of the key.
      place.needsPress = true;
      if (place.page?.escaped()) held = true;
    }
  }
  return held;
}

/** Something an app does to its own page that may move the focus to it: no sign of the person. */
export function byAppItself(doc: Document, action: () => void): void {
  const view = doc.defaultView;
  if (view && view.parent !== view && !doc.hasFocus()) {
    // Taken from the page around the frame this one is in: a key meant for that page may come here now.
    taken.add(doc);
    if (current?.isIn(doc)) current = null;
  }
  const before = byApp;
  byApp = true;
  try {
    action();
  } finally {
    byApp = before;
  }
}

/** Whether a person types into an element: a field, or a region of the page that is edited in place. */
export function typedInto(el: Element): boolean {
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el as HTMLElement).isContentEditable === true || el.getAttribute('contenteditable') === 'true' || el.getAttribute('contenteditable') === '';
}

/** An app's place on the page, for as long as it is mounted: one page of the app's after another is shown in it. */
export class AppPlace {
  page: AppPage | null = null;
  /** The mouse was taken back from the app: only a new press of a button or a finger lets it ask again, on whichever of its pages. */
  needsPress = false;
  private doc: Document | null = null;
  /** The element its pages are drawn in. */
  private box: Element | null = null;
  /** Whether the page is in view, as the browser last said: null before it has, and before it was asked. */
  private inView: boolean | null = null;
  private viewWatch: IntersectionObserver | null = null;

  /** `wholePage`: the host says that the app is all there is on the page. */
  constructor(private readonly wholePage = false) {}

  /** Another page of the app's is shown: the person is in it if they were in the one before. */
  open(page: AppPage): void {
    const first = this.page === null && this.box === null;
    this.forgetView();
    this.page = page;
    this.box = hostOf(page.root.getRootNode()) ?? page.root;
    const doc = page.root.ownerDocument;
    if (doc !== this.doc) {
      this.leaveDocument();
      this.doc = doc;
      let watched = pages.get(doc);
      if (!watched) {
        const places = new Set<AppPlace>();
        pages.set(doc, (watched = { places, stop: listenTo(doc, places) }));
      }
      watched.places.add(this);
    }
    if (first) this.shown();
  }

  close(page: AppPage): void {
    if (this.page !== page) return;
    this.forgetView();
    this.page = null;
  }

  /** The app is on screen, for the first time or again: a host that rests the focus on it, or whose whole page it is, puts the person in it. */
  shown(): void {
    if (current !== this && !(current && current.doc && current.keeps(current.doc)) && this.takes({})) {
      goTo(this);
      settle();
    }
  }

  dispose(): void {
    this.forgetView();
    this.page = null;
    this.leaveDocument();
    if (told === this) told = null;
    if (current === this) current = null;
  }

  /** The person pressed a button or a finger in the app. */
  enter(): void {
    goTo(this);
  }

  isIn(doc: Document): boolean {
    return this.doc === doc;
  }

  /** Whether the person is in this app, for the page of it that is shown to be told. */
  get here(): boolean {
    return current === this;
  }

  /** Whether another app is the one the person is in: it is not to lose the focus to this one. */
  get othersTurn(): boolean {
    return current !== null && current !== this && current.doc !== null && current.keeps(current.doc);
  }

  /**
   * Whether the focus rests on a box around the app where the app is all there is: a host puts it
   * there as it opens the app, and what is typed is the app's already. Not on a field the box is.
   */
  get restsAround(): boolean {
    return this.wholePage && this.here && !this.isNested() && !taken.has(this.doc!) && this.usable() && this.focus() === 'around' && !typedInto(this.doc!.activeElement!);
  }

  /** Whether the person is using the app now. */
  inUse(): boolean {
    return this.here && this.page !== null && this.doc!.visibilityState !== 'hidden' && this.doc!.hasFocus() && this.usable() && this.focus() !== 'elsewhere' && this.isInView();
  }

  /** Whether a key is the app's to hear: pressed in it, or on nothing or a box around it while the person is in it. */
  hears(e: Event): boolean {
    if (!this.here || !this.usable() || this.focus() === 'elsewhere') return false;
    // Where the key was aimed, too: a field of the host's may let go of the focus as it answers the key.
    const at = elementAt(e.target);
    if (at && !isNothing(at)) {
      const app = this.outermost();
      if (at !== app && !app.contains(at) && !holds(at, app)) return false;
    }
    return this.isInView();
  }

  /** Whether the person, in this app until now, still is with the focus where it is: a page about to be replaced keeps them. */
  keeps(doc: Document): boolean {
    return this.doc === doc && (this.page === null || this.usable()) && this.focus() !== 'elsewhere';
  }

  /** Whether the focus where it is puts the person in this app: moved by Tab, or with a key pressed there, or neither. */
  takes({ tab, key }: { tab?: boolean; key?: boolean }): boolean {
    if (!this.usable()) return false;
    const focus = this.focus();
    if (focus === 'elsewhere' || taken.has(this.doc!)) return false;
    if (tab && focus === 'in') return true;
    if (this.isNested()) return false;
    if (this.wholePage) return true;
    // The box in focus, or, for a key, the page: when the app is all that is in it.
    const app = this.outermost();
    const box = focus === 'around' ? this.doc!.activeElement! : key ? this.doc!.body : null;
    return box !== null && box.contains(app) && holdsOnly(box, app);
  }

  /** On the page and drawn there, and its host has not said otherwise. (A page without layout has everything drawn.) */
  private usable(): boolean {
    const page = this.page;
    if (!page?.active || !page.root.isConnected) return false;
    return typeof page.root.checkVisibility !== 'function' || page.root.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true });
  }

  /** Where the focus is: in the app, on its element or a box around it, on nothing, or on something else. */
  private focus(): 'in' | 'around' | 'nothing' | 'elsewhere' {
    const root = this.page?.root;
    for (let inner: Element = root?.isConnected ? root : this.box!; ; ) {
      const tree = inner.getRootNode() as Document | ShadowRoot;
      const at = tree.activeElement ?? null;
      if (at && root?.contains(at)) {
        for (let deep: Element | null = at; deep; deep = deep.shadowRoot?.activeElement ?? null) if (isNestedAppElement(deep) || FRAMES.includes(deep.localName)) return 'elsewhere';
        return 'in';
      }
      if (at === inner) return 'around';
      if (at && !isNothing(at)) return holds(at, inner) ? 'around' : 'elsewhere';
      const host = hostOf(tree);
      if (!host) return 'nothing';
      inner = host;
    }
  }

  /** The app's element in the page itself, outside every shadow tree. */
  private outermost(): Element {
    let app: Element = this.page?.root.isConnected ? this.page.root : this.box!;
    for (let host = hostOf(app.getRootNode()); host; host = hostOf(app.getRootNode())) app = host;
    return app;
  }

  private isNested(): boolean {
    for (let at = this.box; at; at = hostOf(at.getRootNode())) if (isNestedAppElement(at)) return true;
    return false;
  }

  /** Asked only for an app the person is in: from then on the browser says as it comes into view or leaves it. */
  private isInView(): boolean {
    const root = this.page!.root;
    const view = this.doc!.defaultView as (Window & typeof globalThis) | null;
    if (!view || typeof view.IntersectionObserver !== 'function') return true;
    if (!this.viewWatch) {
      this.viewWatch = new view.IntersectionObserver((entries) => {
        const { isIntersecting, boundingClientRect: box } = entries[entries.length - 1];
        this.inView = isIntersecting && box.width > 0 && box.height > 0;
        this.page?.moved();
      });
      this.viewWatch.observe(root);
    }
    if (this.inView !== null) return this.inView;
    const box = root.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && box.bottom > 0 && box.right > 0 && box.top < view.innerHeight && box.left < view.innerWidth;
  }

  private forgetView(): void {
    this.viewWatch?.disconnect();
    this.viewWatch = null;
    this.inView = null;
  }

  private leaveDocument(): void {
    const watched = this.doc && pages.get(this.doc);
    if (!watched) return;
    watched.places.delete(this);
    if (watched.places.size > 0) return;
    watched.stop();
    pages.delete(this.doc!);
  }
}
