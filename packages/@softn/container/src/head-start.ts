/**
 * What an app will ask the runtime for, begun before the app itself has arrived.
 *
 * A container learns what an app needs from the app's files, so everything it needs (the engine,
 * the Workers, the parts of the runtime a Worker loads on demand) used to wait for the whole
 * archive and then came one after another: each a round trip, behind twenty megabytes of game. A
 * host that knows the app beforehand, as a directory that has read it does, says what it needs,
 * and all of that is fetched, compiled and started beside the archive.
 *
 * It is a head start and nothing else. The app's own files still decide what it runs on: a need
 * named wrongly costs a download, one left out is met when the app's files ask for it, and a
 * Worker that did not start is started again by the mount, which says what is wrong with it.
 */
import { ENGINE_FILENAMES, engineCovers, glueFileFor } from './engine-tier';
import { getSharedCompiledEngine, wholeRuntimeUrl } from './shared-engine';
import { startModuleWorker } from './worker-start';
import type { ContainerHeadStart, ContainerNeeds, HostToWorkerMsg, SoftNContainerOptions, ZippEngineTier } from './types';

type HeadStartOptions = Pick<
  SoftNContainerOptions,
  'runtimeUrl' | 'workerUrl' | 'backendWorkerUrl' | 'engineWasm' | 'xdbWasm' | 'xdbGlueUrl' | 'isolation'
>;

/** A Worker started ahead, and whether it is still good to be handed an app. */
class WaitingWorker {
  private worker: Worker | null;
  private readonly failed = () => {
    this.worker?.terminate();
    this.worker = null;
  };

  constructor(
    readonly url: string,
    name: string,
    first: Extract<HostToWorkerMsg, { type: 'prepare' }>
  ) {
    this.worker = startModuleWorker(url, { name });
    this.worker.addEventListener('error', this.failed);
    this.worker.postMessage(first);
  }

  take(url: string): Worker | null {
    const worker = this.worker;
    if (!worker || url !== this.url) return null;
    this.worker = null;
    worker.removeEventListener('error', this.failed);
    return worker;
  }

  dispose(): void {
    this.failed();
  }
}

export function startContainerAhead(needs: ContainerNeeds, options: HeadStartOptions): ContainerHeadStart {
  const nothing: ContainerHeadStart = { takeWorker: () => null, takeBackendWorker: () => null, dispose: () => {} };
  if (options.isolation === 'inline' || typeof Worker !== 'function') return nothing;

  const runtimeUrl = wholeRuntimeUrl(options.runtimeUrl);
  /** The tier's engine, where the mount will look for it (softn-app.ts), and the name of its bindings. */
  const engine = (tier: ZippEngineTier): string => {
    const supplied = options.engineWasm?.[tier];
    const module =
      typeof supplied === 'function'
        ? (async () => {
            const given = await supplied();
            return typeof given === 'string' ? getSharedCompiledEngine(given) : given;
          })()
        : typeof supplied === 'string'
          ? getSharedCompiledEngine(supplied)
          : supplied
            ? null
            : getSharedCompiledEngine(`${runtimeUrl}engines/${ENGINE_FILENAMES[tier]}`);
    module?.catch(() => undefined);
    // The engine a host lends for JavaScript and Python is the one built with both.
    return supplied && (tier === 'javascript' || tier === 'python' || tier === 'python-torch')
      ? glueFileFor(tier, { variant: 'javascript-python-base' })
      : glueFileFor(tier, null);
  };

  let page: WaitingWorker | null = null;
  let backend: WaitingWorker | null = null;
  try {
    const backendGlue: string[] = [];
    if (needs.backend) backendGlue.push(engine(needs.backend));
    if (needs.backend || needs.sqlite) {
      if (!options.xdbWasm) getSharedCompiledEngine(`${runtimeUrl}engines/xdb-wasm.wasm`).catch(() => undefined);
      if (!options.xdbGlueUrl) backendGlue.push('xdb-wasm.glue.js');
      void import('./local-backend-transport').catch(() => undefined);
      backend = new WaitingWorker(options.backendWorkerUrl || `${runtimeUrl}backend-worker.js`, 'softn-backend', {
        type: 'prepare',
        runtimeUrl,
        bindings: backendGlue,
        parts: [],
      });
    }
    if (needs.engine) {
      // An app with a backend here runs its pages on the backend's engine, where that one does.
      const tier = needs.backend && engineCovers(needs.backend, needs.engine) ? needs.backend : needs.engine;
      page = new WaitingWorker(options.workerUrl ?? `${runtimeUrl}container-worker.js`, 'softn', {
        type: 'prepare',
        runtimeUrl,
        bindings: [tier === needs.backend ? backendGlue[0] : engine(tier)],
        parts: [...(needs.parts ?? [])],
      });
    }
  } catch {
    // A browser that will not start a Worker here says so when the app is mounted.
  }
  return {
    takeWorker: (url) => page?.take(url) ?? null,
    takeBackendWorker: (url) => backend?.take(url) ?? null,
    dispose: () => {
      page?.dispose();
      backend?.dispose();
    },
  };
}
