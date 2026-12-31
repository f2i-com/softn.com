/**
 * Per-app offline install for the web shell.
 *
 * "The shell works offline" and "this app works offline" are two claims. The
 * service worker (vite.config.ts) makes the first: it precaches the entry,
 * its static closure and the modules every app needs, and keeps any feature
 * chunk it has served once (CacheFirst, `softn-feature-chunks`). It cannot
 * make the second, because a feature is fetched the first time a document
 * renders it — a Scene3D behind `#if (page === 'game')` is not fetched until
 * the game page is — so an app opened offline before every route had been
 * visited failed on the route that had not. Its bundle was in IndexedDB the
 * whole time; the code to render it was not.
 *
 * This module makes the second claim, one app at a time, while the network
 * is up. Every lazy component that any branch of the app's documents names
 * is loaded through the registry, so its chunk passes through the service
 * worker and stays in the runtime cache, and so is what such a component
 * fetches later still (`offlineExtras`: Scene3D's model loaders, controls
 * and effects, QRReader's decoder); the peer-sync runtime is fetched when
 * the app asked for `sync`; the workers' files are fetched through the
 * worker asset route — the script worker for an app whose manifest runs its
 * script in one, the sandbox worker for an app whose code reaches
 * `softn.sandbox`, the local-model worker for an app that asked for `ai`;
 * for such an app the AI runtime's own chunks too; and for an app that
 * declares the torch Python package, its loader chunk and zipp_torch.wasm.
 * Only when all of that is held does the result say `ready`.
 * Nothing here imports a feature itself — every load goes through the
 * registry's own loaders — so this file adds nothing to the entry closure,
 * which test/build-graph.test.ts holds.
 *
 * What stays a download: an AI model. The runtime that runs one is installed
 * with the app, and a model is kept in Cache Storage the first time the app
 * loads it, so an app reported ready with `optionalOnline: ['ai']` runs a
 * model it has loaded before offline, and needs the network for one it has not.
 */

import {
  collectAllComponentTags,
  composePage,
  getDefaultRegistry,
  hasPageHandlers,
  mainPage,
  parse,
  preloadAIRuntime,
  preloadSyncRuntime,
  preloadWasmRuntime,
  preloadZippTorch,
  type ComponentRegistry,
  type PythonProject,
  type SoftNDocument,
} from '@softn/core';
import { serviceWorkerControls } from './serviceWorkerControls';
export { serviceWorkerControls } from './serviceWorkerControls';
import { installFullEngine } from './installFullEngine';
import { keepLoadedScripts } from './keepLoadedScripts';
import { keepClassicAssets } from '@softn/runtime-shell/classicAssets';
import { hostedContainerFiles, hostedContainerOptions, usesHostEngine } from '@softn/runtime-shell/containerHost';

export interface OfflineInstallApp {
  /** The cache record's id, which installs dedupe on. */
  id: string;
  /** The composed source the renderer parses: every page, every branch. */
  source: string;
  /** Other pages a link can open, even when the entry is a static page. */
  textFiles?: ReadonlyMap<string, string>;
  /** The manifest's `config.execution`: a worker needs its files held too. */
  execution?: 'worker' | 'main';
  /** What the bundle's permission.json asked for, as bundleProcessor reads it. */
  capabilities?: readonly string[];
  /** Python source and declared packages are separate from the composed markup. */
  python?: PythonProject;
}

export type WorkerAssetsState = 'not-needed' | 'installed' | 'unavailable';

export interface OfflineInstallResult {
  /** Everything the app can reach is held locally: features, sync runtime, worker files. */
  ready: boolean;
  /**
   * Every lazy component the app's documents can reach, sorted, plus
   * SYNC_RUNTIME when the app asked for `sync`.
   */
  features: string[];
  /** The entries of `features` that could not be fetched. */
  missing: string[];
  workerAssets: WorkerAssetsState;
  /** Capabilities whose runtime stays online by design; the app runs offline without them. */
  optionalOnline: string[];
  /** Why the install did not run to the end, when it did not. */
  error?: string;
}

