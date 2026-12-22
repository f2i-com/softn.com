import type { InitOutput } from '../../wasm-zipp/zipp_wasm.js';
import { loadZippGlue, runsHostGlue, zippGlue } from './zipp-glue';
import { sha256Hex } from '../bundle/crypto';
import { retryableSingleFlight } from './retryable-single-flight';
import { countResponse, responseBodyLength, trackLoad } from './load-progress';
import { compileEngine, holdZippWasmSource } from './zipp-engine-source';

export { adoptZippWasmSource, awaitZippWasmSource, cacheUncontrolledZippEngine, configureZippWasmSource, zippEngineBytes, zippEngineForWorker, zippWasmUrl } from './zipp-engine-source';

const initialize = retryableSingleFlight<InitOutput>(async () => {
  // A thenable, so the glue compiles nothing when its engine is already
  // instantiated (a test hands it the bytes directly); it reads it only when
  // it has to instantiate one.
  const module = { then: (resolve: (value: WebAssembly.Module) => void, reject: (reason: unknown) => void) => compileEngine().then(resolve, reject) };
  // The glue that goes with the engine: core's own, or the one a host named
  // with the engine it sent (zipp-glue.ts).
  const glue = await loadZippGlue();
  const exports = await glue.default({ module_or_path: module as unknown as WebAssembly.Module });
  glue.zipp_install_panic_hook();
  return exports;
});

/** One retryable initialization per JS realm, shared by its runtime consumers. */
export function ensureZippWasm(): Promise<InitOutput> {
  // Freeze synchronously, including the gap before the single-flight microtask.
  // A failed load can retry, but cannot silently switch the configured engine.
  holdZippWasmSource();
  return initialize();
}

/**
 * The languages the engine that actually loaded can run, e.g.
 * `['javascript', 'python']`.
 *
 * Read out of the engine's own profile rather than out of whatever the host
 * believes it supplied. ZIPP ships as more than one build — a JavaScript-only
 * one and a JavaScript-and-Python one — from the same glue, so a host handed
 * the wrong bytes cannot tell them apart by looking at its own records. It can
 * ask here, and refuse before a bundle runs instead of after a Python file
 * fails to compile.
 *
 * Initializes ZIPP, so a host that also supplies the source must call
 * {@link configureZippWasmSource} first. An engine whose profile cannot be read
 * answers an empty list, which a caller checking for a language will refuse.
 */
export async function zippLanguages(): Promise<string[]> {
  await ensureZippWasm();
  try {
    const profile = JSON.parse(zippGlue().zippProfile()) as { languages?: unknown };
    return Array.isArray(profile.languages)
      ? profile.languages.filter((name): name is string => typeof name === 'string')
      : [];
  } catch {
    return [];
  }
}

/**
 * The Python packages the loaded engine can provide: those built into it
 * (ZIPP's complete `javascript-python` build carries torch; the
 * `javascript-python-base` build Softn ships carries none) and those added to it since it loaded
 * ({@link ensureZippTorch}).
 *
 * Read from the engine, like {@link zippLanguages}, because the same glue
 * runs builds with and without torch. An engine that cannot say — the
 * JavaScript-only build has no Python packages at all — answers none.
 */
