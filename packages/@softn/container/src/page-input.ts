/**
 * The mouse held for an app (pointer lock), and the gamepads read for it: the page's side of
 * guest-game-input.ts.
 *
 * Neither the mouse nor a gamepad is asked about, because both work only while the person is
 * using the app itself, and stop when they stop. person-in-app.ts says which app of the page
 * that is.
 *
 *   - The mouse is taken only just after the person's own press in the app, and never while they
 *     are being asked something (person-asked.ts). It is let go of when a question appears, when
 *     the person or the focus goes elsewhere, when the app is hidden, stopped or closed, or no
 *     longer in view, and at Escape. Let go of by anything but the app's own word, it is not
 *     taken again before a new press of a button or a finger: a key held down through the
 *     Escape is not one, and nor is one on the next page the app shows.
 *   - Gamepads (page-gamepads.ts) are read only while the person is using the app.
 *
 * An app nested in this one has its own of these, on its own page. What the person does in its
 * box is done in it and not here, and a mouse it holds is not this app's.
 */
import { isNestedAppElement } from './host-policy';
import { PageGamepads } from './page-gamepads';
import { asking, onQuestion, personIsAsked } from './person-asked';
import { AppPlace, byAppItself, PRESSES, type AppPage } from './person-in-app';

/** How long after a press the app may ask for the mouse: as long as a browser lets a page. */
const PRESS_MS = 5000;
/** How long after a browser says yes it may take for the element to hold the mouse. */
const GRANT_MS = 100;
/** How often an app that holds the mouse is looked at for what the browser says nothing of: hidden by its host's stylesheet. */
const HELD_LOOK_MS = 250;
/** One answer whatever is missing: an app nobody is using is not to learn from it that another's question is up. */
const REFUSED = 'The mouse is captured only just after a click, a touch or a key in the app, and not while the person is being asked something.';

/** What the app asks for: the operation as it arrives, for an app's side that is not to be trusted. */
export type InputOp = ['input', string, ...unknown[]];

export interface PageInputParams {
  /** The app's page (the scroller in its box), and the element that stands for its body. */
  root: HTMLElement;
  body: HTMLElement;
  /** False where there is no person: neither the mouse nor a gamepad is the app's, and it is told so. */
  enabled: boolean;
  /** The app's place on the page, which its next page is shown in as well. */
  place: AppPlace;
  nodeById: (id: number) => Node | null | undefined;
  idOf: (el: Element) => number | null;
  /** The element of the app's an event happened on. */
  originOf: (e: Event) => Element | null;
  /** The person has gone elsewhere. */
  left?: () => void;
  tell: (type: string, props: Record<string, unknown>, answered?: () => void) => void;
}

/** The mouse asked of the browser for an element, for everything of the app's that asked meanwhile. */
interface Asked {
  tokens: unknown[];
  el: Element;
  unadjusted: boolean;
  /** Let go of while the browser was still deciding. */
  dropped: boolean;
  /** Given, and let go of by the app itself, before the page was told of either. */
  returned: boolean;
  /** The browser answers with a promise, not only with an event. */
  answers: boolean;
}

type Lockable = Element & { requestPointerLock?: (options?: { unadjustedMovement?: boolean }) => Promise<void> | undefined };

const RELEASES = ['pointerup', 'mouseup', 'touchend', 'click'] as const;

export class PageInput implements AppPage {
  readonly root: HTMLElement;
  active = true;
  private readonly doc: Document;
  private readonly view: Window;
  private readonly pads: PageGamepads;
  private readonly cleanups: Array<() => void> = [];
  private wasHere = false;
  private pressedAt = Number.NEGATIVE_INFINITY;
  /** The app itself let go of the mouse, and the browser has not said that it is free. */
  private leaving = false;
  /**
   * What was asked of the browser and is not answered, and what was asked for last meanwhile.
   * One at a time: an app that asked in a loop had the browser and the page answer each in
   * turn, for seconds, and in Chromium one of two asked together failed though the mouse was
   * the app's.
   */
  private open: Asked | null = null;
  private next: Asked | null = null;
  /** The element last asked for, for a browser whose shadow roots do not say which holds the mouse. */
  private last: Element | null = null;
  /** What the app was last told holds the mouse, and the watch kept meanwhile. */
  private told: Element | null = null;
  private stopWatch: (() => void) | null = null;
  /** The browser's file picker is open for a field of the app's: what ends that question. */
  private picked: (() => void) | null = null;
  private over = false;

