/**
 * A bundle's address, as a page receives it in `?open=`.
 *
 * The value arrives in a link anyone can send the user, and what comes back
 * is handed straight to a bundle reader, so it is hostile until it has
 * proved to be a same-origin `.softn` served over http(s). The runtime, the
 * editors and the directory all apply this one rule.
 */

/**
 * Turn an `?open=` value into a URL that is safe to fetch, or throw explaining
 * why it is not.
 */
export function resolveBundleUrl(value: string, origin: string): URL {
  let url: URL;
  try {
    url = new URL(value, origin);
  } catch {
    throw new Error(`Cannot open "${value}": it is not a valid path.`);
  }

  // The scheme is settled before the origin, because a blob: URL borrows the
  // origin of the document that created it: "blob:https://softn.example/<uuid>"
  // is same-origin by the test below and its pathname can be made to end in
  // .softn, so the pair of checks would pass something that was never served
  // from this site — or from any site.
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(
      `Refusing to open a ${url.protocol} URL: only bundles served over http or https can be opened by URL.`
    );
  }

  // Resolving first and comparing origins afterwards is the whole defence.
  // "https://evil.example/x.softn" is the obvious case, but "//evil.example/
  // x.softn" is the one a startsWith('/') test waves through — it looks like a
  // path and resolves to somebody else's host.
  if (url.origin !== origin) {
    throw new Error(
      `Refusing to open a bundle from ${url.origin}: only bundles served from this site can be opened by URL.`
    );
  }

  // Credentials in the address would be sent with the request. Nothing this
  // site serves needs them, so a link that carries them is not one of ours.
  if (url.username || url.password) {
    throw new Error(`Refusing to open "${url.pathname}": a bundle address carries no credentials.`);
  }

  if (!/\.softn$/i.test(url.pathname)) {
    throw new Error(`Refusing to open "${url.pathname}": only .softn bundles can be opened by URL.`);
  }

  return url;
}

/** Preserve the directory release the visitor opened. Never copy arbitrary
 * query parameters (such as a download flag) into another editor's URL. */
export function directoryBundlePath(slug: string, source?: string): string {
  const path = '/api/apps/' + encodeURIComponent(slug) + '/bundle.softn';
  if (!source) return path;
  const params = new URL(source, 'https://softn.invalid').searchParams;
  const revision = new URLSearchParams();
  const v = params.get('v'), hash = params.get('sha256');
  if (v && /^[1-9]\d*$/.test(v)) revision.set('v', v);
  if (params.get('client') === '1') revision.set('client', '1');
  if (hash && /^[a-f0-9]{64}$/i.test(hash)) revision.set('sha256', hash);
  return revision.size ? path + '?' + revision : path;
}

/**
 * The bundle's name from its address. The directory serves every bundle as
 * `bundle.softn` under the app's own segment (`/app/<slug>/bundle.softn`), so
 * that segment is the name; anywhere else it is the file name without its
 * extension.
 */
export function bundleNameFromUrl(url: URL): string {
  const segments = url.pathname.split('/').filter(Boolean);
  const last = segments[segments.length - 1] ?? 'app.softn';
  const name = segments.length >= 2 && /^bundle\.softn$/i.test(last) ? segments[segments.length - 2] : last.replace(/\.softn$/i, '');
  try {
    return decodeURIComponent(name) || 'app';
  } catch {
    return name || 'app';
  }
}

/**
 * Whether a receiver at `target` shares this page's origin — the only case
 * in which it can see what this page stages for it (./handoff). Relative targets always do.
 */
export function sameOriginTarget(target: string, origin: string = typeof location !== 'undefined' ? location.origin : ''): boolean {
  try {
    const base = origin || 'http://localhost';
    const parsedBase = new URL(base);
    if ((parsedBase.protocol !== 'http:' && parsedBase.protocol !== 'https:') || parsedBase.origin === 'null') {
      return false;
    }
    const parsedTarget = new URL(target, parsedBase.origin);
    if (parsedTarget.protocol !== 'http:' && parsedTarget.protocol !== 'https:') {
      return false;
    }
    return parsedTarget.origin === parsedBase.origin;
  } catch {
    return false;
  }
}