export async function zippPythonPackages(): Promise<string[]> {
  await ensureZippWasm();
  try {
    const { pythonPackages } = zippGlue() as { pythonPackages?: () => string };
    if (typeof pythonPackages !== 'function') return [];
    const report = JSON.parse(pythonPackages()) as { torchBuiltIn?: unknown; installed?: unknown };
    const names = new Set<string>();
    if (report.torchBuiltIn === true) names.add('torch');
    if (Array.isArray(report.installed)) {
      for (const entry of report.installed) {
        const name = typeof entry === 'string' ? entry : (entry as { name?: unknown } | null)?.name;
        if (typeof name === 'string') names.add(name);
      }
    }
    return [...names];
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// The torch package, added on demand
// ---------------------------------------------------------------------------

let suppliedTorchSource: Uint8Array | WebAssembly.Module | undefined;
let suppliedTorchAddress: { url: string; sha256?: string } | undefined;
let torchLoadStarted = false;

/**
 * Supply the torch package's bytes (`zipp_torch.wasm`) or its compiled module
 * before this realm first needs torch, instead of fetching it from next to
 * core's chunk. For a host that already holds the bytes, and for tests, which
 * have no server to fetch from. Byte sources are copied; like the engine's
 * source, it cannot be changed once a load has started.
 *
 * Or where to fetch it (`{ url, sha256 }`): a host that serves a ZIPP of its
 * own names that ZIPP's package, which is the one its engine takes (a package
 * is built for one engine ABI), checked against the digest where one is given.
 * It is fetched only when an app first needs torch.
 */
export function configureZippTorchSource(source: BufferSource | WebAssembly.Module | { url: string; sha256?: string }): void {
  if (torchLoadStarted) {
    throw new Error('The torch package source must be configured before it is first loaded');
  }
  if (source instanceof WebAssembly.Module) {
    suppliedTorchSource = source;
    return;
  }
  if (source && typeof source === 'object' && 'url' in source && typeof source.url === 'string') {
    if (source.sha256 !== undefined && !/^[0-9a-f]{64}$/.test(source.sha256)) throw new TypeError('The torch package digest must be 64 lowercase hex digits');
    suppliedTorchAddress = { url: source.url, ...(source.sha256 ? { sha256: source.sha256 } : {}) };
    return;
  }
  const bytes = source instanceof ArrayBuffer
    ? new Uint8Array(source)
    : ArrayBuffer.isView(source)
      ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
      : null;
  if (!bytes || bytes.byteLength < 8) {
    throw new TypeError('The torch package source must be a WASM module or its bytes');
  }
  suppliedTorchSource = bytes.slice();
}

// Beside the chunk in core's dist/core-runtime/ mirror, which every app that
// ships core copies to assets/core-runtime/ (scripts/build/core-worker-assets.mjs).
// A variable, not a literal, like the script worker's path: a literal would be
// rewritten by Vite into a hashed copy under assets/ that every PWA's glob
// would then precache for every visitor, where this file is for the apps that
// declare torch. assets/core-runtime/ is outside every precache.
const TORCH_WASM_PATH = './core-runtime/zipp_torch.wasm';

/**
 * Where this realm fetches the torch package from, when no source was
 * configured: `core-runtime/zipp_torch.wasm` beside core's chunk. Starts
 * nothing; an offline install can fetch it for an app that declares torch.
 */
export function zippTorchWasmUrl(): URL {
  return new URL(TORCH_WASM_PATH, import.meta.url);
}

async function torchPackageSource(): Promise<Uint8Array | WebAssembly.Module> {
  if (suppliedTorchSource !== undefined) {
    return suppliedTorchSource instanceof WebAssembly.Module ? suppliedTorchSource : suppliedTorchSource.slice();
  }
  const url = suppliedTorchAddress ? new URL(suppliedTorchAddress.url) : zippTorchWasmUrl();
  let response: Response;
  try {
    // Revalidated, not taken from the HTTP cache unasked: the file keeps its
    // name across releases and is served with an hour's max-age, and the
    // engine refuses a package built for another wire protocol or ABI (ZIPP
    // 0.0.24's is protocol 3), so a copy cached before a deployment could
    // fail every torch app until it expired. Unchanged, the server answers
    // 304; offline, the service worker's copy answers as before.
    response = await fetch(url, { cache: 'no-cache', ...(suppliedTorchAddress ? { credentials: 'omit' as const } : {}) });
  } catch (error) {
    throw new Error(`${url.pathname} could not be fetched: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!response.ok) throw new Error(`${url.pathname} answered ${response.status}`);
  countResponse(response, trackLoad('torch', 'torch', { total: responseBodyLength(response) }));
  // Bytes rather than compileStreaming: a server that labels the file with
  // another MIME type still serves the right bytes.
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (suppliedTorchAddress?.sha256) {
    const digest = await sha256Hex(bytes);
    if (digest !== suppliedTorchAddress.sha256) throw new Error(`${url.pathname} is not the torch package its host named (${digest.slice(0, 12)}, expected ${suppliedTorchAddress.sha256.slice(0, 12)})`);
  }
  return bytes;
}

const loadTorch = retryableSingleFlight<void>(async () => {
  await ensureZippWasm();
  if ((await zippPythonPackages()).includes('torch')) return;
  // A host's own ZIPP takes that ZIPP's torch package (a package is built for one engine ABI): the
  // copy beside this chunk is the one for the ZIPP core was built with, which the host's engine
  // would refuse, so a host that named none has no torch to give.
  if (runsHostGlue() && suppliedTorchSource === undefined && !suppliedTorchAddress) {
    throw new Error('The ZIPP this site runs comes without a torch package for this app');
  }
  const [{ addTorch }, source] = await Promise.all([import('../../wasm-zipp-torch/zipp_torch.js'), torchPackageSource()]);
  // ZIPP's own loader: it instantiates the package module and hands its
  // archive to the engine, which checks the format, the engine ABI and every
  // file's SHA-256 before registering anything, and throws with the reason.
  await addTorch({ addPythonPackage: zippGlue().addPythonPackage }, source);
  if (!(await zippPythonPackages()).includes('torch')) {
    throw new Error('the engine did not register the torch package');
  }
});

/**
 * Add ZIPP's torch package to this realm's engine, once: concurrent callers
 * share one load, a success stays for the life of the page, and a failed load
 * (offline for a moment) can be tried again. The package is process-wide for
 * the WASM instance, so every Python engine in the realm then imports torch.
 * A realm whose engine already provides torch loads nothing.
 */
export function ensureZippTorch(): Promise<void> {
  torchLoadStarted = true;
  return loadTorch();
}

/**
 * Fetch the torch package's loader chunk and its module without adding them
 * to the engine, so a service worker that holds this page's fetches keeps
 * both: an offline install calls it for an app that declares torch. The
 * module is fetched past the HTTP cache (`cache: 'reload'`) so the request
 * reaches the worker's route. Rejects when either cannot be fetched; starts
 * nothing, and fixes no source.
 */
export async function preloadZippTorch(init: RequestInit = {}): Promise<void> {
  await import('../../wasm-zipp-torch/zipp_torch.js');
  const url = zippTorchWasmUrl();
  const response = await fetch(url, { cache: 'reload', credentials: 'same-origin', ...init });
  if (!response.ok) throw new Error(`${url.pathname} answered ${response.status}`);
  await response.arrayBuffer();
}
