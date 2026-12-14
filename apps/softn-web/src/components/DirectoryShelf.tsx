import { useEffect, useState, useSyncExternalStore } from 'react';
import { appDetailsBase, productUrls } from '../lib/siteUrls';
import type { AppCard } from '../../../softn-site/src/lib/api';

function subscribeConnection(refresh: () => void) {
  window.addEventListener('online', refresh);
  window.addEventListener('offline', refresh);
  return () => {
    window.removeEventListener('online', refresh);
    window.removeEventListener('offline', refresh);
  };
}
const isOnline = () => navigator.onLine !== false;
export function useOnline() {
  return useSyncExternalStore(subscribeConnection, isOnline, () => true);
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
        <div>
          <h2 className="softn-launcher-section-title" id="softn-explore-title">
            Explore apps
          </h2>
        </div>
        {online && (
          <div className="softn-explore-links">
            <a className="softn-explore-pill" href={`${productUrls.apps}?category=business`}>
              Business apps
            </a>
            <a className="softn-explore-pill" href={productUrls.apps}>
              Browse all apps <span aria-hidden="true">↗</span>
            </a>
          </div>
        )}
      </div>
      {!online ? (
        <div className="softn-explore-message" role="status">
          <div>
            <strong>You’re offline.</strong>
            <p>Open a local file or an app saved for offline use. The directory will return when you reconnect.</p>
          </div>
        </div>
      ) : loading ? (
        <div className="softn-explore-message" role="status">
          Loading apps from the directory…
        </div>
      ) : error ? (
        <div className="softn-explore-message" role="status">
          <div>
            <strong>The directory is unavailable right now.</strong>
            <p>You can still open a file or use your saved apps.</p>
          </div>
          <button
            className="softn-explore-secondary"
            type="button"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Retry directory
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
            return (
              <article className="softn-explore-card" key={app.slug}>
                <a
                  className="softn-explore-picture"
                  href={details}
                  tabIndex={-1}
                  aria-hidden="true"
                >
                  <span>{app.name.charAt(0).toUpperCase()}</span>
                  {picture && (
                    <img
                      src={picture}
                      alt=""
                      loading="lazy"
                      onError={(event) => {
                        event.currentTarget.hidden = true;
                      }}
                    />
                  )}
                </a>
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
                    // The visible word starts the name ("Run" in "Run
                    // Blockfall"), so a voice user can say what they see
                    // (WCAG 2.5.3); "Run app" was not in "Run Blockfall".
                    <button
                      type="button"
                      className="softn-explore-primary"
                      onClick={() => onOpen(bundle)}
                      aria-label={`Run ${app.name}`}
                    >
                      Run <span aria-hidden="true">→</span>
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
      <div className="softn-explore-create" role="group" aria-label="Create with SoftN">
        <div>
          <strong>Make it your own.</strong>
          <span>Create an app or game, then bring it here to run.</span>
        </div>
        <a className="softn-explore-secondary" href={productUrls.studio}>
          Create with Agent
        </a>
        <a className="softn-explore-secondary" href={productUrls.game}>
          Open Game Studio
        </a>
        <a className="softn-explore-secondary" href={productUrls.builder}>
          Open Builder
        </a>
      </div>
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
