import React, { Component, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ErrorInfo } from 'react';
import type { AppAssetResolver, AppUpdateResult, ComposedBundleSource, EditMarks, LiveApp, PythonProject } from '@softn/core';
import { PermissionBar, type ConsentRequest } from '@softn/runtime-shell/PermissionBar';
import { requestedCapabilities } from '@softn/runtime-shell/consent';
import { DatabaseNotice, useDatabaseSaves, type DatabaseAccess } from '@softn/runtime-shell/DatabaseNotice';
import { WebContainerView } from '@softn/runtime-shell/WebContainerView';
import type { ContainerDiagnostics, SoftNContainerHandle } from '@softn/container';
import { AppLog } from '@softn/runtime-shell/appLog';
import { createUiBackendBridge, hasEmbeddedBackend } from '@softn/runtime-shell/uiBackendBridge';
import { LoadProgress } from '@softn/runtime-shell/LoadProgress';
import { graphicsProblem } from '@softn/runtime-shell/failure';
import { containerStoragePrefix, handKeysToContainer } from '../lib/appCacheStorage';
import { buildRunnerInitialState, savedSyncRoomKey } from '../lib/runnerState';
import { whileRunning } from '../lib/runningApps';
import { useConnections } from '../connections/useConnections';
import { getLoadedUiAppSurface, preloadUiAppSurface, type LoadedUiAppSurface } from '../lib/uiSurfaceLoader';
import { SlowOpen } from './SlowOpen';
import './AppRunner.css';

const AgentPlayer = React.lazy(() => import('./AgentPlayer'));
const DeveloperPanel = React.lazy(() => import('@softn/runtime-shell/DeveloperPanel'));

interface AppRunnerProps {
  agentOffer?: import('../lib/openBundle').OpenTab['agentOffer'];
  bundleVersion?: string;
  /** The shell's id for this tab, so the shell can move focus into it. */
  tabId?: string;
  source: string;
  /** Shown to the user. Chosen by the bundle, so never used to identify it. */
  appName: string;
  /**
   * The app's identity — a digest of its bundle — which is what its database
   * and its permission grants belong to. This used to be appName, so any
   * bundle could name itself after another and be handed that app's data.
   */
  appId?: string;
  active: boolean;
  initialPage?: string;
  permissions?: import('@softn/core').AppPermissions;
  importResolver?: (path: string) => Promise<string | null>;
  /** Provides the `asset()` the templates call; without it every image is missing. */
  assetResolver?: AppAssetResolver;
  logicBasePath?: string;
  preIncludedLogicPaths?: string[];
  /** The app's Python project, when its logic is Python; without it a Python app runs no logic. */
  python?: PythonProject;
  /** The bundle's text files, for a link to another of its pages; without them a link leaves the app. */
  textFiles?: ReadonlyMap<string, string>;
  /** Where its page does not parse, from the composer: the bar over it names the file and line. */
  parseProblem?: string;
  /** The manifest's `config.execution`, forwarded to the renderer. */
  executionPreference?: 'worker' | 'main';
  /**
   * The manifest's `config.theme.mode`, as the bundle has it. "light" and
   * "dark" win over softn.com's own theme and the visitor's device; the rule
   * is @softn/components' (theme/app-theme.ts).
   */
  themeMode?: unknown;
  permissionConfig?: import('@softn/core').PermissionConfig;
  /**
   * The bundle declared capabilities the user has not answered yet, so
   * `permissionConfig` above is the withheld one and this raises the bar that
   * offers the real one. Absent once a grant exists.
   */
  consent?: ConsentRequest;
  onPageChange?: (page: string) => void;
  /** Fires once the document has parsed and the app is on screen rather than its spinner. */
  onReady?: () => void;
  /** Stop an open that is still waiting for its bundle: the button a long wait is given. */
  onCancelOpen?: () => void;
  serverUrl?: string;
  serverToken?: string;
  serverCollections?: string[];
  /** The app's storage endpoint in the directory it was opened from, if any. */
  storageEndpoint?: string;
  /**
   * The running app as something to hand a newer version of (core's
   * `createLiveApp`): `live.update(revision)` changes the open app where it
   * stands and answers what happened. The tab's own `source` is what it
   * starts with. See lib/liveUpdate.ts for making a revision from a
   * bundle's files.
   */
  live?: LiveApp;
  /** What became of a newer version, or of a change to what the app is allowed. */
  onUpdate?: (result: AppUpdateResult) => void;
  /**
   * Set while the runtime's editor is open on this app (src/edit/): the
   * renderer notes in it which node drew each element. Nothing of it is on
   * the page.
   */
  editMarks?: EditMarks;
  /** Told which other page of the bundle a link has put on screen, or null for its main page. */
  onShownPage?: (path: string | null) => void;
  /** True when the tab is a SoftN v2 Web App Container (`@softn/container`). */
  webContainer?: boolean;
  /** Raw `.softn`/`.zip` archive bytes for `WebContainerView`. */
  bundleData?: Uint8Array;
  /** True when the app's files are not its bundle's: the person changed it in the runtime's editor (OpenTab.edited). */
  edited?: boolean;
  /** Optional hosted ZIPP safe-sandbox backend URL for server-hosted container apps. */
  backendUrl?: string;
  /** The version whose data this one went on with, and going back to it: offered where this one fails. */
  earlier?: string;
  onGoBack?: () => void;
  /** Closes the developer panel. Given while it is open. */
  onCloseTools?: () => void;
  /** Set while the list of the apps it uses, and that use it, is open. */
  onCloseConnections?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * The box an app renders into: everything below the permission bar. See the
 * comment where it is used for why it contains the app's paint. All of the tab
 * and then shrunk for the bar: with a basis of `auto` the browser lays a tall
 * app out twice at each change in it, once to learn its height.
 */
const APP_BOX_STYLE: React.CSSProperties = {
  position: 'relative',
  flex: '1 1 100%',
  minHeight: 0,
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
  contain: 'paint',
  isolation: 'isolate',
};

/** What a run that has kept nothing for the permission bar's answer says of it. */
const NOTHING_WAITING: { waiting: string[]; restartOnAllow: boolean } = { waiting: [], restartOnAllow: false };

/** The loading screens' download panel, in their quieter text colour. */
const LOAD_PROGRESS_STYLE: React.CSSProperties = { color: 'var(--dim)', width: 'min(320px, 80%)' };

const ERROR_ICON = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="10" />
    <line x1="12" y1="8" x2="12" y2="12" />
    <line x1="12" y1="16" x2="12.01" y2="16" />
  </svg>
);