/** The name `features` and `missing` use for the peer-sync runtime chunk. */
export const SYNC_RUNTIME = 'sync-runtime';
/** The name `missing` uses for the torch package (its loader chunk and zipp_torch.wasm). */
export const TORCH_PACKAGE = 'torch';
/** The name `missing` uses for the AI runtime's own chunks. */
export const AI_RUNTIME = 'ai-runtime';
/** The name `missing` uses for the WebAssembly host (`softn.wasm`). */
export const WASM_RUNTIME = 'wasm-runtime';

/**
 * What an install reaches the world through. Every member defaults to the
 * browser's; tests hand in doubles.
 */
export interface OfflineInstallHost {
  /** The registry the loads go through; the default registry outside tests. */
  registry?: ComponentRegistry;
  installFullEngine?: typeof installFullEngine;
  keepLoadedScripts?: typeof keepLoadedScripts;
  /** Fetches the sync runtime's chunk; core's preloadSyncRuntime outside tests. */
  preloadSync?: () => Promise<void>;
  /** Fetches the torch package's loader and module; core's preloadZippTorch outside tests. */
  preloadTorch?: (init: RequestInit) => Promise<void>;
  /** Fetches the AI runtime's chunks; core's preloadAIRuntime outside tests. */
  preloadAI?: () => Promise<void>;
  /** Fetches the WebAssembly host's chunk; core's preloadWasmRuntime outside tests. */
  preloadWasm?: () => Promise<void>;
  /** What a component fetches after its chunk, or undefined for none; @softn/components' offlineExtras outside tests. */
  componentExtras?: (name: string) => Promise<void> | undefined;
  /** Resolves true once something will keep what is fetched: a controlling service worker. */
  cacheHolder?: () => Promise<boolean>;
  /** For the worker's files. */
  fetch?: typeof globalThis.fetch;
  /** Where the shell is served from; `import.meta.env.BASE_URL` outside tests. */
  baseUrl?: string;
}

export interface OfflineInstallOptions extends OfflineInstallHost {
  /** Closing the tab that started the install aborts it. */
  signal?: AbortSignal;
}

/**
 * The lazy component names a source can reach, on any route.
 *
 * Every branch counts (collectAllComponentTags), unlike the renderer's own
 * first-screen prefetch: a route the user has not visited is exactly what
 * has to be there when the network is not. HTML tags and names the host
 * never registered have no chunk; eager names are in the shell already.
 * Only a name with a loader is a fetch.
 */
export function requiredFeatures(
  source: string | SoftNDocument,
  registry: ComponentRegistry = getDefaultRegistry()
): string[] {
  const names: string[] = [];
  for (const tag of collectAllComponentTags(typeof source === 'string' ? parse(source) : source)) {
    // As the renderer resolves it: `<datagrid>` needs DataGrid's chunk.
    const name = registry.resolveName(tag);
    const state = name === undefined ? undefined : registry.getLoadState(name);
    if (state !== undefined && state !== 'eager' && !names.includes(name!)) names.push(name!);
  }
  return names.sort();
}

function runsScript(doc: SoftNDocument): boolean {
  return Boolean(doc.logic || doc.script || hasPageHandlers(doc.template));
}

function appNeeds(app: OfflineInstallApp, registry: ComponentRegistry) {
  const components = new Set<string>();
  let script = false;
  let sandbox = false;
  let wasm = false;
  let torch = false;
  function includePage({ source, python }: Pick<OfflineInstallApp, 'source' | 'python'>): void {
    const page = parse(source);
    for (const component of requiredFeatures(page, registry)) components.add(component);
    script ||= Boolean(python) || runsScript(page);
    torch ||= python?.packages?.includes(TORCH_PACKAGE) === true;
    for (const code of [source, ...Object.values(python?.files ?? {})]) {
      sandbox ||= SANDBOX_USE.test(code);
      wasm ||= WASM_USE.test(code);
    }
  }

  includePage(app);
  const files = app.textFiles;
  const main = files && mainPage(files);
  for (const path of files?.keys() ?? []) {
    if (path === main || !/\.(?:ui|html?)$/i.test(path)) continue;
    try {
      includePage(composePage(files!, path));
    } catch {
      // Preserve offline engine availability if an additional page cannot be classified.
      script = true;
    }
  }
  return { features: [...components].sort(), script, workers: workerEntries(app, sandbox), wasm, torch };
}

