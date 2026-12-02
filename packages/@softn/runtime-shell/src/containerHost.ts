/**
 * What a host that carries @softn/core hands @softn/container: where the container's own
 * files are, and the engine the host already has.
 *
 * The container runs an app on the smallest ZIPP engine that can run it. Two of its engines
 * do something core's cannot: `lite` starts a plain web app on 2.8 MB instead of 6.6, and
 * `typescript` runs TypeScript. The other tiers ask for nothing more than the
 * JavaScript-and-Python engine, which is the engine every SoftN host runs its v1 apps on and
 * hosts download when an app needs it: the Python tiers
 * are that engine, and the `javascript` tier is its JavaScript, `Intl` and `Temporal`
 * included. A host that also kept those engines in the container's folder shipped the first
 * twice and a 4.9 MB subset of it once more (v0.0.43 did, in each of four apps). So the
 * container's folder in a SoftN host holds only `lite` and `typescript`
 * (scripts/build/container-runtime-assets.mjs), and the other tiers are given core's: the
 * one module the page compiles for itself and for every worker it starts.
 *
 * Every host mounts with these options (the web runtime and the single-app shell through
 * WebContainerView, Studio and Builder through their previews), so none of them can name a
 * folder the build did not write or ask the folder for an engine it does not hold.
 */
import type { SoftNContainerOptions, ZippEngineTier } from '@softn/container/mount';
import {
  containerRuntimeUrl,
  coreEngine,
  pageShowsFrames,
  resolveBackendWorkerUrl,
  resolveContainerWorkerUrl,
  singleContainerOptions,
  type HostEnv,
} from './singleContainerHost';

export { containerRuntimeUrl, pageShowsFrames, singleContainerOptions };

/**
 * The app's own Three.js, which every React SoftN host (`web`, `builder`, `studio`) bundles
 * for its 3D components. Companion `ownGltfLoader` ensures `GLTFLoader` binds to the same instance.
 */
const ownThree = (): Promise<unknown> => import('three');
const ownGltfLoader = (): Promise<unknown> => import('three/examples/jsm/loaders/GLTFLoader.js');

/**
 * The options every SoftN host mounts a container with: its files' folder, core's engine
 * for every tier the folder holds no engine for, and the host's own Three.js. The container
 * loads the bindings that go with the engine it is handed, so core's runs under its own
 * whichever tier asked.
 */
export function hostedContainerOptions(
  env: HostEnv | undefined = (import.meta as unknown as { env?: HostEnv }).env,
  pageUrl: string | undefined = typeof document !== 'undefined' ? document.baseURI : undefined
): Required<Pick<SoftNContainerOptions, 'runtimeUrl' | 'engineWasm' | 'hostThree' | 'hostGltfLoader' | 'frames'>> &
  Pick<SoftNContainerOptions, 'workerUrl' | 'backendWorkerUrl'> {
  const workerUrl = resolveContainerWorkerUrl(env, pageUrl);
  const backendWorkerUrl = resolveBackendWorkerUrl(env, pageUrl);
  return {
    runtimeUrl: containerRuntimeUrl(env, pageUrl),
    ...(workerUrl ? { workerUrl } : {}),
    ...(backendWorkerUrl ? { backendWorkerUrl } : {}),
    engineWasm: { javascript: coreEngine, python: coreEngine, 'python-torch': coreEngine },
    hostThree: ownThree,
    hostGltfLoader: ownGltfLoader,
    frames: pageShowsFrames() ? 'allow' : 'deny',
  };
}

/** The tiers given core's engine above, and what that engine says it is (the container picks its bindings by it). */
const CORE_ENGINE_TIERS: ReadonlySet<ZippEngineTier> = new Set(['javascript', 'python', 'python-torch']);
const CORE_ENGINE_META = { variant: 'javascript-python-base' };

function localBackendCoversFullJs(tiers: readonly ZippEngineTier[], backendTier?: ZippEngineTier): boolean {
  if (backendTier !== undefined) {
    return backendTier === 'php' || backendTier === 'rust' || backendTier === 'typescript';
  }
  // Without an explicit backendTier, only `php`/`rust` exclusively imply a local backend engine
  // (`typescript` can be a frontend-only page, which never populates `sharedLocalBackendEngine`).
  return tiers.includes('php') || tiers.includes('rust');
}

export function usesHostEngine(tiers: readonly ZippEngineTier[], backendTier?: ZippEngineTier): boolean {
  // Python tiers always need core's JS+Python engine. Full JS (`javascript`) is covered
  // without core's engine ONLY when a local PHP, Rust, or TypeScript backend supplies
  // `sharedLocalBackendEngine`.
  if (tiers.includes('python') || tiers.includes('python-torch')) return true;
  if (!tiers.includes('javascript')) return false;
  return !localBackendCoversFullJs(tiers, backendTier);
}

/**
 * The files of the container's folder an app on `tiers` is run with, as whole addresses: the
 * Worker, each tier's bindings, and the engine of a tier whose engine is the folder's. A tier
 * that runs on core's engine fetches it at the host's own URL and
 * runs under that engine's bindings.
 *
 * For a host that installs an app before the network goes (the runtime's offline install).
 * The two functions are the container's own, handed in so that this module, which the shell
 * loads at once, does not bring the container with it.
 */
export function hostedContainerFiles(
  tiers: readonly ZippEngineTier[],
  container: {
    engineFileFor: (tier: ZippEngineTier) => string;
    glueFileFor: (tier: ZippEngineTier, meta: Record<string, unknown> | null) => string;
  },
  runtimeUrl: string = containerRuntimeUrl(),
  options?: { backend?: boolean; legacyUi?: boolean; backendTier?: ZippEngineTier }
): string[] {
  const normalizedRuntimeUrl = runtimeUrl.replace(/\/?$/, '/');
  const fullJsCoveredByOtherTier = localBackendCoversFullJs(tiers, options?.backendTier);
  const files = new Set<string>(['container-worker.js']);
  if (options?.legacyUi) {
    files.add('pkg/softn_wasm.js');
    files.add('pkg/softn_wasm_bg.wasm');
  }
  const needsBackend = Boolean(options?.backend) || tiers.includes('php') || tiers.includes('rust');
  if (needsBackend) {
    files.add('backend-worker.js');
    files.add('engines/xdb-wasm.wasm');
    files.add('engines/xdb-wasm.glue.js');
  }
  for (const tier of tiers) {
    if (CORE_ENGINE_TIERS.has(tier)) {
      if (tier === 'javascript' && fullJsCoveredByOtherTier) continue;
      files.add(`engines/${container.glueFileFor(tier, CORE_ENGINE_META)}`);
    } else {
      files.add(`engines/${container.engineFileFor(tier)}`);
      files.add(`engines/${container.glueFileFor(tier, null)}`);
    }
  }
  return [...files].map((file) => normalizedRuntimeUrl + file);
}
