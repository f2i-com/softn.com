/** Private editor session with the same-origin FormLogic parent. No account credentials cross it. */
import { randomUUID } from '@softn/bundle-format/crypto';
export const isHostedEditor = () => typeof window !== 'undefined' && window.parent !== window && new URLSearchParams(window.location.search).get('formlogicEditor') === '1';
/** FormLogic sets this when its installed runtime can preview and host HTML/ES module projects. */
export const hostedWebContainersEnabled = () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('webContainers') === '1';
let currentPort: MessagePort | null = null;
const hostRequests = new Map<string, { resolve(value: unknown): void; reject(error: Error): void; onProgress?: (text: string) => void }>();
const pendingSaves = new Map<string, { resolve(value: HostedSaveResult): void; timer: ReturnType<typeof setTimeout> | null }>();
/**
 * How long FormLogic gets to take a save up (audit SN-04): to ask for the
 * project, which is how it starts one. From then on its answer is waited for
 * however long it takes. It allows itself 45 seconds for the project and no
 * limit for applying it (the owner may be reviewing the changes), so a
 * deadline over the whole save reported "not saved" for a slow save that went
 * on to succeed. The session ending still settles a save as not saved.
 */
const SAVE_ACK_TIMEOUT_MS = 60000;

/**
 * What FormLogic did with a save request. `state: 'draft'` means the parent
 * pulled the current project into the owner's DRAFT; publishing still happens
 * in FormLogic through its version-checked hosting APIs, so this is never a
 * claim that the app is live.
 */
export interface HostedSaveResult { ok: boolean; state: 'draft' | 'error'; error?: string }

/**
 * The truthful outcome of asking the host to save (audit SN-04):
 *  - not hosted at all → the caller keeps its own local save path;
 *  - hosted but the parent channel is not open (before the handshake, after
 *    teardown or a parent reload) → NOT handled; the caller must keep the
 *    unsaved edits and tell the user, never fall back to an unrelated export;
 *  - handled → a request id plus a promise that settles only when FormLogic
 *    acknowledges (or does not take the save up in time, or the session
 *    ends).
 */
export type HostedSaveOutcome =
  | { handled: false; reason: 'not-hosted' | 'disconnected' }
  | { handled: true; id: string; completion: Promise<HostedSaveResult> };

/**
 * The AI tool-call capability of the bridge (`aiTools`). Version 1: an
 * `ai-request` may carry `tools` and structured messages, and an
 * `ai-response` may answer with text and tool calls. The editor announces it
 * in `formlogic-editor-ready`; a host that speaks it announces it back in
 * `formlogic-editor-connect`. Until the host has announced it, the editor
 * sends only what every host takes: `{role, content: string}` messages with
 * roles system/user/assistant, and reads a string back. The bridge protocol
 * number itself stays 1 — everything added here is optional on both sides.
 */
export const HOSTED_AI_TOOLS_VERSION = 1;

/** A tool the model may call: a name, what it does, and a JSON schema for its arguments. */
export interface HostedAITool { name: string; description: string; inputSchema: Record<string, unknown> }
/** A call the model made. `arguments` is the parsed object; a host that has only the raw JSON string may send that. */
export interface HostedAIToolCall { id: string; name: string; arguments: Record<string, unknown> | string }
export type HostedAIMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: HostedAIToolCall[] }
  | { role: 'tool'; toolCallId: string; name: string; content: string; isError?: boolean };
export interface HostedAIRequest { messages: HostedAIMessage[]; tools?: HostedAITool[]; maxOutputTokens?: number }
export interface HostedAIReply {
  text: string;
  toolCalls: HostedAIToolCall[];
  /** The provider's own stop reason, when the host passed it on. */
  stopReason: string | null;
  /** Counts the host reported, or null when it reported none. */
  usage: { inputTokens: number; outputTokens: number } | null;
  /**
   * Whether the host answered in the structured form. A plain string answer
   * to a request that carried `tools` means the host (or its provider)
   * ignored them: the caller should fall back to tools written as text.
   */
  structured: boolean;
}