  constructor(private readonly p: PageInputParams) {
    this.root = p.root;
    this.doc = p.root.ownerDocument;
    this.view = this.doc.defaultView ?? window;
    this.pads = new PageGamepads(this.view, () => this.inUse(), p.tell);
    const on = (types: readonly string[], fn: (e: Event) => void): void => {
      for (const type of types) {
        p.root.addEventListener(type, fn, { capture: true, passive: true });
        this.cleanups.push(() => p.root.removeEventListener(type, fn, true));
      }
    };
    on(PRESSES, (e) => {
      if (isNestedAppElement(p.originOf(e))) return;
      p.place.enter();
      this.pressed(e);
    });
    on(RELEASES, (e) => {
      const at = p.originOf(e);
      if (isNestedAppElement(at)) return;
      this.pressed(e);
      if (p.enabled && e.type === 'click' && at instanceof HTMLInputElement && at.type === 'file') this.picks(at);
    });
    // With the mouse held there is no pointer to open the browser's menu at.
    const menu = (e: Event): void => { if (this.held()) e.preventDefault(); };
    p.root.addEventListener('contextmenu', menu, true);
    this.cleanups.push(() => p.root.removeEventListener('contextmenu', menu, true));
    p.place.open(this);
    this.wasHere = p.place.here;
  }

  /** What the app asks for. */
  take(op: InputOp): void {
    if (this.over) return;
    const [, what, a, b, c, d, e, f] = op;
    if (what === 'lock') this.lock(a, b === 1 ? this.p.body : typeof b === 'number' ? this.p.nodeById(b) : null, c === 1);
    else if (what === 'unlock') this.release(true);
    else if (what === 'pads') this.wantPads();
    else if (what === 'rumble' && typeof b === 'number') this.pads.rumble(a, b, { delay: c, duration: d, strong: e, weak: f });
    else if (what === 'still' && typeof b === 'number') this.pads.rumble(a, b, null);
  }

  wantPads(): void {
    if (this.p.enabled) this.pads.want();
  }

  /** Whether a key pressed on nothing, or on a box around the app, is the app's to hear. */
  hears(e: Event): boolean {
    return this.p.place.hears(e);
  }

  /** Whether the focus is another app's to have: the person is in that one. */
  get othersTurn(): boolean {
    return this.p.place.othersTurn;
  }

  /** Whether the focus is on a box around the app that is there for the app alone. */
  get restsAround(): boolean {
    return this.p.place.restsAround;
  }

  /** Something the app does to its own page, which is no sign of the person: its focus() of a field. */
  appDoes(action: () => void): void {
    byAppItself(this.doc, action);
  }

  /** The app is on screen, or is not: a tab behind another, a level under a pause screen. */
  setActive(active: boolean): void {
    this.active = active;
    if (active) this.p.place.shown();
    this.moved();
  }

  /** Let go of the mouse: at the app's own word, or because the person or the page needs it. */
  release(byApp = false): void {
    if (!byApp) {
      this.p.place.needsPress = true;
      this.drop();
    }
    const held = this.held();
    if ((byApp && this.leaving) || !held) return;
    if (byApp && this.open?.el === held) this.open.returned = true;
    this.leaving = byApp;
    this.exit();
  }

  /** An operation of the app's may have taken the element away: a browser lets go of the mouse then, and so is it here. */
  checkElement(): void {
    if (this.told && !this.told.isConnected) this.sync();
  }

  dispose(): void {
    if (this.over) return;
    this.drop();
    if (this.held()) this.exit();
    this.pads.dispose();
    this.stopWatch?.();
    this.picked?.();
    // From here on nothing is told, and what is granted late is let go of again.
    this.over = true;
    for (const fn of this.cleanups.splice(0)) fn();
    this.p.place.close(this);
  }

  // ---- Told by person-in-app.ts ----

