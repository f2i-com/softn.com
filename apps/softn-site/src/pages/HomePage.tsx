import React, { useRef } from 'react';
import '../components/home-sections.css';
import type { Category } from '../lib/api';
import { AppGrid, Featured, FeaturedSkeleton } from '../components/directory/AppCard';
import { useFeaturedShelf } from '../components/directory/featured';
import { OpenLocalApp } from '../components/DropAnywhere';
import { MakeYourOwn } from '../components/home/MakeYourOwn';
import { GameShelf, GameStarters } from '../components/home/GameStarters';
import { HowItWorks } from '../components/home/HowItWorks';
import { Formats } from '../components/home/Formats';
import { ForDevelopers } from '../components/home/ForDevelopers';
import { HomeFaq } from '../components/home/HomeFaq';

/**
 * Open an app, change it, share it: the page is that sentence. Its first screen says it and shows five apps to open.
 * Then comes the box to say what to make, games to play and change, and only then how it works, the older formats,
 * the code and the questions. The rest of the directory is one press away and is not listed here again.
 *
 * Two requests feed the page, categories and the featured shelf, and neither gates the other: the categories are
 * labels under the names, and a failure there used to be read as "the directory is down". Here the names only go
 * without them.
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
  // The featured shelf, ranked the way the Apps page ranks it. When the
  // directory cannot answer, the last shelf it gave this browser stands in,
  // marked as such (`seenAt`, when it was fetched); failing that, and in a
  // directory too young to fill a shelf, games that ship with the site.
  const { featured, seenAt, failed, retry } = useFeaturedShelf({ remember: true });
  const shelf = useRef<HTMLDivElement>(null);
  const again = () => {
    // The notice goes, and the button with it.
    shelf.current?.focus({ preventScroll: true });
    retry();
    if (categoriesError) onRetryCategories();
  };

  return (
    <>
      <header className="hero" id="top">
        <div className="wrap">
          <div className="hero-copy">
            <h1 className="hero-title">
              Open an app. <br className="hero-break" />Change it. <br />Share it as one file.
            </h1>
            <div>
              <p className="hero-lede">
                Whole apps and 3D games that run in your browser. Nothing to install, no account, and every app is kept
                in a sandbox.
              </p>
              <div className="hero-actions">
                <a className="cta cta-primary" href="/apps">Browse apps</a>
                <a className="cta" href="#create">Make your own</a>
                <OpenLocalApp className="quiet-link" />
              </div>
            </div>
          </div>
          <div className="hero-shelf" id="directory" ref={shelf} tabIndex={-1}>
            {featured === null ? (
              <FeaturedSkeleton />
            ) : featured.length >= 3 ? (
              <Featured apps={featured} categories={categories} />
            ) : (
              <GameShelf />
            )}
            {failed && (
              <p className="hero-shelf-note" role="status">
                The app directory is not answering right now.{' '}
                {seenAt !== null
                  ? `These apps are as they were on ${new Date(seenAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}.`
                  : 'These games come with the site.'}{' '}
                <button type="button" className="quiet-link" onClick={again}>Try again</button>
              </p>
            )}
            {featured?.length === 0 && !failed && (
              <p className="hero-shelf-note">
                No apps have been published here yet, so these games came with the site. <a href="#create">Make an app</a>,
                or <a href="/publish">publish a .softn file</a>.
              </p>
            )}
            {featured !== null && featured.length > 0 && featured.length < 3 && (
              <div className="hero-shelf-few"><AppGrid apps={featured} categories={categories} /></div>
            )}
          </div>
        </div>
      </header>

      <MakeYourOwn />
      <GameStarters />
      <HowItWorks />
      <Formats />
      <ForDevelopers />
      <HomeFaq />
    </>
  );
}
