/**
 * Direct Surgical Host DOM Patcher + Canvas 2D Replayer + Delegated Event Bridge.
 *
 * Replaces SoftN v1's `DocumentShell -> ElementNode AST -> React VDOM -> ReactDOM`
 * pipeline with direct `O(1)` operations against a `Map<number, Node>` inside
 * `<softn-app>`'s closed `ShadowRoot`.
 */

import { ContainerArchive, bytesToBase64, piecesSize, piecesToBytes } from './archive';
import { blobWithin } from './capped-body';
import { replayCanvasCommands } from './canvas-replay';
import {
  DIRECT_EXTENSION_BINARY_RE,
  FRAME_ALLOW,
  FRAME_CREDENTIALLESS,
  FRAME_REFERRER_DEFAULT,
  MATH_NS,
  MAX_EVENT_TYPES,
  MAX_HOST_FRAMES,
  MAX_HOST_NODES,
  MAX_NESTED_APPS,
  MAX_NESTED_STARTS,
  MAX_TREE_NESTED_APPS,
  NESTED_START_WINDOW_MS,
  PAINT_ATTRIBUTES,
  SVG_NS,
  canvasSide,
  createHostElement,
  emptyFrame,
  flashEmbedSource,
  frameSandbox,
  guardFrame,
  POPOVER_ATTR,
  hostAttributeValue,
  popoverKind,
  isLoginHint,
  isPasswordType,
  withholdSavedLogins,
  hostElementName,
  hostTitle,
  isDeclaredElementProperty,
  isContactHref,
  isExternalHref,
  isLinkElement,
  isNestedAppElement,
  isTrippedFrame,
  newEmbedBudget,
  parseSrcsetCandidates,
  type EmbedAllowance,
  type EmbedBudget,
  type FontScopeContext,
} from './host-policy';
import { namespaceContainerFonts, splitTopLevelCss } from './css-policy';
import { TypedAhead } from './typed-ahead';
import { PageInput, type InputOp } from './page-input';
import { PageMedia } from './page-media';
import type { SoundOp } from './sound-nodes';
import { AppPlace, typedInto } from './person-in-app';
import { RightClicks } from './right-click';
import {
  FRAME_WANTED_ATTR,
  NODE_ID_ATTR,
  READABLE_ATTR,
  extractSanitizedFontFaces,
  isExternalUrlAllowed,
  sanitizeContainerCss,
  sanitizeHostAssetUrl,
  targetsEmbeddingHost,
} from './sanitize';
import { isAllowedUiExtension } from './ui-extensions/allowlist';
import type {
  Canvas2DCmd,
  ContainerPermissions,
  MeasuredBoxTuple,
  MediaOp,
  ShellOp,
  ThreeSceneOp,
} from './types';

/**
 * Attributes of the two elements the app does not create — the document's root (id 0) and
 * its `body`, the viewport (id 1) — that the app may set. Not `style` on the root, which is
 * the box the app is kept in.
 */
const ROOT_ATTRIBUTE = /^(?:class|lang|dir|role|title|data-[\w.-]+|aria-[\w-]+)$/;

/**
 * The ids the app's document gives its own `<html>` and `<head>` (core's shell-source.ts,
 * `init`). Its `<body>` is 1: the viewport.
 */
const GUEST_HTML_ID = -2;
const GUEST_HEAD_ID = -3;

/**
 * Properties whose effect depends on the element's place in the page or on its children:
 * applied after the tree a turn built (see applyOps). A blur with the focus it undoes, in the
 * order the app asked for them: applied at once, `focus(); blur()` in one turn ended focused.
 */
const TREE_PROPERTIES = new Set(['selectedIndex', 'chosen', 'focus', 'blur', 'scrollIntoView', 'scrollTop', 'scrollLeft']);

/** The most elements an app makes for one drawing whose sizes it is told without asking. */
const MAX_NEW_MEASURED = 400;
/** Elements that are never drawn as a box, hidden or not. */
const NEVER_DRAWN = /^(?:script|style|link|meta|title|base|template|source|track|param|option|optgroup|datalist|area|noscript|br|wbr)$/;

/** The most images an app has the page load for it that are not on the page (`new Image()`). */
const MAX_PRELOADED_IMAGES = 2048;

/** The largest picture of a canvas handed back to the app as a file. */
const MAX_CANVAS_FILE_BYTES = 32 * 1024 * 1024;

/** How long after a click or a key of the person's the app may ask to save a file. */
const ACTIVATION_MS = 5000;
/** The largest picture from another site the page fetches for the app to read back, and the most all it keeps of them take. */
const MAX_READABLE_PICTURE_BYTES = 32 * 1024 * 1024;
const MAX_READABLE_TOTAL_BYTES = 128 * 1024 * 1024;

/** How long after the person's click in the app an element around it that the click left the focus on is the app's to move on from. */
const CLICK_FOCUS_MS = 1500;

/** How long after a save was asked for nothing counts as a new word of the person's: what is left of the same press. */
const SAME_PRESS_MS = 500;

/** The most shadow trees an app has at once, and how many more there must be before those no longer on the page are looked for. */
const MAX_SHADOW_ROOTS = 8192;
const SWEEP_ROOTS_EVERY = 256;

/** How many more nodes there must be before those no longer on the app's page are looked for. */
const SWEEP_NODES_EVERY = 10_000;

/**
 * The most canvases and images kept from the sweep because the app lately drew on them or
 * from them: one off the page may be a buffer or a sprite sheet the app still draws with.
 */
const MAX_DRAWN_LATELY = 2000;

/**
 * The most pixels of the canvases the page keeps for the app off its page, in all (four bytes
 * each): past it, the least lately drawn on are let go of. The app's side says when it lets go
 * of a canvas itself; this is for an app that makes canvases faster than it lets go of them.
 */
const MAX_OFF_PAGE_PIXELS = 64 * 1024 * 1024;

/** The most pictures of canvases made for an app at once. */
const MAX_CANVAS_ENCODES = 4;

/**
 * Events that leave a shadow tree, by the web's own rule (every one a person's hand or keys
 * make): heard on the app's page wherever they happened, so a shadow root is not listened
 * on for them. What is not here (a form sent, a field's change, a picture's load) stays in
 * its tree, and every root is listened on for it.
 */
const COMPOSED_EVENTS = new Set([
  'click', 'dblclick', 'auxclick', 'contextmenu', 'mousedown', 'mouseup', 'mousemove', 'mouseover', 'mouseout', 'mouseenter', 'mouseleave',
  'pointerdown', 'pointerup', 'pointermove', 'pointerover', 'pointerout', 'pointerenter', 'pointerleave', 'pointercancel',
  'touchstart', 'touchend', 'touchmove', 'touchcancel', 'wheel', 'keydown', 'keyup', 'keypress', 'input', 'beforeinput',
  'focus', 'blur', 'focusin', 'focusout', 'compositionstart', 'compositionupdate', 'compositionend',
  'dragstart', 'drag', 'dragend', 'dragenter', 'dragleave', 'dragover', 'drop',
]);

/**
 * The most files of one file field handed to an app, and the most bytes of them together.
 *
 * Ten megabytes, which is what crosses to the app in one piece: the bytes go as text, and
 * the engine takes a text of sixteen megabytes at most. The app keeps a file as that text
 * and makes bytes of it only when something reads them, a part a turn (guest-web-apis.ts),
 * so a file is heard of at once whatever its size; an address for it, a data: URL of it and
 * a request that uploads it make no bytes at all. (Made bytes all at once, in the turn the
 * field's change was heard in, two megabytes arrived and two and a half never did.) A file
 * past the limit is left out and the app is told so.
 */
const MAX_PICKED_FILES = 32;
const MAX_PICKED_BYTES = 10 * 1024 * 1024;
const MAX_PICKED_FILE_BYTES = MAX_PICKED_BYTES;

/** The most measured elements the sweep let go of that are remembered, to be measured again if they are told again. */
const MAX_SWEPT_MEASURED = 20_000;

/** How long after the person's last scroll the app is told where its page and elements are, when no event has told it. */
const SCROLL_SETTLE_MS = 100;

/** The most animations an app runs at once, the most keyframes in one, and the longest any part of one lasts. */
const MAX_ANIMATIONS = 2048;
const MAX_KEYFRAMES = 512;
const MAX_ANIMATION_MS = 3_600_000;

/**
 * Events that do not bubble: heard on their way down to the element. `load` and `error` are an
 * image's (and a video's): listened for as they bubble, they were never heard, and an image's
 * `onload` never ran.
 */
const CAPTURE_ONLY_EVENTS = new Set([
  'load',
  'error',
  'focus',
  'blur',
  'scroll',
  'mouseenter',
  'mouseleave',
  'pointerenter',
  'pointerleave',
  'toggle',
  'invalid',
]);

const PASSIVE_EVENTS = new Set(['scroll', 'touchstart', 'touchmove']);

// Chrome can consume the next tap to stop a fling, even with touch-action:
// none. Only a drag surface can cancel that gesture, synchronously on the
// host. The rest of the page keeps its passive listeners and native scrolling.
function preventDragFling(event: Event) {
  if (event.cancelable) event.preventDefault();
}

/** Events that change no field, and come many a second: a field's state is not read for them (see the event handler). */
const FIELDLESS_EVENTS = new Set(['mousemove', 'pointermove', 'pointerrawupdate', 'touchmove', 'wheel', 'scroll']);

export interface DomPatcherCallbacks {
  /**
   * An event for the app's script. `answered`, when given, is called once the script has
   * heard it, with what it said: bit 1 when it cancelled the event (`preventDefault()`).
   */
  onEvent: (
    nodeId: number,
    eventType: string,
    props: Record<string, unknown>,
    syncChanges: unknown[],
    answered?: (eventBits: number) => void
  ) => void;
  onSync: (changes: unknown[]) => void;
  onTitleChange?: (title: string) => void;
  onNavigate?: (href: string) => void;
  onFormSubmit?: (req: { action: string; method: string; encoded: string }) => void;
  onExternalLink?: (href: string) => void;
  onCustomTag?: (tag: string) => void;
  onThreeOps?: (canvas: HTMLCanvasElement, canvasId: number, ops: ThreeSceneOp[]) => void;
  /** What a turn asks of the app's Web Audio, once its tree is in place. */
  onSound?: (ops: SoundOp[], nodeById: (id: number) => unknown) => void;
  /** The app's script asks to save a file it made, just after a click or a key of the person's in the app. */
  onSaveRequest?: (file: { name: string; type: string; bytes: Uint8Array }) => void;
  /** The app's script asks to print its page, just after a click or a key of the person's in the app. */
  onPrintRequest?: () => void;
  /** Something the app is to be told in its console, as a warning: what the page could not do for it. */
  onWarning?: (text: string) => void;
  /** Sanitized `@font-face` rules extracted from a dynamic `<style>`/`<link>` sheet (empty string when cleared/removed). */
  onStyleFonts?: (sheet: Element, fontFacesCss: string) => void;
  /** Checks whether a sensitive UI extension capability (`mic` | `files`) is granted for this container. */
  onRequestCapability?: (cap: string) => boolean | Promise<boolean>;
  /** Registers a user-picked File object from `<softn-filechooser>` and returns an opaque handle id. */
  onRegisterPickedFile?: (file: File) => string | null;
  /**
   * An app the page nests (`<softn-app src>`) is to run in `box`: `source` is the archive's
   * path among the app's own files, as host-policy.ts read it. Answers at once, with what
   * stops it (at any time, a start still under way too) and when it has ended; or null when
   * it was not started.
   */
  onNestedApp?: (box: HTMLElement, source: string, initialPath: string | undefined) => NestedRun | null;
}

/** A nested app that was started: what stops it, and when it has gone (stopped, or failed to start). */
export interface NestedRun {
  dispose(): void;
  ended: Promise<void>;
  /** True when startup failed strictly due to transient concurrency-slot contention and should retry once a stopping session releases its slot. */
  shouldRetry?: () => boolean;
}

/** An app nested in the page: what its box was last asked to run, if anything. */
interface NestedApp {
  running: { source: string; initialPath: string | undefined; live: boolean; dispose(): void; ended?: Promise<void> } | null;
  stopping?: Promise<void> | null;
  budgetRetries?: number;
}

/** Deferred dynamic `<embed>`/`<object>` awaiting `src`/`data` or child `<param name="movie"|"src">`. */
interface PendingFlashEmbed {
  tag: 'embed' | 'object';
  attrs: Map<string, string>;
  childIds: number[];
  parentId?: number;
}

/** How often the frames of a page are looked at for a document that must not be in one (guardFrame). */
const FRAME_WATCH_MS = 250;

export class HostDomPatcher {
  readonly nodes = new Map<number, Node>();
  private readonly viewportEl: HTMLElement;
  private readonly docRootEl: HTMLElement;
  private readonly archive: ContainerArchive;
  private entryPath: string;
  private permissions: ContainerPermissions;
  private netGranted: boolean;
  private filesGranted: boolean;
  private readonly fontScope?: FontScopeContext;
  /** When the person last clicked or pressed a key in the app: a file is saved only just after. */
  private lastActivation = Number.NEGATIVE_INFINITY;
  /**
   * The element around the app that held the focus just after the person's last click in it,
   * the element inside it (through its own open shadow trees) that did, and when. Forgotten
   * when the person presses or clicks anywhere outside the app.
   */
  private clickFocus: Element | null = null;
  private clickFocusDeep: Element | null = null;
  private clickFocusAt = Number.NEGATIVE_INFINITY;
  /** The files of a file field as last read for the app, by the list the page holds for it. */
  private readonly pickedFiles = new WeakMap<HTMLInputElement, { list: FileList | null; change: Promise<unknown[]> }>();
  private readonly callbacks: DomPatcherCallbacks;

  private readonly listenedEvents = new Set<string>();
  private readonly cleanupFns: Array<() => void> = [];
  /** The keys the app heard go down and not come up yet, by their place on the keyboard. */
  private readonly keysDown = new Set<string>();
  private readonly seenWindowEvents = new WeakSet<Event>();
  /** The mouse held for the app and the gamepads read for it (page-input.ts). */
  readonly input: PageInput;
  /** The app's `<audio>` and `<video>`, as its script plays them. */
  readonly media: PageMedia;
  private readonly typedAhead: TypedAhead;
  private activeDragNodeId: number | null = null;
  private activeDragPointerId: number | null = null;
  /**
   * `<style>` elements the app made, each with the ids of the text nodes it was given. The
   * text never goes into the element as written: the page reads the sheet only after the
   * host has (sanitizeContainerCss), on every change to it.
   */
  private readonly styleSheets = new Map<Element, number[]>();
  /** Reverse index from text-node id to its owning `<style>` element for O(1) `sheetOf()` lookups. */
  private readonly styleTextOwner = new Map<number, Element>();
  /** Bounded cache for pure inline `style` values (no `url`/`src`/`image`/`softn-blob:`/escapes). */
  private readonly inlineStyleCache = new Map<string, string>();
  /**
   * `<link>` elements the app made. Each is a `<style>` in the page: a stylesheet of the
   * app's is read from the archive and put there by the host's rule, and any other `rel`
   * (prefetch, preload, an icon) does nothing.
   */
  private readonly links = new Map<Element, { rel: string; href: string; off?: boolean }>();
  /** Stylesheets of the app's own that its script has switched off (`style.sheet.disabled`). */
  private readonly sheetsOff = new WeakSet<Element>();
  /** Stylesheet links read (or not found) in the batch being applied, for the app's script to hear of. */
  private readonly linkNews = new Map<Element, 'load' | 'error'>();
  /** Structured values for a `<softn-*>` element whose class has not arrived yet. */
  private readonly pendingProperties = new Map<Element, Array<[string, unknown]>>();
  private readonly measuredIds = new Set<number>();
  /** The elements made since the last drawing, for an app that reads sizes; null for one that never does. */
  private newIds: Set<number> | null = null;
  /**
   * What was not drawn when it was measured (a closed dialog, a menu, a tab's panel), the outermost
   * of each, by id, and whether it is drawn now. Each is measured with what is in it as it is shown:
   * an app that asked the size of a dialog it had just opened was told 0, as it was while closed.
   */
  private readonly hidden = new Map<number, boolean>();
  private static readonly MAX_MEASURED_IDS = 2000;
  private cachedOriginBox: { left: number; top: number; at: number } | null = null;
  private readonly dirtyStyleSheets = new Set<Element>();
  /**
   * Measured elements let go of by the sweep, by id: the app's side asks for an element to be
   * measured once, so one put on the page again (a tab panel kept off it, Vue's KeepAlive) is
   * measured again when it is told again. Forgotten, it never was, and the app kept its old size.
   */
  private readonly sweptMeasured = new Set<number>();
  /** The app's elements (and its page) the person has scrolled since the app was last told where they are. */
  private readonly scrolledSince = new Set<Element>();
  private scrollSettle: ReturnType<typeof setTimeout> | null = null;
  private resizeObserver: ResizeObserver | null = null;
  /** The size each measured element was laid out at when the browser last said, to its fraction of a pixel. */
  private readonly laidOut = new WeakMap<Element, readonly [number, number]>();
  private measureScheduled = false;
  /** Images on no page, by the name a canvas draws each by, the least lately asked for first; and the name last asked for. */
  private readonly imageCache = new Map<string, HTMLImageElement>();
  private lastImageName = '';
  /** The blob each image fetched for the app to read back is shown from (loadReadable), and what each holds. */
  /** CSS custom properties (`--*`) set by guest script on `document.documentElement.style`. */
  private readonly guestRootCustomProps = new Set<string>();
  private readonly readableUrls = new Map<HTMLImageElement, string>();
  private readonly readableSizes = new Map<HTMLImageElement, number>();
  private readonly readableAborts = new Map<HTMLImageElement, AbortController>();
  private readonly lastMeasuredBoxes = new Map<number, MeasuredBoxTuple>();
  private animationStartCount = 0;
  /** Bytes of such pictures being read now, held with those kept to their total. */
  private readableLoading = 0;
  /** An image of the page's being loaded as readable: the address it was asked for, and which asking is the last. */
  private readonly wantedSrc = new WeakMap<HTMLImageElement, string>();
  private readonly readableTokens = new WeakMap<HTMLImageElement, number>();
  /** Animations the app's script started (`element.animate`), by the key the script knows each by. */
  private readonly animations = new Map<string, { el: Element; animation: Animation }>();
  /**
   * The shadow roots the app's script attached to elements of its own. Each is a real one on
   * the page, so its stylesheets are its own and the browser fills its slots; and each is
   * listened on as the app's page is, because what does not leave a shadow tree (a form
   * sent, a field changed) is heard nowhere else.
   */
  private readonly shadowRoots = new Set<ShadowRoot>();
  /** What listens for the app's events: on its page, and on every shadow root attached in it. */
  private readonly listening: Array<{ type: string; fn: (e: Event) => void; capture: boolean }> = [];
  /**
   * Stylesheets written in the batch being applied, read again at its end by where each then is;
   * each with how many font families the app had declared once it was written (-1: emptied).
   */
  private readonly writtenSheets = new Map<Element, number>();
  /** Stylesheets last written as a shadow tree's own: read again as the page's if one is ever found outside a tree. */
  private readonly shadowSheets = new Set<Element>();
  /** Each attached root's id, as the app's document knows it. */
  private readonly rootIds = new Map<ShadowRoot, number>();
  /** How many roots there were when those of elements no longer on the page were last let go, and the ones found off it then. */
  private rootsAtSweep = 0;
  private rootsOffPage = new Set<ShadowRoot>();
  /** How many nodes were known when those no longer on the page were last looked for, and the ones found off it then. */
  private nodesAtSweep = 0;
  private offPage = new Set<number>();
  /** The canvases and images drawn on or from lately, the least lately first. */
  private readonly drawnLately = new Map<number, true>();
  /** The canvases the page made for the app's canvases that are on no page, by id. */
  private readonly offPage2d = new Map<number, HTMLCanvasElement>();
  // A null entry means a worker frame was presented through the 2D fallback.
  private readonly bitmapContexts = new WeakMap<HTMLCanvasElement, ImageBitmapRenderingContext | null>();
  private warnedOffPage = false;
  private readonly sweepNodesEvery: number;
  /** Canvases with a picture from the network drawn into them, which are not the app's to read back. */
  private readonly unreadable = new WeakSet<HTMLCanvasElement>();
  /** Pictures of canvases being made for the app. */
  private encoding = 0;
  /** Until when no click or key is the person's word for a save: the rest of the press that asked for the last one. */
  private quietUntil = 0;
  /** Browser actions deferred until the guest has had a chance to cancel their event. */
  private readonly heldDefaults = new WeakMap<Event, () => void>();
  /** Presses that send a form once the app's script has not cancelled them. */
  private readonly formPresses = new WeakSet<Event>();
  /** Such a press is with the app's script: what the person does meanwhile is told after the form's submit. */
  private formPressed = false;
  private readonly toldLater: Array<() => void> = [];
  private readonly rightClicks = new RightClicks();
  /** Attribute values of the app's refused for want of the network, by element and name, as the app wrote them (applyRefusedForNet). */
  private readonly refusedForNet = new WeakMap<Element, Map<string, string>>();
  /** What of another document this mount lets the page hold (host-policy.ts). */
  private readonly embeds: EmbedAllowance;
  /** What this page and the others of its tree hold between them (host-policy.ts). */
  private readonly budget: EmbedBudget;
  /** Checks whether a host-registered `softn-artifact:<id>` exists for this container. */
  private readonly hasArtifact?: (id: string) => boolean;
  /** Host-supplied runtime asset base URL for lazy UI extension engines (never guest-controlled). */
  private readonly runtimeUrl?: string;
  /** Whether the app's fields may be filled with the logins saved for the site (host-policy.ts withholdSavedLogins). */
  private readonly savedLogins: boolean;
  /** The frames the app's page has, each with the address the app last asked it for (as written). */
  private readonly frames = new Map<HTMLIFrameElement, string>();
  /** The frames made in the turn being applied: on no page yet, and not ones to let go of for room. */
  private readonly turnFrames = new Set<HTMLIFrameElement>();
  /** The addresses that brought a frame to a page of the embedding site's own: shown in no frame again. */
  private readonly trippedAddresses = new Set<string>();
  private frameWatch: ReturnType<typeof setInterval> | null = null;
  /** The boxes the app nests other apps in. */
  private readonly nestedApps = new Map<HTMLElement, NestedApp>();
  /** Dynamic `<embed>`/`<object>` comment placeholders waiting for a valid archive-local Flash source. */
  private readonly pendingFlashEmbeds = new Map<number, PendingFlashEmbed>();
  /** Dynamic `<param>` metadata used to resolve `<object><param name="movie" value="..."></object>`. */
  private readonly pendingFlashParams = new Map<number, { name: string; value: string; parentId?: number }>();
  /** `<softn-app>` elements rewritten from dynamic `<object>` tags so `.setAttribute('data', ...)` keeps working. */
  private readonly rewrittenFlashObjects = new WeakSet<Element>();
  /** Child node IDs recorded for rewritten `<object>` tags to support dynamic `<param>` updates. */
  private readonly flashObjectChildren = new Map<number, number[]>();
  /** Explicit `data` attribute value on rewritten `<object>` tags (takes precedence over `<param>`). */
  private readonly rewrittenObjectData = new WeakMap<Element, string>();
  /** The nested apps of this page started and not yet gone. */
  private liveApps = 0;
  private nestedRetry: ReturnType<typeof setTimeout> | null = null;
  private nestedRetryAt = Number.POSITIVE_INFINITY;
  private warnedEmbedLimit = false;
  /**
   * The element that had the focus when the app's document told it again (it moved, and is
   * made again here): its id, the element it was, and where its caret was. The page takes the
   * focus off an element taken off it, and the app's document, which keeps it there, never
   * hears of that: the focus is put on the element made for it once that is on the page.
   */
  private movedFocus: MovedFocus | null = null;
  private disposed = false;