  pressed(e: Event): void {
    if (e.type === 'keydown' && ((e as KeyboardEvent).repeat || (e as KeyboardEvent).key === 'Escape')) return;
    if (PRESSES.includes(e.type)) this.p.place.needsPress = false;
    else if (this.p.place.needsPress) return;
    this.pressedAt = performance.now();
  }

  moved(): void {
    const { here } = this.p.place;
    if (this.wasHere && !here) this.p.left?.();
    this.wasHere = here;
    if ((this.told || this.open) && !this.inUse()) this.release();
    this.pads.look();
  }

  escaped(): boolean {
    const held = this.held() !== null;
    this.release();
    return held;
  }

  mouseChanged(): void {
    this.sync();
  }

  mouseRefused(): void {
    // A browser that answers with a promise says so there.
    if (this.open && !this.open.answers) this.fail(this.open, 'NotAllowedError', 'The mouse was not captured.');
  }

  private inUse(): boolean {
    return this.p.enabled && !this.over && this.p.place.inUse();
  }

  /** The browser's file picker opens for a field: a question of the browser's, until it is answered. */
  picks(field: HTMLInputElement): void {
    this.picked?.();
    this.release();
    void asking(new Promise<void>((answered) => {
      const ends = ['change', 'cancel'];
      const over = (e?: Event): void => {
        if ((e as KeyboardEvent | undefined)?.repeat) return;
        for (const type of ends) field.removeEventListener(type, over);
        // A browser that does not say it was closed: the page hears nothing pressed while it is open.
        for (const type of [...PRESSES, 'keydown']) this.view.removeEventListener(type, over, true);
        this.picked = null;
        answered();
      };
      for (const type of ends) field.addEventListener(type, over);
      for (const type of [...PRESSES, 'keydown']) this.view.addEventListener(type, over, true);
      this.picked = over;
    }));
  }

  // ---- The mouse ----

  /** The element of this app's that holds the mouse, inside whatever shadow tree of its own. */
  private held(): Element | null {
    const root = this.root.getRootNode() as Document | ShadowRoot;
    let at = root.pointerLockElement as Element | null | undefined;
    if (at === undefined && root instanceof ShadowRoot) {
      let out: ShadowRoot = root;
      for (let next = out.host.getRootNode(); next instanceof ShadowRoot; next = out.host.getRootNode()) out = next;
      at = this.doc.pointerLockElement === out.host ? this.last : null;
    }
    if (!at || !this.root.contains(at)) return null;
    for (;;) {
      if (isNestedAppElement(at)) return null;
      const inner: Element | null | undefined = at.shadowRoot?.pointerLockElement;
      if (!inner) return at;
      at = inner;
    }
  }

  private exit(): void {
    try {
      this.doc.exitPointerLock();
    } catch {
      // Let go of already.
    }
  }

  private lock(token: unknown, el: Node | null | undefined, unadjusted: boolean): void {
    if (!(el instanceof Element) || !el.isConnected) return this.refuse([token], 'WrongDocumentError', 'The element is not on the page.');
    if (!this.p.enabled || typeof (el as Lockable).requestPointerLock !== 'function' || isNestedAppElement(el) || el instanceof HTMLIFrameElement) {
      return this.refuse([token], 'NotSupportedError', 'The mouse cannot be captured here.');
    }
    const latest = this.next ?? this.open;
    if (latest && !latest.dropped && latest.el === el && latest.unadjusted === unadjusted) {
      latest.tokens.push(token);
      return;
    }
    // Free already, though the browser has not said so yet: at the app's word, or at the person's Escape.
    if (this.told && !this.held()) this.sync();
    if (!this.mayAsk()) return this.refuse([token], 'NotAllowedError', REFUSED);
    if (this.next) this.refuse(this.next.tokens, 'AbortError', 'The mouse was asked for again.');
    this.next = { tokens: [token], el, unadjusted, dropped: false, returned: false, answers: false };
    this.askBrowser();
  }

