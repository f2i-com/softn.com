import React from 'react';
import { usePicture } from '@softn/brand';
import { thumbSrcSet } from '@softn/bundle-format/links';
import type { AppCard as AppCardData, Category } from '../../lib/api';
import { recordRun } from '../../lib/api';
import { playAheadProps } from '../../lib/playAhead';
import { runtimeAppUrl } from '../../lib/appUrls';
import { formatCount, runsLabel } from '../../lib/format';
import { ExternalGlyph, PlayGlyph } from '../glyphs';
import { Stars } from './Stars';

/** How wide a card draws its picture. */
const CARD_SIZES = '(max-width: 480px) 84px, 108px';

/**
 * The app's picture. A real screenshot fills the frame; an icon sits on the
 * app's own colour; an app with neither gets its initial on that colour, so
 * a grid of them still reads as a shelf of apps and not a shelf of holes.
 * `sizes` says how wide the frame is, so that the browser can take a copy to fit.
 * A wheel turns in the frame until the picture is there.
 */
export function Thumb({ app, className = '', loading = 'lazy', priority = false, sizes = CARD_SIZES }: {
  app: Pick<AppCardData, 'name' | 'primary' | 'thumbnail' | 'thumbnailKind'>;
  className?: string;
  loading?: 'eager' | 'lazy';
  priority?: boolean;
  sizes?: string;
}): React.ReactElement {
  // The smaller copies first, then the picture itself, then the letter.
  const [lost, setLost] = React.useState<{ url: string; copies: boolean }>();
  const { waiting, img } = usePicture(app.thumbnail, priority);
  const failed = lost?.url === app.thumbnail ? lost : undefined;
  const ground = { background: app.primary ?? '#2a3040' };
  if (app.thumbnail && failed?.copies !== false && (app.thumbnailKind === 'image' || app.thumbnailKind === 'icon')) {
    const isIcon = app.thumbnailKind === 'icon';
    const srcSet = isIcon || failed ? undefined : thumbSrcSet(app.thumbnail);
    return (
      <div className={`thumb thumb-${app.thumbnailKind} ${className}`} style={ground} data-waiting={waiting ? (priority ? 'already' : '') : undefined}>
        {/* The set before the address: WebKit starts on `src` as soon as it is there. */}
        <img
          key={String(Boolean(failed))}
          {...img}
          {...(srcSet ? { sizes, srcSet } : {})}
          src={app.thumbnail}
          alt=""
          width={isIcon ? 256 : 640}
          height={isIcon ? 256 : 400}
          loading={priority ? 'eager' : loading}
          {...(priority ? ({ fetchpriority: 'high' } as Record<string, string>) : {})}
          decoding="async"
          onError={() => setLost({ url: app.thumbnail, copies: Boolean(srcSet) })}
        />
      </div>
    );
  }
  return (
    <div className={`thumb thumb-letter ${className}`} style={ground} aria-hidden="true">
      <span>{(app.name.trim().charAt(0) || '?').toUpperCase()}</span>
    </div>
  );
}

/**
 * The one way an app runs from the directory: straight into the runtime,
 * with the count bumped on the way out. The runtime's Close brings the
 * visitor back to the app's page.
 *
 * A linked app plays on its own site instead: a real link, in a new tab,
 * so the directory stays behind it and the browser's own link behaviours
 * (middle-click, copy address) all do the expected thing.
 */
function PlayLink({ app, className, children }: { app: AppCardData; className: string; children: React.ReactNode }): React.ReactElement {
  if (app.external) {
    return (
      <a
        className={`${className} play-external`}
        href={app.external.url}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => void recordRun(app.slug)}
        aria-label={`Play ${app.name} on ${app.external.host} (opens in a new tab)`}
        title={`Opens ${app.external.host} in a new tab`}
      >
        {children}
        <ExternalGlyph size={11} />
      </a>
    );
  }
  return (
    <a className={className} href={runtimeAppUrl(app.slug)} onClick={() => void recordRun(app.slug)} aria-label={`Play ${app.name}`} {...playAheadProps(app)}>
      {children}
    </a>
  );
}

/**
 * One app, as a row of the list: its picture small at the left, then its name,
 * what it does, and Play at the right. The name is the link to
 * the app's page and stretches over the whole row; Play is a second link,
 * straight into the runtime, because the first thing most visitors want to do
 * with an app is run it, and it is on the row all the time: it used to be a
 * pill that appeared over the picture under a mouse, so a visitor who had not
 * hovered saw a wall of pictures and no way to run one.
 *
 * A row and not a card with a picture across its top: a phone showed two apps
 * a screen and the directory's twenty-three were eleven screens long; a laptop
 * showed eight. Rows show a screenful at once, and the app's own page has the
 * picture large.
 *
 * The line under the description says what a visitor decides on: what kind of
 * app it is, how it is rated and how much it is played, and who made it, unless
 * everything in the list has the one author. A count
 * of nothing is not shown, and neither is the usual case: an app stays on the
 * device unless its card says "uses internet", "hosted on SoftN" or the
 * address it plays at.
 */
