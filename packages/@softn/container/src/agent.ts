import { AGENT_LIMITS, inspectAgent, readAgentSnapshot, type AgentManifest, type AgentScope, type AgentSnapshot } from '@softn/bundle-format/agent';
import { mountSoftNContainer, type SoftNContainerHandle } from './softn-app';
import type { ContainerManifest, SoftNContainerOptions } from './types';
import { agentChannels, type AgentChannel, type AgentSend } from './agent-channel';
import { createAgentSession, AgentRejection, type AgentSession } from './agent-session';

export * from './agent-session';
export type * from './agent-sdk';

export interface AgentMountOptions extends Pick<SoftNContainerOptions, 'workerUrl' | 'engineWasm' | 'runtimeUrl'> {
  granted: AgentScope[];
  signal: AbortSignal;
  /** Optional pin to the archive the user reviewed. */
  digest?: string;
  onStop?: () => void;
}

function visible(root: ShadowRoot, id: string) {
  const elements = root.querySelectorAll('[data-softn-action]');
  const matches = Array.from(elements).filter(el => el.getAttribute('data-softn-action') === id);
  const el = matches[0];
  return matches.length === 1 && el.isConnected && !el.matches(':disabled') &&
    !el.closest('[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"]') &&
    el.getClientRects().length > 0 && (el.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) ?? true);
}

/**
 * Start an independent local run from immutable archive bytes. Never borrow a
 * human tab's backend, imports, permissions, storage, page state or callbacks.
 */