  constructor(params: {
    viewportEl: HTMLElement;
    docRootEl: HTMLElement;
    /**
     * Where what the app's script puts in its `<head>` is kept: stylesheets apply from
     * there, and nothing in it is drawn. Without one the head's children go nowhere, as
     * they did: a `<style>` or a stylesheet `<link>` added to `document.head` (how every
     * library that styles from script adds its rules, and how a bundler adds the
     * stylesheet of a part of the app loaded later) never reached the page.
     */
    headEl?: HTMLElement;
    archive: ContainerArchive;
    entryPath: string;
    permissions: ContainerPermissions;
    netGranted: boolean;
    /** Whether the person allowed the app files: what they pick in a file field is then read for it. */
    filesGranted?: boolean;
    /** How many more nodes there must be before those no longer on the page are looked for (a test asks sooner). */
    sweepNodesEvery?: number;
    /** Per-mount font-family scoping context to prevent host-page @font-face hijacking. */
    fontScope?: FontScopeContext;
    /** Whether the page may hold a frame of an allowed site, and an app of the app's own. Neither, unless said. */
    embeds?: EmbedAllowance;
    /** What the tree's pages hold between them: the mount's, shared with the apps nested in it. This page's alone when none is given. */
    embedBudget?: EmbedBudget;
    /** Checks whether a host-registered `softn-artifact:<id>` exists for this container. */
    hasArtifact?: (id: string) => boolean;
    /** Host-supplied runtime asset base URL for lazy UI extension engines (never guest-controlled). */
    runtimeUrl?: string;
    /** Whether the app's fields may be filled with the logins saved for the site. Not, unless said. */
    savedLogins?: boolean;
    /** False where nobody is at the app (a headless session): it is given no mouse to hold and no gamepad, and is not heard. */
    attended?: boolean;
    /** The app's place on the page, the mount's: the person is on this page if they were on the one before. One of its own when none is given. */
    place?: AppPlace;
    callbacks: DomPatcherCallbacks;
  }) {
    this.viewportEl = params.viewportEl;
    this.docRootEl = params.docRootEl;
    this.archive = params.archive;
    this.entryPath = params.entryPath;
    this.permissions = params.permissions;
    this.netGranted = params.netGranted;
    this.filesGranted = params.filesGranted === true;
    this.fontScope = params.fontScope;
    this.sweepNodesEvery = Math.max(1, params.sweepNodesEvery ?? SWEEP_NODES_EVERY);
    this.embeds = { frames: params.embeds?.frames === true, apps: params.embeds?.apps === true };
    this.budget = params.embedBudget ?? newEmbedBudget();
    this.hasArtifact = params.hasArtifact;
    this.runtimeUrl = params.runtimeUrl;
    this.savedLogins = params.savedLogins === true;
    this.callbacks = params.callbacks;
    if (params.headEl) this.nodes.set(GUEST_HEAD_ID, params.headEl);
    const place = params.place ?? new AppPlace();
    if (!params.place) this.cleanupFns.push(() => place.dispose());
    this.input = new PageInput({
      root: this.docRootEl,
      body: this.viewportEl,
      enabled: params.attended !== false,
      place,
      nodeById: (id) => this.nodes.get(id),
      idOf: (el) => this.findNearestNodeId(el),
      originOf: (e) => this.originOf(e),
      left: () => { this.clickFocus = this.clickFocusDeep = null; },
      tell: (type, props, answered) => this.callbacks.onEvent(-1, type, props, [], answered),
    });

    this.media = new PageMedia({ silent: params.attended === false, nodeById: (id) => this.nodes.get(id), drop: (id) => { const node = this.nodes.get(id); if (node) this.forgetSwept(id, node); }, tell: (type, props) => { if (!this.disposed) this.tellApp(type, props); } });
    this.cleanupFns.push(() => this.media.dispose());

    this.typedAhead = new TypedAhead(this.docRootEl, (e) => this.originOf(e));
    this.cleanupFns.push(() => this.typedAhead.dispose());

    this.installCoreInputSync();
    this.installResizeObserver();
  }

  /** Something the page has to say to the app's side of what the browser does for it, as an event no element hears. */
  tellApp(type: string, props: Record<string, unknown>): void {
    this.callbacks.onEvent(-1, type, props, []);
  }

  /** Update relative-URL resolution base after SPA `history.pushState`/`replaceState`. */
  setEntryPath(nextEntryPath: string): void {
    if (nextEntryPath && typeof nextEntryPath === 'string') {
      this.entryPath = nextEntryPath;
    }
  }

  updatePermissions(permissions: ContainerPermissions, netGranted: boolean, filesGranted = this.filesGranted): void {
    const netAllowedNow = netGranted && !this.netGranted;
    const netRevokedNow = !netGranted && this.netGranted;
    this.permissions = permissions;
    this.netGranted = netGranted;
    this.filesGranted = filesGranted;
    this.inlineStyleCache.clear();
    // A frame shows a site only while the app is allowed it: one whose site is no longer
    // allowed is emptied, and one asked for before the person said yes is shown now.
    for (const [frame, wanted] of this.frames) this.showFrame(frame, wanted);
    if (netAllowedNow) this.applyRefusedForNet();
    if (netRevokedNow) this.revokeNetResources();
  }

  /** Stop all active `<softn-microphone>` elements when `mic` capability is revoked. */
  stopActiveMicrophones(): void {
    for (const node of this.nodes.values()) {
      if (node instanceof Element && node.localName.toLowerCase() === 'softn-microphone') {
        try {
          (node as Element & { _stopCapture?: (emit: boolean) => void })._stopCapture?.(false);
        } catch {
          // Ignore element teardown errors
        }
      }
    }
  }

