import React, { useEffect, useRef, useState } from 'react';
import { ApiError, getApp, getRating, listApps, rate, recordRun, updateListing, type AppCard as AppCardData, type AppDetail, type Category, type Rating } from '../lib/api';
import { savedKey } from '../lib/keyStore';
import { launchApp } from '../lib/launch';
import { capabilitySummary, formatBytes, formatCount, formatDate, timeAgo } from '../lib/format';
import { runtimeAppUrl } from '../lib/appUrls';
import type { Route } from '../lib/router';
import { applyMeta, metaFor, setDescription, setImage, setTitle } from '../lib/meta';
import { AppGrid, Thumb } from '../components/directory/AppCard';
import { StarInput, Stars } from '../components/directory/Stars';
import { ShareMenu } from '../components/directory/ShareMenu';
import { Comments } from '../components/directory/Comments';
import { SourceViewer } from '../components/directory/SourceViewer';
import { ExternalGlyph, PlayGlyph } from '../components/glyphs';
import { describeCapability, describeStoragePolicy } from '../lib/capabilities';
import './app-detail.css';

type Breakdown = AppDetail['ratingBreakdown'];
type Star = keyof Breakdown;

/**
 * The rating breakdown after this visitor's vote, from what the vote's answer
 * says. The directory answers a vote with the new average, count and the
 * visitor's own stars, not the breakdown, so the bars are moved here: a first
 * vote adds one to its star, and a changed vote moves one from the star it
 * had to the new one. `previous` is the visitor's earlier stars when known;
 * when it is not (the rating had not loaded), a count that went up says the
 * vote was a first one, and a count that did not leaves the bars as they
 * were rather than guess which star to take one from.
 */
export function breakdownAfterVote(breakdown: Breakdown, previous: number | null | undefined, stars: number, countWentUp: boolean): Breakdown {
  const star = (n: number) => String(n) as Star;
  // null: no earlier vote; undefined: an earlier vote on a star not known.
  const from = previous === undefined ? (countWentUp ? null : undefined) : previous;
  if (from === undefined || from === stars || !(star(stars) in breakdown)) return breakdown;
  const next = { ...breakdown };
  if (from !== null && star(from) in next) next[star(from)] = Math.max(0, next[star(from)] - 1);
  next[star(stars)] += 1;
  return next;
}

function Badges({
  capabilities,
  execution,
  official,
  external,
  hosting,
  backendRuntime,
}: {
  capabilities: string[];
  execution: string;
  official: boolean;
  external: { url: string; host: string } | null;
  hosting?: AppDetail['hosting'];
  backendRuntime?: string | null;
}): React.ReactElement {
  const { safe } = capabilitySummary(capabilities);
  if (external) {
    // Hosted elsewhere: the sandbox badges would be claims about a page this
    // directory never sees, so the one honest badge is where it plays.
    return (
      <div className="badges" aria-label="Where this app plays">
        <span className="badge badge-linked" title={`Play opens ${external.url} in a new tab`}>
          <ExternalGlyph size={12} /> Plays on {external.host}
        </span>
        {official && (
          <span className="badge badge-official" title="One of the demos that ship with the site">
            SoftN
          </span>
        )}
      </div>
    );
  }
  const rtLabel = backendRuntime ? backendRuntime.toUpperCase() : null;
  return (
    <div className="badges" aria-label="What this app asks to reach">
      <span className={`badge ${safe ? 'badge-safe' : ''}`}>
        <span className="badge-dot" aria-hidden="true" />
        Sandboxed
      </span>
      {hosting?.serverHosted ? (
        <span
          className="badge badge-hosting"
          title={
            hosting.mode === 'hybrid'
              ? 'Hosted on SoftN inside ZIPP safe-sandbox, and also runnable locally in your browser sandbox'
              : 'Hosted on SoftN inside ZIPP safe-sandbox'
          }
        >
          {hosting.mode === 'hybrid' ? 'Hosted on SoftN + Browser' : 'Hosted on SoftN (ZIPP sandbox)'}
          {rtLabel ? ` · ${rtLabel}` : ''}
        </span>
      ) : (
        <span
          className="badge badge-hosting"
          title={
            rtLabel
              ? `Downloads the .softn bundle and runs frontend + ${rtLabel} backend + SQLite locally in your browser sandbox`
              : 'Downloads the .softn bundle and runs completely locally in your browser sandbox'
          }
        >
          Browser sandbox{rtLabel ? ` · ${rtLabel}` : ''}
        </span>
      )}
      {capabilities.length === 0 ? (
        <span className="badge">No capabilities</span>
      ) : (
        capabilities.map((c) => {
          const info = describeCapability(c);
          return (
            <span key={c} className={`badge ${info.sensitive ? 'badge-warn' : ''}`} title={info.known ? `Asks for: ${info.summary}` : info.summary}>
              {info.label}
            </span>
          );
        })
      )}
      {!capabilities.includes('net') && (
        <span
          className="badge"
          title={
            capabilities.some((c) => c === 'storage' || c === 'sync' || c === 'ai')
              ? 'It cannot make requests of its own; the hosted services it lists here still reach softn.com'
              : 'It cannot make network requests of its own'
          }
        >
          No general network access
        </span>
      )}
      {execution === 'worker' && (
        <span className="badge" title="Its script runs in a worker thread, so the page stays responsive">
          Off-main-thread
        </span>
      )}
      {official && (
        <span className="badge badge-official" title="One of the demos that ship with the site">
          Ships with SoftN
        </span>
      )}
    </div>
  );
}

