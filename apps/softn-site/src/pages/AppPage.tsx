import { withRemix } from '@softn/bundle-format/links';
import React, { useEffect, useRef, useState } from 'react';
import { ApiError, getApp, getRating, listApps, rate, recordRun, updateListing, type AppCard as AppCardData, type AppDetail, type Category, type Rating } from '../lib/api';
import { savedKey } from '../lib/keyStore';
import { launchApp } from '../lib/launch';
import { playAheadProps, playAheadWhenIdle } from '../lib/playAhead';
import { formatBytes, formatCount, formatDate, timeAgo } from '../lib/format';
import { runtimeAppUrl } from '../lib/appUrls';
import { backendName, ownServer, trustLine, usesHostedService } from '../lib/trust';
import type { Route } from '../lib/router';
import { applyMeta, metaFor, setDescription, setImage, setTitle } from '../lib/meta';
import { AppGrid, Thumb } from '../components/directory/AppCard';
import { StarInput, Stars } from '../components/directory/Stars';
import { MenuButton } from '../components/directory/MenuButton';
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

/**
 * How the app runs, for the side of the page: where its code is, and where
 * what it saves ends up. A hosted app keeps data on a server, and one that
 * shares records keeps those on this site; neither is told it stays put.
 */
function HowItRuns({ app }: { app: AppDetail }): React.ReactElement {
  const backend = app.backendRuntime ? backendName(app.backendRuntime) : null;
  const own = ownServer(app.hosting);
  if (own) {
    return <p className="muted">Part of this app runs on {own}, a server its publisher chose. SoftN does not run that server or check what it does.</p>;
  }
  if (app.hosting?.serverHosted) {
    return (
      <p className="muted">
        Part of this app runs on a SoftN server, in a sandbox{backend && <>: its {backend} backend and its database</>}. What people save in it is kept there.
        {app.hosting.mode === 'hybrid' && ' “Play on this device” runs all of it in your browser instead, with data of its own.'}
        {app.hosting.withholdBackend && ' The part that runs on the server is not in the download.'}
      </p>
    );
  }
  const staysHere = !app.capabilities.includes('net') && !usesHostedService(app.capabilities);
  return (
    <p className="muted">
      Your browser downloads one .softn file ({formatBytes(app.size)}) and runs it on your device{backend && <>, with its {backend} backend and database</>}. Nothing runs on a server.
      {app.capabilities.includes('storage') && ' The records it shares are kept on this site.'}
      {staysHere && ' Anything it saves stays on this device.'}
    </p>
  );
}

/** The mark on a button that opens a list. */
function Chevron(): React.ReactElement {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m2 3.5 3 3 3-3" />
    </svg>
  );
}

function MoreGlyph(): React.ReactElement {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
      <circle cx="4" cy="9" r="1.5" />
      <circle cx="9" cy="9" r="1.5" />
      <circle cx="14" cy="9" r="1.5" />
    </svg>
  );
}