  /** Abort in-flight remote image loads and re-sanitize stylesheets & external media when `net` is revoked. */
  private revokeNetResources(): void {
    for (const ac of this.readableAborts.values()) {
      try {
        ac.abort();
      } catch {
        // Ignore
      }
    }
    this.readableAborts.clear();
    for (const img of [...this.readableUrls.keys()]) {
      this.letGoOfReadable(img);
      img.removeAttribute('src');
    }
    // Evict externally fetched images cached for Canvas2D drawImage so revoked `net` takes effect immediately.
    for (const [name, img] of [...this.imageCache.entries()]) {
      const bare = name.startsWith('cors:') ? name.slice(5) : name;
      if (/^(?:https?:)?\/\//i.test(bare.trim()) || /^(?:https?:)?\/\//i.test((img.getAttribute('src') ?? '').trim())) {
        this.dropImage(name);
        this.letGoOfReadable(img);
        try {
          img.removeAttribute('src');
        } catch {
          // Ignore
        }
      }
    }
    this.inlineStyleCache.clear();
    for (const sheet of this.styleSheets.keys()) this.writeStyleSheet(sheet);
    for (const [el, link] of this.links) this.writeLinkedSheet(el, link);
    const stripControls = (s: string): string =>
      // eslint-disable-next-line no-control-regex -- match WHATWG URL ASCII control stripping
      s.replace(/[\u0000-\u001f\u007f]+/g, '').trim();
    const isRemoteHttpRef = (raw: string): boolean => /^(?:https?:)?\/\//i.test(stripControls(raw));
    const stripSrcsetRemote = (node: Element, attr: string): boolean => {
      const cur = node.getAttribute(attr);
      if (!cur) return false;
      const kept: string[] = [];
      let droppedAny = false;
      for (const { url, descriptor } of parseSrcsetCandidates(cur)) {
        if (isRemoteHttpRef(url)) {
          droppedAny = true;
        } else {
          kept.push(descriptor ? `${url} ${descriptor}` : url);
        }
      }
      if (droppedAny) {
        if (kept.length > 0) node.setAttribute(attr, kept.join(', '));
        else node.removeAttribute(attr);
      }
      return droppedAny;
    };
    for (const node of this.nodes.values()) {
      if (!(node instanceof Element)) continue;
      const tag = node.localName.toLowerCase();
      if (tag === 'softn-scene3d') {
        try {
          (node as unknown as { revokeNetUrls?: () => void }).revokeNetUrls?.();
        } catch {
          // Ignore
        }
      }
      const inlineStyle = node.getAttribute('style');
      if (inlineStyle) {
        this.applySafeAttribute(node, tag, 'style', inlineStyle);
      }
      for (const paintAttr of PAINT_ATTRIBUTES) {
        const paintVal = node.getAttribute(paintAttr);
        if (paintVal && /\(|\\/.test(paintVal)) {
          this.applySafeAttribute(node, tag, paintAttr, paintVal);
        }
      }
      if (tag === 'image' || tag === 'feimage') {
        for (const attr of ['href', 'xlink:href']) {
          const cur = node.getAttribute(attr);
          if (cur && isRemoteHttpRef(cur)) {
            node.removeAttribute(attr);
          }
        }
      } else if (tag === 'track' || (tag === 'input' && (node.getAttribute('type') ?? '').toLowerCase() === 'image')) {
        const cur = node.getAttribute('src');
        if (cur && isRemoteHttpRef(cur)) {
          node.removeAttribute('src');
        }
      } else if (tag === 'link') {
        stripSrcsetRemote(node, 'imagesrcset');
      } else if (tag === 'img' || tag === 'video' || tag === 'audio' || tag === 'source') {
        let strippedMedia = false;
        for (const attr of ['src', 'poster', 'srcset']) {
          const cur = node.getAttribute(attr);
          if (!cur) continue;
          if (attr === 'srcset') {
            if (stripSrcsetRemote(node, 'srcset')) strippedMedia = true;
          } else if (isRemoteHttpRef(cur)) {
            node.removeAttribute(attr);
            strippedMedia = true;
          }
        }
        if (strippedMedia && (tag === 'video' || tag === 'audio')) {
          try {
            const media = node as HTMLMediaElement;
            if (typeof media.pause === 'function') media.pause();
            if (typeof media.load === 'function') media.load();
          } catch {
            // Ignore jsdom / media errors
          }
        } else if (strippedMedia && tag === 'source') {
          const parent = node.parentElement;
          if (parent && (parent.localName.toLowerCase() === 'video' || parent.localName.toLowerCase() === 'audio')) {
            try {
              const media = parent as HTMLMediaElement;
              if (typeof media.pause === 'function') media.pause();
              if (typeof media.load === 'function') media.load();
            } catch {
              // Ignore
            }
          }
        }
      }
    }
  }

  /**
   * What the app's script set before the person allowed it the network, read again by the
   * same rule now that it is: an address on a site the app declared (a picture, a background,
   * a stylesheet's) is set, and one on any other is refused still. The app runs while the
   * consent bar asks, so its first screen is drawn before the yes, and nothing set those again.
   */
  private applyRefusedForNet(): void {
    for (const node of this.nodes.values()) {
      if (!(node instanceof Element)) continue;
      const refused = this.refusedForNet.get(node);
      if (!refused) continue;
      this.refusedForNet.delete(node);
      const tag = node.localName.toLowerCase();
      for (const [name, value] of refused) this.applySafeAttribute(node, tag, name, value);
    }
    for (const sheet of this.styleSheets.keys()) this.writeStyleSheet(sheet);
    for (const [el, link] of this.links) {
      const told = this.linkNews.has(el);
      this.writeLinkedSheet(el, link);
      // Read again here, not loaded again: the app's script has heard of it already.
      if (!told) this.linkNews.delete(el);
    }
  }

  /**
   * Show in `frame` the address the app asked it for, if the app may have it there; empty it
   * if not. Asked again whenever the answer may have changed (the address, or what the app
   * is allowed).
   */
  private showFrame(frame: HTMLIFrameElement, wanted: string): void {
    let clean = wanted
      ? hostAttributeValue('iframe', 'src', wanted, { entryPath: this.entryPath, archive: this.archive, permissions: this.permissions, netGranted: this.netGranted })
      : null;
    // Nothing again in a frame that came to hold the embedding site's own page, and nowhere
    // again the address that brought it there.
    if (clean !== null && (isTrippedFrame(frame) || this.trippedAddresses.has(clean))) clean = null;
    if (clean === null) {
      if (frame.hasAttribute('src')) emptyFrame(frame);
    } else if (frame.getAttribute('src') !== clean) {
      frame.setAttribute('src', clean);
    }
  }

  /**
   * The frames and nested apps of the app's first markup, which sanitize.ts made: kept count
   * of as those the script makes are, and each nested app started.
   */
  adoptEmbeds(): void {
    if (!this.embeds.frames && !this.embeds.apps) return;
    for (const node of this.nodes.values()) {
      if (node instanceof HTMLIFrameElement) {
        if (this.frames.has(node)) continue;
        // The address as the app wrote it (sanitize.ts kept it beside the element), so that
        // a site allowed later is shown then.
        const wanted = node.getAttribute(FRAME_WANTED_ATTR) ?? node.getAttribute('src') ?? '';
        node.removeAttribute(FRAME_WANTED_ATTR);
        if (this.roomForFrame()) {
          this.trackFrame(node, wanted);
          this.showFrame(node, wanted);
        } else {
          // Past what the pages hold: it stays where the markup put it, with nothing in it.
          emptyFrame(node);
        }
      } else if (isNestedAppElement(node) && !this.nestedApps.has(node)) {
        if (node.getAttribute('data-softn-rewritten-object') === '1') {
          node.removeAttribute('data-softn-rewritten-object');
          this.rewrittenFlashObjects.add(node);
        }
        this.nestedApps.set(node, { running: null });
      }
    }
    this.syncNestedApps();
  }

  /** A frame the page now has: counted, and looked at whenever it loads a document and while it holds one. */
  private trackFrame(frame: HTMLIFrameElement, wanted: string): void {
    if (this.frames.has(frame)) return;
    this.frames.set(frame, wanted);
    this.budget.frames++;
    // After the frame's own look at what it loaded (host-policy.ts createHostElement).
    frame.addEventListener('load', () => this.checkFrame(frame));
    if (this.frameWatch === null) {
      // A document is in a frame from the moment it is committed, which is before `load`: a
      // page of the embedding site's that a redirect brought there was live until then.
      this.frameWatch = setInterval(() => {
        for (const held of [...this.frames.keys()]) this.checkFrame(held);
      }, FRAME_WATCH_MS);
    }
  }

  /** A frame found holding the embedding site's own page is no longer the app's to show anything in, nor is its address. */
  private checkFrame(frame: HTMLIFrameElement): void {
    if (this.disposed || !this.frames.has(frame)) return;
    if (!isTrippedFrame(frame) && !guardFrame(frame)) return;
    const wanted = this.frames.get(frame) ?? '';
    const clean = wanted
      ? hostAttributeValue('iframe', 'src', wanted, { entryPath: this.entryPath, archive: this.archive, permissions: this.permissions, netGranted: this.netGranted })
      : null;
    if (clean !== null) this.trippedAddresses.add(clean);
    this.forgetFrame(frame);
    this.callbacks.onWarning?.('A frame was emptied: the site it showed sent it to a page of the site this app is shown on, which is not shown inside an app.');
  }

  /**
   * Whether the pages of the tree have room for one more frame. This page's frames that are
   * on no page are let go of first: not the one being made again (`replacing`, which gives
   * its place to the new one), and not those made in the turn being applied, which are on no
   * page only because a turn's elements are put in place at its end.
   */
  private roomForFrame(replacing?: HTMLIFrameElement): boolean {
    const held = (): number => this.budget.frames - (replacing && this.frames.has(replacing) ? 1 : 0);
    if (held() < MAX_HOST_FRAMES) return true;
    for (const frame of [...this.frames.keys()]) {
      if (held() < MAX_HOST_FRAMES) break;
      if (frame !== replacing && !frame.isConnected && !this.turnFrames.has(frame)) this.forgetFrame(frame);
    }
    if (held() < MAX_HOST_FRAMES) return true;
    this.warnEmbedLimit(`An app's pages hold at most ${MAX_HOST_FRAMES} frames between them; the rest are left empty.`);
    return false;
  }

  /** A frame that is no longer the app's to show anything in. */
  private forgetFrame(frame: HTMLIFrameElement): void {
    if (this.frames.delete(frame)) this.budget.frames--;
    this.turnFrames.delete(frame);
    emptyFrame(frame);
    if (this.frames.size === 0 && this.frameWatch !== null) {
      clearInterval(this.frameWatch);
      this.frameWatch = null;
    }
  }

  private warnEmbedLimit(text: string): void {
    if (this.warnedEmbedLimit) return;
    this.warnedEmbedLimit = true;
    this.callbacks.onWarning?.(text);
  }

  /** End what is running in a nested app's box, a start still under way too. */
  private stopNestedApp(app: NestedApp): void {
    const running = app.running;
    app.running = null;
    if (!running) return;
    if (running.live && running.ended) {
      app.stopping = running.ended;
    }
    running.dispose();
  }

  /** Resolve a Flash SWF/ZBC source for a pending dynamic `<embed>`/`<object>` or `<object>` child `<param>`s. */
  private resolveFlashFromChildren(childIds: readonly number[]): string | null {
    const ctx = { archive: this.archive, entryPath: this.entryPath };
    for (const cid of childIds) {
      const p = this.pendingFlashParams.get(cid);
      if (p) {
        const pname = p.name.trim().toLowerCase();
        if ((pname === 'movie' || pname === 'src') && p.value) {
          const resolved = flashEmbedSource(p.value, ctx);
          if (resolved) return resolved;
        }
        continue;
      }
      const childPending = this.pendingFlashEmbeds.get(cid);
      if (childPending && childPending.tag === 'embed') {
        const rawSrc = childPending.attrs.get('src');
        if (rawSrc) {
          const resolved = flashEmbedSource(rawSrc, ctx);
          if (resolved) return resolved;
        }
        continue;
      }
      const childNode = this.nodes.get(cid);
      if (childNode && childNode instanceof Element && isNestedAppElement(childNode)) {
        const rawSrc = childNode.getAttribute('src');
        if (rawSrc) {
          const resolved = flashEmbedSource(rawSrc, ctx);
          if (resolved) return resolved;
        }
      }
    }
    return null;
  }

  /** Promote a comment placeholder `<embed>`/`<object>` to `<softn-app>` or update an already-rewritten `<object>`. */
  private tryPromoteOrUpdateFlashEmbed(id: number): boolean {
    if (!this.embeds.apps) return false;
    const ctx = { archive: this.archive, entryPath: this.entryPath };
    const pending = this.pendingFlashEmbeds.get(id);
    if (pending) {
      const tryAttr = (k: string): string | null => {
        const v = pending.attrs.get(k);
        return v ? flashEmbedSource(v, ctx) : null;
      };
      const resolvedSrc =
        pending.tag === 'embed'
          ? tryAttr('src')
          : (tryAttr('data') ?? tryAttr('src') ?? this.resolveFlashFromChildren(pending.childIds));
      if (!resolvedSrc) return false;
      const placeholder = this.nodes.get(id);
      if (!placeholder) {
        this.pendingFlashEmbeds.delete(id);
        return false;
      }
      const el = createHostElement('softn-app', undefined);
      this.nestedApps.set(el as HTMLElement, { running: null });
      if (pending.tag === 'object') {
        this.rewrittenFlashObjects.add(el);
        if (pending.childIds.length > 0) this.flashObjectChildren.set(id, [...pending.childIds]);
        const rawData = pending.attrs.get('data');
        if (rawData) this.rewrittenObjectData.set(el, rawData);
      }
      for (const [k, v] of pending.attrs) {
        if (k === 'src' || k === 'data') continue;
        this.applySafeAttribute(el, 'softn-app', k, v);
      }
      el.setAttribute('src', resolvedSrc);
      const htmlEl = el as HTMLElement;
      if (!htmlEl.style.display) htmlEl.style.display = 'block';
      const wAttr = el.getAttribute('width');
      const hAttr = el.getAttribute('height');
      if (wAttr && !htmlEl.style.width) htmlEl.style.width = /^\d+$/.test(wAttr) ? `${wAttr}px` : wAttr;
      if (hAttr && !htmlEl.style.height) htmlEl.style.height = /^\d+$/.test(hAttr) ? `${hAttr}px` : hAttr;
      el.setAttribute(NODE_ID_ATTR, String(id));
      this.pendingFlashEmbeds.delete(id);
      this.nodes.set(id, el);
      if (placeholder.parentNode) {
        placeholder.parentNode.replaceChild(el, placeholder);
      }
      return true;
    }
    const existing = this.nodes.get(id);
    if (existing && existing instanceof Element && this.rewrittenFlashObjects.has(existing)) {
      const explicitData = this.rewrittenObjectData.get(existing);
      const fromData = explicitData ? flashEmbedSource(explicitData, ctx) : null;
      const childIds = this.flashObjectChildren.get(id) ?? [];
      const nextSrc = fromData ?? this.resolveFlashFromChildren(childIds);
      if (nextSrc) {
        if (existing.getAttribute('src') !== nextSrc) {
          existing.setAttribute('src', nextSrc);
          return true;
        }
      } else if (existing.hasAttribute('src')) {
        existing.removeAttribute('src');
        return true;
      }
    }
    return false;
  }

  /**
   * Each nested app's box runs what it now names. An app is started when its box is on the
   * page, and started again when the box names another archive or another place in it; a box
   * taken off the page keeps what it runs (a tab panel put back shows it as it was) until
   * the page needs the room or forgets the box.
   */
  private isDirectExtensionBox(box: HTMLElement, source: string | null): boolean {
    if (this.rewrittenFlashObjects.has(box)) return true;
    return Boolean(source && DIRECT_EXTENSION_BINARY_RE.test(source.split(/[?#]/, 1)[0]));
  }

  private syncNestedApps(): void {
    if (this.disposed || this.nestedApps.size === 0) return;
    // Pass 1: immediately stop removed direct-extension boxes (<embed>/<object> SWFs,
    // .exe, .apk, .ipa) on DOM disconnect so rapid switching frees Worker & concurrency
    // slots instead of stranding zombie runtimes behind a black screen.
    for (const [box, app] of this.nestedApps) {
      if (box.isConnected) continue;
      const source = box.getAttribute('src');
      if (app.running?.live && (!source || this.isDirectExtensionBox(box, source))) {
        this.stopNestedApp(app);
      }
      if (!app.running?.live && !app.stopping && (!source || this.isDirectExtensionBox(box, source))) {
        this.nestedApps.delete(box);
      }
    }
    // Pass 2: start or update connected nested app boxes.
    for (const [box, app] of this.nestedApps) {
      if (!box.isConnected) continue;
      const source = box.getAttribute('src');
      const initialPath = box.getAttribute('initial-path') ?? undefined;
      if (app.running && app.running.source === source && app.running.initialPath === initialPath) continue;
      if (app.running && (app.running.source !== source || app.running.initialPath !== initialPath)) {
        app.budgetRetries = 0;
      }
      this.stopNestedApp(app);
      // Wait for any stopping run on this same box to finish tearing down its Worker and
      // releasing concurrency slots before spawning the replacement (skips superseded rapid switches).
      if (app.stopping) continue;
      if (!source || !this.callbacks.onNestedApp) continue;
      // No room now: asked again when one of this page's has gone, and a little later.
      if (!this.roomForNestedApp()) continue;
      const run = this.callbacks.onNestedApp(box, source, initialPath);
      if (!run) {
        // Not an archive the app may nest: nothing runs, and it is not asked for again as it is.
        app.running = { source, initialPath, live: false, dispose: () => undefined };
        continue;
      }
      const startTs = Date.now();
      this.budget.starts.push(startTs);
      const runningRec = { source, initialPath, live: true, dispose: () => run.dispose(), ended: run.ended };
      app.running = runningRec;
      // It holds its place from now until it has gone: one that is stopped while it starts
      // is still a Worker until its start ends.
      this.liveApps++;
      this.budget.apps++;
      void run.ended.then(() => {
        runningRec.live = false;
        if (app.stopping === run.ended) app.stopping = null;
        this.liveApps--;
        this.budget.apps--;
        if (
          !this.disposed &&
          app.running === runningRec &&
          run.shouldRetry?.() === true &&
          box.isConnected &&
          (app.budgetRetries ?? 0) < 20
        ) {
          const tsIdx = this.budget.starts.indexOf(startTs);
          if (tsIdx !== -1) this.budget.starts.splice(tsIdx, 1);
          app.budgetRetries = (app.budgetRetries ?? 0) + 1;
          app.running = null;
          this.retryNestedApps(100);
          return;
        }
        if (!box.isConnected && !app.running?.live && !app.stopping && this.isDirectExtensionBox(box, box.getAttribute('src'))) {
          this.nestedApps.delete(box);
        }
        if (!this.disposed) this.syncNestedApps();
      });
    }
  }

  /**
   * Whether one more nested app may be started now: there is room on this page and under the
   * app the person opened, and not too many were started lately. Those of this page whose
   * boxes are off it are ended for room, which is there once they have gone.
   */
  private roomForNestedApp(): boolean {
    if (this.liveApps >= MAX_NESTED_APPS || this.budget.apps >= MAX_TREE_NESTED_APPS) {
      let ending = false;
      for (const [box, app] of this.nestedApps) {
        if (!box.isConnected && app.running?.live) {
          this.stopNestedApp(app);
          ending = true;
        }
      }
      if (!ending) {
        this.warnEmbedLimit(`An app nests at most ${MAX_NESTED_APPS} apps at once, and ${MAX_TREE_NESTED_APPS} with those nested in them; the rest are not started.`);
      }
      this.retryNestedApps(1000);
      return false;
    }
    const now = Date.now();
    const starts = this.budget.starts;
    while (starts.length > 0 && now - starts[0] >= NESTED_START_WINDOW_MS) starts.shift();
    if (starts.length >= MAX_NESTED_STARTS) {
      this.warnEmbedLimit(`An app starts at most ${MAX_NESTED_STARTS} nested apps in ${NESTED_START_WINDOW_MS / 1000} seconds; the rest wait.`);
      this.retryNestedApps(starts[0] + NESTED_START_WINDOW_MS - now + 10);
      return false;
    }
    return true;
  }

  /** Look again, in a while, for a nested app that had no room. */
  private retryNestedApps(afterMs: number): void {
    if (this.disposed) return;
    const delay = Math.max(50, afterMs);
    const targetAt = Date.now() + delay;
    if (this.nestedRetry !== null) {
      if (targetAt >= this.nestedRetryAt) return;
      clearTimeout(this.nestedRetry);
      this.nestedRetry = null;
    }
    this.nestedRetryAt = targetAt;
    this.nestedRetry = setTimeout(() => {
      this.nestedRetry = null;
      this.nestedRetryAt = Number.POSITIVE_INFINITY;
      this.syncNestedApps();
    }, delay);
  }

  /** Apply a batch of `ShellOp` operations produced by a Worker VM turn. `answering`: the `answered` of the event it answers. */
  applyOps(ops: readonly ShellOp[], answering?: (eventBits: number) => void): void {
    if (this.disposed) return;
    this.typedAhead.drawing();

    // What is asked of an element that depends on where it is and what is in it, kept until
    // the turn's tree is in place. The app's document tells each parent's children at the end
    // of a turn, after every property set in it: applied as they came, a select was told
    // which option it shows before it had any (a framework that fills a select and chooses
    // in one turn showed the first), and a field was focused before it was on the page.
    const afterTree: Array<[number, string, unknown]> = [];
    let treeChanged = false;
    let layoutAffected = false;
    /** The element of the app's that had the focus as the batch began: read when an element is first told again. */
    let focused: Element | null | undefined;
    const toldAgain = (id: number, before: Node): void => {
      if (focused === undefined) focused = this.focusedInApp();
      if (focused !== null && before === focused) this.rememberMovedFocus(id, focused);
    };
    const started: Array<[string, number, unknown, unknown]> = [];
    const controlled: Array<[string, string]> = [];
    const asks: InputOp[] = [];
    const sounds: SoundOp[] = [];
    const plays: MediaOp[] = [];

    // A blob the script made an address for is kept before anything else in the turn is
    // read: the same turn that makes the address sets it on an image.
    for (const op of ops) {
      if (op[0] !== 'blob') continue;
      const [, id, type, given] = op;
      if (typeof id !== 'string') continue;
      if (piecesSize(given) > 64 * 1024 * 1024) continue;
      try {
        const bytes = piecesToBytes(given);
        if (bytes) this.archive.putRuntimeBlob(id, typeof type === 'string' ? type : '', bytes);
      } catch {
        // Not base64: nothing is kept, and the address names nothing.
      }
    }

    try {
      for (const op of ops) {
        switch (op[0]) {
          case 'blob':
            break;

          case 'sr': {
            const [, hostId, rootId] = op;
            if (!Number.isInteger(hostId) || !Number.isInteger(rootId) || hostId <= 1 || rootId <= 1) break;
            // On an element the app made, never on the page's own (its root, its body)
            // and never on a host-managed `<softn-app>` container box (which owns a closed ShadowRoot).
            const hostEl = this.nodes.get(hostId);
            if (!(hostEl instanceof Element) || isNestedAppElement(hostEl) || typeof hostEl.attachShadow !== 'function') break;
            let root = hostEl.shadowRoot && this.shadowRoots.has(hostEl.shadowRoot) ? hostEl.shadowRoot : null;
            if (!root) {
              // As many as a page has a use for, and counted with its nodes.
              if (this.shadowRoots.size >= MAX_SHADOW_ROOTS || (!this.nodes.has(rootId) && this.nodes.size >= MAX_HOST_NODES)) break;
              try {
                // Open, on the page: what is inside is the app's, and the page reads it as it
                // reads the rest of the app (to find the element an event happened on).
                root = hostEl.attachShadow({ mode: 'open' });
              } catch {
                // An element the browser attaches none to.
                break;
              }
              this.shadowRoots.add(root);
              // What does not leave a shadow tree is listened for inside it; what does is heard on the page.
              for (const { type, fn, capture } of this.listening) {
                if (!COMPOSED_EVENTS.has(type)) {
                  root.addEventListener(type, fn, PASSIVE_EVENTS.has(type) ? { capture, passive: true } : capture);
                }
              }
            }
            const prevRoot = this.nodes.get(rootId);
            if (prevRoot && prevRoot !== root) this.releaseNodeResources(prevRoot);
            this.rootIds.set(root, rootId);
            this.nodes.set(rootId, root);
            layoutAffected = true;
            break;
          }

          case 'unblob':
            if (typeof op[1] === 'string') this.archive.dropRuntimeBlob(op[1]);
            break;

          case 'img':
            if (typeof op[1] === 'string' && typeof op[2] === 'string') this.preloadImage(op[1], op[2], op[3] === 'anonymous');
            break;

          case 'anim':
            // After the tree: the element it animates may have been made in this same turn.
            if (typeof op[1] === 'string' && typeof op[2] === 'number') started.push([op[1], op[2], op[3], op[4]]);
            break;

          case 'anim-ctl':
            if (typeof op[1] === 'string' && typeof op[2] === 'string') controlled.push([op[1], op[2]]);
            break;

          case 'canvas-blob': {
            const [, token, id, type, quality] = op;
            if (typeof token !== 'string') break;
            const answer = (bytes: Uint8Array | null, kind = '') => {
              if (!this.disposed) this.callbacks.onEvent(-1, 'softn:canvas', bytes ? { token, base64: bytesToBase64(bytes), kind } : { token }, []);
            };
            const canvas = this.nodes.get(id);
            // A picture of what the app drew from its own files and its own bytes. Not of a
            // canvas a picture from the network went into: the browser fetched that one with
            // the person's cookies for its site, and from the embedding page's own site it
            // would be read back whole (the browser's own rule stops only other sites'). And a
            // few at a time: each is a picture encoded on the page's thread.
            if (!(canvas instanceof HTMLCanvasElement) || typeof canvas.toBlob !== 'function' || this.unreadable.has(canvas) || this.encoding >= MAX_CANVAS_ENCODES) {
              answer(null);
              break;
            }
            const kind = type === 'image/jpeg' || type === 'image/webp' ? type : 'image/png';
            this.encoding++;
            let told = false;
            const tell = (bytes: Uint8Array | null, was = '') => {
              if (told) return;
              told = true;
              this.encoding--;
              answer(bytes, was);
            };
            try {
              canvas.toBlob(
                (blob) => {
                  if (!blob || blob.size > MAX_CANVAS_FILE_BYTES) tell(null);
                  else void readFile(blob as File).then((bytes) => tell(bytes, blob.type), () => tell(null));
                },
                kind,
                typeof quality === 'number' && quality >= 0 && quality <= 1 ? quality : undefined
              );
            } catch {
              // A canvas with a picture drawn into it that is not the app's to read back.
              tell(null);
            }
            break;
          }

          case 'save': {
            // Only just after a click or a key of the person's in the app, and one file for
            // each: an app saves nothing by itself, and not a stream of files for one click.
            if (typeof op[1] !== 'string' || performance.now() - this.lastActivation > ACTIVATION_MS) break;
            const blob = this.archive.getRuntimeBlob(op[1]);
            if (!blob) break;
            this.lastActivation = Number.NEGATIVE_INFINITY;
            // The press that asked is spent with it: its key going up, the click its pointer
            // going down ends in, are not a second word for a second file.
            this.quietUntil = performance.now() + SAME_PRESS_MS;
            this.callbacks.onSaveRequest?.({ name: typeof op[2] === 'string' ? op[2] : '', type: blob.type, bytes: blob.bytes });
            break;
          }

          case 'print': {
            // As a save: at the person's word only, and once for each.
            if (performance.now() - this.lastActivation > ACTIVATION_MS) break;
            this.lastActivation = Number.NEGATIVE_INFINITY;
            this.quietUntil = performance.now() + SAME_PRESS_MS;
            this.callbacks.onPrintRequest?.();
            break;
          }

          case 'e': {
            const [, id, rawTag, attrs, rawNs] = op;
            if (!Number.isInteger(id) || id <= 1 || typeof rawTag !== 'string') break;
            // The page is the embedding page's to lay out and paint: past a size no app's page
            // has a use for, it is not grown.
            if (!this.nodes.has(id) && this.nodes.size >= MAX_HOST_NODES) break;
            layoutAffected = true;
            const ns = rawNs === 'svg' || rawNs === 'math' ? rawNs : undefined;
            // The element's own name, by the host's rule (host-policy.ts): none for what the
            // page does not get, whatever prefix or case the operation spelled it with.
            // Rewrite dynamically created archive-local Flash `<embed src="*.swf">` / `<object data="*.swf">`
            // into a host-managed `<softn-app>` box; remote or non-Flash embeds stay blocked.
            const rawLowerTag = rawTag.trim().toLowerCase();
            this.pendingFlashEmbeds.delete(id);
            this.pendingFlashParams.delete(id);
            this.flashObjectChildren.delete(id);
            const lowerAttrs = new Map<string, string>();
            if (attrs && typeof attrs === 'object') {
              for (const [k, v] of Object.entries(attrs as Record<string, unknown>)) {
                if (typeof v === 'string') lowerAttrs.set(k.toLowerCase(), v);
              }
            }
            let rewrittenFlashSrc: string | null = null;
            if (!ns && this.embeds.apps && (rawLowerTag === 'embed' || rawLowerTag === 'object')) {
              const candidate =
                rawLowerTag === 'embed'
                  ? (lowerAttrs.get('src') ?? null)
                  : (lowerAttrs.get('data') ?? lowerAttrs.get('src') ?? null);
              if (candidate) {
                rewrittenFlashSrc = flashEmbedSource(candidate, { archive: this.archive, entryPath: this.entryPath });
              }
            }
            let name = rewrittenFlashSrc ? 'softn-app' : hostElementName(rawTag, ns, this.embeds);
            // No more frames than the pages hold (roomForFrame). One told again (moved) gives
            // its place to the element made for it here.
            if (name === 'iframe' && !ns) {
              const toldFrame = this.nodes.get(id);
              if (!this.roomForFrame(toldFrame instanceof HTMLIFrameElement ? toldFrame : undefined)) name = null;
            }
            if (!ns && this.embeds.apps && rawLowerTag === 'param') {
              this.pendingFlashParams.set(id, {
                name: lowerAttrs.get('name') ?? '',
                value: lowerAttrs.get('value') ?? '',
              });
            }
            if (name === null) {
              const prevBlocked = this.nodes.get(id);
              if (prevBlocked) this.releaseNodeResources(prevBlocked);
              this.nodes.set(id, document.createComment('blocked'));
              if (!ns && this.embeds.apps && (rawLowerTag === 'embed' || rawLowerTag === 'object')) {
                this.pendingFlashEmbeds.set(id, { tag: rawLowerTag, attrs: lowerAttrs, childIds: [] });
              }
              break;
            }
            const lower = name.toLowerCase();
            // A canvas told again (moved, or put on the page after it was drawn on off it) keeps
            // what is drawn on it, as a canvas that moves does: made again, it was blank.
            const told = this.nodes.get(id);
            if (!ns && lower === 'canvas' && told instanceof HTMLCanvasElement) {
              // Moved, it loses the focus as any element taken off the page does.
              toldAgain(id, told);
              this.offPage2d.delete(id);
              const given = attrs && typeof attrs === 'object' ? (attrs as Record<string, unknown>) : {};
              for (const attr of Array.from(told.attributes)) {
                if (!attr.name.startsWith('data-softn-') && !(attr.name in given)) told.removeAttribute(attr.name);
              }
              for (const [k, v] of Object.entries(given)) {
                const value = typeof v === 'string' ? v : null;
                // Its size set again to what it is would clear it. Compared with the size it has:
                // at the default size (300 by 150) it has no such attribute.
                if ((k === 'width' || k === 'height') && value !== null && String(k === 'width' ? told.width : told.height) === value.trim()) continue;
                this.applySafeAttribute(told, lower, k, value);
              }
              if (!this.measuredIds.has(id) && this.measuredIds.size < HostDomPatcher.MAX_MEASURED_IDS) {
                this.measuredIds.add(id);
                this.resizeObserver?.observe(told);
              }
              this.scheduleBoxMeasure();
              break;
            }
            // An audio or video element told again goes on as it is: one that plays apart from the page is put on it, or moves.
            if (!ns && (lower === 'audio' || lower === 'video') && told instanceof HTMLMediaElement && told.localName === lower && this.media.has(told)) {
              toldAgain(id, told);
              const given = attrs && typeof attrs === 'object' ? (attrs as Record<string, unknown>) : {};
              for (const attr of Array.from(told.attributes)) if (attr.name !== NODE_ID_ATTR && !(attr.name in given)) told.removeAttribute(attr.name);
              for (const [k, v] of Object.entries(given)) {
                // The same address set again would have it begin anew.
                if (k === 'src' && typeof v === 'string' && told.hasAttribute('src') && told.getAttribute('src') === this.hostValue(told, lower, k, v)) continue;
                this.applySafeAttribute(told, lower, k, typeof v === 'string' ? v : null);
              }
              break;
            }
            // A `<link>` is a `<style>` here, filled by the host when it names a stylesheet of
            // the app's; the page never fetches what a link names.
            const isLink = !ns && lower === 'link';
            const el = isLink ? document.createElement('style') : createHostElement(name, ns);
            if (isLink) this.links.set(el, { rel: '', href: '' });
            else if (lower === 'style') this.styleSheets.set(el, []);
            if (el instanceof HTMLIFrameElement) {
              // The one it replaces is let go of first, so the count is never past the bound.
              const before = this.nodes.get(id);
              if (before instanceof HTMLIFrameElement && this.frames.has(before)) this.forgetFrame(before);
              this.trackFrame(el, '');
              this.turnFrames.add(el);
            } else if (isNestedAppElement(el)) this.nestedApps.set(el, { running: null });
            else if (!ns && lower.startsWith('softn-')) {
              this.attachUiExtensionHooks(el, lower);
              this.callbacks.onCustomTag?.(lower);
            }
            if (attrs && typeof attrs === 'object') {
              for (const [k, v] of Object.entries(attrs)) {
                if (rewrittenFlashSrc && (k.toLowerCase() === 'src' || k.toLowerCase() === 'data')) continue;
                this.applySafeAttribute(el, lower, k, typeof v === 'string' ? v : null);
              }
            }
            if (rewrittenFlashSrc && isNestedAppElement(el)) {
              el.setAttribute('src', rewrittenFlashSrc);
              if (!el.style.display) el.style.display = 'block';
              if (rawLowerTag === 'object') {
                this.rewrittenFlashObjects.add(el);
                const rawData = lowerAttrs.get('data');
                if (rawData) this.rewrittenObjectData.set(el, rawData);
              }
            }
            if (isNestedAppElement(el)) {
              const wAttr = el.getAttribute('width');
              const hAttr = el.getAttribute('height');
              if (!el.style.display) el.style.display = 'block';
              if (wAttr && !el.style.width) el.style.width = /^\d+$/.test(wAttr) ? `${wAttr}px` : wAttr;
              if (hAttr && !el.style.height) el.style.height = /^\d+$/.test(hAttr) ? `${hAttr}px` : hAttr;
            }
            // A video or audio element made with `muted` is muted, as one the page's parser makes
            // is. Set on an element made by script the attribute sets only `defaultMuted`: a
            // `<video autoplay muted loop>` was not muted, and a browser does not start one with sound.
            if (el instanceof HTMLMediaElement && el.hasAttribute('muted')) el.muted = true;
            el.setAttribute(NODE_ID_ATTR, String(id));
            // An element told again (it was moved) is made again: release resources of the prior node.
            const before = this.nodes.get(id);
            if (before) {
              toldAgain(id, before);
              this.releaseNodeResources(before, id);
            }
            this.nodes.set(id, el);
            if (el instanceof HTMLMediaElement) this.media.adopt(id, el);
            // Measured before: the element it is now is observed and measured (the one before was).
            if (
              (el instanceof HTMLCanvasElement && this.measuredIds.size < HostDomPatcher.MAX_MEASURED_IDS) ||
              this.measuredIds.has(id) ||
              (this.sweptMeasured.delete(id) && this.measuredIds.size < HostDomPatcher.MAX_MEASURED_IDS)
            ) {
              if (before instanceof Element) this.resizeObserver?.unobserve(before);
              this.measuredIds.add(id);
              this.resizeObserver?.observe(el);
              this.scheduleBoxMeasure();
            } else if (this.newIds && this.newIds.size < MAX_NEW_MEASURED) this.newIds.add(id);
            break;
          }

          case 'x': {
            const [, id, rawText] = op;
            if (!Number.isInteger(id) || id <= 1) break;
            layoutAffected = true;
            const text = typeof rawText === 'string' ? rawText : String(rawText ?? '');
            const existing = this.nodes.get(id);
            if (existing && existing.nodeType === Node.TEXT_NODE) {
              existing.nodeValue = text;
              // Coalesce `<style>` text updates once per batch instead of re-sanitizing per text node.
              const sheet = this.sheetOf(id);
              if (sheet) this.dirtyStyleSheets.add(sheet);
            } else if (existing || this.nodes.size < MAX_HOST_NODES) {
              const tn = document.createTextNode(text);
              if (existing) {
                this.releaseNodeResources(existing, id);
                if (existing.parentNode) existing.parentNode.replaceChild(tn, existing);
              }
              this.nodes.set(id, tn);
            }
            break;
          }

          case 'm': {
            const [, id] = op;
            if (Number.isInteger(id) && id > 1 && !this.nodes.has(id) && this.nodes.size < MAX_HOST_NODES) {
              this.nodes.set(id, document.createComment(''));
            }
            break;
          }

          case 'a': {
            const [, id, name, val] = op;
            if (typeof name !== 'string') break;
            layoutAffected = true;
            const value = typeof val === 'string' ? val : null;
            // The head is the host's own element, kept out of sight: nothing of it is the app's to set.
            if (id === GUEST_HEAD_ID) break;
            if (id === 0 || id === GUEST_HTML_ID || id === 1) {
              const root = id === 1 ? this.viewportEl : this.docRootEl;
              const lowerName = name.toLowerCase();
              if (lowerName.startsWith('data-softn-')) break;
              if (ROOT_ATTRIBUTE.test(lowerName)) {
                if (value === null) root.removeAttribute(lowerName);
                else root.setAttribute(lowerName, value);
              } else if (id === 1 && lowerName === 'style') {
                if (value === null) root.removeAttribute('style');
                else root.setAttribute('style', this.sanitizeInlineStyleCached(value));
              } else if ((id === 0 || id === GUEST_HTML_ID) && lowerName === 'style') {
                // Allow CSS custom properties (`--*`) on `document.documentElement` so theme
                // variables work without letting guest CSS override container box layout.
                const nextProps = new Map<string, string>();
                if (value) {
                  const sanitized = sanitizeContainerCss(value, this.entryPath, this.archive, this.permissions, this.netGranted, 'inline', this.fontScope);
                  for (const decl of splitTopLevelCss(sanitized, ';')) {
                    const colon = decl.indexOf(':');
                    if (colon <= 0) continue;
                    const prop = decl.slice(0, colon).trim();
                    const propVal = decl.slice(colon + 1).trim();
                    if (/^--[A-Za-z0-9_-]+$/.test(prop) && !prop.startsWith('--softn-') && propVal) {
                      nextProps.set(prop, propVal);
                    }
                  }
                }
                for (const oldProp of this.guestRootCustomProps) {
                  if (!nextProps.has(oldProp)) {
                    this.docRootEl.style.removeProperty(oldProp);
                    this.guestRootCustomProps.delete(oldProp);
                  }
                }
                for (const [prop, propVal] of nextProps) {
                  this.docRootEl.style.setProperty(prop, propVal);
                  this.guestRootCustomProps.add(prop);
                }
              }
              break;
            }
            const pendingParam = this.pendingFlashParams.get(id);
            if (pendingParam) {
              const lk = name.toLowerCase();
              if (lk === 'name') pendingParam.name = value ?? '';
              else if (lk === 'value') pendingParam.value = value ?? '';
              if (pendingParam.parentId !== undefined) {
                const parentPending = this.pendingFlashEmbeds.get(pendingParam.parentId);
                const parentChildren = parentPending
                  ? parentPending.childIds
                  : this.flashObjectChildren.get(pendingParam.parentId);
                if (!parentChildren || !parentChildren.includes(id)) {
                  pendingParam.parentId = undefined;
                } else if (this.tryPromoteOrUpdateFlashEmbed(pendingParam.parentId)) {
                  treeChanged = true;
                }
              }
              break;
            }
            const pendingEmbed = this.pendingFlashEmbeds.get(id);
            if (pendingEmbed) {
              const lk = name.toLowerCase();
              if (value === null) pendingEmbed.attrs.delete(lk);
              else pendingEmbed.attrs.set(lk, value);
              if (pendingEmbed.parentId !== undefined) {
                const parentPending = this.pendingFlashEmbeds.get(pendingEmbed.parentId);
                const parentChildren = parentPending
                  ? parentPending.childIds
                  : this.flashObjectChildren.get(pendingEmbed.parentId);
                if (!parentChildren || !parentChildren.includes(id)) {
                  pendingEmbed.parentId = undefined;
                  if (this.tryPromoteOrUpdateFlashEmbed(id)) {
                    treeChanged = true;
                  }
                } else if (this.tryPromoteOrUpdateFlashEmbed(pendingEmbed.parentId)) {
                  treeChanged = true;
                }
              } else if (this.tryPromoteOrUpdateFlashEmbed(id)) {
                treeChanged = true;
              }
              break;
            }
            const target = this.nodes.get(id);
            if (target && target.nodeType === Node.ELEMENT_NODE) {
              const el = target as Element;
              if (this.rewrittenFlashObjects.has(el) && name.toLowerCase() === 'data') {
                if (value === null) this.rewrittenObjectData.delete(el);
                else this.rewrittenObjectData.set(el, value);
                if (this.tryPromoteOrUpdateFlashEmbed(id)) treeChanged = true;
                break;
              }
              this.applySafeAttribute(el, this.links.has(el) ? 'link' : el.localName.toLowerCase(), name, value);
            }
            break;
          }

          case 'c': {
            const [, parentId, childIds] = op;
            if (!Array.isArray(childIds)) break;
            if (parentId === 0 || parentId === GUEST_HTML_ID) break;
            treeChanged = true;
            layoutAffected = true;
            const pendingObj = this.pendingFlashEmbeds.get(parentId);
            if (pendingObj && pendingObj.tag === 'object') {
              const validIds = childIds.filter((cid) => Number.isInteger(cid));
              const validSet = new Set(validIds);
              for (const oldCid of pendingObj.childIds) {
                if (!validSet.has(oldCid)) {
                  const p = this.pendingFlashParams.get(oldCid);
                  if (p && p.parentId === parentId) p.parentId = undefined;
                  const childEmb = this.pendingFlashEmbeds.get(oldCid);
                  if (childEmb && childEmb.parentId === parentId) childEmb.parentId = undefined;
                }
              }
              pendingObj.childIds = validIds;
              for (const cid of validIds) {
                const p = this.pendingFlashParams.get(cid);
                if (p) p.parentId = parentId;
                const childEmb = this.pendingFlashEmbeds.get(cid);
                if (childEmb && childEmb.tag === 'embed') childEmb.parentId = parentId;
              }
              this.tryPromoteOrUpdateFlashEmbed(parentId);
              break;
            }
            const parent = parentId === 1 ? this.viewportEl : this.nodes.get(parentId);
            if (!parent || (parent.nodeType !== Node.ELEMENT_NODE && parent.nodeType !== Node.DOCUMENT_FRAGMENT_NODE)) {
              break;
            }
            if (parent.nodeType === Node.ELEMENT_NODE && this.rewrittenFlashObjects.has(parent as Element)) {
              const validIds = childIds.filter((cid) => Number.isInteger(cid));
              const validSet = new Set(validIds);
              const prevIds = this.flashObjectChildren.get(parentId) ?? [];
              for (const oldCid of prevIds) {
                if (!validSet.has(oldCid)) {
                  const p = this.pendingFlashParams.get(oldCid);
                  if (p && p.parentId === parentId) p.parentId = undefined;
                  const childEmb = this.pendingFlashEmbeds.get(oldCid);
                  if (childEmb && childEmb.parentId === parentId) childEmb.parentId = undefined;
                }
              }
              this.flashObjectChildren.set(parentId, validIds);
              for (const cid of validIds) {
                const p = this.pendingFlashParams.get(cid);
                if (p) p.parentId = parentId;
                const childEmb = this.pendingFlashEmbeds.get(cid);
                if (childEmb && childEmb.tag === 'embed') childEmb.parentId = parentId;
              }
              this.tryPromoteOrUpdateFlashEmbed(parentId);
              break;
            }
            if (this.links.has(parent as Element)) break;
            if (this.styleSheets.has(parent as Element)) {
              this.setStyleSheetTextIds(parent as Element, childIds.filter((cid) => Number.isInteger(cid)));
              this.dirtyStyleSheets.add(parent as Element);
              break;
            }
            // Defense-in-depth: never reconcile raw child text into an untracked <style> element.
            if (parent.nodeType === Node.ELEMENT_NODE && (parent as Element).localName.toLowerCase() === 'style') {
              break;
            }
            this.reconcileChildren(parent as Element, childIds);
            break;
          }

          case 'p': {
            const [, id, prop, val] = op;
            if (prop === 'measure' || prop === 'scrollTop' || prop === 'scrollLeft' || prop === 'scroll') {
              layoutAffected = true;
            }
            if (TREE_PROPERTIES.has(prop)) afterTree.push([id, prop, val]);
            else this.applyProperty(id, prop, val);
            break;
          }

          case 'l': {
            const [, eventType] = op;
            this.ensureEventListener(eventType);
            break;
          }

          case 't': {
            this.callbacks.onTitleChange?.(hostTitle(op[1]));
            break;
          }

          case 'n': {
            this.callbacks.onNavigate?.(op[1]);
            break;
          }

          case 'k2d': {
            const [, canvasId, width, height, cmds] = op;
            this.drawnWith(canvasId, cmds);
            const node = this.nodes.get(canvasId) ?? this.offPageCanvas(canvasId);
            if (node && node instanceof HTMLCanvasElement) {
              const area = node.width * node.height;
              this.replayCanvas2D(node, width, height, cmds);
              this.keepOffPage(canvasId, node, area);
            }
            break;
          }

          case 'k2dgone': {
            const node = this.nodes.get(op[1]);
            if (node instanceof HTMLCanvasElement && !node.isConnected) this.releaseCanvas(op[1], node);
            break;
          }

          case 'k2dreset': {
            this.drawnWith(op[1], []);
            const node = this.nodes.get(op[1]) ?? this.offPageCanvas(op[1]);
            if (node && node instanceof HTMLCanvasElement) {
              const area = node.width * node.height;
              const w = canvasSide(op[2]);
              const h = canvasSide(op[3]);
              if (w > 0) node.width = w;
              if (h > 0) node.height = h;
              this.keepOffPage(op[1], node, area);
            }
            break;
          }

          case '3d': {
            const [, canvasId, threeOps] = op;
            const node = this.nodes.get(canvasId);
            if (node && node instanceof HTMLCanvasElement) {
              this.unreadable.add(node);
              this.callbacks.onThreeOps?.(node, canvasId, threeOps);
            }
            break;
          }

          case 'input':
            asks.push(op);
            break;

          case 'media':
            plays.push(op);
            break;

          case 'sound':
            sounds.push(op);
            break;
        }
      }
    } finally {
      // Flush coalesced `<style>` updates once per batch (after all child text/reconcile ops).
      if (this.dirtyStyleSheets.size > 0) {
        const dirty = [...this.dirtyStyleSheets];
        this.dirtyStyleSheets.clear();
        for (const sheet of dirty) {
          if (this.styleSheets.has(sheet)) this.writeStyleSheet(sheet);
        }
      }
      // Always re-sanitize written & shadow stylesheets even if an op threw mid-batch so a
      // `:host` rule from a guest shadow root can never survive inside `pageRoot`.
      if (this.writtenSheets.size > 0) {
        const written = [...this.writtenSheets];
        this.writtenSheets.clear();
        const families = this.fontScope?.families.size ?? 0;
        for (const [sheet, familiesThen] of written) {
          if (this.cssScope(sheet) !== 'shadow') continue;
          // Written in a shadow tree already, with the fonts there are now: written again, it
          // reads the same (each such sheet was read twice in every batch it changed in).
          if (this.shadowSheets.has(sheet) && familiesThen === families) continue;
          const link = this.links.get(sheet);
          if (link) this.writeLinkedSheet(sheet, link);
          else if (this.styleSheets.has(sheet)) this.writeStyleSheet(sheet);
        }
        this.writtenSheets.clear();
      }
      if (treeChanged) {
        for (const sheet of [...this.shadowSheets]) {
          if (this.cssScope(sheet) === 'shadow') continue;
          this.shadowSheets.delete(sheet);
          const link = this.links.get(sheet);
          if (link) this.writeLinkedSheet(sheet, link);
          else if (this.styleSheets.has(sheet)) this.writeStyleSheet(sheet);
          else sheet.textContent = '';
        }
        this.writtenSheets.clear();
        if (this.shadowRoots.size >= this.rootsAtSweep + SWEEP_ROOTS_EVERY) this.sweepShadowRoots();
      }
      if (layoutAffected) this.cachedOriginBox = null;
    }
    if (this.nodes.size >= this.nodesAtSweep + this.sweepNodesEvery) this.sweepNodes();
    this.limitOffPageCanvases();
    // With the turn's tree in place: a nested app whose box reached the page, or names another archive, is started.
    this.turnFrames.clear();
    this.syncNestedApps();

    // Before what the turn itself asked of the focus, which comes after.
    this.restoreMovedFocus();
    for (const [id, prop, val] of afterTree) this.applyProperty(id, prop, val);
    for (const [key, id, frames, timing] of started) this.startAnimation(key, id, frames, timing);
    for (const [key, action] of controlled) this.controlAnimation(key, action);
    this.typedAhead.drawn(answering, this.focusedInApp());
    this.input.checkElement();
    for (const op of asks) this.input.take(op);
    for (const op of plays) this.media.take(op, this.nodes);
    if (sounds.length > 0) this.callbacks.onSound?.(sounds, (id) => this.nodes.get(id));

    if (this.linkNews.size > 0) {
      const news = [...this.linkNews];
      this.linkNews.clear();
      for (const [el, type] of news) {
        const id = Number(el.getAttribute(NODE_ID_ATTR));
        if (Number.isInteger(id) && id > 1 && this.nodes.get(id) === el) this.callbacks.onEvent(id, type, {}, []);
      }
    }

    if (layoutAffected && (this.measuredIds.size > 0 || this.newIds?.size || this.hidden.size > 0)) {
      this.scheduleBoxMeasure();
    }
  }

  /** What the page gives an attribute for what the app wrote. */
  private hostValue(el: Element, lowerTag: string, name: string, val: string): string | null {
    return hostAttributeValue(lowerTag, name, val, {
      entryPath: this.entryPath,
      archive: this.archive,
      permissions: this.permissions,
      netGranted: this.netGranted,
      ns: el.namespaceURI === MATH_NS ? 'math' : el.namespaceURI === SVG_NS ? 'svg' : undefined,
      fontScope: this.fontScope,
      hasArtifact: this.hasArtifact,
      savedLogins: this.savedLogins,
    });
  }

  /** Set or remove an attribute the app asked for, by the host's rule (host-policy.ts). */
  private applySafeAttribute(el: Element, lowerTag: string, name: string, val: string | null): void {
    if (name.toLowerCase() === 'src' && el instanceof HTMLMediaElement) this.media.given(el, val);
    const lowerName = name.toLowerCase();
    if (lowerName === NODE_ID_ATTR) return;
    if (lowerName === 'popover') {
      if (val === null) el.removeAttribute(POPOVER_ATTR);
      else el.setAttribute(POPOVER_ATTR, popoverKind(val));
      return;
    }

    // A password field says it takes no saved login before it is one, and the app does not take that back.
    if (!this.savedLogins) {
      if (isLoginHint(el, lowerName)) return;
      if (val !== null && el instanceof HTMLInputElement && isPasswordType(lowerName, val)) withholdSavedLogins(el);
    }

    // Three sends backing dimensions in the DOM batch before its bitmap arrives.
    // Even reassigning the same width clears a 2D surface. Keep the old picture
    // until presentWebGLFrame can resize and draw in one task. CSS sizing and
    // regular canvas attribute updates (including Canvas2D resets) stay immediate.
    if (lowerTag === 'canvas' && (lowerName === 'width' || lowerName === 'height') &&
        val !== null && el instanceof HTMLCanvasElement && this.bitmapContexts.has(el) &&
        el.hasAttribute('data-game-renderer')) return;

    // A `<link>`: only what decides which sheet it is. The `<style>` standing in for it
    // takes `media` as a link does; nothing else of a link means anything here.
    const link = this.links.get(el);
    if (link) {
      if (lowerName === 'rel') link.rel = val ?? '';
      else if (lowerName === 'href') link.href = val ?? '';
      else if (lowerName === 'disabled') link.off = val !== null;
      else if (
        lowerName === 'media' ||
        lowerName === 'title' ||
        lowerName === 'id' ||
        lowerName === 'class' ||
        (lowerName.startsWith('data-') && !lowerName.startsWith('data-softn-'))
      ) {
        if (val === null) el.removeAttribute(lowerName);
        else el.setAttribute(lowerName, val);
        return;
      } else return;
      this.writeLinkedSheet(el, link);
      return;
    }

    // A frame: its address is shown by showFrame, which is asked again when what the app is
    // allowed changes; and what the host itself set on it is never taken off. Taken off, the
    // sandbox would be gone from the next document the frame showed.
    if (el instanceof HTMLIFrameElement && this.frames.has(el)) {
      if (lowerName === 'src') {
        this.frames.set(el, val ?? '');
        this.showFrame(el, val ?? '');
        return;
      }
      if (val === null && lowerName === 'sandbox') {
        el.setAttribute('sandbox', frameSandbox());
        return;
      }
      if (val === null && lowerName === 'allow') {
        el.setAttribute('allow', FRAME_ALLOW);
        return;
      }
      if (val === null && lowerName === 'referrerpolicy') {
        el.setAttribute('referrerpolicy', FRAME_REFERRER_DEFAULT);
        return;
      }
      // The host's own, as the sandbox is: with it off, the next document the frame showed
      // had the person's cookies for its site.
      if (lowerName === FRAME_CREDENTIALLESS) return;
    } else if (lowerTag === 'iframe' && el.namespaceURI !== SVG_NS && el.namespaceURI !== MATH_NS) {
      // A frame that is no longer the app's (let go of for room): nothing more is set on it.
      return;
    }

    if (val === null) {
      this.refusedForNet.get(el)?.delete(name);
      if (lowerName === 'xlink:href' && el.namespaceURI === SVG_NS) {
        el.removeAttributeNS('http://www.w3.org/1999/xlink', 'href');
      }
      el.removeAttribute(name);
      if (isNestedAppElement(el) && (lowerName === 'width' || lowerName === 'height')) {
        (el as HTMLElement).style[lowerName] = '';
      }
      if (isLinkElement(lowerTag)) this.holdLink(el);
      // An image no longer asked for with CORS (or with no address): loaded as any other.
      if (lowerTag === 'img' && el instanceof HTMLImageElement && (lowerName === 'crossorigin' || lowerName === 'src')) {
        const wanted = this.wantedSrc.get(el);
        this.cancelReadable(el);
        if (lowerName === 'crossorigin' && wanted) {
          // Re-check against current permissions in case `net` was revoked after `src` was set.
          const safe = sanitizeHostAssetUrl('src', wanted, 'img', this.entryPath, this.archive, this.permissions, this.netGranted);
          if (safe !== null) el.setAttribute('src', safe);
          else el.removeAttribute('src');
        }
      }
      return;
    }

    const clean =
      lowerName === 'style'
        ? this.sanitizeInlineStyleCached(val)
        : this.hostValue(el, lowerTag, name, val);
    // An address of another site's refused (or a part of the value taken out) before the app
    // was allowed the network: kept, to be read again when it is (applyRefusedForNet).
    if (!this.netGranted && clean !== val && /(?:https?:)?\/\//i.test(val)) {
      let refused = this.refusedForNet.get(el);
      if (!refused) this.refusedForNet.set(el, (refused = new Map()));
      refused.set(name, val);
    } else {
      this.refusedForNet.get(el)?.delete(name);
    }
    // An image on the page asked for with CORS: fetched by the page and shown from a blob of
    // what came (loadReadable), so that a canvas it is drawn into is read back, toBlob too.
    // Shown from its own address, where a redirect took it was not the page's to know.
    if (lowerTag === 'img' && el instanceof HTMLImageElement && el.namespaceURI !== SVG_NS) {
      if (lowerName === 'src') {
        if (el.hasAttribute('crossorigin') && val !== null && /^https?:|^\/\//i.test(val.trim())) {
          const trimmedVal = val.trim();
          const normalizedVal = trimmedVal.startsWith('//') ? `https:${trimmedVal}` : trimmedVal;
          this.readableImage(el, clean && /^https?:/i.test(clean) ? clean : normalizedVal);
          return;
        }
        this.cancelReadable(el);
      } else if (lowerName === 'crossorigin' && clean !== null) {
        el.setAttribute('crossorigin', clean);
        const wanted = this.wantedSrc.get(el) ?? el.getAttribute('src');
        if (wanted && /^https?:/i.test(wanted)) this.readableImage(el, wanted);
        return;
      }
    }
    try {
      if (clean === null) {
        if (lowerName === 'xlink:href' && el.namespaceURI === SVG_NS) {
          el.removeAttributeNS('http://www.w3.org/1999/xlink', 'href');
        }
        el.removeAttribute(name);
        if (isNestedAppElement(el) && (lowerName === 'width' || lowerName === 'height')) {
          (el as HTMLElement).style[lowerName] = '';
        }
      } else if (lowerName === 'xlink:href' && el.namespaceURI === SVG_NS) {
        el.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', clean);
      } else {
        el.setAttribute(name, clean);
        if (isNestedAppElement(el) && (lowerName === 'width' || lowerName === 'height')) {
          (el as HTMLElement).style[lowerName] = /^\d+$/.test(clean) ? `${clean}px` : clean;
        }
      }
    } catch {
      // Ignore invalid attribute names
    }
    if (lowerName === 'class') {
      if (el.classList.contains('softn-drag-surface')) {
        el.addEventListener('touchmove', preventDragFling, { passive: false });
      } else {
        el.removeEventListener('touchmove', preventDragFling);
      }
    }
    if (isLinkElement(lowerTag)) this.holdLink(el);
  }

  /** An image of the page's loaded as one the app may read: fetched, and shown from a blob of what came; told `error` if it cannot be. */
  private readableImage(img: HTMLImageElement, address: string): void {
    const token = (this.readableTokens.get(img) ?? 0) + 1;
    this.readableTokens.set(img, token);
    this.wantedSrc.set(img, address);
    // Nothing loaded from its address meanwhile: what shows is what can be read.
    img.removeAttribute('src');
    this.loadReadable(img, address, () => this.readableTokens.get(img) === token);
  }

  /** The images of the app's first markup asked for with CORS (sanitize.ts marks them): each loaded as one the app may read. */
  adoptReadableImages(root: ParentNode): void {
    for (const img of Array.from(root.querySelectorAll(`img[${READABLE_ATTR}]`))) {
      const address = img.getAttribute(READABLE_ATTR);
      img.removeAttribute(READABLE_ATTR);
      if (img instanceof HTMLImageElement && address) this.readableImage(img, address);
    }
  }

  /** An image's readable load, if one is under way, is no longer wanted. */
  private cancelReadable(img: HTMLImageElement): void {
    const controller = this.readableAborts.get(img);
    if (controller) {
      this.readableAborts.delete(img);
      controller.abort();
    }
    if (!this.wantedSrc.has(img)) return;
    this.wantedSrc.delete(img);
    this.readableTokens.set(img, (this.readableTokens.get(img) ?? 0) + 1);
    this.letGoOfReadable(img);
  }

  /** A link gets `noopener noreferrer`; a link to the web opens in a tab of its own with no handle on this page. */
  private holdLink(el: Element): void {
    const href = linkHrefOf(el);
    if (!href) return;
    el.setAttribute('rel', 'noopener noreferrer');
    if (isExternalHref(href) && !isContactHref(href)) {
      el.setAttribute('target', '_blank');
    }
  }

  /** Locate a guest-owned HTMLElement inside this container's viewport by node id or element id. */
  getElementByNodeOrId(nodeId?: number, elementId?: string): HTMLElement | null {
    if (typeof nodeId === 'number' && Number.isInteger(nodeId) && nodeId > 1) {
      const node = this.nodes.get(nodeId);
      if (node instanceof HTMLElement && this.viewportEl.contains(node)) return node;
    }
    if (typeof elementId === 'string' && elementId.trim()) {
      const wanted = elementId.trim();
      for (const node of this.nodes.values()) {
        if (node instanceof HTMLElement && node.id === wanted && this.viewportEl.contains(node)) {
          return node;
        }
      }
      const root = this.viewportEl.getRootNode();
      if (root && typeof (root as ShadowRoot).getElementById === 'function') {
        const found = (root as ShadowRoot).getElementById(wanted);
        if (found instanceof HTMLElement && this.viewportEl.contains(found)) return found;
      }
    }
    return null;
  }

  /**
   * Whether the person has just clicked or pressed a key in the app. For the clipboard, which a
   * browser lets a page write for as long after a click: spent by the first write, a second click
   * on a Copy button (a double click) was refused, and the app said it had not copied.
   */
  recentActivation(): boolean {
    return performance.now() - this.lastActivation <= ACTIVATION_MS;
  }

  /** Consume a recent in-container user activation (single-use, for what asks something of the person: a share). */
  consumeActivation(): boolean {
    if (performance.now() - this.lastActivation > ACTIVATION_MS) return false;
    this.lastActivation = Number.NEGATIVE_INFINITY;
    this.quietUntil = performance.now() + SAME_PRESS_MS;
    return true;
  }

  /** Sanitize an inline `style` value with a bounded O(1) cache for pure (URL-free) declarations. */
  private sanitizeInlineStyleCached(value: string): string {
    if (value.length <= 512 && !/url|src|image|cross-fade|blob:|\\/i.test(value)) {
      const cached = this.inlineStyleCache.get(value);
      if (cached !== undefined) return cached;
      const clean = sanitizeContainerCss(value, this.entryPath, this.archive, this.permissions, this.netGranted, 'inline', this.fontScope);
      if (this.inlineStyleCache.size >= 512) {
        const oldest = this.inlineStyleCache.keys().next().value;
        if (oldest !== undefined) this.inlineStyleCache.delete(oldest);
      }
      this.inlineStyleCache.set(value, clean);
      return clean;
    }
    return sanitizeContainerCss(value, this.entryPath, this.archive, this.permissions, this.netGranted, 'inline', this.fontScope);
  }

  private setStyleSheetTextIds(sheet: Element, ids: number[]): void {
    const prev = this.styleSheets.get(sheet);
    if (prev) {
      for (const oldId of prev) {
        if (this.styleTextOwner.get(oldId) === sheet) this.styleTextOwner.delete(oldId);
      }
    }
    this.styleSheets.set(sheet, ids);
    for (const id of ids) {
      this.styleTextOwner.set(id, sheet);
    }
  }

  private deleteStyleSheet(sheet: Element): boolean {
    const prev = this.styleSheets.get(sheet);
    if (!prev) return false;
    for (const oldId of prev) {
      if (this.styleTextOwner.get(oldId) === sheet) this.styleTextOwner.delete(oldId);
    }
    return this.styleSheets.delete(sheet);
  }

  /** The `<style>` whose text node `id` is, if it is one's — O(1) via reverse map. */
  private sheetOf(id: number): Element | null {
    return this.styleTextOwner.get(id) ?? null;
  }

  /** Release host resources owned by a replaced or swept node (blobs, stylesheets, shadow roots, off-page canvases). */
  private releaseNodeResources(node: Node, id?: number): void {
    if (node instanceof Element) this.resizeObserver?.unobserve(node);
    if (node instanceof HTMLImageElement) this.cancelReadable(node);
    if (node instanceof HTMLMediaElement) this.media.release(node);
    if (node instanceof HTMLIFrameElement && this.frames.has(node)) this.forgetFrame(node);
    const nested = node instanceof HTMLElement ? this.nestedApps.get(node) : undefined;
    if (nested) {
      this.stopNestedApp(nested);
      this.nestedApps.delete(node as HTMLElement);
    }
    if (id !== undefined) {
      this.offPage2d.delete(id);
      this.lastMeasuredBoxes.delete(id);
    }
    if (node instanceof ShadowRoot) {
      if (this.shadowRoots.has(node)) this.dropShadowRoot(node);
    } else if (node instanceof Element) {
      if (this.deleteStyleSheet(node) || this.links.delete(node)) this.callbacks.onStyleFonts?.(node, '');
      this.linkNews.delete(node);
      this.pendingProperties.delete(node);
      this.shadowSheets.delete(node);
      this.writtenSheets.delete(node);
      this.dirtyStyleSheets.delete(node);
      if (node.shadowRoot && this.shadowRoots.has(node.shadowRoot)) this.dropShadowRoot(node.shadowRoot);
    }
  }

  /** Write a `<style>` the app made: its text nodes' text, read by the host first. */
  private writeStyleSheet(sheet: Element): void {
    let css = '';
    for (const id of this.styleSheets.get(sheet) ?? []) {
      const node = this.nodes.get(id);
      if (node && node.nodeType === Node.TEXT_NODE) css += node.nodeValue ?? '';
    }
    const scope = this.cssScope(sheet);
    const familiesBefore = this.fontScope?.families.size ?? 0;
    const sanitized = sanitizeContainerCss(css, this.entryPath, this.archive, this.permissions, this.netGranted, scope, this.fontScope);
    if ((this.fontScope?.families.size ?? 0) !== familiesBefore) {
      this.inlineStyleCache.clear();
    }
    sheet.textContent = this.sheetsOff.has(sheet) ? '' : sanitized;
    this.callbacks.onStyleFonts?.(sheet, extractSanitizedFontFaces(sanitized, this.fontScope?.prefix));
    this.writtenSheets.set(sheet, this.fontScope?.families.size ?? 0);
    if (scope === 'shadow') this.shadowSheets.add(sheet);
    else this.shadowSheets.delete(sheet);
  }

  /** Let go of a shadow tree: emptied, listeners detached, stylesheets released, and no longer one of the app's. */
  private dropShadowRoot(root: ShadowRoot): void {
    this.shadowRoots.delete(root);
    this.rootsOffPage.delete(root);
    const ownRootId = this.rootIds.get(root);
    if (ownRootId !== undefined && this.nodes.get(ownRootId) === root) {
      this.nodes.delete(ownRootId);
    }
    this.rootIds.delete(root);
    for (const { type, fn, capture } of this.listening) {
      root.removeEventListener(type, fn, capture);
    }
    // Recursively tear down any nested guest shadow roots and release embedded resources immediately.
    for (const desc of root.querySelectorAll('*')) {
      const nestedRoot = desc.shadowRoot;
      if (nestedRoot && this.shadowRoots.has(nestedRoot)) {
        this.dropShadowRoot(nestedRoot);
      }
      if (
        desc instanceof HTMLIFrameElement ||
        isNestedAppElement(desc) ||
        desc instanceof HTMLImageElement
      ) {
        const descId = Number(desc.getAttribute(NODE_ID_ATTR));
        this.releaseNodeResources(desc, Number.isInteger(descId) ? descId : undefined);
      }
    }
    for (const sheet of root.querySelectorAll('style')) {
      sheet.textContent = '';
      if (this.deleteStyleSheet(sheet) || this.links.delete(sheet)) {
        this.callbacks.onStyleFonts?.(sheet, '');
      }
      this.shadowSheets.delete(sheet);
      this.writtenSheets.delete(sheet);
      this.dirtyStyleSheets.delete(sheet);
      const sheetId = Number(sheet.getAttribute(NODE_ID_ATTR));
      if (Number.isInteger(sheetId) && this.nodes.get(sheetId) === sheet) {
        this.nodes.delete(sheetId);
      }
    }
    root.replaceChildren();
  }

  /**
   * Let go of the shadow trees of elements that are no longer on the app's page. Asked at
   * the end of a batch, when every element the app's document has on its page is on this
   * one. Each is emptied, and forgotten under the ids it and its element went by, so
   * nothing can put it back as it was, unlistened to; its element is let go of as the
   * nodes' sweep lets one go (forgetSwept). The second time it is found off the page, as
   * that sweep has it: a batch can end between an element's being told and its being placed
   * (a turn of more operations than one message carries comes in several), and one let go
   * of the first time was never placed.
   */
  private sweepShadowRoots(): void {
    const found = new Set<ShadowRoot>();
    for (const root of [...this.shadowRoots]) {
      if (this.owns(root.host)) continue;
      if (!this.rootsOffPage.has(root)) {
        found.add(root);
        continue;
      }
      const host = root.host;
      const hostId = Number(host.getAttribute(NODE_ID_ATTR));
      if (this.nodes.get(hostId) === host) this.forgetSwept(hostId, host);
      const rootId = this.rootIds.get(root);
      if (rootId !== undefined && this.nodes.get(rootId) === root) this.nodes.delete(rootId);
      if (this.shadowRoots.has(root)) this.dropShadowRoot(root);
    }
    this.rootsOffPage = found;
    this.rootsAtSweep = this.shadowRoots.size;
  }

  /** A node a sweep found off the page: out of the table, measured again if it is told again, and what the page holds for it given back. */
  private forgetSwept(id: number, node: Node): void {
    this.nodes.delete(id);
    this.pendingFlashEmbeds.delete(id);
    this.pendingFlashParams.delete(id);
    this.flashObjectChildren.delete(id);
    if (this.measuredIds.delete(id)) {
      this.sweptMeasured.add(id);
      if (this.sweptMeasured.size > MAX_SWEPT_MEASURED) this.sweptMeasured.delete(this.sweptMeasured.values().next().value as number);
    }
    // The browser's observer holds what it observes: let go of here, let go of there too.
    this.releaseNodeResources(node, id);
  }

  /**
   * Forget the nodes that are no longer on the app's page.
   *
   * The app's document tells the page of a node when it joins the page and never says it
   * has left: a node taken off is dropped from its parent's children, and one put back is
   * told afresh and made afresh. So every node an app ever showed was kept by its id, and
   * an app that makes and drops nodes for as long as it runs (a list that scrolls, a game's
   * sprites) came to the most nodes a page may have and drew nothing new after that.
   *
   * Asked at the end of a batch, when every node the document has on its page is on this
   * one. A node found off the page is let go the second time it is found there, in case a
   * batch ever ends between a node's being told and its being placed. The text of a
   * stylesheet is kept out of the page on purpose, and stays while its sheet does.
   */
  /**
   * A canvas of the app's that the page was not told of: one on no page (a buffer, a sprite
   * cache, a layer drawn once and copied every frame). The app's document tells the page of
   * a node when it joins the page, so the page had none, drew nothing on it, and drew
   * nothing from it. Made here when it is first drawn on, and the one used if it joins the
   * page later.
   */
  private offPageCanvas(id: unknown): HTMLCanvasElement | undefined {
    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 1 || this.nodes.size >= MAX_HOST_NODES) return undefined;
    const canvas = document.createElement('canvas');
    canvas.setAttribute(NODE_ID_ATTR, String(id));
    this.nodes.set(id, canvas);
    this.offPage2d.set(id, canvas);
    return canvas;
  }

  /** A canvas let go of: out of the page's table, and its pixels given back now. */
  private releaseCanvas(id: number, canvas: HTMLCanvasElement): void {
    this.nodes.delete(id);
    this.drawnLately.delete(id);
    this.offPage2d.delete(id);
    canvas.width = 0;
    canvas.height = 0;
  }

  /**
   * A canvas on no page that was drawn on (made so, or taken off the page and drawn on still):
   * counted with the others, and held to their budget at once when it is new or grew. Held to
   * it only when a batch was over, a batch that made a hundred large ones had them all at once;
   * and one taken off the page was never counted.
   */
  private keepOffPage(id: number, canvas: HTMLCanvasElement, areaBefore: number): void {
    if (canvas.isConnected) return;
    const known = this.offPage2d.has(id);
    if (!known) this.offPage2d.set(id, canvas);
    if (!known || canvas.width * canvas.height > areaBefore) this.limitOffPageCanvases();
  }

  /** Within what the page keeps of canvases on no page: the least lately drawn on are let go of. */
  private limitOffPageCanvases(): void {
    if (this.offPage2d.size === 0) return;
    let pixels = 0;
    for (const canvas of this.offPage2d.values()) pixels += canvas.width * canvas.height;
    if (pixels <= MAX_OFF_PAGE_PIXELS) return;
    // Least lately drawn first: drawnLately is in that order; one never drawn with is first of all.
    const rank = new Map<number, number>();
    let at = 0;
    for (const key of this.drawnLately.keys()) rank.set(key, at++);
    const order = [...this.offPage2d.keys()].sort((a, b) => (rank.get(a) ?? -1) - (rank.get(b) ?? -1));
    for (const id of order) {
      if (pixels <= MAX_OFF_PAGE_PIXELS) break;
      const canvas = this.offPage2d.get(id)!;
      if (canvas.isConnected) {
        this.offPage2d.delete(id);
        continue;
      }
      pixels -= canvas.width * canvas.height;
      this.releaseCanvas(id, canvas);
      if (!this.warnedOffPage) {
        this.warnedOffPage = true;
        this.callbacks.onWarning?.(
          `[SoftN] The page let go of a canvas the app had not drawn on lately, one on no page, to keep the canvases it keeps for the app off its page within ${MAX_OFF_PAGE_PIXELS} pixels: drawn from again, it is blank.`
        );
      }
    }
  }


  /** A canvas drawn on, and the canvases and images drawn from into it: kept from the sweep while the app draws with them. */
  private drawnWith(canvasId: number, cmds: readonly Canvas2DCmd[] | undefined): void {
    const touch = (id: number) => {
      if (!Number.isInteger(id)) return;
      this.drawnLately.delete(id);
      this.drawnLately.set(id, true);
      if (this.drawnLately.size > MAX_DRAWN_LATELY) {
        const oldest = this.drawnLately.keys().next().value;
        if (oldest !== undefined) this.drawnLately.delete(oldest);
      }
    };
    touch(canvasId);
    if (!Array.isArray(cmds)) return;
    for (const cmd of cmds) {
      if (Array.isArray(cmd) && cmd[0] === 'drawImage' && typeof cmd[1] === 'string' && cmd[1].startsWith('node:')) touch(Number(cmd[1].slice(5)));
    }
  }

  private sweepNodes(): void {
    // Nothing is on any page while the app's page is not on one: nothing to tell apart.
    if (!this.docRootEl.isConnected) return;
    const sheetText = new Set<number>();
    for (const [sheet, ids] of this.styleSheets) if (sheet.isConnected) for (const id of ids) sheetText.add(id);
    const found = new Set<number>();
    for (const [id, node] of this.nodes) {
      // The page's own (its scroller, its body, its head) are no one's to forget; nor is a
      // canvas or an image the app lately drew with, on the page or not.
      // A canvas drawn on while on no page is left to its own budget (and to the app's letting go of it).
      if (id <= 1 || node.isConnected || sheetText.has(id) || this.drawnLately.has(id) || this.offPage2d.has(id) || this.media.keeps(node)) continue;
      if (!this.offPage.has(id)) {
        found.add(id);
        continue;
      }
      this.forgetSwept(id, node);
    }
    this.offPage = found;
    this.nodesAtSweep = this.nodes.size;
  }

  /**
   * Whether a picture drawn into a canvas leaves it readable: the app's own bytes (a file of
   * its own, a blob it made, another canvas of such, or a picture from another site the app
   * asked for with CORS, which the page fetched for it and keeps as a blob: loadReadable).
   * An image of the page's with a network address is not, `crossorigin` or not: where a
   * redirect took it is not the page's to know.
   */
  private isOwnPicture(source: CanvasImageSource): boolean {
    if (source instanceof HTMLCanvasElement) return !this.unreadable.has(source);
    if (!(source instanceof HTMLImageElement)) return false;
    return /^(?:blob|data):/i.test(source.currentSrc || source.src);
  }

  /**
   * A picture from another site the app asked for with CORS, to draw from and read back: fetched
   * with CORS and without the person's cookies, read only if it came from a site the app may
   * read from (wherever a redirect took it) and never from the embedding page's own site, and
   * kept as a blob of what came, which is the app's to read. On failure, `img` is told so.
   */
  private loadReadable(img: HTMLImageElement, address: string, current: () => boolean = () => true): void {
    const readable = (url: string): boolean => {
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
        if (typeof location !== 'undefined' && location.origin && location.origin !== 'null' && parsed.origin === location.origin) return false;
      } catch {
        return false;
      }
      return sanitizeHostAssetUrl('src', url, 'img', this.entryPath, this.archive, this.permissions, this.netGranted, true) !== null;
    };
    const failed = () => {
      if (!this.disposed && current()) img.dispatchEvent(new Event('error'));
    };
    if (!readable(address) || typeof fetch !== 'function') {
      queueMicrotask(failed);
      return;
    }
    const prevAbort = this.readableAborts.get(img);
    if (prevAbort) prevAbort.abort();
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    if (controller) this.readableAborts.set(img, controller);
    // Never from the browser's copy: one the embedding page loaded with the person's cookies
    // (a site of its own it shares cookies with) would come back as if fetched without them.
    void fetch(address, {
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      ...(controller ? { signal: controller.signal } : {}),
    })
      .then(async (response) => {
        if (!response.ok || (response.redirected && !readable(response.url))) throw new Error('not readable');
        // Read a part at a time and held to its size as it comes, and with the others being
        // read to what all of them may keep: a size said first is not always there, nor true.
        let loading = 0;
        let blob: Blob;
        try {
          blob = await blobWithin(response, MAX_READABLE_PICTURE_BYTES, (bytes) => {
            loading += bytes;
            this.readableLoading += bytes;
            let kept = this.readableLoading;
            for (const size of this.readableSizes.values()) kept += size;
            return kept <= MAX_READABLE_TOTAL_BYTES;
          });
        } finally {
          this.readableLoading -= loading;
        }
        if (this.disposed || !this.netGranted) throw new Error('not kept');
        // Asked for another address since: this one is not shown.
        if (!current()) return;
        // One kept for each image, the one it shows, and all of them held to a total: an image
        // that changed its address every second kept every picture it had ever shown.
        this.letGoOfReadable(img);
        let total = blob.size;
        for (const kept of this.readableSizes.values()) total += kept;
        if (total > MAX_READABLE_TOTAL_BYTES) throw new Error('too much');
        // Never mint an active-document host `blob:` URL (e.g. text/html, image/svg+xml, *+xml)
        // from an untrusted remote CORS response.
        const rawType = (blob.type || response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        let url: string;
        if (rawType === 'image/svg+xml') {
          const buf = new Uint8Array(await blob.arrayBuffer());
          // Re-check after async arrayBuffer() yield so disposed/revoked/superseded loads never leak.
          if (this.disposed || !this.netGranted || !current()) return;
          url = `data:image/svg+xml;base64,${buf.byteLength > 0 ? bytesToBase64(buf) : 'IA=='}`;
        } else {
          const safeType =
            rawType === 'image/png' ||
            rawType === 'image/jpeg' ||
            rawType === 'image/gif' ||
            rawType === 'image/webp' ||
            rawType === 'image/avif' ||
            rawType === 'image/bmp' ||
            rawType === 'image/apng' ||
            rawType === 'image/x-icon'
              ? rawType
              : 'application/octet-stream';
          const safeBlob = safeType === blob.type ? blob : new Blob([blob], { type: safeType });
          url = URL.createObjectURL(safeBlob);
        }
        if (this.readableAborts.get(img) === controller) this.readableAborts.delete(img);
        this.readableUrls.set(img, url);
        this.readableSizes.set(img, blob.size);
        img.src = url;
      })
      .catch(() => {
        if (this.readableAborts.get(img) === controller) this.readableAborts.delete(img);
        failed();
      });
  }

  /** The blob an image was shown from, given back. */
  private letGoOfReadable(img: HTMLImageElement): void {
    const url = this.readableUrls.get(img);
    if (url === undefined) return;
    this.readableUrls.delete(img);
    this.readableSizes.delete(img);
    if (url.startsWith('blob:')) URL.revokeObjectURL(url);
  }

  /**
   * The element an event happened on, as the app knows it: the innermost one on the
   * event's way that is in a tree of the app's own (its page, a shadow tree it attached).
   * Inside one of the page's own components (a grid's cells, a chart's marks) the element
   * is the component's, and the app hears of the component.
   */
  private originOf(e: Event): Element | null {
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    const page = this.docRootEl.getRootNode();
    for (const node of path) {
      if (!(node instanceof Element)) continue;
      const root = node.getRootNode();
      if (root === page || (root instanceof ShadowRoot && this.shadowRoots.has(root))) return node;
    }
    if (e.target instanceof Element) return e.target;
    if (e.target instanceof Node) return e.target.parentElement;
    return null;
  }

  /** Where a stylesheet is: the app's page, or a shadow tree the app attached. */
  private cssScope(sheet: Element): 'page' | 'shadow' {
    const root = sheet.getRootNode();
    return root instanceof ShadowRoot && this.shadowRoots.has(root) ? 'shadow' : 'page';
  }

  /** Whether a node is the app's: in its page, or in a shadow tree attached in it. */
  private owns(node: Node | null): boolean {
    for (let cur = node; cur; cur = this.parentOf(cur)) if (cur === this.docRootEl) return true;
    return false;
  }

  /** A node's parent, out of a shadow tree of the app's to the element it is attached to. */
  private parentOf(node: Node): Node | null {
    const parent = node.parentNode;
    if (parent instanceof ShadowRoot) return this.shadowRoots.has(parent) ? parent.host : null;
    return parent;
  }

  /**
   * Listen on the app's page, and for what does not leave a shadow tree on every shadow
   * root attached in it, now and later. On the page's scroller, which holds the app's head
   * and its body and so everything the app has put anywhere.
   */
  private listen(type: string, fn: (e: Event) => void, capture: boolean): void {
    this.listening.push({ type, fn, capture });
    const opts = PASSIVE_EVENTS.has(type) ? { capture, passive: true } : capture;
    this.docRootEl.addEventListener(type, fn, opts);
    if (!COMPOSED_EVENTS.has(type)) for (const root of this.shadowRoots) root.addEventListener(type, fn, opts);
  }

  /** Fill the `<style>` standing in for a `<link>`: a stylesheet of the app's, by the host's rule, or nothing. */
  private writeLinkedSheet(el: Element, link: { rel: string; href: string; off?: boolean }): void {
    let css = '';
    if (!link.off && /(?:^|\s)stylesheet(?:\s|$)/i.test(link.rel) && link.href.trim()) {
      const path = this.archive.resolveFrontendExistingPath(link.href, this.entryPath);
      const text = path ? this.archive.readText(path) : null;
      const scope = this.cssScope(el);
      const familiesBefore = this.fontScope?.families.size ?? 0;
      if (path && text !== null) css = sanitizeContainerCss(text, path, this.archive, this.permissions, this.netGranted, scope, this.fontScope);
      if ((this.fontScope?.families.size ?? 0) !== familiesBefore) {
        this.inlineStyleCache.clear();
      }
      this.writtenSheets.set(el, this.fontScope?.families.size ?? 0);
      if (scope === 'shadow') this.shadowSheets.add(el);
      else this.shadowSheets.delete(el);
      // Only a stylesheet of the app's own is ever read: any other is said to have failed.
      this.linkNews.set(el, path && text !== null ? 'load' : 'error');
    } else {
      this.linkNews.delete(el);
    }
    el.textContent = css;
    this.callbacks.onStyleFonts?.(el, extractSanitizedFontFaces(css, this.fontScope?.prefix));
  }

  /** Reconcile `parent`'s DOM children to match `childIds` with minimal DOM moves. */
  private reconcileChildren(parent: Element, childIds: readonly number[]): void {
    const desiredNodes: Node[] = [];
    const desiredSet = new Set<Node>();
    for (const cid of childIds) {
      // A node the app made: not the page's own (its scroller, its head, its body), and not a shadow root, which is no one's child.
      if (!Number.isInteger(cid) || cid <= 1) continue;
      const child = this.nodes.get(cid);
      if (child && child.nodeType !== Node.DOCUMENT_FRAGMENT_NODE && !desiredSet.has(child)) {
        desiredNodes.push(child);
        desiredSet.add(child);
        if (child instanceof HTMLCanvasElement && parent instanceof Element) {
          const pid = Number(parent.getAttribute(NODE_ID_ATTR));
          if (Number.isInteger(pid) && pid > 1 && !this.measuredIds.has(pid) && this.measuredIds.size < HostDomPatcher.MAX_MEASURED_IDS) {
            this.measuredIds.add(pid);
            this.resizeObserver?.observe(parent);
            this.scheduleBoxMeasure();
          }
        }
      }
    }

    // Remove nodes no longer in `desiredSet`
    let cur = parent.firstChild;
    while (cur) {
      const next = cur.nextSibling;
      if (!desiredSet.has(cur)) {
        try {
          parent.removeChild(cur);
        } catch {
          // Ignore stale/detached child
        }
      }
      cur = next;
    }

    // Insert/move into exact order. Guard ancestor cycles and strip `:host` before a shadow
    // stylesheet can ever enter `pageRoot`, preventing mid-batch exceptions from escaping sandbox.
    const parentInShadow = this.cssScope(parent) === 'shadow';
    let cursor: Node | null = parent.firstChild;
    for (const target of desiredNodes) {
      if (target === parent || (target.nodeType !== Node.TEXT_NODE && target.parentNode !== parent && target.contains(parent))) continue;
      if (cursor === target) {
        cursor = cursor.nextSibling;
      } else {
        if (!parentInShadow && target instanceof Element && this.shadowSheets.has(target)) {
          target.textContent = '';
          this.shadowSheets.delete(target);
          this.writtenSheets.set(target, -1);
        }
        try {
          parent.insertBefore(target, cursor);
        } catch {
          // Ignore DOM hierarchy errors on untrusted op streams
        }
      }
    }
  }

  private applyProperty(id: number, prop: string, val: unknown): void {
    const node = id === 1 ? this.viewportEl : this.nodes.get(id);
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;

    switch (prop) {
      case 'value':
        if ('value' in el) {
          const nextValue = String(val ?? '');
          if (el instanceof HTMLInputElement && el.type === 'file' && nextValue !== '') break;
          if ((el as HTMLInputElement).value !== nextValue) {
            try {
              (el as HTMLInputElement).value = nextValue;
            } catch {
              // Ignore browser-enforced InvalidStateError on restricted inputs
            }
          }
        }
        break;
      case 'checked':
        if ('checked' in el) (el as HTMLInputElement).checked = Boolean(val);
        break;
      case 'selection':
        // The caret of a field: some browsers give the field the focus with it, so it is held to the rule 'focus' is.
        if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && Array.isArray(val) && this.mayTakeFocus()) {
          try {
            this.input.appDoes(() => el.setSelectionRange(Number(val[0]), Number(val[1]), val[2] === 'forward' || val[2] === 'backward' ? val[2] : 'none'));
          } catch {
            // A field of a kind that has none
          }
        }
        break;
      case 'indeterminate':
        if ('indeterminate' in el) (el as HTMLInputElement).indeterminate = Boolean(val);
        break;
      case 'sheetOff':
        if (!this.styleSheets.has(el)) break;
        if (val) this.sheetsOff.add(el);
        else this.sheetsOff.delete(el);
        this.dirtyStyleSheets.add(el);
        break;
      case 'selectedIndex':
        if ('selectedIndex' in el && typeof val === 'number') {
          (el as HTMLSelectElement).selectedIndex = val;
        }
        break;
      case 'chosen':
        // A select of several: the options chosen, by their place among its options.
        if (el instanceof HTMLSelectElement && Array.isArray(val)) {
          const chosen = new Set(val.filter((at) => Number.isInteger(at)));
          for (let at = 0; at < el.options.length; at++) el.options[at].selected = chosen.has(at);
        }
        break;
      case 'scrollIntoView':
        this.scrollIntoBox(el);
        break;
      // The page's own scroll (window.scrollTo, the body's scrollTop) is the app's box, which
      // is what scrolls; the viewport inside it grows with what it holds.
      case 'scrollTop':
        if (typeof val === 'number') (id === 1 ? this.docRootEl : el).scrollTop = val;
        break;
      case 'scrollLeft':
        if (typeof val === 'number') (id === 1 ? this.docRootEl : el).scrollLeft = val;
        break;
      case 'focus':
        // Only where it takes the focus from nobody: when it is already inside the app, or
        // nothing in the embedding page has it. An app that could focus its own field at
        // any time took the keys a person was typing into the page around it.
        if (!this.mayTakeFocus()) break;
        try {
          this.input.appDoes(() => el.focus({ preventScroll: true }));
        } catch {
          // Ignore focus errors in headless environments
        }
        break;
      case 'blur':
        try {
          el.blur();
        } catch {
          // Ignore
        }
        break;
      case 'showModal':
        // Open, but not as the browser's modal: a modal dialog is drawn in the top layer,
        // over the whole embedding page and over whatever there asks the person for
        // consent, and makes the rest of that page inert. Inside its box the app's dialog
        // is still a dialog: it has the `open` attribute, its `close()` works, and the
        // app's own backdrop is the app's to draw.
        el.setAttribute('open', '');
        break;
      case 'close':
        if (typeof (el as HTMLDialogElement).close === 'function') {
          try {
            if ((el as HTMLDialogElement).open) (el as HTMLDialogElement).close(typeof val === 'string' ? val : undefined);
          } catch {
            el.removeAttribute('open');
          }
        } else {
          el.removeAttribute('open');
        }
        break;
      case 'measure':
        if (this.measuredIds.has(id) || this.measuredIds.size < HostDomPatcher.MAX_MEASURED_IDS) {
          this.measuredIds.add(id);
          this.resizeObserver?.observe(el);
          this.scheduleBoxMeasure();
        }
        break;
      default:
        // A structured value (`data`, `options`, `rows`) for a `<softn-*>` element: only a
        // property the element's own class declares (host-policy.ts). Not whatever name the
        // operation carries: `innerHTML` is a property too, and its value would be parsed
        // in the embedding page.
        if (typeof prop === 'string' && el.localName.startsWith('softn-')) this.setElementProperty(el, prop, val);
        break;
    }
  }

  /**
   * Bring `el` into view inside the app's box, by scrolling what scrolls between it and the
   * box and nothing further out. The browser's own `scrollIntoView` scrolls every ancestor,
   * the embedding page among them: an app would move the page it is drawn in whenever it
   * liked. (A link to a place on the page, which the person followed, is scrolled to by the
   * browser; this is what the app's script asks for by itself.)
   */
  private scrollIntoBox(el: Element): void {
    if (!this.owns(el) || typeof el.getBoundingClientRect !== 'function') return;
    const boxOf = (node: Node): Element | null => {
      for (let up = this.parentOf(node); up; up = this.parentOf(up)) if (up instanceof Element) return up;
      return null;
    };
    for (let box = boxOf(el); box; box = boxOf(box)) {
      if (box.scrollHeight > box.clientHeight || box.scrollWidth > box.clientWidth) {
        const inner = el.getBoundingClientRect();
        const outer = box.getBoundingClientRect();
        // As little as shows it: nothing when it is in view already.
        if (inner.top < outer.top) box.scrollTop -= outer.top - inner.top;
        else if (inner.bottom > outer.bottom) box.scrollTop += Math.min(inner.bottom - outer.bottom, inner.top - outer.top);
        if (inner.left < outer.left) box.scrollLeft -= outer.left - inner.left;
        else if (inner.right > outer.right) box.scrollLeft += Math.min(inner.right - outer.right, inner.left - outer.left);
      }
      // The app's box is the last that scrolls for the app: past it is the embedding page.
      if (box === this.docRootEl) break;
    }
  }

  /**
   * Whether the app may be given the focus: it has it already, the element it is drawn in
   * has it, nothing in the embedding page has it, or the person's last click in the app left
   * it on an element around the app and nothing has moved it since. Never from a field of the
   * embedding page a person may be typing into, nor from a bar of the container's own.
   *
   * Asked out through each root the app's page is in, to the document: in each, the element
   * holding the focus is the one the app is inside, one around it, another, or none (asked of
   * the next root out). A browser that does not focus a button when it is clicked (Safari)
   * puts the focus on the nearest element around the click that takes it (the runtime's tab)
   * when the person clicks the app's own button: that element is the app's to move on from,
   * and only that one. (Any element around the app was: one whose own shadow tree held the
   * field a person was typing into gave its keys to the app.) The rule looked at one root
   * only, and the app's page has been in a root of its own since v0.0.45: in Safari, an app's
   * `focus()` after a click on its own button did nothing.
   */
  private mayTakeFocus(): boolean {
    let root = this.docRootEl.getRootNode() as ShadowRoot | Document;
    const inside = root.activeElement;
    if (inside && this.owns(inside)) return true;
    // A game is played with the focus on nothing: that is not nobody's while the person is in it.
    if (this.input.othersTurn) return false;
    // The runtime rests the focus on the tab it opens an app in: a field the app focuses as it starts has it from there.
    if (this.input.restsAround) return true;
    while (root instanceof ShadowRoot) {
      const host = root.host;
      const outer = host.getRootNode() as ShadowRoot | Document;
      const active = outer.activeElement;
      // The document's body or its root holding the focus is nobody holding it.
      const nobody = !active || (!(outer instanceof ShadowRoot) && (active === outer.body || active === outer.documentElement));
      if (!nobody && active) {
        if (active === host) return true;
        // The element around the app the person's click left the focus on, and still the very
        // one inside it (a move into a field of its own shadow tree leaves the document's the same).
        if (active !== this.clickFocus || performance.now() - this.clickFocusAt > CLICK_FOCUS_MS || !active.contains(host)) return false;
        const deep = deepestFocus(active);
        return deep === this.clickFocusDeep && !typedInto(deep);
      }
      // Nothing in this tree has it: out to the next.
      if (!(outer instanceof ShadowRoot)) return true;
      root = outer;
    }
    const active = root.activeElement;
    return !active || active === root.body || active === root.documentElement;
  }

  /** The element of the app's that holds the focus, inside whatever shadow tree of the app's: null when none does. */
  private focusedInApp(): Element | null {
    const root = this.viewportEl.getRootNode() as ShadowRoot | Document;
    let active = root.activeElement;
    while (active?.shadowRoot && this.shadowRoots.has(active.shadowRoot) && active.shadowRoot.activeElement) active = active.shadowRoot.activeElement;
    return active instanceof Element && this.owns(active) ? active : null;
  }

  /** The focused element `from`, told again as `id`: what of it the one made for it is to have. */
  private rememberMovedFocus(id: number, from: Element): void {
    const moved: MovedFocus = { id, from, start: null, end: null, direction: null, value: null, scrollTop: from.scrollTop, scrollLeft: from.scrollLeft };
    if (from instanceof HTMLInputElement || from instanceof HTMLTextAreaElement) {
      moved.value = from.value;
      try {
        moved.start = from.selectionStart;
        moved.end = from.selectionEnd;
        moved.direction = from.selectionDirection;
      } catch {
        // A field with no caret (a number, a box).
      }
    }
    this.movedFocus = moved;
  }

  /**
   * The focus put back on the element a focused one was made again as, once that is on the
   * page: where the caret was, if what it holds is the same, and how far it was scrolled. Not
   * when the focus is on another of the app's elements by then, nor where the app may not take
   * the focus (mayTakeFocus).
   */
  private restoreMovedFocus(): void {
    const moved = this.movedFocus;
    if (!moved) return;
    const el = this.nodes.get(moved.id);
    const focused = this.focusedInApp();
    if (!(el instanceof Element) || !el.isConnected) {
      // Placed in a batch to come (a turn's operations can come in more than one): kept for
      // then, while the element it was still has the focus.
      if (moved.from !== focused) this.movedFocus = null;
      return;
    }
    this.movedFocus = null;
    if (focused !== null || typeof (el as HTMLElement).focus !== 'function' || !this.mayTakeFocus()) return;
    try {
      this.input.appDoes(() => (el as HTMLElement).focus({ preventScroll: true }));
    } catch {
      return;
    }
    if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && moved.start !== null && moved.end !== null && el.value === moved.value) {
      try {
        el.setSelectionRange(moved.start, moved.end, moved.direction === 'forward' || moved.direction === 'backward' ? moved.direction : 'none');
      } catch {
        // A field with no caret.
      }
    }
    if (moved.scrollTop) el.scrollTop = moved.scrollTop;
    if (moved.scrollLeft) el.scrollLeft = moved.scrollLeft;
  }

  /** The element holding the focus around the app: the first a root out from the app's page has, or null. */
  private focusAround(): Element | null {
    let root = this.docRootEl.getRootNode() as ShadowRoot | Document;
    while (root instanceof ShadowRoot) {
      const outer = root.host.getRootNode() as ShadowRoot | Document;
      const active = outer.activeElement;
      if (!(outer instanceof ShadowRoot)) return active && active !== outer.body && active !== outer.documentElement ? active : null;
      if (active) return active;
      root = outer;
    }
    return null;
  }

  /** Hand `val` to a `<softn-*>` element's own property, now or when its class has arrived. */
  private setElementProperty(el: HTMLElement, prop: string, val: unknown): void {
    if (!isAllowedUiExtension(el.localName)) return;
    const defined = typeof customElements !== 'undefined' && customElements.get(el.localName);
    if (defined) {
      if (isDeclaredElementProperty(el, prop)) (el as unknown as Record<string, unknown>)[prop] = val;
      return;
    }
    // Its class is still loading: kept, and asked again by the same rule once it is defined.
    const waiting = this.pendingProperties.get(el);
    if (waiting) {
      waiting.push([prop, val]);
      return;
    }
    this.pendingProperties.set(el, [[prop, val]]);
    if (typeof customElements === 'undefined') return;
    void customElements.whenDefined(el.localName).then(() => {
      const kept = this.pendingProperties.get(el) ?? [];
      this.pendingProperties.delete(el);
      if (this.disposed) return;
      try {
        customElements.upgrade(el);
      } catch {
        // Not in a document yet: it upgrades when it is, and declares nothing until then.
      }
      for (const [name, value] of kept) {
        if (isDeclaredElementProperty(el, name)) (el as unknown as Record<string, unknown>)[name] = value;
      }
    });
  }

  /** Replay batched 2D `<canvas>` drawing commands onto the host `<canvas>`. */
  private replayCanvas2D(
    canvas: HTMLCanvasElement,
    width: number,
    height: number,
    cmds: readonly Canvas2DCmd[]
  ): void {
    // The size the app asked for, held to what the page can hold: a canvas is the embedding
    // page's memory.
    const w = canvasSide(width);
    const h = canvasSide(height);
    if (w > 0 && canvas.width !== w) canvas.width = w;
    if (h > 0 && canvas.height !== h) canvas.height = h;
    if (!Array.isArray(cmds)) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      return;
    }
    if (!ctx) return;

    replayCanvasCommands(ctx, cmds, (ref) => {
      const source = this.resolveDrawableImage(ref);
      if (source && !this.isOwnPicture(source)) this.unreadable.add(canvas);
      return source;
    }, this.canvasFont);
  }

  /** A canvas's font with the app's own fonts by the names the page has them under, as in its styles. */
  private readonly canvasFonts = new Map<string, string>();
  private canvasFontFamilies = 0;
  private readonly canvasFont = (font: string): string => {
    const families = this.fontScope?.families;
    if (!this.fontScope || !families?.size) return font;
    // A font declared since may be one of the names written before.
    if (families.size !== this.canvasFontFamilies || this.canvasFonts.size > 1000) this.canvasFonts.clear();
    this.canvasFontFamilies = families.size;
    let named = this.canvasFonts.get(font);
    if (named === undefined) {
      named = namespaceContainerFonts(`font:${font}`, this.fontScope.prefix, families, true).slice('font:'.length);
      this.canvasFonts.set(font, named);
    }
    return named;
  };

  /**
   * Load an image that is on no page (`new Image()`, a game's sprites, a preloader), and tell
   * the app's script when it has loaded or cannot be. Its address is held to the rule an
   * `<img>` on the page is: a file of the app's, a blob it made, or a site it was granted.
   * Kept by the address as written, which is how a canvas then asks to draw it.
   */
  /** Present a zero-copy GPU `ImageBitmap` rendered on an OffscreenCanvas WebGL/WebGL2 context in the Worker. */
  presentWebGLFrame(canvasId: number, bitmap: ImageBitmap, width: number, height: number): void {
    const node = this.nodes.get(canvasId);
    if (!(node instanceof HTMLCanvasElement)) {
      try { bitmap.close(); } catch { /* ignore */ }
      return;
    }
    const w = canvasSide(width);
    const h = canvasSide(height);
    if (w > 0 && node.width !== w) node.width = w;
    if (h > 0 && node.height !== h) node.height = h;
    let br = this.bitmapContexts.get(node);
    if (br === undefined && typeof node.getContext === 'function') {
      try {
        br = node.getContext('bitmaprenderer') ?? undefined;
        if (br) this.bitmapContexts.set(node, br);
      } catch {
        br = undefined;
      }
    }
    if (br) {
      try {
        br.transferFromImageBitmap(bitmap);
        return;
      } catch {
        // Fall through to 2D blit fallback
      }
    }
    try {
      const ctx2d = node.getContext('2d');
      if (ctx2d) {
        // Replace transparent pixels too, without a separate clear that would
        // erase the previous frame if the incoming bitmap cannot be drawn.
        const operation = ctx2d.globalCompositeOperation;
        try {
          ctx2d.globalCompositeOperation = 'copy';
          ctx2d.drawImage(bitmap, 0, 0, node.width, node.height);
          this.bitmapContexts.set(node, null);
        } finally {
          ctx2d.globalCompositeOperation = operation;
        }
      }
    } catch {
      // ignore
    }
    try { bitmap.close(); } catch { /* ignore */ }
  }

  /** An image on no page the page keeps, by the name a canvas draws it by: the latest asked for of them now. */
  private cachedImage(name: string): HTMLImageElement | undefined {
    const img = this.imageCache.get(name);
    // The last asked for is the last in the map already (keepImage): a sprite drawn many times a frame moves nothing.
    if (img && name !== this.lastImageName) this.keepImage(name, img);
    return img;
  }

  /** Keep `img` as the image on no page named `name`, as the latest asked for. */
  private keepImage(name: string, img: HTMLImageElement): void {
    this.imageCache.delete(name);
    this.imageCache.set(name, img);
    this.lastImageName = name;
  }

  /** Let go of the image on no page named `name`. */
  private dropImage(name: string): void {
    this.imageCache.delete(name);
    if (name === this.lastImageName) this.lastImageName = '';
  }

  /**
   * Whether the page has room for one more image on no page: when it holds as many as it
   * keeps, the one least lately asked for that is done loading is let go of (and the blob it
   * was shown from). Every one was kept, and past them the page loaded no picture at all.
   */
  private roomForImage(): boolean {
    if (this.imageCache.size < MAX_PRELOADED_IMAGES) return true;
    for (const [name, img] of this.imageCache) {
      if (!img.complete) continue;
      this.dropImage(name);
      this.letGoOfReadable(img);
      return true;
    }
    return false;
  }

  private preloadImage(token: string, src: string, cors = false): void {
    const answer = (ok: boolean, width = 0, height = 0) => {
      if (!this.disposed) this.callbacks.onEvent(-1, 'softn:image', { token, src, ok, width, height }, []);
    };
    // Kept by the name a canvas draws it by: one asked for with CORS apart from one without.
    const name = cors ? `cors:${src}` : src;
    const kept = this.cachedImage(name);
    if (kept) {
      if (kept.complete) answer(kept.naturalWidth > 0, kept.naturalWidth, kept.naturalHeight);
      else {
        kept.addEventListener('load', () => answer(true, kept.naturalWidth, kept.naturalHeight), { once: true });
        kept.addEventListener('error', () => answer(false), { once: true });
      }
      return;
    }
    const address = typeof Image === 'function'
      ? sanitizeHostAssetUrl('src', src, 'img', this.entryPath, this.archive, this.permissions, this.netGranted, cors)
      : null;
    if (!address || !this.roomForImage()) {
      answer(false);
      return;
    }
    const img = new Image();
    img.addEventListener('load', () => answer(true, img.naturalWidth, img.naturalHeight), { once: true });
    img.addEventListener(
      'error',
      () => {
        // Evict failed loads so a transient network failure can be retried.
        if (this.imageCache.get(name) === img) this.dropImage(name);
        answer(false);
      },
      { once: true }
    );
    this.keepImage(name, img);
    // From another site, fetched to be read back; the app's own file, a blob or data: address
    // is loaded as it is (and read back as it is: isOwnPicture). Every crossOrigin image was
    // fetched here, which takes only http(s): three.js sets it on every texture, and one from
    // the app's own files never loaded.
    if (cors && /^https?:/i.test(address)) this.loadReadable(img, address);
    else img.src = address;
  }

  /**
   * Run an animation the app's script asked for on one of its elements, and tell the script
   * when it ends. Its keyframes are CSS in all but name, so each value is read by the
   * stylesheet's rule (an address in one is the app's own file or a site it was granted, or
   * it is gone), and its timing is the few words a timing has.
   */
  private startAnimation(key: string, id: number, rawFrames: unknown, rawTiming: unknown): void {
    const ended = (state: 'finished' | 'cancelled') => {
      if (!this.disposed) this.callbacks.onEvent(-1, 'softn:animation', { id: key, state }, []);
    };
    // Prune finished/detached animations periodically or when approaching the cap (avoids O(N^2) per batch).
    this.animationStartCount++;
    if (this.animations.size >= MAX_ANIMATIONS || (this.animations.size > 0 && (this.animationStartCount & 63) === 0)) {
      for (const [other, kept] of this.animations) {
        if (!kept.el.isConnected || kept.animation.playState === 'finished' || kept.animation.playState === 'idle') {
          this.animations.delete(other);
        }
      }
    }
    // Never target host-owned `docRootEl` (id <= 0) or `headEl` (id === -3).
    const node = id === 1 ? this.viewportEl : id > 1 ? this.nodes.get(id) : undefined;
    if (!(node instanceof Element) || typeof node.animate !== 'function' || this.animations.has(key) || this.animations.size >= MAX_ANIMATIONS) {
      // Nothing to run it on (or no more room): it ends at once, so whatever waits on it goes on.
      queueMicrotask(() => ended('finished'));
      return;
    }
    const css = (value: string) => sanitizeContainerCss(value.slice(0, 2000), this.entryPath, this.archive, this.permissions, this.netGranted, 'inline', this.fontScope);
    const value = (raw: unknown): string | number | null => (typeof raw === 'number' && Number.isFinite(raw) ? raw : typeof raw === 'string' ? css(raw) : null);
    const frame = (raw: unknown): Keyframe | null => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
      const out: Keyframe = {};
      for (const [name, v] of Object.entries(raw as Record<string, unknown>).slice(0, 64)) {
        if (!/^[A-Za-z][A-Za-z-]{0,63}$/.test(name)) continue;
        const lowerKey = name.toLowerCase();
        if (
          lowerKey === 'appearance' ||
          lowerKey === 'webkitappearance' ||
          lowerKey === 'mozappearance' ||
          lowerKey === '-webkit-appearance' ||
          lowerKey === '-moz-appearance' ||
          lowerKey === 'viewtransitionname' ||
          lowerKey === 'view-transition-name'
        ) {
          continue;
        }
        if (name === 'offset') {
          if (typeof v === 'number' && v >= 0 && v <= 1) out.offset = v;
        } else if (name === 'easing' || name === 'composite') {
          if (typeof v === 'string' && v.length <= 128 && !/[(]\s*["']?\s*[a-z]+:|url|\\/i.test(v)) (out as Record<string, unknown>)[name] = v;
        } else {
          const clean = value(v);
          if (clean !== null) out[name] = clean;
        }
      }
      return out;
    };
    let frames: Keyframe[] | PropertyIndexedKeyframes;
    if (Array.isArray(rawFrames)) {
      frames = rawFrames.slice(0, MAX_KEYFRAMES).map(frame).filter((f): f is Keyframe => f !== null);
    } else if (rawFrames && typeof rawFrames === 'object') {
      // Each property with the list of its values.
      const byProperty: PropertyIndexedKeyframes = {};
      for (const [name, list] of Object.entries(rawFrames as Record<string, unknown>).slice(0, 64)) {
        if (!/^[A-Za-z][A-Za-z-]{0,63}$/.test(name) || name === 'easing' || name === 'composite' || name === 'offset') continue;
        const lowerKey = name.toLowerCase();
        if (
          lowerKey === 'appearance' ||
          lowerKey === 'webkitappearance' ||
          lowerKey === 'mozappearance' ||
          lowerKey === '-webkit-appearance' ||
          lowerKey === '-moz-appearance' ||
          lowerKey === 'viewtransitionname' ||
          lowerKey === 'view-transition-name'
        ) {
          continue;
        }
        const values = (Array.isArray(list) ? list : [list]).slice(0, MAX_KEYFRAMES).map(value).filter((v): v is string | number => v !== null);
        if (values.length > 0) (byProperty as Record<string, unknown>)[name] = values.map(String);
      }
      frames = byProperty;
    } else {
      frames = [];
    }
    const given = rawTiming && typeof rawTiming === 'object' ? (rawTiming as Record<string, unknown>) : {};
    const timing: KeyframeAnimationOptions = {};
    const time = (name: 'duration' | 'delay' | 'endDelay' | 'iterationStart') => {
      const v = given[name];
      if (typeof v === 'number' && Number.isFinite(v)) timing[name] = Math.max(name === 'delay' ? -MAX_ANIMATION_MS : 0, Math.min(MAX_ANIMATION_MS, v));
    };
    time('duration');
    time('delay');
    time('endDelay');
    time('iterationStart');
    if (given.iterations === 'infinite') timing.iterations = Infinity;
    else if (typeof given.iterations === 'number' && given.iterations >= 0) timing.iterations = given.iterations;
    if (typeof given.easing === 'string' && given.easing.length <= 128 && !/url|\\/i.test(given.easing)) timing.easing = given.easing;
    if (given.direction === 'normal' || given.direction === 'reverse' || given.direction === 'alternate' || given.direction === 'alternate-reverse') timing.direction = given.direction;
    if (given.fill === 'none' || given.fill === 'forwards' || given.fill === 'backwards' || given.fill === 'both' || given.fill === 'auto') timing.fill = given.fill;
    if (given.composite === 'replace' || given.composite === 'add' || given.composite === 'accumulate') timing.composite = given.composite;
    let animation: Animation;
    try {
      animation = node.animate(frames, timing);
    } catch {
      // Keyframes the page will not take: nothing runs, and whatever waits on it goes on.
      queueMicrotask(() => ended('finished'));
      return;
    }
    this.animations.set(key, { el: node, animation });
    animation.addEventListener('finish', () => {
      this.animations.delete(key);
      ended('finished');
    });
    animation.addEventListener('cancel', () => {
      // Cancelled by the page (not asked for by the script, which is not told what it did itself).
      if (this.animations.delete(key)) ended('cancelled');
    });
  }

  /** What the app's script asks of an animation it started. */
  private controlAnimation(key: string, action: string): void {
    const kept = this.animations.get(key);
    if (!kept) return;
    try {
      if (action === 'cancel') {
        this.animations.delete(key);
        kept.animation.cancel();
      } else if (action === 'finish') kept.animation.finish();
      else if (action === 'pause') kept.animation.pause();
      else if (action === 'play') kept.animation.play();
      else if (action === 'reverse') kept.animation.reverse();
    } catch {
      // One that cannot be finished (it runs forever), or is already over.
    }
  }

  private resolveDrawableImage(ref: string): CanvasImageSource | null {
    if (ref.startsWith('node:')) {
      const id = Number(ref.slice(5));
      const n = this.nodes.get(id);
      if (n instanceof HTMLCanvasElement) return n;
      // A picture not loaded yet, or that could not be, draws nothing (drawn, a broken one throws).
      if (n instanceof HTMLImageElement) return n.complete && n.naturalWidth > 0 ? n : null;
      return null;
    }
    const cached = this.cachedImage(ref);
    if (cached && cached.complete) return cached.naturalWidth > 0 ? cached : null;
    if (!cached && typeof Image === 'function') {
      // Loaded by the rule an image on no page is (a file of the app's, a blob it made, data
      // in the address, a site it was granted), and drawn from the next time it is asked for.
      // Only a file of the app's was: a picture by any other address was never drawn. One
      // the app asked for with CORS ('cors:' and its address) is loaded with CORS.
      const cors = ref.startsWith('cors:');
      const address = sanitizeHostAssetUrl('src', cors ? ref.slice(5) : ref, 'img', this.entryPath, this.archive, this.permissions, this.netGranted, cors);
      if (address && this.roomForImage()) {
        const img = new Image();
        if (cors && /^https?:/i.test(address)) this.loadReadable(img, address);
        else img.src = address;
        this.keepImage(ref, img);
      }
    }
    return null;
  }

  /**
   * A link out of the app: the host's to answer, or a tab of its own. A mail address or a phone
   * number is opened from the page itself, which stays: a tab for it would be left empty.
   * The person has the mouse back for each.
   */
  private openExternal(href: string): void {
    this.input.release();
    if (this.callbacks.onExternalLink) this.callbacks.onExternalLink(href);
    else if (typeof window !== 'undefined' && typeof window.open === 'function') {
      if (isContactHref(href)) window.open(href, '_self');
      else window.open(href, '_blank', 'noopener,noreferrer');
    }
  }

  private followClickedLink(href: string): void {
    if (isExternalHref(href)) {
      this.openExternal(href);
    } else {
      // Sanitized static `<a href>` values are already resolved to archive-root paths
      // (e.g. `docs/other.html`); lead with `/` so navigating from `/docs/guide.html`
      // never double-prefixes `/docs/docs/other.html`.
      this.callbacks.onNavigate?.(href.startsWith('/') ? href : `/${href}`);
    }
  }

  private afterGuestEvent(event: Event, action: () => void): void {
    if (this.listenedEvents.has(event.type)) this.heldDefaults.set(event, action);
    else action();
  }

  /**
   * Tell the app's script of an event, in the order a browser would. A browser sends a form
   * within the press that does it. Here the press goes to the script first, and the submit
   * follows its answer: a press on something else in between was heard before the submit, and
   * when it took the form away the script never heard of the submit at all.
   */
  private tell(pressesForm: boolean, nodeId: number, eventType: string, props: Record<string, unknown>, syncChanges: unknown[], answered?: (eventBits: number) => void): void {
    const go = () => {
      if (!pressesForm) {
        this.callbacks.onEvent(nodeId, eventType, props, syncChanges, answered);
        return;
      }
      this.formPressed = true;
      this.callbacks.onEvent(nodeId, eventType, props, syncChanges, (eventBits) => {
        this.formPressed = false;
        // The submit is told in here (or, after Enter, the press on the form's button).
        answered?.(eventBits);
        while (!this.formPressed && !this.disposed && this.toldLater.length > 0) this.toldLater.shift()!();
      });
    };
    if (this.formPressed) this.toldLater.push(go);
    else go();
  }

  /** Emit the browser's submit event without requesting a navigation or posting the form. */
  private submitForm(form: HTMLFormElement, submitter: HTMLButtonElement | HTMLInputElement | null): void {
    if (!this.owns(form) || (submitter && (submitter.form !== form || submitter.matches(':disabled')))) return;
    if (!form.noValidate && !submitter?.formNoValidate && !HTMLFormElement.prototype.reportValidity.call(form)) return;
    const submitEv =
      typeof SubmitEvent === 'function'
        ? new SubmitEvent('submit', { bubbles: true, cancelable: true, submitter })
        : new Event('submit', { bubbles: true, cancelable: true });
    form.dispatchEvent(submitEv);
  }

  private submitOnEnter(event: Event): void {
    const key = event as KeyboardEvent;
    const field = this.originOf(event);
    if (key.key !== 'Enter' || key.isComposing || key.keyCode === 229 || key.defaultPrevented) return;
    // A worker cannot cancel a textarea's native newline after its keydown has
    // crossed the bridge. Let chat forms opt in to the same held submit as inputs.
    if (field instanceof HTMLTextAreaElement) {
      if (!field.hasAttribute('data-softn-enter-submit') || key.shiftKey) return;
    } else if (!(field instanceof HTMLInputElement) || !IMPLICIT_SUBMISSION_FIELDS.has(field.type)) return;
    const form = field.form;
    if (!form || !this.owns(form)) return;
    event.preventDefault();
    if (field instanceof HTMLTextAreaElement && key.repeat) return;
    this.formPresses.add(event);
    this.afterGuestEvent(event, () => {
      if (field.form !== form || !this.owns(field)) return;
      // form.elements omits image submit buttons. Search the form's own tree in document
      // order so that form-associated controls outside its children are included too.
      const root = form.getRootNode();
      const scope = root === this.docRootEl.getRootNode() ? this.docRootEl : root as ShadowRoot;
      let blockingFields = 0;
      for (const control of scope.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button')) {
        if (control.form !== form) continue;
        if (isSubmitButton(control)) {
          if (!control.matches(':disabled')) control.click();
          return;
        }
        if (control instanceof HTMLInputElement && IMPLICIT_SUBMISSION_FIELDS.has(control.type)) blockingFields++;
      }
      if (field instanceof HTMLTextAreaElement || blockingFields === 1) this.submitForm(form, null);
    });
  }

  /** Always keep input/select/focus state synced and block native form page navigations. */
  private installCoreInputSync(): void {
    const onSubmitCapture = (e: Event) => {
      // Never allow a form inside `<softn-app>` to navigate the host browser window
      e.preventDefault();
      if (!this.callbacks.onFormSubmit) return;
      const target = this.originOf(e);
      const form = target instanceof HTMLFormElement ? target : target?.closest?.('form') ?? null;
      if (!form || !this.owns(form)) return;
      const submitter = 'submitter' in e ? ((e as SubmitEvent).submitter as Element | null) : null;
      const isControlSubmitter = submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement;
      const action = ((isControlSubmitter ? submitter.getAttribute('formaction') : null) ?? form.getAttribute('action') ?? '').trim();
      const method = (((isControlSubmitter ? submitter.getAttribute('formmethod') : null) ?? form.getAttribute('method') ?? 'GET').trim().toUpperCase()) || 'GET';
      const params = new URLSearchParams();
      for (const el of Array.from(form.elements)) {
        if (el instanceof HTMLInputElement) {
          if (!el.name || el.disabled) continue;
          const t = (el.type || 'text').toLowerCase();
          if (t === 'submit' || t === 'button' || t === 'reset' || t === 'image' || t === 'file') continue;
          if ((t === 'checkbox' || t === 'radio') && !el.checked) continue;
          params.append(el.name, el.value);
        } else if (el instanceof HTMLTextAreaElement) {
          if (!el.name || el.disabled) continue;
          params.append(el.name, el.value);
        } else if (el instanceof HTMLSelectElement) {
          if (!el.name || el.disabled) continue;
          for (const opt of Array.from(el.selectedOptions)) params.append(el.name, opt.value);
        }
      }
      if (isControlSubmitter && submitter.name && !submitter.disabled) {
        params.append(submitter.name, submitter.value);
      }
      const req = { action, method, encoded: params.toString() };
      // A form no longer on the page once its submit has been heard goes nowhere, as in a browser.
      this.afterGuestEvent(e, () => {
        if (this.owns(form)) this.callbacks.onFormSubmit?.(req);
      });
    };
    // Every click on a link of the app's is the host's to carry out, never the browser's: the
    // link is an element of the embedding page, so followed natively it would move that
    // page (to the link's address, or to a fragment of its own address), and its `target`
    // is the app's word. A link out opens in a tab of its own with no handle on this page;
    // a fragment scrolls inside the app; a page of the app's is the container's to show;
    // anything else does nothing. v0.0.43 left links out to the browser, `target="_top"`
    // and all.
    const onClickCapture = (e: Event) => {
      const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
      let button = path.find(isSubmitButton);
      if (!button) {
        for (let cur = this.originOf(e); cur; cur = this.parentOf(cur) instanceof Element ? (this.parentOf(cur) as Element) : null) {
          if (isSubmitButton(cur)) {
            button = cur;
            break;
          }
        }
      }
      if (button?.form && this.owns(button) && this.owns(button.form)) {
        if (e.defaultPrevented || (e as MouseEvent).button > 0 || button.matches(':disabled')) return;
        const form = button.form;
        const formId = this.findNearestNodeId(form);
        const buttonId = this.findNearestNodeId(button);
        // A sandboxed frame can suppress the native submit event altogether. Handle the
        // activation once in every frame, after the guest can cancel the originating click.
        // Re-resolve live form/button by nodeId in case the click turn re-emitted them via op 'e'.
        e.preventDefault();
        this.formPresses.add(e);
        this.afterGuestEvent(e, () => {
          const liveFormNode = formId !== null ? this.nodes.get(formId) : undefined;
          const liveBtnNode = buttonId !== null ? this.nodes.get(buttonId) : undefined;
          const liveForm = liveFormNode instanceof HTMLFormElement ? liveFormNode : form;
          const liveBtn =
            liveBtnNode instanceof HTMLButtonElement || liveBtnNode instanceof HTMLInputElement
              ? liveBtnNode
              : button;
          this.submitForm(liveForm, liveBtn);
        });
        return;
      }
      // The link the click is on: the nearest one on its way out, through any shadow tree
      // of the app's (a link inside one, or one around an element that has one).
      const anchor = linkOnPath(e);
      if (!anchor || !this.owns(anchor)) return;
      e.preventDefault();
      const href = linkHrefOf(anchor);
      if (!href) return;
      if (href.startsWith('#')) {
        // A place in the tree the link is in: the app's page, or the shadow tree it is in. Once
        // the app's script has not cancelled the click, as the link's other ways are: scrolled
        // at once, `<a href="#">` with a click handler (a button, to much code) took the page
        // to its top on every click.
        this.afterGuestEvent(e, () => {
          const root = anchor.getRootNode() as ShadowRoot | Document;
          let to: Element | null = null;
          try {
            to = href.length > 1 ? root.getElementById?.(decodeURIComponent(href.slice(1))) ?? null : this.viewportEl;
          } catch {
            to = null;
          }
          if (to && this.owns(to)) this.scrollIntoBox(to as HTMLElement);
        });
        return;
      }
      if (isExternalHref(href) && !this.callbacks.onExternalLink) {
        this.openExternal(href);
        return;
      }
      // A link inside the app. Where the app's script listens for clicks, the link is its to
      // cancel, as in a browser: a router's link is followed by the script (pushState, and
      // the page it draws), and the page it names is not one to load. The script is a
      // thread away, so the page waits for its answer (the listener below hands the click
      // over and follows the link if it was not cancelled). It was followed at once: the
      // "Home" link of a single-page app loaded the app again from the start.
      this.afterGuestEvent(e, () => this.followClickedLink(href));
    };
    const onAuxClickCapture = (e: Event) => {
      if ((e as MouseEvent).button !== 1) return;
      const anchor = linkOnPath(e);
      if (!anchor || !this.owns(anchor)) return;
      e.preventDefault();
      const href = linkHrefOf(anchor);
      if (!href || href.startsWith('#')) return;
      if (isExternalHref(href)) {
        this.openExternal(href);
        return;
      }
      this.afterGuestEvent(e, () => this.followClickedLink(href));
    };
    const onInputOrChange = (e: Event) => {
      // Heard by the app's script, the field's state goes with the event (the listener below).
      if (this.listenedEvents.has(e.type)) return;
      const changes = this.extractInputSync(this.originOf(e));
      // Told with no event to answer: when the app has it is not known.
      this.typedAhead.forget();
      const field = fileField(this.originOf(e));
      if (field) {
        // The files picked go with the field's change: read first, then told together.
        void this.filesOf(field).then((files) => {
          if (!this.disposed) this.callbacks.onSync([...changes, ...files]);
        });
        return;
      }
      if (changes.length > 0) this.callbacks.onSync(changes);
    };
    // A click or a key of the person's in the app: what a save is allowed just after.
    const onActivation = () => {
      const now = performance.now();
      if (now >= this.quietUntil) this.lastActivation = now;
    };

    // On the app's page and on each shadow root attached in it: a form sent or a field
    // changed inside a shadow tree does not leave it, and a form the page never heard of
    // would be sent by the browser, taking the embedding page with it. An event that does
    // leave (a click) passes more than one of these, and is handled at the first.
    this.listen('submit', oncePerEvent(onSubmitCapture), true);
    this.listen('click', oncePerEvent(onClickCapture), false);
    this.listen('auxclick', oncePerEvent(onAuxClickCapture), false);
    this.listen('keydown', oncePerEvent(e => this.submitOnEnter(e)), false);
    this.listen('input', oncePerEvent(onInputOrChange), true);
    this.listen('change', oncePerEvent(onInputOrChange), true);
    // A <details> the page opened or closed by itself.
    this.listen('toggle', oncePerEvent(onInputOrChange), true);
    // A form's reset puts its fields back as its markup has them, and says nothing of them: the
    // app's document is told how they are once it is done (the reset happens after its event).
    // It kept what the person had typed and ticked.
    this.listen(
      'reset',
      oncePerEvent((e: Event) => {
        const form = this.originOf(e);
        if (!(form instanceof HTMLFormElement) || !this.owns(form)) return;
        setTimeout(() => {
          if (this.disposed || e.defaultPrevented) return;
          const changes: unknown[] = [];
          for (const field of Array.from(form.elements)) changes.push(...this.extractInputSync(field));
          if (changes.length > 0) this.callbacks.onSync(changes);
        }, 0);
      }),
      true
    );
    for (const type of ACTIVATIONS) this.listen(type, onActivation, true);
    // Where the person has scrolled the app's page and its elements to: told with the next
    // event the app hears, and once the scrolling stops, so that scrollTop reads it.
    this.listen(
      'scroll',
      (e: Event) => {
        const target = e.target;
        if (!(target instanceof Element) || !this.owns(target)) return;
        this.scrolledSince.add(target);
        if (this.scrollSettle !== null) clearTimeout(this.scrollSettle);
        this.scrollSettle = setTimeout(() => {
          this.scrollSettle = null;
          const changes = this.scrollChanges();
          if (changes.length > 0 && !this.disposed) this.callbacks.onSync(changes);
        }, SCROLL_SETTLE_MS);
      },
      true
    );
    // Where the person's click in the app left the focus, for an app's focus() just after it.
    this.listen(
      'click',
      () => {
        this.clickFocus = this.focusAround();
        this.clickFocusDeep = this.clickFocus ? deepestFocus(this.clickFocus) : null;
        this.clickFocusAt = performance.now();
      },
      true
    );
    const onInternalPointerDown = (e: Event) => {
      const pointer = e as PointerEvent;
      if (pointer.isPrimary === false || pointer.button > 0) return;
      const targetEl = this.originOf(e);
      const dragEl = targetEl?.closest?.('.softn-draggable, .softn-sortable-item, [data-softn-drag]');
      if (dragEl && this.owns(dragEl)) {
        const did = this.findNearestNodeId(dragEl);
        if (did !== null) {
          this.activeDragNodeId = did;
          this.activeDragPointerId = 'pointerId' in e ? (e as PointerEvent).pointerId : null;
        }
      }
    };
    this.listen('pointerdown', oncePerEvent(onInternalPointerDown), true);
    const onWinDragMove = (e: Event) => {
      if (this.disposed || this.activeDragNodeId === null || this.seenWindowEvents.has(e)) return;
      if (this.activeDragPointerId !== null && 'pointerId' in e && (e as PointerEvent).pointerId !== this.activeDragPointerId) return;
      if (!this.listenedEvents.has('pointermove')) return;
      this.seenWindowEvents.add(e);
      const dragEl = this.nodes.get(this.activeDragNodeId);
      const el = dragEl instanceof Element ? dragEl : null;
      const props = serializeDomEvent(e, el, this.findNearestNodeId.bind(this), this.origin(true));
      this.callbacks.onEvent(this.activeDragNodeId, 'pointermove', props, []);
    };
    const onWinDragEnd = (e: Event) => {
      if (this.activeDragNodeId === null) return;
      if (this.activeDragPointerId !== null && 'pointerId' in e && (e as PointerEvent).pointerId !== this.activeDragPointerId) return;
      const dragId = this.activeDragNodeId;
      this.activeDragNodeId = null;
      this.activeDragPointerId = null;
      if (this.disposed || this.seenWindowEvents.has(e)) return;
      const etype = e.type === 'pointercancel' ? 'pointercancel' : 'pointerup';
      if (!this.listenedEvents.has(etype)) return;
      this.seenWindowEvents.add(e);
      const dragEl = this.nodes.get(dragId);
      const el = dragEl instanceof Element ? dragEl : null;
      const props = serializeDomEvent(e, el, this.findNearestNodeId.bind(this), this.origin(false));
      this.callbacks.onEvent(dragId, etype, props, []);
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('pointermove', onWinDragMove);
      window.addEventListener('pointerup', onWinDragEnd);
      window.addEventListener('pointercancel', onWinDragEnd);
      this.cleanupFns.push(() => {
        window.removeEventListener('pointermove', onWinDragMove);
        window.removeEventListener('pointerup', onWinDragEnd);
        window.removeEventListener('pointercancel', onWinDragEnd);
      });
    }

    this.cleanupFns.push(() => {
      for (const { type, fn, capture } of this.listening) {
        this.docRootEl.removeEventListener(type, fn, capture);
        for (const root of this.shadowRoots) root.removeEventListener(type, fn, capture);
      }
      this.listening.length = 0;
      this.shadowRoots.clear();
    });
  }

  private ensureEventListener(eventType: string): void {
    if (typeof eventType !== 'string' || !eventType || this.listenedEvents.has(eventType)) return;
    // Each kind is a listener on the embedding page's element: no app has a use for more
    // kinds than there are.
    if (this.listenedEvents.size >= MAX_EVENT_TYPES) return;
    if (eventType === 'softn:viewport') {
      this.listenedEvents.add(eventType);
      const onResize = () => {
        this.callbacks.onEvent(-1, 'softn:viewport', {
          v: [
            this.docRootEl.clientWidth || window.innerWidth || 1024,
            this.docRootEl.clientHeight || window.innerHeight || 768,
            window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 1 : 0,
            window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 1 : 0,
            window.devicePixelRatio || 1,
            window.matchMedia?.('(pointer: coarse)').matches ? 1 : 0,
          ],
        }, []);
      };
      window.addEventListener('resize', onResize);
      let viewportRo: ResizeObserver | null = null;
      if (typeof ResizeObserver === 'function') {
        viewportRo = new ResizeObserver(onResize);
        viewportRo.observe(this.docRootEl);
      }
      this.cleanupFns.push(() => {
        window.removeEventListener('resize', onResize);
        viewportRo?.disconnect();
      });

      return;
    }

    this.listenedEvents.add(eventType);

    // Told by page-input.ts, whether listened for or not; listening for a gamepad asks for them.
    if (eventType === 'pointerlockchange' || eventType === 'pointerlockerror') return;
    if (eventType === 'gamepadconnected' || eventType === 'gamepaddisconnected') {
      this.input.wantPads();
      return;
    }

    const useCapture = CAPTURE_ONLY_EVENTS.has(eventType);

    const handler = (e: Event) => {
      this.seenWindowEvents.add(e);
      // The element it happened on, inside whatever shadow tree of the app's: at the app's
      // page an event that left one reads as its host's. The app's page scrolled is its
      // document scrolled (window.addEventListener('scroll', …)).
      const targetEl = this.originOf(e);
      // Never leak composed events originating inside a nested `<softn-app>` container's closed ShadowRoot to the outer app.
      if (isNestedAppElement(targetEl)) {
        const heldNested = this.heldDefaults.get(e);
        this.heldDefaults.delete(e);
        heldNested?.();
        return;
      }
      const nodeId = eventType === 'scroll' && targetEl === this.docRootEl ? -1 : this.findNearestNodeId(targetEl);
      const held = this.heldDefaults.get(e);
      this.heldDefaults.delete(e);
      if (nodeId === null) {
        held?.();
        return;
      }

      // A field's state goes with what can change it: not with a move, a wheel or a scroll, which
      // change none and come many a second (a large textarea's text under the pointer was read
      // and sent with each). What the person types is told with its own input.
      const fieldSync = FIELDLESS_EVENTS.has(eventType)
        ? []
        : eventType === 'submit' && targetEl instanceof HTMLFormElement
          ? Array.from(targetEl.elements).flatMap((ctrl) =>
              this.owns(ctrl) ? this.extractInputSync(ctrl, false) : []
            )
          : this.extractInputSync(targetEl, eventType === 'click');
      const syncChanges = [...this.scrollChanges(), ...fieldSync];
      // The focused element inside the app's own root. (The document's is the embedding
      // page's `<softn-app>` element, which is none of the app's, so the app's script never
      // learned where the focus was.) Inside a shadow tree of the app's, the one in there.
      const root = this.viewportEl.getRootNode() as ShadowRoot | Document;
      let activeEl = root.activeElement;
      while (activeEl?.shadowRoot && this.shadowRoots.has(activeEl.shadowRoot) && activeEl.shadowRoot.activeElement) activeEl = activeEl.shadowRoot.activeElement;
      const activeId = activeEl instanceof Element && this.owns(activeEl) ? this.findNearestNodeId(activeEl) : null;
      syncChanges.push(['f', activeId ?? 0]);

      if (eventType === 'keydown') this.keysDown.add(keyOf(e));
      else if (eventType === 'keyup') this.keysDown.delete(keyOf(e));
      const allowCachedOrigin = eventType === 'mousemove' || eventType === 'pointermove' || eventType === 'touchmove';
      const props = serializeDomEvent(e, targetEl, this.findNearestNodeId.bind(this), this.origin(allowCachedOrigin));
      const typed = !FIELDLESS_EVENTS.has(eventType) && this.typedAhead.untold(targetEl);
      const menu = eventType === 'contextmenu' ? this.rightClicks.heard(e, targetEl) : undefined;
      const answered =
        !held && !typed && !menu
          ? undefined
          : (eventBits: number) => {
              if (typed) this.typedAhead.answered(answered);
              menu?.((eventBits & 1) === 1);
              if (!this.disposed && !(eventBits & 1)) held?.();
            };
      if (typed) this.typedAhead.told(answered);
      // A file field that changed: its files are read (for an app allowed them) and told
      // with the event, so that input.files is true by the time the script hears of it.
      const field = eventType === 'change' || eventType === 'input' ? fileField(targetEl) : null;
      if (field) {
        void this.filesOf(field).then((files) => {
          if (!this.disposed) this.tell(false, nodeId, eventType, props, [...syncChanges, ...files], answered);
        });
        return;
      }
      this.tell(held !== undefined && this.formPresses.has(e), nodeId, eventType, props, syncChanges, answered);
    };

    this.listen(eventType, oncePerEvent(handler), useCapture);

    // Of the page the app is drawn in, which is a frame's in an editor's preview.
    const view = this.docRootEl.ownerDocument.defaultView ?? window;
    // Scoped global `window` keyboard forwarding: allows `T` tablet, `WASD`, `Space`, `<Controls>`,
    // and `window.addEventListener('keydown'|'keyup', ...)` to work when focus sits on `document.body`
    // or a non-focusable `<canvas>` / `<softn-scene3d>`, for the app the person is in (person-in-app.ts).
    if (eventType === 'keydown' || eventType === 'keyup') {
      const onWinKey = (ev: Event) => {
        if (this.disposed || this.seenWindowEvents.has(ev)) return;
        const key = keyOf(ev);
        // A key the app heard go down comes up for it wherever the person is by then: they walked on for ever.
        const released = eventType === 'keyup' && this.keysDown.delete(key);
        if (!released && typeof ev.composedPath === 'function') {
          for (const node of ev.composedPath()) {
            if (node === this.viewportEl || node === this.docRootEl) break;
            if (node instanceof Element) {
              if (isNestedAppElement(node) || node.getAttribute('role') === 'dialog' || node.hasAttribute('data-softn-extension-notice')) {
                return;
              }
            }
          }
        }
        if (!released && !this.input.hears(ev)) return;
        this.seenWindowEvents.add(ev);
        if (eventType === 'keydown') {
          this.keysDown.add(key);
          const ke = ev as KeyboardEvent;
          const isNavKey =
            ke.key === ' ' ||
            ke.key === 'ArrowUp' ||
            ke.key === 'ArrowDown' ||
            ke.key === 'ArrowLeft' ||
            ke.key === 'ArrowRight';
          if (isNavKey) {
            const rect = this.viewportEl.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0 && this.viewportEl.querySelector('softn-scene3d, canvas')) {
              ke.preventDefault();
            }
          }
        }
        const props = serializeDomEvent(ev, this.viewportEl, this.findNearestNodeId.bind(this), this.origin(false));
        this.callbacks.onEvent(1, eventType, props, []);
      };
      view.addEventListener(eventType, onWinKey);
      this.cleanupFns.push(() => view.removeEventListener(eventType, onWinKey));
    }

    // Forward `window` blur so `<Controls>` releases held movement keys on tab/window switch.
    if (eventType === 'blur') {
      const onWinBlur = () => {
        if (this.disposed) return;
        this.callbacks.onEvent(-1, 'blur', {}, []);
      };
      view.addEventListener('blur', onWinBlur);
      this.cleanupFns.push(() => view.removeEventListener('blur', onWinBlur));
    }

    // An image of the first page may have loaded before the script asked to hear of it (its
    // script starts a thread away): each one that has is said now, once, so that
    // img.complete and the sizes the script reads are true from the start.
    if (eventType === 'load') {
      queueMicrotask(() => {
        if (this.disposed) return;
        for (const img of Array.from(this.viewportEl.querySelectorAll('img'))) {
          if (!img.complete || !img.getAttribute('src')) continue;
          const id = this.findNearestNodeId(img);
          if (id === null || id <= 1 || this.nodes.get(id) !== img) continue;
          const ok = img.naturalWidth > 0;
          this.callbacks.onEvent(id, ok ? 'load' : 'error', ok ? { naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight } : {}, []);
        }
      });
    }
  }

  private findNearestNodeId(el: Element | null): number | null {
    // Out through a shadow tree of the app's, to the element it is attached to.
    for (let cur: Node | null = el; cur; cur = this.parentOf(cur)) {
      if (!(cur instanceof Element)) continue;
      const raw = cur.getAttribute(NODE_ID_ATTR);
      if (raw !== null) {
        const n = Number(raw);
        if (Number.isInteger(n)) return n;
      }
      if (cur === this.viewportEl) return 1;
    }
    return null;
  }

  /**
   * What the person did to the field an event is on, for the app's document to know before
   * the event is heard.
   *
   * `clicked`: a click is heard after the page has ticked the box, and the app's document
   * ticks its own when it hears the click (and unticks it when the code cancels). Told how
   * the box is now, it ticked a box already ticked back off: `event.target.checked` read
   * false in the click of a box just ticked, and a framework that asks on the click whether
   * the box changed (React) heard no change at all. So for a click the document is told how
   * the box was; a radio button, whose earlier state the page no longer has, is left as the
   * document has it.
   */
  private extractInputSync(target: EventTarget | null, clicked = false): unknown[] {
    const changes: unknown[] = [];
    if (!(target instanceof Element)) return changes;
    const id = this.findNearestNodeId(target);
    if (id === null || id <= 1) return changes;

    if (target instanceof HTMLInputElement) {
      if (target.type === 'checkbox' || target.type === 'radio') {
        if (!clicked) {
          changes.push(['k', id, target.checked]);
          // A radio picked unticks the one of its group that was ticked: the page does that
          // itself, and the app's document is told so here. Told only of the one picked, it
          // had two of the group ticked (`:checked`, the group's value and a FormData of the
          // form read both). (A click is heard with the document ticking it, which unticks the rest.)
          if (target.type === 'radio' && target.checked) this.radioGroupSync(target, changes);
        } else if (target.type === 'checkbox') changes.push(['k', id, !target.checked]);
      } else if (target.type === 'file') {
        // What a file field says of itself is the name of what was picked: the app's to
        // know when it was allowed files, as the file is.
        changes.push(['v', id, this.filesGranted ? target.value : '']);
      } else {
        changes.push(['v', id, target.value]);
      }
    } else if (target instanceof HTMLTextAreaElement) {
      changes.push(['v', id, target.value]);
    } else if (target instanceof HTMLSelectElement) {
      if (target.multiple) {
        const indices: number[] = [];
        for (let i = 0; i < target.options.length; i++) {
          if (target.options[i].selected) indices.push(i);
        }
        changes.push(['S', id, indices]);
      } else {
        changes.push(['s', id, target.selectedIndex]);
      }
      changes.push(['v', id, target.value]);
    } else if (target instanceof HTMLDetailsElement) {
      // Opened or closed by the page itself (its summary clicked): its `open` as the page has it.
      changes.push(['A', id, 'open', target.open ? '' : null]);
    }
    return changes;
  }

  /** The other radios of a picked radio's group (its name, its form, its tree), each as unticked, for the app's document. */
  private radioGroupSync(radio: HTMLInputElement, changes: unknown[]): void {
    const name = radio.name;
    if (!name) return;
    const root = radio.getRootNode();
    const scope = root === this.docRootEl.getRootNode() ? this.docRootEl : root instanceof ShadowRoot && this.shadowRoots.has(root) ? root : null;
    if (!scope) return;
    for (const other of Array.from(scope.querySelectorAll('input'))) {
      if (other === radio || other.type !== 'radio' || other.checked || other.name !== name || other.form !== radio.form) continue;
      const otherId = Number(other.getAttribute(NODE_ID_ATTR));
      if (Number.isInteger(otherId) && otherId > 1 && this.nodes.get(otherId) === other) changes.push(['k', otherId, false]);
    }
  }

  /**
   * Where the app's box is in the window, and how far it is scrolled. The box is the app's
   * window: its `position: fixed` elements are placed from the box's corner, and its page
   * scrolls inside it. So the pointer's place and an element's measured box are told from
   * that corner. They were told from the window's: a menu an app put at the pointer was
   * drawn as far off as the app was from the window's corner, and an app learned where in
   * the embedding page it had been put.
   */
  private origin(allowCached = false): AppOrigin {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!allowCached || !this.cachedOriginBox || now - this.cachedOriginBox.at > 120) {
      const box = typeof this.docRootEl.getBoundingClientRect === 'function' ? this.docRootEl.getBoundingClientRect() : null;
      this.cachedOriginBox = { left: box?.left ?? 0, top: box?.top ?? 0, at: now };
    }
    return {
      left: this.cachedOriginBox.left,
      top: this.cachedOriginBox.top,
      scrollLeft: this.docRootEl.scrollLeft || 0,
      scrollTop: this.docRootEl.scrollTop || 0,
    };
  }

  /**
   * The files the person picked in a file field, as a change for the app's document: read
   * here, on the page, for an app the person allowed files; for any other the field's
   * files are none, and the app is told why. Read once for each choice (the field says
   * both `input` and `change` of it).
   */
  private filesOf(field: HTMLInputElement): Promise<unknown[]> {
    const id = this.findNearestNodeId(field);
    if (id === null || id <= 1) return Promise.resolve([]);
    const kept = this.pickedFiles.get(field);
    // A field says both `input` and `change` of one choice: the files go with the first, and the second says only that they are the same.
    if (kept && kept.list === field.files) return kept.change.then(() => [['F', id, { again: true }]]);
    const list = field.files;
    const chosen = list ? Array.from(list) : [];
    const change = (async (): Promise<unknown[]> => {
      if (!this.filesGranted) return [['F', id, { files: [], refused: chosen.length > 0 }]];
      const files: Array<{ name: string; type: string; lastModified: number; size: number; base64: string }> = [];
      let skipped = 0;
      let total = 0;
      for (const file of chosen) {
        if (files.length >= MAX_PICKED_FILES || file.size > MAX_PICKED_FILE_BYTES || total + file.size > MAX_PICKED_BYTES) {
          skipped++;
          continue;
        }
        try {
          const bytes = await readFile(file);
          total += bytes.byteLength;
          files.push({ name: file.name, type: file.type, lastModified: file.lastModified, size: bytes.byteLength, base64: bytesToBase64(bytes) });
        } catch {
          skipped++;
        }
      }
      return [['F', id, skipped > 0 ? { files, skipped } : { files }]];
    })();
    this.pickedFiles.set(field, { list, change });
    return change;
  }

  /** Where each element the person scrolled since the app was last told is now, by its id (the app's page is its body's, 1). */
  private scrollChanges(): unknown[] {
    if (this.scrolledSince.size === 0) return [];
    const changes: unknown[] = [];
    for (const el of this.scrolledSince) {
      if (!el.isConnected) continue;
      const id = el === this.docRootEl || el === this.viewportEl ? 1 : Number(el.getAttribute(NODE_ID_ATTR));
      if (Number.isInteger(id) && id >= 1) changes.push(['Y', id, el.scrollTop, el.scrollLeft]);
    }
    this.scrolledSince.clear();
    return changes;
  }

  private installResizeObserver(): void {
    if (typeof ResizeObserver !== 'function') return;
    this.resizeObserver = new ResizeObserver((entries) => {
      for (const { target, borderBoxSize } of entries) if (borderBoxSize?.[0]) this.laidOut.set(target, [borderBoxSize[0].inlineSize, borderBoxSize[0].blockSize]);
      this.cachedOriginBox = null;
      this.scheduleBoxMeasure();
    });
  }

  private boxOf(id: number, node: Element, origin: { left: number; top: number }): MeasuredBoxTuple {
    const rect = node.getBoundingClientRect();
    // With how much it holds, for scrollHeight: a box and what scrolls inside it differ.
    const htmlEl = node as HTMLElement;
    // Its size as laid out, where a transform draws it at another: what offsetWidth and a
    // ResizeObserver go by. (offsetWidth is a whole number: the browser's own observer has the fraction.)
    const { offsetWidth, offsetHeight } = htmlEl;
    const apart = (a: readonly [number, number], width: number, height: number, by: number): boolean => Math.abs(a[0] - width) >= by || Math.abs(a[1] - height) >= by;
    const exact = this.laidOut.get(node);
    const known = exact !== undefined && !apart(exact, offsetWidth, offsetHeight, 1);
    const size: readonly [number, number] = known ? exact : [offsetWidth, offsetHeight];
    const box: MeasuredBoxTuple = [
      id,
      rect.left - origin.left,
      rect.top - origin.top,
      rect.width,
      rect.height,
      node.scrollWidth,
      node.scrollHeight,
      typeof htmlEl.offsetLeft === 'number' ? htmlEl.offsetLeft : 0,
      typeof htmlEl.offsetTop === 'number' ? htmlEl.offsetTop : 0,
    ];
    if ((offsetWidth || offsetHeight) && apart(size, rect.width, rect.height, known ? 0.004 : 1)) box.push(size[0], size[1]);
    return box;
  }

  /**
   * The size of everything the page was drawn with, for the app to have as its code starts. An
   * element was measured once the app had asked for its size, and the first answer was 0: a script
   * that laid out a chart by its box's width as it started drew it with none.
   */
  measureDrawn(): MeasuredBoxTuple[] {
    const origin = this.origin();
    const boxes: MeasuredBoxTuple[] = [];
    for (const [id, node] of this.nodes) {
      if (boxes.length >= HostDomPatcher.MAX_MEASURED_IDS) break;
      if (!(node instanceof Element) || !node.isConnected) continue;
      const box = this.boxOf(id, node, origin);
      boxes.push(box);
      this.heedHidden(box, node);
    }
    return boxes;
  }

  /** Remember an element that is not drawn, where the one around it is. */
  private heedHidden([id, , , width, height]: MeasuredBoxTuple, node: Element): void {
    if (width || height || this.hidden.size >= MAX_NEW_MEASURED || this.hidden.has(id) || NEVER_DRAWN.test(node.localName) || node.getClientRects().length > 0) return;
    const parent = node.parentElement;
    if (!parent || (parent.getClientRects().length === 0 && getComputedStyle(parent).display !== 'contents')) return;
    if (getComputedStyle(node).display !== 'contents') this.hidden.set(id, false);
  }

  /** What was hidden and is drawn now, with what is in it, for measuring. */
  private shownNow(): Array<[number, Element]> {
    const shown: Array<[number, Element]> = [];
    for (const [id, was] of this.hidden) {
      const node = this.nodes.get(id);
      if (!(node instanceof Element)) { this.hidden.delete(id); continue; }
      const drawn = node.isConnected && node.getClientRects().length > 0;
      if (drawn === was) continue;
      this.hidden.set(id, drawn);
      if (!drawn) continue;
      for (const el of [node, ...node.querySelectorAll(`[${NODE_ID_ATTR}]`)]) {
        if (shown.length >= MAX_NEW_MEASURED) return shown;
        const own = el === node ? id : Number(el.getAttribute(NODE_ID_ATTR));
        if (this.nodes.get(own) === el && !this.measuredIds.has(own)) shown.push([own, el]);
      }
    }
    return shown;
  }

  /**
   * For an app whose code reads sizes: what it makes from now on is measured as it is drawn, once.
   * (One it asks about is measured from then on. Asked first, an element had no size yet, and an
   * app that asks once, in its next frame, as a menu that places itself does, was told 0.)
   */
  measureNew(): void {
    this.newIds ??= new Set();
  }

  private scheduleBoxMeasure(): void {
    if (this.measureScheduled || this.disposed) return;
    this.measureScheduled = true;
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => this.measureNow());
    else setTimeout(() => this.measureNow(), 0);
  }

