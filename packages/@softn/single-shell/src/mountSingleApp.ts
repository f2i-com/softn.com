/**
 * Zero-React Vanilla DOM Single-App Runtime Shell (`@softn/single-shell/mount`).
 *
 * Renders the standalone single-app shell (`apps/softn-single` & `apps/softn-single-private`)
 * and SoftN directory `/play/<slug>` pages with ZERO React, ZERO ReactDOM, and ZERO
 * `@softn/components`. Both modern HTML/JS/TS/React/Vue/PHP/Rust/Python v2 containers AND
 * legacy SoftN v1 `.ui` + `.logic` + `.xdb` bundles execute natively through `@softn/container`
 * (powered by `crates/softn-wasm`).
 */
import { ASK_GUARD_MS, inspectDeclaration, permissionAsk, type AskPart, type Capability } from '@softn/bundle-format/capabilities';
import { CONSENT_BAR_STYLES } from '@softn/runtime-shell/consentStyles';
import { withRemix } from '@softn/bundle-format/links';
import { directoryBundlePath } from '@softn/bundle-format/url';
import type { PermissionConfig, PythonProject } from '@softn/core';
import type { ContainerHeadStart, ContainerPageMeta, SoftNContainerHandle } from '@softn/container/mount';
import { mountSoftNContainer, startContainerAhead } from '@softn/container/mount';
import { loadProgressItems, subscribeLoadProgress } from '@softn/core/web-host';
import { hasSavedGrant, saveGrant } from '@softn/runtime-shell/consent';
import { singleContainerOptions } from '@softn/runtime-shell/singleContainerHost';
import { describeFailure, graphicsProblem } from '@softn/runtime-shell/failure';
import type { AssetResolver } from '@softn/runtime-shell/bundleProcessor';
import {
  apply as applySiteTheme,
  readChoice as readThemeChoice,
  resolve as resolveSiteTheme,
  subscribeTheme,
} from '@softn/brand/theme';
import '@softn/brand/tokens.css';
import type { DirectoryConfig, SingleConfig } from './config';
import { installFavicon, isSafeIconUrl } from './favicon';
import { loadHost, type HostBackendCall } from './host';
import { loadContainerApplication, type ConfigSource } from './loadContainer';
import { watchForStall } from './stall';

export type { HostBackendCall } from './host';

export interface RunnableApplication {
  config: {
    id?: string;
    bundle?: string;
    title: string;
    theme: 'light' | 'dark';
    loadingText: string;
    permissionMode?: 'prompt' | 'preapproved';
    directory?: DirectoryConfig;
    backendUrl?: string;
    basePath?: string;
    initialPath?: string;
    entitlementToken?: string;
    layout?: 'app' | 'page';
    savedLogins?: 'allow' | 'deny';
  };
  icon?: string;
  declared: PermissionConfig;
  grantKey: string;
  appId: string;
  textFiles: Map<string, string>;
  execution: 'worker' | 'main';
  themeMode?: unknown;
  source: string;
  logicBasePath?: string;
  preIncludedLogicPaths: string[];
  python?: PythonProject;
  parseProblem?: string;
  assets: AssetResolver;
  followsLinks?: boolean;
  webContainer?: boolean;
  bundleData?: Uint8Array;
  bundleDigest?: string;
  containerFiles?: Record<string, string | Uint8Array>;
  warmup?: { abort(): void };
}

export type LoadedPage = RunnableApplication & { config: SingleConfig };

const THEME_BOX = 'application';
const CHROME_KEY = 'softn.play.chromeHidden';

function savedChromeHidden(): boolean {
  try {
    return localStorage.getItem(CHROME_KEY) === '1';
  } catch {
    return false;
  }
}

function saveChromeHidden(hidden: boolean): void {
  try {
    localStorage.setItem(CHROME_KEY, hidden ? '1' : '0');
  } catch {
    /* Remembered for this page only. */
  }
}

function reportFailure(error: unknown): void {
  console.error('[SoftN] The application could not open:', error);
}

function countRun(url: string): void {
  void fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stage: 'open' }),
    keepalive: true,
  }).catch(() => {});
}

function buildBrowserRouteUrl(basePath: string, virtualUrlPath: string): string | null {
  try {
    const parsed = new URL(virtualUrlPath || '/', 'https://app.softn.local/');
    if (parsed.origin !== 'https://app.softn.local') return null;
    if (parsed.pathname.startsWith('//')) return null;
    const cleanBase = basePath.length > 1 ? basePath.replace(/\/+$/, '') : '';
    let pathname = parsed.pathname;
    if (pathname === '/' || /^\/index\.html?$/i.test(pathname)) {
      pathname = '';
    } else if (/^\/.+\/index\.html?$/i.test(pathname)) {
      pathname = pathname.replace(/index\.html?$/i, '');
    }
    const pathOut = `${cleanBase}${pathname}` || '/';
    if (pathOut.startsWith('//')) return null;
    let search = parsed.search;
    if (!search && typeof window !== 'undefined' && window.location.search) {
      const outer = new URLSearchParams(window.location.search);
      if (outer.get('mode') === 'local') search = '?mode=local';
    }
    return `${pathOut}${search}${parsed.hash}`;
  } catch {
    return null;
  }
}

function parseVirtualPathFromBrowser(basePath: string): string | null {
  if (typeof window === 'undefined') return null;
  const cleanBase = basePath.length > 1 ? basePath.replace(/\/+$/, '') : '';
  const { pathname, search, hash } = window.location;
  let rel: string | null = null;
  if (cleanBase === '') {
    rel = pathname || '/';
  } else if (pathname === cleanBase || pathname === `${cleanBase}/`) {
    rel = '/';
  } else if (pathname.startsWith(`${cleanBase}/`)) {
    rel = pathname.slice(cleanBase.length);
  }
  if (rel === null) return null;
  let guestSearch = search;
  if (guestSearch) {
    const params = new URLSearchParams(guestSearch);
    if (params.get('mode') === 'local' && [...params.keys()].length === 1) {
      guestSearch = '';
    }
  }
  return `${rel}${guestSearch}${hash}`;
}

function normalizeRouteCompare(path: string): string {
  try {
    const u = new URL(path || '/', 'https://app.softn.local/');
    let p = u.pathname;
    if (/^\/index\.html?$/i.test(p)) p = '/';
    else if (/^\/.+\/index\.html?$/i.test(p)) p = p.replace(/index\.html?$/i, '');
    return `${p}${u.search}${u.hash}`;
  } catch {
    return path;
  }
}

