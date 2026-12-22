/**
 * Where this realm's ZIPP engine comes from, and the engine compiled: all a page needs that
 * starts it in a worker. The engine's bindings, which run it here, are zipp-wasm-loader.ts's; a
 * page that starts no engine of its own does not download them.
 */
import { retryableSingleFlight } from './retryable-single-flight';
import { countResponse, responseBodyLength, trackLoad } from './load-progress';

/** The engine's size in bytes, written in by core's build (tsup.config.ts); absent where core runs from source. */
declare const __SOFTN_ENGINE_BYTES__: number | undefined;
export const zippEngineBytes: number | undefined = typeof __SOFTN_ENGINE_BYTES__ === 'number' ? __SOFTN_ENGINE_BYTES__ : undefined;

let suppliedSource: BufferSource | WebAssembly.Module | undefined;
let awaitedSource: Promise<BufferSource | WebAssembly.Module | null> | undefined;
let initializationStarted = false;
let uncontrolledCacheName: string | undefined;

/** The URL Vite emits for this build's engine, also used to install it for offline use. */
export function zippWasmUrl(): URL {
  return new URL('zipp_wasm_bg.wasm', import.meta.url);
}

/** An installable editor can run a preview before its service worker controls this page.
 * Keep the first successful engine download in the same cache the worker will use. */
export function cacheUncontrolledZippEngine(cacheName: string): void {
  uncontrolledCacheName = cacheName;
}

/** A source as this realm keeps it: a module as given, bytes copied so later caller mutations cannot change the engine. */
function keptSource(source: BufferSource | WebAssembly.Module): BufferSource | WebAssembly.Module {
  if (source instanceof WebAssembly.Module) return source;
  const bytes = source instanceof ArrayBuffer
    ? new Uint8Array(source)
    : ArrayBuffer.isView(source)
      ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
      : null;
  if (!bytes || bytes.byteLength < 8) {
    throw new TypeError('The ZIPP engine source must be a WASM module or engine bytes');
  }
  return bytes.slice();
}

/**
 * Supply trusted engine bytes or compiled code before this realm starts ZIPP.
 * A host can fetch once and clone the bytes into separate workers/frames; each
 * realm still creates its own WASM instance, memory and guest engines.
 * Byte sources are copied so later caller mutations cannot change the engine.
 */
export function configureZippWasmSource(source: BufferSource | WebAssembly.Module): void {
  if (initializationStarted) {
    throw new Error('The ZIPP engine source must be configured before initialization starts');
  }
  suppliedSource = keptSource(source);
}

/**
 * The engine will come from a host that has not sent it yet: a hosted editor
 * (FormLogic's Builder and Studio) is given the engine its parent page
 * already downloaded and checked, when the parent connects, so the editor
 * keeps no copy of its own. Called before anything starts ZIPP; a start before
 * `source` settles waits for it. `null` means the host sent none, and the
 * engine is fetched from beside this chunk as it is without a host.
 */
export function awaitZippWasmSource(source: Promise<BufferSource | WebAssembly.Module | null>): void {
  if (initializationStarted) {
    throw new Error('The ZIPP engine source must be configured before initialization starts');
  }
  awaitedSource = source;
}

/** From here on this realm's engine comes from where it has been told to: it has been asked for. */
export function holdZippWasmSource(): void {
  initializationStarted = true;
}

/**
 * Take the engine a page compiled and posted to this worker, unless this realm
 * has already started one. A worker's realm has not, so the page's module is
 * what it runs; the exception is a test that runs a worker's code in the page's
 * own realm, whose engine is already an instance of that module.
 */
export function adoptZippWasmSource(source: BufferSource | WebAssembly.Module): void {
  if (!initializationStarted) configureZippWasmSource(source);
}

const ENGINE_SEEN_KEY = 'softn:zipp-engine-seen';

function rememberEngineUrl(href: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(ENGINE_SEEN_KEY);
    const list: string[] = raw ? (JSON.parse(raw) as unknown[]).filter((x): x is string => typeof x === 'string') : [];
    if (list.includes(href)) return;
    const next = [...list.slice(-7), href];
    localStorage.setItem(ENGINE_SEEN_KEY, JSON.stringify(next));
  } catch {
    // Storage unavailable (private mode / quota / worker)
  }
}