  /** What is to be measured in this frame, now: before the app is told of the frame, which it may ask sizes in. */
  measureNow(): void {
    if (!this.measureScheduled) return;
    this.measureScheduled = false;
    if (this.disposed || (this.measuredIds.size === 0 && !this.newIds?.size && this.hidden.size === 0)) return;
    const boxes: MeasuredBoxTuple[] = [];
    const origin = this.origin();
    for (const id of this.newIds ?? []) {
      const node = this.nodes.get(id);
      if (!(node instanceof Element) || !node.isConnected || this.measuredIds.has(id)) continue;
      const box = this.boxOf(id, node, origin);
      boxes.push(box);
      this.heedHidden(box, node);
    }
    this.newIds?.clear();
    for (const [id, node] of this.shownNow()) {
      const box = this.boxOf(id, node, origin);
      boxes.push(box);
      this.heedHidden(box, node);
    }
    // Also observe up to 2 ancestor wrappers of any measured <canvas> (e.g. R3F events.connected div)
    // so controllers reading element.clientWidth/clientHeight never observe 0 on first interaction.
    for (const id of [...this.measuredIds]) {
      if (this.measuredIds.size >= HostDomPatcher.MAX_MEASURED_IDS) break;
      const node = this.nodes.get(id);
      if (node instanceof HTMLCanvasElement && node.isConnected) {
        let anc = node.parentElement;
        for (let depth = 0; depth < 2 && anc && this.measuredIds.size < HostDomPatcher.MAX_MEASURED_IDS; depth++, anc = anc.parentElement) {
          const aid = Number(anc.getAttribute(NODE_ID_ATTR));
          if (Number.isInteger(aid) && aid > 1 && !this.measuredIds.has(aid)) {
            this.measuredIds.add(aid);
            this.resizeObserver?.observe(anc);
          }
        }
      }
    }
    for (const id of this.measuredIds) {
      const node = this.nodes.get(id);
      if (node instanceof Element && node.isConnected) {
        const tuple = this.boxOf(id, node, origin);
        const prev = this.lastMeasuredBoxes.get(id);
        if (
          !prev ||
          prev[1] !== tuple[1] ||
          prev[2] !== tuple[2] ||
          prev[3] !== tuple[3] ||
          prev[4] !== tuple[4] ||
          prev[5] !== tuple[5] ||
          prev[6] !== tuple[6] ||
          prev[7] !== tuple[7] ||
          prev[8] !== tuple[8] ||
          prev[9] !== tuple[9] ||
          prev[10] !== tuple[10]
        ) {
          this.lastMeasuredBoxes.set(id, tuple);
          boxes.push(tuple);
        }
      }
    }
    if (boxes.length > 0) {
      this.callbacks.onSync([['B', boxes]]);
    }
  }

