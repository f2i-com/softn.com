/**
 * A per-mount grant in trusted host memory. All adapters, including the
 * accessible controls, use the same queue. The guest only sees commands,
 * never the grant, ledger, nonce, host callbacks or transport handles.
 */
import {
  AGENT_LIMITS as limits, agentJson, inspectAgent, readAgentSnapshot, validAgentRequest, validateAgentArgs,
  type AgentAction, type AgentCommand, type AgentErrorCode, type AgentManifest, type AgentMutation,
  type AgentOperation, type AgentRequest, type AgentResult, type AgentScope, type AgentSnapshot, type AgentStatus,
} from '@softn/bundle-format/agent';
import { randomUUID } from '@softn/bundle-format/crypto';

export type {
  AgentAction, AgentCommand, AgentErrorCode, AgentInput, AgentManifest, AgentMutation, AgentOperation,
  AgentProperty, AgentRequest, AgentResult, AgentSchema, AgentScope, AgentSnapshot, AgentStatus,
} from '@softn/bundle-format/agent';

export interface AgentSessionOptions {
  appId: string;
  bundleVersion: string;
  digest: string;
  mode: string;
  agent: AgentManifest;
  /** Already intersected with host policy, capabilities and user choices. */
  granted: AgentScope[];
  /** A trusted host assertion. Never sourced from the bundle. */
  isolated: boolean;
  initial: AgentSnapshot;
  /** Acknowledges a completed batch with a fresh public snapshot. */
  execute(op: AgentMutation, command: AgentCommand, signal: AbortSignal): Promise<AgentSnapshot>;
  /** Terminates the isolated execution context and destroys temporary data. */
  dispose(): void;
}

export interface AgentDiagnostic {
  operationId: string;
  operation: AgentOperation;
  durationMs: number;
  ticksApplied?: number;
  outcome: AgentErrorCode | 'OK';
}

export interface AgentSession {
  readonly mount: string;
  readonly sessionId: string;
  readonly revision: number;
  readonly status: AgentStatus;
  readonly scopes: AgentScope[];
  readonly operations: AgentOperation[];
  readonly actions: AgentAction[];
  dispatch(op: AgentOperation, input?: unknown, signal?: AbortSignal): Promise<AgentResult>;
  publish(snapshot: AgentSnapshot): void;
  pause(): void;
  resume(): void;
  dispose(): void;
  diagnostics(): AgentDiagnostic[];
}

const rejections = [
  'NOT_AVAILABLE', 'OUT_OF_RANGE', 'INVALID_INPUT', 'NOT_READY', 'UNSUPPORTED_FEATURE',
  'CANCELLED', 'UNKNOWN_ACTION',
] as const;

/** Only use for positively acknowledged, uncommitted commands. Any other error freezes writes. */
export class AgentRejection extends Error {
  constructor(readonly code: typeof rejections[number]) {
    super(code);
  }
}

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function isMutation(op: AgentOperation): op is AgentMutation {
  return op === 'perform' || op === 'advance' || op === 'reset';
}

function signature(action: AgentAction) {
  return agentJson([action.effect, action.inputSchema]);
}