function setMetaContent(attr: 'name' | 'property', key: string, value: string): void {
  if (typeof document === 'undefined' || !document.head) return;
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.content = value;
}

function syncHostedHeadRoute(targetUrl: string, virtualPath: string, robots?: string): void {
  if (typeof document === 'undefined' || !document.head) return;
  const canonicalOrigin = (() => {
    const existing = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.getAttribute('href');
    if (existing) {
      try {
        const origin = new URL(existing).origin;
        document.documentElement.dataset.softnCanonicalOrigin = origin;
        return origin;
      } catch {
        /* ignore */
      }
    }
    return document.documentElement.dataset.softnCanonicalOrigin || window.location.origin;
  })();
  const cleanUrl = `${canonicalOrigin}${targetUrl.split(/[?#]/)[0]}`;
  const isNoindex = typeof robots === 'string' && /(?:^|,)(?:noindex|none)(?:,|$)/i.test(robots);

  if (virtualPath === '/' || /^\/index\.html?$/i.test(virtualPath)) {
    document.head.querySelector('meta[name="softn:page"]')?.remove();
  } else {
    setMetaContent('name', 'softn:page', virtualPath.split(/[?#]/)[0]);
  }
  if (isNoindex) {
    document.head.querySelector('link[rel="canonical"]')?.remove();
    document.head.querySelector('meta[property="og:url"]')?.remove();
  } else {
    let canon = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canon) {
      canon = document.createElement('link');
      canon.rel = 'canonical';
      document.head.appendChild(canon);
    }
    canon.href = cleanUrl;
    setMetaContent('property', 'og:url', cleanUrl);
  }
  const ogType = document.head.querySelector<HTMLMetaElement>('meta[property="og:type"]');
  if (ogType) ogType.content = virtualPath === '/' ? 'website' : 'article';
}

function syncHostedPageMeta(meta: ContainerPageMeta, fallbackTitle: string): string | undefined {
  if (typeof document === 'undefined' || !document.head) return meta.robots;
  const title = meta.title?.trim() || fallbackTitle;
  if (title) {
    document.title = title;
    setMetaContent('property', 'og:title', title);
    setMetaContent('name', 'twitter:title', title);
  }
  if (meta.description) {
    setMetaContent('name', 'description', meta.description);
    setMetaContent('property', 'og:description', meta.description);
    setMetaContent('name', 'twitter:description', meta.description);
  }
  const existingRobots = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]')?.content?.trim();
  const hostLockedNoindex = Boolean(existingRobots && /(?:^|,)\s*(?:noindex|none)\s*(?:,|$)/i.test(existingRobots));
  const effectiveRobots = hostLockedNoindex
    ? existingRobots
    : meta.robots || existingRobots || 'index,follow,max-image-preview:large';
  if (effectiveRobots) {
    setMetaContent('name', 'robots', effectiveRobots);
  }
  if (meta.lang) {
    document.documentElement.lang = meta.lang;
  }
  return effectiveRobots;
}

export function renderLoading(target: HTMLElement, text = 'Loading…'): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'loading';
  const wheel = document.createElement('span');
  wheel.className = 'wheel';
  wheel.setAttribute('aria-hidden', 'true');
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.textContent = text;
  wrap.append(wheel, status);
  target.replaceChildren(wrap);
  return wrap;
}

/** A download smaller than this, or over before this long, is not worth a figure. */
const SHOWN_FROM_BYTES = 2 * 1024 * 1024;
const SHOWN_AFTER_MS = 700;

/**
 * How much of the app has arrived, under the loading line: "8 of 20 MB". Beside the line and
 * not in it, which is read out whenever it changes. Returns the way to stop.
 */
export function showDownload(loading: HTMLElement): () => void {
  const amount = document.createElement('span');
  amount.className = 'loading-amount';
  amount.hidden = true;
  loading.append(amount);
  const draw = () => {
    const bundle = loadProgressItems().find((item) => item.kind === 'bundle' && !item.done);
    const total = bundle?.total ?? 0;
    amount.hidden = !bundle || total < SHOWN_FROM_BYTES || performance.now() - bundle.startedAt < SHOWN_AFTER_MS;
    if (amount.hidden || !bundle) return;
    const megabytes = (bytes: number) => Math.round(bytes / (1024 * 1024));
    amount.textContent = `${Math.min(megabytes(bundle.loaded), megabytes(total))} of ${megabytes(total)} MB`;
  };
  const stop = subscribeLoadProgress(draw);
  return () => {
    stop();
    amount.remove();
  };
}

export function renderFailure(target: HTMLElement, error?: unknown): HTMLElement {
  const reason = describeFailure(error).detail;
  const wrap = document.createElement('div');
  wrap.className = 'loading';
  wrap.setAttribute('role', 'alert');

  const h1 = document.createElement('h1');
  h1.textContent = 'Unable to open this application';
  const p = document.createElement('p');
  p.textContent = 'Please try again. If the problem continues, contact the site owner.';
  wrap.append(h1, p);

  if (reason) {
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Technical details';
    const detailP = document.createElement('p');
    detailP.textContent = reason;
    details.append(summary, detailP);
    wrap.appendChild(details);
  }

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'Try again';
  btn.addEventListener('click', () => location.reload());
  wrap.appendChild(btn);

  target.replaceChildren(wrap);
  return wrap;
}

function buildMarkSvg(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.flexShrink = '0';

  const bg = document.createElementNS(ns, 'rect');
  bg.setAttribute('width', '24');
  bg.setAttribute('height', '24');
  bg.setAttribute('rx', '6');
  bg.setAttribute('class', 'softn-mark-ground');

  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M9 7L5 12L9 17M15 7L19 12L15 17');
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke-width', '2');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  path.setAttribute('class', 'softn-mark-bracket');

  const dot = document.createElementNS(ns, 'circle');
  dot.setAttribute('cx', '12');
  dot.setAttribute('cy', '12');
  dot.setAttribute('r', '2');
  dot.setAttribute('class', 'softn-mark-dot');

  svg.append(bg, path, dot);
  return svg;
}

