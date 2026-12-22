import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { currentBuildId, groupByApp, hasContainerIndexedDbData, hasStoredData, holdsNothingOfItsOwn, isOfflineReady, storedKeys, type CachedApp } from '../lib/appCache';
import { useOnline } from './useOnline';
import { LOCAL_APP_ACCEPT } from '../lib/localBundle';

/*
 * The runtime's home: open a file, or come back to an app you had open. The
 * catalogue lives on the site's Apps page; this screen only points there. Drawn from the shared tokens so it
 * is the same surface as the site and the tools — the product bar above it
 * already says which product this is, so there is no second logo here.
 */
import './Launcher.css';

// A direct launch doesn't use either shelf. Load them independently so
// file access and the local library still work if a chunk is unavailable.
const DirectoryShelf = React.lazy(() => import('./DirectoryShelf')
  .then(({ DirectoryShelf }) => ({ default: DirectoryShelf }))
  .catch(() => ({ default: () => <p role="status">The directory is unavailable. You can still open a file or use your saved apps.</p> })));

const StarterShelf = React.lazy(() => import('./StarterShelf').catch(() => ({
  default: () => <p role="status">Examples couldn’t load. Reload the page to try again.</p>,
})));

/** Keep the original examples reachable after the first install without
 * loading their images every time someone returns to the library. */