/**
 * A failed AI request, with the host's reason code when it gave one.
 * `tools-unsupported`: the host (or its provider) cannot take `tools`; the
 * editor carries on with tool calls written as text.
 */
export class HostedAIError extends Error {
  readonly code?: string;
  constructor(message: string, code?: string) { super(message); this.name = 'HostedAIError'; this.code = code; }
}

let hostAITools = 0;
/** The `aiTools` version the connected host announced; 0 when it announced none (or nothing is connected). */
export function hostedAIToolsVersion(): number { return currentPort ? hostAITools : 0; }

/**
 * The agent-run capability of the bridge (`agentRuns`). Version 1:
 *  - the host's `open` may carry `brief: { prompt, kind }`, and an editor that
 *    runs an AI agent starts a run with that request once the project is open;
 *  - the editor tells the host how its agent is doing with `agent-status`
 *    messages, so the host can say what is happening and hold "review" and
 *    "close" while a run is writing.
 * The editor announces it in `formlogic-editor-ready`. It sends `agent-status`
 * only to a host that announced it back; a host that did not simply never
 * sends a brief. Like `aiTools`, it is optional on both sides.
 */
// Version 2 adds live public output, snapshots of the plan and tools, and in-run steering.
// Version 3 adds commands for the active run and binds approvals to the displayed question.
export const HOSTED_AGENT_RUNS_VERSION = 3;
export type HostedRunCommand = 'stop' | 'continue' | 'confirm' | 'decline';

/** A request the host asks the editor's agent to carry out as soon as the project is open. */
export interface HostedBrief { prompt: string; kind: 'build' | 'edit' }
/** Longest brief the editor takes from a host. */
/**
 * The largest app archive the editors open for a host and give back to it: room for FormLogic's
 * largest app (64 MB of source and media, which barely compresses). It was 24 MB.
 */
export const HOSTED_ARCHIVE_MAX_BYTES = 80 * 1024 * 1024;

export const HOSTED_BRIEF_MAX_CHARS = 8000;

/**
 * Where the editor's agent is. `running`: a request or a tool is in progress;
 * `waiting`: it asked the person something; `paused`: a network failure it
 * will resume from; `stopped`, `finished`, `failed`: the run ended; `idle`:
 * no run yet.
 */
export type HostedAgentState = 'idle' | 'running' | 'waiting' | 'paused' | 'stopped' | 'finished' | 'failed';
export interface HostedAgentStatus {
  state: HostedAgentState;
  /** What it is doing now, as the editor shows it ("Checking the app…"). */
  step?: string;
  /** The model's summary, once a run finished. */
  summary?: string;
  /** Why a run paused, stopped or failed. */
  reason?: string;
}

export interface HostedAgentProgress extends HostedAgentStatus {
  runId: string;
  role: 'planner' | 'coder' | 'repair';
  prompt?: string;
  steps: number;
  plan: Array<{ text: string; status: 'pending' | 'active' | 'done' }>;
  entries: Array<{ id: string; kind: 'text' | 'tool'; text: string; subject?: string; result?: string; status?: 'running' | 'ok' | 'error'; changed?: boolean; at: number }>;
  live?: string;
  messages: Array<{ id: string; text: string; status: 'queued' | 'delivered' }>;
  question?: string;
  confirm?: boolean;
  questionId?: string;
  canContinue?: boolean;
}

export function reportHostedAgentProgress(progress: HostedAgentProgress): void {
  if (hostedAgentRunsVersion() >= 2) currentPort!.postMessage({kind: 'agent-progress', ...progress});
}

let hostAgentRuns = 0;
/** The `agentRuns` version the connected host announced; 0 when it announced none. */
export function hostedAgentRunsVersion(): number { return currentPort ? hostAgentRuns : 0; }