  private attachUiExtensionHooks(el: Element, lower: string): void {
    const ext = el as unknown as Record<string, unknown>;
    if (lower === 'softn-scene3d' || lower === 'softn-tilemap') {
      ext._softnResolveVfs = (relPath: string) => this.archive.getBlobUrl(relPath, this.entryPath);
      ext._softnCheckExternalUrl = (rawUrl: string) =>
        !targetsEmbeddingHost(rawUrl) && isExternalUrlAllowed(rawUrl, this.permissions.permissions?.net, this.netGranted);
      if (lower === 'softn-scene3d' && this.runtimeUrl) {
        ext._softnRuntimeUrl = this.runtimeUrl;
      }
    } else if (lower === 'softn-microphone' || lower === 'softn-filechooser') {
      ext._softnRequestCap = async (cap: string) => {
        if (this.disposed) return false;
        if (typeof this.callbacks.onRequestCapability === 'function') {
          return Boolean(await this.callbacks.onRequestCapability(cap));
        }
        return cap === 'files' ? this.filesGranted : false;
      };
      if (lower === 'softn-filechooser' && typeof this.callbacks.onRegisterPickedFile === 'function') {
        ext._softnRegisterFile = (file: File) => (this.disposed ? null : this.callbacks.onRegisterPickedFile!(file));
      }
    }
  }

