/**
 * Per-app offline install for a web container (an app of plain HTML, CSS and scripts that
 * @softn/container runs in a Worker).
 *
 * Such an app was never installed: its card at Home said "Needs connection" for good, and
 * offline it opened only if everything it needed had happened to pass through the service
 * worker before. What it needs is not what a SoftN app needs (lib/offlineInstall.ts): no
 * component chunks, but the container's own files, which the precache leaves out because
 * most apps are not containers. Read from the app's files, for every page it has:
 *
 *   - the container's Worker;
 *   - for each engine tier a page starts on, that engine and its bindings;
 *   - when a script imports `three`, the page's side of a 3D scene and Three.js, and the
 *     model loader when the app carries a model;
 *   - the code of a `<softn-chart>` or `<softn-datagrid>` it names.
 *
 * Each is fetched through the service worker, which keeps the folder's files by the digest
 * in their address and the chunks by their hashed names, and only when all of them are held
 * does the result say `ready`. The app's own files are in the app cache already.
 */
import type { ContainerRuntimeNeeds, ZippEngineTier } from '@softn/container/runtime-needs';
import { hostedContainerFiles, hostedContainerOptions, usesHostEngine } from '@softn/runtime-shell/containerHost';
import { installFullEngine } from './installFullEngine';
import { keepLoadedScripts } from './keepLoadedScripts';
import type { OfflineInstallResult } from './offlineInstall';
import { serviceWorkerControls } from './serviceWorkerControls';

export interface ContainerInstallApp {
  /** The cache record's id, which installs dedupe on. */
  id: string;
  /** The app's archive, or its files. */
  source: Uint8Array | Record<string, string | Uint8Array>;
}

/** The parts of @softn/container an install uses; the package itself outside tests. */
export interface ContainerInstallModule {
  containerRuntimeNeeds: (source: ContainerInstallApp['source']) => Promise<ContainerRuntimeNeeds>;
  preloadContainerFeatures: (
    needs: Pick<ContainerRuntimeNeeds, 'three' | 'models' | 'extensions' | 'sqlite' | 'device'>,
    options?: { runtimeUrl?: string; hostThree?: () => Promise<unknown> }
  ) => Promise<string[]>;
  engineFileFor: (tier: ZippEngineTier) => string;
  glueFileFor: (tier: ZippEngineTier, meta: Record<string, unknown> | null) => string;
}

export interface ContainerInstallOptions {
  /** Closing the tab that started the install aborts it. */
  signal?: AbortSignal;
  /** Resolves true once something will keep what is fetched: a controlling service worker. */
  cacheHolder?: () => Promise<boolean>;
  fetch?: typeof globalThis.fetch;
  installFullEngine?: typeof installFullEngine;
  keepLoadedScripts?: typeof keepLoadedScripts;
  /** @softn/container, loaded when the first container app is installed. */
  container?: () => Promise<ContainerInstallModule>;
  /** Where the container's files are and which Three.js a scene is drawn with; this build's outside tests. */
  host?: () => { runtimeUrl: string; hostThree?: () => Promise<unknown> };
}

const inFlight = new Map<string, Promise<OfflineInstallResult>>();

/**
 * Install one container app for offline use. Resolves, never rejects, with what was
 * established; one run per record at a time, as installAppOffline has it.
 */
export function installContainerOffline(app: ContainerInstallApp, options: ContainerInstallOptions = {}): Promise<OfflineInstallResult> {
  const running = inFlight.get(app.id);
  if (running) return running;
  const run: Promise<OfflineInstallResult> = performInstall(app, options)
    .catch((err): OfflineInstallResult => ({
      ready: false,
      features: [],
      missing: [],
      workerAssets: 'not-needed',
      optionalOnline: [],
      error: `The app's files could not be read: ${err instanceof Error ? err.message : String(err)}`,
    }))
    .finally(() => {
      if (inFlight.get(app.id) === run) inFlight.delete(app.id);
    });
  inFlight.set(app.id, run);
  return run;
}