/** A brief as the host sent it, or null when it sent none or one that is not a brief. */
export function readHostedBrief(value: unknown): HostedBrief | null {
  if (!isObject(value) || typeof value.prompt !== 'string') return null;
  const prompt = value.prompt.trim().slice(0, HOSTED_BRIEF_MAX_CHARS);
  if (!prompt) return null;
  return { prompt, kind: value.kind === 'edit' ? 'edit' : 'build' };
}

/** Longest save label the editor takes from a host. */
export const HOSTED_SAVE_LABEL_MAX_CHARS = 32;
let hostSaveLabel: string | null = null;
const saveLabelListeners = new Set<() => void>();

/**
 * The host's own name for returning the editor's work to it ("Save changes"), sent
 * with `open` as `saveLabel`: the editor's button that asks the host to save says
 * the same as the host's button beside it. Null when the host sent none; each
 * editor then keeps its own label. Optional, with no capability to announce.
 */
export function hostedSaveLabel(): string | null { return currentPort ? hostSaveLabel : null; }
/** Called when the host's save label changes (on `open`, and when the host goes). */
export function subscribeHostedSaveLabel(listener: () => void): () => void {
  saveLabelListeners.add(listener);
  return () => { saveLabelListeners.delete(listener); };
}
/** A save label as the host sent it: one line of plain text, or null. */
export function readHostedSaveLabel(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const label = value.replace(/\s+/g, ' ').trim();
  return label && label.length <= HOSTED_SAVE_LABEL_MAX_CHARS ? label : null;
}
function setHostSaveLabel(label: string | null): void {
  if (label === hostSaveLabel) return;
  hostSaveLabel = label;
  for (const listener of saveLabelListeners) listener();
}

/** Longest AI label the editor takes from a host. */
export const HOSTED_AI_LABEL_MAX_CHARS = 120;
let hostAiLabel: string | null = null;
const aiLabelListeners = new Set<() => void>();

/**
 * Which AI the host answers the editor's AI requests with, in the host's words ("Desktop AI —
 * oaiy-engine · flash"), sent with `open` as `aiLabel`. An editor that sends its AI to the host
 * says which AI that is, where it said nothing true ("FormLogic default", and the address of a
 * local server it never asked). Null when the host sent none. Optional, with no capability to
 * announce, like the save label.
 */
export function hostedAiLabel(): string | null { return currentPort ? hostAiLabel : null; }
/** Called when the host's AI label changes (on `open`, and when the host goes). */
export function subscribeHostedAiLabel(listener: () => void): () => void {
  aiLabelListeners.add(listener);
  return () => { aiLabelListeners.delete(listener); };
}
/** An AI label as the host sent it: one line of plain text, cut to the longest taken, or null. */
export function readHostedAiLabel(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const label = value.replace(/\s+/g, ' ').trim();
  if (!label) return null;
  return label.length <= HOSTED_AI_LABEL_MAX_CHARS ? label : `${label.slice(0, HOSTED_AI_LABEL_MAX_CHARS - 1)}…`;
}
function setHostAiLabel(label: string | null): void {
  if (label === hostAiLabel) return;
  hostAiLabel = label;
  for (const listener of aiLabelListeners) listener();
}

let lastAgentStatus = '';
/**
 * Tell the host where the agent is. Sent only to a host that announced
 * `agentRuns`, and only when something changed.
 */
export function reportHostedAgentStatus(status: HostedAgentStatus): void {
  if (!currentPort || hostAgentRuns < 1) return;
  const message = {
    kind: 'agent-status',
    state: status.state,
    ...(status.step ? { step: status.step.slice(0, 200) } : {}),
    ...(status.summary ? { summary: status.summary.slice(0, 2000) } : {}),
    ...(status.reason ? { reason: status.reason.slice(0, 1000) } : {}),
  };
  const key = JSON.stringify(message);
  if (key === lastAgentStatus) return;
  lastAgentStatus = key;
  currentPort.postMessage(message);
}