  /** Attach VFS and capability hooks to statically parsed `<softn-*>` custom elements in initial HTML. */
  adoptUiExtensions(root: Element): void {
    const walk = (node: Element) => {
      const lower = node.tagName.toLowerCase();
      if (lower.startsWith('softn-')) {
        this.attachUiExtensionHooks(node, lower);
        if (lower === 'softn-tilemap') {
          const tm = node as unknown as { _parseAndSync?: () => void };
          if (typeof tm._parseAndSync === 'function') {
            try { tm._parseAndSync(); } catch { /* ignore */ }
          }
        }
      }
      for (const child of Array.from(node.children)) walk(child);
    };
    walk(root);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.activeDragNodeId = null;
    this.activeDragPointerId = null;
    this.input.dispose();
    for (const fn of this.cleanupFns) fn();
    this.cleanupFns.length = 0;
    if (this.scrollSettle !== null) clearTimeout(this.scrollSettle);
    this.scrollSettle = null;
    this.scrolledSince.clear();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    // What the page held of other documents ends with it: each nested app, and each frame's site.
    for (const app of this.nestedApps.values()) this.stopNestedApp(app);
    this.nestedApps.clear();
    if (this.nestedRetry !== null) clearTimeout(this.nestedRetry);
    this.nestedRetry = null;
    this.nestedRetryAt = Number.POSITIVE_INFINITY;
    this.pendingFlashEmbeds.clear();
    this.pendingFlashParams.clear();
    this.flashObjectChildren.clear();
    for (const frame of [...this.frames.keys()]) this.forgetFrame(frame);
    this.nodes.clear();
    this.shadowSheets.clear();
    this.rootIds.clear();
    this.imageCache.clear();
    this.lastImageName = '';
    for (const kept of this.animations.values()) {
      try { kept.animation.cancel(); } catch { /* ignore */ }
    }
    this.animations.clear();
    for (const controller of this.readableAborts.values()) {
      controller.abort();
    }
    this.readableAborts.clear();
    for (const url of this.readableUrls.values()) {
      if (url.startsWith('blob:')) URL.revokeObjectURL(url);
    }
    this.readableUrls.clear();
    this.readableSizes.clear();
    for (const canvas of this.offPage2d.values()) {
      canvas.width = 0;
      canvas.height = 0;
    }
    this.offPage2d.clear();
    this.drawnLately.clear();
    this.shadowRoots.clear();
    this.rootsOffPage.clear();
    this.guestRootCustomProps.clear();
    this.styleSheets.clear();
    this.dirtyStyleSheets.clear();
    this.cachedOriginBox = null;
    this.styleTextOwner.clear();
    this.inlineStyleCache.clear();
    this.writtenSheets.clear();
    this.links.clear();
    this.linkNews.clear();
    this.pendingProperties.clear();
    this.measuredIds.clear();
    this.sweptMeasured.clear();
    this.lastMeasuredBoxes.clear();
    this.hidden.clear();
    this.listenedEvents.clear();
    this.toldLater.length = 0;
    this.offPage.clear();
    this.clickFocus = null;
    this.clickFocusDeep = null;
    this.movedFocus = null;
  }
}

