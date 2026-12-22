import React from 'react';
import { Mark } from '@softn/brand';
import { BUILDER_HREF, GAME_HREF, REPO_URL, STUDIO_HREF, WEB_HREF, ZIPP_EXTENSIONS_URL, ZIPP_URL } from '../lib/appUrls';
import { RUNTIME_EXTENSIONS_GUIDE_HREF } from '../lib/guides';

export function Footer(): React.ReactElement {
  return (
    <footer className="foot">
      <div className="wrap">
        <div className="foot-grid">
          <div>
            <a className="nav-mark" href="/">
              <Mark size={22} radius={6} />
              softn
            </a>
            <p className="foot-blurb">Open an app. Change it. Share it as one file.</p>
          </div>

          {/* Wrapped so the lists can be re-grouped under the brand on a phone.
              It is display: contents on a desktop, so the blocks are still
              peers in one row there. */}
          <div className="foot-cols">
            <div className="foot-col">
              <h2 className="foot-col-head">Apps</h2>
              <a href="/apps">All apps</a>
              <a href="/apps?sort=newest">Newest</a>
              <a href="/apps?sort=remixed">Most remixed</a>
              <a href="/publish">Publish an app</a>
            </div>

            <div className="foot-col">
              <h2 className="foot-col-head">Tools</h2>
              <a href={WEB_HREF}>Runtime</a>
              <a href={STUDIO_HREF}>Agent</a>
              <a href={BUILDER_HREF}>Builder</a>
              <a href={GAME_HREF}>Game Studio</a>
            </div>

            <div className="foot-col">
              <h2 className="foot-col-head">Learn</h2>
              <a href="/docs/">Guides</a>
              <a href="/#how">How it works</a>
              <a href="/runtimes">Other formats</a>
              <a href="/api" rel="nofollow">Directory API</a>
            </div>

            <div className="foot-col">
              <h2 className="foot-col-head">Source</h2>
              <a href={REPO_URL} target="_blank" rel="noreferrer">SoftN</a>
              <a href={ZIPP_URL} target="_blank" rel="noreferrer">ZIPP engine</a>
              <a href={ZIPP_EXTENSIONS_URL} target="_blank" rel="noreferrer">Add-ons for other formats</a>
            </div>
          </div>
        </div>

        <p className="foot-rule">
          SoftN and ZIPP are open source under the Apache License 2.0. The add-ons for other formats are by Website Live
          Pty Ltd, under <a href={RUNTIME_EXTENSIONS_GUIDE_HREF}>a licence of their own</a>.
        </p>
      </div>
    </footer>
  );
}