/**
 * How long the editor waits for the host to answer an AI request. One round of an agent that
 * writes whole files can run minutes on a local model; FormLogic gives an editor round 600 s
 * upstream, and this outlasts that so the host's own answer (or its timeout) arrives first.
 */
export const HOSTED_AI_TIMEOUT_MS = 630_000;

function sendAIRequest(payload: Record<string, unknown>, signal?: AbortSignal, onProgress?: (text: string) => void): Promise<unknown> {
  if (!currentPort) return Promise.reject(new Error('FormLogic is not connected.'));
  // Cancelled before it was asked: the host is told nothing. A cancel for an
  // id it never saw still clears its "the AI is editing" mark, which another
  // request may be holding.
  if (signal?.aborted) return Promise.reject(new DOMException('AI request cancelled.', 'AbortError'));
  const id = randomUUID();
  return new Promise((resolve, reject) => {
    const finish = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); hostRequests.delete(id); };
    const abort = () => { currentPort?.postMessage({ kind: 'ai-cancel', id }); finish(); reject(new DOMException('AI request cancelled.', 'AbortError')); };
    const timer = setTimeout(() => { currentPort?.postMessage({ kind: 'ai-cancel', id }); finish(); reject(new Error('AI request timed out.')); }, HOSTED_AI_TIMEOUT_MS);
    hostRequests.set(id, { resolve: value => { finish(); resolve(value); }, reject: error => { finish(); reject(error); }, onProgress });
    signal?.addEventListener('abort', abort, { once: true });
    try {
      currentPort!.postMessage({ kind: 'ai-request', id, ...payload });
    } catch (err) {
      finish();
      reject(err);
    }
  });
}

/** Ask the host for a plain text reply: the form every host takes. */
export function requestHostedAI(
  messages: { role: string; content: string }[],
  signal?: AbortSignal,
  options?: { maxOutputTokens?: number; onProgress?: (text: string) => void },
): Promise<string> {
  return sendAIRequest(
    {
      messages,
      ...(options?.maxOutputTokens ? { maxOutputTokens: options.maxOutputTokens } : {}),
    },
    signal,
    options?.onProgress,
  ).then(value => {
    if (typeof value !== 'string') throw new Error('Invalid AI response.');
    return value;
  });
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0);

/** A host's `ai-response` value in the reply shape; throws on one that is neither a string nor a reply object. */
export function readHostedAIReply(value: unknown): HostedAIReply {
  if (typeof value === 'string') return { text: value, toolCalls: [], stopReason: null, usage: null, structured: false };
  if (!isObject(value)) throw new Error('Invalid AI response.');
  const text = typeof value.text === 'string' ? value.text : '';
  const toolCalls: HostedAIToolCall[] = [];
  if (Array.isArray(value.toolCalls)) {
    value.toolCalls.forEach((raw, index) => {
      if (!isObject(raw) || typeof raw.name !== 'string' || !raw.name) return;
      const args = isObject(raw.arguments) || typeof raw.arguments === 'string' ? raw.arguments : {};
      toolCalls.push({ id: typeof raw.id === 'string' && raw.id ? raw.id : `call_${index}`, name: raw.name, arguments: args });
    });
  }
  const usage = isObject(value.usage) ? { inputTokens: count(value.usage.inputTokens), outputTokens: count(value.usage.outputTokens) } : null;
  return { text, toolCalls, stopReason: typeof value.stopReason === 'string' ? value.stopReason : null, usage, structured: true };
}

/**
 * Ask the host for a reply that may call tools. Structured messages and
 * `tools` are only sent to a host that announced `aiTools`; asking without
 * that is refused here rather than sent to a host that would reject it.
 */
