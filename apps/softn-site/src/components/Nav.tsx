import React from 'react';
import { ProductBar } from '@softn/brand';
import { BUILDER_HREF, GAME_HREF, REPO_URL, STUDIO_HREF, WEB_HREF } from '../lib/appUrls';
import { useRoute } from '../lib/router';

/**
 * The same bar the runtime, Agent, Builder and Game Studio wear, on every page of the site, told
 * where the site's siblings live: in production they are directories of this origin; under a
 * standalone `npm run dev:site` they are ports, and appUrls knows which. Moving between the site
 * and the tools is one product either way.
 *
 * It is the only bar a page has, and the front page has nothing of its own in it.
 */
export function Nav(): React.ReactElement {
  const { path } = useRoute();
  const current = path === '/' ? 'home' : path === '/publish' ? 'publish' : path === '/apps' || path.startsWith('/app/') ? 'apps' : null;
  return (
    <ProductBar
      current={current}
      sticky
      urls={{ home: '/', apps: '/apps', publish: '/publish', runtime: WEB_HREF, studio: STUDIO_HREF, game: GAME_HREF, builder: BUILDER_HREF, repo: REPO_URL }}
    />
  );
}
