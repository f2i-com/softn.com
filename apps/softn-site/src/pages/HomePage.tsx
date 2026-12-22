import React, { useEffect, useRef, useState } from 'react';
import '../components/home-sections.css';
import { listApps, type AppCard as AppCardData, type Category } from '../lib/api';
import { AppGrid, Featured, FeaturedSkeleton, shelfApps } from '../components/directory/AppCard';
import { useFeaturedShelf } from '../components/directory/featured';
import { OpenLocalApp } from '../components/DropAnywhere';
import { HomeMakeBox } from '../components/home/HomeMakeBox';
import { Starters } from '../components/home/Starters';
import { GamePoster, GameStarters } from '../components/home/GameStarters';
import { HowItWorks } from '../components/home/HowItWorks';
import { Formats } from '../components/home/Formats';
import { ForDevelopers } from '../components/home/ForDevelopers';
import { HomeFaq } from '../components/home/HomeFaq';
import { exampleLinks } from '../lib/examples';

/** How many of the directory's apps the front page lists under its shelf: a row of four on a wide screen. The Apps page has the rest, and the ways through them. */
const GALLERY_SIZE = 4;
/** The most the shelf shows, which the list leaves out; asked for on top, so the list is still full without them. */
const SHELF_SIZE = 5;

/**
 * Open an app, change it, share it: the page is that sentence. Its first screen has somewhere to say what to make and
 * something to play at once. Then come apps to start from, games to play and change, a row more of the directory, and
 * only then how it works, the other formats, the code and the questions.
 *
 * The list under the shelf is "more apps": it leaves out the ones the shelf is already showing, and it waits for
 * the shelf so that it does not draw them and then take them away.
 *
 * Three requests feed the page: categories, the featured shelf, the list. None gates another: the categories are
 * labels on the cards, and a failure there used to be read as "the directory is down", which skipped the list request
 * and showed an empty directory over a working one. Here the cards only go without them.
 *
 * The site's build also renders this page to HTML (scripts/build/prerender-home.mjs), and the browser takes that
 * over: the first draw must not depend on the window, the storage or the date.
 */
export function HomePage({
  categories,
  categoriesError,
  onRetryCategories,
}: {
  categories: Category[];
  categoriesError: string | null;
  onRetryCategories: () => void;
}): React.ReactElement {
  const [apps, setApps] = useState<AppCardData[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [listAttempt, setListAttempt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  // The featured shelf, ranked the way the Apps page ranks it. When the
  // directory cannot answer, the last shelf it gave this browser stands in,
  // marked as such (`featuredSeenAt`, when it was fetched); failing that, a
  // game that ships with the site.
  const { featured, seenAt: featuredSeenAt } = useFeaturedShelf({ remember: true });

  // The list has its own loading and failure state, and its own retry.
  useEffect(() => {
    const ac = new AbortController();
    setListError(null);
    setListLoading(true);
    setApps([]);
    listApps({ sort: 'trending', perPage: GALLERY_SIZE + SHELF_SIZE }, ac.signal)
      .then((r) => {
        if (ac.signal.aborted) return;
        setApps(r.items);
        setTotal(r.total);
        setListLoading(false);
      })
      .catch((e) => {
        if (ac.signal.aborted) return;
        setListError(e instanceof Error ? e.message : String(e));
        setListLoading(false);
      });
    return () => ac.abort();
  }, [listAttempt]);

  // The apps the shelf is showing, which the list leaves out. A directory too
  // small to have three more keeps its list whole: a list of one app under a
  // shelf of five would read as a directory with one app in it.
  const onShelf = new Set((featured ? shelfApps(featured) : []).map((a) => a.slug));
  const rest = apps.filter((a) => !onShelf.has(a.slug));
  const gallery = (rest.length >= 3 ? rest : apps).slice(0, GALLERY_SIZE);
  const galleryLoading = listLoading || (featured === null && !listError);

  return (
    <>
      <header className="hero" id="top">
        <div className="wrap">
          <div className="hero-top">
            <div className="hero-copy">
              <h1 className="hero-title">
                Open an app. <br />Change it. <br />Share it as one file.
              </h1>
              <p className="hero-lede">
                Play and edit whole apps and 3D games in your browser. Nothing to install, no account, and every app
                runs in a sandbox.
              </p>
              <div className="hero-make" id="create">
                <HomeMakeBox />
              </div>
              <div className="hero-more">
                <a className="quiet-link" href="/apps">Browse apps</a>
                <OpenLocalApp className="quiet-link" />
              </div>
            </div>
            <div className="hero-shelf">
              {featured === null ? (
                <FeaturedSkeleton />
              ) : featured.length >= 3 ? (
                <Featured apps={featured} categories={categories} />
              ) : (
                <GamePoster file="Skybound" name="Skybound" runtime={exampleLinks('/examples/Skybound.softn', '/').runtime} />
              )}
              {featuredSeenAt !== null && (
                <p className="hero-shelf-note muted" role="status">
                  The directory is not answering right now. This shelf is as it was on{' '}
                  {new Date(featuredSeenAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}.
                </p>
              )}
            </div>
          </div>
        </div>
      </header>

      <Starters />
      <GameStarters />

      <section className="band" id="directory" aria-labelledby="directory-heading">
        <div className="wrap">
          <div className="band-head-row">
            <h2 className="band-title" id="directory-heading" ref={heading} tabIndex={-1}>More apps</h2>
            <a className="quiet-link" href="/apps">Browse all apps</a>
          </div>
          {listError ? (
            <div className="notice" role="status">
              <strong>This list could not be loaded.</strong> {listError}{' '}
              <button
                type="button"
                className="cta cta-small"
                onClick={() => {
                  // This notice goes at once, and the button with it.
                  heading.current?.focus({ preventScroll: true });
                  setListAttempt((n) => n + 1);
                  if (categoriesError) onRetryCategories();
                }}
              >
                Retry
              </button>
            </div>
          ) : !galleryLoading && gallery.length === 0 ? (
            <div className="notice" role="status">
              {total === 0 ? (
                <><strong>No apps have been published here yet.</strong> <a href="#idea">Make one</a>, or <a href="/publish">publish a .softn file</a>.</>
              ) : (
                'Nothing in this list yet.'
              )}
            </div>
          ) : (
            <AppGrid apps={galleryLoading ? [] : gallery} categories={categories} skeleton={galleryLoading ? GALLERY_SIZE : 0} loading={galleryLoading} short />
          )}
        </div>
      </section>

      <HowItWorks />
      <Formats />
      <ForDevelopers />
      <HomeFaq />
    </>
  );
}