/** More to try: the same category, and the same author, without repeating the app itself or each other. */
function Related({ app, categories }: { app: AppDetail; categories: Category[] }): React.ReactElement | null {
  const [same, setSame] = useState<AppCardData[]>([]);
  const [byAuthorRaw, setByAuthorRaw] = useState<AppCardData[]>([]);
  useEffect(() => {
    const ac = new AbortController();
    listApps({ category: app.category, sort: 'trending', perPage: 8 }, ac.signal)
      .then((r) => { if (!ac.signal.aborted) setSame(r.items.filter((a) => a.slug !== app.slug).slice(0, 3)); })
      .catch(() => { if (!ac.signal.aborted) setSame([]); });
    listApps({ author: app.author, sort: 'newest', perPage: 10 }, ac.signal)
      .then((r) => { if (!ac.signal.aborted) setByAuthorRaw(r.items.filter((a) => a.slug !== app.slug)); })
      .catch(() => { if (!ac.signal.aborted) setByAuthorRaw([]); });
    return () => ac.abort();
  }, [app.slug, app.category, app.author]);
  const sameSlugs = new Set(same.map((a) => a.slug));
  const byAuthor = byAuthorRaw.filter((a) => !sameSlugs.has(a.slug)).slice(0, 3);
  const category = categories.find((c) => c.id === app.category);
  if (same.length === 0 && byAuthor.length === 0) return null;
  return (
    <>
      {same.length > 0 && (
        <section className="app-section app-related">
          <h2 className="section-title">
            More in {category ? `${category.emoji} ${category.name}` : 'this category'}
            <a className="section-more" href={`/apps?category=${encodeURIComponent(app.category)}`}>
              See all
            </a>
          </h2>
          <AppGrid apps={same} categories={categories} />
        </section>
      )}
      {byAuthor.length > 0 && (
        <section className="app-section app-related">
          <h2 className="section-title">
            More by {app.author}
            <a className="section-more" href={`/apps?author=${encodeURIComponent(app.author)}`}>
              See all
            </a>
          </h2>
          <AppGrid apps={byAuthor} categories={categories} />
        </section>
      )}
    </>
  );
}

type AppPageProps = { slug: string; categories: Category[]; route: Route };

export function AppPage(props: AppPageProps): React.ReactElement {
  // Ratings, pending submissions and selected source versions belong to one
  // listing. A route change must not reuse them for the next app.
  return <AppPageContent key={props.slug} {...props} />;
}