export function requestHostedAIReply(request: HostedAIRequest, signal?: AbortSignal, onProgress?: (text: string) => void): Promise<HostedAIReply> {
  if (currentPort && hostAITools < 1) return Promise.reject(new Error('FormLogic did not announce AI tool calls.'));
  return sendAIRequest({
    aiTools: HOSTED_AI_TOOLS_VERSION,
    messages: request.messages,
    ...(request.tools?.length ? { tools: request.tools } : {}),
    ...(request.maxOutputTokens ? { maxOutputTokens: request.maxOutputTokens } : {}),
  }, signal, onProgress).then(readHostedAIReply);
}

export function requestHostedSave(): HostedSaveOutcome {
  if (!isHostedEditor()) return { handled: false, reason: 'not-hosted' };
  const port = currentPort;
  if (!port) return { handled: false, reason: 'disconnected' };
  const id = randomUUID();
  const completion = new Promise<HostedSaveResult>(resolve => {
    const timer = setTimeout(() => {
      pendingSaves.delete(id);
      resolve({ ok: false, state: 'error', error: 'FormLogic did not confirm the save. Your changes are still in the editor; try again.' });
    }, SAVE_ACK_TIMEOUT_MS);
    pendingSaves.set(id, { resolve, timer });
  });
  port.postMessage({ kind: 'save-requested', id });
  return { handled: true, id, completion };
}

/**
 * The engine capability of the bridge (`engine`). Version 1: the editor names
 * the ZIPP build it was made with (`zipp: {version, sha256}`) in
 * `formlogic-editor-ready`, and a host that has that build sends its bytes as
 * `zippWasm` in `formlogic-editor-connect`. FormLogic's page has downloaded and
 * checked that engine already, so the editor keeps no copy of its own and the
 * site serves one file to its page, its app frame and both editors. A host that
 * sends none (one before this) leaves the editor to fetch its own, as before.
 */
export const HOSTED_ENGINE_VERSION = 1;
/** The largest engine taken from a host: the runtime frame's limit for the same bytes. */
const HOSTED_ENGINE_MAX_BYTES = 32 * 1024 * 1024;
let engineBuild: { version: string; sha256: string } | null = null;
let settleEngine: ((bytes: Uint8Array | null) => void) | null = null;
/** A file of the host's own ZIPP: its address in the site's ZIPP folder and its digest. */
export interface HostedZippFile { url: string; sha256: string }
let settleGlue: ((site: { glue: HostedZippFile; torch?: HostedZippFile } | null) => void) | null = null;

/**
 * The bridge's `glue` capability (version 1, v0.0.36 on): beside `engine`, the
 * editor runs a host's own ZIPP. The host names that ZIPP's glue in its site's
 * ZIPP folder (`zippGlue: { url, sha256 }` in `formlogic-editor-connect`, the
 * folder beside `/app-editors/`), with the engine bytes of the same ZIPP, so a
 * host can take a ZIPP newer than the one the editor was built with. Core
 * checks the glue's digest before importing it, and refuses one without a name
 * it calls.
 */
export const HOSTED_GLUE_VERSION = 1;

/**
 * The host's own ZIPP the host will name, for core's `awaitZippGlue` (its glue)
 * and `configureZippTorchSource` (its torch package, `zippTorch`, where it has
 * one): called once, with {@link hostedEngineSource}, before anything starts
 * ZIPP. Settles at connect: the host's files, or null for a host that names
 * none (the editor's own glue and torch package run, with its own engine).
 */
export function hostedGlueSource(): Promise<{ glue: HostedZippFile; torch?: HostedZippFile } | null> {
  return new Promise(resolve => { settleGlue = resolve; });
}

/** The site's ZIPP folder: `/zipp/` beside `/app-editors/`, where this editor is `/app-editors/<kind>/`. */
export function hostedZippFolder(): string {
  return new URL('../../zipp/', location.href).href;
}

/**
 * A file a connect message names, held to one ZIPP's folder in the site's ZIPP
 * folder (12 hex digits, the engine's), the file's own name and a digest; or null.
 */
