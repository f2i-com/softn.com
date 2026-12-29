import { reopenBundle } from './lib/reopenBundle';
import { useLocalBundleFile } from './lib/useLocalBundleFile';
import { LOCAL_APP_ACCEPT } from './lib/localBundle';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import './App.css';
import { DropZone } from './components/DropZone';
import { ErrorCard } from './components/ErrorCard';
import { Launcher } from './components/Launcher';
import { AppRunner } from './components/AppRunner';
import { FrameBar } from '@softn/runtime-shell/FrameBar';
import { PermissionSlot } from '@softn/runtime-shell/permissionSlot';
import { ProductBar } from '@softn/brand';
import { productUrls } from './lib/siteUrls';
import { debug, forgetAppSync } from '@softn/core/web-host';

import { randomUUID } from '@softn/bundle-format/crypto';

import type { OfflineInstallApp, OfflineInstallResult } from './lib/offlineInstall';
import { whenIdle } from './lib/idle';
import {
  captureAppStorageBackup,
  getCachedApp,
  getCachedApps,
  currentBuildId,
  exportAppDataAsync,
  importAppDataAsync,
  readAppDataSnapshot,
  recoverInterruptedImports,
  snapshotCounts,
  describeSnapshotCounts,
  hasContainerIndexedDbData,
  hasStoredData,
  hasStoredDataAsync,
  holdsNothingOfItsOwn,
  isDirectorySlug,
  isOfflineReady,
  noteVersion,
  getCachedAppByAddress,
  getCachedAppByName,
  getCachedAppByOrigin,
  removeAppDataAsync,
  removeCachedApp,
  restoreAppStorageBackup,
  restoreCachedApp,
  setOfflineState,
  type AppStorageBackup,
  type CachedApp,
} from './lib/appCache';
import { displayNameFor, findCachedAppTab, findTabForAddress } from './lib/tabIdentity';
import { bringDataForward, wentOnFrom } from './lib/bringForward';
import { interruptedCarries, recoverInterruptedCarry } from './lib/carryMark';
import { openBundle, type OpenBundleHost, type OpenBundleRequest, type OpenTab } from './lib/openBundle';
import { parseAppPath, buildAppPath, publicPath, savedOnlyName, tabAddress, tabLink } from './lib/appUrl';
import { resolveBundleUrl, fetchRemoteBundle, bundleNameFromUrl, directorySlugOf } from './lib/remoteBundle';
import { usableBackendUrl } from './lib/hostedBackend';
import { forgetEdits, peekEdits, restoreEdits } from './lib/editIndex';
import { changeWays, creditOf, handOver, runningAppFile, savedAppFile, wholeHere } from './lib/changeApp';
import type { ChangeWay } from '@softn/runtime-shell/MenuButton';
import { reopenTab } from './lib/reopenTab';
import type { EditHost } from './edit/host';
import type { AppUpdateResult } from '@softn/core';

/** An app is removed: who was let use it, and what it was let use. */
const forgetConnections = async (origin: string): Promise<void> => {
  try { await (await import('./connections/store')).forgetConnections(origin); } catch { /* No storage to have kept it in, or no network for the code. */ }
};

// The editor for a running app: its source beside it, changed while it runs.
// Everything of it (the pane, the code editor, what traces an element to its
// source, the store its changes are kept in) is fetched when a person asks for
// it and not before: none of it is in what the runtime starts with.
const ContinueFrom = React.lazy(() => import('./components/ContinueFrom').then((all) => ({ default: all.ContinueFrom })).catch(() => ({
  default: () => <p role="alert" style={{ margin: 'auto', padding: '1.25rem' }}>This app has been updated, and the question about your saved data couldn’t load. Nothing has been changed. Reload the page to try again.</p>,
})));
const lazyEditPane = () => React.lazy(() => import('./edit/EditPane'));

/**
 * Round the editor, whose code is fetched when it is asked for. A fetch that
 * fails (no network; a deployment replaced the file under this page) throws
 * where the editor would be drawn: caught here, it puts the editor away and
 * nothing else. Without it the whole runtime went, and every running app.
 */
class EditorBoundary extends React.Component<{ children: React.ReactNode; onFail: () => void }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: Error): void {
    console.warn('[SoftN Web] The editor could not be loaded:', error);
    this.props.onFail();
  }

  render(): React.ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

/** What a tab's runner is handed of the runtime around it: the same functions on every drawing. */
interface RunnerHost {
  update: (tabId: string, result: AppUpdateResult) => void;
  shownPage: (tab: OpenTab, path: string | null) => void;
  pageChange: (tabId: string, page: string) => void;
  ready: (tab: OpenTab) => void;
  /** Stopping a long wait is Close: the download is aborted with the tab, and the way back is the one Close takes. */
  cancelOpen: (tabId: string) => void;
  /** Close this version and open the one it went on from, on its own data. */
  goBack: (tabId: string) => void;
  closeTools: () => void;
  closeConnections: () => void;
}

/**
 * One open app, drawn again when its tab changes or it comes on or off
 * screen, and not for every drawing of the runtime around it. Every tab stays
 * mounted and a drawing of one evaluates its whole page, so folding the bar
 * away, a line on Home, a toast or a change made to another tab drew every
 * open app again.
 */
const TabRunner = React.memo(function TabRunner({ tab, active, tools, connections, host }: { tab: OpenTab; active: boolean; tools: boolean; connections: boolean; host: RunnerHost }): React.ReactElement {
  const id = tab.id;
  const onUpdate = useCallback((result: AppUpdateResult) => host.update(id, result), [host, id]);
  const onShownPage = useCallback((path: string | null) => host.shownPage(tab, path), [host, tab]);
  const onPageChange = useCallback((page: string) => host.pageChange(id, page), [host, id]);
  const onReady = useCallback(() => host.ready(tab), [host, tab]);
  const onCancelOpen = useCallback(() => host.cancelOpen(id), [host, id]);
  const onGoBack = useCallback(() => host.goBack(id), [host, id]);
  if (tab.source && tab.continueFrom)
    return (
      <React.Suspense fallback={null}>
        <ContinueFrom tabId={id} appName={tab.name} version={tab.version} active={active} request={tab.continueFrom} />
      </React.Suspense>
    );
  return (
    <AppRunner
      tabId={id}
      source={tab.source}
      appName={tab.name}
      appId={tab.appId}
      active={active}
      initialPage={tab.initialPage}
      permissions={tab.permissions}
      importResolver={tab.importResolver}
      assetResolver={tab.assetResolver}
      logicBasePath={tab.logicBasePath}
      preIncludedLogicPaths={tab.preIncludedLogicPaths}
      python={tab.python}
      textFiles={tab.textFiles}
      parseProblem={tab.parseProblem}
      executionPreference={tab.execution}
      themeMode={tab.themeMode}
      permissionConfig={tab.permissionConfig}
      consent={tab.consent}
      // The running app, for a host that hands it a newer version of
      // its files while it is open (lib/liveUpdate.ts).
      live={tab.live}
      // For the editor, while it is open on this app: which node drew
      // each element, what the app answered to a change, and which of
      // its pages a link has put on screen.
      editMarks={tab.editMarks}
      onUpdate={onUpdate}
      onShownPage={onShownPage}
      onPageChange={onPageChange}
      onReady={onReady}
      onCancelOpen={onCancelOpen}
      serverUrl={tab.serverUrl}
      serverToken={tab.serverToken}
      serverCollections={tab.serverCollections}
      storageEndpoint={tab.directorySlug ? `/api/apps/${encodeURIComponent(tab.directorySlug)}/storage` : undefined}
      webContainer={tab.webContainer}
      bundleData={tab.bundleData}
      edited={tab.edited}
      agentOffer={tab.agentOffer}
      bundleVersion={tab.version}
      backendUrl={tab.backendUrl}
      earlier={tab.earlier}
      onGoBack={onGoBack}
      onCloseTools={tools ? host.closeTools : undefined}
      onCloseConnections={connections ? host.closeConnections : undefined}
    />
  );
});

// ── URL Routing Helpers ──────────────────────────────────────────

function parseAppUrl(): { appName: string | null; page: string | null } {
  return parseAppPath(window.location.pathname, import.meta.env.BASE_URL);
}

function buildAppUrl(appName: string | null, page?: string | null): string {
  return buildAppPath(appName, page, import.meta.env.BASE_URL);
}

// ── Demo catalogue ──
//
// The directory API answers /api/apps/<slug>/bundle.softn in production and
// knows an app by the slug of its name. A development checkout without PHP has
// no API at all, so reloading /app/<name> for a demo the runtime ships 404ed
// and fell back to whatever the cache held — a console error on every refresh
// of every demo. The catalogue in public/demos lists each shipped demo by id,
// name and file, so the same demo can be reopened from there. The slug rule
// matches the API's (Apps::slugify) so that "The Night Window" finds
// the-night-window either way.
function slugOfName(name: string): string {
  const s = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return (s || 'app').slice(0, 48);
}

async function demoBundleUrlFor(appName: string): Promise<string | null> {
  // The general dev demo catalogue is only served in development.
  if (!import.meta.env.DEV) return null;
  try {
    const response = await fetch(publicPath('demos/index.json', import.meta.env.BASE_URL), {
      credentials: 'same-origin',
      cache: 'no-cache',
    });
    if (!response.ok) return null;
    const parsed: unknown = await response.json();
    const entries: unknown[] = Array.isArray(parsed)
      ? parsed
      : Array.isArray((parsed as { demos?: unknown }).demos)
        ? ((parsed as { demos: unknown[] }).demos)
        : [];
    const wanted = slugOfName(appName);
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue;
      const { slug, id, name, file } = entry as {
        slug?: unknown;
        id?: unknown;
        name?: unknown;
        file?: unknown;
      };
      // A catalogue file is a bare name inside its folder, never a path.
      if (typeof file !== 'string' || !/^[^/\\]+\.softn$/i.test(file) || file.includes('..')) continue;
      if (
        slug === wanted ||
        id === wanted ||
        (typeof name === 'string' && slugOfName(name) === wanted)
      ) {
        return publicPath(`demos/${file}`, import.meta.env.BASE_URL);
      }
    }
  } catch {
    // No catalogue is not an error: the cache is the next place to look.
  }
  return null;
}

/** The URL as the history API sees it, base and query included. */
function currentUrl(): string {
  return window.location.pathname + window.location.search;
}

/**
 * A query-string value as a path of this origin, or null.
 *
 * Judged by where the URL parser actually sends it, not by its first
 * characters: the parser strips tabs and newlines before it looks for a
 * scheme or an authority, so `/%09/evil.com` — which a string test passes as
 * a plain path — resolves to `//evil.com`. What comes back is the parsed
 * path, query and fragment, so what is navigated to is what was checked.
 */