const inFlight = new Map<string, Promise<OfflineInstallResult>>();

/**
 * Install one app for offline use. Resolves — never rejects — with what was
 * established, and reports `ready` only when nothing is missing.
 *
 * One run per record at a time: a second call for the same id while the
 * first is running joins it and gets its result, so two opens of one app
 * do not fetch everything twice. The joined run keeps the first caller's
 * signal, so it stops when the first tab closes; the second tab's open, the
 * next time round, starts its own.
 */
export function installAppOffline(
  app: OfflineInstallApp,
  options: OfflineInstallOptions = {}
): Promise<OfflineInstallResult> {
  const running = inFlight.get(app.id);
  if (running) return running;
  const run: Promise<OfflineInstallResult> = performInstall(app, options).finally(() => {
    // Only clear the slot if it is still this run's; a later call owns it by then.
    if (inFlight.get(app.id) === run) inFlight.delete(app.id);
  });
  inFlight.set(app.id, run);
  return run;
}

/** What an awaited step resolves to when the signal fired first. */
const ABORTED = Symbol('aborted');

async function performInstall(
  app: OfflineInstallApp,
  options: OfflineInstallOptions
): Promise<OfflineInstallResult> {
  const { signal } = options;
  const registry = options.registry ?? getDefaultRegistry();
  const capabilities = app.capabilities ?? [];
  const result: OfflineInstallResult = {
    ready: false,
    features: [],
    missing: [],
    // A worker's files are unavailable until they are seen to be there.
    workerAssets: workerEntries(app).length > 0 ? 'unavailable' : 'not-needed',
    optionalOnline: capabilities.includes('ai') ? ['ai'] : [],
  };

  mark('softn:offline-install:start');
  try {
    if (signal?.aborted) return cancelled(result);

    if (!options.registry) {
      const { preloadUiAppSurface } = await import('./uiSurfaceLoader');
      if ((await abortable(preloadUiAppSurface(), signal)) === ABORTED) return cancelled(result);
    }

    let needs: ReturnType<typeof appNeeds>;
    try {
      needs = appNeeds(app, registry);
      result.features = needs.features;
      if (needs.workers.length) result.workerAssets = 'unavailable';
    } catch (err) {
      result.error = `The app's documents could not be read: ${describe(err)}`;
      return result;
    }
    const wantsSync = capabilities.includes('sync');
    if (wantsSync) result.features.push(SYNC_RUNTIME);

    // Something has to keep what is fetched, or none of this outlasts the
    // tab. Checked before any fetch: a fetch nothing keeps is not an install,
    // and reporting it as one is the lie this module exists to stop.
    const held = await abortable((options.cacheHolder ?? serviceWorkerControls)(), signal);
    if (held === ABORTED) return cancelled(result);
    if (!held) {
      result.error =
        'No service worker controls this page yet, so nothing fetched now would be kept; the install runs again the next time the app opens.';
      return result;
    }

    // Components, through the registry. load() shares the entry's one
    // promise with every wrapper, so a chunk already in flight for the first
    // screen is awaited rather than fetched twice. A rejection cached from an
    // earlier attempt is retried: a network that has since come back is the
    // usual reason to be here at all.
    const componentNames = result.features.filter((name) => name !== SYNC_RUNTIME);
    if (!options.registry) {
      const groups = componentNames.flatMap((name) => registry.getFeature(name) ?? []);
      if (needs.script) groups.push('script');
      try {
        await keepClassicAssets(groups, signal);
      } catch (err) {
        if (signal?.aborted) return cancelled(result);
        result.error = describe(err);
        result.missing.push('classic renderer');
        return result;
      }
    }
    const loads = componentNames.map((name) => {
      // Quiet: the app is on screen and working, and a 3D chunk for a route
      // it has not shown is not something it waits for, so the download bar
      // over it (runtime-shell's LoadProgress) does not count it.
      const attempt =
        registry.getLoadState(name) === 'error'
          ? registry.retry(name, { quiet: true })
          : registry.load(name, { quiet: true });
      return attempt.then(
        () => undefined,
        () => undefined
      );
    });
    if ((await abortable(Promise.all(loads), signal)) === ABORTED) return cancelled(result);
    for (const name of componentNames) {
      if (registry.getLoadState(name) !== 'loaded') result.missing.push(name);
    }

    if (needs.script) {
      result.features.push('engine:full');
      const installed = await abortable(
        (options.installFullEngine ?? installFullEngine)(signal).then(() => true, () => false),
        signal
      );
      if (installed === ABORTED) return cancelled(result);
      if (!installed) result.missing.push('engine:full');
    }

    // What a loaded component fetches later still: a Scene3D's loaders for
    // models it has not named yet, a QRReader's decoder before its first scan.
    let extras = options.componentExtras;
    if (!extras) {
      const lazyMod = await abortable(import('@softn/components/lazy'), signal);
      if (lazyMod === ABORTED) return cancelled(result);
      extras = (name: string) => lazyMod.offlineExtras[name]?.();
    }
    const pending = componentNames
      .filter((name) => !result.missing.includes(name))
      .map((name) => ({ name, run: extras(name) }))
      .filter((entry): entry is { name: string; run: Promise<void> } => entry.run !== undefined)
      .map(({ name, run }) => run.then(() => null, () => name));
    const extrasMissing = await abortable(Promise.all(pending), signal);
    if (extrasMissing === ABORTED) return cancelled(result);
    for (const name of extrasMissing) if (name) result.missing.push(name);

    if (wantsSync) {
      const fetched = await abortable(
        (options.preloadSync ?? preloadSyncRuntime)().then(
          () => true,
          () => false
        ),
        signal
      );
      if (fetched === ABORTED) return cancelled(result);
      if (!fetched) result.missing.push(SYNC_RUNTIME);
    }

    if (needs.workers.length > 0) {
      const installed = await abortable(installWorkerAssets(options, needs.workers), signal);
      if (installed === ABORTED) return cancelled(result);
      result.workerAssets = installed ? 'installed' : 'unavailable';
    }

    // The page's side of the AI runtime: the model host, the capability
    // report and the GPU compute manager, each a chunk of its own.
    if (capabilities.includes('ai')) {
      const ok = await abortable(
        (options.preloadAI ?? preloadAIRuntime)().then(
          () => true,
          () => false
        ),
        signal
      );
      if (ok === ABORTED) return cancelled(result);
      if (!ok) result.missing.push(AI_RUNTIME);
    }

    // The WebAssembly host behind softn.wasm, a chunk of its own; the modules
    // themselves are the app's files and already installed with it.
    if (needs.wasm) {
      const ok = await abortable(
        (options.preloadWasm ?? preloadWasmRuntime)().then(
          () => true,
          () => false
        ),
        signal
      );
      if (ok === ABORTED) return cancelled(result);
      if (!ok) result.missing.push(WASM_RUNTIME);
    }

    // torch is not in the engine the shell loads; the first `import torch`
    // fetches its loader chunk and zipp_torch.wasm. core's preloadZippTorch
    // fetches both past the HTTP cache, so the worker-assets route keeps them.
    if (needs.torch) {
      const preload = options.preloadTorch ?? preloadZippTorch;
      const ok = await abortable(
        preload({ signal }).then(
          () => true,
          () => false
        ),
        signal
      );
      if (ok === ABORTED) return cancelled(result);
      if (!ok) result.missing.push(TORCH_PACKAGE);
    }

    // Classic `.ui` apps that declare `manifest.backend` or `manifest.databases` run an
    // embedded sandboxed backend via `createUiBackendBridge()` -> `@softn/container/backend`.
    const rawManifestText = app.textFiles?.get('manifest.json');
    if (rawManifestText) {
      let parsedUiManifest: Record<string, unknown> | null = null;
      try {
        const parsed = JSON.parse(rawManifestText) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          parsedUiManifest = parsed as Record<string, unknown>;
        }
      } catch {
        parsedUiManifest = null;
      }
      const rawBackend =
        parsedUiManifest?.backend && typeof parsedUiManifest.backend === 'object' && !Array.isArray(parsedUiManifest.backend)
          ? (parsedUiManifest.backend as { runtime?: unknown })
          : null;
      const hasDatabases = Array.isArray(parsedUiManifest?.databases) && parsedUiManifest.databases.length > 0;
      if (rawBackend || hasDatabases) {
        result.features.push('ui-backend');
        const rt = typeof rawBackend?.runtime === 'string' ? rawBackend.runtime.toLowerCase() : '';
        const backendTier =
          rt === 'rust'
            ? ('rust' as const)
            : rt === 'php'
              ? ('php' as const)
              : rt === 'typescript'
                ? ('typescript' as const)
                : rt === 'python'
                  ? ('python' as const)
                  : rawBackend
                    ? ('javascript' as const)
                    : undefined;
        const tiers = backendTier ? [backendTier] : [];
        const containerMod = await abortable(
          import('@softn/container/backend').catch(() => null),
          signal
        );
        if (containerMod === ABORTED) return cancelled(result);
        const tierMod = await abortable(
          import('@softn/container/runtime-needs').catch(() => null),
          signal
        );
        if (tierMod === ABORTED) return cancelled(result);
        if (!containerMod || !tierMod) {
          result.missing.push('ui-backend');
        } else {
          const hostOpts = hostedContainerOptions();
          const backendFiles = hostedContainerFiles(tiers, tierMod, hostOpts.runtimeUrl, {
            backend: true,
            backendTier,
          });
          const fetchFn = options.fetch ?? fetch;
          const fileResults = await abortable(
            Promise.all(
              backendFiles.map(async (url) => {
                try {
                  const resp = await fetchFn(url, { cache: 'reload', credentials: 'same-origin', signal });
                  if (resp.ok) await resp.arrayBuffer();
                  return resp.ok;
                } catch {
                  return false;
                }
              })
            ),
            signal
          );
          if (fileResults === ABORTED) return cancelled(result);
          const needsCoreEngine = backendTier ? usesHostEngine(tiers, backendTier) : false;
          const coreOk = needsCoreEngine
            ? await abortable((options.installFullEngine ?? installFullEngine)(signal).then(() => true, () => false), signal)
            : true;
          if (coreOk === ABORTED) return cancelled(result);
          if (!coreOk || fileResults.some((ok) => !ok)) {
            result.missing.push('ui-backend');
          }
        }
      }
    }

    // What the app had fetched before the worker was there, which none of the loads above asked for again.
    const lost = await abortable((options.keepLoadedScripts ?? keepLoadedScripts)(signal), signal);
    if (lost === ABORTED) return cancelled(result);
    result.missing.push(...lost);

    result.ready = result.missing.length === 0 && result.workerAssets !== 'unavailable';
    return result;
  } finally {
    mark('softn:offline-install:end');
  }
}

