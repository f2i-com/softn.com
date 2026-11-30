/**
 * Zero-React Vanilla DOM Single-App Runtime Shell (`@softn/single-shell/mount`).
 *
 * Renders the standalone single-app shell (`apps/softn-single` & `apps/softn-single-private`)
 * and SoftN directory `/play/<slug>` pages with ZERO React, ZERO ReactDOM, and ZERO
 * `@softn/components`. Both modern HTML/JS/TS/React/Vue/PHP/Rust/Python v2 containers AND
 * legacy SoftN v1 `.ui` + `.logic` + `.xdb` bundles execute natively through `@softn/container`
 * (powered by `crates/softn-wasm`).
 */
import { describeCapability, inspectDeclaration, type Capability } from '@softn/bundle-format/capabilities';
import type { PermissionConfig, PythonProject } from '@softn/core';
import type { ContainerPageMeta, SoftNContainerHandle } from '@softn/container';
import { mountSoftNContainer } from '@softn/container/mount';
import { hasSavedGrant, saveGrant } from '@softn/runtime-shell/consent';
import { hostedContainerOptions } from '@softn/runtime-shell/containerHost';
import { describeFailure } from '@softn/runtime-shell/failure';
import type { AssetResolver } from '@softn/runtime-shell/bundleProcessor';
import {
  apply as applySiteTheme,
  readChoice as readThemeChoice,
  resolve as resolveSiteTheme,
  subscribeTheme,
} from '@softn/brand/theme';
import '@softn/brand/tokens.css';
import type { DirectoryConfig, SingleConfig } from './config';
import { installFavicon } from './favicon';
import { loadHost, type HostBackendCall } from './host';
import { loadContainerApplication } from './loadContainer';
import type { ConfigSource } from './load';
import { watchForStall } from './stall';

export type { HostBackendCall } from './host';

