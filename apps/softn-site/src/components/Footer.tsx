import React from 'react';
import { Mark } from '@softn/brand';
import { BUILDER_HREF, GAME_HREF, REPO_URL, STUDIO_HREF, WEB_HREF, ZIPP_EXTENSIONS_URL, ZIPP_URL } from '../lib/appUrls';
import { COMPONENTS_GUIDE_HREF, RUNTIME_EXTENSIONS_GUIDE_HREF, UI_LANGUAGE_GUIDE_HREF } from '../lib/guides';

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
            <p className="foot-blurb">
              A directory of self-contained apps, a capability-sandboxed Web App Container and engine for JavaScript
              and Python, a local-first database, and an optional lightweight <code>.ui</code> interface language whose
              components load only when an app uses them. Write it yourself or have a model write it — either way it runs
              anywhere a browser does, and anyone can read it.
            </p>
          </div>

          {/* Wrapped so the three lists can be re-grouped under the brand on a
              phone. It is display: contents on a desktop, so the four blocks are
              still four peers in one row there. */}
          <div className="foot-cols">
            <div className="foot-col">
              <div className="foot-col-head">Directory</div>
              <a href="/apps">All apps</a>
              <a href="/apps?sort=newest">Newest</a>
              <a href="/apps?sort=remixed">Most remixed</a>
              <a href="/publish">Publish an app</a>
              <a href="/api" rel="nofollow">The API</a>
            </div>

            <div className="foot-col">
              <div className="foot-col-head">Tools</div>
              <a href="/#how">How it works</a>
              <a href={STUDIO_HREF}>Agent</a>
              <a href={BUILDER_HREF}>Builder</a>
              <a href={GAME_HREF}>Game Studio</a>
              <a href={WEB_HREF}>Web runtime</a>
            </div>

            <div className="foot-col">
              <div className="foot-col-head">Source</div>
              <a href={REPO_URL} target="_blank" rel="noreferrer">
                softn.com
              </a>
              <a href={ZIPP_URL} target="_blank" rel="noreferrer">
                zipp.org
              </a>
              <a href={ZIPP_EXTENSIONS_URL} target="_blank" rel="noreferrer">
                zipp-extensions
              </a>
              {/* The front page no longer tours the language or lists the components: the guides do. */}
              <a href={RUNTIME_EXTENSIONS_GUIDE_HREF}>Runtime extensions</a>
              <a href={UI_LANGUAGE_GUIDE_HREF}>The language</a>
              <a href={COMPONENTS_GUIDE_HREF}>Components</a>
              <a href="/docs/">Documentation</a>
            </div>
          </div>
        </div>

        <div className="foot-rule">
          <span>
            SoftN Core &amp; ZIPP Core: Apache License 2.0 · Optional ZIPP Runtime Extensions:{' '}
            <a href={RUNTIME_EXTENSIONS_GUIDE_HREF}>Proprietary Licence v1.0</a> (Website Live Pty Ltd)
          </span>
        </div>
      </div>
    </footer>
  );
}