/** A focused element the app's document told again: see HostDomPatcher.movedFocus. */
interface MovedFocus {
  id: number;
  from: Element;
  start: number | null;
  end: number | null;
  direction: string | null;
  value: string | null;
  scrollTop: number;
  scrollLeft: number;
}

/** The element holding the focus inside `el`, through its open shadow trees: `el` itself when none does. */
function deepestFocus(el: Element): Element {
  let deep = el;
  for (let depth = 0; depth < 32; depth++) {
    const inner = deep.shadowRoot?.activeElement;
    if (!inner) break;
    deep = inner;
  }
  return deep;
}

/** A key by its place on the keyboard: with Shift let go of in between, the letter that comes up is another. */
const keyOf = (e: Event): string => (e as KeyboardEvent).code || (e as KeyboardEvent).key;

const IMPLICIT_SUBMISSION_FIELDS = new Set(['text', 'search', 'url', 'tel', 'email', 'password', 'date', 'month', 'week', 'time', 'datetime-local', 'number']);

function isSubmitButton(node: EventTarget): node is (HTMLButtonElement | HTMLInputElement) & { type: 'submit' | 'image' } {
  return (node instanceof HTMLButtonElement && node.type === 'submit') ||
    (node instanceof HTMLInputElement && (node.type === 'submit' || node.type === 'image'));
}