export interface RunnableApplication {
  config: {
    id?: string;
    title: string;
    theme: 'light' | 'dark';
    loadingText: string;
    permissionMode?: 'prompt' | 'preapproved';
    directory?: DirectoryConfig;
    backendUrl?: string;
    basePath?: string;
    initialPath?: string;
    layout?: 'app' | 'page';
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
    const cleanBase = basePath.length > 1 ? basePath.replace(/\/+$/, '') : '';
    let pathname = parsed.pathname;
    if (pathname === '/' || /^\/index\.html?$/i.test(pathname)) {
      pathname = '';
    } else if (/^\/.+\/index\.html?$/i.test(pathname)) {
      pathname = pathname.replace(/index\.html?$/i, '');
    }
    const pathOut = `${cleanBase}${pathname}` || '/';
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

function syncHostedPageMeta(meta: ContainerPageMeta, fallbackTitle: string): void {
  if (typeof document === 'undefined' || !document.head) return;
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
  setMetaContent('name', 'robots', meta.robots || 'index,follow,max-image-preview:large');
  if (meta.lang) {
    document.documentElement.lang = meta.lang;
  }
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

function buildFrameBarEl(
  app: RunnableApplication,
  slug: string,
  layoutEl: HTMLElement,
  onHide: () => void
): HTMLElement {
  const bar = document.createElement('header');
  bar.className = 'softn-frame-bar';
  bar.setAttribute('data-softn-host', '');
  bar.style.cssText =
    'display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:40px;padding:4px 10px;' +
    'background:var(--ink-2, #161a20);color:var(--paper, #f2f0ec);border-bottom:1px solid var(--line-soft, #1c212a);' +
    'font:500 13px/1.2 var(--body, system-ui, sans-serif);user-select:none;';

  const left = document.createElement('div');
  left.style.cssText = 'display:flex;align-items:center;gap:8px;min-width:0;overflow:hidden;';

  const homeBtn = document.createElement('button');
  homeBtn.type = 'button';
  homeBtn.className = 'softn-frame-home';
  homeBtn.title = 'Back to the directory. This leaves the app.';
  homeBtn.style.cssText =
    'display:inline-flex;align-items:center;gap:6px;background:transparent;border:none;color:var(--dim, #8b94a2);' +
    'cursor:pointer;font:inherit;padding:4px 6px;border-radius:6px;';
  const homeLabel = document.createElement('span');
  homeLabel.textContent = window.location.host || 'SoftN';
  homeBtn.append(buildMarkSvg(), homeLabel);
  homeBtn.addEventListener('click', () => window.location.assign('/apps'));

  const sep = document.createElement('span');
  sep.textContent = '/';
  sep.setAttribute('aria-hidden', 'true');
  sep.style.opacity = '0.4';

  if (app.icon) {
    const iconImg = document.createElement('img');
    iconImg.src = app.icon;
    iconImg.alt = '';
    iconImg.width = 18;
    iconImg.height = 18;
    iconImg.style.cssText = 'width:18px;height:18px;border-radius:4px;object-fit:cover;flex-shrink:0;';
    left.append(homeBtn, sep, iconImg);
  } else {
    left.append(homeBtn, sep);
  }

  const titleEl = document.createElement('span');
  titleEl.textContent = app.config.title;
  titleEl.style.cssText = 'font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
  left.append(titleEl);

  const right = document.createElement('div');
  right.style.cssText = 'display:flex;align-items:center;gap:6px;flex-shrink:0;position:relative;';

  const mkBtn = (label: string, title: string, onClick: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.title = title;
    b.style.cssText =
      'background:transparent;border:1px solid var(--line, #262c36);color:var(--paper, #f2f0ec);' +
      'cursor:pointer;font:inherit;font-size:12px;padding:4px 8px;border-radius:6px;';
    b.addEventListener('click', onClick);
    return b;
  };

  const encodedSlug = encodeURIComponent(slug);
  const bundleQuery = encodeURIComponent(`/api/apps/${encodedSlug}/bundle.softn`);

  const menuDetails = document.createElement('details');
  menuDetails.style.cssText = 'position:relative;';
  const menuSummary = document.createElement('summary');
  menuSummary.textContent = 'More';
  menuSummary.title = 'App actions';
  menuSummary.style.cssText =
    'list-style:none;background:transparent;border:1px solid var(--line, #262c36);color:var(--paper, #f2f0ec);' +
    'cursor:pointer;font:inherit;font-size:12px;padding:4px 8px;border-radius:6px;';
  const menuList = document.createElement('div');
  menuList.style.cssText =
    'position:absolute;right:0;top:calc(100% + 4px);min-width:168px;z-index:20;display:flex;flex-direction:column;gap:2px;padding:4px;' +
    'background:var(--ink-2, #161a20);border:1px solid var(--line, #262c36);border-radius:8px;box-shadow:var(--shadow, 0 12px 28px rgba(0,0,0,0.35));';

  const addMenuLink = (label: string, href: string) => {
    const a = document.createElement('a');
    a.href = href;
    a.textContent = label;
    a.style.cssText =
      'display:block;padding:6px 10px;border-radius:6px;text-decoration:none;color:var(--paper, #f2f0ec);font-size:12px;white-space:nowrap;';
    menuList.appendChild(a);
  };
  addMenuLink('App page', `/app/${encodedSlug}`);
  addMenuLink('Edit in Studio', `/studio/?open=${bundleQuery}`);
  addMenuLink('Edit in Builder', `/builder/?open=${bundleQuery}`);
  addMenuLink('Download .softn', `/api/apps/${encodedSlug}/bundle.softn?download=1`);

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.textContent = 'Copy share link';
  copyBtn.style.cssText =
    'text-align:left;background:transparent;border:none;padding:6px 10px;border-radius:6px;color:var(--paper, #f2f0ec);font:inherit;font-size:12px;cursor:pointer;white-space:nowrap;';
  copyBtn.addEventListener('click', () => {
    void navigator.clipboard?.writeText(window.location.href).then(() => {
      copyBtn.textContent = 'Copied!';
      setTimeout(() => {
        copyBtn.textContent = 'Copy share link';
        menuDetails.open = false;
      }, 1200);
    }).catch(() => {});
  });
  menuList.appendChild(copyBtn);
  menuDetails.append(menuSummary, menuList);

  right.append(
    mkBtn('Fullscreen', 'Toggle fullscreen', () => {
      if (document.fullscreenElement) {
        void document.exitFullscreen?.().catch(() => {});
      } else {
        void layoutEl.requestFullscreen?.().catch(() => {});
      }
    }),
    menuDetails,
    mkBtn('Hide', 'Hide bar', onHide),
    mkBtn('Close', 'Stop the app and go back to its page', () =>
      window.location.assign(`/app/${encodedSlug}`)
    )
  );

  bar.append(left, right);
  return bar;
}

function buildPermissionBarEl(
  app: RunnableApplication,
  requested: readonly Capability[],
  onAllow: () => void
): HTMLElement {
  const bar = document.createElement('div');
  bar.className = 'permission-bar softn-consent-bar';
  bar.setAttribute('data-softn-host', '');
  bar.setAttribute('data-softn-consent', '');
  bar.setAttribute('role', 'status');
  bar.setAttribute('aria-label', `${app.config.title} permissions`);
  bar.style.cssText =
    'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;' +
    'background:var(--ink-2, #161a20);color:var(--paper, #f2f0ec);border-bottom:1px solid var(--line, #262c36);' +
    'font:500 13px/1.35 var(--body, system-ui, sans-serif);';

  const allowedHosts = Array.isArray(app.declared?.permissions?.net?.allowed_hosts)
    ? app.declared.permissions.net.allowed_hosts.filter((h): h is string => typeof h === 'string' && h.length > 0)
    : [];

  let folded = false;

  const render = () => {
    bar.replaceChildren();
    if (folded) {
      const msg = document.createElement('span');
      msg.textContent = `${app.config.title} is running with restricted permissions.`;
      const reviewBtn = document.createElement('button');
      reviewBtn.type = 'button';
      reviewBtn.textContent = 'Review permissions';
      reviewBtn.style.cssText =
        'background:transparent;border:1px solid var(--line-strong, #333b47);color:var(--paper, #f2f0ec);padding:4px 10px;border-radius:6px;cursor:pointer;font:inherit;';
      reviewBtn.addEventListener('click', () => {
        folded = false;
        render();
      });
      bar.append(msg, reviewBtn);
      return;
    }

    const labels = requested.map((cap) => {
      const info = describeCapability(cap);
      return info?.label || cap;
    });

    const leftCol = document.createElement('div');
    leftCol.style.cssText = 'display:flex;flex-direction:column;gap:4px;min-width:0;flex:1 1 240px;';

    const text = document.createElement('span');
    text.textContent = `${app.config.title} requests access to: ${labels.join(', ')}`;

    const details = document.createElement('details');
    details.style.cssText = 'font-size:12px;color:var(--dim, #8b94a2);';
    const summary = document.createElement('summary');
    summary.textContent = 'What this means';
    summary.style.cssText = 'cursor:pointer;user-select:none;';
    const list = document.createElement('ul');
    list.style.cssText = 'margin:6px 0 2px;padding-left:18px;display:flex;flex-direction:column;gap:4px;';
    for (const cap of requested) {
      const info = describeCapability(cap);
      const li = document.createElement('li');
      const hostSuffix =
        cap === 'net' && allowedHosts.length > 0 ? ` (${allowedHosts.join(', ')})` : '';
      li.textContent = `${info?.label || cap}: ${info?.summary || 'requested by this app'}${hostSuffix}`;
      list.appendChild(li);
    }
    details.append(summary, list);
    leftCol.append(text, details);

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;align-items:center;gap:8px;flex-shrink:0;';

    const allowBtn = document.createElement('button');
    allowBtn.type = 'button';
    allowBtn.className = 'softn-consent-allow';
    allowBtn.textContent = 'Allow';
    allowBtn.style.cssText =
      'background:var(--paper, #f2f0ec);border:1px solid var(--paper, #f2f0ec);color:var(--ink, #101317);' +
      'padding:5px 12px;border-radius:6px;cursor:pointer;font:600 12px/1.2 var(--body, system-ui, sans-serif);';
    allowBtn.addEventListener('click', onAllow);

    const denyBtn = document.createElement('button');
    denyBtn.type = 'button';
    denyBtn.textContent = 'Not now';
    denyBtn.style.cssText =
      'background:transparent;border:1px solid var(--line-strong, #333b47);color:var(--paper, #f2f0ec);' +
      'padding:5px 10px;border-radius:6px;cursor:pointer;font:inherit;font-size:12px;';
    denyBtn.addEventListener('click', () => {
      folded = true;
      render();
    });

    actions.append(denyBtn, allowBtn);
    bar.append(leftCol, actions);
  };

  render();
  return bar;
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
  backendCall?: HostBackendCall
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
    });
    cleanups.push(() => {
      unsubTheme();
      document.documentElement.classList.remove('softn-play-framed');
    });
  }