function sameOriginPath(value: string | null): string | null {
  if (!value || !value.startsWith('/')) return null;
  let url: URL;
  try {
    url = new URL(value, window.location.href);
  } catch {
    return null;
  }
  if (url.origin !== window.location.origin) return null;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  // A path the parser has made start with `//` (`/.//evil.com`, whose dot
  // segment it removes) is this origin's here and another host's as soon as
  // it is navigated to: a browser reads `//evil.com` as a network path.
  if (url.pathname.startsWith('//')) return null;
  return url.pathname + url.search + url.hash;
}

/**
 * Put the address back after a static host bounced it here.
 *
 * `/web/app/Notes` is a route, not a file, so a host with no SPA rewrite serves
 * its 404 page — which forwards the original path as `?softn-restore=`. This
 * restores it before anything reads the URL, so the app sees the address the
 * visitor actually typed and the address bar shows it. Same-origin paths only:
 * the value arrives from the query string, so it is not ours to trust.
 */
function restoreForwardedPath(): void {
  const params = new URLSearchParams(window.location.search);
  const forwarded = sameOriginPath(params.get('softn-restore'));
  if (!forwarded) return;
  try {
    window.history.replaceState(null, '', forwarded);
  } catch {
    // Some embedded contexts refuse replaceState; the launcher still opens.
  }
}

/**
 * How this page was entered.
 *
 * `?open=` beats an `/app/` path deliberately: both want the one skeleton tab,
 * and a bundle arriving over the network racing a bundle arriving from the
 * cache would leave whichever lost holding a tab that never finishes loading.
 */
function readEntry(): {
  openValue: string | { handoffSearch: string } | null;
  appName: string | null;
  page: string | null;
  embedded: boolean;
  /** Where Close goes when the app was opened from another page of this site. */
  backTo: string | null;
  /** Where the app at this address was opened from, by a link (appUrl's tabLink). */
  linkedFrom: string | null;
} {
  restoreForwardedPath();
  const params = new URLSearchParams(window.location.search);
  const embedded = params.get('embed') === '1';
  // `?back=` is a page of this origin — an app's directory page, usually —
  // and nothing else: it arrives from the query string, so it is not ours to
  // trust with a scheme or a second slash.
  const backTo = sameOriginPath(params.get('back'));
  const openValue = params.get('open');
  if (openValue === 'handoff') {
    return { openValue: { handoffSearch: window.location.search }, appName: null, page: null, embedded, backTo, linkedFrom: null };
  }
  if (openValue) return { openValue, appName: null, page: null, embedded, backTo, linkedFrom: null };
  return { openValue: null, ...parseAppUrl(), embedded, backTo, linkedFrom: sameOriginPath(params.get('from')) };
}

/** Snapshot of a removed app (or batch) kept in memory for single-step Undo. */
interface RemovedAppUndoItem {
  app: CachedApp;
  storage: AppStorageBackup | null;
  edits: unknown;
}

/**
 * An app and all that is kept for it go, while no copy of it is in the middle of answering another
 * app: what that saved afterwards would have been there again. Answers with what brings it back.
 */
async function removeWhole(app: CachedApp): Promise<RemovedAppUndoItem> {
  const { id, origin } = app;
  const remove = async (): Promise<RemovedAppUndoItem> => {
    const storage = await captureAppStorageBackup(origin);
    const edits = origin ? await peekEdits(origin) : null;
    const dropped = await removeAppDataAsync(origin);
    if (origin) await forgetAppSync(origin);
    if (origin) await forgetConnections(origin);
    await removeCachedApp(id);
    if (origin) await forgetEdits(origin);
    debug(`[SoftN Web] Removed "${app.name}" v${app.version} and its ${dropped} saved keys.`);
    return { app, storage, edits };
  };
  const hold = await import('./connections/hold').catch(() => null);
  return hold ? hold.undisturbed([origin], remove) : remove();
}

interface RuntimeToast {
  id: number;
  text: string;
  canUndo?: boolean;
}

/** A page a line points to, for the person's own press to open. */
interface NoticeLink {
  href: string;
  label: string;
}

/** A line on Home, and the one thing to do about it when there is one. */
interface HomeNotice {
  text: string;
  link?: NoticeLink;
  /** Something to do first, rather than something that went right. */
  warning?: boolean;
  /** Stop a running app, which is what the line asks for. */
  stop?: { tabId: string; label: string };
}

function NoticeAction({ link, onPress }: { link: NoticeLink; onPress: () => void }): React.ReactElement {
  return (
    <a className="softn-shell-notice-action" href={link.href} target="_blank" rel="noopener noreferrer" onClick={onPress}>
      {link.label}
    </a>
  );
}

// ── App Component ────────────────────────────────────────────────

