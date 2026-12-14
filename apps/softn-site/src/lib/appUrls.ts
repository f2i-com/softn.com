/**
 * Where the SoftN apps live, as seen from this page.
 *
 * A deployed softn.com serves all builds from one origin — the site at `/`
 * and each app under its own directory — so the defaults are plain paths and no
 * configuration is needed. `npm run dev` provides those same paths through the
 * site's proxy; a standalone `npm run dev:site` falls back to the apps' direct
 * localhost ports. Either default can be replaced with a `VITE_*_URL` entry in
 * `apps/softn-site/.env.local`.
 */

const DEV = import.meta.env.DEV;

function resolve(configured: string | undefined, devUrl: string, prodPath: string): string {
  if (configured) return configured.replace(/\/+$/, '');
  return DEV ? devUrl : prodPath;
}

export const WEB_URL = resolve(import.meta.env.VITE_WEB_URL, 'http://localhost:1420', '/web');
export const BUILDER_URL = resolve(import.meta.env.VITE_BUILDER_URL, 'http://localhost:1422', '/builder');
export const STUDIO_URL = resolve(import.meta.env.VITE_STUDIO_URL, 'http://localhost:1423', '/studio');
export const GAME_URL = resolve(import.meta.env.VITE_GAME_URL, 'http://localhost:1425/game', '/game');

/**
 * The same app as a link target.
 *
 * The trailing slash matters in a deployed build: `/studio` is a file that does
 * not exist, and only some static hosts will guess that you meant the directory.
 */
export const WEB_HREF = `${WEB_URL}/`;
export const BUILDER_HREF = `${BUILDER_URL}/`;
export const STUDIO_HREF = `${STUDIO_URL}/`;
export const GAME_HREF = `${GAME_URL}/`;

export const REPO_URL = 'https://github.com/f2i-com/softn.com';
export const ZIPP_URL = 'https://github.com/f2i-com/zipp.org';
export const ZIPP_EXTENSIONS_URL = 'https://github.com/f2i-com/zipp-extensions';

/**
 * The play pages: `/play/<slug>` is the single-app shell served by the
 * directory API with the app's own configuration written in, so the page
 * fetches the bundle and nothing else before the app is on screen. It is a
 * PHP route, which `npm run dev` does not have — there is no built shell
 * behind the dev proxy — so development falls back to the full runtime.
 * `VITE_PLAY_URL` in `.env.local` points a checkout at one that exists.
 */
export const PLAY_URL = resolve(import.meta.env.VITE_PLAY_URL, '', '/play');

/**
 * Where a published app plays. Its play page where there is one; otherwise
 * the runtime, under the slim bar it draws over every app, with the way back
 * to the app's own page on the site. There is one way to run an app on this
 * site, and this is it.
 */
export function runtimeAppUrl(slug: string, options?: { local?: boolean }): string {
  const local = options?.local === true;
  if (PLAY_URL) return `${PLAY_URL}/${encodeURIComponent(slug)}${local ? '?mode=local' : ''}`;
  const params = new URLSearchParams({ back: `/app/${slug}` });
  if (local) params.set('mode', 'local');
  return `${WEB_URL}/app/${encodeURIComponent(slug)}?${params.toString()}`;
}