  const containerHostEl = document.createElement('div');
  containerHostEl.className = 'softn-app';
  containerHostEl.style.cssText = 'position:relative;width:100%;height:100%;flex:1 1 auto;min-height:0;';

  const loadingOverlay = renderLoading(document.createElement('div'), app.config.loadingText);
  loadingOverlay.style.cssText =
    app.config.layout === 'page'
      ? 'position:relative;min-height:100dvh;z-index:2;'
      : 'position:absolute;inset:0;z-index:2;';
  contentEl.append(loadingOverlay, containerHostEl);

  let peekBtn: HTMLButtonElement | null = null;
  let permBarEl: HTMLElement | null = null;
  let storageNoticeEl: HTMLElement | null = null;
  let failureNoticeEl: HTMLElement | null = null;

  const showStorageNotice = () => {
    if (storageNoticeEl) return;
    storageNoticeEl = buildNoticeBannerEl(
      'Records are not being saved in this browser (storage is blocked or unavailable).',
      'storage',
      false
    );
    chromeEl.appendChild(storageNoticeEl);
  };

  const showFailureNotice = (message: string, showReload = true) => {
    failureNoticeEl?.remove();
    failureNoticeEl = buildNoticeBannerEl(message, 'failure', showReload);
    chromeEl.appendChild(failureNoticeEl);
  };