/** Whether the app is a compiled program, which Builder has nothing to show of. */
function isCompiled(textFiles: ReadonlyMap<string, string>): boolean {
  try {
    return Boolean((JSON.parse(textFiles.get('manifest.json') ?? '{}') as { applicationRuntime?: unknown }).applicationRuntime);
  } catch {
    return false;
  }
}

function buildFrameBarEl(
  app: RunnableApplication,
  slug: string,
  layoutEl: HTMLElement,
  onHide: () => void,
  registerCleanup: (fn: () => void) => void
): { el: HTMLElement; hideBtn: HTMLButtonElement; menuBtn: HTMLButtonElement } {
  const bar = document.createElement('header');
  bar.className = 'softn-frame-bar';
  bar.setAttribute('data-softn-host', '');

  const left = document.createElement('div');
  left.className = 'softn-frame-left';

  const hostLabelText = window.location.host || 'SoftN';
  const homeBtn = document.createElement('button');
  homeBtn.type = 'button';
  homeBtn.className = 'softn-frame-home';
  homeBtn.title = 'Back to the directory. This leaves the app.';
  homeBtn.setAttribute('aria-label', `${hostLabelText} directory`);
  const homeLabel = document.createElement('span');
  homeLabel.className = 'softn-frame-home-label';
  homeLabel.textContent = hostLabelText;
  homeBtn.append(buildMarkSvg(), homeLabel);
  homeBtn.addEventListener('click', () => window.location.assign('/apps'));

  const sep = document.createElement('span');
  sep.className = 'softn-frame-sep';
  sep.textContent = '/';
  sep.setAttribute('aria-hidden', 'true');

  if (isSafeIconUrl(app.icon)) {
    const iconImg = document.createElement('img');
    iconImg.className = 'softn-frame-icon';
    iconImg.src = app.icon;
    iconImg.alt = '';
    iconImg.width = 18;
    iconImg.height = 18;
    left.append(homeBtn, sep, iconImg);
  } else {
    left.append(homeBtn, sep);
  }

  const titleEl = document.createElement('span');
  titleEl.className = 'softn-frame-title';
  titleEl.textContent = app.config.title;
  left.append(titleEl);

  const right = document.createElement('div');
  right.className = 'softn-frame-right';

  const mkBtn = (label: string, title: string, onClick: () => void, extraClass = '') => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = extraClass ? `softn-frame-btn ${extraClass}` : 'softn-frame-btn';
    b.textContent = label;
    b.title = title;
    b.addEventListener('click', onClick);
    return b;
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
    } else {
      void layoutEl.requestFullscreen?.().catch(() => {});
    }
  };

  const canFullscreen =
    typeof document !== 'undefined' &&
    document.fullscreenEnabled !== false &&
    typeof layoutEl.requestFullscreen === 'function';

  const fsBtn = mkBtn('Fullscreen', 'Toggle fullscreen', toggleFullscreen, 'softn-frame-desktop-only');
  if (!canFullscreen) fsBtn.hidden = true;
  const syncFsState = () => {
    const active = Boolean(document.fullscreenElement);
    fsBtn.textContent = active ? 'Exit fullscreen' : 'Fullscreen';
    fsBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    mobileFsBtn.textContent = active ? 'Exit fullscreen' : 'Fullscreen';
  };

  const encodedSlug = encodeURIComponent(slug);
  const bundle = directoryBundlePath(slug, app.config.bundle);
  const bundleQuery = encodeURIComponent(bundle);

  const menuWrap = document.createElement('div');
  menuWrap.className = 'softn-frame-menu-wrap';
  const menuBtn = document.createElement('button');
  menuBtn.type = 'button';
  menuBtn.className = 'softn-frame-menu-btn';
  menuBtn.textContent = 'More';
  menuBtn.title = 'App actions';
  menuBtn.setAttribute('aria-haspopup', 'menu');
  menuBtn.setAttribute('aria-expanded', 'false');

  const menuList = document.createElement('div');
  menuList.className = 'softn-frame-menu';
  menuList.setAttribute('role', 'menu');
  menuList.hidden = true;

  let menuOpen = false;
  let copyTimer: ReturnType<typeof setTimeout> | null = null;
  const menuItems = (): HTMLElement[] =>
    Array.from(menuList.querySelectorAll<HTMLElement>('[role="menuitem"]')).filter(
      (el) => el.offsetParent !== null || getComputedStyle(el).display !== 'none'
    );

  const closeMenu = (restoreFocus = false) => {
    if (!menuOpen) return;
    menuOpen = false;
    menuList.hidden = true;
    menuBtn.setAttribute('aria-expanded', 'false');
    if (restoreFocus) menuBtn.focus();
  };
  const openMenu = (focusFirst = false) => {
    if (menuOpen) return;
    menuOpen = true;
    menuList.hidden = false;
    menuBtn.setAttribute('aria-expanded', 'true');
    if (focusFirst) menuItems()[0]?.focus();
  };

  const addMenuLink = (label: string, href: string) => {
    const a = document.createElement('a');
    a.className = 'softn-frame-menu-item';
    a.setAttribute('role', 'menuitem');
    a.tabIndex = -1;
    a.href = href;
    a.textContent = label;
    a.addEventListener('click', () => closeMenu(false));
    menuList.appendChild(a);
  };
  const addMenuAction = (label: string, onClick: () => void, extraClass = '') => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = extraClass ? `softn-frame-menu-item ${extraClass}` : 'softn-frame-menu-item';
    btn.setAttribute('role', 'menuitem');
    btn.tabIndex = -1;
    btn.textContent = label;
    btn.addEventListener('click', onClick);
    menuList.appendChild(btn);
    return btn;
  };

  addMenuLink('App page', `/app/${encodedSlug}`);
  // `client=1` is the file without the part the app keeps on its server: a copy of that would not work.
  if (new URL(bundle, window.location.href).searchParams.get('client') !== '1') {
    addMenuLink('Change it with AI', withRemix(`/studio/?open=${bundleQuery}`, slug));
    if (!isCompiled(app.textFiles)) addMenuLink('Change it by hand', withRemix(`/builder/?open=${bundleQuery}`, slug));
  }
  addMenuLink('Download .softn', bundle + (bundle.includes('?') ? '&' : '?') + 'download=1');

  const mobileFsBtn = addMenuAction(
    'Fullscreen',
    () => {
      closeMenu(false);
      toggleFullscreen();
    },
    'softn-frame-menu-only-mobile'
  );
  if (!canFullscreen) mobileFsBtn.hidden = true;
  addMenuAction(
    'Hide bar',
    () => {
      closeMenu(false);
      onHide();
    },
    'softn-frame-menu-only-mobile'
  );

  const copyBtn = addMenuAction('Copy share link', () => {
    const finishCopy = (ok: boolean) => {
      copyBtn.textContent = ok ? 'Copied!' : 'Copy failed';
      if (copyTimer !== null) clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        copyTimer = null;
        copyBtn.textContent = 'Copy share link';
        closeMenu(false);
      }, 1200);
    };
    const clip = navigator.clipboard;
    if (clip && typeof clip.writeText === 'function') {
      void clip.writeText(window.location.href).then(
        () => finishCopy(true),
        () => finishCopy(false)
      );
    } else {
      finishCopy(false);
    }
  });

  menuBtn.addEventListener('click', () => {
    if (menuOpen) closeMenu(false);
    else openMenu(false);
  });
  menuBtn.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      if (!menuOpen) openMenu(true);
      else menuItems()[0]?.focus();
    } else if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      if (menuOpen) closeMenu(true);
      else openMenu(true);
    } else if (ev.key === 'Escape') {
      closeMenu(true);
    }
  });
  menuList.addEventListener('keydown', (ev) => {
    const items = menuItems();
    const idx = items.indexOf(document.activeElement as HTMLElement);
    if (ev.key === 'Escape') {
      ev.preventDefault();
      closeMenu(true);
    } else if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      items[(idx + 1 + items.length) % items.length]?.focus();
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      items[(idx - 1 + items.length) % items.length]?.focus();
    } else if (ev.key === 'Home') {
      ev.preventDefault();
      items[0]?.focus();
    } else if (ev.key === 'End') {
      ev.preventDefault();
      items[items.length - 1]?.focus();
    } else if (ev.key === 'Tab') {
      closeMenu(false);
    }
  });

  const onOutsidePointer = (ev: Event) => {
    if (!menuOpen) return;
    const target = ev.target as Node | null;
    if (target && menuWrap.contains(target)) return;
    // Safari does not focus a link or a button that is pressed, but what is around it that can be: that is no leaving.
    if (ev.type === 'focusin' && target?.contains(menuWrap)) return;
    closeMenu(false);
  };
  const onDocKey = (ev: KeyboardEvent) => {
    if (menuOpen && ev.key === 'Escape') closeMenu(true);
  };
  document.addEventListener('pointerdown', onOutsidePointer, true);
  document.addEventListener('focusin', onOutsidePointer, true);
  document.addEventListener('keydown', onDocKey);
  document.addEventListener('fullscreenchange', syncFsState);
  registerCleanup(() => {
    if (copyTimer !== null) {
      clearTimeout(copyTimer);
      copyTimer = null;
    }
    document.removeEventListener('pointerdown', onOutsidePointer, true);
    document.removeEventListener('focusin', onOutsidePointer, true);
    document.removeEventListener('keydown', onDocKey);
    document.removeEventListener('fullscreenchange', syncFsState);
  });

  menuWrap.append(menuBtn, menuList);

  const hideBtn = mkBtn('Hide', 'Hide bar', onHide, 'softn-frame-desktop-only');
  const closeBtn = mkBtn('Close', 'Stop the app and go back to its page', () =>
    window.location.assign(`/app/${encodedSlug}`)
  );

  right.append(fsBtn, menuWrap, hideBtn, closeBtn);
  bar.append(left, right);
  return { el: bar, hideBtn, menuBtn };
}

