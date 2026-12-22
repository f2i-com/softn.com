/**
 * Fetching a `.softn` the page was pointed at with `?open=`.
 *
 * The value arrives in a link anyone can send the user, and what comes back is
 * handed straight to the bundle processor, so this module treats it as hostile
 * until it has proved to be a same-origin bundle of a plausible size.
 */

import { responseBodyLength, trackLoad } from '@softn/core/web-host';
import { readBoundedBody } from '@softn/runtime-shell/net';

/** Refuse anything larger than this (aligned with 64 MB extension pack & archive limit). */
const MAX_REMOTE_BUNDLE_BYTES = 64 * 1024 * 1024;

const MAX_MB = MAX_REMOTE_BUNDLE_BYTES / (1024 * 1024);

// The URL rule (http(s), this origin, no credentials, a .softn) and the name
// a bundle takes from its address are the bundle contract's, shared with the
// editors and the directory.
export { resolveBundleUrl, bundleNameFromUrl } from '@softn/bundle-format/url';

/** The directory slug a bundle URL names, if it is one of the directory's. */
export function directorySlugOf(url: URL): string | undefined {
  const m = url.pathname.match(/^\/api\/apps\/([^/]+)\//);
  if (!m) return undefined;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return undefined;
  }
}

/** A downloaded bundle, and the slug the directory says it is at, if it was the directory's. */
export interface RemoteBundle {
  data: Uint8Array;
  directorySlug?: string;
}

/** The bundle index.html asked for before these scripts had arrived, until it is taken. */
interface EarlyBundle {
  href: string;
  response: Promise<Response>;
  stop: AbortController;
}

/** The answer to `href` index.html already asked for, once, given up when `signal` says so. */
function takeEarlyBundle(href: string, signal?: AbortSignal): Promise<Response> | undefined {
  const page = globalThis as { __softnEarlyBundle?: EarlyBundle };
  const early = page.__softnEarlyBundle;
  if (early?.href !== href) return undefined;
  delete page.__softnEarlyBundle;
  if (signal?.aborted) early.stop.abort();
  signal?.addEventListener('abort', () => early.stop.abort(), { once: true });
  return early.response;
}

/**
 * Download a bundle, giving up rather than growing without bound. `name` is
 * what its loading screen calls it while it arrives; without one, the
 * download is not shown (a tab restored in the background).
 */
export async function fetchRemoteBundle(url: URL, signal?: AbortSignal, name?: string): Promise<RemoteBundle> {
  // The signal lets a closed tab stop its own download rather than leaving a
  // bundle arriving for a tab that no longer exists.
  // index.html asks for the one in the page's address with the same options.
  const response = await (takeEarlyBundle(url.href, signal) ?? fetch(url.href, { credentials: 'same-origin', signal, cache: 'no-cache' }));

  if (!response.ok) {
    throw new Error(`Could not fetch ${url.pathname} (HTTP ${response.status} ${response.statusText}).`);
  }

  // `resolveBundleUrl` vetted where the request was aimed; `response.url` is
  // where it landed. Fetch follows redirects by default, so an open redirect
  // anywhere on this origin would otherwise be enough to walk a bundle in from
  // somebody else's server past a check that already passed.
  if (response.url && new URL(response.url).origin !== url.origin) {
    throw new Error(
      `Refusing ${url.pathname}: it redirected to ${new URL(response.url).origin}, which is not this site.`
    );
  }

  // A static host answers an unknown path with the single-page shell and a 200,
  // so the status alone does not mean a bundle came back. The check is a
  // denylist because `.softn` has no registered media type: servers label it
  // application/zip, application/octet-stream, or nothing at all, and only HTML
  // is certainly wrong.
  const contentType = response.headers.get('content-type') ?? '';
  if (/^\s*text\/html\b/i.test(contentType)) {
    throw new Error(`${url.pathname} is not a bundle — the server returned a web page.`);
  }

  // Counted for the tab's loading screen (core's load-progress), under the
  // name the placeholder tab wears; a download with no name is one nothing
  // on screen is waiting for, and is not counted.
  const counted =
    name === undefined ? undefined : trackLoad(`bundle:${url.href}`, 'bundle', { name, total: responseBodyLength(response) });

  // Content-Length is a claim, so the cap is enforced again against the bytes
  // that actually arrive; a chunked response carries no length at all.
  let data: Uint8Array | null;
  try {
    data = await readBoundedBody(response, MAX_REMOTE_BUNDLE_BYTES, { onChunk: (size) => counted?.advance(size) });
  } catch (error) {
    counted?.fail();
    throw error;
  }
  if (data === null) {
    counted?.fail();
    throw new Error(`${url.pathname} is larger than the ${MAX_MB} MB limit for bundles opened by URL.`);
  }
  counted?.finish();
  // The directory answers an old address, a name, for the app whose slug that
  // name spells, and only it knows which. Its answer names the app's own address.
  const canonical = response.headers.get('content-location');
  return { data, directorySlug: canonical ? directorySlugOf(new URL(canonical, url)) : undefined };
}