/** A count that says something: nothing is drawn for none. */
function Stat({ n, noun, title }: { n: number; noun: string; title?: string }): React.ReactElement | null {
  if (n <= 0) return null;
  return (
    <span className="stat" title={title}>
      <strong>{formatCount(n)}</strong> <span className="stat-label">{n === 1 ? noun : noun === 'remix' ? 'remixes' : `${noun}s`}</span>
    </span>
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
            More in {category?.name ?? 'this category'}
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
  const playsHere = app && !app.external ? app.slug : null;
  const appSize = app?.size ?? 0;
  useEffect(() => (playsHere ? playAheadWhenIdle({ slug: playsHere, size: appSize }) : undefined), [playsHere, appSize]);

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
      <main id="main" className="app-page app-page-loading">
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
  const rated = app.rating.count > 0 || Object.values(breakdown).some((n) => n > 0);
  const external = app.external;
  // A linked app has no bundle, so its bundle links are null; the page only
  // renders them when they exist, and these are what it renders.
  const remixUrl = !app.hosting?.withholdBackend && app.urls.remix || undefined;
  const studio = app.urls.studio;
  const builder = !app.manifest?.applicationRuntime && app.urls.builder;
  // Keep the source panel's editor links on the revision being read, even
  // when another version is published while the listing is open.
  const revision = app.versions.find(v => v.version === (sourceVersion ?? app.version));
  const remixOf = app.slug;
  function sourceEditorUrl(editor: string): string {
    if (!revision?.bundle) return editor;
    const url = new URL(editor, window.location.href);
    url.searchParams.set('open', revision.bundle);
    // Whoever holds the key is changing their own app, not making a copy of it.
    return editable ? url.href : withRemix(url.href, remixOf);
  }
  // The regular Play page runs just this app. Opening the same listing in
  // Runtime also keeps it there, beside the visitor's other apps.
  const runtime = app.urls.runtime && `${app.urls.runtime}${app.urls.runtime.includes('?') ? '&' : '?'}back=${encodeURIComponent(app.urls.page)}`;

  return (
    <main id="main" className="app-page">
      <div className="wrap">
        <nav className="crumbs" aria-label="Breadcrumb">
          <a href="/apps">Apps</a>
          <span aria-hidden="true">›</span>
          {category ? (
            <a href={`/apps?category=${encodeURIComponent(category.id)}`}>
              {category.name}
            </a>
          ) : (
            <a href="/apps">All</a>
          )}
          {app.subcategory && (
            <>
              <span aria-hidden="true">›</span>
              <a href={`/apps?category=${encodeURIComponent(app.category)}&subcategory=${encodeURIComponent(app.subcategory)}`}>
                {subcategory?.name ?? app.subcategory}
              </a>
            </>
          )}
        </nav>

        <div className="app-head">
          <div className="app-head-media">
            {/* The Play button beside the picture is the one a keyboard and a screen reader find. */}
            <button type="button" className="app-hero-thumb" onClick={play} tabIndex={-1} aria-hidden="true">
              <Thumb app={app} priority sizes="(max-width: 820px) calc(100vw - 2.5rem), min(32rem, 42vw)" />
              <span className="app-hero-play">
                <PlayGlyph size={20} />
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
                  · Remix of <a href={`/app/${app.parent.slug}`}>{app.parent.name}</a>
                </>
              )}
              {' · '}
              <span title={app.createdAt}>published {timeAgo(app.createdAt)}</span>
              {app.version > 1 && <> · updated {timeAgo(app.updatedAt)}</>}
            </p>
            {(app.rating.count > 0 || app.runs > 0 || app.comments > 0 || (!external && app.remixes > 0)) && (
              <div className="stats">
                {app.rating.count > 0 && (
                  <span className="stat">
                    <Stars average={app.rating.average} count={app.rating.count} size={14} showCount={false} />
                    <strong>{app.rating.average.toFixed(1)}</strong>
                    <span className="stat-label">{app.rating.count} rating{app.rating.count === 1 ? '' : 's'}</span>
                  </span>
                )}
                <Stat n={app.runs} noun="run" title={external ? undefined : `Play was pressed here ${app.launches ?? 0} time${app.launches === 1 ? '' : 's'}`} />
                {!external && <Stat n={app.remixes} noun="remix" />}
                <Stat n={app.comments} noun="comment" />
              </div>
            )}
            <p className="app-trust">{trustLine(app)}</p>
            <div className="app-actions">
              {external ? (
                <a className="cta cta-primary app-play play-external" href={external.url} target="_blank" rel="noopener noreferrer" onClick={() => void recordRun(app.slug)}>
                  <PlayGlyph />
                  Play
                  <ExternalGlyph />
                </a>
              ) : (
                <a
                  className="cta cta-primary app-play"
                  href={runUrl(app.slug)}
                  {...playAheadProps(app)}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    play();
                  }}
                >
                  <PlayGlyph />
                  Play
                </a>
              )}
              {!external && app.hosting?.serverHosted && app.hosting.browserSupported && (
                <a
                  className="cta"
                  href={runUrl(app.slug, { local: true })}
                  rel="nofollow"
                  onClick={() => void recordRun(app.slug)}
                  title="Runs all of the app in your browser, with data of its own"
                >
                  Play on this device
                </a>
              )}
              {!external && remixUrl && (studio || builder) ? (
                <MenuButton label={<>Remix <Chevron /></>} menuLabel="Make a copy to change">
                  {(close) => (
                    <>
                      {studio && (
                        <a className="popover-item" href={withRemix(studio, app.slug)} rel="nofollow" onClick={() => close()}>
                          Change it with AI
                          <span className="popover-note">Opens a copy in Agent</span>
                        </a>
                      )}
                      {builder && (
                        <a className="popover-item" href={withRemix(builder, app.slug)} rel="nofollow" onClick={() => close()}>
                          Change it by hand
                          <span className="popover-note">Opens a copy in Builder</span>
                        </a>
                      )}
                      <div className="popover-sep" />
                      <a className="popover-item" href={remixUrl} rel="nofollow" onClick={() => close(true)}>
                        I already have my version
                        <span className="popover-note">Publish it, with credit to {app.name}</span>
                      </a>
                    </>
                  )}
                </MenuButton>
              ) : !external && remixUrl ? (
                <a className="cta" href={remixUrl} rel="nofollow">
                  Remix
                </a>
              ) : null}
              <ShareMenu url={app.urls.page} title={shareTitle} text={shareText} />
              {!external && (
                <MenuButton className="app-more-menu" name="More" menuLabel="More for this app" buttonRef={sourceToggle} label={<MoreGlyph />}>
                  {(close) => (
                    <>
                      <button
                        type="button"
                        className="popover-item"
                        onClick={() => {
                          // Opening it moves focus to the source; closing it leaves focus on this menu's button.
                          close(!showSource);
                          setShowSource((shown) => !shown);
                        }}
                      >
                        {showSource ? 'Hide source' : 'View source'}
                      </button>
                      {app.urls.download && (
                        <a className="popover-item" href={app.urls.download} rel="nofollow" download={`${app.slug}.softn`} onClick={() => close()}>
                          Download .softn
                          {app.hosting?.withholdBackend && <span className="popover-note">Without the part that runs on the server</span>}
                        </a>
                      )}
                      {runtime && (
                        <a className="popover-item" href={runtime} rel="nofollow" onClick={() => { void recordRun(app.slug); close(); }}>
                          Open in Runtime
                          <span className="popover-note">Keeps it with your other apps</span>
                        </a>
                      )}
                    </>
                  )}
                </MenuButton>
              )}
              {editable && (
                <a className="cta" href={`/publish?update=${encodeURIComponent(app.slug)}`} rel="nofollow">
                  Update
                </a>
              )}
            </div>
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
                    'The files that run in your browser. The part that runs on the server is not published.'
                  ) : (
                    <>
                      Every file in the app, as published.
                      {(studio || builder) && <> Open this version in {studio && <a href={sourceEditorUrl(studio)}>Agent</a>}{studio && builder && ' or '}
                        {builder && <a href={sourceEditorUrl(builder)}>Builder</a>} to change it.</>}
                    </>
                  )}
                </p>
                <SourceViewer slug={app.slug} version={revision?.version ?? sourceVersion} main={app.manifest?.main} />
              </section>
            )}
          </div>

          <aside className="app-side">
            {external ? (
              <section className="side-section">
                <h2 className="side-title">Where it plays</h2>
                <p className="muted">
                  On its own site,{' '}
                  <a href={external.url} target="_blank" rel="noopener noreferrer">
                    {external.host}
                  </a>
                  . SoftN lists it and opens it. It does not run in the SoftN sandbox, and SoftN does not check what that site does.
                </p>
              </section>
            ) : (
              <>
                <section className="side-section">
                  <h2 className="side-title">What it asks for</h2>
                  {app.capabilities.length === 0 ? (
                    <p className="muted">Nothing.</p>
                  ) : (
                    <ul className="side-list">
                      {app.capabilities.map((c) => {
                        const info = describeCapability(c);
                        const policies = c === 'storage' ? Object.entries(app.storagePolicies ?? {}) : [];
                        return (
                          <li key={c}>
                            <strong>{info.label}</strong>: {info.summary}.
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
                  )}
                  <p className="muted">
                    {/* A declaration is a request. The runtime decides, per capability, after
                        asking, and only where the device has the thing at all, unless the site
                        owner has vouched for the app: a visitor who is not asked should know why. */}
                    {app.capabilities.length > 0 &&
                      (app.trusted
                        ? 'The site owner trusts this app, so these are allowed from the start, without asking. '
                        : `${app.capabilities.length === 1 ? 'It' : 'Each one'} is allowed only when you say so. `)}
                    On its own, an app cannot read your files, see your other tabs or contact other websites.
                    {app.capabilities.length > 0 && !app.capabilities.includes('net') && ' This one does not ask to contact other websites.'}
                  </p>
                  {canStore && (app.storage.records > 0 || app.storage.keys > 0) && (
                    <p className="muted">
                      Stored here so far: {app.storage.records} record{app.storage.records === 1 ? '' : 's'} in {app.storage.collections} collection
                      {app.storage.collections === 1 ? '' : 's'}
                      {app.storage.keys > 0 ? `, ${app.storage.keys} key${app.storage.keys === 1 ? '' : 's'}` : ''} ({formatBytes(app.storage.bytes)}).
                    </p>
                  )}
                </section>
                <section className="side-section">
                  <h2 className="side-title">How it runs</h2>
                  <HowItRuns app={app} />
                </section>
              </>
            )}
            <section className="side-section">
              <h2 className="side-title">Rate it</h2>
              <StarInput mine={rating?.mine ?? null} onRate={onRate} busy={rateBusy} />
              {rateError && <p className="form-error">{rateError}</p>}
              {rated && <div className="breakdown" role="group" aria-label="Rating breakdown">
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
              </div>}
            </section>
          </aside>

          <div className="app-rest">
            <Comments slug={app.slug} onCount={(n) => setApp((a) => (a ? { ...a, comments: n } : a))} />

            {(app.lineage.length > 0 || app.remixList.length > 0 || (editable && (app.hiddenRemixes?.length ?? 0) > 0)) && (
              <section className="app-section">
                <h2 className="section-title">Remixes</h2>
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
            <section className="app-section">
              <h2 className="section-title">Versions</h2>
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

            </section>
            )}

            {/* The apps that ship with the site have no key: there is nobody to tell about one. */}
            {(external || editable || !official) && (
              <section className="app-section">
                <h2 className="section-title">{external ? 'Listed from elsewhere' : editable ? 'Yours' : 'Is this your app?'}</h2>
                {external ? (
                  <p className="muted">This listing points at an app on its own site. The site administrator keeps the listing; the app is updated where it lives.</p>
                ) : editable ? (
                  <p className="muted">
                    This browser holds the edit key. <a href={`/publish?update=${encodeURIComponent(app.slug)}`}>Publish a new version</a>, change the listing, replace the
                    picture or take it down.
                  </p>
                ) : (
                  <p className="muted">
                    Publishing it gave you an edit key. With it you can <a href={`/publish?update=${encodeURIComponent(app.slug)}`}>publish a new version</a> or change the listing.
                  </p>
                )}
              </section>
            )}
          </div>
        </div>

        <Related app={app} categories={categories} />
      </div>
    </main>
  );
}