const XLINK_NS = 'http://www.w3.org/1999/xlink';

function linkHrefOf(el: Element): string {
  return (el.getAttribute('href') ?? el.getAttributeNS(XLINK_NS, 'href') ?? '').trim();
}

function isLinkWithHref(el: Element): boolean {
  return isLinkElement(el.localName.toLowerCase()) && (el.hasAttribute('href') || el.hasAttributeNS(XLINK_NS, 'href'));
}

/** The nearest link on an event's way out, through any shadow tree. */
function linkOnPath(e: Event): Element | null {
  const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
  for (const node of path) if (node instanceof Element && isLinkWithHref(node)) return node;
  let cur: Element | null = e.target instanceof Element ? e.target : null;
  while (cur) {
    if (isLinkWithHref(cur)) return cur;
    cur = cur.parentElement;
  }
  return null;
}

/** `fn`, run once for an event however many of the app's roots it passes. */
function oncePerEvent(fn: (e: Event) => void): (e: Event) => void {
  const seen = new WeakSet<Event>();
  return (e) => {
    if (seen.has(e)) return;
    seen.add(e);
    fn(e);
  };
}

/** What a person does that an app may save a file just after. */
const ACTIVATIONS = ['keydown', 'click'] as const;

/** The file field an event is on, if it is one. */
function fileField(target: EventTarget | null): HTMLInputElement | null {
  return target instanceof HTMLInputElement && target.type === 'file' ? target : null;
}

/** A picked file's bytes. Through a FileReader: every page that has file fields has one. */
function readFile(file: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error('The file could not be read'));
    reader.readAsArrayBuffer(file);
  });
}

/** The corner of the app's box in the window, and how far the box is scrolled. */
interface AppOrigin {
  left: number;
  top: number;
  scrollLeft: number;
  scrollTop: number;
}

/** A key's older names, each a number. */
const KEY_NUMBERS = ['keyCode', 'which', 'charCode', 'location'] as const;

/** The most points of one touch list told: more fingers than a screen takes. */
const MAX_TOUCH_POINTS = 32;

/** A list of touch points as data, from the corner of the app's box (see origin()). */
function touchPoints(list: TouchList | null | undefined, origin: AppOrigin): Array<Record<string, number>> {
  const points: Array<Record<string, number>> = [];
  const count = list && typeof list.length === 'number' ? Math.min(list.length, MAX_TOUCH_POINTS) : 0;
  for (let i = 0; i < count; i++) {
    const t = typeof list!.item === 'function' ? list!.item(i) : (list as unknown as ArrayLike<Touch>)[i];
    if (!t) continue;
    const clientX = t.clientX - origin.left;
    const clientY = t.clientY - origin.top;
    points.push({
      identifier: t.identifier,
      clientX,
      clientY,
      pageX: clientX + origin.scrollLeft,
      pageY: clientY + origin.scrollTop,
      // From the box's corner too, as a mouse's are: a swipe is read from how far screenX went.
      screenX: clientX,
      screenY: clientY,
      radiusX: Number(t.radiusX) || 0,
      radiusY: Number(t.radiusY) || 0,
      rotationAngle: Number(t.rotationAngle) || 0,
      force: Number(t.force) || 0,
    });
  }
  return points;
}

/** What a field hears as its caret moves, or as the person leaves it for a button that writes at it. */
const CARET_EVENTS = new Set(['input', 'select', 'keydown', 'keyup', 'pointerup', 'mouseup', 'click', 'focusin', 'focusout', 'blur']);

function serializeDomEvent(
  e: Event,
  targetEl: Element | null,
  findId: (el: Element | null) => number | null,
  origin: AppOrigin
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if ('key' in e) {
    const ke = e as KeyboardEvent;
    out.key = ke.key;
    out.code = ke.code;
    out.ctrlKey = ke.ctrlKey;
    out.shiftKey = ke.shiftKey;
    out.altKey = ke.altKey;
    out.metaKey = ke.metaKey;
    out.repeat = ke.repeat;
    out.isComposing = ke.isComposing;
    if (targetEl) {
      const tag = targetEl.tagName.toUpperCase();
      out.targetTag = tag;
      out.targetEditable =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        Boolean((targetEl as HTMLElement).isContentEditable);
    }
    // The older names of a key, which much code still reads (`e.keyCode === 13`): undefined, before.
    for (const name of KEY_NUMBERS) {
      const v = (ke as unknown as Record<string, unknown>)[name];
      if (typeof v === 'number') out[name] = v;
    }
  }
  if ('clientX' in e) {
    const me = e as MouseEvent;
    // From the corner of the app's box, and in the app's page from that page's corner (see origin()).
    out.clientX = me.clientX - origin.left;
    out.clientY = me.clientY - origin.top;
    out.pageX = me.clientX - origin.left + origin.scrollLeft;
    out.pageY = me.clientY - origin.top + origin.scrollTop;
    // The box is the app's screen: where the page is on the person's is not the app's to know,
    // and a drag reads only how far the pointer went.
    out.screenX = out.clientX;
    out.screenY = out.clientY;
    // How far it moved since the last, which a drag and a pointer-locked look read.
    if (typeof me.movementX === 'number') out.movementX = me.movementX;
    if (typeof me.movementY === 'number') out.movementY = me.movementY;
    out.button = me.button;
    out.buttons = me.buttons;
    out.ctrlKey = me.ctrlKey;
    out.shiftKey = me.shiftKey;
    out.altKey = me.altKey;
    out.metaKey = me.metaKey;
    if (targetEl) {
      // From the target's padding edge, inside its border, as a browser has it: the browser's
      // own where the event is on the element the app knows it by (and a move asks for no
      // layout). Told from the border's outer edge, a drawing on a canvas with a border was
      // the border's width off the pointer.
      if (targetEl === e.target && typeof me.offsetX === 'number' && typeof me.offsetY === 'number') {
        out.offsetX = me.offsetX;
        out.offsetY = me.offsetY;
      } else {
        const rect = targetEl.getBoundingClientRect();
        out.offsetX = me.clientX - rect.left - (targetEl.clientLeft || 0);
        out.offsetY = me.clientY - rect.top - (targetEl.clientTop || 0);
      }
    }
  }
  // A touch's points, each from the corner of the app's box as a mouse's place is. A touch event
  // has none of a mouse event's fields: told none of these, `e.touches[0]` threw in every touch
  // handler. Data only: a point's element is the page's, and is not told.
  if ('changedTouches' in e) {
    const te = e as TouchEvent;
    out.touches = touchPoints(te.touches, origin);
    out.targetTouches = touchPoints(te.targetTouches, origin);
    out.changedTouches = touchPoints(te.changedTouches, origin);
    out.ctrlKey = te.ctrlKey;
    out.shiftKey = te.shiftKey;
    out.altKey = te.altKey;
    out.metaKey = te.metaKey;
  }
  // An image that loaded says how large its picture is.
  if (e.type === 'load' && targetEl instanceof HTMLImageElement) {
    out.naturalWidth = targetEl.naturalWidth;
    out.naturalHeight = targetEl.naturalHeight;
  }
  if ('pointerId' in e) {
    const pe = e as PointerEvent;
    out.pointerId = pe.pointerId;
    out.pointerType = pe.pointerType;
    out.pressure = pe.pressure;
    out.isPrimary = pe.isPrimary;
    if (targetEl && (e.type === 'pointerdown' || e.type === 'pointermove' || e.type === 'pointerup')) {
      const dragItem = targetEl.closest?.('.softn-draggable, .softn-sortable-item');
      if (dragItem) {
        const dr = dragItem.getBoundingClientRect();
        // Use the same app-relative frame as clientX/Y. A child may be
        // translated already and its parent can be deep in a scroll view.
        out.dragRect = { left: dr.left - origin.left, top: dr.top - origin.top, width: dr.width, height: dr.height };
        out.itemHeight = dr.height;
        const parent = dragItem.parentElement;
        if (parent) {
          const pr = parent.getBoundingClientRect();
          out.parentRect = { left: pr.left - origin.left, top: pr.top - origin.top, width: pr.width, height: pr.height };
          if (e.type === 'pointerdown' && dragItem.classList.contains('softn-sortable-item')) {
            // The stride for a one-row drag includes the CSS gap.
            const next = dragItem.nextElementSibling;
            const prev = dragItem.previousElementSibling;
            if (next) out.itemStride = next.getBoundingClientRect().top - dr.top;
            else if (prev) out.itemStride = dr.top - prev.getBoundingClientRect().top;
          }
        }
      }
    }
  }
  if ('deltaY' in e) {
    const we = e as WheelEvent;
    out.deltaX = we.deltaX;
    out.deltaY = we.deltaY;
    out.deltaZ = we.deltaZ;
    out.deltaMode = we.deltaMode;
  }
  if ('data' in e && (typeof (e as InputEvent).data === 'string' || typeof (e as InputEvent).inputType === 'string')) {
    // Nothing typed (a character deleted, a line begun) is null, and the kind of change says which.
    out.data = (e as InputEvent).data ?? null;
    out.inputType = (e as InputEvent).inputType;
  }
  // Where the caret is in the field it happened in, for code that writes at it.
  if (CARET_EVENTS.has(e.type) && (targetEl instanceof HTMLInputElement || targetEl instanceof HTMLTextAreaElement) && typeof targetEl.selectionStart === 'number') {
    out.caret = [targetEl.selectionStart, targetEl.selectionEnd, targetEl.selectionDirection];
  }
  // What a transition or an animation was of, and how long it ran.
  if ('elapsedTime' in e) {
    const ran = e as unknown as Record<string, unknown>;
    for (const name of ['propertyName', 'animationName', 'elapsedTime', 'pseudoElement']) if (ran[name] !== undefined) out[name] = ran[name];
  }
  // A <details> or a popover opened or closed: which it is now, and was.
  const toggled = e as Event & { newState?: unknown; oldState?: unknown };
  if (typeof toggled.newState === 'string' && typeof toggled.oldState === 'string') {
    out.newState = toggled.newState;
    out.oldState = toggled.oldState;
  }
  if ('submitter' in e) {
    const sub = (e as SubmitEvent).submitter;
    const subId = sub ? findId(sub) : null;
    if (subId !== null) out.submitter = subId;
  }
  if ('detail' in e) {
    const detail = (e as CustomEvent).detail;
    if (detail !== undefined) {
      try {
        JSON.stringify(detail);
        out.detail = detail;
      } catch {
        // Drop non-serializable detail
      }
    }
  }
  return out;
}