  /** Ask the browser for what the app wants last, once it has answered for what it was asked before. */
  private askBrowser(): void {
    const asked = this.next;
    if (!asked || this.open || this.leaving || this.over) return;
    this.next = null;
    // Another moment than the one it was asked in: the question may have come, or the person gone.
    if (!this.mayAsk() || personIsAsked(this.doc)) return this.refuse(asked.tokens, 'NotAllowedError', REFUSED);
    this.open = asked;
    this.last = asked.el;
    const { el, unadjusted } = asked;
    try {
      const answer = unadjusted ? (el as Lockable).requestPointerLock!({ unadjustedMovement: true }) : (el as Lockable).requestPointerLock!();
      if (answer && typeof answer.then === 'function') {
        asked.answers = true;
        answer.then(
          () => {
            this.sync();
            this.expect(asked);
          },
          (error: Error | undefined) => this.fail(asked, error?.name ?? 'NotAllowedError', error?.message ?? 'The mouse was not captured.')
        );
      }
    } catch (error) {
      this.fail(asked, (error as Error).name, (error as Error).message);
    }
  }

  /**
   * The browser says yes, and the element does not hold the mouse. Some browsers say it a moment
   * early; or the person was as quick with Escape, and that counts like any other of theirs.
   */
  private expect(asked: Asked): void {
    if (this.open !== asked) return;
    setTimeout(() => {
      if (this.over) return;
      this.sync();
      if (this.open !== asked) return;
      if (!asked.returned) {
        this.p.place.needsPress = true;
        this.drop();
      }
      this.fail(asked, 'AbortError', 'The mouse was let go of again.');
    }, GRANT_MS);
  }

  /** What is asked for and not answered is not to be had any more. */
  private drop(): void {
    if (this.open) this.open.dropped = true;
    if (this.next) this.refuse(this.next.tokens, 'AbortError', 'The mouse was let go of again.');
    this.next = null;
  }

  private fail(asked: Asked, error: string, message: string): void {
    if (this.open !== asked) return;
    this.open = null;
    this.refuse(asked.tokens, error, message);
    this.askBrowser();
  }

  private refuse(tokens: unknown[], error: string, message: string): void {
    if (!this.over) this.p.tell('softn:pointer-lock', { t: tokens, error, message });
  }

  /** Whether the app may ask for the mouse: just after a press in it, or to move it to another of its elements. */
  private mayAsk(): boolean {
    return this.inUse() && (this.justPressed() || (this.held() !== null && !this.leaving));
  }

  private justPressed(): boolean {
    return !this.p.place.needsPress && performance.now() - this.pressedAt <= PRESS_MS;
  }

  /** Who holds the mouse has changed, or may have: the app is told, or it is let go of again where it may not be held. */
  private sync(): void {
    const el = this.held();
    const asked = el && this.open?.el === el ? this.open : null;
    // A scene SoftN draws for the app (<softn-scene3d>) asks the browser itself, and is held to the same.
    const allowed = asked ? !asked.dropped : el === this.told || this.justPressed();
    if (el && (!allowed || !this.inUse() || personIsAsked(this.doc))) {
      this.release();
      if (asked) this.fail(asked, 'AbortError', 'The mouse was let go of again.');
      return;
    }
    const changed = el !== this.told;
    if (changed) {
      this.stopWatch?.();
      this.stopWatch = null;
      this.told = el;
      if (el) this.stopWatch = this.watchHeld();
      else if (!this.leaving) {
        // Not at the app's word: what it asked for in the meantime is not granted either.
        this.p.place.needsPress = true;
        this.drop();
      }
    }
    if (!el) this.leaving = false;
    if (asked) this.open = null;
    if (changed || asked) this.p.tell('softn:pointer-lock', { id: el ? this.p.idOf(el) ?? 0 : 0, t: asked?.tokens ?? [] });
    // A browser with no promise says it only so, for a mouse taken and lost at once as well.
    if (!el && this.open && !this.open.answers) this.expect(this.open);
    this.askBrowser();
  }

  /** While the app holds the mouse: a question that comes, and what the browser says nothing of. */
  private watchHeld(): () => void {
    const stop = onQuestion(this.doc, () => this.release());
    const timer = setInterval(() => this.moved(), HELD_LOOK_MS);
    return () => {
      stop();
      clearInterval(timer);
    };
  }
}