function App(): React.ReactElement {
  // Parse URL once for initial state
  const [urlInit] = useState(readEntry);
  // Pre-create a skeleton tab ID if loading from URL (so tab bar shows immediately)
  const [urlTabId] = useState(() => (urlInit.appName ? randomUUID() : null));
  const embedded = urlInit.embedded;
  // Set when the app was opened from a page of this site — its directory page —
  // so that Close returns there rather than to the runtime's home.
  const backTo = urlInit.backTo;
  const handoff = !!urlInit.openValue && typeof urlInit.openValue !== 'string';
  // The tab bar can be folded away for a game that wants the whole viewport;
  // the choice is remembered, and a fresh session keeps it.
  /** Where the bar over the app holds the permission bar's mark (FrameBar): there while that bar is. */
  const [permissionSlot, setPermissionSlot] = useState<HTMLElement | null>(null);
  const [chromeHidden, setChromeHiddenState] = useState<boolean>(() => {
    try {
      return localStorage.getItem('softn.web.chromeHidden') === '1';
    } catch {
      return false;
    }
  });
  const setChromeHidden = useCallback((hidden: boolean) => {
    setChromeHiddenState(hidden);
    try {
      localStorage.setItem('softn.web.chromeHidden', hidden ? '1' : '0');
    } catch {
      // Storage blocked: the bar simply comes back next time.
    }
  }, []);

  const [openTabs, setOpenTabs] = useState<OpenTab[]>(() => {
    // Pre-populate tab from URL so it appears in tab bar instantly on reload
    if (urlInit.appName && urlTabId) {
      return [{
        id: urlTabId,
        backTo,
        name: savedOnlyName(urlInit.appName) ?? urlInit.appName,
        source: '', // empty = still loading
        initialPage: urlInit.page || undefined,
      }];
    }
    return [];
  });
  const [activeTabId, setActiveTabId] = useState<string | null>(urlTabId); // skeleton tab or Home
  const [apps, setApps] = useState<CachedApp[]>([]);
  /** Whether what is saved here has been looked for: until then, no apps is not yet an answer. */
  const [libraryRead, setLibraryRead] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  // A Studio transfer can spend several frames loading its reader and
  // claiming the archive from IndexedDB before it has a named tab.
  const [loadingTabId, setLoadingTabId] = useState<string | null>(handoff ? 'handoff' : null);
  const [loadingFileName, setLoadingFileName] = useState('your app');
  /**
   * The last app asked for by address that has not opened: what "Try again" on
   * the error card asks for again. Forgotten once another app is asked for, a
   * file or a saved app, whose card that then is.
   */
  const [urlOpen, setUrlOpen] = useState<{ value: string; initialPage?: string; backTo?: string | null } | null>(null);
  /**
   * One line of the runtime's own over a running app: something that did not
   * go as asked while the app itself goes on (its editor could not be
   * loaded; it is open without the changes made to it). One about an app
   * (`tabId`) is said over that app alone: said over whichever app was on
   * screen, it named "this app" over another one.
   */
  const [appNotice, setAppNotice] = useState<{ text: string; tabId?: string; link?: NoticeLink } | null>(null);
  // Nothing here queues consent any more. A permission request used to park
  // processBundleData on a promise the modal resolved, which is why it needed a
  // queue at all — two bundles asking at once could strand each other's load.
  // A tab now carries its own request and raises it as a bar over the running
  // app, so no load waits on an answer and there is no queue to strand.
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** The shell — bar and app together — which is what fullscreen is asked of. */
  const shellRef = useRef<HTMLDivElement>(null);
  /** Home's scroller: Home is not the window's scroll but its own. */
  const homeRef = useRef<HTMLDivElement>(null);
  const openTabsRef = useRef(openTabs);
  openTabsRef.current = openTabs;
  const activeTabIdRef = useRef(activeTabId);
  activeTabIdRef.current = activeTabId;
  /** Cached apps whose open from Home is still loading, by record id, each with the navigation its latest press claimed. */
  const openingCachedRef = useRef(new Map<string, { isForeground: () => boolean }>());
  // Selection belongs to the last user navigation, including requests still
  // reading the cache before they have a placeholder or a real tab.
  const navigationRevisionRef = useRef(0);
  const claimNavigation = useCallback(() => {
    const revision = ++navigationRevisionRef.current;
    return () => revision === navigationRevisionRef.current;
  }, []);

  // URL routing state
  const tabPagesRef = useRef<Record<string, string>>({}); // tabId → current page
  const [urlReady, setUrlReady] = useState(false);
  const replaceNextUrlRef = useRef(true); // canonicalize the initial entry without adding history
  const skipNextUrlPushRef = useRef(false); // skip URL push after popstate
  // The address the page was opened at is a one-shot instruction, and acting on
  // it twice opens the bundle twice. StrictMode invokes every mount effect
  // twice in development, so "runs on mount" is not the same as "runs once".
  const entryHandledRef = useRef(false);
  // Bundle loads that have started but not finished, by resolved URL. A second
  // request for one already in flight joins it rather than starting its own —
  // the tab-reuse check below cannot help, because it can only recognise a tab
  // that has finished loading, and the whole point here is that this one has not.
  // Each with the placeholder it fills, the navigation its latest press claimed,
  // and what "Try again" asks for should it fail (urlOpen).
  const inFlightRef = useRef(
    new Map<string, { load: Promise<string | null>; tabId: string; claim: { isForeground: () => boolean }; retry: { value: string; initialPage?: string } }>()
  );
  /** Downloads still running, by the placeholder tab they belong to. */
  const loadAbortsRef = useRef(new Map<string, AbortController>());
  /** Offline installs still running, by the tab whose open started them. */
  const installAbortsRef = useRef(new Map<string, AbortController>());
  /** Cache records an install is running for, so Home can say "Installing…". */
  const [installing, setInstalling] = useState<ReadonlySet<string>>(() => new Set());
  const unmountCleanupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Stop work and release blob URLs when the runtime itself is unmounted.
  // Closing an individual app does the same below; this covers navigation away
  // from the entire shell while tabs or downloads are still alive.
  useEffect(() => {
    const pendingDownloads = loadAbortsRef.current;
    const pendingInstalls = installAbortsRef.current;
    const tabsRef = openTabsRef;

    // React Strict Mode immediately replays mount effects in development. Its
    // synthetic cleanup is followed by this setup in the same turn, so cancel
    // the deferred teardown and let an entry-point bundle keep downloading.
    // A real unmount has no matching setup, and the timer performs the cleanup.
    if (unmountCleanupTimerRef.current) {
      clearTimeout(unmountCleanupTimerRef.current);
      unmountCleanupTimerRef.current = null;
    }

    return () => {
      unmountCleanupTimerRef.current = setTimeout(() => {
        unmountCleanupTimerRef.current = null;
        for (const controller of pendingDownloads.values()) controller.abort();
        pendingDownloads.clear();
        for (const controller of pendingInstalls.values()) controller.abort();
        pendingInstalls.clear();
        for (const tab of tabsRef.current) {
          tab.warmup?.abort();
          tab.importResolver?.dispose();
          tab.assetResolver?.dispose();
        }
      }, 0);
    };
  }, []);

  // Keep validated entry context through rewrites and reloads. The one-shot
  // open/handoff parameters are removed, but Close must still know its way back,
  // and an app opened by a link keeps where it came from, so that its address
  // is good in a browser that has no saved copy.
  const entryUrl = useCallback(
    (path: string, linkedFrom?: string | null, returnPath?: string | null) => {
      const params = new URLSearchParams();
      if (embedded) params.set('embed', '1');
      if (returnPath) params.set('back', returnPath);
      if (linkedFrom) params.set('from', linkedFrom);
      const query = params.toString();
      return query ? `${path}?${query}` : path;
    },
    [embedded]
  );

  // Load cached apps on mount. An import of app data that the browser cut
  // short is finished first — the data it was replacing goes back — before
  // any app can open on top of the half it left.
  useEffect(() => {
    try {
      recoverInterruptedImports();
    } catch (err) {
      console.warn('[SoftN Web] Could not check for interrupted imports:', err);
    }
    // And data that was being copied into a build, which is cleared: that build is asked about
    // again, and the one the data came from still has it.
    for (const origin of interruptedCarries()) {
      recoverInterruptedCarry(origin, async () => (await getCachedAppByOrigin(origin)) !== null).catch((err) => {
        // Tried again before that build is opened, which it is not until this has worked.
        console.warn('[SoftN Web] Data that was copied in part could not be cleared yet:', err);
      });
    }
    getCachedApps().then(setApps).catch(console.error).finally(() => setLibraryRead(true));
    // The read can wait on another tab that has the library open in an older version.
    const timer = setTimeout(() => setLibraryRead(true), 1000);
    return () => clearTimeout(timer);
  }, []);

  // Update document title when active tab changes
  useEffect(() => {
    if (activeTabId === null) {
      document.title = 'Runtime · SoftN';
    } else {
      const tab = openTabs.find((t) => t.id === activeTabId);
      if (tab) document.title = tab.name;
    }
  }, [activeTabId, openTabs]);

  /**
   * Drop a placeholder tab that a load never took over.
   *
   * Whoever put the placeholder on screen calls this once the load is done and
   * did not open anything, so the cleanup does not depend on how far
   * processBundleData got: `readZip` and every manifest check throw before it
   * has adopted the tab, and a placeholder nothing will ever fill in renders
   * "Loading …" for the rest of the session.
   */
  const discardPlaceholder = useCallback((tabId: string) => {
    setOpenTabs((prev) => prev.filter((t) => t.id !== tabId));
    // Only send the window Home if the tab going away is the one being looked
    // at; a load that finished elsewhere keeps whatever it selected.
    setActiveTabId((current) => (current === tabId ? null : current));
  }, []);

  /**
   * Fetch what an app needs to open without a network, after it has opened
   * with one.
   *
   * The record's `offline` says whether an earlier install still holds: it
   * must have succeeded, and against this shell build, because a deployment
   * renames every chunk — so a record installed before one is stale and is
   * installed again here. A record that holds is left alone. Nothing waits
   * on this: the app is on screen, and the outcome is a word on its card at
   * Home ("Offline ready", "Installing…", "Needs connection"). The tab owns
   * the run; closing it aborts, and an aborted run records nothing.
   */
  const runOfflineInstall = useCallback(
    (tabId: string, record: CachedApp, install: (signal: AbortSignal) => Promise<OfflineInstallResult>): void => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (isOfflineReady(record)) return;
      const controller = new AbortController();
      installAbortsRef.current.get(tabId)?.abort();
      installAbortsRef.current.set(tabId, controller);
      setInstalling((prev) => new Set(prev).add(record.id));
      // Background work, started once the browser is idle after the app
      // opens: the modules it imports (every loader a scene may ask for, the
      // QR decoder) are parsed and run after the app's own opening work
      // rather than between its steps.
      void whenIdle(controller.signal)
        .then(() => (controller.signal.aborted ? null : install(controller.signal)))
        .then(async (result) => {
          if (!result || controller.signal.aborted) return;
          const why = result.ready
            ? undefined
            : result.error ??
              `missing ${[...result.missing, ...(result.workerAssets === 'unavailable' ? ['worker assets'] : [])].join(', ')}`;
          await setOfflineState(record.id, {
            ready: result.ready,
            ...(record.format === 'classic' && result.ready ? { allPages: true } : {}),
            features: result.features,
            optionalOnline: result.optionalOnline,
            build: currentBuildId(),
            at: Date.now(),
            // Kept so Home can say why, not only that, it needs a connection.
            ...(why ? { reason: why } : {}),
          });
          if (why) {
            console.warn(`[SoftN Web] "${record.name}" is not installed offline: ${why}`);
          }
          if (controller.signal.aborted) return;
          setApps(await getCachedApps());
        })
        .catch((err) => {
          console.warn(`[SoftN Web] Offline install of "${record.name}" failed:`, err);
        })
        .finally(() => {
          if (installAbortsRef.current.get(tabId) === controller) installAbortsRef.current.delete(tabId);
          setInstalling((prev) => {
            if (!prev.has(record.id)) return prev;
            const next = new Set(prev);
            next.delete(record.id);
            return next;
          });
        });
    },
    []
  );

  /** A SoftN app: the components its documents can reach, its workers, its runtimes (lib/offlineInstall.ts). */
  const beginOfflineInstall = useCallback(
    (
      tabId: string,
      record: CachedApp,
      source: string,
      execution: 'worker' | 'main' | undefined,
      capabilities: string[],
      python?: OfflineInstallApp['python'],
      textFiles?: ReadonlyMap<string, string>,
    ): void =>
      runOfflineInstall(tabId, record, async (signal) =>
        (await import('./lib/offlineInstall')).installAppOffline({ id: record.id, source, textFiles, execution, capabilities, python }, { signal })
      ),
    [runOfflineInstall]
  );

  /** A web container: the container's Worker, the engines its pages start on, what it draws with (lib/containerOfflineInstall.ts). */
  const beginContainerInstall = useCallback(
    (tabId: string, record: CachedApp, archive: Uint8Array): void =>
      runOfflineInstall(tabId, record, async (signal) =>
        (await import('./lib/containerOfflineInstall')).installContainerOffline({ id: record.id, source: archive }, { signal })
      ),
    [runOfflineInstall]
  );

  /**
   * What an open of a bundle's bytes (lib/openBundle.ts) needs of this
   * component: the tabs, what is on screen, the error card, the "Opening…"
   * cover, Home's list and the offline install. Setters and refs are stable,
   * so this is made once.
   */
  const openInsteadRef = useRef<((tabId: string, app: CachedApp) => void) | null>(null);
  const bundleHost = useMemo<OpenBundleHost>(
    () => ({
      tabs: () => openTabsRef.current,
      activeTabId: () => activeTabIdRef.current,
      setOpenTabs,
      setActiveTabId,
      setError,
      showOpening: (tabId, appName) => {
        setLoadingTabId(tabId);
        setLoadingFileName(appName);
      },
      hideOpening: (tabId) => setLoadingTabId((current) => (current === tabId ? null : current)),
      appsChanged: setApps,
      notify: (text, tabId) => setAppNotice({ text, tabId }),
      installOffline: beginOfflineInstall,
      installContainerOffline: beginContainerInstall,
      openInstead: (tabId, app) => openInsteadRef.current?.(tabId, app),
    }),
    [beginOfflineInstall, beginContainerInstall]
  );

  /** Open a bundle's bytes as a tab. Resolves with the app's name, or null if it did not open. */
  const processBundleData = useCallback(
    (request: OpenBundleRequest): Promise<string | null> => openBundle(bundleHost, request),
    [bundleHost]
  );
  /** Open the bytes read from a local archive or web app folder. */
  const handleOpenFile = useCallback(
    async (data: Uint8Array, fileName: string, isForeground: () => boolean) => {
      // Another app asked for: the address that did not open is not what the
      // error card's "Try again" asks for now (see urlOpen).
      setUrlOpen(null);
      await processBundleData({ data, fileName, isForeground });
    },
    [processBundleData]
  );

  /**
   * Open a bundle served from this site — the `?open=` entry point, and what a
   * demo card on the launcher clicks.
   */
  const openFromUrl = useCallback(
    (value: string | { handoffSearch: string }, isForeground: () => boolean = () => true, initialPage?: string, returnPath?: string | null): Promise<string | null> => {
      // Only an addressed launch needs to claim a staged file from IndexedDB.
      if (typeof value !== 'string') {
        return import('./lib/openHandoff')
          .then(({ openHandoff }) => openHandoff(value.handoffSearch))
          .then(bundle => processBundleData({ ...bundle, initialPage, isForeground, backTo: returnPath }))
          .catch((err: unknown) => {
            if (isForeground()) {
              setError(err instanceof Error ? err : new Error(String(err)));
              setActiveTabId(null);
            }
            return null;
          })
          .finally(() => setLoadingTabId(current => current === 'handoff' ? null : current));
      }

      let url: URL;
      try {
        url = resolveBundleUrl(value, window.location.origin);
      } catch (err) {
        // Nothing has been fetched and no tab exists yet, so a rejected value is
        // only ever the error card.
        if (isForeground()) {
          setError(err instanceof Error ? err : new Error(String(err)));
          setActiveTabId(null);
        }
        return Promise.resolve(null);
      }

      // A bundle from the directory is known by its slug; the placeholder tab
      // wears it until the manifest's own name arrives.
      // A slug can have several releases open. Only reuse a tab at the
      // requested revision, or compare the full address for other links.
      const directorySlug = directorySlugOf(url);
      const displayName = directorySlug ?? bundleNameFromUrl(url);
      const revision = directorySlug && tabLink({ directorySlug, bundleUrl: url.href });
      const loadedTab = openTabsRef.current.find(t => t.source && (directorySlug
        ? t.directorySlug === directorySlug && tabLink(t) === revision
        : t.bundleUrl === url.href));
      if (loadedTab) {
        if (isForeground()) setActiveTabId(loadedTab.id);
        return Promise.resolve(loadedTab.name);
      }

      // A load for this exact bundle is already running: join it. Without this,
      // a double-clicked demo card and StrictMode's doubled mount effect both
      // download the bundle twice and leave a placeholder nobody owns — the tab
      // bar ends up with the running app beside a tab loading forever. The
      // press is still the person's latest navigation, so the load it joins
      // takes it, and its tab is shown: Run, Home, then Run again on the same
      // app used to join the download and leave Home on screen, and the app
      // opened behind it.
      const joined = inFlightRef.current.get(url.href);
      if (joined) {
        joined.claim.isForeground = isForeground;
        if (isForeground()) {
          // And the card its failure shows offers this app again, as a press
          // that starts a download does: it kept the address of whatever was
          // asked for before, and "Try again" downloaded that one.
          setUrlOpen(joined.retry);
          if (openTabsRef.current.some((t) => t.id === joined.tabId)) {
            setError(null);
            activeTabIdRef.current = joined.tabId;
            setActiveTabId(joined.tabId);
          }
        }
        return joined.load;
      }

      // The same placeholder the /app/:name flow uses, so the download shows
      // up in the tab bar instead of leaving the window blank until it lands.
      // processBundleData adopts it once the real name is known.
      const skeletonTabId = randomUUID();
      const claim = { isForeground };
      const retry = { value, initialPage, backTo: returnPath };
      // Asked of whichever press now owns the load.
      const run = async (isForeground: () => boolean): Promise<string | null> => {
        if (isForeground()) setError(null);
        // What the error card's "Try again" asks for again, should this open
        // fail: the address as it was given. Forgotten once the app is open.
        if (isForeground()) setUrlOpen(retry);
        const placeholder: OpenTab = { id: skeletonTabId, name: displayName, source: '', directorySlug, backTo: returnPath };
        // In the list now, ahead of the draw, for the two that ask below whether
        // this tab is still open (here, after the download, and openBundle after
        // each of its steps). The list they read was the last draw's, so a
        // bundle that arrived before the next one (a small file from a near
        // server, or one answered from a cache) found its own tab missing, took
        // it for closed and was dropped without a word: the app sat at
        // "Opening…" for as long as the person waited. Measured in WebKit on a
        // first visit, 2026-11-13: 13 openings of 60 lost without this, none of
        // 60 with it (test/openBeforeDraw.test.tsx has the order of events).
        openTabsRef.current = [...openTabsRef.current, placeholder];
        setOpenTabs((prev) => [...prev, placeholder]);
        if (isForeground()) {
          activeTabIdRef.current = skeletonTabId;
          setActiveTabId(skeletonTabId);
        }

        // The placeholder is the download's lease. Closing the tab aborts it —
        // a large bundle used to keep downloading after its tab was gone, and
        // then open anyway, so the app the user had just dismissed appeared in
        // a new tab a few seconds later.
        const controller = new AbortController();
        loadAbortsRef.current.set(skeletonTabId, controller);

        let data: Uint8Array;
        // The slug the directory answered with, for one the address only spelt.
        let slug = directorySlug;
        // The app's hosted backend as the directory says it now: an address, `null` for none
        // (which the app's record then keeps none of), and nothing where it could not be asked.
        let hostedBackendUrl: string | null | undefined;
        // Whether a part of the app stays on that backend; nothing where it could not be asked.
        let withheld: boolean | undefined;
        try {
          // Resolve optional server-hosted ZIPP safe-sandbox backend metadata in parallel
          // for directory apps (respecting `?mode=local` for hybrid apps).
          const forceLocal =
            typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('mode') === 'local';
          const hostingPromise: Promise<{ backendUrl?: string | null; withheld?: boolean }> = directorySlug
            ? fetch(`/api/apps/${encodeURIComponent(directorySlug)}`, {
                signal: controller.signal,
                credentials: 'same-origin',
              })
                .then(async (res) => {
                  if (!res.ok) return {};
                  const json = (await res.json()) as {
                    app?: {
                      slug?: unknown;
                      hosting?: {
                        serverHosted?: boolean;
                        browserSupported?: boolean;
                        backendUrl?: string | null;
                        withholdBackend?: boolean;
                      };
                    };
                  };
                  const h = json?.app?.hosting;
                  const withheld = Boolean(h?.withholdBackend);
                  if (!h?.serverHosted || typeof h.backendUrl !== 'string' || !h.backendUrl) return { backendUrl: null, withheld };
                  if (forceLocal && h.browserSupported && !withheld) return { backendUrl: null, withheld };
                  // Not as it came: on this origin an app is pointed at its own hosted backend and
                  // at nothing else (lib/hostedBackend.ts). The slug is the directory's own word for
                  // the app, where the address may only have spelt it; the open asks again, of this
                  // and of an address a record kept.
                  return { backendUrl: usableBackendUrl(h.backendUrl, typeof json.app?.slug === 'string' ? json.app.slug : directorySlug), withheld };
                })
                .catch(() => ({}))
            : Promise.resolve({});

          // Named for the loading screen's progress only when this tab is the
          // one on screen: a tab restored in the background is not.
          const [fetched, hosting] = await Promise.all([
            fetchRemoteBundle(url, controller.signal, isForeground() ? displayName : undefined).catch(async error => {
              // Offline, a saved build with the same name or slug can be a
              // different release. A directory pin gives us its exact cache key.
              const hash = url.searchParams.get('sha256');
              if (controller.signal.aborted || !directorySlug || !hash || !/^[a-f0-9]{64}$/i.test(hash)) throw error;
              const cached = await getCachedAppByOrigin(hash.toLowerCase());
              if (cached?.directorySlug !== directorySlug) throw error;
              return { data: cached.bundleData, directorySlug };
            }),
            hostingPromise,
          ]);
          data = fetched.data;
          slug = fetched.directorySlug ?? directorySlug;
          hostedBackendUrl = hosting.backendUrl;
          withheld = hosting.withheld;
        } catch (err) {
          // An abort is the user closing the tab, not a failure to report.
          if (controller.signal.aborted) return null;
          console.error('[SoftN Web] Failed to fetch bundle:', err);
          if (isForeground()) setError(err instanceof Error ? err : new Error(String(err)));
          discardPlaceholder(skeletonTabId);
          return null;
        } finally {
          loadAbortsRef.current.delete(skeletonTabId);
        }

        // Closed while the bytes were on their way, or between the abort and
        // the fetch noticing: either way there is nothing left to open into.
        if (controller.signal.aborted || !openTabsRef.current.some((t) => t.id === skeletonTabId)) {
          return null;
        }

        // Whatever happens from here the placeholder is this function's to
        // account for: it is gone unless processBundleData reports that it
        // opened the bundle, in which case the tab it adopted is the running app.
        let opened: string | null = null;
        try {
          opened = await processBundleData({
            data,
            fileName: `${displayName}.softn`,
            initialPage,
            directorySlug: slug,
            backendUrl: hostedBackendUrl,
            withheld,
            placeholderId: skeletonTabId,
            backTo: returnPath,
            isForeground,
            // Someone else's app, from the directory or a link: the runtime's
            // editor does not change it (a first edit makes the person's copy).
            fromLink: true,
          });
          if (opened) {
            setOpenTabs((prev) => prev.map((t) => (t.id === skeletonTabId && t.source ? { ...t, bundleUrl: url.href } : t)));
            setUrlOpen((current) => (current?.value === value ? null : current));
          }
          // The run is counted when the app reports itself ready, not here:
          // see announceReady. Counting at this point said "the bundle
          // parsed", which is not the same as "the app ran".
          return opened;
        } catch (err) {
          // processBundleData reports its own failures, so anything thrown out
          // of it is a surprise — surfacing it here keeps the promise this
          // function returns resolved, which the ?open= caller relies on.
          console.error('[SoftN Web] Failed to open bundle:', err);
          if (isForeground()) setError(err instanceof Error ? err : new Error(String(err)));
          return null;
        } finally {
          if (opened === null) discardPlaceholder(skeletonTabId);
        }
      };

      // `load` is referenced inside its own initializer, which is safe because
      // the callback cannot run until the promise settles, long after binding.
      const load: Promise<string | null> = run(() => claim.isForeground()).finally(() => {
        // Only clear the entry if it is still this load's; a later request for
        // the same bundle owns the slot by then.
        if (inFlightRef.current.get(url.href)?.load === load) inFlightRef.current.delete(url.href);
      });
      inFlightRef.current.set(url.href, { load, tabId: skeletonTabId, claim, retry });
      return load;
    },
    [processBundleData, discardPlaceholder]
  );

  /**
   * One line on Home: something that went right, or something to do first.
   * The error card is for what went wrong, and it takes Home's place, so a
   * line here is what a request Home can answer itself gets.
   */
  const [notice, setNotice] = useState<HomeNotice | null>(null);
  const [toast, setToast] = useState<RuntimeToast | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastSeqRef = useRef(0);
  const lastRemovedRef = useRef<{ label: string; items: RemovedAppUndoItem[] } | null>(null);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback((text: string, options?: { canUndo?: boolean; durationMs?: number }) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    const id = ++toastSeqRef.current;
    setToast({ id, text, canUndo: options?.canUndo });
    const duration = options?.durationMs ?? (options?.canUndo ? 8000 : 4000);
    toastTimerRef.current = setTimeout(() => {
      toastTimerRef.current = null;
      setToast((current) => (current?.id === id ? null : current));
    }, duration);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Home keeps apps mounted. Restoring/deleting their storage while they are
  // running would leave stale in-memory records that can overwrite the change,
  // so the app is stopped first. Said on Home, beside the section it names,
  // with the way to stop it: this used to replace Home with an error card that
  // sent people looking for a "Running apps" section called "Running now".
  // Stopping and removing in one press is not offered: the stopped app's own
  // teardown can still be writing the records the removal deletes.
  const canChangeAppData = useCallback((app: CachedApp): boolean => {
    const running = findCachedAppTab(openTabsRef.current, app);
    if (!running) return true;
    setNotice({
      text: `“${app.name}” is still running. Stop it under Running now, then try again; its saved data is changed or removed only once it has stopped.`,
      warning: true,
      stop: { tabId: running.id, label: `Stop “${app.name}”` },
    });
    setActiveTabId(null);
    return false;
  }, []);

  /**
   * Carry one build's records into another, then open it.
   *
   * The runtime will not do this by itself — a digest is what keeps apps apart,
   * and nothing proves two bundles share an author — but the person who chose to
   * install the update can say so. The records are copied, not moved, so the
   * older build still has its own to go back to if the update turns out wrong.
   */
  const handleAdoptData = useCallback(
    async (from: CachedApp, to: CachedApp) => {
      if (!from.origin || !to.origin) return;
      if (!canChangeAppData(to)) return;
      // Into a build that holds nothing of its own, as Home offered it; what
      // it holds may have changed since Home was drawn (check both localStorage and container IDB/SQLite).
      const toHasIdb = await hasContainerIndexedDbData(to.origin);
      if (!holdsNothingOfItsOwn(to.origin) || toHasIdb) {
        setError(new Error(`Nothing was changed: v${to.version} now has data of its own, which bringing v${from.version}'s forward would replace.`));
        setActiveTabId(null);
        return;
      }
      // An update seeds its sample records as it opens, and those give way to
      // the person's: the copy keeps what the destination has, so it carried
      // nothing over a seeded collection. The older build's seed marks come
      // too, so the next open adds only seeds it never had, and none it had
      // and the person deleted.
      const seeded = hasStoredData(to.origin);
      if (seeded && !window.confirm(`Bring your data forward from v${from.version}? The sample records v${to.version} came with are replaced by it.`)) return;
      const say = `Bringing your data from v${from.version} to v${to.version}…`;
      setNotice({ text: say });
      const result = await bringDataForward(from, to);
      setNotice((now) => (now?.text === say ? null : now));
      if (!result.ok) {
        // Whole or not at all: the destination is as it was, and the user
        // stays where they can try again rather than being sent into an
        // update that carries some of their records and none of the rest.
        console.warn(`[SoftN Web] Could not copy stored data from v${from.version} to v${to.version}: ${result.error}`);
        setError(
          new Error(
            `Your data could not be brought forward from v${from.version} to v${to.version}: ${result.error ?? 'unknown error'} ` +
              `Nothing was changed: v${from.version} still has its data, and v${to.version} is as it was.`
          )
        );
        setActiveTabId(null);
        return;
      }
      debug(
        `[SoftN Web] Copied ${result.copied} of ${result.total} stored keys from "${from.name}" v${from.version} to v${to.version}${result.skipped ? ` (${result.skipped} already there)` : ''}.`
      );
      handleOpenCached(to);
    },
    // handleOpenCached is defined below; referenced lazily inside the callback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canChangeAppData]
  );

  /** Handle opening a cached app */
  const handleOpenCached = useCallback(
    (app: CachedApp) => {
      // A tab is found below only once its load has finished, so a second
      // press while the first is loading (a double click, Enter held down)
      // opened the app again: two copies over one database. The first load
      // stands. The press is still the person's latest navigation, so the
      // load it joins takes it: Alpha, Beta, then Alpha again used to leave
      // Beta in front, because the second press on Alpha claimed nothing.
      const opening = openingCachedRef.current.get(app.id);
      if (opening) {
        opening.isForeground = claimNavigation();
        return;
      }
      const isForeground = claimNavigation();
      // By identity, not by label. Two cached apps can legitimately share a
      // name — that is precisely what content-addressed identity allows, and
      // the launcher lists both — so matching on name meant clicking the second
      // card just re-focused the first one's tab. The user pressed a card for
      // one app and was shown a different app, with nothing to say so. Name is
      // kept only as a fallback for records cached before origins existed.
      const existingTab = findCachedAppTab(openTabsRef.current, app);
      if (existingTab) {
        setActiveTabId(existingTab.id);
        return;
      }
      // Another app asked for (see handleOpenFile).
      setUrlOpen(null);
      const load = { isForeground };
      openingCachedRef.current.set(app.id, load);
      void processBundleData({
        data: app.bundleData,
        fileName: `${app.name}.softn`,
        cachedAppId: app.id,
        directorySlug: app.directorySlug,
        ...(app.backendUrl ? { backendUrl: app.backendUrl } : {}),
        isForeground: () => load.isForeground(),
      }).finally(() => openingCachedRef.current.delete(app.id));
    },
    [processBundleData, claimNavigation]
  );

  /**
   * A build's records as a file. What is written is exactly what the build
   * has stored, named for it, so it can be kept, moved to another browser or
   * put back after an update turns out wrong.
   */
  const handleExportData = useCallback(async (app: CachedApp) => {
    const snapshot = await exportAppDataAsync(app);
    if (!snapshot) {
      setError(new Error('This build has no identity to export data for.'));
      setActiveTabId(null);
      return;
    }
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${app.name.replace(/[\\/:*?"<>|]+/g, '-')}-v${app.version}-data.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setNotice({ text: `Exported ${describeSnapshotCounts(snapshotCounts(snapshot))} of "${app.name}" v${app.version}.` });
  }, []);

  /**
   * Records from a file, into a build. The file is checked before anything
   * is touched, a file from a different build is confirmed first, and an
   * import that fails part way leaves the build's data exactly as it was.
   * There is no path here by which a bad file becomes an empty app.
   */
  const handleImportData = useCallback(async (app: CachedApp, file: File) => {
    if (!canChangeAppData(app)) return;
    let text: string;
    try {
      text = await file.text();
    } catch (err) {
      setError(new Error(`Nothing was imported: the file could not be read. ${err instanceof Error ? err.message : String(err)}`));
      setActiveTabId(null);
      return;
    }
    const read = readAppDataSnapshot(text);
    if (!read.ok) {
      setError(new Error(`Nothing was imported and "${app.name}" v${app.version} is as it was. ${read.error}`));
      setActiveTabId(null);
      return;
    }
    // Reading a file can take time; the app may have opened in the meantime.
    if (!canChangeAppData(app)) return;
    const held = describeSnapshotCounts(snapshotCounts(read.snapshot));
    let allowDifferentApp = false;
    if (read.snapshot.app.origin !== app.origin) {
      allowDifferentApp = window.confirm(
        `This file was exported from "${read.snapshot.app.name}" v${read.snapshot.app.version}, which is a different build from "${app.name}" v${app.version}. ` +
          `Import its ${held} anyway? The data v${app.version} has now will be replaced.`
      );
      if (!allowDifferentApp) return;
    } else if (await hasStoredDataAsync(app.origin)) {
      const replace = window.confirm(`Replace the data "${app.name}" v${app.version} has now with the ${held} in ${file.name}?`);
      if (!replace) return;
    }
    const result = await importAppDataAsync(read.snapshot, app, { allowDifferentApp });
    if (!result.ok) {
      setError(new Error(`Nothing was imported and "${app.name}" v${app.version} is as it was. ${result.error ?? ''}`));
      setActiveTabId(null);
      return;
    }
    // The import is whole, so what came in is what the file holds.
    setNotice({ text: `Imported ${held} into "${app.name}" v${app.version} from ${file.name}.` });
    setApps(await getCachedApps());
  }, [canChangeAppData]);

  /** Remove a single cached app immediately (no confirm modal) and keep it as the single Undo target. */
  const handleRemove = useCallback(async (id: string) => {
    const going = await getCachedApp(id);
    if (!going || !canChangeAppData(going)) return;
    lastRemovedRef.current = {
      label: `“${going.name}” v${going.version}`,
      items: [await removeWhole(going)],
    };
    const updatedApps = await getCachedApps();
    setApps(updatedApps);
    showToast(`Removed “${going.name}” v${going.version}.`, { canUndo: true });
  }, [canChangeAppData, showToast]);

  /** Restore whichever app (or remove-all batch) was removed most recently. */
  const handleUndoRemove = useCallback(async () => {
    const entry = lastRemovedRef.current;
    if (!entry || entry.items.length === 0) {
      dismissToast();
      return;
    }
    lastRemovedRef.current = null;
    for (const item of entry.items) {
      await restoreCachedApp(item.app);
      await restoreAppStorageBackup(item.storage);
      if (item.app.origin && item.edits) {
        await restoreEdits(item.app.origin, item.edits);
      }
    }
    const updatedApps = await getCachedApps();
    setApps(updatedApps);
    showToast(`Restored ${entry.label}.`, { canUndo: false, durationMs: 3500 });
  }, [dismissToast, showToast]);

  /**
   * Open a copy of an app in one of the editors, or on the publish page, in a
   * window of its own. Said where the press was: over the app in `tabId`, or on Home.
   */
  const openCopy = useCallback(async (file: () => Promise<Uint8Array>, name: string, to: ChangeWay | 'publish', credit: string | undefined, tabId?: string) => {
    const say = (text: string, link?: NoticeLink) => (tabId === undefined ? setNotice({ text, link, warning: true }) : setAppNotice({ text, link, tabId }));
    const page = { studio: 'Agent', builder: 'Builder', game: 'Game Studio', publish: 'the publish page' }[to];
    try {
      const result = await handOver(file, name, to, credit);
      if (result.kind === 'blocked') say(`Your browser kept ${page} from opening. The copy is ready.`, { href: result.url, label: `Open ${page}` });
      else if (result.kind === 'failed') say(`This browser has no room to hand the app over. Download it, and open the file in ${page}.`);
    } catch (problem) {
      say(problem instanceof Error ? problem.message : String(problem));
    }
  }, []);

  const copyTab = useCallback((tabId: string, to: ChangeWay | 'publish') => {
    const tab = openTabsRef.current.find((t) => t.id === tabId);
    if (tab?.appId) void openCopy(() => runningAppFile(tab), tab.name, to, creditOf(tab), tabId);
  }, [openCopy]);


  const copySaved = useCallback((app: CachedApp, to: ChangeWay) => {
    void openCopy(() => savedAppFile(app), app.name, to, creditOf(app));
  }, [openCopy]);

  /** Hand the running app's bundle back as a file, not a re-export of it. */
  const handleDownloadTab = useCallback(async (tabId: string) => {
    const tab = openTabsRef.current.find((t) => t.id === tabId);
    if (!tab || !tab.appId) return;
    try {
      const bytes = await runningAppFile(tab);
      const blob = new Blob([bytes as BlobPart], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(tab.directorySlug || tab.name).replace(/[\\/:*?"<>|]+/g, '-')}.softn`;
      document.body.appendChild(a);
      try { a.click(); } finally { a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10_000); }
    } catch (err) {
      setError(new Error(`Could not download the bundle: ${err instanceof Error ? err.message : String(err)}`));
    }
  }, []);

  /** Close a tab */
  const handleCloseTab = useCallback(
    (tabId: string, andGoHome = false) => {
      if (activeTabIdRef.current === tabId) claimNavigation();
      // Clean up page tracking
      delete tabPagesRef.current[tabId];

      // Stop a download this tab was waiting on. Without it the bytes kept
      // coming for a tab that no longer existed, and the app opened anyway.
      const pending = loadAbortsRef.current.get(tabId);
      if (pending) {
        pending.abort();
        loadAbortsRef.current.delete(tabId);
      }

      // An offline install this tab's open started stops with it. The next
      // open of the app starts its own, from whatever the cache holds by then.
      const installingFor = installAbortsRef.current.get(tabId);
      if (installingFor) {
        installingFor.abort();
        installAbortsRef.current.delete(tabId);
      }

      // Asset resolvers own blob URLs. A closed SoftN tab should release its
      // images and models now rather than retain every bundle until the browser
      // tab eventually closes.
      const closingTab = openTabsRef.current.find((tab) => tab.id === tabId);
      closingTab?.warmup?.abort();
      closingTab?.importResolver?.dispose();
      closingTab?.assetResolver?.dispose();
      // An open that was stopped is not one to offer again on some later
      // failure's card.
      if (closingTab && !closingTab.source) setUrlOpen(null);
      // The editor goes with the app it was open on, and so does a line about the app.
      setEditingTabId((current) => (current === tabId ? null : current));
      setAppNotice((current) => (current?.tabId === tabId ? null : current));

      setOpenTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === tabId);
        if (idx === -1) return prev;
        const next = prev.filter((t) => t.id !== tabId);
        // If we're closing the active tab, activate the nearest neighbor or
        // Home — or Home regardless, when Close was pressed over the app: the
        // person asked to stop what they were looking at, not to be handed
        // whatever else happened to be open.
        if (activeTabIdRef.current === tabId) {
          if (andGoHome || next.length === 0) {
            setActiveTabId(null);
          } else if (idx < next.length) {
            setActiveTabId(next[idx].id);
          } else {
            setActiveTabId(next[next.length - 1].id);
          }
        }
        return next;
      });
    },
    [claimNavigation]
  );

  /** Close every running app tab and return to Home. */
  const handleStopAll = useCallback(() => {
    const running = [...openTabsRef.current];
    if (running.length === 0) return;
    for (const tab of running) {
      handleCloseTab(tab.id, true);
    }
    setNotice(null);
    showToast(`Closed ${running.length} running app${running.length === 1 ? '' : 's'}.`, { durationMs: 3500 });
  }, [handleCloseTab, showToast]);

  /** Stop all running apps and remove every saved app (with single-step Undo). */
  const handleRemoveAll = useCallback(async () => {
    const running = [...openTabsRef.current];
    for (const tab of running) {
      handleCloseTab(tab.id, true);
    }
    if (running.length > 0) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const all = await getCachedApps();
    if (all.length === 0) {
      if (running.length > 0) {
        showToast(`Closed ${running.length} running app${running.length === 1 ? '' : 's'}.`, { durationMs: 3500 });
      }
      return;
    }
    const backups: RemovedAppUndoItem[] = [];
    for (const going of all) {
      backups.push(await removeWhole(going));
    }
    const label = all.length === 1 ? `“${all[0].name}” v${all[0].version}` : `${all.length} apps`;
    lastRemovedRef.current = { label, items: backups };
    setNotice(null);
    setApps(await getCachedApps());
    showToast(`Removed ${label}.`, { canUndo: true });
  }, [handleCloseTab, showToast]);

  /** Select a tab */
  const handleSelectTab = useCallback((id: string | null) => {
    claimNavigation();
    setActiveTabId(id);
    setError(null);
  }, [claimNavigation]);

  // ── Editing a running app (src/edit/) ─────────────────────────

  /** The tab the editor is open on. It is drawn while that tab is the one on screen. */
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  /** The app the developer panel is open on: one at a time. */
  const [toolsTabId, setToolsTabId] = useState<string | null>(null);
  /** The tab whose connections with other apps are shown. */
  const [connectionsTabId, setConnectionsTabId] = useState<string | null>(null);
  /**
   * The editor, fetched when it is first drawn. Made anew after a fetch that
   * failed: a lazy component remembers its failure for good, and asking for
   * the editor once the network is back has to fetch it again.
   */
  const [EditPane, setEditPane] = useState(lazyEditPane);
  const editorFailed = useCallback(() => {
    setEditingTabId(null);
    setEditPane(lazyEditPane);
    // Some browsers remember a file that failed to arrive for as long as the
    // page is open, so asking for it again may not be enough: said as it is.
    setAppNotice({ text: 'The editor could not be loaded just now, so it is put away. Your apps are running as they were. Choose Edit this app again when you are online; if it still does not open, reload this page.' });
  }, []);

  // Put away, the editor hands the keyboard back to what opened it:
  // "Change it" on the bar. Only when the keyboard was in the editor: a person who has put it elsewhere
  // keeps it there.
  const editingBeforeRef = useRef<string | null>(null);
  useEffect(() => {
    const before = editingBeforeRef.current;
    editingBeforeRef.current = editingTabId;
    if (before === null || editingTabId !== null) return;
    const focused = document.activeElement;
    if (focused && focused !== document.body && focused.isConnected) return;
    shellRef.current?.querySelector<HTMLElement>('.softn-frame-change')?.focus({ preventScroll: true });
  }, [editingTabId]);
  /** Whoever is listening for what an app answered to a newer version of itself: the editor, for its status line. */
  const appUpdateRef = useRef<Parameters<EditHost['onAppUpdate']>[0] | null>(null);
  /** The editor's say in being put away from the bar: false where it has a question waiting on the person. */
  const closeGuardRef = useRef<(() => boolean) | null>(null);
  /** The bar's menu: opens the editor on that tab, or puts away the one that is open on it, if the editor has nothing waiting. */
  const editingNowRef = useRef<string | null>(null);
  editingNowRef.current = editingTabId;
  const toggleEditor = useCallback((id: string) => {
    if (editingNowRef.current !== id) {
      setEditingTabId(id);
      return;
    }
    // Asked here, not inside the state's updater: the answer says something to the person.
    if (closeGuardRef.current && !closeGuardRef.current()) return;
    setEditingTabId(null);
  }, []);

  /**
   * What the editor is given of this component: the tab it edits, as it is
   * now; a way to write on that tab; and a way to open the app afresh from
   * the person's library, in the same tab, for a change the running app
   * cannot take (its manifest, what it asks permission for).
   */
  const editHost = useMemo<EditHost>(() => {
    const replace = (tabId: string, make: (tab: OpenTab) => OpenTab): void => {
      const change = (tabs: OpenTab[]) => tabs.map((t) => (t.id === tabId ? make(t) : t));
      // The tab as it now is, for whatever asks next, ahead of the draw.
      openTabsRef.current = change(openTabsRef.current);
      setOpenTabs(change);
    };
    return {
      tab: (tabId) => openTabsRef.current.find((t) => t.id === tabId),
      patch: (tabId, fields) => {
        // A tab that becomes the person's own copy of the app it showed, or
        // whose app they renamed, takes its new address in place of the old
        // one, not after it.
        if ('appId' in fields || 'name' in fields || 'addressName' in fields) replaceNextUrlRef.current = true;
        replace(tabId, (t) => ({ ...t, ...fields }));
      },
      reopen: async (tabId) => {
        const tab = openTabsRef.current.find((t) => t.id === tabId);
        const record = tab?.appId ? await getCachedAppByOrigin(tab.appId) : null;
        if (!tab || !record) return false;
        installAbortsRef.current.get(tabId)?.abort();
        installAbortsRef.current.delete(tabId);
        // What this open writes on the tabs is known here as it is written,
        // ahead of the draw: whoever asked for it reads the tab it opened
        // the moment it has, and not the empty one it replaced.
        const eager: OpenBundleHost = {
          ...bundleHost,
          setOpenTabs: (update) => {
            openTabsRef.current = typeof update === 'function' ? update(openTabsRef.current) : update;
            setOpenTabs(update);
          },
        };
        // The same tab, so the editor beside it stays beside it; and the same
        // app: the directory's still, or the link's (lib/reopenTab.ts).
        return reopenTab(eager, tab, record, {
          initialPage: tabPagesRef.current[tabId] ?? tab.initialPage,
          isForeground: () => activeTabIdRef.current === tabId,
        });
      },
      close: () => setEditingTabId(null),
      guardClose: (mayClose) => {
        closeGuardRef.current = mayClose;
        return () => {
          if (closeGuardRef.current === mayClose) closeGuardRef.current = null;
        };
      },
      libraryChanged: () => {
        void getCachedApps().then(setApps);
      },
      onAppUpdate: (listener) => {
        appUpdateRef.current = listener;
        return () => {
          if (appUpdateRef.current === listener) appUpdateRef.current = null;
        };
      },
    };
  }, [bundleHost]);

  /** File input change handler */
  const openLocalFile = useLocalBundleFile(handleOpenFile, setError, claimNavigation);
  const handleFileInputChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        await openLocalFile(file);
      } finally {
        // Always reset so same file can be re-selected
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    },
    [openLocalFile]
  );

  /** Tabs whose run has been counted, so a reload of the runtime inside one tab is not a second run. */
  const countedRunsRef = useRef(new Set<string>());

  /**
   * The app is up: its script loaded and its first page rendered. Two things
   * hear about it. An embedding page, if there is one, so it can stop
   * showing a spinner. And the directory the app came from, which counts the
   * run — here, on readiness, rather than when the bundle was fetched, so
   * that the number on the app's page means "ran" and not "was downloaded".
   * The site counts the press of Play separately, as a launch. A tab is
   * counted once: a permission grant reloads the runtime in place, and that
   * is the same run.
   *
   * An iframe's `load` event only says the runtime shell arrived; parsing the
   * bundle and starting the engine takes another moment, and a page that
   * announces "running" during that gap is lying to its reader. There is
   * nothing sensitive in the message, so it is not worth narrowing the target
   * origin to a list the runtime would then have to maintain.
   */
  const announceReady = useCallback(
    (tab: OpenTab) => {
      if (embedded && window.parent !== window) {
        window.parent.postMessage({ type: 'softn:app-ready', app: tab.name }, '*');
      }
      if (tab.directorySlug && !countedRunsRef.current.has(tab.id)) {
        countedRunsRef.current.add(tab.id);
        // Best effort: a directory that is down is not a reason the app is not running.
        void fetch(`/api/apps/${encodeURIComponent(tab.directorySlug)}/runs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ stage: 'open' }),
          keepalive: true,
        }).catch(() => {});
      }
    },
    [embedded]
  );

  /** Called by AppRunner when an app's currentPage changes */
  const handlePageChange = useCallback((tabId: string, page: string) => {
    tabPagesRef.current[tabId] = page;
    // Update URL (replace, not push — page changes don't create history entries)
    if (activeTabIdRef.current === tabId) {
      const tab = openTabsRef.current.find((t) => t.id === tabId);
      if (tab) {
        const url = entryUrl(buildAppUrl(tabAddress(tab), page), tabLink(tab), tab.backTo);
        if (currentUrl() !== url) {
          window.history.replaceState({}, '', url);
        }
      }
    }
  }, [entryUrl]);

  // ── URL Routing: Load app from URL on mount ───────────────────

  useEffect(() => {
    if (entryHandledRef.current) return;
    entryHandledRef.current = true;
    const isForeground = claimNavigation();

    if (urlInit.openValue) {
      // ?open= is a one-shot instruction: once it has been acted on the URL
      // becomes the ordinary /app/<address> form, with where it came from beside
      // it, and a value that was rejected does not sit in the address bar
      // reproducing the same error on every refresh.
      // Canonicalize from committed selection state, not this older request's
      // result: the user may have returned Home or selected another tab by now.
      // Whatever the open does, the URL becomes one a reload can act on: a
      // rejection here used to leave `urlReady` unset for the session.
      openFromUrl(urlInit.openValue, isForeground, undefined, backTo)
        .catch((err: unknown) => {
          if (isForeground()) setError(err instanceof Error ? err : new Error(String(err)));
        })
        .finally(() => setUrlReady(true));
      return;
    }

    if (urlInit.appName) {
      // Local imports reopen from their cached bytes. Directory apps still
      // refresh from the API, with the existing offline cache fallback.
      // Development checkouts can also resolve their bundled demo catalogue.
      if (urlTabId) discardPlaceholder(urlTabId);
      const wanted = urlInit.appName;
      const fromApi = (cached?: CachedApp | null): Promise<string | null> =>
        openFromUrl(`/api/apps/${encodeURIComponent(cached?.directorySlug || wanted)}/bundle.softn`, isForeground, urlInit.page || undefined, backTo);
      const fromCatalogue = async (): Promise<string | null> => {
        const demoUrl = await demoBundleUrlFor(wanted);
        return demoUrl ? openFromUrl(demoUrl, isForeground, urlInit.page || undefined, backTo) : null;
      };
      // A saved directory slug is authoritative. Display names can change,
      // contain spaces or collide with a bundled development example.
      const fromRemote = (cached?: CachedApp | null) => {
        // An app from a file is at no address of the directory: asked, it
        // would answer with whatever app has the slug that name spells.
        const savedOnly = savedOnlyName(wanted);
        if (savedOnly !== null && !cached) return Promise.reject(new Error(`“${savedOnly}” is not saved in this browser`));
        return cached?.directorySlug || !import.meta.env.DEV
          ? fromApi(cached)
          : fromCatalogue().then((opened) => opened ?? fromApi());
      };
      // An app opened by a link refreshes from it, as a directory app does from
      // the directory, with the same fallback to the saved copy. Whatever else
      // this browser has saved under that name is not what the link names.
      const pinned = isDirectorySlug(wanted) && urlInit.linkedFrom?.startsWith(`/api/apps/${encodeURIComponent(wanted)}/bundle.softn?`);
      const attempt = urlInit.linkedFrom !== null && (savedOnlyName(wanted) !== null || pinned)
        ? openFromUrl(urlInit.linkedFrom, isForeground, urlInit.page || undefined, backTo)
        : reopenBundle(
            () => getCachedAppByAddress(wanted),
            (cached) =>
              processBundleData({
                data: cached.bundleData,
                fileName: `${cached.name}.softn`,
                cachedAppId: cached.id,
                initialPage: urlInit.page || undefined,
                backTo,
                isForeground,
              }),
            fromRemote,
            // Unmarked and spelt as a slug, it is the directory's first: an app
            // from a file is at ~<name>, and an old bookmark of one still finds
            // it below, when the directory has no such app.
            isDirectorySlug(wanted),
          );
      attempt
        .then(async (appName) => {
          if (!appName && !pinned) {
            // If server fetch failed (e.g. offline), fall back to cached version:
            // the address's own app, or one a name in an old address still finds.
            const cachedApp = (await getCachedAppByAddress(wanted)) ?? (await getCachedAppByName(wanted));
            if (cachedApp) {
              const opened = await processBundleData({
                data: cachedApp.bundleData,
                fileName: `${cachedApp.name}.softn`,
                cachedAppId: cachedApp.id,
                initialPage: urlInit.page || undefined,
                backTo,
                directorySlug: cachedApp.directorySlug,
                isForeground,
              });
              // Open from the saved copy: the address has nothing left to try again.
              if (opened) setUrlOpen(null);
            }
          }
        })
        .catch((err: unknown) => {
          if (isForeground()) setError(err instanceof Error ? err : new Error(String(err)));
        })
        .finally(() => setUrlReady(true));
    } else {
      setUrlReady(true);
    }
  }, [processBundleData, openFromUrl, entryUrl, urlInit, urlTabId, discardPlaceholder, claimNavigation, backTo]);

  // ── URL Routing: Sync activeTabId → URL ──────────────────────

  useEffect(() => {
    if (!urlReady) return;
    if (skipNextUrlPushRef.current && !replaceNextUrlRef.current) {
      skipNextUrlPushRef.current = false;
      return;
    }

    let url = buildAppUrl(null);
    let linkedFrom: string | null = null;
    let returnPath = backTo;
    if (activeTabId) {
      const tab = openTabs.find((t) => t.id === activeTabId);
      if (tab) {
        const page = tabPagesRef.current[activeTabId] ?? tab.initialPage;
        url = buildAppUrl(tabAddress(tab), page);
        linkedFrom = tabLink(tab);
        returnPath = tab.backTo ?? null;
      }
    }

    const next = entryUrl(url, linkedFrom, returnPath);
    if (currentUrl() !== next) {
      if (replaceNextUrlRef.current) window.history.replaceState({}, '', next);
      else window.history.pushState({}, '', next);
    }
    replaceNextUrlRef.current = false;
    skipNextUrlPushRef.current = false;
  }, [activeTabId, openTabs, entryUrl, urlReady, backTo]);

  // ── URL Routing: Browser back/forward ────────────────────────

  useEffect(() => {
    const handlePopState = () => {
      claimNavigation();
      const { appName } = parseAppUrl();

      // The tab being looked at wins a tie. An app that is not open as a tab
      // is Home.
      const from = new URLSearchParams(window.location.search).get('from');
      const tab = appName ? findTabForAddress(openTabsRef.current, appName, activeTabIdRef.current, from) : undefined;
      const next = tab ? tab.id : null;

      // The address is already the browser's: the sync above is told not to
      // write it. Only when the selection changes, because only then does the
      // sync run: Back to a closed app while Home was showing left the flag
      // set, and the next app opened ran under the closed one's address.
      if (next === activeTabIdRef.current) return;
      skipNextUrlPushRef.current = true;
      setActiveTabId(next);
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [claimNavigation]);

  // Refresh cached apps when returning to Home
  useEffect(() => {
    if (activeTabId === null) {
      getCachedApps().then(setApps).catch(console.error);
    }
  }, [activeTabId]);

  // Keep keyboard focus somewhere real across Home and the running apps.
  //
  // Home and every tab stay mounted and are switched with display:none, and
  // the frame bar and its corner tab replace each other. So whatever was
  // pressed to get here — a card on Home, Home in the frame bar, Hide bar —
  // is hidden or gone by the next frame, and focus fell to <body>: a keyboard
  // user was at the top of the document, behind the app they had just opened.
  // Focus is moved only when it has been lost that way, never taken from
  // somewhere the person put it, and never on the first render.
  const failed = Boolean(error);
  const lastViewRef = useRef<{ tab: string | null; hidden: boolean; failed: boolean } | null>(null);
  useEffect(() => {
    const previous = lastViewRef.current;
    lastViewRef.current = { tab: activeTabId, hidden: chromeHidden, failed };
    if (!previous || (previous.tab === activeTabId && previous.hidden === chromeHidden && previous.failed === failed)) return;
    // The error card takes focus itself; its going away (Back to home, with
    // Home already selected) is a change of view like any other.
    if (failed) return;
    const focused = document.activeElement;
    const lost =
      !focused ||
      focused === document.body ||
      !focused.isConnected ||
      (focused instanceof HTMLElement && focused.getClientRects().length === 0);
    if (!lost) return;
    const shell = shellRef.current;
    if (!shell) return;
    let target: HTMLElement | null = null;
    if (activeTabId === null) {
      target = shell.querySelector<HTMLElement>('#softn-workspace');
      // Home kept the scroll it had when an app was opened over it, and what
      // is focused with preventScroll was then above the fold: focus somewhere
      // the person cannot see. Home opens at its top instead.
      if (homeRef.current) homeRef.current.scrollTop = 0;
    } else if (previous.tab === activeTabId && previous.hidden !== chromeHidden && previous.failed === failed &&
        !openTabsRef.current.find(tab => tab.id === activeTabId)?.gameStudio) {
      // The bar was folded or brought back: to whichever replaced it. Hide
      // bar, which undoes what was just done; on a phone it is in the menu.
      const hide = shell.querySelector<HTMLElement>('.softn-frame-bar [aria-label="Hide bar"]');
      target = chromeHidden
        ? shell.querySelector<HTMLElement>('.softn-chrome-peek')
        : hide && getComputedStyle(hide).display !== 'none' ? hide : shell.querySelector<HTMLElement>('.softn-frame-menu-btn');
    } else {
      // Games need focus back on their tab after folding the bar. Otherwise
      // the reveal button consumes Space and keeps WASD out of the game.
      target = Array.from(shell.querySelectorAll<HTMLElement>('[data-softn-tab]')).find((el) => el.dataset.softnTab === activeTabId) ?? null;
    }
    target?.focus({ preventScroll: true });
  }, [activeTabId, chromeHidden, failed]);

  const isHome = activeTabId === null;
  const activeTab = isHome ? null : openTabs.find((t) => t.id === activeTabId) ?? null;
  useEffect(() => {
    if (!activeTab?.gameStudio) return;
    const returnToGame = () => {
      const shell = shellRef.current;
      if (!shell || !shell.querySelector('.softn-frame-bar')?.contains(document.activeElement)) return;
      Array.from(shell.querySelectorAll<HTMLElement>('[data-softn-tab]'))
        .find(el => el.dataset.softnTab === activeTabId)?.focus({ preventScroll: true });
    };
    document.addEventListener('fullscreenchange', returnToGame);
    return () => document.removeEventListener('fullscreenchange', returnToGame);
  }, [activeTabId, activeTab?.gameStudio]);
  const editingTab = editingTabId === null ? null : openTabs.find((t) => t.id === editingTabId) ?? null;

  /**
   * Close in the bar over an app, and "Stop waiting" on one that is still
   * opening. Opened from an app's page on the site: the way back there.
   * Opened here: the runtime's home.
   */
  const closeAndLeave = useCallback(
    (tabId: string): void => {
      const returnPath = openTabsRef.current.find(tab => tab.id === tabId)?.backTo;
      handleCloseTab(tabId, true);
      if (returnPath) window.location.assign(returnPath);
    },
    [handleCloseTab]
  );

  /** Open a saved app in the place of a tab. */
  const openInstead = useCallback(
    (tabId: string, app: CachedApp) => {
      handleCloseTab(tabId);
      handleOpenCached(app);
    },
    [handleCloseTab, handleOpenCached]
  );
  openInsteadRef.current = openInstead;

  /**
   * Back from an update to the version whose data it went on with, which has kept that data as it
   * was. The two go together: this never opens an older version on what a newer one has made of
   * the person's data. What was saved in the update since stays with the update, on Home.
   */
  const goBack = useCallback(
    async (tabId: string) => {
      const tab = openTabsRef.current.find((one) => one.id === tabId);
      const all = await getCachedApps();
      const now = all.find((app) => app.origin && app.origin === tab?.appId);
      const before = wentOnFrom(all, now);
      if (!now?.continuedFrom || !before) {
        setAppNotice({ text: `Version ${tab?.earlier ?? ''} is no longer on this device.`, tabId });
        return;
      }
      const when = new Date(now.continuedFrom.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
      const data = (await hasStoredDataAsync(before.origin))
        ? `It opens with its own data, which version ${now.version} copied on ${when}.`
        : 'Its data has been removed from this device since, so it starts with none.';
      if (!window.confirm(`Go back to version ${before.version}? ${data} What you saved in version ${now.version} stays with it, on Home.`)) return;
      await noteVersion(now.id, { wentBackTo: before.origin });
      openInstead(tabId, before);
    },
    [openInstead]
  );

  /** What each tab's runner is handed of this component: the same functions on every drawing (TabRunner). */
  const runnerHost = useMemo<RunnerHost>(
    () => ({
      update: (tabId, result) => appUpdateRef.current?.(tabId, result),
      shownPage: (tab, path) => {
        if ((tab.shownPage ?? null) !== path) editHost.patch(tab.id, { shownPage: path ?? undefined });
      },
      pageChange: handlePageChange,
      ready: announceReady,
      cancelOpen: closeAndLeave,
      goBack: (tabId) => void goBack(tabId),
      closeTools: () => setToolsTabId(null),
      closeConnections: () => setConnectionsTabId(null),
    }),
    [editHost, handlePageChange, announceReady, closeAndLeave, goBack]
  );

  /**
   * A skip link's press: focus where it points, made focusable for the
   * purpose if it is a heading, and scrolled into view. The address is left
   * alone; a fragment there would be read as a route.
   */
  const skipTo = (selector: string) => (event: React.MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    const target = shellRef.current?.querySelector<HTMLElement>(selector);
    if (!target) return;
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.focus();
  };

  return (
    <DropZone onFile={openLocalFile} onError={setError}>
      {/* Hidden file input for the + button */}
      <input
        ref={fileInputRef}
        type="file"
        accept={LOCAL_APP_ACCEPT}
        onChange={handleFileInputChange}
        style={{ display: 'none' }}
        data-softn-host=""
      />

      <div
        ref={shellRef}
        className={`softn-shell${embedded ? ' softn-shell--embedded' : ''}${!isHome && chromeHidden ? ' softn-shell--bare' : ''}`}
      >
        {/* Home wears the same product bar as the site, Studio and Builder. A
            running app takes the whole window under the same slim frame bar
            the site draws over an app playing from its directory page, so an
            app looks the same wherever it was opened from; the bar folds to a
            corner tab when the app wants every pixel. Embedded in someone
            else's page, the app is the whole frame and the host has the bar. */}
        {/* Before the product bar, so the first Tab offers them: reaching the
            first "Run" in Explore apps took 25 presses, through the bar and
            every card of the library. */}
        {!embedded && isHome && !loadingTabId && !error && (
          <div className="softn-skip-links">
            <a className="softn-skip-link" href="#softn-workspace" onClick={skipTo('#softn-workspace')}>
              Skip to your apps
            </a>
            <a className="softn-skip-link" href="#softn-explore-title" onClick={skipTo('#softn-explore-title')}>
              Skip to Explore apps
            </a>
          </div>
        )}
        {!embedded && isHome && <ProductBar current="runtime" urls={productUrls} />}
        {!embedded && !isHome && activeTab && chromeHidden && (
          <button
            type="button"
            className="softn-chrome-peek"
            data-game={activeTab.gameStudio}
            // The runtime's own, drawn over the app's corner: an app that
            // listens on its window is not told of a press on it (core's
            // appHears refuses what is aimed at `data-softn-host`).
            data-softn-host=""
            onClick={() => setChromeHidden(false)}
            title="Show the bar"
            aria-label={`${activeTab.name}: show the bar`}
          >
            {!activeTab.gameStudio && <span>{activeTab.name}</span>}
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
        )}
        {!embedded && !isHome && activeTab && !chromeHidden && (
          <FrameBar
            tab={{ id: activeTab.id, name: activeTab.name, icon: activeTab.icon, directorySlug: activeTab.directorySlug }}
            onHome={() => handleSelectTab(null)}
            closeTitle={activeTab.backTo ? 'Stop the app and return to the page that opened it' : undefined}
            onClose={() => closeAndLeave(activeTab.id)}
            onHide={() => setChromeHidden(true)}
            fullscreenTarget={shellRef}
            // An app still opening has no file yet, and nothing is known of it.
            onDownload={activeTab.source ? handleDownloadTab : undefined}
            changeWays={activeTab.source ? changeWays(activeTab) : undefined}
            onChange={copyTab}
            goBack={activeTab.source && !activeTab.continueFrom && activeTab.earlier !== undefined ? { version: activeTab.earlier, run: (id) => void goBack(id) } : undefined}
            onPublish={activeTab.source ? (id) => copyTab(id, 'publish') : undefined}
            // The runtime's own editor, opened by the person from the bar and
            // by nothing else: no app, address or message opens it.
            onEdit={!activeTab.source || activeTab.webContainer || !wholeHere(activeTab) ? undefined : toggleEditor}
            editing={editingTabId === activeTab.id}
            onTools={activeTab.source ? (id) => setToolsTabId((now) => (now === id ? null : id)) : undefined}
            toolsOpen={toolsTabId === activeTab.id}
            onConnections={activeTab.source && !activeTab.continueFrom && activeTab.textFiles?.get('manifest.json')?.includes('"connections"') ? setConnectionsTabId : undefined}
            permissionSlotRef={setPermissionSlot}
          />
        )}

        {/* A line of the runtime's own over the app, when there is one to say. */}
        {!embedded && !isHome && appNotice && (appNotice.tabId === undefined || appNotice.tabId === activeTabId) && (
          <div className="softn-shell-notice softn-shell-notice--warning softn-shell-notice--over-app" role="status" data-softn-host="">
            <span className="softn-shell-notice-text">{appNotice.text}</span>
            {appNotice.link && <NoticeAction link={appNotice.link} onPress={() => setAppNotice(null)} />}
            <button type="button" className="softn-shell-notice-dismiss" onClick={() => setAppNotice(null)} aria-label="Dismiss">
              &times;
            </button>
          </div>
        )}

        {/* The app, and beside it the editor when it is open on the app on
            screen. The editor is a sibling of everything an app is drawn in:
            outside the app's box, which the app cannot paint out of. */}
        <div style={{ flex: 1, display: 'flex', minHeight: 0, position: 'relative' }}>
        {/* Content area below tab bar */}
        <div style={{ flex: 1, minWidth: 0, overflow: 'hidden', position: 'relative' }}>
          {/* Loading indicator (for non-URL opens that don't have skeleton tabs) */}
          {loadingTabId && (
            <div
              className="softn-shell-loading"
              role="status"
              data-softn-host=""
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                justifyContent: 'center',
                alignItems: 'center',
                flexDirection: 'column',
                gap: '1rem',
                background: 'var(--ink)',
                zIndex: 10,
              }}
            >
              <span className="softn-shell-spinner" aria-hidden="true" />
              <span style={{ color: 'var(--dim)', fontSize: '0.875rem', letterSpacing: '-0.01em' }}>Opening {loadingFileName}…</span>
            </div>
          )}

          {/* Error state: what went wrong, and what to do about it. */}
          {error && !loadingTabId && (
            <ErrorCard
              error={error}
              onHome={() => {
                claimNavigation();
                setError(null);
                setUrlOpen(null);
                setActiveTabId(null);
              }}
              onOpenFile={() => fileInputRef.current?.click()}
              // An app asked for by address that did not open can be asked
              // for again, and the page of this site that asked is the way
              // back. A failure of anything else (an import, a download of a
              // running app's bundle) has neither.
              onRetry={
                urlOpen
                  ? () => {
                      setError(null);
                      void openFromUrl(urlOpen.value, claimNavigation(), urlOpen.initialPage, urlOpen.backTo);
                    }
                  : undefined
              }
              backHref={urlOpen?.backTo ?? undefined}
            />
          )}

          {/* Home / Launcher */}
          <div
            ref={homeRef}
            style={{
              position: 'absolute',
              inset: 0,
              overflow: 'auto',
              display: isHome && !loadingTabId && !error ? 'block' : 'none',
            }}
          >
            {notice && (
              <div className={`softn-shell-notice${notice.warning ? ' softn-shell-notice--warning' : ''}`} role="status">
                <span className="softn-shell-notice-text">{notice.text}</span>
                {notice.link && <NoticeAction link={notice.link} onPress={() => setNotice(null)} />}
                {notice.stop && (
                  <button
                    type="button"
                    className="softn-shell-notice-action"
                    onClick={() => {
                      const stop = notice.stop!;
                      setNotice(null);
                      handleCloseTab(stop.tabId, true);
                    }}
                  >
                    {notice.stop.label}
                  </button>
                )}
                <button type="button" className="softn-shell-notice-dismiss" onClick={() => setNotice(null)} aria-label="Dismiss">
                  &times;
                </button>
              </div>
            )}
            <Launcher
              apps={apps}
              reading={!libraryRead}
              installing={installing}
              running={openTabs.map((t) => ({ id: t.id, name: displayNameFor(t, openTabs), icon: t.icon, gameStudio: t.gameStudio }))}
              onResume={(id) => handleSelectTab(id)}
              onStop={(id) => handleCloseTab(id, true)}
              onStopAll={handleStopAll}
              onOpenFile={openLocalFile}
              onOpenFolder={openLocalFile}
              onOpenCached={handleOpenCached}
              onChange={copySaved}
              onOpenUrl={(url) => { void openFromUrl(url, claimNavigation()); }}
              onRemove={handleRemove}
              onRemoveAll={() => { void handleRemoveAll(); }}
              onAdoptData={(from, to) => { void handleAdoptData(from, to); }}
              onExportData={handleExportData}
              onImportData={(app, file) => void handleImportData(app, file)}
            />
          </div>

          {/* All open app tabs — stay mounted, toggled via display */}
          <PermissionSlot.Provider value={permissionSlot}>
            {openTabs.map((tab) => (
              <TabRunner key={tab.id} tab={tab} active={activeTabId === tab.id && !error} tools={toolsTabId === tab.id} connections={connectionsTabId === tab.id} host={runnerHost} />
            ))}
          </PermissionSlot.Provider>
        </div>
        {/* Kept while its app is open, and drawn while that app is the one on
            screen: going Home and back does not lose what was being typed. */}
        {!embedded && editingTab && (
          // The editor's own code is fetched when it is first asked for, and
          // may not arrive. That is the editor's loss alone: it is put away
          // and the person is told, and every app goes on running.
          <EditorBoundary key={editingTab.id} onFail={editorFailed}>
            <React.Suspense fallback={null}>
              <EditPane key={editingTab.id} tabId={editingTab.id} tab={editingTab} host={editHost} shown={activeTabId === editingTab.id && !error} />
            </React.Suspense>
          </EditorBoundary>
        )}
        </div>
        {toast && (
          <div className="softn-toast" role="status" aria-live="polite" data-softn-host="">
            <span className="softn-toast-text">{toast.text}</span>
            {toast.canUndo && (
              <button
                type="button"
                className="softn-toast-undo"
                onClick={() => { void handleUndoRemove(); }}
              >
                Undo
              </button>
            )}
            <button
              type="button"
              className="softn-toast-dismiss"
              onClick={dismissToast}
              aria-label="Dismiss notification"
            >
              &times;
            </button>
          </div>
        )}
      </div>
    </DropZone>
  );
}

export default App;
