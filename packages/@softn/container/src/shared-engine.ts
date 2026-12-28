/**
 * The page's engines, each fetched and compiled once however many containers and Workers run
 * on it: a compiled module is handed to a Worker without a copy.
 */

const sharedEngineModuleCache = new Map<string, Promise<WebAssembly.Module>>();

/** The engine at `url`, fetched and compiled once for this page however many containers ask for it. */
export function getSharedCompiledEngine(url: string): Promise<WebAssembly.Module> {
  let existing = sharedEngineModuleCache.get(url);
  if (!existing) {
    existing = (async () => {
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`Failed to fetch ${url}: HTTP ${resp.status}`);
      const ct = (resp.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
      if (ct === 'application/wasm' && typeof WebAssembly.compileStreaming === 'function') {
        try {
          return await WebAssembly.compileStreaming(resp);
        } catch {
          // Fallback to buffered compile on a fresh response (avoiding resp.clone() RAM duplication on the hot path).
          const retry = await fetch(url);
          if (!retry.ok) throw new Error(`Failed to fetch ${url}: HTTP ${retry.status}`);
          return WebAssembly.compile(new Uint8Array(await retry.arrayBuffer()));
        }
      }
      return WebAssembly.compile(new Uint8Array(await resp.arrayBuffer()));
    })();
    existing.catch(() => sharedEngineModuleCache.delete(url));
    sharedEngineModuleCache.set(url, existing);
  }
  return existing;
}

/**
 * The runtime folder's whole address, made once against the page: it is read from the page, from
 * the Worker and from this module's own chunks, and a relative folder is a different place to
 * each (`runtime-url="./runtime/"` had the Worker look beneath its own script). Under Node, where
 * a test names a folder on disk, it is left as given.
 */
export function wholeRuntimeUrl(given: string | undefined): string {
  const folder = (given ?? '/runtime/').replace(/\/?$/, '/');
  const underNode = typeof process !== 'undefined' && typeof process.versions?.node === 'string';
  if (underNode || typeof document === 'undefined') return folder;
  try {
    return new URL(folder, document.baseURI).href;
  } catch {
    return folder;
  }
}