function wasEngineUrlSeen(href: string): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    const raw = localStorage.getItem(ENGINE_SEEN_KEY);
    if (!raw) return false;
    const list = JSON.parse(raw) as unknown;
    return Array.isArray(list) && list.includes(href);
  } catch {
    return false;
  }
}

/**
 * Whether the browser is already expected to hold `url` locally (in Cache Storage or from
 * a prior visit to this content-hashed immutable URL) WITHOUT issuing an `only-if-cached`
 * network probe (which makes Chromium log a red `net::ERR_CACHE_MISS` console error on
 * every cold load).
 */
async function onThisDevice(url: URL): Promise<boolean> {
  if (wasEngineUrlSeen(url.href)) return true;
  if (typeof caches !== 'undefined' && typeof caches.match === 'function') {
    try {
      const hit = await caches.match(url.href);
      if (hit) return true;
    } catch {
      // Cache Storage unavailable
    }
  }
  return false;
}

function compileResponse(response: Response): Promise<WebAssembly.Module> {
  const ct = (response.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
  return typeof WebAssembly.compileStreaming === 'function' && ct === 'application/wasm'
    ? WebAssembly.compileStreaming(response)
    : response.arrayBuffer().then((bytes) => WebAssembly.compile(bytes));
}

/** The engine compiled once for this realm: from the configured source, or fetched from beside this chunk. */
export const compileEngine = retryableSingleFlight<WebAssembly.Module>(async () => {
  if (suppliedSource === undefined && awaitedSource) {
    const given = await awaitedSource;
    if (given != null && suppliedSource === undefined) suppliedSource = keptSource(given);
  }
  if (suppliedSource instanceof WebAssembly.Module) return suppliedSource;
  if (suppliedSource !== undefined) return WebAssembly.compile(suppliedSource);
  // The engine beside this chunk: the glue's own default, which a Vite build
  // rewrites into the app's one hashed copy. A worker is never left
  // to fetch it from beside its own chunk in core-runtime/, where there is no
  // copy: the page compiles the engine once and posts the module to every
  // worker it starts (`zippEngineForWorker`), so one file serves them all.
  const url = zippWasmUrl();
  const cache = uncontrolledCacheName && typeof caches !== 'undefined' &&
    typeof navigator !== 'undefined' && navigator.serviceWorker && !navigator.serviceWorker.controller
    ? await caches.open(uncontrolledCacheName).catch(() => undefined) : undefined;
  // On a first visit to a different editor its worker may not control the page yet,
  // even though another SoftN app has already kept the same hashed URL.
  const cached = await cache?.match(url.href).catch(() => undefined);
  if (cached && cache) {
    try {
      return await compileResponse(cached);
    } catch {
      await cache.delete(url.href).catch(() => {});
    }
  }
  const local = await onThisDevice(url);
  let response: Response;
  try {
    response = await fetch(url);
    if (!response.ok) throw new Error(`answered ${response.status}`);
  } catch (error) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('This app needs the full engine. Open it once while online to download it.');
    }
    throw new Error(`The ZIPP engine (${url.pathname}) ${error instanceof Error ? error.message : String(error)}`);
  }
  // A download, counted for a host's progress bar (load-progress.ts) from a
  // clone, so the response compiled below is the one fetched, address and
  // all. Not a copy already on this device: reading a clone beside the
  // compile took 30 ms of a slowed CPU from every start from the cache, for
  // a wait no one sees. Its size is the server's when it says it plainly,
  // else the engine this build carries, which a compressed answer's length
  // is not.
  if (!local) countResponse(response, trackLoad('engine', 'engine', { total: responseBodyLength(response) ?? zippEngineBytes }));
  // Streaming only for a server that labels the file as WebAssembly, which
  // compileStreaming insists on; any other label still serves the right bytes.
  const keep = cache ? response.clone() : undefined;
  const compiled = await compileResponse(response);
  rememberEngineUrl(url.href);
  if (cache && keep) {
    // Refused storage or a full disk still lets the online preview use its module.
    await cache.put(url.href, keep).catch(() => {});
  }
  return compiled;
});

/**
 * The engine, compiled, for a worker this realm starts: the module this realm
 * runs, which a worker instantiates without fetching or compiling anything.
 * Fixes the source as initialization does. A host that configured bytes gets
 * them compiled once, here, for every worker.
 */
export function zippEngineForWorker(): Promise<WebAssembly.Module> {
  holdZippWasmSource();
  return compileEngine();
}