export function createAgentSession(options: AgentSessionOptions): AgentSession {
  const { appId, bundleVersion, mode, digest, execute, dispose } = options;
  const { agent } = inspectAgent(options.agent);
  if (!agent || !options.isolated || !digest || !appId || !options.granted.includes('observe')) {
    throw new Error('Agent access requires an isolated mount, explicit declaration and observation grant.');
  }
  agentJson({ appId, bundleVersion, mode, digest });
  const mount = randomUUID(), sessionId = randomUUID();
  const scopes = agent.scopes.filter(scope => options.granted.includes(scope));
  const operations: AgentOperation[] = ['describe', 'observe', 'listActions'];
  const initial = readAgentSnapshot(options.initial, agent.fields);
  if (initial.status && initial.status !== 'ready') throw new Error('Agent mount is not ready.');
  const fields = agent.fields ?? Object.keys(initial.state);
  const registered = new Map(initial.actions
    .filter(a => scopes.includes('act') && agent.actions.includes(a.id))
    .map(a => [a.id, signature(a)]));
  if (registered.size) operations.push('perform');
  if (scopes.includes('simulate')) operations.push('advance');
  if (scopes.includes('reset')) operations.push('reset');

  // Keep the tool schema stable for the lifetime of the grant. Enabled and
  // disabled states may change, but adding an ID or widening arguments requires a remount.
  function approved(value: AgentSnapshot): AgentSnapshot {
    const snap = readAgentSnapshot(value, fields);
    snap.status ??= 'ready';
    snap.actions = snap.actions.filter(a => registered.has(a.id));
    for (const action of snap.actions) {
      if (registered.get(action.id) !== signature(action)) throw new TypeError('Agent action changed.');
    }
    snap.actions.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    return snap;
  }

  let current = observationOnly(initial);
  let revision = 0, epoch = 0, pending = 0;
  let paused = false, revoked = false, uncertain = false, terminated = false;
  let active: AbortController | undefined;
  let interrupt: (() => void) | undefined;
  let queued = Promise.resolve();
  let buffered: AgentSnapshot | undefined;
  const log: AgentDiagnostic[] = [];
  const times: number[] = [];
  const ledger = new Map<string, { payload: string; result: AgentResult }>();
  const inflight = new Map<string, { payload: string; result: Promise<AgentResult> }>();

  function status(): AgentStatus {
    if (revoked) return 'disposed';
    if (uncertain) return 'failed';
    if (paused) return 'paused';
    return current.status ?? 'ready';
  }

  function failure(code: AgentErrorCode, requestId?: string): AgentResult {
    return {
      ok: false, code, mount, revision, status: status(),
      ...(requestId ? { requestId } : {}),
      ...(code === 'INTERNAL' ? { correlationId: randomUUID() } : {}),
    };
  }

  function observation(): AgentResult {
    const { state, actions } = current;
    return {
      ok: true, mount, revision, status: status(), state,
      actions: actions.filter(a => a.enabled).map(a => a.id),
      ...(typeof state.runId === 'number' ? { runId: state.runId } : {}),
      ...(typeof state.tick === 'number' ? { tick: state.tick } : {}),
    };
  }

  function checkSize(result: AgentResult): AgentResult {
    agentJson(result, limits.observationBytes);
    return result;
  }

  function read(op: AgentOperation): AgentResult {
    const base = { ok: true, mount, revision, status: status() };
    if (op === 'describe') return checkSize({
      ...base, protocolVersion: 1, sessionId, appId, bundleVersion, digest, mode, scopes, operations, fields, limits,
    });
    if (uncertain) return failure('OUTCOME_UNKNOWN');
    if (op === 'listActions') return checkSize({ ...base, catalog: current.actions });
    return checkSize(observation());
  }

  function terminate() {
    if (terminated) return;
    terminated = true;
    try { dispose(); } catch { /* Never expose transport internals to callers. */ }
  }

  function freeze() {
    uncertain = true;
    active?.abort();
    interrupt?.();
    terminate();
  }

  function independent(next: AgentSnapshot) {
    if (agentJson(next, limits.observationBytes) !== agentJson(current, limits.observationBytes)) {
      current = next;
      revision++;
    }
  }

  function observationOnly(snapshot: AgentSnapshot) {
    const next = approved(snapshot);
    delete next.ticksApplied;
    return next;
  }

  async function invoke(op: AgentMutation, command: AgentCommand, requestId: string, signal?: AbortSignal) {
    const controller = new AbortController();
    active = controller;
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    // Cancelling a game asks it to return accepted ticks. The hard deadline
    // remains armed until the acknowledgment arrives or the worker is terminated.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stopped = new Promise<never>((_, reject) => {
      interrupt = () => reject(new Error('Agent execution stopped'));
      // Headless reset creates a new isolated worker and must prepare physics
      // and the script session again, under the same bound as initial setup.
      const deadline = op === 'reset' && mode === 'headless' ? limits.setupMs : limits.deadlineMs;
      timer = setTimeout(() => { interrupt?.(); abort(); }, deadline);
    });
    try {
      const result = await Promise.race([execute(op, command, controller.signal), stopped]);
      if (revoked) return failure('REVOKED');
      if (uncertain) return failure('OUTCOME_UNKNOWN', requestId);
      const next = approved(result);
      const { ticksApplied } = next;
      if (op === 'advance' && (ticksApplied === undefined || ticksApplied > command.ticks!)) {
        throw new Error('Invalid tick receipt');
      }
      if (op !== 'advance' && ticksApplied !== undefined) throw new Error('Unexpected tick receipt');
      // An acknowledged post-commit observation supersedes interim publications.
      delete next.ticksApplied;
      if (ticksApplied === 0) independent(next);
      else { current = next; revision++; }
      const partial = op === 'advance' && controller.signal.aborted && ticksApplied! < command.ticks!;
      return checkSize({
        ...observation(), requestId,
        ...(ticksApplied === undefined ? {} : { ticksApplied }),
        ...(partial ? { ok: false, code: 'CANCELLED' } : {}),
      });
    } catch (error) {
      if (revoked) return failure('REVOKED');
      if (!uncertain && error instanceof AgentRejection && rejections.includes(error.code)) {
        if (buffered) independent(buffered);
        return failure(error.code, requestId);
      }
      freeze();
      return failure('OUTCOME_UNKNOWN', requestId);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      active = undefined;
      interrupt = undefined;
      buffered = undefined;
    }
  }

  async function mutate(op: AgentMutation, req: AgentRequest, payload: string, admission: number, signal?: AbortSignal) {
    const { requestId, expectedRevision, mount: target, ...command } = req;
    if (target !== mount) return failure('WRONG_MOUNT');
    const prior = ledger.get(requestId);
    if (prior) return prior.payload === payload ? prior.result : failure('ID_CONFLICT', requestId);
    if (uncertain) return failure('OUTCOME_UNKNOWN', requestId);
    if (ledger.size >= limits.mutations) return failure('SESSION_LIMIT', requestId);
    if (paused || admission !== epoch) return failure('CANCELLED', requestId);
    if (expectedRevision !== revision) return failure('STALE_REVISION', requestId);
    if (status() !== 'ready' && op !== 'reset') return failure('NOT_READY', requestId);
    if (op === 'perform') {
      const action = current.actions.find(a => a.id === command.action);
      if (!action) return failure('UNKNOWN_ACTION', requestId);
      const error = validateAgentArgs(action.inputSchema, command.args!);
      if (error) return failure(error, requestId);
      if (!action.enabled) return failure('NOT_AVAILABLE', requestId);
    }
    const result = await invoke(op, command, requestId, signal);
    // A timeout can tear down the entire mount synchronously. Do not mask
    // the uncertainty of the operation that triggered that teardown.
    if (revoked) return result.code === 'OUTCOME_UNKNOWN' ? result : failure('REVOKED');
    ledger.set(requestId, { payload, result });
    return result;
  }

  async function admit(op: AgentOperation, input: unknown, signal?: AbortSignal): Promise<AgentResult> {
    if (revoked) return failure('REVOKED');
    if (!operations.includes(op)) return failure('DENIED');
    const now = Date.now();
    while (times.length && times[0] <= now - 1000) times.shift();
    if (times.length >= limits.requestsPerSecond) return failure('BUSY');
    times.push(now);
    if (signal?.aborted) return failure('CANCELLED');
    let encoded: string;
    try { encoded = agentJson(input); } catch { return failure('INVALID_INPUT'); }
    const data: unknown = JSON.parse(encoded);
    const admission = epoch;
    let run: () => Promise<AgentResult> | AgentResult;
    let requestId: string | undefined;
    const payload = op + ':' + encoded;
    if (isMutation(op)) {
      if (!validAgentRequest(op, data)) return failure('INVALID_INPUT');
      if (data.mount !== mount) return failure('WRONG_MOUNT');
      requestId = data.requestId;
      const prior = inflight.get(requestId);
      if (prior) return prior.payload === payload ? prior.result : failure('ID_CONFLICT', requestId);
      if (pending >= limits.pending) return failure('BUSY');
      if (paused && !ledger.has(requestId)) return failure('CANCELLED', requestId);
      pending++;
      run = () => mutate(op, data, payload, admission, signal);
    } else {
      if (encoded !== '{}') return failure('INVALID_INPUT');
      run = () => read(op);
    }
    const task = queued.then(() => {
      if (revoked) return failure('REVOKED');
      if (signal?.aborted) return failure('CANCELLED', requestId);
      return run();
    }).catch(() => failure('INTERNAL')).finally(() => {
      if (requestId) { inflight.delete(requestId); pending--; }
    });
    queued = task.then(() => {});
    if (requestId) inflight.set(requestId, { payload, result: task });
    return task;
  }

  // Reject oversized initial responses before the host registers any tools.
  read('describe');
  read('listActions');
  read('observe');
  return {
    mount, sessionId,
    get revision() { return revision; },
    get status() { return status(); },
    get operations() { return revoked ? [] : [...operations]; },
    get scopes() { return revoked ? [] : [...scopes]; },
    get actions() { return revoked ? [] : copy(current.actions); },
    async dispatch(op, input = {}, signal) {
      const start = performance.now();
      const result = await admit(op, input, signal);
      if (revoked) return result.code === 'OUTCOME_UNKNOWN' ? result : failure('REVOKED');
      if (operations.includes(op)) {
        log.push({
          operationId: result.correlationId ?? randomUUID(), operation: op,
          durationMs: performance.now() - start, outcome: result.code ?? 'OK',
          ...(result.ticksApplied === undefined ? {} : { ticksApplied: result.ticksApplied }),
        });
        if (log.length > limits.diagnostics) log.shift();
      }
      return copy(result);
    },
    publish(snapshot) {
      if (revoked || uncertain) return;
      try {
        const next = observationOnly(snapshot);
        if (active) buffered = next;
        else independent(next);
      } catch { freeze(); }
    },
    pause() {
      if (revoked || paused) return;
      paused = true;
      epoch++;
      active?.abort();
    },
    resume() { if (!revoked && !uncertain) paused = false; },
    dispose() {
      if (revoked) return;
      revoked = true;
      active?.abort();
      interrupt?.();
      terminate();
      ledger.clear();
      inflight.clear();
      current = { state: {}, actions: [] };
      buffered = undefined;
      log.length = 0;
    },
    diagnostics() { return copy(log); },
  };
}
