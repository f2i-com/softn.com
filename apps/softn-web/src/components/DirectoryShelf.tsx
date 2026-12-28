import { useEffect, useState } from 'react';
import { usePicture } from '@softn/brand';
import { thumbSrcSet } from '@softn/bundle-format/links';
import { useOnline } from './useOnline';
import { appDetailsBase, productUrls } from '../lib/siteUrls';
import type { AppCard } from '../../../softn-site/src/lib/api';

/** How wide a row draws the picture (Launcher.css), so that the browser takes the directory's smallest copy. */
const PICTURE_SIZES = '88px';

/** An app's picture, or its first letter where there is none to be had. */
function ShelfPicture({ name, href, src, srcSet }: { name: string; href: string; src: string | null; srcSet?: string }) {
  const [lost, setLost] = useState<'copies' | 'picture'>();
  const { waiting, img } = usePicture(src ?? undefined);
  const shown = src && lost !== 'picture';
  return (
    <a className="softn-explore-picture" href={href} tabIndex={-1} aria-hidden="true" data-waiting={shown && waiting ? '' : undefined}>
      {!shown ? (
        <span>{name.charAt(0).toUpperCase()}</span>
      ) : (
        <img
          key={String(lost)}
          {...img}
          // The set before the address: WebKit starts on `src` as soon as it is there.
          {...(srcSet && !lost ? { sizes: PICTURE_SIZES, srcSet } : {})}
          src={src}
          alt=""
          loading="lazy"
          onError={() => setLost(srcSet && !lost ? 'copies' : 'picture')}
        />
      )}
    </a>
  );
}

/** Use the site's API client so this shelf and the directory show the same apps. */
export function DirectoryShelf({ onOpen }: { onOpen: (bundle: string) => void }) {
  const online = useOnline();
  const [apps, setApps] = useState<AppCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    // A game opened directly or an offline library doesn't need the website's
    // directory client. Keep failures in the shelf, including a failed import.
    import('../../../softn-site/src/lib/api')
      .then(({ listApps }) => {
        if (!controller.signal.aborted) return listApps({ sort: 'trending', perPage: 6 }, controller.signal);
      })
      .then((result) => {
        if (controller.signal.aborted || !result) return;
        if (!Array.isArray(result.items)) throw new Error('Invalid directory response');
        setApps(
          result.items.filter(
            (app) => app && typeof app.slug === 'string' && typeof app.name === 'string'
          )
        );
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [attempt, online]);

  return (
    <section className="softn-launcher-section softn-explore" aria-labelledby="softn-explore-title">
      <div className="softn-launcher-section-head">
        <h2 className="softn-launcher-section-title" id="softn-explore-title">
          Explore apps
        </h2>
        {online && (
          <a className="softn-explore-link" href={productUrls.apps}>
            Browse all apps
          </a>
        )}
      </div>
      {!online ? (
        <div className="softn-explore-message" role="status">
          <div>
            <strong>You’re offline.</strong>
            <p>Open a file, or an app that is offline ready. These come back when you reconnect.</p>
          </div>
        </div>
      ) : loading ? (
        <div className="softn-explore-message" role="status">
          Loading apps…
        </div>
      ) : error ? (
        <div className="softn-explore-message" role="status">
          <div>
            <strong>The apps couldn’t be loaded.</strong>
            <p>You can still open a file or use the apps saved on this device.</p>
          </div>
          <button
            className="softn-explore-secondary"
            type="button"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Try again
          </button>
        </div>
      ) : apps.length === 0 ? (
        <div className="softn-explore-message">
          <div>
            <strong>No published apps yet on this site.</strong>
            <p>Create an app with Agent or Builder, then publish it to share it here.</p>
          </div>
          <a className="softn-explore-secondary" href={productUrls.publish}>
            Publish an app
          </a>
        </div>
      ) : (
        <div className="softn-launcher-grid">
          {apps.map((app) => {
            const details = appDetailsBase + encodeURIComponent(app.slug);
            const external = app.external ? webUrl(app.external.url) : null;
            const bundle = !app.external ? webUrl(app.urls?.bundle, true) : null;
            const picture = webUrl(app.thumbnail);
            const srcSet = picture && app.thumbnailKind === 'image' ? thumbSrcSet(app.thumbnail) : undefined;

            return (
              <article className="softn-explore-card" key={app.slug}>
                <ShelfPicture key={app.thumbnail} name={app.name} href={details} src={picture} srcSet={srcSet} />
                <div className="softn-explore-card-body">
                  <h3>
                    <a href={details}>{app.name}</a>
                  </h3>
                  <p>{typeof app.description === 'string' ? app.description : ''}</p>
                </div>
                {/* A row of the list: picture, words, and what to do at its
                    right end, as the site's Apps page has it. */}
                <div className="softn-explore-card-actions">
                  {external ? (
                    <a
                      className="softn-explore-primary"
                      href={external}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Open ${app.name} in a new tab`}
                    >
                      Visit app <span aria-hidden="true">↗</span>
                    </a>
                  ) : bundle ? (
                    // The visible word starts the name ("Play" in "Play
                    // Blockfall"), so a voice user can say what they see
                    // (WCAG 2.5.3).
                    <button
                      type="button"
                      className="softn-explore-primary"
                      onClick={() => onOpen(bundle)}
                      aria-label={`Play ${app.name}`}
                    >
                      Play
                    </button>
                  ) : (
                    <span className="softn-explore-description">View details to open</span>
                  )}
                  <a
                    className="softn-explore-link softn-explore-about"
                    href={details}
                    aria-label={`About ${app.name}`}
                  >
                    About
                  </a>
                </div>
              </article>
            );
          })}
        </div>
      )}
      {/* Below a list of a length not known yet: drawn under the loading line, it was pushed down the page. */}
      {!(online && loading) && (
        <div className="softn-explore-create" role="group" aria-labelledby="softn-make-title">
          <strong id="softn-make-title">Make your own</strong>
          <a className="softn-explore-secondary" href={productUrls.studio} aria-label="Make an app with AI">
            An app with AI
          </a>
          <a className="softn-explore-secondary" href={productUrls.builder} aria-label="Make an app by hand">
            An app by hand
          </a>
          <a className="softn-explore-secondary" href={productUrls.game} aria-label="Make a game">
            A game
          </a>
        </div>
      )}
    </section>
  );
}

function webUrl(value: unknown, sameOrigin = false): string | null {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value, window.location.origin);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    if (sameOrigin && url.origin !== window.location.origin) return null;
    return url.href;
  } catch {
    return null;
  }
}