/** What a running app's failure looks like, from either the boundary or the renderer. */
function RunnerErrorCard({ title, hint, detail, action }: { title: string; hint: string; detail?: string; action?: React.ReactNode }): React.ReactElement {
  return (
    <div className="softn-runner-error-card">
      <div className="softn-runner-error-head">
        <div className="softn-runner-error-icon">{ERROR_ICON}</div>
        <h2 className="softn-runner-error-title">{title}</h2>
      </div>
      <p className="softn-runner-error-hint">{hint}</p>
      {detail && <p className="softn-runner-error-detail">{detail}</p>}
      {action}
    </div>
  );
}

/** Error boundary for the SoftN renderer */
class RunnerErrorBoundary extends Component<
  { children: React.ReactNode; goBack?: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[SoftN Web] Render error:', error, info);
  }

  render(): React.ReactNode {
    if (this.state.error) {
      return (
        <>
          <div className="softn-runner-error-wrap" role="alert" data-softn-host="">
            <RunnerErrorCard
              title="This app stopped working"
              hint="Something in the app failed while it was running. Try again; if it keeps happening, close it from the bar above and open it again, or tell its author."
              detail={this.state.error.message}
              action={
                <>
                  <button type="button" className="softn-runner-retry-btn" onClick={() => this.setState({ error: null })}>
                    Try again
                  </button>
                  {this.props.goBack}
                </>
              }
            />
          </div>
        </>
      );
    }
    return this.props.children;
  }
}