/** The mark the permission question and the frame bar share. */
const SHIELD_SVG =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2l8 4v6c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10V6z"/></svg>';

/** The question's words as nodes: the host's as text, the app's each in an element of its own. */
function askNodes(parts: readonly AskPart[]): Array<string | HTMLElement> {
  return parts.map((part) => {
    if (typeof part === 'string') return part;
    const own = document.createElement('bdi');
    own.textContent = part.own;
    return own;
  });
}

interface PermissionAskEl {
  /** The question, or after "Not now" the strip that leads back to it. */
  bar: HTMLElement;
  /**
   * The same, for the frame bar when there is one: while the question is up,
   * the mark that says the host is asking (the app can draw a row like the
   * question in its own box, and cannot draw in the frame bar); after "Not
   * now", the way back, in place of a strip that takes a row from the app.
   */
  mark: HTMLButtonElement;
  /** Whether the frame bar with `mark` in it is on screen. */
  setFramed: (framed: boolean) => void;
}

function buildPermissionAskEl(app: RunnableApplication, requested: readonly Capability[], onAllow: () => void): PermissionAskEl {
  const bar = document.createElement('div');
  bar.setAttribute('data-softn-host', '');
  const mark = document.createElement('button');
  mark.type = 'button';
  mark.className = 'softn-frame-btn softn-frame-permission';
  const button = (label: string, className: string) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = className;
    el.textContent = label;
    return el;
  };
  let folded = false;
  let framed = false;
  let guard: ReturnType<typeof setTimeout> | null = null;
  const ask = permissionAsk(app.config.title, requested, app.declared, {
    storedAt: location.hostname ? `on ${location.hostname}` : 'on this site',
  });

  const fold = (to: boolean) => {
    folded = to;
    render();
    // The button that was pressed is gone: focus goes to the one in its place.
    if (folded) (framed ? mark : bar.querySelector('button'))?.focus();
    else bar.querySelector<HTMLElement>('.softn-consent-later')?.focus();
  };
  mark.addEventListener('click', () => {
    if (folded) fold(false);
    else bar.querySelector<HTMLElement>('.softn-consent-later')?.focus();
  });

  const render = () => {
    if (guard !== null) clearTimeout(guard);
    guard = null;
    const name = folded ? 'Review permissions' : 'Permission request';
    mark.innerHTML = SHIELD_SVG;
    const words = document.createElement('span');
    words.className = 'softn-frame-permission-label';
    words.textContent = name;
    mark.append(words);
    mark.setAttribute('aria-label', name);
    mark.title = folded
      ? 'What this app asked for is off. Look at it again.'
      : 'This app is asking for something, in the row SoftN shows with it.';
    mark.toggleAttribute('data-softn-consent', folded && framed);

    bar.replaceChildren();
    bar.hidden = folded && framed;
    if (bar.hidden) {
      bar.className = '';
      bar.removeAttribute('data-softn-consent');
      return;
    }
    // A game that holds the mouse lets go of it while the bar asks (@softn/container's person-asked.ts).
    bar.setAttribute('data-softn-consent', folded ? '' : 'asking');
    if (folded) {
      bar.className = 'softn-consent-chip-strip';
      bar.removeAttribute('role');
      const note = document.createElement('span');
      note.className = 'softn-consent-chip-note';
      note.textContent = 'Running with permissions off.';
      const review = button('', 'softn-consent-chip');
      review.innerHTML = SHIELD_SVG;
      review.append('Review permissions');
      review.addEventListener('click', () => fold(false));
      bar.append(note, review);
      return;
    }
    bar.className = 'softn-consent-bar';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Permission request');
    const icon = document.createElement('span');
    icon.className = 'softn-consent-icon';
    icon.innerHTML = SHIELD_SVG;
    const message = document.createElement('div');
    message.className = 'softn-consent-msg';
    message.append(...askNodes(ask.question));
    if (ask.items.length > 0) {
      const list = document.createElement('ul');
      list.className = 'softn-consent-items';
      for (const item of ask.items) {
        const line = document.createElement('li');
        line.append(...askNodes(item));
        list.append(line);
      }
      message.append(list);
    }
    const actions = document.createElement('div');
    actions.className = 'softn-consent-actions';
    const later = button('Not now', 'softn-consent-btn softn-consent-later');
    later.addEventListener('click', () => fold(true));
    const allow = button('Allow', 'softn-consent-btn softn-consent-allow');
    allow.addEventListener('click', onAllow);
    // The question comes up where the app is, or was: a press on its way to
    // the app may put it away, and may not answer yes to it.
    allow.disabled = true;
    guard = setTimeout(() => { allow.disabled = false; }, ASK_GUARD_MS);
    actions.append(later, allow);
    bar.append(icon, message, actions);
  };

  render();
  return {
    bar,
    mark,
    setFramed: (to) => {
      if (framed === to) return;
      framed = to;
      // The question stands as it is, whether or not the frame bar is there.
      if (folded) render();
    },
  };
}

