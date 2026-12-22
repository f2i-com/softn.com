/**
 * Keep the engines a preview downloads while the editor's service worker does not answer for
 * this page yet, which on a first visit is until it is loaded again.
 *
 * Studio and Builder do not install the engines few projects need (scripts/build/
 * on-demand-chunks.mjs `editorOnDemandEngines`): a preview downloads one, and the worker's
 * routes keep it. On the first page nothing went through the worker, and a PHP app previewed
 * there did not open offline afterwards. Each goes into the cache its route reads, as
 * `cacheUncontrolledZippEngine` of @softn/core does for the full engine.
 */
const KEPT: ReadonlyArray<{ path: RegExp; cacheName: string }> = [
  { path: /\/container-runtime\/[0-9a-f]{12}\/engines\/(?:zipp-php|zipp-rust|xdb-wasm)\.wasm$/, cacheName: 'softn-container-runtime' },
  { path: /\/assets\/core-runtime\/zipp_torch\.wasm$/, cacheName: 'softn-worker-assets' },
];

async function keep(address: string, cacheName: string): Promise<void> {
  const cache = await caches.open(cacheName);
  if (await cache.match(address)) return;
  // Out of the browser's own cache, which has just been given it.
  const response = await fetch(address, { cache: 'force-cache' });
  if (response.ok && !/^\s*text\/html\b/i.test(response.headers.get('content-type') ?? '')) await cache.put(address, response);
}

export function keepPreviewEngines(): void {
  if (typeof PerformanceObserver !== 'function' || typeof caches === 'undefined') return;
  if (!navigator.serviceWorker || navigator.serviceWorker.controller) return;
  const taken = new Set<string>();
  new PerformanceObserver((list) => {
    for (const { name } of list.getEntries()) {
      if (taken.has(name) || !name.startsWith(`${location.origin}/`)) continue;
      const kept = KEPT.find(({ path }) => path.test(name));
      if (!kept) continue;
      taken.add(name);
      // Refused storage or a full disk leaves the preview working online.
      void keep(name, kept.cacheName).catch(() => {});
    }
  }).observe({ type: 'resource', buffered: true });
}
