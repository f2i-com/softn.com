/**
 * Keep the scripts this page fetched before a service worker answered for it.
 *
 * The worker's routes keep a feature chunk as it is fetched (vite.config.ts), and an install
 * asks for the ones an app needs with `import()`. On a first visit the worker comes some
 * seconds after the page, so an app that is opened at once has fetched its chunks by then, and
 * asking for a module the page already has fetches nothing: no route sees it, it is not kept,
 * and the app was called ready all the same. A web app with a database then did not start
 * offline (its connection to the database is such a chunk) once the browser's own cache had let
 * go of the file, which WebKit's does at once.
 *
 * So the last step of an install asks the browser which scripts this page has fetched, and sees
 * that each is held.
 */
const KEPT: ReadonlyArray<{ path: RegExp; cacheName: string }> = [
  { path: /\/assets\/[^/]+\.js$/, cacheName: 'softn-feature-chunks' },
  { path: /\/container-runtime\/[0-9a-f]{12}\/.+\.m?js$/, cacheName: 'softn-container-runtime' },
];

/** How the browser says a script was asked for. An app's picture of any address is not one ('img', 'css'). */
const ASKED_AS_SCRIPT = new Set(['script', 'link', 'other']);

async function keep(address: string, cacheName: string, signal?: AbortSignal): Promise<void> {
  // In any cache: the shell's own scripts are in the precache, a classic component's in its group's.
  if (await caches.match(address)) return;
  const response = await fetch(address, { credentials: 'same-origin', signal });
  if (!response.ok || /^\s*text\/html\b/i.test(response.headers.get('content-type') ?? '')) {
    throw new Error(`${address} was answered ${response.status}.`);
  }
  // The worker answers before it has written, so what it was going to keep is written here.
  const cache = await caches.open(cacheName);
  if (!(await cache.match(address))) await cache.put(address, response);
}

/** Resolves with the names of the scripts that could not be kept; none when all are held. */
export async function keepLoadedScripts(signal?: AbortSignal): Promise<string[]> {
  if (typeof caches === 'undefined' || typeof performance.getEntriesByType !== 'function') return [];
  const loaded = new Map<string, string>();
  for (const { name, initiatorType } of performance.getEntriesByType('resource') as PerformanceResourceTiming[]) {
    // As the worker's routes have it (scripts/build/sw-route-match.js): this site's, by its path, with no query.
    if (!ASKED_AS_SCRIPT.has(initiatorType) || !name.startsWith(`${location.origin}/`) || name.includes('?')) continue;
    const kept = KEPT.find(({ path }) => path.test(name));
    if (kept) loaded.set(name, kept.cacheName);
  }
  const missing = await Promise.all(
    [...loaded].map(([address, cacheName]) =>
      keep(address, cacheName, signal).then(
        () => null,
        () => address.slice(address.lastIndexOf('/') + 1)
      )
    )
  );
  return missing.filter((name): name is string => name !== null);
}