function readHostedZippFile(value: unknown, file: 'zipp_wasm.js' | 'zipp_torch.wasm'): HostedZippFile | null {
  const named = value as { url?: unknown; sha256?: unknown } | null;
  if (!named || typeof named !== 'object' || typeof named.url !== 'string' || typeof named.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(named.sha256)) return null;
  let url: URL;
  try { url = new URL(named.url, location.href); } catch { return null; }
  const folder = hostedZippFolder();
  if (!url.href.startsWith(folder) || url.search || url.hash || url.username || url.password || !new RegExp(`^[0-9a-f]{12}/${file.replace('.', '\\.')}$`).test(url.href.slice(folder.length))) return null;
  return { url: url.href, sha256: named.sha256 };
}

/**
 * The engine the host will send, for core's `awaitZippWasmSource`: called once,
 * before anything starts ZIPP, by an editor running in FormLogic. Settles when
 * the host connects, with its bytes or with null.
 */
export function hostedEngineSource(zipp: { version: string; sha256: string }): Promise<Uint8Array | null> {
  engineBuild = { version: String(zipp.version), sha256: String(zipp.sha256) };
  return new Promise(resolve => { settleEngine = resolve; });
}

/** The engine bytes in a connect message, or null: a Uint8Array or ArrayBuffer of a plausible size, checked by tag (it was cloned from another realm). */
function readHostedEngine(value: unknown): Uint8Array | null {
  const tag = Object.prototype.toString.call(value);
  const bytes = tag === '[object Uint8Array]' ? value as Uint8Array : tag === '[object ArrayBuffer]' ? new Uint8Array(value as ArrayBuffer) : null;
  return bytes && bytes.byteLength >= 8 && bytes.byteLength <= HOSTED_ENGINE_MAX_BYTES ? bytes : null;
}

/** Number of saves FormLogic has not acknowledged yet (for teardown warnings). */
export function pendingHostedSaves(): number { return pendingSaves.size; }

function settlePendingSaves(result: HostedSaveResult): void {
  for (const waiting of pendingSaves.values()) { if (waiting.timer) clearTimeout(waiting.timer); waiting.resolve(result); }
  pendingSaves.clear();
}

/** FormLogic asked for the project: the saves waiting on it are taken up, and wait for its answer. */
function takeUpPendingSaves(): void {
  for (const waiting of pendingSaves.values()) { if (waiting.timer) clearTimeout(waiting.timer); waiting.timer = null; }
}

/** What the host asked for with the project, beyond the project itself. */
export interface HostedOpenOptions { brief: HostedBrief | null; preview?: boolean }

/**
 * `agentRuns`: whether this editor runs an AI agent that can take a brief and
 * report its status (Studio does; the Builder does not, so it does not announce it).
 */
