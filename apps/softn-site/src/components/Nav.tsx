import React, { useEffect, useRef } from 'react';
import './home-sections.css';
import { ProductBar } from '@softn/brand';
import { BUILDER_HREF, GAME_HREF, REPO_URL, STUDIO_HREF, WEB_HREF } from '../lib/appUrls';
import { useRoute } from '../lib/router';

const sections = [
  ['top', 'Back to top'],
  ['create', 'Workspaces'],
  ['offline-examples', 'Web starters'],
  ['games', '3D games'],
  ['flash-showcase', 'Flash Arcade'],
  ['office-bi-showcase', 'Office & BI'],
  ['native-apps-showcase', '.NET, Android & iOS'],
  ['directory', 'More apps'],
  ['how', 'How it works'],
  ['why', 'Why SoftN'],
  ['developers', 'Code examples'],
  ['docs', 'Guides'],
  ['faq', 'FAQ'],
];

function HomeSections() {
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const closeOutside = (event: Event) => {
      const el = menu.current;
      const at = event.target as Node;
      // Safari does not focus a link or a button that is pressed, but what is around it that can be: that is no leaving.
      if (el?.open && !el.contains(at) && !(event.type === 'focusin' && at.contains(el))) el.open = false;
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('focusin', closeOutside);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('focusin', closeOutside);
    };
  }, []);
  return (
    <details className="home-sections" ref={menu} onKeyDown={event => {
      if (event.key !== 'Escape' || !event.currentTarget.open) return;
      event.currentTarget.open = false;
      event.currentTarget.querySelector('summary')?.focus();
    }}>
      <summary aria-label="Jump to a section" title="Jump to a section">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
          <path d="M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11" />
        </svg>
        <span>Jump to</span>
      </summary>
      <div className="home-sections-panel">
        {sections.map(([id, label]) => (
          <a key={id} href={'#' + id} onClick={() => { if (menu.current) menu.current.open = false; }}>
            {label}
          </a>
        ))}
      </div>
    </details>
  );
}

/**
 * The same bar the runtime, Studio and Builder wear, with the same products, on every page
 * of the site, told where the site's siblings live — in production they are directories of this
 * origin; under a standalone `npm run dev:site` they are ports, and appUrls knows which. Moving
 * between the site and the tools is one product either way.
 *
 * It is the only bar a page has. The front page used to put a second one under it (Explore apps,
 * Create, How it works): two of the three repeated the hero's own buttons a few lines below, and
 * on a phone the page began under three rows of links. Those places are the hero's actions now.
 */
export function Nav(): React.ReactElement {
  const route = useRoute();
  const current = route.path === '/' ? 'home' : route.path === '/publish' ? 'publish' : route.path.startsWith('/app') ? 'apps' : null;
  return (
    <ProductBar
      current={current}
      sticky
      urls={{ home: '/', apps: '/apps', publish: '/publish', runtime: WEB_HREF, studio: STUDIO_HREF, game: GAME_HREF, builder: BUILDER_HREF, repo: REPO_URL }}
    >
      {current === 'home' && <HomeSections />}
    </ProductBar>
  );
}