export async function mountAgent(host: HTMLElement, bytes: Uint8Array | ArrayBuffer, options: AgentMountOptions): Promise<AgentSession> {
  const { signal, digest, onStop, workerUrl, runtimeUrl, engineWasm } = options;
  if (signal.aborted || !options.granted.includes('observe') || typeof Worker !== 'function') throw Error('DENIED');
  const granted = [...options.granted];
  const source = new Uint8Array(bytes).slice();
  const life = new AbortController();
  let session: AgentSession | undefined;
  let handle: SoftNContainerHandle | undefined;
  let seq = 0, bound = false, simulate = false, reset = false;
  let send: AgentSend | undefined;
  let current: { seq: number; resolve(s: AgentSnapshot): void; reject(error: Error): void } | undefined;
  let info: ContainerManifest;
  let agent: AgentManifest;
  let pinned = digest;
  let generation = 0, runId = 0;
  let setupError = 'NOT_READY';
  let feature: string | undefined;
  function stop() {
    if (life.signal.aborted) return;
    life.abort();
    signal.removeEventListener('abort', stop);
    current?.reject(Error('REVOKED'));
    current = undefined;
    handle?.dispose();
    handle = undefined;
    send = undefined;
    session?.dispose();
    onStop?.();
  }
  signal.addEventListener('abort', stop, { once: true });

  async function boot(seed?: number): Promise<AgentSnapshot> {
    const run = ++generation;
    handle?.dispose();
    handle = undefined;
    send = undefined;
    let first = true;
    let lastLocalRun: number | undefined;
    let latest: AgentSnapshot | undefined;
    let resolve!: (s: AgentSnapshot) => void, reject!: (e: Error) => void;
    const registration = new Promise<AgentSnapshot>((yes, no) => { resolve = yes; reject = no; });
    const cancel = () => reject(Error(setupError));
    life.signal.addEventListener('abort', cancel, { once: true });
    const channel: AgentChannel = {
      mode: 'app', digest: '', seed, stop, nextRun: () => { lastLocalRun = undefined; return ++runId; },
      open(manifest, hash) {
        const declaration = inspectAgent(manifest.raw?.agent).agent;
        const backend = manifest.backend;
        // A previously refused backend must never start as an accidental
        // consequence of a runtime update. Require a second, explicit opt-in.
        const temporary = declaration?.backend === 'temporary';
        const local = backend && manifest.raw?.backend &&
          (backend.runtime === 'javascript' || backend.runtime === 'typescript') &&
          (backend.mode ?? 'api') === 'api' && !backend.interceptOrigins?.length &&
          !Object.keys(backend.env ?? {}).length;
        if (!declaration || !hash || (pinned && pinned !== hash) || manifest.mode === 'extension' ||
            manifest.backendRouting || manifest.raw?.backendRouting || manifest.ssrEntry ||
            (temporary ? !local : !!(backend || manifest.raw?.backend || manifest.databases?.length))) {
          setupError = 'DENIED';
          throw Error(setupError);
        }
        agent = declaration;
        info = manifest;
        channel.mode = declaration.mode ?? 'app';
        pinned = channel.digest = hash;
      },
      report(json, post) {
        if (life.signal.aborted || generation !== run) return;
        try {
          const report = JSON.parse(json);
          if (report.seq !== undefined && report.seq !== current?.seq) return;
          if (report.error) {
            if (report.seq !== undefined && current) {
              current.reject(report.error === 'NOT_AVAILABLE' ? new AgentRejection('NOT_AVAILABLE') : Error('OUTCOME_UNKNOWN'));
              return;
            }
            setupError = report.error === 'UNSUPPORTED_FEATURE' ? 'UNSUPPORTED_FEATURE' : 'NOT_READY';
            if (setupError === 'UNSUPPORTED_FEATURE' && ['gpu-readback','unmanaged-dom','collision-data','world-cell'].includes(report.feature)) {
              feature = report.feature;
            }
            stop();
            return;
          }
          const value = readAgentSnapshot(report.snapshot, agent.fields);
          // Worker-local run numbers restart on each level or reset. Expose a
          // monotonic counter for the lifetime of the outer grant.
          if (channel.mode === 'headless' && typeof value.state.runId === 'number') {
            // A hook can also restart this scene inside the same worker.
            if (lastLocalRun !== undefined && lastLocalRun !== value.state.runId) ++runId;
            lastLocalRun = value.state.runId;
            value.state.runId = runId;
          }
          if (report.seq !== undefined) {
            current?.resolve(value);
            return;
          }
          if (first && value.status && value.status !== 'ready') return;
          bound = report.bound === true;
          simulate = channel.mode === 'headless' && report.simulate === true;
          reset = agent.backend === 'temporary' || report.reset === true;
          latest = value;
          send = post;
          if (first) {
            first = false;
            resolve(value);
          } else session?.publish(value);
        } catch {
          setupError = 'INVALID_INPUT';
          stop();
        }
      },
    };
    const mount: SoftNContainerOptions = {
      source, runtimeUrl, engineWasm, workerUrl, signal: life.signal,
      permissionsOverride: {permissions:{}}, permissionMode: 'deny', persistStorage: false, isolation: 'worker', modelCacheScope: false,
      frames: 'deny', nestedApps: 'deny', dynamicPreviews: 'deny', downloads: 'deny',
      onExternalLink: () => {}, onError: () => { if (first) stop(); },
    };
    agentChannels.set(mount, channel);
    const deadline = setTimeout(stop, AGENT_LIMITS.setupMs);
    try {
      const [, snapshot] = await Promise.all([
        mountSoftNContainer(host, mount).then(mounted => {
          if (life.signal.aborted || run !== generation) mounted.dispose();
          else handle = mounted;
        }, error => {
          if (error instanceof Error && error.message === 'DENIED') setupError = 'DENIED';
          throw error;
        }), registration,
      ]);
      if (life.signal.aborted) throw Error('REVOKED');
      return latest ?? snapshot;
    } finally {
      clearTimeout(deadline);
      life.signal.removeEventListener('abort', cancel);
    }
  }

  try {
    const initial = await boot();
    session = createAgentSession({
      initial, digest: pinned!, mode: agent!.mode ?? 'app', agent: agent!, isolated: true,
      appId: info!.id, bundleVersion: info!.version, dispose: stop,
      granted: granted.filter(scope => scope === 'simulate' ? simulate : scope === 'reset' ? reset : true),
      async execute(operation, command, abort) {
        if (abort.aborted || !send || !handle) throw new AgentRejection('CANCELLED');
        if (bound && command.action && !visible(handle.shadowRoot, command.action)) throw new AgentRejection('NOT_AVAILABLE');
        // Fresh module scope, timers, script globals, level router, and temporary storage.
        if (operation === 'reset' && (agent.mode === 'headless' || agent.backend === 'temporary')) {
          return boot(command.seed);
        }
        const id = ++seq;
        const post = send;
        const cancel = () => {
          // Stop terminates this worker outright. Only pause and command
          // cancellation need a cooperative message to a live worker.
          if (life.signal.aborted) return;
          try { post({type:'agent-cancel', seq:id}); }
          catch { current?.reject(Error('OUTCOME_UNKNOWN')); }
        };
        abort.addEventListener('abort', cancel, { once:true });
        try {
          return await new Promise<AgentSnapshot>((resolve, reject) => {
            current = {seq:id, resolve, reject};
            post({type:'agent-command', seq:id, operation, command});
          });
        } finally {
          abort.removeEventListener('abort', cancel);
          current = undefined;
        }
      },
    });
    return session;
  } catch {
    stop();
    throw Object.assign(Error(setupError), {code: setupError, feature});
  }
}