export function connectHostedEditor(handlers: {
  open(bytes: Uint8Array, name: string, options: HostedOpenOptions): Promise<void>;
  export(options: { saveHandDraft: boolean }): Promise<Uint8Array> | Uint8Array;
  progress?(): HostedAgentProgress | null;
  message?(runId: string, messageId: string, text: string): { status: 'queued' | 'delivered' };
  control?(runId: string, command: HostedRunCommand, questionId?: string): { accepted: true };
  prompt?(brief: HostedBrief): { accepted: true; runId: string };
}, capabilities: { agentRuns?: boolean; projectZip?: boolean } = {}): () => void {
  if (!isHostedEditor()) return () => {};
  let port: MessagePort | null = null;
  let disposed = false;
  let loaded = false;
  let busy = false;
  const prompts = new Map<string, { brief: HostedBrief; result: { accepted: true; runId: string } }>();
  const ready = () => { if (!port) window.parent.postMessage({ kind: 'formlogic-editor-ready', protocol: 1, aiTools: HOSTED_AI_TOOLS_VERSION, ...(capabilities.projectZip ? { projectZip: true } : {}), ...(capabilities.agentRuns ? { agentRuns: HOSTED_AGENT_RUNS_VERSION } : {}), ...(engineBuild && settleEngine ? { engine: HOSTED_ENGINE_VERSION, zipp: engineBuild, ...(settleGlue ? { glue: HOSTED_GLUE_VERSION } : {}) } : {}) }, location.origin); };
  const receive = (event: MessageEvent) => {
    if (event.source !== window.parent || event.origin !== location.origin || event.data?.kind !== 'formlogic-editor-connect' || event.data?.protocol !== 1 || port || !event.ports[0]) return;
    port = event.ports[0]; currentPort = port;
    // Answered: the ready message is not repeated, and its timer is let go.
    window.clearInterval(timer);
    // The engine, once: what the host sent, or null for one that sent none. Its glue with it: a
    // host's own ZIPP is a glue and an engine together, so engine bytes without the glue they
    // need would start the wrong pair, and a glue without its engine nothing. A host that named a
    // glue this editor refused sent an engine for that glue, so neither is taken: the editor's
    // own pair runs, or says it has no engine.
    const named = settleGlue !== null && event.data.zippGlue !== undefined;
    const glue = named ? readHostedZippFile(event.data.zippGlue, 'zipp_wasm.js') : null;
    const torch = glue && event.data.zippTorch !== undefined ? readHostedZippFile(event.data.zippTorch, 'zipp_torch.wasm') : null;
    const sent = readHostedEngine(event.data.zippWasm);
    const engine = named && !glue ? null : sent;
    if (settleGlue) { settleGlue(glue && engine ? { glue, ...(torch ? { torch } : {}) } : null); settleGlue = null; }
    if (settleEngine) { settleEngine(engine); settleEngine = null; }
    // Optional: a host that takes tool calls says which version; one that does not says nothing.
    hostAITools = Number.isInteger(event.data.aiTools) && event.data.aiTools > 0 ? Math.min(event.data.aiTools, HOSTED_AI_TOOLS_VERSION) : 0;
    hostAgentRuns = capabilities.agentRuns && Number.isInteger(event.data.agentRuns) && event.data.agentRuns > 0 ? Math.min(event.data.agentRuns, HOSTED_AGENT_RUNS_VERSION) : 0;
    lastAgentStatus = '';
    port.onmessage = async ({ data }) => {
      if (disposed || typeof data?.id !== 'string') return;
      if (data.kind === 'ai-delta') {
        if (hostAgentRuns >= 2 && typeof data.text === 'string') hostRequests.get(data.id)?.onProgress?.(data.text.slice(-12000));
        return;
      }
      if (data.kind === 'ai-response') {
        const waiting = hostRequests.get(data.id);
        if (data.ok) waiting?.resolve(data.value); else waiting?.reject(new HostedAIError(typeof data.error === 'string' && data.error ? data.error : 'FormLogic AI request failed.', typeof data.code === 'string' ? data.code : undefined));
        return;
      }
      if (data.kind === 'save-result') {
        const waiting = pendingSaves.get(data.id);
        if (!waiting) return;
        if (waiting.timer) clearTimeout(waiting.timer);
        pendingSaves.delete(data.id);
        waiting.resolve(data.ok === true
          ? { ok: true, state: 'draft' }
          : { ok: false, state: 'error', error: typeof data.error === 'string' && data.error ? data.error : 'FormLogic could not take the draft.' });
        return;
      }
      const reply = (value: unknown) => { if (!disposed) port?.postMessage({ id: data.id, ok: true, value }); };
      if (busy) { port?.postMessage({ id: data.id, ok: false, error: 'The editor is busy. Try again shortly.' }); return; }
      busy = true;
      try {
        if (data.method === 'open' && !loaded) {
          // Checked by tag, not instanceof: a cloned array can come from another realm.
          if (Object.prototype.toString.call(data.bytes) !== '[object Uint8Array]' || data.bytes.byteLength > HOSTED_ARCHIVE_MAX_BYTES) throw new Error('Invalid app archive.');
          if (data.theme === 'light' || data.theme === 'dark') {
            document.documentElement.setAttribute('data-theme', data.theme);
            document.documentElement.dispatchEvent(new CustomEvent('softn:theme', { detail: data.theme }));
          }
          setHostSaveLabel(readHostedSaveLabel(data.saveLabel));
          setHostAiLabel(readHostedAiLabel(data.aiLabel));
          // A brief is only read from a host that said it speaks agentRuns.
          await handlers.open(data.bytes, typeof data.name === 'string' ? data.name.slice(0, 150) : 'App', {
            brief: hostAgentRuns > 0 ? readHostedBrief(data.brief) : null,
            ...(data.preview === true ? { preview: true } : {}),
          });
          if (!disposed) { loaded = true; reply({ opened: true }); }
        } else if (loaded && hostAgentRuns >= 2 && data.method === 'agent-progress' && handlers.progress) {
          reply(handlers.progress());
        } else if (loaded && hostAgentRuns >= 2 && data.method === 'agent-message' && handlers.message) {
          if (typeof data.runId !== 'string' || typeof data.messageId !== 'string' || typeof data.text !== 'string') throw new Error('Invalid runner message.');
          reply(handlers.message(data.runId, data.messageId, data.text));
        } else if (loaded && hostAgentRuns >= 3 && data.method === 'agent-control' && handlers.control) {
          if (typeof data.runId !== 'string' || !data.runId || data.runId.length > 150 ||
              !['stop', 'continue', 'confirm', 'decline'].includes(data.command) ||
              (data.questionId !== undefined && (typeof data.questionId !== 'string' || data.questionId.length > 100))) {
            throw new Error('Invalid runner command.');
          }
          reply(handlers.control(data.runId, data.command, data.questionId));
        } else if (loaded && hostAgentRuns >= 2 && data.method === 'agent-prompt' && handlers.prompt) {
          if (typeof data.messageId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(data.messageId) ||
              typeof data.text !== 'string' || !data.text.trim() || data.text.length > HOSTED_BRIEF_MAX_CHARS) {
            throw new Error('Enter a message of up to 8,000 characters.');
          }
          const brief: HostedBrief = { kind: data.kind === 'build' ? 'build' : 'edit', prompt: data.text.trim() };
          const previous = prompts.get(data.messageId);
          if (previous && previous.brief.prompt !== brief.prompt) throw new Error('This message ID has already been used.');
          const result = previous?.result ?? handlers.prompt(brief);
          if (!previous) prompts.set(data.messageId, { brief, result });
          reply(result);
        } else if (data.method === 'export' && loaded) {
          // How FormLogic starts a save; it answers the save itself when done.
          takeUpPendingSaves();
          const bytes = await handlers.export({ saveHandDraft: data.saveHandDraft === true });
          if (bytes.byteLength > HOSTED_ARCHIVE_MAX_BYTES) throw new Error('This app exceeds the hosted editor archive limit.');
          reply(bytes);
        } else throw new Error('The editor has not opened this app yet.');
      } catch (error) {
        if (!disposed) port?.postMessage({ id: data.id, ok: false, error: error instanceof Error ? error.message : 'Editor operation failed.' });
      } finally { busy = false; }
    };
    port.start();
  };
  window.addEventListener('message', receive);
  const timer = window.setInterval(ready, 500);
  ready();
  return () => {
    disposed = true; window.clearInterval(timer); window.removeEventListener('message', receive);
    if (currentPort === port) { currentPort = null; hostAITools = 0; hostAgentRuns = 0; lastAgentStatus = ''; setHostSaveLabel(null); setHostAiLabel(null); }
    for (const request of hostRequests.values()) request.reject(new Error('Editor closed.')); hostRequests.clear();
    // A save the parent never confirmed is NOT saved: say so instead of leaving a promise hanging.
    settlePendingSaves({ ok: false, state: 'error', error: 'The editor session ended before FormLogic confirmed the save.' });
    port?.close();
  };
}