const VISITOR_TOKEN_KEY = 'softn.storage.visitor';

function getOrCreateVisitorToken(): string | null {
  try {
    const existing = localStorage.getItem(VISITOR_TOKEN_KEY);
    if (existing && /^[A-Za-z0-9_-]{16,128}$/.test(existing)) return existing;
    if (typeof crypto === 'undefined' || typeof crypto.getRandomValues !== 'function') return null;
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    const token = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    localStorage.setItem(VISITOR_TOKEN_KEY, token);
    return token;
  } catch {
    return null;
  }
}

function buildNoticeBannerEl(message: string, kind: 'storage' | 'failure', showReload: boolean): HTMLElement {
  const banner = document.createElement('div');
  banner.setAttribute('role', 'alert');
  banner.setAttribute('data-softn-host', '');
  banner.setAttribute('data-softn-notice', kind);
  banner.style.cssText =
    'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;' +
    'background:var(--ink-3, #1d222a);color:var(--paper, #f2f0ec);border-bottom:1px solid var(--danger, #ff6b6b);' +
    'font:500 13px/1.35 var(--body, system-ui, sans-serif);';
  const span = document.createElement('span');
  span.textContent = message;
  banner.appendChild(span);
  if (showReload) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Reload';
    btn.style.cssText =
      'background:transparent;border:1px solid var(--line-strong, #333b47);color:var(--paper, #f2f0ec);' +
      'padding:4px 10px;border-radius:6px;cursor:pointer;font:inherit;font-size:12px;';
    btn.addEventListener('click', () => location.reload());
    banner.appendChild(btn);
  }
  return banner;
}

/**
 * Mount an already-loaded `RunnableApplication` into `root` using `@softn/container` (zero React!).
 * Returns a dispose function that tears down the container, observers, and listeners cleanly.
 */
export function mountApplication(
  root: HTMLElement,
  app: RunnableApplication,
  backendCall?: HostBackendCall,
  runtimeBase?: string,
  headStart?: ContainerHeadStart
): () => void {
  // Only a top-level archive has a verified immutable identity. Embedded
  // previews and private source packs cannot request browser control.
  const normal = (target: HTMLElement, graphicsFailure?: (why: string) => void) =>
    mountNormal(target, app, backendCall, runtimeBase, graphicsFailure, headStart);
  const { bundleData, bundleDigest } = app;
  if (!bundleData || !bundleDigest || !app.config.bundle ||
      (import.meta as {env?: Record<string, string>}).env?.VITE_SOFTN_AGENT === '0' ||
      typeof window === 'undefined' || window.top !== window) return normal(root);
  let manifest: Record<string, unknown>;
  try {
    if (new URL(app.config.bundle, location.href).origin !== location.origin) return normal(root);
    manifest = JSON.parse((app.textFiles.get('manifest.json') ?? '{}').replace(/^\uFEFF/, ''));
  } catch { return normal(root); }
  const requested = new URLSearchParams(location.search).get('agent') === '1';
  // The agent's session starts Workers of its own.
  if (requested) headStart?.dispose();
  if (!manifest || (!requested && manifest.agent === undefined)) return normal(root);
  let disposed = false, release: (() => void) | undefined;
  void import('./agentPanel').then(({ mountAgentPanel }) => {
    if (disposed) return;
    release = mountAgentPanel(root, { bytes: bundleData, digest: bundleDigest, manifest,
      title: app.config.title, requested, normal, runtimeBase,
      requiresBackend: !!(backendCall || app.config.backendUrl) });
  }).catch(() => {
    if (disposed) return;
    if (!requested) release = normal(root);
    else {
      const play = document.createElement('button');
      play.textContent = 'Agent controls unavailable. Start normal play';
      play.onclick = () => { if (!disposed) release = normal(root); };
      root.replaceChildren(play);
    }
  });
  return () => { disposed = true; release?.(); };
}