  const renderChrome = () => {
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
        renderChrome();
      });
      layoutEl.insertBefore(peekBtn, chromeEl);
    } else if (framed && slug) {
      chromeEl.appendChild(
        buildFrameBarEl(app, slug, layoutEl, () => {
          chromeHidden = true;
          saveChromeHidden(true);
          renderChrome();
        })
      );
    }

    if (!granted && requested.length > 0) {
      permBarEl = buildPermissionBarEl(app, requested, () => {
        saveGrant(app.grantKey);
        granted = true;
        layoutEl.className = 'application-layout';
        permBarEl?.remove();
        permBarEl = null;
        containerHandle?.setGrantedCapabilities([...requested]);
        contentEl.focus();
      });
      chromeEl.appendChild(permBarEl);
    }
    if (storageNoticeEl) chromeEl.appendChild(storageNoticeEl);
    if (failureNoticeEl) chromeEl.appendChild(failureNoticeEl);
  };

  layoutEl.append(chromeEl, contentEl);
  root.replaceChildren(layoutEl);
  renderChrome();

  // Proactively detect blocked browser localStorage so visitors see the storage notice immediately.
  try {
    const probeKey = '__softn_storage_probe__';
    localStorage.setItem(probeKey, '1');
    localStorage.removeItem(probeKey);
  } catch {
    showStorageNotice();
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
    loadingOverlay.remove();
    document.getElementById('softn-ssr-view')?.remove();
    if (runsUrl && !counted) {
      counted = true;
      countRun(runsUrl);
    }
  };

  const routeBasePath = app.config.basePath;
  let initialRouteSynced = false;
  let lastRoute: { targetUrl: string; virtualPath: string } | null = null;

  const onRouteChange = (urlPath: string, pushHistory: boolean) => {
    if (!routeBasePath || typeof window === 'undefined') return;
    const targetUrl = buildBrowserRouteUrl(routeBasePath, urlPath);
    if (!targetUrl) return;
    lastRoute = { targetUrl, virtualPath: urlPath };
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    const isInitialSync = !initialRouteSynced;
    initialRouteSynced = true;
    if (targetUrl !== currentUrl) {
      const currentPathname = window.location.pathname;
      const targetPathname = targetUrl.split(/[?#]/)[0];
      if (!isInitialSync && pushHistory) {
        history.pushState({ softnRoute: urlPath }, '', targetUrl);
      } else {
        history.replaceState({ softnRoute: urlPath }, '', targetUrl);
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
    if (!routeBasePath) return;
    syncHostedPageMeta(meta, app.config.title);
    if (lastRoute) {
      syncHostedHeadRoute(lastRoute.targetUrl, lastRoute.virtualPath, meta.robots);
    }
  };

  if (routeBasePath && typeof window !== 'undefined') {
    const onPopState = () => {
      if (!containerHandle) return;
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
  const effectiveBackendCall: HostBackendCall | undefined =
    backendCall || storageEndpoint
      ? async (action, args) => {
          if (action === 'softnStorage' && storageEndpoint) {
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

  void mountSoftNContainer(containerHostEl, {
    ...hostedContainerOptions(),
    source: containerSource,
    precomputedDigest: app.bundleDigest,
    appId: app.appId,
    initialPath: app.config.initialPath,
    backendUrl: app.config.backendUrl,
    permissionMode: 'deny',
    permissionsOverride: app.declared,
    initialGrantedCapabilities: granted ? [...requested] : [],
    theme: resolvedTheme,
    ...(effectiveBackendCall ? { backendCall: effectiveBackendCall } : {}),
    onStatus: (status) => {
      const label = loadingOverlay.querySelector('[role="status"]');
      if (label && status.message) label.textContent = status.message;
    },
    onConsole: (level, ...args) => {
      if (level === 'error') console.error('[SoftN App]', ...args);
      else if (level === 'warn') console.warn('[SoftN App]', ...args);
    },
    onReady,
    onTitleChange: (title) => {
      if (title && title.trim()) document.title = title;
    },
    onRouteChange,
    onPageMetaChange,
    onError: (err) => {
      console.error('[SoftN Container Error]', err);
      const msg = err instanceof Error ? err.message : String(err);
      if (/storage|quota|SecurityError/i.test(msg)) {
        showStorageNotice();
      } else {
        showFailureNotice(msg || 'This app encountered an error.', true);
      }
    },
  })
    .then((handle) => {
      if (disposed) {
        handle.dispose();
        return;
      }
      containerHandle = handle;
      if (granted && requested.length > 0) {
        handle.setGrantedCapabilities([...requested]);
      }
    })
    .catch((err) => {
      if (disposed) return;
      reportFailure(err);
      renderFailure(contentEl, err);
    });

  return () => {
    if (disposed) return;
    disposed = true;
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
}

/**
 * Boot a single-app deployment directly into `root` with zero React!
 */
export function mountSingleApp(root: HTMLElement, options: MountSingleAppOptions): () => void {
  const mainEl = document.createElement('main');
  mainEl.className = 'single-app';
  root.replaceChildren(mainEl);
  renderLoading(mainEl);

  const controller = new AbortController();
  const stall = watchForStall(controller);
  let active = true;
  let owned: LoadedPage | null = null;
  let restoreFavicon: (() => void) | undefined;
  let disposeApp: (() => void) | undefined;

  const loading: Promise<LoadedPage> = options.load
    ? options.load(controller.signal, stall.touch)
    : options.source
      ? loadContainerApplication(options.source, controller.signal, stall.touch)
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
      disposeApp = mountApplication(mainEl, result, options.backendCall ?? host);
    })
    .catch((error: unknown) => {
      if (!active) return;
      reportFailure(error);
      renderFailure(mainEl, error);
    })
    .finally(() => stall.stop());

  return () => {
    active = false;
    controller.abort();
    stall.stop();
    disposeApp?.();
    owned?.warmup?.abort();
    owned?.assets.dispose();
    restoreFavicon?.();
    document.documentElement.classList.remove('softn-layout-page');
  };
}
