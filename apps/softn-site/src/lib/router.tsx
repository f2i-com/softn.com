import { useEffect, useMemo, useSyncExternalStore } from 'react';

/**
 * The site's routes, on the history API and nothing else.
 *
 * Five pages share one bundle: the home page, the directory, an app's page,
 * the publish form and the one that shows other formats running. A real path for each — /app/space-invaders, not a
 * hash — is what makes a link to an app worth pasting, and the deployed
 * .htaccess hands every one of them the same index.html. Anything the SPA
 * does not own (/web/, /studio/, /builder/, /api/, /demos/) is a normal
 * navigation to another app on the same origin.
 */
export interface Route {
  path: string;
  query: URLSearchParams;
  hash?: string;
}

const OWNED = /^\/(?:apps|app\/[^/]+|publish|runtimes)\/?$/;

const listeners = new Set<() => void>();

function subscribe(update: () => void): () => void {
  listeners.add(update);
  window.addEventListener('popstate', update);
  window.addEventListener('hashchange', update);
  return () => {
    listeners.delete(update);
    window.removeEventListener('popstate', update);
    window.removeEventListener('hashchange', update);
  };
}

// Without the origin, which the build does not know: the front page it draws (src/prerender.tsx) and the one the
// browser takes over are then the same address, and nothing is drawn twice.
const BASE = 'https://softn.invalid';
const currentUrl = () => BASE + window.location.pathname + window.location.search + window.location.hash;
const serverUrl = () => `${BASE}/`;

/** Keep a picker shareable without scrolling away from it or stacking history entries. */
export function replaceQueryValue(key: string, value: string): void {
  const url = new URL(window.location.href);
  url.searchParams.set(key, value);
  window.history.replaceState(window.history.state, '', url.href);
  for (const update of listeners) update();
}

/**
 * The demos of other formats were sections of the front page, chosen by a query: `/?flash=vector-clock#flash-showcase`.
 * They have a page of their own now, and an address that chose one still opens it.
 */
export function movedAddress(address: URL): string | null {
  if (address.pathname !== '/' || !['flash', 'officebi', 'native'].some((name) => address.searchParams.has(name))) return null;
  return `/runtimes${address.search}${address.hash}`;
}

export function navigate(to: string, replace = false): void {
  const url = new URL(to, window.location.origin);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return;
  }
  if (url.origin !== window.location.origin) {
    window.location.assign(url.href);
    return;
  }
  if (replace) window.history.replaceState({}, '', url.pathname + url.search + url.hash);
  else window.history.pushState({}, '', url.pathname + url.search + url.hash);
  for (const l of listeners) l();
  if (!url.hash) window.scrollTo({ top: 0 });
}

export function useRoute(): Route {
  // React rechecks the snapshot when it subscribes. A fast control change
  // between first paint and that subscription must not leave the UI showing
  // an old route while the address has already moved on.
  const href = useSyncExternalStore(subscribe, currentUrl, serverUrl);
  return useMemo(() => {
    const url = new URL(href);
    return { path: url.pathname.replace(/\/+$/, '') || '/', query: new URLSearchParams(url.search), hash: url.hash };
  }, [href]);
}

/** Whether a same-origin path is one of this SPA's own pages. */
export function isOwnedPath(pathname: string): boolean {
  return pathname === '/' || OWNED.test(pathname);
}

/** Which page a path is, decided by the same pattern that decides which links are the SPA's to follow. */
export type Page = { kind: 'home' } | { kind: 'directory' } | { kind: 'app'; slug: string } | { kind: 'publish' } | { kind: 'runtimes' } | { kind: 'not-found' };

/**
 * The page for a path. Anything `OWNED` does not name is not-found — the
 * app used to fall back to the home page there, so a mistyped or stale
 * link looked like the front door. The deployed .htaccess names the same
 * pages and answers any other path with a 404 whose body is index.html, so
 * the status comes from the server and the page shown comes from here.
 */
export function selectPage(pathname: string): Page {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/') return { kind: 'home' };
  if (!isOwnedPath(path)) return { kind: 'not-found' };
  if (path === '/apps') return { kind: 'directory' };
  if (path === '/publish') return { kind: 'publish' };
  if (path === '/runtimes') return { kind: 'runtimes' };
  const app = path.match(/^\/app\/([^/]+)$/);
  if (app) {
    let slug = app[1];
    try {
      slug = decodeURIComponent(slug);
    } catch {
      /* a stray percent sign stays as it is */
    }
    return { kind: 'app', slug };
  }
  return { kind: 'not-found' };
}

/**
 * Clicks on links to the SPA's own pages become navigations without a page
 * load, wherever the link is. Installed once by the app; nothing else needs
 * to know the router exists to link into it.
 */
export function useLinkInterception(): void {
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const target = (e.target as Element | null)?.closest('a');
      if (!target || target.target || target.hasAttribute('download')) return;
      const href = target.getAttribute('href');
      if (!href || href.startsWith('#')) return;
      let url: URL;
      try {
        url = new URL(href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin || !isOwnedPath(url.pathname)) return;
      e.preventDefault();
      navigate(url.pathname + url.search + url.hash);
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);
}
