import React, { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Nav } from './components/Nav';
import { Footer } from './components/Footer';
import { HomePage } from './pages/HomePage';
import { DirectoryPage } from './pages/DirectoryPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { DropAnywhere } from './components/DropAnywhere';
import { PageBoundary } from './components/PageBoundary';
import { selectPage, useLinkInterception, useRoute } from './lib/router';
import { getCategories, type Category } from './lib/api';
import { applyMeta, HOME_TITLE, metaFor } from './lib/meta';

// These load the first time they are visited: the landing page and the
// directory use none of them, and the publish page alone is some 70 KB with
// the bundle checks it runs in the browser.
const AppPage = lazy(() => import('./pages/AppPage').then((m) => ({ default: m.AppPage })));
const RuntimesPage = lazy(() => import('./pages/RuntimesPage').then((m) => ({ default: m.RuntimesPage })));
const PublishPage = lazy(() => import('./pages/PublishPage').then((m) => ({ default: m.PublishPage })));

/**
 * The first stop for a keyboard: past the product bar to the page. Each page
 * draws its own <main>, so this moves to whichever is there rather than
 * following the fragment, which would also put #main in the address for the
 * router to look for.
 */
function SkipLink(): React.ReactElement {
  return (
    <a
      className="skip-link"
      href="#main"
      onClick={(e) => {
        const main = document.querySelector<HTMLElement>('main');
        if (!main) return;
        e.preventDefault();
        if (!main.hasAttribute('tabindex')) main.tabIndex = -1;
        main.focus({ preventScroll: true });
        main.scrollIntoView?.({ block: 'start' });
      }}
    >
      Skip to content
    </a>
  );
}

/** Says when a page that loads on demand has arrived, so focus and a fragment can find it. */
function Arrived({ onArrive, children }: { onArrive: () => void; children: React.ReactNode }): React.ReactElement {
  useEffect(onArrive, [onArrive]);
  return <>{children}</>;
}

/**
 * Five pages on one bundle, and a sixth for paths that are none of them.
 * The directory API is asked for the categories once; if that does not
 * answer, every page still renders — and still asks for its apps. The
 * categories are labels on the cards and chips to filter by, not a
 * precondition for the list: an earlier version treated their failure as
 * "the directory is down" and skipped the app-list request on every page,
 * so a taxonomy endpoint could make a working directory look empty. Each
 * request now carries its own status, and categories can be retried in
 * place. No page runs an app: pressing Play hands the visitor to the
 * runtime.
 */