async function performInstall(app: ContainerInstallApp, options: ContainerInstallOptions): Promise<OfflineInstallResult> {
  const { signal } = options;
  const result: OfflineInstallResult = { ready: false, features: [], missing: [], workerAssets: 'not-needed', optionalOnline: [] };
  const cancelled = (): OfflineInstallResult => ({ ...result, ready: false, error: 'The install was cancelled.' });
  if (signal?.aborted) return cancelled();

  // Something has to keep what is fetched, or none of it outlasts the tab.
  const held = await (options.cacheHolder ?? serviceWorkerControls)();
  if (signal?.aborted) return cancelled();
  if (!held) {
    result.error =
      'No service worker controls this page yet, so nothing fetched now would be kept; the install runs again the next time the app opens.';
    return result;
  }

  const container = await (options.container ?? (() => import('@softn/container/runtime-needs') as Promise<ContainerInstallModule>))();
  const needs = await container.containerRuntimeNeeds(app.source);
  if (signal?.aborted) return cancelled();
  const host = (options.host ?? hostedContainerOptions)();
  const extIds = Array.from(
    new Set([
      ...(needs.applicationRuntime ? [needs.applicationRuntime] : []),
      ...(needs.applicationRuntimes ?? []),
    ])
  ).sort();
  result.features = [
    ...needs.tiers.map((tier) => `engine:${tier}`),
    ...(needs.three ? ['three'] : []),
    ...needs.extensions,
    ...extIds.map((id) => `runtime:${id}`),
  ].sort();

  // The folder's files, past the HTTP cache so that each reaches the service worker's route
  // (which answers from its own copy when it has one, and fetches and keeps it when not).
  const fetchFn = options.fetch ?? fetch;
  const isPureExtension = Boolean(needs.applicationRuntime) && needs.tiers.length === 0;
  const files = isPureExtension
    ? []
    : hostedContainerFiles(needs.tiers, container, host.runtimeUrl, {
        backend: Boolean(needs.sqlite),
        legacyUi: Boolean(needs.legacyUi),
        backendTier: needs.backendTier,
      });
  const fullEngine = usesHostEngine(needs.tiers, needs.backendTier)
    ? (options.installFullEngine ?? installFullEngine)(signal).then(() => true, () => false)
    : true;
  let workerScriptText = '';
  const fetched = await Promise.all(
    files.map(async (url) => {
      try {
        const response = await fetchFn(url, { cache: 'reload', credentials: 'same-origin', signal });
        // The body is read to its end: a response cut short is not a file held.
        if (response.ok) {
          const buf = await response.arrayBuffer();
          if (url.endsWith('/container-worker.js')) {
            workerScriptText = new TextDecoder().decode(buf);
          }
        }
        return response.ok;
      } catch {
        return false;
      }
    })
  );
  if (!(await fullEngine)) result.missing.push('engine:full');
  if (signal?.aborted) return cancelled();
  files.forEach((url, index) => {
    if (!fetched[index]) result.missing.push(url.slice(host.runtimeUrl.length));
  });

  // Shared chunks can be imported only by lazy modules (e.g. both renderers
  // import shared lighting and geometry code). Follow the selected modules
  // from our built worker, never imports from the guest's own scripts.
  if (workerScriptText) {
    const queued = new Set<string>();
    let pending: string[] = [];
    const enqueue = (path: string) => {
      if (queued.has(path)) return;
      queued.add(path);
      pending.push(path);
    };
    // The parts of a browser an app may name (guest-web-extras.ts) are one small file: always held.
    const wantedChunkPrefixes: string[] = ['chunk-', 'guest-web-extras-'];
    const wf = new Set(needs.workerFeatures ?? []);
    if (needs.three) wantedChunkPrefixes.push('three-worker-host-', 'guest-three-native-');
    if (wf.has('webgpu')) {
      wantedChunkPrefixes.push('studio-webgpu-');
      enqueue('vendor/three-webgpu.js');
    }
    if (needs.three || wf.has('webgl')) wantedChunkPrefixes.push('webgl-worker-host-', 'guest-webgl-');
    if (wf.has('indexeddb')) wantedChunkPrefixes.push('guest-indexeddb-');
    if (wf.has('react')) wantedChunkPrefixes.push('guest-react-vendor-');
    if (wf.has('jsx')) wantedChunkPrefixes.push('jsx-transform-');
    if (wf.has('worker')) wantedChunkPrefixes.push('guest-worker-scope-');
    if (wf.has('vendors')) wantedChunkPrefixes.push('guest-vendors-');
    if (needs.legacyUi) wantedChunkPrefixes.push('guest-legacy-v1-');
    const enqueueImports = (script: string, entry: boolean) => {
      // Entry imports are relative to the runtime root, chunk imports to
      // worker-chunks/. Only flat, known names can be added to the queue.
      const imports = entry
        ? /["']\.\/worker-chunks\/([A-Za-z0-9._-]+\.js)["']/g
        : /["']\.\/([A-Za-z0-9._-]+\.js)["']/g;
      for (const [, name] of script.matchAll(imports)) {
        if (wantedChunkPrefixes.some((p) => name.startsWith(p))) enqueue('worker-chunks/' + name);
      }
    };
    enqueueImports(workerScriptText, true);
    if (needs.three) {
      enqueue('vendor/three.js');
      if (needs.models) enqueue('vendor/gltf-loader.js');
    }
    while (pending.length > 0) {
      const extraList = pending;
      pending = [];
      const extraOk = await Promise.all(
        extraList.map(async (rel) => {
          try {
            const response = await fetchFn(host.runtimeUrl + rel, { cache: 'reload', credentials: 'same-origin', signal });
            if (!response.ok) return false;
            const bytes = await response.arrayBuffer();
            if (rel.startsWith('worker-chunks/')) enqueueImports(new TextDecoder().decode(bytes), false);
            return true;
          } catch {
            return false;
          }
        })
      );
      if (signal?.aborted) return cancelled();
      extraList.forEach((rel, index) => {
        if (!extraOk[index]) result.missing.push(rel);
      });
    }
  }

  // Cache any required verified proprietary ZIPP runtime extension packs (`extensions/catalogue.json`
  // + each runtime's manifest and files) so offline status is accurate instead of falsely reporting ready.
  if (extIds.length > 0) {
    const resolveExtensionAssetUrl = (relPath: string): string | null => {
      if (!relPath || relPath.includes('\\') || relPath.includes('\0') || relPath.startsWith('/')) return null;
      try {
        const pageOrigin = typeof location !== 'undefined' && location.origin && location.origin !== 'null'
          ? location.origin
          : 'https://softn.local';
        const extRoot = new URL('extensions/', new URL(host.runtimeUrl, pageOrigin));
        const resolved = new URL(relPath, extRoot);
        if (resolved.origin !== extRoot.origin || !resolved.href.startsWith(extRoot.href)) return null;
        return resolved.pathname + resolved.search;
      } catch {
        return null;
      }
    };
    const isHardExtension = (id: string): boolean => needs.applicationRuntime === id;
    const recordExtGap = (id: string, gap: string, coreOnlyHost = false): void => {
      if (coreOnlyHost && !isHardExtension(id)) result.optionalOnline.push(gap);
      else result.missing.push(gap);
    };
    try {
      const catUrl = resolveExtensionAssetUrl('catalogue.json');
      const catResp = catUrl
        ? await fetchFn(catUrl, {
            cache: 'reload',
            credentials: 'same-origin',
            signal,
          })
        : null;
      if (!catResp || !catResp.ok) {
        const coreOnlyHost = Boolean(catResp && catResp.status === 404);
        for (const id of extIds) recordExtGap(id, `extensions/${id}`, coreOnlyHost);
      } else {
        const cat = (await catResp.json()) as {
          runtimes?: Record<string, { basePath?: string; manifestPath?: string; entry?: string }>;
        };
        for (const id of extIds) {
          const entry = cat?.runtimes?.[id];
          if (!entry?.basePath || !entry?.manifestPath) {
            recordExtGap(id, `extensions/${id}`);
            continue;
          }
          const normalizedBase = entry.basePath.endsWith('/') ? entry.basePath : `${entry.basePath}/`;
          const manUrl = resolveExtensionAssetUrl(entry.manifestPath);
          if (!manUrl) {
            recordExtGap(id, `extensions/${entry.manifestPath}`);
            continue;
          }
          const manResp = await fetchFn(manUrl, {
            cache: 'reload',
            credentials: 'same-origin',
            signal,
          });
          if (!manResp.ok) {
            recordExtGap(id, `extensions/${entry.manifestPath}`);
            continue;
          }
          const man = (await manResp.json()) as { files?: Array<{ path?: string; role?: string }> };
          const packFileSet = new Set<string>(
            (man.files ?? [])
              .filter((f) => f?.role !== 'types')
              .map((f) => f?.path)
              .filter(
                (p): p is string =>
                  typeof p === 'string' &&
                  p.length > 0 &&
                  !/\.(?:br|gz|map)$/i.test(p) &&
                  !/\.d\.ts$/i.test(p) &&
                  !/(?:^|\/)formlogic-adapter\.m?js$/i.test(p)
              )
          );
          if (typeof entry.entry === 'string' && entry.entry.length > 0) {
            packFileSet.add(entry.entry);
          }
          const packFiles = [...packFileSet];
          if (packFiles.length === 0) {
            recordExtGap(id, `extensions/${id}`);
            continue;
          }
          const packOk = await Promise.all(
            packFiles.map(async (rel) => {
              const assetUrl = resolveExtensionAssetUrl(`${normalizedBase}${rel}`);
              if (!assetUrl) return false;
              try {
                const r = await fetchFn(assetUrl, {
                  cache: 'reload',
                  credentials: 'same-origin',
                  signal,
                });
                if (r.ok) await r.arrayBuffer();
                return r.ok;
              } catch {
                return false;
              }
            })
          );
          if (signal?.aborted) return cancelled();
          packFiles.forEach((rel, idx) => {
            if (!packOk[idx]) recordExtGap(id, `extensions/${normalizedBase}${rel}`);
          });
        }
      }
    } catch {
      if (signal?.aborted) return cancelled();
      for (const id of extIds) recordExtGap(id, `extensions/${id}`);
    }
  }

  // What the container loads the first time an app draws a scene or names one of its elements.
  const absent = isPureExtension ? [] : await container.preloadContainerFeatures(needs, host);
  if (signal?.aborted) return cancelled();
  result.missing.push(...absent);

  // An app opened before the worker was there has those already, and nothing was asked for.
  const lost = await (options.keepLoadedScripts ?? keepLoadedScripts)(signal);
  if (signal?.aborted) return cancelled();
  result.missing.push(...lost);

  result.ready = result.missing.length === 0;
  return result;
}