export function AppRunner({ tabId, source, appName, appId, active, initialPage, permissions, importResolver, assetResolver, logicBasePath, preIncludedLogicPaths, python, textFiles, parseProblem, executionPreference, themeMode, permissionConfig, consent, onPageChange, onReady, onCancelOpen, serverUrl, serverToken, serverCollections, storageEndpoint, live, onUpdate, editMarks, onShownPage, webContainer, bundleData, edited, backendUrl, agentOffer, bundleVersion, earlier, onGoBack, onCloseTools, onCloseConnections }: AppRunnerProps): React.ReactElement {
  const [barHeight, setBarHeight] = useState(0);
  // What the app is waiting on the permission bar for, and whether allowing
  // will start it again, as its renderer says: the bar says both before it
  // is answered.
  const [consentStatus, setConsentStatus] = useState<{ waiting: string[]; restartOnAllow: boolean }>(NOTHING_WAITING);
  // Another page of the bundle, after a link to it (`<a href="about.html">`):
  // the app composed with that page as its main one and run afresh, with its
  // records as they were. Without this a link was an address the host page has
  // no such file at, and the person left the app, here and on a directory's
  // play page. The tab is this runner's alone, so nothing goes in the history.
  const [uiSurface, setUiSurface] = useState<LoadedUiAppSurface | null>(() =>
    webContainer ? null : getLoadedUiAppSurface()
  );
  const [uiSurfaceError, setUiSurfaceError] = useState<string | null>(null);
  const [uiSurfaceRetry, setUiSurfaceRetry] = useState(0);
  useEffect(() => {
    if (webContainer || !source || uiSurface) return;
    let activeLoad = true;
    setUiSurfaceError(null);
    void preloadUiAppSurface()
      .then((loaded) => {
        if (activeLoad) setUiSurface(loaded);
      })
      .catch((err) => {
        if (activeLoad) {
          setUiSurfaceError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      activeLoad = false;
    };
  }, [webContainer, source, uiSurface, uiSurfaceRetry]);
  const [page, setPage] = useState<{ path: string; composed: ComposedBundleSource } | null>(null);
  const followLink = useCallback(
    (href: string): boolean => {
      if (!textFiles || !uiSurface) return false;
      const main = uiSurface.mainPage(textFiles);
      if (main === null) return false;
      const from = page?.path ?? main;
      const path = uiSurface.bundlePageAt(textFiles, from, href);
      if (path === null) return false;
      if (path === from) return true;
      if (path === main) {
        setPage(null);
        return true;
      }
      try {
        setPage({ path, composed: uiSurface.composePage(textFiles, path) });
      } catch (problem) {
        console.warn(`[SoftN] ${path} cannot be shown:`, problem instanceof Error ? problem.message : problem);
        return false;
      }
      return true;
    },
    [page, textFiles, uiSurface]
  );
  // The files changed under a page a link put on screen (the runtime's editor
  // hands the tab a newer set): that page is composed from them again, and
  // the renderer takes it as a newer version of what it is showing. A set
  // the page cannot be composed from leaves the last one that could.
  const pageRef = useRef(page);
  pageRef.current = page;
  const composedFrom = useRef(textFiles);
  useEffect(() => {
    const showing = pageRef.current;
    if (composedFrom.current === textFiles) return;
    composedFrom.current = textFiles;
    if (!showing || !textFiles || !uiSurface) return;
    try {
      const composed = uiSurface.composePage(textFiles, showing.path);
      setPage((current) => (current && current.path === showing.path ? { path: current.path, composed } : current));
    } catch (problem) {
      console.warn(`[SoftN] ${showing.path} cannot be shown as changed:`, problem instanceof Error ? problem.message : problem);
    }
  }, [textFiles, uiSurface]);
  // An app opened afresh in this tab (the runtime's editor does that for a
  // change the running app cannot take) opens at its main page, like any
  // open: the page a link had put on screen was the run before's.
  useEffect(() => {
    if (!source) setPage(null);
  }, [source]);
  // And what the app was waiting on the bar for was that run's too, and so is
  // the word of a page a link opened (a run of its own, below): a new run has
  // kept nothing, and says so only once it keeps something. Held over, the bar
  // went on saying the app was waiting, and after Allow the app's own backend
  // went on refusing it as "withheld until permissions are approved". Before
  // the new run's own effects, which are where it speaks.
  const [restarts, setRestarts] = useState(0);
  const rendererKey = `${appId ?? appName}\n${page?.path ?? ''}\n${restarts}`;
  const emptied = !source;
  useLayoutEffect(() => {
    setConsentStatus(NOTHING_WAITING);
  }, [rendererKey, emptied]);
  const shownPath = page?.path ?? null;
  const onShownPageRef = useRef(onShownPage);
  onShownPageRef.current = onShownPage;
  useEffect(() => {
    onShownPageRef.current?.(shownPath);
  }, [shownPath]);
  const shown = page?.composed ?? { source, logicBasePath, preIncludedLogicPaths, python, parseProblem };
  // The name of the box this app is drawn in, for the provider to write a
  // declared side on. Every open app stays mounted in the one document, and
  // a provider with no box writes on the document, where the last app opened
  // would decide the tokens of all of them. The tab's id where the shell
  // gave one; an id of its own for a runner mounted outside the shell.
  const ownBox = useId().replace(/[^A-Za-z0-9_-]/g, '');
  const themeBox = tabId && /^[A-Za-z0-9_-]{1,64}$/.test(tabId) ? tabId : `app-${ownBox}`;
  const hostRef = useRef<HTMLDivElement>(null);
  // Stable, or the bar's ResizeObserver effect tears down and re-observes on
  // every render of this tab.
  const handleBarHeight = useCallback((px: number) => setBarHeight(px), []);
  // After Allow the bar puts focus back into the app — where it was, or on
  // this host — rather than leaving a keyboard user on <body>; see
  // PermissionBar's appRootRef.
  // Measured height is only meaningful while the bar exists. PermissionBar's
  // ResizeObserver effect reports 0 when it collapses but not when it
  // unmounts, so on Allow the last measurement stuck and the app kept a 46px
  // strip of nothing reserved above it for the rest of the session.
  const consentBarHeight = consent ? barHeight : 0;

  // The storage notice takes room above the app as that bar does, and only
  // while there is something to say: the box around it is always there, and
  // holds nothing on an app that is saving.
  const noticeRef = useRef<HTMLDivElement>(null);
  const [noticeHeight, setNoticeHeight] = useState(0);
  const running = Boolean(source);
  useEffect(() => {
    const element = noticeRef.current;
    if (!running || !element) return;
    const measure = () => setNoticeHeight(element.offsetHeight);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [running]);
  const barsHeight = consentBarHeight + noticeHeight;

  // The identity the renderer runs this app under: its database, its grants,
  // and the key its sync room is saved under all belong to it.
  const runtimeAppId = appId ?? appName;

  // The state the app *starts* from: the page it was opened at and the room
  // it was last in. Only that — see runnerState.ts for why the room is seeded
  // without a connection flag: nothing here reconnects it, so a flag would
  // describe a connection nothing is attempting, and nothing would clear it.
  //
  // Deliberately not rebuilt on the consent grant: the renderer keeps its own
  // componentState across the reload, and a fresh object here would re-seed
  // currentPage and throw the user back to the page they arrived on.
  // What a web container is mounted from and what it has been granted: the same object for
  // the same app and the same answer. A new one each render started the container again
  // whenever the tab re-rendered, and told it of its grants on every render.
  const containerSource = useMemo(() => (webContainer ? (bundleData ?? Object.fromEntries(textFiles ?? [])) : null), [webContainer, bundleData, textFiles]);
  // Before the container starts and reads its keys, which it does in an effect of its own.
  useLayoutEffect(() => {
    if (webContainer) handKeysToContainer(runtimeAppId);
  }, [webContainer, runtimeAppId]);
  const containerGrants = useMemo(() => (consent ? [] : requestedCapabilities(permissionConfig ?? { permissions: {} })), [consent, permissionConfig]);

  // Embedded sandboxed backend bridge for classic `.ui` apps that declare `manifest.backend` + SQLite.
  const manifest = useMemo(() => {
    const raw = textFiles?.get('manifest.json');
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }, [textFiles]);
  const uiManifest = webContainer ? null : manifest;

  const consentPendingRef = useRef(false);
  consentPendingRef.current = Boolean(consent) || consentStatus.waiting.length > 0;

  // Whether the app's files are still its bundle's. A change made while it is open replaces the
  // tab's files, and `edited` follows only once it is kept, which it may not be.
  const openedWith = useRef({ bundleData, textFiles });
  if (openedWith.current.bundleData !== bundleData) openedWith.current = { bundleData, textFiles };
  const changed = edited === true || openedWith.current.textFiles !== textFiles;

  // What that backend saves in its databases, and the notice when that fails. (A web container's view has its own.)
  const { heard, forget, unsaved, slow } = useDatabaseSaves();
  const [databases, setDatabases] = useState<DatabaseAccess | null>(null);
  const [backendRun, setBackendRun] = useState(0);
  const [backendFailure, setBackendFailure] = useState('');
  const container = useRef<SoftNContainerHandle | null>(null);
  // For the developer panel: what the app printed, and what can be seen of it.
  const [log] = useState(() => new AppLog());
  const onConsole = useCallback((level: 'log' | 'info' | 'warn' | 'error', text: string) => {
    log.add(level, { text });
    // eslint-disable-next-line no-console -- the app's own printing, at the level it printed at
    console[level]('[SoftN app]', text);
  }, [log]);
  const [containerLook, setContainerLook] = useState<ContainerDiagnostics | null>(null);
  const onContainer = useCallback((handle: SoftNContainerHandle | null) => {
    container.current = handle;
    setContainerLook(handle?.diagnostics ?? null);
  }, []);
  const uiBackendBridge = useMemo(() => {
    if (webContainer || !hasEmbeddedBackend(uiManifest)) return null;
    return createUiBackendBridge({
      appId: runtimeAppId,
      storagePrefix: containerStoragePrefix(runtimeAppId),
      manifest: uiManifest,
      // Avoid synchronously cloning the entire textFiles map on mount when bundleBytes is available;
      // LocalBackendTransport extracts text/binary entries lazily on the first backend request.
      textFiles: bundleData ? undefined : (textFiles ? Object.fromEntries(textFiles) : undefined),
      // The backend runs what the app is now: the bundle as the person would save it, its other files with it.
      bundleBytes:
        bundleData && textFiles && changed
          ? async () => (await import('../edit/bundle')).bundleWith(bundleData, textFiles)
          : bundleData,
      persistStorage: true,
      isConsentPending: () => consentPendingRef.current,
      onConsole,
      onPersistenceChange: heard,
      onDatabases: (started) => {
        setDatabases(started);
        // It started at a later request, after one it did not start for.
        if (started) setBackendFailure('');
      },
      onStartFailed: setBackendFailure,
    });
    // `backendRun`: the person had the app start again, on what is saved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [webContainer, uiManifest, runtimeAppId, textFiles, bundleData, changed, heard, onConsole, backendRun]);

  useEffect(() => {
    uiBackendBridge?.activate();
    return () => {
      uiBackendBridge?.dispose();
      forget();
      setBackendFailure('');
    };
  }, [uiBackendBridge, forget]);

  // Whoever copies what this app keeps has it saved first (lib/carryData).
  const saveNow = useRef<() => Promise<unknown>>(async () => {});
  saveNow.current = async () => {
    await (webContainer ? container.current?.saveNow() : databases?.saveAll?.());
  };
  useEffect(() => whileRunning(runtimeAppId, () => saveNow.current()), [runtimeAppId]);

  const { backendCall, dialog: connectionDialog, ready: mayStart } = useConnections({
    app: runtimeAppId, appName, manifest,
    online: requestedCapabilities(permissionConfig ?? { permissions: {} }).includes('net'),
    listOpen: onCloseConnections !== undefined, onCloseList: () => onCloseConnections?.(),
    running: () => ({
      name: appName, pending: consentPendingRef.current, save: () => saveNow.current(),
      ...(webContainer ? { backend: container.current?.backendTransport } : { bridge: uiBackendBridge ?? null }),
    }),
  });

  // An update that went wrong is one the person can go back from: the version before it is here
  // still, with the data as it was.
  const goBack = earlier !== undefined && onGoBack ? (
    <button type="button" className="softn-runner-retry-btn" onClick={onGoBack}>
      Go back to version {earlier}
    </button>
  ) : undefined;
  const goBackHint = goBack ? ` Version ${earlier} is still on this device, with your data as it was before the update.` : '';

  const [hostSiteTheme, setHostSiteTheme] = useState<'light' | 'dark' | 'auto'>(() => {
    if (typeof document === 'undefined') return 'auto';
    const dt = document.documentElement.getAttribute('data-theme');
    return dt === 'light' || dt === 'dark' ? dt : 'auto';
  });
  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    const read = () => {
      const dt = document.documentElement.getAttribute('data-theme');
      setHostSiteTheme(dt === 'light' || dt === 'dark' ? dt : 'auto');
    };
    read();
    const obs = new MutationObserver(read);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => obs.disconnect();
  }, []);

  const initialState = useMemo(() => {
    let savedRoom: string | null = null;
    try {
      savedRoom = localStorage.getItem(savedSyncRoomKey(runtimeAppId));
    } catch {
      // localStorage may be unavailable (privacy mode / sandboxed context)
    }
    return buildRunnerInitialState({ initialPage, savedRoom });
  }, [initialPage, runtimeAppId]);

  const [graphicsFailure, setGraphicsFailure] = useState<{ bytes?: Uint8Array; why: string }>();

  // Skeleton tab (source not yet loaded, or its data in use for a moment) — show loading inside the tab
  if (!source || !mayStart) {
    return (
      <div
        data-softn-tab={tabId}
        tabIndex={-1}
        style={{
          position: 'absolute',
          inset: 0,
          overflow: 'hidden',
          display: active ? 'flex' : 'none',
          flexDirection: 'column',
          outline: 'none',
        }}
      >
        <div
          className="softn-runner-loading"
          style={{
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            height: '100%',
            flexDirection: 'column',
            gap: '1rem',
            background: 'var(--ink)',
          }}
        >
          <span className="softn-shell-spinner" aria-hidden="true" />
          <span style={{ color: 'var(--dim)', fontSize: '0.875rem', letterSpacing: '-0.01em' }} role="status">
            Opening {appName}…
          </span>
          {/* What is downloading once the wait has gone on: the bundle,
              then the engine and the first screen's components. */}
          <div style={LOAD_PROGRESS_STYLE}>
            <LoadProgress />
          </div>
          {/* And, when it has gone on long enough to wonder, that it is
              still waiting and how to stop. Only where this tab is the one
              on screen: every tab stays mounted. */}
          {active && <SlowOpen onCancel={onCancelOpen} />}
        </div>
      </div>
    );
  }

  const startingScreen = (withLoadProgress: boolean) => (
    <div
      className="softn-runner-loading"
      style={{
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        height: '100%',
        minHeight: '300px',
        flexDirection: 'column',
        gap: '1rem',
        background: 'var(--ink)',
      }}
    >
      <span className="softn-shell-spinner" aria-hidden="true" />
      <span style={{ color: 'var(--dim)', fontSize: '0.875rem', letterSpacing: '-0.01em' }} role="status">
        Starting {appName}…
      </span>
      {withLoadProgress && (
        <div style={LOAD_PROGRESS_STYLE}>
          <LoadProgress />
        </div>
      )}
    </div>
  );

  const normalPlayer = (
      <div className="softn-runner-app" style={APP_BOX_STYLE} data-softn-theme-box={themeBox}>
        <RunnerErrorBoundary goBack={goBack}>
          {webContainer && containerSource && (bundleData || textFiles) ? (
            <WebContainerView
              source={containerSource}
              // openBundle hashes these exact archive bytes before opening
              // the tab. An unpacked file map or insecure ID needs its own hash.
              precomputedDigest={bundleData && appId && /^[a-f0-9]{64}$/.test(appId) ? appId : undefined}
              appId={runtimeAppId}
              // With the build's other data, so Home counts it, Remove clears it and an
              // update can bring it forward (lib/appCacheStorage.ts).
              storagePrefix={containerStoragePrefix(runtimeAppId)}
              backendUrl={backendUrl}
              backendCall={backendCall}
              initialPage={initialPage}
              declaredPermissions={consent?.config ?? permissionConfig}
              grantedCapabilities={containerGrants}
              extensionRuntime={{
                onRequestExperimental: async (id, signal) =>
                  id === 'zipp-ios' && (await import('./experimentalIos')).confirmIos(appName, signal),
              }}
              // A tab behind another draws no frames and runs no timers until it is in front.
              active={active}
              theme={themeMode === 'dark' || themeMode === 'light' ? themeMode : hostSiteTheme}
              onConsole={agentOffer ? (level, text) => {
                const why = level === 'error' && graphicsProblem(text);
                if (why) setGraphicsFailure({ bytes: bundleData, why });
                onConsole(level, text);
              } : onConsole}
              onReady={onReady}
              onHandle={onContainer}
              loading={(status) => {
                const pct = typeof status?.percent === 'number' ? Math.max(4, Math.min(100, status.percent)) : 8;
                return (
                  <div className="softn-runner-loading softn-runner-boot">
                    <span className="softn-shell-spinner" aria-hidden="true" />
                    <span role="status">{status?.message || `Starting ${appName}…`}</span>
                    <div>
                      <div role="progressbar" aria-label="Loading app" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                        <div style={{ width: `${pct}%` }} />
                      </div>
                      <div className="softn-runner-boot-detail">
                        <span>{status?.detail || appName}</span>
                        {pct}%
                      </div>
                    </div>
                  </div>
                );
              }}
              error={(err) => (
                <div className="softn-runner-error-wrap" role="alert">
                  <RunnerErrorCard
                    title="This app couldn’t start"
                    hint={`This web app could not be opened or did not start. The reason is below.${goBackHint}`}
                    detail={err.message}
                    action={goBack}
                  />
                </div>
              )}
            />
          ) : uiSurface ? (
            <uiSurface.ThemeProvider followHost followSystem declaredMode={themeMode} box={themeBox}>
              <uiSurface.SoftNWithXDB
                // Another page is another run, and so is another identity: an
                // app the person's first edit made their own copy of starts
                // again as that copy, on its own saved data.
                key={rendererKey}
                source={shown.source}
                onLink={followLink}
                pagesOnly
                initialState={initialState}
                permissions={permissions}
                importResolver={importResolver}
                functions={
                  assetResolver
                    ? { asset: (...args: unknown[]) => assetResolver(String(args[0] ?? '')) }
                    : undefined
                }
                logicBasePath={shown.logicBasePath}
                preIncludedLogicPaths={shown.preIncludedLogicPaths}
                python={shown.python}
                parseProblem={shown.parseProblem}
                executionPreference={executionPreference}
                permissionConfig={permissionConfig}
                netFetchHandler={uiBackendBridge?.netFetchHandler}
                onConsentStatus={setConsentStatus}
                // Another page of the bundle is another app run afresh (the key
                // above), and not a newer version of this one.
                app={page ? undefined : live}
                onUpdate={onUpdate}
                editMarks={editMarks}
                appId={runtimeAppId}
                // Every tab stays mounted; only this says which one is on screen.
                active={active}
                assetResolver={assetResolver}
                onPageChange={onPageChange}
                onLoad={onReady}
                serverUrl={serverUrl}
                serverToken={serverToken}
                serverCollections={serverCollections}
                storageEndpoint={storageEndpoint}
                loading={startingScreen(true)}
                error={(err) => (
                  <div className="softn-runner-error-wrap" role="alert">
                    <RunnerErrorCard
                      title="This app couldn’t start"
                      hint={`The runtime could not run this app’s markup or logic. If you made it, the reason below says where; otherwise tell whoever shared it.${goBackHint}`}
                      detail={err.message}
                      action={goBack}
                    />
                  </div>
                )}
              />
            </uiSurface.ThemeProvider>
          ) : uiSurfaceError ? (
            <div className="softn-runner-error-wrap" role="alert">
              <RunnerErrorCard
                title="Couldn’t load the app runtime"
                hint="The runtime scripts failed to download. Check your connection and try again."
                detail={uiSurfaceError}
                action={
                  <button type="button" className="softn-runner-retry-btn" onClick={() => setUiSurfaceRetry((n) => n + 1)}>
                    Try again
                  </button>
                }
              />
            </div>
          ) : (
            startingScreen(true)
          )}
        </RunnerErrorBoundary>
      </div>
  );

  return (
    <div
      ref={hostRef}
      data-softn-tab={tabId}
      // Allow unmounts the bar mid-click, so there has to be somewhere for
      // focus to land other than <body>.
      tabIndex={-1}
      className={barsHeight > 0 ? 'softn-runner-host softn-runner-host--barred' : undefined}
      style={{
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        display: active ? 'flex' : 'none',
        flexDirection: 'column',
        outline: 'none',
        ...(barsHeight > 0
          ? ({ '--softn-runner-bars-height': `${barsHeight}px` } as React.CSSProperties)
          : null),
      }}
    >
      {/* Outside ThemeProvider, and above the error boundary, so it cannot be
          mistaken for the app's own UI: the bundle picks its theme and would
          otherwise paint this bar in it. */}
      {consent && (
        // `previous` included: the comparison with the build opened before
        // this one was worked out by App and then dropped here, so an update
        // that added a capability read exactly like the request before it.
        <PermissionBar
          {...consent}
          waiting={consentStatus.waiting}
          restartOnAllow={consentStatus.restartOnAllow}
          onHeightChange={handleBarHeight}
          appRootRef={hostRef}
          offScreen={!active}
        />
      )}
      {/* Nothing in this shell says it is saving, so a record that is not kept
          is the news: a browser that refuses site data, a full budget. Here,
          for the reason the bar above is: the app cannot paint or hide it. */}
      <div ref={noticeRef}>
        {!webContainer && uiSurface && <uiSurface.XDBStorageNotice appId={runtimeAppId} problemsOnly />}
        {backendFailure && goBack && (
          <section className="softn-runner-failed" aria-label="Saved data">
            <p role="alert">
              <strong>This version could not start with your data.</strong>{goBackHint} The reason: {backendFailure}
            </p>
            {goBack}
          </section>
        )}
        {uiBackendBridge && (
          <DatabaseNotice
            saves={{ unsaved, slow }}
            access={databases}
            onReopen={() => {
              setBackendRun((n) => n + 1);
              setRestarts((n) => n + 1);
            }}
            appRootRef={hostRef}
          />
        )}
      </div>
      {/* The app's own box, below the bar and never over it. Without
          containment a bundle's `position: fixed` element was positioned
          against the viewport: a full-screen overlay painted over the consent
          bar and could put its own "Allow" where the real one was, or hide the
          bar and the capabilities it lists. `contain: paint` makes this box
          the containing block for fixed descendants and clips everything the
          app draws to it, and the stacking context it creates keeps any
          z-index the app picks inside it — the bar, a sibling painted outside,
          stays whole. A full-screen app still fills the whole of its tab: the
          box is the area it was always meant to occupy. (Markup that would
          reach the browser's top layer, which no containment clips, is refused
          by the renderer.) */}
      {agentOffer && bundleData && appId && !editMarks ? (
        <React.Suspense fallback={startingScreen(false)}>
          <AgentPlayer key={appId} name={appName} version={bundleVersion} digest={appId} offer={agentOffer}
            bytes={bundleData} active={active} normal={normalPlayer} graphicsFailure={graphicsFailure?.bytes === bundleData ? graphicsFailure?.why : undefined}
            clearFailure={() => setGraphicsFailure(undefined)} />
        </React.Suspense>
      ) : normalPlayer}
      {/* What is still arriving once the app is drawn (on a first visit, the
          script engine its taps wait for; later, a page's 3D): a thin line
          over the top of the app, under the permission bar. Drawn after the
          app's box, whose own stacking keeps everything the app draws below. */}
      <LoadProgress variant="bar" top={barsHeight > 0 ? `${barsHeight}px` : undefined} />
      {/* Asked by this shell, over the app: the app cannot draw it or press it. */}
      {connectionDialog}
      {onCloseTools && (
        <React.Suspense fallback={null}>
          <DeveloperPanel name={appName} app={webContainer ? containerLook : databases?.diagnostics ?? null} log={log} onClose={onCloseTools} />
        </React.Suspense>
      )}
    </div>
  );
}