export default function App(): React.ReactElement {
  // Reveal `#root` only after React has committed and the full site stylesheet
  // has applied (`--softn-styles-ready: 1` at the end of styles.css). Runs in
  // useLayoutEffect so there is zero extra frame delay when styles are ready.
  useLayoutEffect(() => {
    const html = document.documentElement;
    // The page as the server sent it says that no script has drawn it yet, for
    // the notice that takes its place if none can (scripts/build/script-policy.mjs).
    document.getElementById('boot')?.removeAttribute('id');
    if (!html.hasAttribute('data-softn-booting')) return;

    const isStyled = () =>
      window.getComputedStyle(html).getPropertyValue('--softn-styles-ready').trim() === '1';
    const reveal = () => {
      html.removeAttribute('data-softn-booting');
    };

    if (isStyled()) {
      reveal();
      return;
    }

    let done = false;
    const links = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'));
    let poll = 0;
    let fallback = 0;
    const onLoad = () => {
      if (isStyled()) finish();
    };
    const cleanup = () => {
      for (const link of links) {
        link.removeEventListener('load', onLoad);
        link.removeEventListener('error', finish);
      }
      window.clearInterval(poll);
      window.clearTimeout(fallback);
    };
    const finish = () => {
      if (done) return;
      done = true;
      reveal();
      cleanup();
    };

    for (const link of links) {
      link.addEventListener('load', onLoad);
      link.addEventListener('error', finish);
    }
    poll = window.setInterval(() => {
      if (isStyled()) finish();
    }, 25);
    fallback = window.setTimeout(finish, 2000);
    return cleanup;
  }, []);

  const route = useRoute();
  useLinkInterception();
  const [categories, setCategories] = useState<Category[]>([]);
  const [categoriesError, setCategoriesError] = useState<string | null>(null);
  const [categoriesAttempt, setCategoriesAttempt] = useState(0);
  const retryCategories = () => setCategoriesAttempt((n) => n + 1);

  useEffect(() => {
    const ac = new AbortController();
    getCategories(ac.signal)
      .then((c) => {
        setCategories(c);
        setCategoriesError(null);
      })
      .catch((e) => {
        if (ac.signal.aborted) return;
        setCategoriesError(e instanceof Error ? e.message : String(e));
      });
    return () => ac.abort();
  }, [categoriesAttempt]);

  const selected = selectPage(route.path);
  // Counts the arrivals of on-demand pages: the effects below run again when
  // one has, as the page they look for was not there when the path changed.
  const [arrivals, setArrivals] = useState(0);
  const arrive = useRef(() => setArrivals((n) => n + 1)).current;

  useEffect(() => {
    if (route.path === '/') document.title = HOME_TITLE;
  }, [route.path]);

  // The canonical URL, description and robots line for the route (lib/meta).
  // Preserve SSR-rendered `<head>` tags on initial mount for `/app/<slug>` so
  // crawlers/hydrators don't lose the app-specific description/image before the API
  // response arrives; update immediately on any subsequent SPA navigation.
  const dirQueryKey =
    selected.kind === 'directory'
      ? `${route.query.get('category') ?? ''}|${route.query.get('subcategory') ?? ''}|${route.query.get('page') ?? ''}|${Boolean(
          route.query.get('q') || route.query.get('tag') || route.query.get('author') || route.query.get('cap') || route.query.get('hosting')
        )}`
      : '';
  const publishQueryKey =
    selected.kind === 'publish'
      ? `${Boolean(route.query.get('remix')?.trim())}|${Boolean(route.query.get('update')?.trim())}`
      : '';
  const metaKey =
    selected.kind === 'app'
      ? `app:${selected.slug}`
      : selected.kind === 'directory'
        ? `dir:${dirQueryKey}`
        : selected.kind === 'publish'
          ? `publish:${publishQueryKey}`
          : selected.kind;
  const lastAppliedMetaKey = useRef<string | null>(null);
  useEffect(() => {
    const pageNow = selectPage(route.path);
    if (lastAppliedMetaKey.current === null) {
      const ssrKind =
        document.documentElement.dataset.softnSsr ??
        document.querySelector('[data-softn-ssr]')?.getAttribute('data-softn-ssr');
      if (
        (pageNow.kind === 'app' && Boolean(document.head.querySelector('meta[name="softn:app"]'))) ||
        (pageNow.kind === 'directory' && ssrKind === 'directory') ||
        ((pageNow.kind === 'publish' || pageNow.kind === 'runtimes') && ssrKind === pageNow.kind)
      ) {
        lastAppliedMetaKey.current = metaKey;
        return;
      }
    }
    if (lastAppliedMetaKey.current === metaKey) return;
    lastAppliedMetaKey.current = metaKey;
    applyMeta(metaFor(pageNow, route.query));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- metaKey captures the page and canonical directory params
  }, [metaKey]);

  // pushState does not perform native fragment scrolling. Wait until the
  // destination page is mounted, then resolve the ID without a CSS selector.
  useEffect(() => {
    if (!route.hash) return;
    let id: string;
    try { id = decodeURIComponent(route.hash.slice(1)); } catch { return; }
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(id);
      if (!target) return;
      // Something that takes focus by itself, as the box on the front page does, keeps its place in the tab order.
      if (target.tabIndex < 0) target.tabIndex = -1;
      // The front page leaves its lower sections undrawn, at a guessed height, which would move this place once
      // they are drawn. From here on it is laid out whole (home-sections.css).
      document.documentElement.dataset.whole = '';
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'start' });
    });
    return () => cancelAnimationFrame(frame);
  }, [route.path, route.hash, arrivals]);

  // A change of page puts focus on its main content, so a keyboard or
  // screen-reader visitor starts where the new page starts instead of on
  // the body or a link that has gone. Only a change of path counts: a
  // search, a filter or a retry is the same page with a different query
  // and a refreshed list, and focus stays where the visitor put it. The
  // first render is left alone too. A page still loading has no main yet,
  // so the move waits for it (this runs again when it arrives); a path that
  // changes again meanwhile, even back to the one before, still gets its move.
  const shownPath = useRef(route.path);
  const focusPending = useRef(false);
  useEffect(() => {
    if (shownPath.current !== route.path) {
      shownPath.current = route.path;
      focusPending.current = true;
    }
    if (!focusPending.current) return;
    const main = document.querySelector<HTMLElement>('main');
    if (!main) return;
    focusPending.current = false;
    if (!main.hasAttribute('tabindex')) main.tabIndex = -1;
    main.focus({ preventScroll: true });
  }, [route.path, arrivals]);

  let page: React.ReactElement;
  switch (selected.kind) {
    case 'directory':
      page = <DirectoryPage route={route} categories={categories} categoriesError={categoriesError} onRetryCategories={retryCategories} />;
      break;
    case 'app':
      page = <Arrived onArrive={arrive}><AppPage slug={selected.slug} categories={categories} route={route} /></Arrived>;
      break;
    case 'publish':
      page = <Arrived onArrive={arrive}><PublishPage route={route} categories={categories} onCategories={setCategories} categoriesError={categoriesError} onRetryCategories={retryCategories} /></Arrived>;
      break;
    case 'runtimes':
      page = <Arrived onArrive={arrive}><RuntimesPage /></Arrived>;
      break;
    case 'not-found':
      page = <NotFoundPage path={route.path} />;
      break;
    case 'home':
      page = <HomePage categories={categories} categoriesError={categoriesError} onRetryCategories={retryCategories} />;
      break;
  }

  // While a page loads, its room is kept (.page-loading), so that the footer
  // does not come up under the bar and go down again.
  // The page's boundaries are keyed by the kind of page. Left unkeyed, the
  // page being left stayed mounted, hidden, while the next one loaded, so
  // focus went to its main; and two pages that load on demand, one after the
  // other, shared one Arrived, which said nothing when the second arrived.
  return (
    <>
      <SkipLink />
      <Nav />
      <PageBoundary key={selected.kind}>
        {selected.kind === 'home' ? <main id="main">{page}</main> : <Suspense fallback={<div className="page-loading" />}>{page}</Suspense>}
      </PageBoundary>
      <Footer />
      <DropAnywhere onPublishPage={selected.kind === 'publish'} />
    </>
  );
}