function mountNormal(
  root: HTMLElement,
  app: RunnableApplication,
  backendCall?: HostBackendCall,
  runtimeBase?: string,
  graphicsFailure?: (why: string) => void,
  headStart?: ContainerHeadStart
): () => void {
  let disposed = false;
  let containerHandle: SoftNContainerHandle | null = null;

  const requested = inspectDeclaration(app.declared).requested;
  let granted =
    app.config.permissionMode === 'preapproved' ||
    requested.length === 0 ||
    hasSavedGrant(app.grantKey);

  const slug = app.config.id;
  const framed = Boolean(app.config.directory && slug);
  let chromeHidden = framed && savedChromeHidden();

  const cleanups: Array<() => void> = [];

  const resolveCurrentTheme = (): 'light' | 'dark' => {
    if (app.themeMode === 'dark' || app.themeMode === 'light') return app.themeMode;
    if (framed) return resolveSiteTheme(readThemeChoice());
    if (app.themeMode === 'system') {
      return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches
        ? 'light'
        : 'dark';
    }
    return app.config.theme;
  };

  let resolvedTheme: 'light' | 'dark' = resolveCurrentTheme();

  const applyContentGround = (el: HTMLElement, mode: 'light' | 'dark') => {
    el.setAttribute('data-theme', mode);
    if (mode === 'light') {
      el.style.background = '#ffffff';
      el.style.color = '#14181d';
    } else {
      el.style.background = '#171821';
      el.style.color = '#f5f5f8';
    }
  };

  const layoutEl = document.createElement('div');
  layoutEl.className = granted ? 'application-layout' : 'application-layout consenting';
  layoutEl.style.setProperty('--softn-tab-bar-height', '0px');

  const chromeEl = document.createElement('div');
  chromeEl.className = 'application-chrome';

  const contentEl = document.createElement('div');
  contentEl.className = 'application-content';
  contentEl.tabIndex = -1;
  contentEl.setAttribute('data-softn-theme-box', THEME_BOX);
  applyContentGround(contentEl, resolvedTheme);

  if (framed) {
    applySiteTheme(resolveSiteTheme(readThemeChoice()));
    document.documentElement.classList.add('softn-play-framed');
    const unsubTheme = subscribeTheme(() => {
      const nextSite = resolveSiteTheme(readThemeChoice());
      applySiteTheme(nextSite);
      resolvedTheme = resolveCurrentTheme();
      applyContentGround(contentEl, resolvedTheme);
      containerHandle?.setTheme?.(resolvedTheme);
    });
    cleanups.push(() => {
      unsubTheme();
      document.documentElement.classList.remove('softn-play-framed');
    });
  } else {
    const prevDocTheme = document.documentElement.getAttribute('data-theme');
    document.documentElement.setAttribute('data-theme', resolvedTheme);
    let mql: MediaQueryList | null = null;
    const onSchemeChange = () => {
      resolvedTheme = resolveCurrentTheme();
      document.documentElement.setAttribute('data-theme', resolvedTheme);
      applyContentGround(contentEl, resolvedTheme);
      containerHandle?.setTheme?.(resolvedTheme);
    };
    if (app.themeMode === 'system' && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      mql = window.matchMedia('(prefers-color-scheme: light)');
      mql.addEventListener?.('change', onSchemeChange);
    }
    cleanups.push(() => {
      mql?.removeEventListener?.('change', onSchemeChange);
      if (prevDocTheme === null) document.documentElement.removeAttribute('data-theme');
      else document.documentElement.setAttribute('data-theme', prevDocTheme);
    });
  }

  const containerHostEl = document.createElement('div');
  containerHostEl.className = 'softn-app';
  containerHostEl.style.cssText = 'position:relative;width:100%;height:100%;flex:1 1 auto;min-height:0;';

  const loadingOverlay = renderLoading(document.createElement('div'), app.config.loadingText);
  loadingOverlay.style.cssText =
    app.config.layout === 'page'
      ? 'position:fixed;inset:0;z-index:2;'
      : 'position:absolute;inset:0;z-index:2;';
  contentEl.append(loadingOverlay, containerHostEl);

  let peekBtn: HTMLButtonElement | null = null;
  let permAsk: PermissionAskEl | null = null;
  let storageNoticeEl: HTMLElement | null = null;
  let failureNoticeEl: HTMLElement | null = null;
  const frameBarCleanups: Array<() => void> = [];
  const runFrameBarCleanups = () => {
    while (frameBarCleanups.length > 0) {
      const fn = frameBarCleanups.pop();
      try { fn?.(); } catch { /* ignore */ }
    }
  };
  cleanups.push(runFrameBarCleanups);

  const showStorageNotice = () => {
    if (storageNoticeEl || disposed) return;
    storageNoticeEl = buildNoticeBannerEl(
      'Records are not being saved in this browser (storage is blocked or unavailable).',
      'storage',
      false
    );
    chromeEl.appendChild(storageNoticeEl);
  };

  const showFailureNotice = (message: string, showReload = true) => {
    if (disposed) return;
    failureNoticeEl?.remove();
    failureNoticeEl = buildNoticeBannerEl(message, 'failure', showReload);
    chromeEl.appendChild(failureNoticeEl);
  };

  const renderChrome = (focusMode?: 'peek' | 'hide') => {
    runFrameBarCleanups();
    chromeEl.replaceChildren();
    peekBtn?.remove();
    peekBtn = null;

    if (framed && chromeHidden && slug) {
      peekBtn = document.createElement('button');
      peekBtn.type = 'button';
      peekBtn.className = 'chrome-peek';
      peekBtn.title = 'Show the bar';
      peekBtn.textContent = `${app.config.title} ▾`;
      peekBtn.addEventListener('click', () => {
        chromeHidden = false;
        saveChromeHidden(false);
        renderChrome('hide');
      });
      layoutEl.insertBefore(peekBtn, chromeEl);
      if (focusMode === 'peek') peekBtn.focus();
    } else if (framed && slug) {
      const { el: frameBar, hideBtn, menuBtn } = buildFrameBarEl(
        app,
        slug,
        layoutEl,
        () => {
          chromeHidden = true;
          saveChromeHidden(true);
          renderChrome('peek');
        },
        (fn) => frameBarCleanups.push(fn)
      );
      chromeEl.appendChild(frameBar);
      if (focusMode === 'hide') {
        if (hideBtn.offsetParent !== null) hideBtn.focus();
        else menuBtn.focus();
      }
    }

    if (!granted && requested.length > 0) {
      permAsk ??= buildPermissionAskEl(app, requested, () => {
        saveGrant(app.grantKey);
        granted = true;
        layoutEl.className = 'application-layout';
        permAsk?.bar.remove();
        permAsk?.mark.remove();
        permAsk = null;
        containerHandle?.setGrantedCapabilities([...requested]);
        contentEl.focus();
      });
      const actions = chromeEl.querySelector('.softn-frame-right');
      actions?.prepend(permAsk.mark);
      permAsk.setFramed(actions !== null);
      chromeEl.appendChild(permAsk.bar);
    }
    if (storageNoticeEl) chromeEl.appendChild(storageNoticeEl);
    if (failureNoticeEl) chromeEl.appendChild(failureNoticeEl);
  };

  if (!granted) {
    const consentStyle = document.createElement('style');
    consentStyle.textContent = CONSENT_BAR_STYLES;
    layoutEl.append(consentStyle);
  }
  layoutEl.append(chromeEl, contentEl);
  root.replaceChildren(layoutEl);
  renderChrome();

  // Proactively detect blocked browser localStorage (ignoring transient QuotaExceededError on shared origins).
  try {
    const probeKey = '__softn_storage_probe__';
    localStorage.setItem(probeKey, '1');
    localStorage.removeItem(probeKey);
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name !== 'QuotaExceededError') showStorageNotice();
  }

  if (typeof ResizeObserver === 'function') {
    const measure = () => {
      layoutEl.style.setProperty('--softn-tab-bar-height', `${chromeEl.getBoundingClientRect().height}px`);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(chromeEl);
    cleanups.push(() => ro.disconnect());
  }

  let counted = false;
  const runsUrl = app.config.directory?.runs;
  const onReady = () => {
    if (disposed) return;
    loadingOverlay.remove();
    document.getElementById('softn-ssr-view')?.remove();
    // The page is the app: a key or a gamepad is its to hear before anything is clicked. The
    // focus is taken from nothing that has it, in this page or in one that holds it in a frame.
    if (document.hasFocus() && document.activeElement === document.body) contentEl.focus({ preventScroll: true });
    if (runsUrl && !counted) {
      counted = true;
      countRun(runsUrl);
    }
  };

  const routeBasePath = app.config.basePath;
  let initialRouteSynced = false;
  let lastRoute: { targetUrl: string; virtualPath: string } | null = null;

  const onRouteChange = (urlPath: string, pushHistory: boolean) => {
    if (disposed || !routeBasePath || typeof window === 'undefined') return;
    const targetUrl = buildBrowserRouteUrl(routeBasePath, urlPath);
    if (!targetUrl) return;
    lastRoute = { targetUrl, virtualPath: urlPath };
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    const isInitialSync = !initialRouteSynced;
    initialRouteSynced = true;
    if (targetUrl !== currentUrl) {
      const currentPathname = window.location.pathname;
      const targetPathname = targetUrl.split(/[?#]/)[0];
      try {
        if (!isInitialSync && pushHistory) {
          history.pushState({ softnRoute: urlPath }, '', targetUrl);
        } else {
          history.replaceState({ softnRoute: urlPath }, '', targetUrl);
        }
      } catch {
        // Ignore History API SecurityErrors on unusual origins (e.g. sandboxed iframes).
      }
      if (targetPathname !== currentPathname && !targetUrl.includes('#')) {
        contentEl.scrollTo?.(0, 0);
        window.scrollTo?.(0, 0);
      }
    }
    if (!isInitialSync) {
      syncHostedHeadRoute(targetUrl, urlPath);
    }
  };

  const onPageMetaChange = (meta: ContainerPageMeta) => {
    if (disposed || !routeBasePath) return;
    const effectiveRobots = syncHostedPageMeta(meta, app.config.title);
    if (lastRoute) {
      syncHostedHeadRoute(lastRoute.targetUrl, lastRoute.virtualPath, effectiveRobots);
    }
  };

  if (routeBasePath && typeof window !== 'undefined') {
    const onPopState = () => {
      if (disposed || !containerHandle) return;
      const target = parseVirtualPathFromBrowser(routeBasePath);
      if (!target) return;
      if (normalizeRouteCompare(target) === normalizeRouteCompare(containerHandle.currentPath)) return;
      void containerHandle.navigate(target, { pushHistory: false }).catch((err) => {
        console.warn('[SoftN] Back/Forward navigation failed:', err);
      });
    };
    window.addEventListener('popstate', onPopState);
    cleanups.push(() => window.removeEventListener('popstate', onPopState));
  }

  const storageEndpoint = app.config.directory?.storage;
  const storageAbort = new AbortController();
  cleanups.push(() => storageAbort.abort());
  const effectiveBackendCall: HostBackendCall | undefined =
    backendCall || storageEndpoint
      ? async (action, args) => {
          if (action === 'softnStorage' && storageEndpoint) {
            if (disposed) return { error: 'App closed.' };
            if (!granted || !requested.includes('storage')) {
              return { error: 'Storage capability is not granted.' };
            }
            const headers: Record<string, string> = { 'Content-Type': 'application/json' };
            const token = getOrCreateVisitorToken();
            if (token) headers['X-Visitor-Token'] = token;
            const resp = await fetch(storageEndpoint, {
              method: 'POST',
              headers,
              body: JSON.stringify(args),
              credentials: 'same-origin',
              redirect: 'error',
              signal: storageAbort.signal,
            });
            const json = (await resp.json().catch(() => null)) as {
              ok?: boolean;
              result?: unknown;
              error?: string;
            } | null;
            if (!resp.ok || !json || json.ok !== true) {
              return { error: json?.error ?? `Storage server answered ${resp.status}.`, status: resp.status };
            }
            return json.result ?? null;
          }
          if (!backendCall) return { error: 'No backend is configured for this app.' };
          return backendCall(action, args);
        }
      : undefined;

  const containerSource =
    app.bundleData ?? app.containerFiles ?? Object.fromEntries(app.textFiles);
  const mountAbort = new AbortController();
  const isDirectoryPlay = Boolean(app.config.directory);
  const checkGraphics = (message: string) => {
    const why = graphicsProblem(message);
    if (why) graphicsFailure?.(why);
  };

  void mountSoftNContainer(containerHostEl, {
    ...singleContainerOptions(undefined, runtimeBase),
    source: containerSource,
    headStart,
    signal: mountAbort.signal,
    precomputedDigest: app.bundleDigest,
    appId: app.appId,
    initialPath: app.config.initialPath,
    backendUrl: app.config.backendUrl,
    permissionMode: 'deny',
    permissionsOverride: app.declared,
    initialGrantedCapabilities: granted ? [...requested] : [],
    savedLogins: app.config.savedLogins,
    wholePage: true,
    theme: resolvedTheme,
    extensionRuntime: isDirectoryPlay
      ? {
          hostKind: 'softn',
          usageMode: 'personal-noncommercial',
          requireLicenseAcceptance: false,
          ...(app.config.entitlementToken ? { entitlementToken: app.config.entitlementToken } : {}),
        }
      : {
          hostKind: 'self-hosted',
          usageMode: 'commercial-production',
          requireLicenseAcceptance: true,
          ...(app.config.entitlementToken ? { entitlementToken: app.config.entitlementToken } : {}),
        },
    ...(effectiveBackendCall ? { backendCall: effectiveBackendCall } : {}),
    ...(storageEndpoint ? { hasDirectoryStorage: true } : {}),
    onStatus: (status) => {
      if (disposed) return;
      loadingOverlay.style.display = status.phase === 'awaiting-license' ? 'none' : '';
      const label = loadingOverlay.querySelector('[role="status"]');
      if (label && status.message) label.textContent = status.message;
    },
    onConsole: (level, ...args) => {
      if (disposed) return;
      if (level === 'error') {
        console.error('[SoftN App]', ...args);
        checkGraphics(args.join(' '));
      }
      else if (level === 'warn') console.warn('[SoftN App]', ...args);
    },
    onReady,
    onTitleChange: (title) => {
      if (disposed) return;
      if (title && title.trim()) document.title = title;
    },
    onRouteChange,
    onPageMetaChange,
    onError: (err) => {
      if (disposed) return;
      console.error('[SoftN Container Error]', err);
      const msg = err instanceof Error ? err.message : String(err);
      checkGraphics(msg);
      if (disposed) return;
      if (/storage.*(?:blocked|denied|unavailable|disabled)|localStorage.*(?:denied|blocked)|NS_ERROR_DOM_SECURITY_ERR/i.test(msg)) {
        showStorageNotice();
      } else if (/This app has stopped|Container terminated:|exceeded .* time limit/i.test(msg)) {
        loadingOverlay.remove();
        const stoppedMsg = /This app has stopped/i.test(msg) ? msg : `This app has stopped — ${msg}`;
        showFailureNotice(stoppedMsg, true);
      } else {
        showFailureNotice(msg || 'This app encountered an error.', false);
      }
    },
  })
    .then((handle) => {
      if (disposed) {
        handle.dispose();
        return;
      }
      containerHandle = handle;
      handle.setTheme?.(resolvedTheme);
      if (granted && requested.length > 0) {
        handle.setGrantedCapabilities([...requested]);
      }
    })
    .catch((err) => {
      if (disposed) return;
      checkGraphics(String(err));
      if (disposed) return;
      failureNoticeEl?.remove();
      failureNoticeEl = null;
      reportFailure(err);
      renderFailure(contentEl, err);
    });

  return () => {
    if (disposed) return;
    disposed = true;
    mountAbort.abort();
    containerHandle?.dispose();
    containerHandle = null;
    for (const fn of cleanups) {
      try {
        fn();
      } catch {
        /* ignore */
      }
    }
  };
}

export interface MountSingleAppOptions {
  source?: ConfigSource;
  load?: (signal: AbortSignal, progress: () => void) => Promise<LoadedPage>;
  backendCall?: HostBackendCall;
  /** Optional base URL where this runtime's assets live (used by subdirectory `softn.js` drop-ins). */
  runtimeBase?: string;
}

/**
 * Boot a single-app deployment directly into `root` with zero React!
 */
export function mountSingleApp(root: HTMLElement, options: MountSingleAppOptions): () => void {
  const mainEl = document.createElement('main');
  mainEl.className = 'single-app';
  root.replaceChildren(mainEl);
  const loadingEl = renderLoading(mainEl);
  const stopAmount = showDownload(loadingEl);

  const controller = new AbortController();
  const stall = watchForStall(controller);
  let active = true;
  let owned: LoadedPage | null = null;
  let restoreFavicon: (() => void) | undefined;
  let disposeApp: (() => void) | undefined;
  let headStart: ContainerHeadStart | undefined;
  const onConfig = (config: LoadedPage['config']) => {
    if (!active) return;
    const status = loadingEl.querySelector('[role="status"]');
    if (status) status.textContent = config.loadingText;
    // What the app will ask the runtime for, begun beside its bundle.
    if (config.needs) headStart = startContainerAhead(config.needs, singleContainerOptions(undefined, options.runtimeBase));
  };

  const loading: Promise<LoadedPage> = options.load
    ? options.load(controller.signal, stall.touch)
    : options.source
      ? loadContainerApplication(options.source, controller.signal, stall.touch, onConfig)
      : Promise.reject(Error('Nothing to load: give the shell a configuration or a page'));

  void loading
    .then(async (result) => {
      owned = result;
      if (!active) {
        result.warmup?.abort();
        result.assets.dispose();
        return;
      }
      const host = options.backendCall ? undefined : await loadHost(result.config);
      if (!active) {
        result.warmup?.abort();
        result.assets.dispose();
        return;
      }
      if (!result.config.initialPath || result.config.initialPath === '/') {
        if (!document.title || document.title === 'Application') {
          document.title = result.config.title;
        }
      }
      restoreFavicon = installFavicon(result.icon);
      if (result.config.layout === 'page') {
        mainEl.className = 'single-app layout-page';
        document.documentElement.classList.add('softn-layout-page');
      }
      disposeApp = mountApplication(mainEl, result, options.backendCall ?? host, options.runtimeBase, headStart);
    })
    .catch((error: unknown) => {
      headStart?.dispose();
      if (!active) return;
      reportFailure(error);
      renderFailure(mainEl, error);
    })
    .finally(() => {
      stopAmount();
      stall.stop();
    });

  return () => {
    active = false;
    controller.abort();
    stall.stop();
    disposeApp?.();
    headStart?.dispose();
    stopAmount();
    owned?.warmup?.abort();
    owned?.assets.dispose();
    restoreFavicon?.();
    document.documentElement.classList.remove('softn-layout-page');
  };
}