function LibraryExamples({ onOpen }: { onOpen: (url: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  if (!useOnline()) return null;
  return (
    <section className="softn-launcher-section softn-library-examples softn-starter-shelf">
      <h2 className="softn-launcher-section-title">
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          Try an example
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="m4 6 4 4 4-4" />
          </svg>
        </button>
      </h2>
      {expanded && (
        <React.Suspense fallback={<p role="status">Loading examples…</p>}>
          <StarterShelf onOpen={onOpen} compact />
        </React.Suspense>
      )}
    </section>
  );
}

/** An app open in this runtime right now, behind the home screen. */
export interface RunningApp {
  id: string;
  name: string;
  icon?: string;
  gameStudio?: boolean;
}

interface LauncherProps {
  apps: CachedApp[];
  /** Cache records an offline install is running for right now. */
  installing?: ReadonlySet<string>;
  /** Apps still running behind this screen; the way back to each, and the way to stop it. */
  running?: RunningApp[];
  onResume?: (id: string) => void;
  onStop?: (id: string) => void;
  onStopAll?: () => void;
  onOpenFile: (file: File) => void | Promise<void>;
  onOpenFolder: (files: File[]) => void | Promise<void>;
  onOpenCached: (app: CachedApp) => void;
  /** Open a directory bundle without leaving this runtime's running apps. */
  onOpenUrl?: (url: string) => void;
  onRemove: (id: string) => void;
  onRemoveAll?: () => void;
  /** Save this build's records as a file. */
  onExportData: (app: CachedApp) => void;
  /** Replace this build's records with the records in a file exported here. */
  onImportData: (app: CachedApp, file: File) => void;
  /** Copy `from`'s saved records into `to`, then open `to`. */
  onAdoptData: (from: CachedApp, to: CachedApp) => void;
}

function formatDate(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHrs = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHrs < 24) return `${diffHrs}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;
  return d.toLocaleDateString();
}

function GamepadIcon() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6.7 5.5h10.6c2.5 0 3.8 1.9 4.2 4.7l.9 6.1c.4 3.1-2.5 4.3-4.6 2.2l-2.4-2.6H8.6l-2.4 2.6c-2.1 2.1-5 .9-4.6-2.2l.9-6.1c.4-2.8 1.7-4.7 4.2-4.7Z" />
    <path d="M5.4 10.8h4.4m-2.2-2.2V13m7.1-1h.1m2.9-2.5h.1" />
  </svg>;
}

function RemoveIcon() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 6h18M9 6V3h6v3M5 6l1 14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-14M10 10v7m4-7v7" />
  </svg>;
}

function installedEngines(features: readonly string[]): string[] {
  const labels: string[] = [];
  if (features.includes('engine:lite')) labels.push('Lite JavaScript');
  if (features.includes('engine:typescript')) labels.push('TypeScript');
  if (['engine:full', 'engine:javascript', 'engine:python', 'engine:python-torch'].some((tier) => features.includes(tier))) {
    labels.push('Full engine');
  }
  if (features.includes('runtime:zipp-dotnet')) labels.push('ZIPP-.NET');
  if (features.includes('runtime:zipp-flash')) labels.push('ZIPP-Flash');
  if (features.includes('runtime:zipp-android')) labels.push('ZIPP-Android');
  if (features.includes('runtime:zipp-ios')) labels.push('ZIPP-iOS (Experimental)');
  if (features.includes('runtime:zipp-bi')) labels.push('ZIPP-BI');
  if (features.includes('runtime:zipp-office')) labels.push('ZIPP-Office');
  return labels;
}

/**
 * What a card says about opening its app without a connection.
 *
 * "Offline ready" is the install's claim, and only against the build that
 * made it — a record installed before a deployment names chunks the new
 * shell does not, so it reads as needing a connection until the app is
 * opened online again (see isOfflineReady). "Needs connection" is also what
 * a never-installed record says: the bundle is here, the code to render
 * every route of it may not be.
 */
function offlineStatus(
  app: CachedApp,
  installing: ReadonlySet<string> | undefined
): { state: 'ready' | 'installing' | 'needs-connection'; label: string; title: string } {
  if (installing?.has(app.id)) {
    return {
      state: 'installing',
      label: 'Installing…',
      title: 'Fetching what this app needs to open without a connection.',
    };
  }
  if (isOfflineReady(app)) {
    const online = app.offline?.optionalOnline ?? [];
    return {
      state: 'ready',
      label: 'Offline ready',
      title: online.includes('ai')
        ? 'Opens without a connection, with a model it has loaded before. A model it has not loaded yet is a download.'
        : 'The app and its required runtime files are saved in this browser. Online services still need a connection.',
    };
  }
  // Three different reasons, and they used to share one sentence: an install
  // that ran against this build and did not finish (the dev server has no
  // service worker, say) was described as "installed against an earlier
  // build", which sent people looking for an update that did not exist.
  let title: string;
  if (!app.offline) {
    title = 'Open it online once and the runtime fetches what it needs to open offline.';
  } else if (app.offline.build !== currentBuildId()) {
    title = 'Installed against an earlier build of the runtime. Opening it online installs it again.';
  } else {
    const why = app.offline.reason ? ` ${app.offline.reason.replace(/\.?$/, '.')}` : '';
    title = `The last offline install did not finish.${why} Opening it online tries again.`;
  }
  return { state: 'needs-connection', label: 'Needs connection', title };
}

export function Launcher({
  apps,
  installing,
  running = [],
  onResume,
  onStop,
  onStopAll,
  onOpenFile,
  onOpenFolder,
  onOpenCached,
  onOpenUrl,
  onRemove,
  onRemoveAll,
  onAdoptData,
  onExportData,
  onImportData,
}: LauncherProps): React.ReactElement {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const canChooseFolder = typeof HTMLInputElement !== 'undefined' && 'webkitdirectory' in HTMLInputElement.prototype;
  const handleFileSelect = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        await onOpenFile(file);
      } finally {
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    },
    [onOpenFile]
  );

  const groups = useMemo(() => groupByApp(apps), [apps]);
  // Track v2 container SQLite / guest IndexedDB state asynchronously per origin so SQLite-only
  // web containers expose Export data, "has data", remove warnings, and data-adoption affordances.
  const [idbOrigins, setIdbOrigins] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    let cancelled = false;
    const origins = Array.from(new Set(apps.map((a) => a.origin).filter((o): o is string => Boolean(o))));
    if (origins.length === 0) {
      setIdbOrigins(new Set());
      return;
    }
    void Promise.all(
      origins.map(async (origin) => ((await hasContainerIndexedDbData(origin)) ? origin : null))
    ).then((hits) => {
      if (cancelled) return;
      setIdbOrigins(new Set(hits.filter((o): o is string => o !== null)));
    });
    return () => {
      cancelled = true;
    };
  }, [apps]);
  // What each build holds is read as it is drawn, from every stored key read
  // once for the drawing, and asked once of each build: a card asked of an
  // older build up to six times, and each question walked every key.
  const keys = storedKeys();
  const used = new Map<string | undefined, boolean>();
  const hasData = (origin: string | undefined): boolean => {
    if (origin && idbOrigins.has(origin)) return true;
    let has = used.get(origin);
    if (has === undefined) used.set(origin, (has = hasStoredData(origin, keys)));
    return has;
  };
  const holdsNothing = (origin: string | undefined): boolean =>
    !(origin && idbOrigins.has(origin)) && holdsNothingOfItsOwn(origin, keys);
  const [search, setSearch] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const [gamesOnly, setGamesOnly] = useState(false);
  const [offlineOnly, setOfflineOnly] = useState(false);
  const mixedLibrary = groups.some(g => g.current.gameStudio) && groups.some(g => !g.current.gameStudio);
  const showGames = mixedLibrary && gamesOnly;
  const showOffline = groups.length > 1 && offlineOnly;
  const query = groups.length > 1 ? search.trim().toLowerCase() : '';
  const filtered = showGames || showOffline || !!query;
  const visibleGroups = filtered ? groups.filter(({ name, current }) =>
    (!showGames || current.gameStudio) && name.toLowerCase().includes(query)
    && (!showOffline || offlineStatus(current, installing).state === 'ready')) : groups;
  useEffect(() => {
    if (!mixedLibrary && gamesOnly) setGamesOnly(false);
    if (groups.length <= 1 && offlineOnly) setOfflineOnly(false);
    if (groups.length <= 1 && search) setSearch('');
  }, [mixedLibrary, gamesOnly, offlineOnly, groups.length, search]);

  // One hidden picker for every card's "Import data…": the card it was
  // pressed on is remembered until the file arrives.
  const importInputRef = useRef<HTMLInputElement>(null);
  const importTargetRef = useRef<CachedApp | null>(null);
  const pickImport = (app: CachedApp): void => {
    importTargetRef.current = app;
    importInputRef.current?.click();
  };

  return (
    <>
      <input
        ref={importInputRef}
        type="file"
        accept=".json,application/json"
        style={{ display: 'none' }}
        data-softn-host=""
        onChange={(e) => {
          const file = e.target.files?.[0];
          const target = importTargetRef.current;
          importTargetRef.current = null;
          if (file && target) onImportData(target, file);
          if (importInputRef.current) importInputRef.current.value = '';
        }}
      />
      <div className="softn-launcher">
        <div className="softn-launcher-inner">
          <div className="softn-launcher-head">
            <div>
              {/* Focusable, so returning Home from an app puts keyboard focus here
                  rather than on <body> (see App's focus effect). */}
              <h1 className="softn-launcher-title" id="softn-workspace" tabIndex={-1}>Your app workspace</h1>
              <p className="softn-launcher-sub">
                <span id="softn-open-file-hint">Open or drop a <code>.softn</code>, <code>.zip</code> or <code>.game.json</code> file.</span>
                {canChooseFolder && (
                  <span id="softn-open-folder-hint"> For a website, choose the folder containing <code>index.html</code>.</span>
                )}
              </p>
            </div>
            <div className="softn-launcher-actions">
              <input
                ref={fileInputRef}
                type="file"
                accept={LOCAL_APP_ACCEPT}
                onChange={handleFileSelect}
                hidden
              />
              <button className="softn-launcher-open" type="button" aria-describedby="softn-open-file-hint" onClick={() => fileInputRef.current?.click()}>
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 15V3m-5 5 5-5 5 5M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
                </svg>
                Open file
              </button>
              {canChooseFolder && (
                <>
                  <input
                    ref={folderInputRef}
                    type="file"
                    {...{ webkitdirectory: '' }}
                    multiple
                    hidden
                    onChange={(event) => {
                      const files = Array.from(event.currentTarget.files ?? []);
                      event.currentTarget.value = '';
                      if (files.length) void onOpenFolder(files);
                    }}
                  />
                  <button
                    className="softn-launcher-open softn-launcher-folder"
                    type="button"
                    aria-describedby="softn-open-folder-hint"
                    title="Choose the folder containing index.html. If your project uses a build step, choose the output folder (usually dist)."
                    onClick={() => folderInputRef.current?.click()}
                  >
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M2 7a2 2 0 0 1 2-2h5l2.5 2.5H20a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z" />
                    </svg>
                    Open folder
                  </button>
                </>
              )}
            </div>
          </div>

          {/* What is yours at the left, where the page starts, and the
              directory's apps in a column beside it; with nothing of yours
              yet, the directory's apps take the width. One column on a
              phone, yours first. (Launcher.css) */}
          <div className="softn-launcher-body" data-library={running.length > 0 || groups.length > 0 ? 'some' : 'none'}>
          {(running.length > 0 || groups.length > 0) && <div className="softn-launcher-mine">
          {running.length > 0 && (
            // Apps take the whole screen while they run, so this is the way back
            // to one that is still going — and the way to stop it without
            // opening it first. Mint, because the thing behind each dot is
            // genuinely executing.
            <section className="softn-launcher-section" style={{ marginTop: 0 }} aria-label="Running now">
              <div className="softn-launcher-section-head">
                <div className="softn-launcher-section-heading">
                  <h2 className="softn-launcher-section-title">Running now</h2>
                  <span className="softn-launcher-section-count">{running.length}</span>
                </div>
                {onStopAll && (
                  <button
                    type="button"
                    className="softn-launcher-section-action"
                    onClick={onStopAll}
                    title="Close all running apps"
                  >
                    Close all
                  </button>
                )}
              </div>
              <div className="softn-launcher-running">
                {running.map((tab) => (
                  <div key={tab.id} className="softn-launcher-run" data-game={tab.gameStudio}>
                    <button
                      type="button"
                      className="softn-launcher-run-open"
                      onClick={() => onResume?.(tab.id)}
                      title={`Back to ${tab.name}`}
                    >
                      {tab.gameStudio && !tab.icon ? <GamepadIcon /> : <span className="softn-launcher-run-dot" aria-hidden="true" />}
                      {tab.icon ? <img src={tab.icon} alt="" className="softn-launcher-run-icon" /> : null}
                      <span className="softn-launcher-run-name">{tab.name}</span>
                      {tab.gameStudio && <span className="softn-run-resume">Resume</span>}
                    </button>
                    <button
                      type="button"
                      className="softn-launcher-run-stop"
                      onClick={() => onStop?.(tab.id)}
                      aria-label={`Stop ${tab.name}`}
                      title={`Stop ${tab.name}`}
                    >
                      &times;
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {groups.length > 0 && (
            <section className="softn-launcher-section" style={{ marginTop: running.length > 0 ? undefined : 0 }}>
              <div className="softn-launcher-section-head softn-library-head">
                <div className="softn-launcher-section-heading">
                  <h2 className="softn-launcher-section-title">Your apps</h2>
                  <span className="softn-launcher-section-count" role="status">
                    {filtered ? `${visibleGroups.length} of ${groups.length}` : groups.length}
                  </span>
                </div>
                <div className="softn-launcher-section-controls">
                  {mixedLibrary && (
                    <button type="button" className="softn-launcher-section-action softn-library-filter softn-library-games"
                      aria-pressed={showGames} onClick={() => setGamesOnly(!showGames)}>
                      <GamepadIcon />Games
                    </button>
                  )}
                  {groups.length > 1 && (
                    <>
                      <button type="button" className="softn-launcher-section-action softn-library-filter softn-library-offline"
                        aria-pressed={showOffline} onClick={() => setOfflineOnly(!showOffline)}>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                          strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <circle cx="12" cy="12" r="9" />
                          <path d="m8 12 3 3 5-6" />
                        </svg>
                        Offline ready
                      </button>
                      <input ref={searchRef} className="softn-library-search" type="search" aria-label="Find a saved app"
                        placeholder={showGames ? 'Find a game…' : 'Find a saved app…'} value={search} onChange={(event) => setSearch(event.target.value)} />
                    </>
                  )}
                  {onRemoveAll && (
                    <button
                      type="button"
                      className="softn-launcher-section-action softn-launcher-section-action--danger"
                      onClick={onRemoveAll}
                      disabled={filtered}
                      title={filtered ? 'Clear the filters to see everything before removing all apps' : 'Close running apps and remove all saved apps from this browser'}
                    >
                      Remove all
                    </button>
                  )}
                </div>
              </div>
              {visibleGroups.length === 0 && (
                <div className="softn-launcher-no-results">
                  <p>{query
                    ? `No saved ${showGames ? 'games' : 'apps'}${showOffline ? ' ready for offline use' : ''} match “${search.trim()}”.`
                    : `No saved ${showGames ? 'games' : 'apps'} are ready for offline use. Open one online to install it.`}</p>
                  <button type="button" className="softn-launcher-section-action" onClick={() => {
                    setGamesOnly(false);
                    setOfflineOnly(false);
                    setSearch('');
                    searchRef.current?.focus();
                  }}>Show all</button>
                </div>
              )}
              <div className="softn-launcher-grid">
                {visibleGroups.map((group) => {
                  // One card per app. Every build the browser still holds sits
                  // behind it, because identity is the bundle's digest and a
                  // rebuild is genuinely a different app — correct for what it
                  // may read, and no reason to show the user four cards called
                  // Notes.
                  const app = group.current;
                  const olderVersions = group.versions.slice(1);
                  // Offered while this build holds nothing of its own (below), from
                  // the most recently used older build that holds records of its
                  // own: one opened once and never used holds only its seeds,
                  // and would be offered ahead of the one with the person's data.
                  // This build is asked first, and the older ones only if it holds
                  // nothing: each question reads the records it is asked about.
                  const dataSource =
                    olderVersions.length > 0 && holdsNothing(app.origin)
                      ? olderVersions.find((v) => !holdsNothing(v.origin))
                      : undefined;
                  const offline = offlineStatus(app, installing);
                  const engines = offline.state === 'ready' ? installedEngines(app.offline?.features ?? []) : [];
                  const describedBy = `softn-launcher-card-${app.id}`;
                  return (
                    // The card was a `role="button"` div holding real buttons
                    // — Remove, Export data, a version chip — and a button
                    // inside a button is announced as one control and is not
                    // valid HTML. Opening is a real button now, and the card's
                    // other controls are its siblings. The button's ::after
                    // covers the card (Launcher.css), so a press anywhere on it
                    // still opens the app, as it did.
                    <div key={app.id} className="softn-launcher-card" data-game={app.gameStudio}>
                      <button
                        type="button"
                        className="softn-launcher-card-open"
                        aria-label={`Open ${app.name}`}
                        aria-describedby={`${describedBy}-meta ${describedBy}`}
                        onClick={() => onOpenCached(app)}
                      >
                        {/* Phrasing content only, as a button may hold. */}
                        <span className="softn-launcher-card-row">
                          <span className="softn-launcher-icon">
                            {app.icon ? <img src={app.icon} alt="" /> : app.gameStudio ? <GamepadIcon/> : <span>{app.name.charAt(0).toUpperCase()}</span>}
                          </span>
                          <span style={{ minWidth: 0 }}>
                            <span className="softn-launcher-card-name">{app.name}</span>
                            <span id={`${describedBy}-meta`} className="softn-launcher-card-meta">
                              v{app.version}{app.gameStudio ? ' · Game' : app.format === 'web' ? ' · Web app' : app.format === 'classic' && ' · Classic SoftN'}
                              {engines.length > 0 && ` · ${engines.join(' + ')}`}
                            </span>
                          </span>
                          {app.gameStudio && (
                            <span className="softn-launcher-game-action" aria-hidden="true">
                              <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><path d="M2 1 11 6 2 11Z"/></svg>
                              Open
                            </span>
                          )}
                        </span>
                        <span id={describedBy} className="softn-launcher-card-text">
                          {/* The manifest's own words, cached as they came: one written
                              as `{ "en": "…" }` threw here, and Home, and with it the
                              whole runtime, went blank on every load. */}
                          {typeof app.description === 'string' && app.description && (
                            <span className="softn-launcher-card-desc">{app.description}</span>
                          )}
                          <span className="softn-launcher-card-foot">
                            Opened {formatDate(app.lastOpened).toLowerCase()}{' '}
                            <span className="softn-launcher-offline" data-state={offline.state} title={offline.title}>
                              {offline.label}
                            </span>
                          </span>
                        </span>
                      </button>

                      <button
                        className="softn-launcher-remove"
                        type="button"
                        onClick={() => onRemove(app.id)}
                        title={`Remove ${app.name} from this browser`}
                        aria-label={`Remove ${app.name}`}
                      >
                        <RemoveIcon />
                      </button>

                      {/* A build's records as a file: to keep, to move, to put
                          back. Import replaces, whole or not at all, and never
                          leaves an app emptier than the file it was given. */}
                      <div className="softn-launcher-data">
                        {hasData(app.origin) && (
                          <button
                            type="button"
                            className="softn-launcher-data-btn"
                            aria-label={`Export data for ${app.name}`}
                            onClick={() => onExportData(app)}
                            title={`Save the records of v${app.version} as a file you can keep or move to another browser`}
                          >
                            Export data
                          </button>
                        )}
                        <button
                          type="button"
                          className="softn-launcher-data-btn"
                          aria-label={`Import data for ${app.name}`}
                          onClick={() => pickImport(app)}
                          title={`Replace the records of v${app.version} with a file exported here`}
                        >
                          Import data…
                        </button>
                      </div>

                      {olderVersions.length > 0 && (
                        // Earlier builds, in the same place rather than as cards
                        // of their own. Each keeps its own records — that is what
                        // makes going back to one meaningful rather than just
                        // older code.
                        <div className="softn-launcher-versions">
                          <div className="softn-launcher-versions-label">Earlier versions</div>
                          <div className="softn-launcher-chips">
                            {olderVersions.map((older) => (
                              // Open on the left, remove on the right, so an old
                              // build can be cleared out rather than accumulating
                              // for ever — these are whole bundles, and six
                              // releases of one app is six full copies.
                              <span key={older.id} className="softn-launcher-chip">
                                <button
                                  type="button"
                                  onClick={() => onOpenCached(older)}
                                  title={`Open v${older.version} — its own saved data comes with it`}
                                >
                                  {/* Two builds can carry the same version string —
                                      a rebuild without a version bump is the common
                                      case — and "v1.0.0" twice tells the user
                                      nothing about which is which. When the version
                                      does not distinguish them, when it was last
                                      opened does. */}
                                  v{older.version}
                                  {older.version === app.version ? ` · ${formatDate(older.lastOpened)}` : ''}
                                  {hasData(older.origin) ? ' · has data' : ''}
                                </button>
                                {/* Removing one asks the person to export its data
                                    first, so its data can be exported from here. */}
                                {hasData(older.origin) && (
                                  <button
                                    type="button"
                                    onClick={() => onExportData(older)}
                                    aria-label={`Export the data of version ${older.version}`}
                                    title={`Save the records of v${older.version} as a file you can keep or move to another browser`}
                                  >
                                    &#x2913;
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => onRemove(older.id)}
                                  aria-label={
                                    hasData(older.origin)
                                      ? `Remove version ${older.version} and the data saved in it`
                                      : `Remove version ${older.version}`
                                  }
                                  title={
                                    hasData(older.origin)
                                      ? 'Remove this version. Anything saved in it goes too.'
                                      : 'Remove this version'
                                  }
                                >
                                  <RemoveIcon />
                                </button>
                              </span>
                            ))}
                          </div>

                          {/* Carrying records forward is the one thing rollback
                              cannot do for you, and the runtime will not do it
                              unasked: nothing proves two bundles share an author.
                              Offered only while this build holds nothing of its
                              own: nothing at all, or only the sample records its
                              bundle seeded as it opened, which bringing the data
                              forward replaces (the person is asked first). */}
                          {dataSource && (
                            <button
                              type="button"
                              className="softn-launcher-adopt"
                              onClick={() => onAdoptData(dataSource, app)}
                              title={`Copy the records saved under v${dataSource.version} into this version. The older one keeps its own copy.`}
                            >
                              Bring my data forward from v{dataSource.version}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              <button
                type="button"
                className="softn-launcher-dropcard"
                onClick={() => fileInputRef.current?.click()}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 15V4" />
                  <path d="m7 9 5-5 5 5" />
                  <path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
                </svg>
                <span>
                  <strong>Open another app or game</strong> by dropping a file here or choosing one from your device.
                </span>
              </button>
            </section>
          )}
          {onOpenUrl && <LibraryExamples onOpen={onOpenUrl} />}
          </div>}
          {!running.length && !groups.length && onOpenUrl && (
            <React.Suspense fallback={null}>
              <StarterShelf onOpen={onOpenUrl} />
            </React.Suspense>
          )}
          {onOpenUrl && (
            <React.Suspense fallback={null}>
              <DirectoryShelf onOpen={onOpenUrl} />
            </React.Suspense>
          )}
          </div>
        </div>
      </div>
    </>
  );
}