export function AppCard({ app, category, showAuthor = true }: { app: AppCardData; category?: Category; showAuthor?: boolean }): React.ReactElement {
  const subcategory = app.subcategory ? category?.subcategories?.find((s) => s.slug === app.subcategory) : undefined;
  const usesNet = !app.external && app.capabilities.includes('net');
  const hosted = !app.external && Boolean(app.hosting?.serverHosted);
  return (
    <article className="app-card">
      <div className="app-card-media">
        <Thumb app={app} />
      </div>
      <div className="app-card-body">
        <a className="app-card-link app-card-name" href={app.urls.page}>
          {app.name}
        </a>
        <p className="app-card-desc">{app.description || 'No description yet.'}</p>
      </div>
      {/* The word is drawn where there is room for it; a phone's row has the
          glyph alone, and the link's name says the rest either way. */}
      <PlayLink app={app} className="app-card-play">
        <PlayGlyph size={12} />
        <span className="app-card-play-label">Play</span>
      </PlayLink>
      <div className="app-card-meta">
        <div className="app-card-facts">
          {showAuthor && <span className="app-card-stat app-card-author">{app.author}</span>}
          {app.parent && <span className="app-card-stat app-card-remix">remix of {app.parent.name}</span>}
          {category && (
            <span className="app-card-stat app-card-cat">
              {category.name}
              {subcategory ? ` · ${subcategory.name}` : app.subcategory ? ` · ${app.subcategory}` : ''}
            </span>
          )}
          {app.rating.count > 0 && (
            <span className="app-card-stat app-card-rating">
              <Stars average={app.rating.average} count={app.rating.count} size={12} showCount={false} />
              {app.rating.average.toFixed(1)}
            </span>
          )}
          {app.runs > 0 && <span className="app-card-stat">{runsLabel(app.runs)}</span>}
          {app.remixes > 0 && (
            <span className="app-card-stat">
              {formatCount(app.remixes)} {app.remixes === 1 ? 'remix' : 'remixes'}
            </span>
          )}
          {app.external && (
            <span className="app-card-stat app-card-linked" title={`Plays at ${app.external.host}, in a new tab`}>
              <ExternalGlyph size={11} />
              {app.external.host}
            </span>
          )}
        </div>
        {(hosted || usesNet) && (
          <div className="app-card-badges">
            {hosted && (
              <span
                className="app-card-stat app-card-hosting"
                title={
                  app.hosting?.mode === 'hybrid'
                    ? 'Part of this app runs on a SoftN server, and its data can be shared between people. It can run on your device alone too'
                    : 'Part of this app runs on a SoftN server, and its data can be shared between people'
                }
              >
                hosted on SoftN
              </span>
            )}
            {usesNet && (
              <span className="app-card-stat app-card-net" title="Asks to contact other websites. You are asked before it does">
                uses internet
              </span>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

export function AppGrid({
  apps,
  categories,
  skeleton = 0,
  loading = false,
  short = false,
}: {
  apps: AppCardData[];
  categories: Category[];
  skeleton?: number;
  loading?: boolean;
  /** A sample of a list, not the list: a phone shows its first six rows. */
  short?: boolean;
}): React.ReactElement {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const oneAuthor = apps.length > 1 && apps.every((app) => app.author === apps[0].author);
  return (
    <div className={`app-grid${short ? ' app-grid-short' : ''}${loading && apps.length > 0 ? ' app-grid-loading' : ''}`} aria-busy={loading}>
      {apps.map((app) => (
        <AppCard key={app.slug} app={app} category={byId.get(app.category)} showAuthor={!oneAuthor} />
      ))}
      {apps.length === 0 &&
        Array.from({ length: skeleton }, (_, i) => (
          <div key={`s${i}`} className="app-card app-card-skeleton" aria-hidden="true">
            <div className="app-card-media">
              <div className="thumb" />
            </div>
            <div className="app-card-body">
              <span className="app-card-name">&nbsp;</span>
              <p className="app-card-desc">&nbsp;</p>
            </div>
            <div className="app-card-meta">
              <span className="app-card-stat">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</span>
            </div>
          </div>
        ))}
    </div>
  );
}

/**
 * The apps the shelf below draws, of a list in order: the lead and four small
 * ones, or the lead and two when there are fewer than five. The front page
 * asks so that the list under its shelf can leave these out.
 */
export function shelfApps(apps: AppCardData[]): AppCardData[] {
  if (apps.length < 3) return [];
  return apps.slice(0, apps.length - 1 >= 4 ? 5 : 3);
}

/**
 * Which apps lead the directory. Played a lot, rated well, and with a
 * picture to show for it — a screenshot counts for more than an icon, and
 * an icon for more than a letter, because this is the shelf a first-time
 * visitor sees. Ties go to the app that bothered to describe itself.
 */
export function pickFeatured(apps: AppCardData[], count = 5): AppCardData[] {
  const score = (a: AppCardData) =>
    Math.log1p(a.runs) +
    (a.rating.average * Math.min(a.rating.count, 5)) / 5 +
    (a.thumbnailKind === 'image' ? 1.25 : a.thumbnailKind === 'icon' ? 0.4 : 0) +
    (a.description ? 0.25 : 0);
  return [...apps].sort((x, y) => score(y) - score(x)).slice(0, count);
}

/**
 * The shelf by hand: apps of different kinds, a game that opens well on a phone first, and what each one is. It says
 * more to a newcomer than the most played few, which are alike in a young directory. A directory that does not have
 * them, or has them far down its list, is ranked instead.
 */
const CHOSEN: ReadonlyArray<{ slug: string; is: string }> = [
  { slug: 'outerstead', is: 'A strategy game: keep four settlers alive on a far world' },
  { slug: 'salon-beauty-studio', is: 'Salon appointments' },
  { slug: 'potato-peeler', is: '3D kitchen game' },
  { slug: 'job-invoice-management', is: 'Quotes and invoices' },
  { slug: 'customer-service', is: 'Support tickets' },
];

/** The apps for the shelf, of the most played: the ones chosen by hand that are here, in that order, and then the ranking of the first dozen. */
export function chooseShelf(apps: AppCardData[], count = 5): AppCardData[] {
  const chosen = CHOSEN.flatMap(({ slug }) => apps.find((app) => app.slug === slug) ?? []);
  return [...chosen, ...pickFeatured(apps.slice(0, 12).filter((app) => !chosen.includes(app)), count)].slice(0, count);
}

/** What an app is, in a few words: the hand's, or the kind the directory files it under. */
function whatItIs(app: AppCardData, category: Category | undefined): string {
  return CHOSEN.find(({ slug }) => slug === app.slug)?.is
    ?? category?.subcategories?.find((s) => s.slug === app.subcategory)?.name
    ?? category?.name ?? '';
}

/** Reserve the same shelf layout while the directory is loading. */
export function FeaturedSkeleton(): React.ReactElement {
  return (
    <div className="featured" aria-hidden="true">
      <p className="featured-heading">Featured apps</p>
      <div className="featured-lead featured-skeleton">
        <div className="thumb" data-waiting="" />
        <div className="featured-body" />
      </div>
      <div className="featured-picks">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="featured-pick featured-skeleton">
            <div className="thumb" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** How wide the shelf's first picture is: the page on a phone, and its half of it where the box stands beside it. */
const LEAD_SIZES = '(max-width: 979px) 100vw, 50vw';

/** Has the browser fetch the shelf's first picture, in the size the shelf will ask for, before the shelf is drawn. */
export function fetchLeadPicture(shelf: AppCardData[]): void {
  const lead = shelfApps(shelf)[0];
  if (!lead?.thumbnail || lead.thumbnailKind === 'placeholder') return;
  const picture = new Image();
  picture.setAttribute('fetchpriority', 'high');
  const srcSet = lead.thumbnailKind === 'image' ? thumbSrcSet(lead.thumbnail) : undefined;
  if (srcSet) {
    picture.sizes = LEAD_SIZES;
    picture.srcset = srcSet;
  }
  picture.src = lead.thumbnail;
}

/** A featured app, its picture as it is, and up to four more, each with its own Play. */
export function Featured({ apps, categories }: { apps: AppCardData[]; categories: Category[] }): React.ReactElement | null {
  const shown = shelfApps(apps);
  if (shown.length === 0) return null;
  const byId = new Map(categories.map((c) => [c.id, c]));
  const [lead, ...small] = shown;
  const chosen = CHOSEN.some(({ slug }) => slug === lead.slug);
  return (
    <section className="featured" aria-labelledby="featured-title">
      <h2 id="featured-title" className="featured-heading">Featured apps</h2>
      <article className="featured-lead">
        <Thumb app={lead} loading="eager" priority sizes={LEAD_SIZES} />
        <div className="featured-body">
          <a className="featured-link featured-name" href={lead.urls.page}>
            {lead.name}
          </a>
          <p className="featured-is">{chosen ? whatItIs(lead, undefined) : lead.description || whatItIs(lead, byId.get(lead.category))}</p>
        </div>
        <PlayLink app={lead} className="cta featured-play">
          <PlayGlyph size={14} />
          Play
        </PlayLink>
      </article>
      <div className="featured-picks">
        {small.map((app) => (
          <article key={app.slug} className="featured-pick">
            <Thumb app={app} sizes="80px" />
            <div className="featured-body">
              <a className="featured-link featured-name" href={app.urls.page}>
                {app.name}
              </a>
              <p className="featured-is">{whatItIs(app, byId.get(app.category))}</p>
            </div>
            <PlayLink app={app} className="featured-play-small">
              <PlayGlyph size={16} />
            </PlayLink>
          </article>
        ))}
      </div>
    </section>
  );
}
