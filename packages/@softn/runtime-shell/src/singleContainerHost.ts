/**
 * Zero-Three.js container host options for lightweight shells (`@softn/single-shell`,
 * `formlogic-host`) that don't carry `@softn/components`.
 *
 * Supplies `runtimeUrl`, optional `workerUrl`, `engineWasm` (reusing core's JS+Python
 * engine for Python/full-JS tiers), and `frames`, while leaving 3D scenes to load the
 * single shared `vendor/{three,gltf-loader,scene3d-engine}.js` from `container-runtime/`
 * instead of bundling a duplicate Three.js chunk into the host app's `assets/`.
 */
import type { SoftNContainerOptions } from '@softn/container/mount';

export interface HostEnv {
  BASE_URL?: string;
  /** Written by containerRuntimeAssetPlugin: the folder of this build, or the site's one shared folder. */
  VITE_SOFTN_CONTAINER_RUNTIME?: string;
  /** A shared deployment keeps a tiny worker entry in each host's own service-worker scope. */
  VITE_SOFTN_CONTAINER_WORKER?: string;
  /** A shared deployment keeps an in-scope backend worker entry alongside the container worker. */
  VITE_SOFTN_BACKEND_WORKER?: string;
}

/**
 * Where this build keeps the container's Worker and engine files, ending in `/`. A build names
 * its folder by the digest of what is in it, so a file of one release is never answered from a
 * cache for another; the site names one folder for all its apps. The dev server, which serves
 * the files straight from the package, has no digest to name.
 */
export function containerRuntimeUrl(
  env: HostEnv | undefined = (import.meta as unknown as { env?: HostEnv }).env,
  pageUrl: string | undefined = typeof document !== 'undefined' ? document.baseURI : undefined
): string {
  const base = (env?.BASE_URL ?? './').replace(/\/?$/, '/');
  const named = env?.VITE_SOFTN_CONTAINER_RUNTIME;
  const folder = !named ? `${base}assets/container-runtime/` : named.startsWith('/') ? named : `${base}${named}`;
  if (!pageUrl) return folder;
  try {
    return new URL(folder, pageUrl).href;
  } catch {
    return folder;
  }
}

/** Core's engine, compiled once for the page: asked for only when an app needs one of its tiers. */
export const coreEngine = (): Promise<WebAssembly.Module> =>
  import('@softn/core/web-host').then((m) => m.zippEngineForWorker());

/**
 * Whether this page can show a frame of another site at all (an app's `<iframe>` of a site
 * the person allowed it, such as a video player).
 */
export function pageShowsFrames(
  page: { __TAURI__?: unknown; __TAURI_INTERNALS__?: unknown; location?: { protocol?: string; hostname?: string } } | undefined = typeof window !== 'undefined'
    ? (window as unknown as { __TAURI__?: unknown; __TAURI_INTERNALS__?: unknown; location?: { protocol?: string; hostname?: string } })
    : undefined
): boolean {
  if (!page) return false;
  if (page.__TAURI__ !== undefined || page.__TAURI_INTERNALS__ !== undefined) return false;
  return page.location?.protocol !== 'tauri:' && page.location?.hostname !== 'tauri.localhost';
}

export function resolveContainerWorkerUrl(
  env: HostEnv | undefined = (import.meta as unknown as { env?: HostEnv }).env,
  pageUrl: string | undefined = typeof document !== 'undefined' ? document.baseURI : undefined
): string | undefined {
  if (!env?.VITE_SOFTN_CONTAINER_WORKER) return undefined;
  const rawWorker = env.VITE_SOFTN_CONTAINER_WORKER.startsWith('/')
    ? env.VITE_SOFTN_CONTAINER_WORKER
    : `${(env.BASE_URL ?? './').replace(/\/?$/, '/')}${env.VITE_SOFTN_CONTAINER_WORKER}`;
  if (!pageUrl) return rawWorker;
  try {
    return new URL(rawWorker, pageUrl).href;
  } catch {
    return rawWorker;
  }
}

export function resolveBackendWorkerUrl(
  env: HostEnv | undefined = (import.meta as unknown as { env?: HostEnv }).env,
  pageUrl: string | undefined = typeof document !== 'undefined' ? document.baseURI : undefined
): string | undefined {
  if (!env?.VITE_SOFTN_BACKEND_WORKER) return undefined;
  const rawWorker = env.VITE_SOFTN_BACKEND_WORKER.startsWith('/')
    ? env.VITE_SOFTN_BACKEND_WORKER
    : `${(env.BASE_URL ?? './').replace(/\/?$/, '/')}${env.VITE_SOFTN_BACKEND_WORKER}`;
  if (!pageUrl) return rawWorker;
  try {
    return new URL(rawWorker, pageUrl).href;
  } catch {
    return rawWorker;
  }
}

/** Zero-Three.js mount options for standalone single-app shells (`softn-single`, `softn-single-private`). */
export function singleContainerOptions(
  env: HostEnv | undefined = (import.meta as unknown as { env?: HostEnv }).env,
  pageUrl: string | undefined = typeof document !== 'undefined' ? document.baseURI : undefined
): Required<Pick<SoftNContainerOptions, 'runtimeUrl' | 'engineWasm' | 'frames'>> &
  Pick<SoftNContainerOptions, 'workerUrl' | 'backendWorkerUrl'> {
  const workerUrl = resolveContainerWorkerUrl(env, pageUrl);
  const backendWorkerUrl = resolveBackendWorkerUrl(env, pageUrl);
  return {
    runtimeUrl: containerRuntimeUrl(env, pageUrl),
    ...(workerUrl ? { workerUrl } : {}),
    ...(backendWorkerUrl ? { backendWorkerUrl } : {}),
    engineWasm: { javascript: coreEngine, python: coreEngine, 'python-torch': coreEngine },
    frames: pageShowsFrames() ? 'allow' : 'deny',
  };
}