function cancelled(result: OfflineInstallResult): OfflineInstallResult {
  result.ready = false;
  result.error = 'The install was cancelled.';
  return result;
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Wait for `promise`, or for the signal, whichever is first. The work behind
 * the promise is not stopped — an import() cannot be — but nothing here
 * waits on it any longer, and its result is not reported.
 */
function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T | typeof ABORTED> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.resolve(ABORTED);
  return new Promise<T | typeof ABORTED>((resolve, reject) => {
    const onAbort = (): void => resolve(ABORTED);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

/** Phase boundaries for scripts/bench/measure.mjs; guarded like the shell's other marks. */
function mark(name: string): void {
  if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
    performance.mark(name);
  }
}

// ── Worker assets ────────────────────────────────────────────────────
//
// Core's workers ship in a copy of what they reach of its dist under
// assets/core-runtime/ (scripts/build/core-worker-assets.mjs; a worker resolves
// `./core-runtime/runtime/script-worker.js` against its own chunk): the
// script worker, which runs an app whose manifest asks for
// `config.execution: "worker"`; the sandbox worker behind
// `softn.sandbox.run`; and the local-model worker behind `softn.ai.model`.
// Those files are outside the precache on purpose — most apps never start a
// worker — and outside the hashed-chunk route too, so they have their own
// runtime route (`softn-worker-assets`, NetworkFirst, since an entry keeps a
// stable name across builds). Installing the app means fetching its workers'
// files through it: each entry, every module it imports, statically or by a
// literal import(), and every file it names with URL() (the model worker's
// modules). Which files those are changes with every core build, so rather
// than a list kept by hand the served entry is read and its imports
// followed, the way the browser will. Not the engine: the glue still names
// `zipp_wasm_bg.wasm` beside itself, but the page posts its own compiled
// engine to the worker, installed for apps with scripts, and there is no copy
// under core-runtime/ to fetch.

/** The copied core dist, relative to the shell's base: where the dev server serves it, and a build of the app alone keeps it. */
const WORKER_ASSET_ROOT = 'assets/core-runtime/';

/**
 * The folder the workers' files are in. Core finds them beside its own chunk
 * (`./core-runtime/`), and in a build this module is a chunk in the same
 * folder, so it finds them the same way: the app's assets/ when the app is
 * built alone, the site's one shared folder when the site is
 * (scripts/build/shared-assets.mjs), where nothing is left under the app's
 * base to fetch. A given base (a test's) and the dev server, whose modules are
 * source files, go by the base.
 */
function workerAssetRoot(options: OfflineInstallOptions): URL {
  if (options.baseUrl === undefined && import.meta.env.PROD) {
    // Not written into the URL() call: Vite would look for the folder as a file to bundle.
    const beside = './core-runtime/';
    return new URL(beside, import.meta.url);
  }
  const base = options.baseUrl ?? import.meta.env.BASE_URL ?? '/';
  const page = typeof location !== 'undefined' ? location.href : 'http://localhost/';
  return new URL(base.replace(/\/?$/, '/') + WORKER_ASSET_ROOT, page);
}
/** A bound on the walk: the three workers reach about twenty files today. */
const WORKER_ASSET_LIMIT = 48;

/** Code that may reach `softn.sandbox`, read from the app's composed source. */
const SANDBOX_USE = /\bsandbox\b/;
/** Code that may reach `softn.wasm`, in JavaScript or Python. */
const WASM_USE = /\bwasm\s*\.\s*(?:load|call|run|read|write|release)/;

/** The workers an app can start, by their entries under the copied dist. */
export function workerEntries(
  app: Pick<OfflineInstallApp, 'execution' | 'source' | 'capabilities'>,
  usesSandbox = SANDBOX_USE.test(app.source),
): string[] {
  const entries: string[] = [];
  if (app.execution === 'worker') entries.push('runtime/script-worker.js');
  if (usesSandbox) entries.push('runtime/sandbox-worker.js');
  if (app.capabilities?.includes('ai')) entries.push('runtime/model-worker.js');
  return entries;
}
/** The ZIPP engine, which a worker takes from the page rather than fetching. */
const ENGINE_FILE = /\/zipp_wasm_bg\.wasm$/;
/**
 * A wasm-bindgen module's own default: `new URL("gguf_wasm_bg.wasm",
 * import.meta.url)`, the file beside the glue, used only when the caller names
 * none. Core's workers always name theirs (`./models/gguf_wasm_bg.wasm`), and
 * the glue is bundled into a worker one folder up, so the default points at a
 * file that was never there. Asked for all the same, in case a build does
 * keep it beside the glue, but its absence is not the install's failure: on a
 * host that answers a missing asset with a 404 (every real one), it failed
 * the install of every app that asked for `ai`.
 */
const GLUE_DEFAULT = /^[\w.-]+_bg\.wasm$/;

const FROM_SPECIFIER = /\bfrom\s*["']([^"']+)["']/g;
const BARE_IMPORT = /\bimport\s*["']([^"']+)["']/g;
const DYNAMIC_IMPORT = /\bimport\(\s*["']([^"']+)["']\s*\)/g;
const META_URL = /new\s+URL\(\s*["']([^"']+)["']\s*,\s*import\.meta\.url\s*\)/g;

/**
 * The files a module names: `import … from '…'`, `export … from '…'`, a
 * bare `import '…'`, a literal `import('…')` (a worker's on-demand module is
 * still one it may need offline, the Python adapter among them), and
 * `new URL('…', import.meta.url)`. Import specifiers must be relative — a
 * bare `react` would resolve to a file under the root that does not exist —
 * where a URL() argument may be a bare file name, which is how the engine
 * glue spells its .wasm.
 */
export function moduleReferences(text: string): string[] {
  const refs: string[] = [];
  for (const pattern of [FROM_SPECIFIER, BARE_IMPORT, DYNAMIC_IMPORT]) {
    for (const match of text.matchAll(pattern)) {
      if (/^\.{1,2}\//.test(match[1])) refs.push(match[1]);
    }
  }
  for (const match of text.matchAll(META_URL)) {
    if (!/^[a-z][a-z0-9+.-]*:|^\/\//i.test(match[1])) refs.push(match[1]);
  }
  return refs;
}

/**
 * Fetch the workers' files so the service worker holds them. `cache:
 * 'reload'` so the request reaches the worker's route rather than being
 * answered from the HTTP cache, which survives no reload. True only when
 * every file in the graph came back 200.
 */
async function installWorkerAssets(options: OfflineInstallOptions, entries: readonly string[]): Promise<boolean> {
  const fetchFn = options.fetch ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!fetchFn) return false;
  const root = workerAssetRoot(options);
  const queue = entries.map((entry) => new URL(entry, root));
  const seen = new Set<string>();
  // Files something names outright, and glue defaults found missing (GLUE_DEFAULT).
  const required = new Set(queue.map((url) => url.href));
  const absentDefaults = new Set<string>();
  while (queue.length) {
    const url = queue.shift()!;
    if (seen.has(url.href)) continue;
    if (seen.size >= WORKER_ASSET_LIMIT) return false;
    seen.add(url.href);
    let response: Response;
    try {
      response = await fetchFn(url.href, {
        cache: 'reload',
        credentials: 'same-origin',
        signal: options.signal,
      });
    } catch {
      return false;
    }
    if (!response.ok) {
      if (response.status === 404 && !required.has(url.href)) {
        absentDefaults.add(url.href);
        continue;
      }
      return false;
    }
    // A .wasm is held as fetched; only a module names further files.
    if (!url.pathname.endsWith('.js')) continue;
    let text: string;
    try {
      text = await response.text();
    } catch {
      return false;
    }
    for (const ref of moduleReferences(text)) {
      const target = new URL(ref, url);
      // The copied dist and nothing else: a reference that leaves it is not
      // the worker's to need, and not this install's to fetch. Nor the
      // engine, which the worker is handed (above).
      if (!target.href.startsWith(root.href) || ENGINE_FILE.test(target.pathname)) continue;
      if (!GLUE_DEFAULT.test(ref)) {
        // Named outright, so needed: also when a glue's default asked for it first and found nothing.
        if (absentDefaults.has(target.href)) return false;
        required.add(target.href);
      }
      queue.push(target);
    }
  }
  return true;
}
