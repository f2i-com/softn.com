/**
 * Where the rest of the site is, from inside one of its apps.
 *
 * A deployed softn.com puts every app under one origin, so the addresses
 * are paths. In development each app can run on its own port — its own
 * origin — unless the integrated dev launcher is serving it under the
 * public site's path (`/studio/`, `/builder/`), in which case that launcher
 * is the one origin and the paths are right again. A desktop build has no
 * site of its own and points at softn.com.
 *
 * Builder and Studio each had a copy of this rule and each knew half of it:
 * one the desktop build, the other the integrated launcher. This is the
 * union, pure so an app can feed it `import.meta.env` and a test can feed
 * it anything.
 */

import { DEFAULT_URLS, type ProductUrls } from './ProductBar';

export interface SiteUrlInputs {
  /** A desktop (Tauri) build: the site is softn.com, wherever the app runs. */
  desktop?: boolean;
  /** `import.meta.env.DEV`. */
  dev: boolean;
  /** `import.meta.env.BASE_URL`; an app path here means the integrated launcher is the public origin. */
  baseUrl?: string;
  /** `import.meta.env`, or any object naming the receivers with VITE_*_URL. */
  env: { readonly [key: string]: unknown };
}

export interface SiteUrls {
  SITE_URL: string;
  RUNTIME_URL: string;
  STUDIO_URL: string;
  GAME_URL: string;
  BUILDER_URL: string;
  PUBLISH_URL: string;
  /** Overrides for the header when the products live at different addresses. */
  PRODUCT_URLS: ProductUrls | undefined;
}

const PRODUCTION = 'https://softn.com';

export function resolveSiteUrls(input: SiteUrlInputs): SiteUrls {
  // The integrated dev launcher serves an editor under its public path. Its
  // private Vite port is not a receiving site and cannot share staged bundles.
  const sharedOrigin = /^\/(?:studio|builder|web)\/?$/.test(input.baseUrl ?? '/');
  const standaloneDev = input.dev && !sharedOrigin;
  const address = (key: string, deployed: string, devPort: number, devPath = ''): string => {
    if (input.desktop) return PRODUCTION + deployed;
    const value = input.env[key];
    if (typeof value === 'string' && value) return value;
    return standaloneDev ? `http://localhost:${devPort}${devPath}` : deployed;
  };
  const SITE_URL = address('VITE_SITE_URL', DEFAULT_URLS.home, 1421);
  const RUNTIME_URL = address('VITE_WEB_URL', DEFAULT_URLS.runtime, 1420);
  const STUDIO_URL = address('VITE_STUDIO_URL', DEFAULT_URLS.studio, 1423);
  // Unlike the other editors, Game Studio keeps its /game/ base on its own port.
  const GAME_URL = address('VITE_GAME_URL', DEFAULT_URLS.game, 1425, DEFAULT_URLS.game);
  const BUILDER_URL = address('VITE_BUILDER_URL', DEFAULT_URLS.builder, 1422);
  const siteBase = SITE_URL.replace(/\/+$/, '');
  const PUBLISH_URL = siteBase + DEFAULT_URLS.publish;
  const needsOverrides = SITE_URL !== DEFAULT_URLS.home || RUNTIME_URL !== DEFAULT_URLS.runtime
    || STUDIO_URL !== DEFAULT_URLS.studio || BUILDER_URL !== DEFAULT_URLS.builder || GAME_URL !== DEFAULT_URLS.game;
  return {
    SITE_URL, RUNTIME_URL, STUDIO_URL, GAME_URL, BUILDER_URL, PUBLISH_URL,
    PRODUCT_URLS: needsOverrides ? {
      home: SITE_URL, apps: siteBase + DEFAULT_URLS.apps, runtime: RUNTIME_URL,
      studio: STUDIO_URL, game: GAME_URL.replace(/\/*$/, '/'), builder: BUILDER_URL, publish: PUBLISH_URL,
      docs: siteBase + DEFAULT_URLS.docs, repo: DEFAULT_URLS.repo,
    } : undefined,
  };
}