function AppPageContent({ slug, categories, route }: AppPageProps): React.ReactElement {
  const [app, setApp] = useState<AppDetail | null>(null);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);
  const [rating, setRating] = useState<Rating | null>(null);
  const [rateBusy, setRateBusy] = useState(false);
  const [rateError, setRateError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const ratingRevision = useRef(0);
  const ratingPending = useRef(false);
  // Where an app plays: in the runtime, one page over, under the same slim
  // bar the runtime draws over every app. A `?play=1` link from before the
  // page had its own popup goes straight there. The app page stays the place
  // to read about an app; the runtime is the one place it runs.
  const runUrl = runtimeAppUrl;
  const playImmediately = route.query.get('play') === '1';
  const playLocal = route.query.get('mode') === 'local';
  const [showSource, setShowSource] = useState(false);
  const [sourceVersion, setSourceVersion] = useState<number | undefined>(undefined);
  const sourceToggle = useRef<HTMLButtonElement>(null);
  const sourcePanel = useRef<HTMLElement>(null);

  // The description and tags can put source several screens below the trigger.
  useEffect(() => {
    if (!showSource) return;
    sourcePanel.current?.focus({ preventScroll: true });
    sourcePanel.current?.scrollIntoView?.({ block: 'start' });
  }, [showSource]);
  // Keys are kept by the app's own slug, which is the address's only once it
  // has loaded: a link may spell the name loosely, and the directory answers it.
  const editable = Boolean(savedKey(app?.slug ?? slug));
  const [remixBusy, setRemixBusy] = useState(false);
  const [remixError, setRemixError] = useState<string | null>(null);

  // The owner takes a remix off this page, or puts one back: anyone can
  // publish a remix of any app, under any name.
  const setHiddenRemixes = async (next: string[]) => {
    const key = app ? savedKey(app.slug) : null;
    if (!app || !key || remixBusy) return;
    setRemixBusy(true);
    setRemixError(null);
    try {
      setApp(await updateListing(app.slug, key, { hiddenRemixes: next }));
    } catch (e) {
      setRemixError(e instanceof Error ? e.message : String(e));
    } finally {
      setRemixBusy(false);
    }
  };

  useEffect(() => {
    const ac = new AbortController();
    setApp(null);
    setError(null);
    if (playImmediately) {
      window.location.replace(runUrl(slug, { local: playLocal }));
      return undefined;
    }
    setShowSource(false);
    setSourceVersion(undefined);
    getApp(slug, ac.signal)
      .then((a) => {
        if (ac.signal.aborted) return;
        setApp(a);
        setTitle(`${a.name} — SoftN`);
        if (a.description) setDescription(a.description);
        if (a.thumbnail) setImage(a.thumbnail, `${a.name} on SoftN`);
        // A link opened by its manifest name lands on the slug.
        if (a.slug !== slug) {
          window.history.replaceState({}, '', `/app/${a.slug}${window.location.search}`);
          const baseMeta = metaFor({ kind: 'app', slug: a.slug });
          applyMeta({
            ...baseMeta,
            title: `${a.name} — SoftN`,
            description: a.description || baseMeta.description,
            image: a.thumbnail || undefined,
            imageAlt: a.thumbnail ? `${a.name} on SoftN` : undefined,
          });
        }
      })
      .catch((e) => {
        if (ac.signal.aborted) return;
        setError({ status: e instanceof ApiError ? e.status : 0, message: e instanceof Error ? e.message : String(e) });
      });
    const readRevision = ratingRevision.current;
    getRating(slug, ac.signal)
      .then((r) => { if (!ac.signal.aborted && ratingRevision.current === readRevision) setRating(r); })
      .catch(() => {
        /* ratings are optional */
      });
    return () => ac.abort();
  }, [slug, attempt, runUrl, playImmediately, playLocal]);

  // Back from the app brings this page out of the browser's memory just as it
  // was left, with the count from before the play.
  useEffect(() => {
    const refresh = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      getApp(slug)
        .then((a) => setApp((shown) => (shown && shown.slug === a.slug ? { ...shown, runs: a.runs, launches: a.launches } : shown)))
        .catch(() => {
          /* The count from before is still a count. */
        });
    };
    window.addEventListener('pageshow', refresh);
    return () => window.removeEventListener('pageshow', refresh);
  }, [slug]);

  const onRate = async (stars: number) => {
    if (!app || ratingPending.current) return;
    ratingPending.current = true;
    setRateBusy(true);
    setRateError(null);
    // The visitor's stars before this vote, if the rating has loaded.
    const previous = rating ? rating.mine : undefined;
    try {
      const r = await rate(app.slug, stars);
      ratingRevision.current += 1;
      setRating(r);
      setApp((current) =>
        current
          ? {
              ...current,
              rating: { average: r.average, count: r.count },
              ratingBreakdown: breakdownAfterVote(current.ratingBreakdown, previous, r.mine ?? stars, r.count > current.rating.count),
            }
          : current,
      );
    } catch (e) {
      setRateError(e instanceof Error ? e.message : String(e));
    } finally {
      ratingPending.current = false;
      setRateBusy(false);
    }
  };

  // A failed load says so in the title, where the last page's title (the
  // front page's, or the previous app's) used to stay. A slug the directory
  // does not have is a page that does not exist: not to be indexed, and not
  // canonical under its own address, the same as any other unknown path.
  // Another app's page puts its own head back (App's metaFor on the change).
  useEffect(() => {
    if (!error) return;
    if (error.status === 404) {
      applyMeta(metaFor({ kind: 'not-found' }));
      setTitle('App not found — SoftN');
    } else if (error.status !== 0 || !document.head.querySelector('meta[name="softn:app"]')) {
      // Avoid overwriting a server-rendered app title when a bot/network aborts the XHR (status 0).
      setTitle('App not loaded — SoftN');
    }
  }, [error]);

  // Go, and count the run on the way out. The count is best effort and is
  // not waited for: a directory that is not answering must not stand between
  // someone and the app.
  const play = () => {
    if (!app) return;
    launchApp(app);
  };

  if (error) {
    return (
      <main id="main" className="app-page">
        <div className="wrap">
          <div className="empty">
            <p className="eyebrow">{error.status === 404 ? 'Not here' : 'Something went wrong'}</p>
            <h1 className="page-title">{error.status === 404 ? 'No app is published under that name.' : 'Could not load this app.'}</h1>
            {/* The directory's own words for a 404 are the heading above, so the line under it says what to do instead of saying it twice. */}
            <p className="muted">
              {error.status === 404 ? 'The address may be mistyped, or the app may have been unpublished. Every app that is published is in the directory.' : error.message}
            </p>
            <p>
              {error.status !== 404 && <button type="button" className="cta cta-primary" onClick={() => setAttempt((n) => n + 1)}>Retry loading app</button>}{' '}
              <a className="cta cta-primary" href="/apps">
                Browse the directory
              </a>
            </p>
          </div>
        </div>
      </main>
    );
  }
  if (!app) {
    return (
      <main id="main" className="app-page">
        <div className="wrap">
          <div className="app-head app-head-skeleton" aria-busy="true">
            <div className="app-head-media">
              <div className="thumb" />
            </div>
            <div className="app-head-body">
              <span className="page-title">&nbsp;</span>
              <span className="app-byline">&nbsp;</span>
              <p className="app-desc">&nbsp;</p>
            </div>
          </div>
        </div>
      </main>
    );
  }

  const category = categories.find((c) => c.id === app.category);
  const subcategory = app.subcategory ? category?.subcategories?.find((s) => s.slug === app.subcategory) : undefined;
  const shareTitle = `${app.name} on SoftN`;
  const shareText = app.description || `${app.name}, a SoftN app`;
  const breakdown = app.ratingBreakdown;
  const maxBreak = Math.max(1, ...Object.values(breakdown));
  const canStore = app.capabilities.includes('storage');
  const official = app.source === 'seed';
  const external = app.external;
  // A linked app has no bundle, so its bundle links are null; the page only
  // renders them when they exist, and these are what it renders.
  const remixUrl = !app.hosting?.withholdBackend && app.urls.remix || undefined;
  const studio = app.urls.studio;
  const builder = !app.manifest?.applicationRuntime && app.urls.builder;
  // Keep the source panel's editor links on the revision being read, even
  // when another version is published while the listing is open.
  const revision = app.versions.find(v => v.version === (sourceVersion ?? app.version));
  function sourceEditorUrl(editor: string): string {
    if (!revision?.bundle) return editor;
    const url = new URL(editor, window.location.href);
    url.searchParams.set('open', revision.bundle);
    return url.href;
  }
  // The regular Play page runs just this app. Opening the same listing in
  // the full player also gives access to the library and other running apps.
  const runtime = app.urls.runtime && `${app.urls.runtime}${app.urls.runtime.includes('?') ? '&' : '?'}back=${encodeURIComponent(app.urls.page)}`;

  return (
    <main id="main" className="app-page">
      <div className="wrap">
        <nav className="crumbs" aria-label="Breadcrumb">
          <a href="/apps">Apps</a>
          <span aria-hidden="true">›</span>
          {category ? (
            <a href={`/apps?category=${encodeURIComponent(category.id)}`}>
              {category.emoji} {category.name}
            </a>
          ) : (
            <a href="/apps">All</a>
          )}
          {app.subcategory && (
            <>
              <span aria-hidden="true">›</span>
              <a href={`/apps?category=${encodeURIComponent(app.category)}&subcategory=${encodeURIComponent(app.subcategory)}`}>
                {subcategory ? `${subcategory.emoji} ${subcategory.name}` : app.subcategory}
              </a>
            </>
          )}
          <span aria-hidden="true">›</span>
          <span>{app.name}</span>
        </nav>

        <div className="app-head">
          <div className="app-head-media">
            <button type="button" className="app-hero-thumb" onClick={play} aria-label={`Play ${app.name}`}>
              <Thumb app={app} priority />
              <span className="app-hero-play">
                <PlayGlyph size={22} />
                Play
              </span>
            </button>
          </div>
          <div className="app-head-body">
            <h1 className="page-title app-title">{app.name}</h1>
            <p className="app-byline">
              by <a href={`/apps?author=${encodeURIComponent(app.author)}`}>{app.author}</a>
              {app.parent && (
                <>
                  {' '}
                  · remix of <a href={`/app/${app.parent.slug}`}>{app.parent.name}</a>
                </>
              )}
              {' · '}
              <span title={app.createdAt}>published {timeAgo(app.createdAt)}</span>
              {app.version > 1 && <> · updated {timeAgo(app.updatedAt)}</>}
            </p>
            <Badges
              capabilities={app.capabilities}
              execution={app.execution}
              official={official}
              external={external}
              hosting={app.hosting}
              backendRuntime={app.backendRuntime}
            />
            <div className="stats">
              <span className="stat">
                <Stars average={app.rating.average} count={app.rating.count} size={14} showCount={false} />
                <strong>{app.rating.count > 0 ? app.rating.average.toFixed(1) : '–'}</strong>
                <span className="stat-label">{app.rating.count} rating{app.rating.count === 1 ? '' : 's'}</span>
              </span>
              <span
                className="stat"
                title={
                  external
                    ? `Play pressed here ${app.runs} time${app.runs === 1 ? '' : 's'}`
                    : `Reported up by the runtime ${app.runs} time${app.runs === 1 ? '' : 's'}; Play pressed here ${app.launches ?? 0} time${app.launches === 1 ? '' : 's'}`
                }
              >
                <strong>{formatCount(app.runs)}</strong>
                <span className="stat-label">run{app.runs === 1 ? '' : 's'}</span>
              </span>
              {!external && (
                <span className="stat">
                  <strong>{formatCount(app.remixes)}</strong>
                  <span className="stat-label">remix{app.remixes === 1 ? '' : 'es'}</span>
                </span>
              )}
              <span className="stat">
                <strong>{formatCount(app.comments)}</strong>
                <span className="stat-label">comment{app.comments === 1 ? '' : 's'}</span>
              </span>
              {!external && (
                <span className="stat">
                  <strong>v{app.version}</strong>
                  <span className="stat-label">{formatBytes(app.size)}</span>
                </span>
              )}
            </div>
            <div className="app-actions">
              {external ? (
                <a className="cta cta-primary play-external" href={external.url} target="_blank" rel="noopener noreferrer" onClick={() => void recordRun(app.slug)}>
                  <PlayGlyph />
                  Play
                  <ExternalGlyph />
                </a>
              ) : (
                <a
                  className="cta cta-primary"
                  href={runUrl(app.slug)}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    play();
                  }}
                >
                  <PlayGlyph />
                  {app.hosting?.serverHosted ? (app.hosting.mode === 'hybrid' ? 'Play hosted' : 'Open hosted app') : 'Play'}
                </a>
              )}
              {!external && app.hosting?.serverHosted && app.hosting.browserSupported && (
                <a
                  className="cta"
                  href={runUrl(app.slug, { local: true })}
                  rel="nofollow"
                  onClick={() => void recordRun(app.slug)}
                  title="Download the .softn bundle and run frontend, backend and SQLite locally inside your browser sandbox"
                >
                  Run locally in browser
                </a>
              )}
              {!external && (
                <>
                  {remixUrl && (
                    <a className="cta" href={remixUrl} rel="nofollow">
                      Remix
                    </a>
                  )}
                  <button ref={sourceToggle} type="button" className="cta" onClick={() => setShowSource((s) => !s)} aria-expanded={showSource} aria-controls={showSource ? 'source' : undefined}>
                    {showSource ? 'Hide source' : 'View source'}
                  </button>
                  {app.urls.download && (
                    <a className="cta" href={app.urls.download} rel="nofollow" download={`${app.slug}.softn`}>
                      {app.hosting?.withholdBackend ? 'Download client' : 'Download'}
                    </a>
                  )}
                </>
              )}
              <ShareMenu url={app.urls.page} title={shareTitle} text={shareText} />
              {editable && (
                <a className="cta cta-edit" href={`/publish?update=${encodeURIComponent(app.slug)}`} rel="nofollow">
                  Update
                </a>
              )}
            </div>
            {external ? (
              <p className="app-edit-links muted">
                Plays at{' '}
                <a href={external.url} target="_blank" rel="noopener noreferrer">
                  {external.host}
                </a>
                , in a new tab. It is hosted there, so there is nothing here to download.
              </p>
            ) : (runtime || studio || builder) ? (
              <nav className="app-edit-links app-workspace-links muted" aria-label="Open this app in SoftN">
                {runtime && <a href={runtime} rel="nofollow" onClick={() => void recordRun(app.slug)}>Open in Runtime</a>}
                {studio && <a href={studio} rel="nofollow">Edit in Agent</a>}
                {builder && <a href={builder} rel="nofollow">Edit in Builder</a>}
              </nav>
            ) : null}
          </div>
        </div>

        <div className="app-columns">
          <div className="app-main">
            {app.description && (
              <section className="app-section">
                <h2 className="section-title">About</h2>
                <p className="app-desc">{app.description}</p>
              </section>
            )}
            {app.tags.length > 0 && (
              <div className="tags">
                {app.tags.map((t) => (
                  <a key={t} className="tag" href={`/apps?tag=${encodeURIComponent(t)}`}>
                    #{t}
                  </a>
                ))}
              </div>
            )}

            {!external && showSource && (
              <section className="app-section" id="source" tabIndex={-1} ref={sourcePanel} aria-labelledby="source-title">
                <div className="app-source-header">
                  <h2 id="source-title" className="section-title">Source</h2>
                  {app.versions.length > 1 && (
                    <select className="section-select" value={sourceVersion ?? app.version} onChange={(e) => setSourceVersion(Number(e.target.value))} aria-label="Version to read">
                      {app.versions.map((v) => (
                        <option key={v.version} value={v.version}>
                          v{v.version}
                        </option>
                      ))}
                    </select>
                  )}
                  <button type="button" className="link-btn" onClick={() => {
                    setShowSource(false);
                    sourceToggle.current?.focus();
                  }}>Back to app</button>
                </div>
                <p className="muted">
                  {app.hosting?.withholdBackend ? (
                    'Client-side files in this bundle (server backend code is withheld on the host).'
                  ) : (
                    <>
                      Every file in the bundle, as published.
                      {(studio || builder) && <> Open this version in {studio && <a href={sourceEditorUrl(studio)}>Agent</a>}{studio && builder && ' or '}
                        {builder && <a href={sourceEditorUrl(builder)}>Builder</a>} to change it.</>}
                    </>
                  )}
                </p>
                <SourceViewer slug={app.slug} version={revision?.version ?? sourceVersion} main={app.manifest?.main} />
              </section>
            )}

            <Comments slug={app.slug} onCount={(n) => setApp((a) => (a ? { ...a, comments: n } : a))} />
          </div>

          <aside className="app-side">
            <section className="side-card">
              <h2 className="side-title">Rate it</h2>
              <StarInput mine={rating?.mine ?? null} onRate={onRate} busy={rateBusy} />
              {rateError && <p className="form-error">{rateError}</p>}
              <div className="breakdown" aria-label="Rating breakdown">
                {[5, 4, 3, 2, 1].map((n) => {
                  const count = breakdown[String(n) as '1' | '2' | '3' | '4' | '5'] ?? 0;
                  return (
                    <div key={n} className="breakdown-row">
                      <span className="breakdown-n">{n}</span>
                      <span className="breakdown-bar">
                        <span className="breakdown-fill" style={{ width: `${(count / maxBreak) * 100}%` }} />
                      </span>
                      <span className="breakdown-count">{count}</span>
                    </div>
                  );
                })}
              </div>
            </section>

            {external && (
              <section className="side-card">
                <h2 className="side-title">Where it plays</h2>
                <p className="muted">
                  On its own site,{' '}
                  <a href={external.url} target="_blank" rel="noopener noreferrer">
                    {external.host}
                  </a>
                  . The directory lists it and opens it; it does not run it in the zipp sandbox, so it makes no claims about what that page reaches.
                </p>
              </section>
            )}
            {!external && (
            <section className="side-card">
              <h2 className="side-title">How it runs</h2>
              {app.hosting?.serverHosted ? (
                <p className="muted">
                  {app.hosting.mode === 'hybrid'
                    ? `Hosted on SoftN inside ZIPP safe-sandbox${app.backendRuntime ? ` (${app.backendRuntime.toUpperCase()} + shared WAL SQLite)` : ''} — or choose "Run locally in browser" to download the .softn bundle and run everything privately in your browser sandbox.`
                    : `Hosted on SoftN inside ZIPP safe-sandbox${app.backendRuntime ? ` (${app.backendRuntime.toUpperCase()} + shared WAL SQLite)` : ''}. Backend code never runs on native OS PHP or shell.${app.hosting.withholdBackend ? ' Server source files stay server-side.' : ''}`}
                </p>
              ) : (
                <p className="muted">
                  Runs completely inside your browser sandbox. Your browser downloads the single <code>.softn</code> file and runs{' '}
                  {app.backendRuntime
                    ? `the frontend, ${app.backendRuntime.toUpperCase()} backend, and SQLite database locally in IndexedDB`
                    : 'the app locally'}{' '}
                  — nothing executes on the server.
                </p>
              )}
            </section>
            )}
            {!external && (
            <section className="side-card">
              <h2 className="side-title">What it asks for</h2>
              <ul className="side-list">
                <li>
                  <span className="badge-dot" aria-hidden="true" /> Runs in the zipp sandbox: no DOM, no filesystem, no ambient network.
                </li>
                {app.capabilities.length === 0 && <li>Declares no capabilities at all.</li>}
                {app.capabilities.map((c) => {
                  const info = describeCapability(c);
                  const policies = c === 'storage' ? Object.entries(app.storagePolicies ?? {}) : [];
                  return (
                    <li key={c}>
                      <strong>{info.label}</strong> — {info.summary}.
                      {policies.length > 0 && (
                        <ul className="side-sublist">
                          {policies.map(([collection, policy]) => {
                            const p = describeStoragePolicy(policy);
                            return (
                              <li key={collection} title={p.summary}>
                                <code>{collection === '*' ? 'every other collection' : collection}</code>: {p.label}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
              {app.capabilities.length > 0 && (
                <p className="muted">
                  {/* A declaration is a request. The bundle wrote it; the runtime
                      decides, per capability, after asking, and only where the
                      device has the thing at all — unless the site owner has
                      vouched for the app, in which case the page says so, since
                      a visitor who sees no bar should know why. */}
                  {app.trusted
                    ? 'These are what the bundle declares. The site owner has marked this app trusted, so it runs with each of them granted from the start, without asking — on a device that has it.'
                    : 'These are what the bundle declares. The runtime grants each one only when you allow it, on a device that has it.'}
                </p>
              )}
              {canStore && (
                <p className="muted">
                  Stored here so far: {app.storage.records} record{app.storage.records === 1 ? '' : 's'} in {app.storage.collections} collection
                  {app.storage.collections === 1 ? '' : 's'}
                  {app.storage.keys > 0 ? `, ${app.storage.keys} key${app.storage.keys === 1 ? '' : 's'}` : ''} ({formatBytes(app.storage.bytes)}).
                </p>
              )}
            </section>
            )}

            {(app.lineage.length > 0 || app.remixList.length > 0 || (editable && (app.hiddenRemixes?.length ?? 0) > 0)) && (
              <section className="side-card">
                <h2 className="side-title">Lineage</h2>
                {app.lineage.length > 0 && (
                  <p className="side-lineage">
                    {[...app.lineage].reverse().map((l) => (
                      <React.Fragment key={l.slug}>
                        <a href={`/app/${l.slug}`}>{l.name}</a>
                        <span aria-hidden="true"> → </span>
                      </React.Fragment>
                    ))}
                    <strong>{app.name}</strong>
                  </p>
                )}
                {app.remixList.length > 0 && (
                  <>
                    <p className="muted">
                      {app.remixes} remix{app.remixes === 1 ? '' : 'es'} of this app:
                    </p>
                    <ul className="side-list">
                      {app.remixList.map((r) => (
                        <li key={r.slug}>
                          <a href={`/app/${r.slug}`}>{r.name}</a> <span className="muted">by {r.author}</span>
                          {editable && (
                            <>
                              {' '}
                              <button
                                type="button"
                                className="link-btn"
                                disabled={remixBusy}
                                aria-label={`Hide ${r.name} from this page`}
                                onClick={() => void setHiddenRemixes([...(app.hiddenRemixes ?? []), r.slug])}
                              >
                                Hide
                              </button>
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {editable && (app.hiddenRemixes?.length ?? 0) > 0 && (
                  <>
                    <p className="muted">Hidden from this page by you, and not counted:</p>
                    <ul className="side-list">
                      {(app.hiddenRemixes ?? []).map((hidden) => (
                        <li key={hidden}>
                          <a href={`/app/${hidden}`}>{hidden}</a>{' '}
                          <button
                            type="button"
                            className="link-btn"
                            disabled={remixBusy}
                            aria-label={`Show ${hidden} on this page again`}
                            onClick={() => void setHiddenRemixes((app.hiddenRemixes ?? []).filter((s) => s !== hidden))}
                          >
                            Show
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {remixError && <p className="form-error" role="alert">{remixError}</p>}
              </section>
            )}

            {!external && (
            <section className="side-card">
              <h2 className="side-title">Versions</h2>
              <ul className="side-list">
                {app.versions.map((v) => (
                  <li key={v.version}>
                    <a href={`${v.bundle}&download=1`} download={`${app.slug}-v${v.version}.softn`}>
                      v{v.version}
                    </a>{' '}
                    <span className="muted">
                      {v.manifestVersion && `(${v.manifestVersion}) `}
                      {formatDate(v.createdAt)} · {formatBytes(v.size)}
                    </span>
                    {v.notes && <div className="side-note">{v.notes}</div>}
                  </li>
                ))}
              </ul>
              {app.manifest && (
                <p className="muted">
                  Entry <code>{app.manifest.main}</code>
                  {Object.entries(app.manifest.files).length > 0 && (
                    <>
                      {' · '}
                      {Object.entries(app.manifest.files)
                        .map(([k, n]) => `${n} ${k}`)
                        .join(', ')}
                    </>
                  )}
                </p>
              )}
            </section>
            )}

            <section className="side-card">
              <h2 className="side-title">{external ? 'Listed from elsewhere' : editable ? 'Yours' : 'Yours to update?'}</h2>
              {external ? (
                <p className="muted">
                  This listing points at a SoftN app on its own site. The site administrator keeps it; the app itself is updated where it lives.
                </p>
              ) : editable ? (
                <p className="muted">
                  This browser holds the edit key. <a href={`/publish?update=${encodeURIComponent(app.slug)}`}>Publish a new version</a>, change the listing,
                  replace the screenshot or take it down.
                </p>
              ) : official ? (
                <p className="muted">
                  {app.hosting?.withholdBackend ? (
                    'This one ships with the site. Its server backend is hosted privately, so remixing is disabled.'
                  ) : remixUrl ? (
                    <>
                      This one ships with the site. To make it yours, <a href={remixUrl}>remix it</a>.
                    </>
                  ) : 'This one ships with the site.'}
                </p>
              ) : (
                <p className="muted">
                  Publishing handed out an edit key. With it, <a href={`/publish?update=${encodeURIComponent(app.slug)}`}>publish a new version</a> or change
                  the listing.{remixUrl && <> Without it, <a href={remixUrl}>remix</a> instead.</>}
                </p>
              )}
            </section>
          </aside>
        </div>

        <Related app={app} categories={categories} />
      </div>
    </main>
  );
}
