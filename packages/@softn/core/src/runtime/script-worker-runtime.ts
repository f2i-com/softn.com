import type { AppPermissions } from '../bundle/types';
import { extractEventProps } from './event-props';
import { sanitizeArgs } from './vm-args';
import { withOutcome, type CallOutcome } from './failed-calls';
import { appHears, setAppElement, shouldCaptureKey } from './key-capture';
import type { DBMutation, LSMutation } from './script-worker-bridges';
import { isWorkerPlaceholderId } from './script-worker-bridges';
import { debug } from './debug';
import { startModuleWorker } from './module-worker';

type ImportResolver = (path: string) => Promise<string | null>;
import type {
  BundleFileProvider,
  CarriedOut,
  CodeBlock,
  ConsentStatus,
  DBNamespace,
  HostCallExecutor,
  NetFetchHandler,
  PendingHostCall,
  PermissionConfig,
  ScriptContext,
  ScriptLoadResult,
  ScriptRuntimeHandle,
  ScriptRuntimeOptions,
} from './script-runtime';
import { ConsentPendingError } from './host-calls/permissions';
import type { CarriedState } from './state-carry';
import {
  buildExternalValuesPreamble,
  createDBNamespace,
  createHostCallExecutor,
  getSyncModuleCache,
} from './script-runtime';
import { EventCoalescer, coalescePolicyFor } from './event-coalescer';
import { LogicTimers } from './logic-timers';
import { failureText, printRuntimeLine, runtimeLineFailure } from './engine-output';
import { getXDB } from './xdb-registry';
import { externalCandidates } from './external-values';
import { inlineLogicImports } from './logic-imports';
import { moduleSyntaxAsScript } from './module-syntax';
import { zippEngineForWorker } from './zipp-engine-source';
import { zippGlueForWorker } from './zipp-glue';
import { LOCAL_STORAGE_BUDGET, StorageBudget } from './storage-budget';
import { clipboardWriteRefusal } from './clipboard-gate';
import type { XDBService } from './xdb-service';

type WorkerPayloadMap = {
  init: Record<string, unknown>;
  call_fn: Record<string, unknown>;
  resolve_host_call: Record<string, unknown>;
  dispatch_event: Record<string, unknown>;
  update_context: { state: Record<string, unknown> };
};

/** What every entry into the worker's VM hands back; `afterEntry` in script-worker.ts. */
type EntryResult = {
  state?: Record<string, unknown>;
  hostCalls?: PendingHostCall[];
  eventTypes?: string[];
  dbMutations?: DBMutation[];
  lsMutations?: LSMutation[];
  /** Text the script copied, for the page to write to the clipboard (a worker has none). */
  clipboardWrites?: string[];
  /** The runtime's lines the engine wrote in the worker, to be printed on the page. */
  faults?: string[];
  /** What the script code the entry ran threw; what it changed first is in the rest. */
  failure?: string;
};

export interface WorkerRuntimeOptions {
  /** The state variables the template can observe; the rest stay VM-owned. */
  observedStateNames?: ReadonlySet<string>;
  /** The names the template could call while it is drawn; see ScriptRuntimeOptions.drawnNames. */
  drawnNames?: ReadonlySet<string>;
  /** Logic files the shell already inlined; their `import` lines are satisfied. */
  preIncludedLogicPaths?: readonly string[];
  /** The bundle's `permission.json`, for the host calls run on this thread. */
  permissionConfig?: PermissionConfig;
  bundleFileProvider?: BundleFileProvider;
  /**
   * Where a file of the app's bundle is served from; see
   * ScriptRuntimeOptions.assetResolver. The host calls that read the app's own
   * files (a model shipped in the bundle, `fetch('data.json')`) run on this
   * thread, so the resolver stays here.
   */
  assetResolver?: (path: string) => string;
  /**
   * Functions the host injects into the script. The worker is handed the same
   * snapshot of primitive getter values the main-thread runtime compiles; the
   * host calls run here keep the live functions (`asset`, for audio sources).
   */
  externalFunctions?: Record<string, (...args: unknown[]) => unknown>;
  /** Where `softn.storage.*` sends its operations; see ScriptRuntimeOptions. */
  storageEndpoint?: string;
  backendCall?: (action: string, input: Record<string, unknown>) => Promise<unknown>;
  /**
   * Where `softn.net.fetch` goes instead of the browser's `fetch`; see
   * ScriptRuntimeOptions.netFetchHandler. The worker's host calls are answered
   * on this thread, so the handler stays here and is never posted across.
   */
  netFetchHandler?: NetFetchHandler;
  /** Show what an `alert()` says, inside the app; see ScriptRuntimeOptions.onAlert. */
  onAlert?: (message: string) => void;
  /**
   * Called once if the worker is terminated for missing its hard deadline —
   * see `HARD_DEADLINE_MS`. The runtime is dead after this; every function
   * rejects, and the host should show the app as failed rather than frozen.
   */
  onFatal?: (error: Error) => void;
  /** Override the hard deadline, for tests and for hosts that know their workload. */
  hardDeadlineMs?: number;
  /**
   * Called when a `localStorage` write the worker's script made could not be
   * kept by the browser. In worker mode a write lands in an in-memory
   * snapshot first and reaches the browser's storage only after the call
   * returns, so the script cannot see the failure the way a main-thread
   * script does; the next snapshot the worker receives is taken from what
   * was actually kept, and this is how the host learns the write was lost.
   */
  onPersistenceFailure?: (failure: { operation: string; key: string; error: Error }) => void;
  /** See ScriptRuntimeOptions.onScriptFailure. An engine that stops here is `onFatal`'s. */
  onScriptFailure?: ScriptRuntimeOptions['onScriptFailure'];
  /** The variables of the logic this one replaces; see ScriptRuntimeOptions.carried. */
  carried?: CarriedState;
  /** See ScriptRuntimeOptions.onConsentChange. */
  onConsentChange?: () => void;
}

/** Host calls answered one inside another in a chain before it goes on as a chain of its own (runHostCalls). */
const MAX_HOST_CALL_ROUNDS = 256;

/** The requests that are an entry into the script: each is answered with what the entry did (an EntryResult). */
const ENTRY_REQUESTS: ReadonlySet<string> = new Set(['call_fn', 'resolve_host_call', 'dispatch_event']);

/** What a lost db mutation is reported as: the record or collection it named. */
function mutationKey(m: DBMutation): string {
  switch (m.type) {
    case 'update':
    case 'delete':
      return m.id;
    case 'hardDelete':
      return `${m.collection}/${m.id}`;
    case 'startSync':
      return m.room;
    case 'stopSync':
      return m.room ?? '';
    default:
      return m.collection;
  }
}

type WorkerResponse = {
  id: number;
  ok: boolean;
  result?: unknown;
  error?: string;
};

type WorkerImportRequest = { type: 'import_request'; id: number; path: string };

function isWorkerResponse(msg: unknown): msg is WorkerResponse {
  return !!msg && typeof msg === 'object' && 'id' in (msg as Record<string, unknown>) && 'ok' in (msg as Record<string, unknown>);
}

function isImportRequest(msg: unknown): msg is WorkerImportRequest {
  return !!msg && typeof msg === 'object' && (msg as Record<string, unknown>).type === 'import_request';
}

export class WorkerScriptRuntime implements ScriptRuntimeHandle {
  private worker: Worker;
  private workerUrl: URL;
  private context: ScriptContext;
  private importResolver?: ImportResolver;
  private permissions?: AppPermissions;
  /** The bundle's `permission.json` as granted now; a grant replaces it (setPermissionConfig). */
  private permissionConfig: PermissionConfig | null = null;
  /** The variables of the logic this one replaces, sent with the script (state-carry.ts). */
  private carried: CarriedState | null = null;
  /** The variables have been taken for the logic that replaces this one: nothing more is sent. */
  private frozen = false;
  /** What the page held of each variable it has just begun to read, until its own copy catches up. */
  private staleAtObserve = new Map<string, unknown>();
  private appId?: string;
  private logicBasePath?: string;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>();
  /**
   * The soft deadline: a caller waiting this long is told to stop waiting.
   * The script may still be running — legitimately, for a heavy function —
   * and the worker is left alone.
   */
  private static readonly RPC_TIMEOUT_MS = 15000;
  /**
   * Requests whose caller was told to stop waiting (the soft deadline) while the script went
   * on: an entry into the script, whose answer is still the app's when it comes. It carries
   * what the entry did (records written, storage, state, the calls and timers it queued), and
   * the worker has already counted all of that as handed over; dropped with the caller, a
   * function that took sixteen seconds had saved its records as far as the script could tell,
   * and none of them reached the store.
   */
  private late = new Set<number>();
  /**
   * The hard deadline: a request unanswered this long is a worker that is not
   * coming back, and the worker is terminated. The soft timeout used to be
   * the only one, and it only rejected the caller: the worker kept running,
   * every later call queued behind the stuck one and timed out in turn, and
   * the app sat frozen with no error and no way to stop it short of closing
   * the tab. An instruction budget inside the engine bounds a script's own
   * loops; it does not bound a wall clock, and this does.
   */
  private static readonly HARD_DEADLINE_MS = 60000;
  private readonly hardDeadlineMs: number;
  /**
   * Requests posted and not yet answered, by when and what they were. The
   * deadline is measured from the later of the oldest of these and the last
   * time the worker said anything at all — so a worker that is slow but
   * answering, with a queue behind it, is never mistaken for one that has
   * stopped. Silence is what is being timed.
   */
  private unanswered = new Map<number, { postedAt: number; type: string }>();
  private lastHeardAt = 0;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  /**
   * Bumped when the worker is replaced or terminated. Every message carries
   * the generation of the worker it came from; one from a previous
   * generation is a late reply from a worker that no longer exists and is
   * dropped rather than revived into state.
   */
  private generation = 0;
  private terminated = false;
  private readonly onFatal: ((error: Error) => void) | null;
  private readonly onPersistenceFailure: WorkerRuntimeOptions['onPersistenceFailure'] | null;
  private readonly onScriptFailure: WorkerRuntimeOptions['onScriptFailure'] | null;
  /** The script's `db` namespace on this thread: the same gates the main-thread runtime applies. */
  private readonly dbNamespace: DBNamespace;
  /** Per-frame delivery for the high-frequency events; disposed with the listeners. */
  private coalescers: EventCoalescer[] = [];
  private safeAppId: string;
  /** Tracks the worker's last known state to avoid redundant update_context calls. */
  private lastKnownWorkerState: Record<string, unknown> = {};
  /** Dirty flag: true when DB data has changed and the worker needs a fresh snapshot. */
  private dbDirty = true;
  /** Set of collection names that have changed since the last snapshot sent to the worker.
   *  null means "all collections dirty" (full snapshot needed, e.g. initial load). */
  private dbDirtyCollections: Set<string> | null = null;
  /** Dirty flag: true when localStorage has changed and the worker needs a fresh snapshot. */
  private lsDirty = true;
  /** Maps worker-created temp IDs (_wk_*) to real XDB IDs. */
  private tempIdMap = new Map<string, string>();
  /** The app's store the snapshots are read from, and the watch on it; see `watchStore`. */
  private watchedStore: { store: XDBService; unsubscribe: () => void } | null = null;
  /** Whether the script's db namespace has its store; until it has, a db batch waits for it. */
  private dbNamespaceLoaded = false;
  /**
   * The state variables the template can observe. The worker mirrors only
   * these; everything else stays VM-owned — the same partition the main-thread
   * runtime makes, for the same reason (see its `partitionStateVars`): a
   * variable nothing reads must not be pulled out of the VM on every call, and
   * one that is never read out must never be written back either.
   */
  private observedStateNames: ReadonlySet<string> | null = null;
  /**
   * The names the template could call while it is drawn. What a function
   * among them may read is observed as well; the worker works that out from
   * the logic it compiles, as the main-thread runtime does.
   */
  private drawnNames: ReadonlySet<string> | null = null;
  /**
   * Logic files the shell inlined before handing the script over; their
   * `import` lines are already satisfied and must not be resolved again.
   */
  private preIncludedLogicPaths: string[] = [];
  /** Performance tracking for worker RPC calls. */
  private perfCallCount = 0;
  private perfTotalMs = 0;
  private perfLastReport = 0;
  /**
   * Runs the script's `softn.*` calls on this thread. The worker reports what
   * the script queued after every entry; each result goes back as a
   * `resolve_host_call`.
   */
  private hostExecutor: HostCallExecutor;
  private externalFunctions: Record<string, (...args: unknown[]) => unknown> | null = null;
  /** Event types with a DOM listener forwarding into the worker. */
  private bridgedEventTypes = new Set<string>();
  private nativeListeners: Array<[string, (e: Event) => void]> = [];
  private disposed = false;
  /** State changes not yet handed to React; flushed once a frame. */
  private pendingReactState: Record<string, unknown> = {};
  private reactFlushScheduled = false;
  /**
   * Whether the worker's engine gets the accelerator: the bundle declared
   * `accel` and consent is not pending. Authority freezes when the engine
   * compiles the script, so a grant given later applies at the next load.
   */
  private accelGranted = false;
  /**
   * The script's timers. The engine is in the worker but the clock is kept
   * here, beside the other host calls; a wait that comes due is answered as a
   * `resolve_host_call`, like any of them. See logic-timers.ts.
   */
  private readonly timers = new LogicTimers((callId) => this.timerDue(callId));

  constructor(
    context: ScriptContext,
    permissions?: AppPermissions,
    appId?: string,
    importResolver?: ImportResolver,
    logicBasePath?: string,
    options?: WorkerRuntimeOptions
  ) {
    this.context = context;
    this.importResolver = importResolver;
    this.permissions = permissions;
    this.appId = appId;
    this.logicBasePath = logicBasePath;
    this.observedStateNames = options?.observedStateNames ?? null;
    this.drawnNames = options?.drawnNames ?? null;
    this.preIncludedLogicPaths = options?.preIncludedLogicPaths ? [...options.preIncludedLogicPaths] : [];
    this.externalFunctions = options?.externalFunctions ?? null;
    this.accelGranted =
      options?.permissionConfig?.permissions?.accel?.enabled === true &&
      options.permissionConfig.consentPending !== true;
    this.hardDeadlineMs = options?.hardDeadlineMs ?? WorkerScriptRuntime.HARD_DEADLINE_MS;
    this.onFatal = options?.onFatal ?? null;
    this.onPersistenceFailure = options?.onPersistenceFailure ?? null;
    this.onScriptFailure = options?.onScriptFailure ?? null;
    // The worker's `db.startSync` used to reach the sync layer directly, with
    // whatever options the script wrote and no app identity: no `sync`
    // permission check, no shared-room key derivation, and an adapter on the
    // default database rather than this app's. Routing it through the same
    // namespace the main-thread runtime uses gives it the same three things.
    this.permissionConfig = options?.permissionConfig ?? null;
    this.carried = options?.carried ?? null;
    // Read as it is now: a grant replaces the config (setPermissionConfig).
    this.dbNamespace = createDBNamespace(() => this.permissionConfig, appId);
    // A room asked for before the person has answered is refused there and
    // then: counted, as on the main thread, so that allowing later starts
    // the app again and it asks once more.
    const startSync = this.dbNamespace.startSync;
    this.dbNamespace.startSync = (room, requested) => {
      if (this.permissionConfig?.consentPending) this.hostExecutor.noteConsentRefusal();
      startSync(room, requested);
    };
    this.hostExecutor = createHostCallExecutor(
      context,
      permissions,
      appId,
      importResolver,
      logicBasePath,
      { mode: 'main', permissionConfig: options?.permissionConfig, storageEndpoint: options?.storageEndpoint, backendCall: options?.backendCall, netFetchHandler: options?.netFetchHandler, onAlert: options?.onAlert, assetResolver: options?.assetResolver, onConsentChange: options?.onConsentChange },
      options?.bundleFileProvider,
      options?.externalFunctions
    );
    const rawSafeId = (appId || '_default').replace(/[^a-zA-Z0-9_-]/g, '_');
    this.safeAppId = rawSafeId.toLowerCase() === 'grant' ? 'app-grant' : rawSafeId;
    // Use a static URL reference so bundlers can emit and rewrite the worker asset path.
    // The worker lives in the copy of core's dist that the web app ships as
    // assets/core-runtime/ (see coreWorkerAssetPlugin), next to the chunk it
    // imports and the engine .wasm it loads relative to itself. The path is
    // built from a variable on purpose: a literal here is rewritten by Vite
    // into a lone hashed copy under assets/, whose `../chunk-*.js` import
    // then 404s and the worker dies with a bare `worker_error`.
    const workerPath = './core-runtime/runtime/script-worker.js';
    this.workerUrl = new URL(workerPath, import.meta.url);
    // Behind the page's service worker wherever the build keeps the file (module-worker.ts).
    this.worker = startModuleWorker(this.workerUrl);
    // The engine the worker runs is the page's, compiled once and posted as
    // soon as it is ready (a module is shared, not copied, when it is
    // posted): there is no copy beside the worker to fetch. The worker's
    // `init` waits for it, so a script can be sent before it arrives.
    const worker = this.worker;
    Promise.all([zippEngineForWorker(), zippGlueForWorker()]).then(
      ([engine, glue]) => {
        if (!this.terminated) worker.postMessage({ type: 'engine', engine, glue });
      },
      (error: unknown) => {
        if (this.terminated) return;
        console.error('[SoftN Worker] the engine could not be compiled for the worker', error);
        this.teardown(`worker_engine_unavailable:${error instanceof Error ? error.message : String(error)}`, true);
      }
    );
    const generation = this.generation;
    this.worker.onmessage = (evt: MessageEvent) => {
      if (generation !== this.generation) return;
      this.onWorkerMessage(evt);
    };
    this.worker.onerror = (evt: ErrorEvent) => {
      if (generation !== this.generation) return;
      const details = [
        evt.message || 'worker_error',
        evt.filename ? `file=${evt.filename}` : '',
        evt.lineno ? `line=${evt.lineno}` : '',
        evt.colno ? `col=${evt.colno}` : '',
        `url=${this.workerUrl.toString()}`,
      ].filter(Boolean).join(' | ');
      console.error('[SoftN Worker] onerror', details, evt.error);
      this.teardown(`worker_error:${details}`, true);
    };
    this.worker.onmessageerror = (evt: MessageEvent) => {
      if (generation !== this.generation) return;
      console.error('[SoftN Worker] onmessageerror', evt);
      this.teardown(`worker_message_error:${this.workerUrl.toString()}`, true);
    };
  }

  private armWatchdog(): void {
    if (this.watchdog !== null || this.terminated || this.unanswered.size === 0) return;
    let oldest = Infinity;
    for (const { postedAt } of this.unanswered.values()) if (postedAt < oldest) oldest = postedAt;
    const silentSince = Math.max(this.lastHeardAt, oldest);
    const due = silentSince + this.hardDeadlineMs - performance.now();
    this.watchdog = setTimeout(() => {
      this.watchdog = null;
      this.checkWatchdog();
    }, Math.max(0, due));
  }

  private checkWatchdog(): void {
    if (this.terminated || this.unanswered.size === 0) return;
    let oldest = Infinity;
    let oldestType = 'call';
    for (const { postedAt, type } of this.unanswered.values()) {
      if (postedAt < oldest) {
        oldest = postedAt;
        oldestType = type;
      }
    }
    const silentSince = Math.max(this.lastHeardAt, oldest);
    if (performance.now() - silentSince < this.hardDeadlineMs) {
      this.armWatchdog();
      return;
    }
    console.error(
      `[SoftN Worker] nothing heard for ${this.hardDeadlineMs}ms with ${oldestType} outstanding — terminating the script worker`
    );
    this.teardown(`worker_hard_deadline:${oldestType}`, true);
  }

  // ==========================================================================
  // Snapshot collection (main thread → worker)
  // ==========================================================================

  /**
   * The app's store as a serializable snapshot: every collection it holds,
   * without the deleted records, which is what the script's `db` reads on the
   * main thread. It was `context.data`, which the renderer hands over empty
   * and nothing fills, so a script in a worker saw no records at all, and the
   * delta sent after its own `db.create` took the new record away again.
   */
  private getDBSnapshot(collections?: string[]): Record<string, unknown[]> {
    const store = this.watchStore();
    if (!store) return (this.context.data || {}) as Record<string, unknown[]>;
    const snapshot: Record<string, unknown[]> = Object.create(null);
    for (const [collection, records] of Object.entries(store.export(collections).collections)) {
      if (collection === '__proto__' || collection === 'constructor' || collection === 'prototype') continue;
      snapshot[collection] = records.filter((record) => !record.deleted);
    }
    return snapshot;
  }

  /**
   * The app's store, watched: a change made in it outside the worker (by the
   * page, by sync, by a desktop store still loading) marks its collection
   * dirty, so the script's next call carries it. Null when there is none.
   */
  private watchStore(): XDBService | null {
    if (this.disposed) return null;
    let store: XDBService;
    try {
      store = getXDB(this.appId);
    } catch {
      return null;
    }
    if (this.watchedStore?.store !== store) {
      this.watchedStore?.unsubscribe();
      this.watchedStore = { store, unsubscribe: store.subscribeAll((event) => this.markDbDirty(event.collection)) };
      // The namespace opens the same store; once it has, a db batch is
      // applied as it arrives (applyDBMutations).
      this.dbNamespace.ready().then(
        () => { this.dbNamespaceLoaded = true; },
        () => {}
      );
    }
    return store;
  }

  /**
   * Collect app-prefixed localStorage keys as a snapshot (unprefixed keys).
   */
  private getLocalStorageSnapshot(): Record<string, string> {
    const snapshot: Record<string, string> = Object.create(null);
    const prefix = `softn:${this.safeAppId}:`;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k?.startsWith(prefix)) {
          const v = localStorage.getItem(k);
          const unprefixed = k.slice(prefix.length);
          if (v !== null && unprefixed !== '__proto__' && unprefixed !== 'constructor' && unprefixed !== 'prototype') {
            snapshot[unprefixed] = v;
          }
        }
      }
    } catch { /* localStorage may be unavailable */ }
    return snapshot;
  }

  /**
   * Get current sync status for the snapshot.
   */
  private getSyncStatus(): { connected: boolean; peers: number; room: string; peerId: string } {
    try {
      const mod = getSyncModuleCache();
      if (mod) {
        // This app's adapter, not whichever app happens to be syncing.
        const adapter = mod.getSyncAdapter(undefined, this.appId);
        return adapter ? adapter.getStatus() : { connected: false, peers: 0, room: '', peerId: '' };
      }
    } catch { /* ignore */ }
    return { connected: false, peers: 0, room: '', peerId: '' };
  }

  /**
   * Get saved sync room name — this app's, under the same key the main-thread
   * runtime and the sync layer use, not the un-namespaced default.
   */
  private getSavedSyncRoom(): string | null {
    return this.dbNamespace.getSavedSyncRoom();
  }

  // ==========================================================================
  // Mutation application (worker → main thread)
  // ==========================================================================

  /**
   * Resolve a mutation ID — if it's a worker temp ID (_wk_*), look up the real XDB ID.
   */
  private resolveId(id: string): string {
    return this.tempIdMap.get(id) ?? id;
  }

  /**
   * Apply DB mutations from the worker to the real XDB.
   */
  private async applyDBMutations(mutations: DBMutation[]): Promise<void> {
    if (!mutations || mutations.length === 0) return;
    // Worker mutations change DB state — track which collections are dirty
    // so the next call can send a delta instead of a full snapshot.
    this.dbDirty = true;
    // `prune` and `clearCollection` go through the script's db namespace,
    // whose store loads lazily and throws "still initializing" until it has.
    // Nothing here waited for it, so the first worker batch carrying either
    // threw, and one try round the whole loop dropped every mutation after it
    // without a word: the worker's snapshot had the change, the store did not.
    // Only a batch with either waits, and only until it has loaded: a batch
    // that waited let a call made as soon as the last one returned take its
    // snapshot from a store these writes were not in yet, and the worker
    // lost them from view.
    let xdb: XDBService;
    try {
      xdb = getXDB(this.appId);
      if (!this.dbNamespaceLoaded && mutations.some((m) => m.type === 'prune' || m.type === 'clearCollection')) {
        await this.dbNamespace.ready();
        this.dbNamespaceLoaded = true;
      }
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      console.error('[Worker Bridge] the database is unavailable; no worker writes were kept:', error);
      for (const m of mutations) this.onPersistenceFailure?.({ operation: m.type, key: mutationKey(m), error });
      this.dbDirtyCollections = null;
      return;
    }
    // One failed mutation does not stop the ones after it, and each is
    // reported, as a lost localStorage write is: the script was told its
    // write happened. The next snapshot is a full one, taken from the store,
    // so the worker reads back what was actually kept.
    for (const m of mutations) {
      try {
        this.applyDBMutation(xdb, m);
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        console.error(`[Worker Bridge] db.${m.type}("${mutationKey(m)}") was not kept:`, error);
        this.onPersistenceFailure?.({ operation: m.type, key: mutationKey(m), error });
        this.dbDirtyCollections = null;
      }
    }
  }

  private applyDBMutation(xdb: XDBService, m: DBMutation): void {
    switch (m.type) {
      case 'create': {
        // The worker's own id is kept when it is a real one (the store
        // verifies it is unused); a `_wk_` placeholder gets a stored id
        // and is mapped so later worker mutations naming it resolve.
        const record = xdb.create(m.collection, m.data, isWorkerPlaceholderId(m.tempId) ? {} : { id: m.tempId });
        if (this.dbDirtyCollections !== null) this.dbDirtyCollections.add(m.collection);
        if (m.tempId && record.id !== m.tempId) {
          this.tempIdMap.set(m.tempId, record.id);
        }
        break;
      }
      case 'update': {
        const id = this.resolveId(m.id);
        // The worker's copy had the record and told the script the update was
        // made; the page's no longer has it (deleted meanwhile, by sync or the
        // page). It was dropped with no word: it is reported, as any write
        // the page could not keep is.
        if (xdb.update(id, m.data) === null) {
          console.warn(`[Worker Bridge] db.update("${id}") was not kept: the record no longer exists.`);
          this.onPersistenceFailure?.({ operation: 'update', key: id, error: new Error(`The record ${id} no longer exists; the update was not kept.`) });
        }
        // update doesn't carry collection name, so mark all dirty
        this.dbDirtyCollections = null;
        break;
      }
      case 'delete':
        xdb.delete(this.resolveId(m.id));
        this.dbDirtyCollections = null;
        break;
      case 'hardDelete': {
        const realId = this.resolveId(m.id);
        xdb.hardDelete(m.collection, realId);
        if (this.dbDirtyCollections !== null) this.dbDirtyCollections.add(m.collection);
        // Clean up the mapping once the record is gone
        if (realId !== m.id) this.tempIdMap.delete(m.id);
        break;
      }
      case 'prune':
        // The namespace's own rule, on the real records: what the worker
        // removed from its snapshot is what goes here.
        this.dbNamespace.prune(m.collection, m.maxRecords);
        if (this.dbDirtyCollections !== null) this.dbDirtyCollections.add(m.collection);
        break;
      case 'clearCollection':
        this.dbNamespace.clearCollection(m.collection);
        if (this.dbDirtyCollections !== null) this.dbDirtyCollections.add(m.collection);
        break;
      case 'startSync':
        // Same gate, same key derivation and same host-bound identity as
        // a script running on the main thread — see the constructor.
        this.dbNamespace.startSync(m.room, m.options);
        break;
      case 'stopSync':
        this.dbNamespace.stopSync(m.room);
        break;
    }
  }

  /**
   * Mark DB snapshot as dirty so the next worker call includes fresh data.
   * Called when external changes (e.g. P2P sync, React state) modify context.data.
   */
  markDbDirty(collection?: string): void {
    this.dbDirty = true;
    if (collection && this.dbDirtyCollections !== null) {
      this.dbDirtyCollections.add(collection);
    } else {
      // No collection specified or already in full-snapshot mode
      this.dbDirtyCollections = null;
    }
  }

  /**
   * What the worker's script copied. A worker has no clipboard, and copying
   * there threw; the page writes the last copy of an entry, held to the
   * rule the main thread holds it to (clipboard-gate.ts): it arrives while
   * the click or key press that led to it is still the page's.
   */
  private applyClipboardWrites(writes: string[]): void {
    const text = writes.at(-1);
    if (text === undefined) return;
    const refused = clipboardWriteRefusal(this.permissionConfig?.consentPending === true, this.hostExecutor.owner);
    if (refused) {
      console.warn(`[SoftN] A copy to the clipboard was not made: ${refused}`);
      return;
    }
    try {
      void navigator.clipboard?.writeText(String(text));
    } catch (e) {
      console.error('[Worker Bridge] clipboard.writeText error:', e);
    }
  }

  /** The app's localStorage budget; undefined until the first write, null where there is no store. */
  private lsBudget: StorageBudget | null | undefined = undefined;

  /**
   * Apply localStorage mutations from the worker.
   */
  private applyLSMutations(mutations: LSMutation[]): void {
    if (!mutations || mutations.length === 0) return;
    // Worker mutations change LS state — mark dirty so next call sends a fresh snapshot
    this.lsDirty = true;
    const prefix = `softn:${this.safeAppId}:`;
    // One failed write does not stop the ones after it, and each is reported:
    // the script has already been told its write happened, so the least the
    // host can do is know which ones did not. The snapshot the worker gets
    // next is taken from the browser's storage, not from this list, so the
    // script reads back what was actually kept.
    // The app's share of the store, held here as on the main thread: the
    // worker's own bridge refuses past it too, and this is the page's check
    // on what a worker sends (StorageBudget).
    if (this.lsBudget === undefined) {
      try {
        this.lsBudget = typeof localStorage === 'undefined' ? null : new StorageBudget(localStorage, prefix, LOCAL_STORAGE_BUDGET);
      } catch {
        this.lsBudget = null;
      }
    }
    const budget = this.lsBudget;
    for (const m of mutations) {
      try {
        switch (m.type) {
          case 'setItem':
            budget?.admit(prefix + m.key, m.value);
            localStorage.setItem(prefix + m.key, m.value);
            budget?.wrote(prefix + m.key, m.value);
            break;
          case 'removeItem':
            localStorage.removeItem(prefix + m.key);
            budget?.removed(prefix + m.key);
            break;
          case 'clear': {
            const keysToRemove: string[] = [];
            for (let i = 0; i < localStorage.length; i++) {
              const k = localStorage.key(i);
              if (k?.startsWith(prefix)) keysToRemove.push(k);
            }
            for (const k of keysToRemove) {
              localStorage.removeItem(k);
              budget?.removed(k);
            }
            break;
          }
        }
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        const key = m.type === 'clear' ? '' : m.key;
        console.error(`[Worker Bridge] localStorage.${m.type}("${key}") was not kept:`, error);
        this.onPersistenceFailure?.({ operation: m.type, key, error });
      }
    }
  }

  // ==========================================================================
  // RPC
  // ==========================================================================

  private onWorkerMessage(evt: MessageEvent) {
    const msg = evt.data as unknown;
    // Any message at all — an answer, an import request — is a live worker.
    this.lastHeardAt = performance.now();
    if (isImportRequest(msg)) {
      const path = msg.path;
      Promise.resolve(this.importResolver ? this.importResolver(path) : null)
        .then((source) => {
          this.worker.postMessage({ type: 'import_response', id: msg.id, source: source ?? null });
        })
        .catch(() => {
          this.worker.postMessage({ type: 'import_response', id: msg.id, source: null });
        });
      return;
    }
    if (!isWorkerResponse(msg)) return;
    // Answered, however late: even if the soft timeout already gave up on
    // the caller, the request is no longer outstanding.
    this.unanswered.delete(msg.id);
    const pending = this.pending.get(msg.id);
    if (!pending) {
      // No one is waiting for it any more, and what it did is applied all the same.
      if (this.late.delete(msg.id) && msg.ok && msg.result !== null && typeof msg.result === 'object') {
        const out = msg.result as EntryResult & { stopped?: unknown };
        if (out.failure !== undefined) this.reportFailure('a function', out.failure);
        void this.applyEntry(out);
        if (out.stopped === true) queueMicrotask(() => this.teardown('worker_engine_stopped', true));
      }
      return;
    }
    this.pending.delete(msg.id);
    if (msg.ok) pending.resolve(msg.result);
    else pending.reject(new Error(msg.error || 'worker_rpc_failed'));
    // The entry stopped the worker's engine (script-worker.ts afterFailedEntry):
    // said by the caller as any failure is, then the worker goes as one whose
    // script hung does, and the host shows the app as failed.
    const result = msg.ok ? (msg.result as { stopped?: unknown } | null) : null;
    if (result && typeof result === 'object' && result.stopped === true) {
      queueMicrotask(() => this.teardown('worker_engine_stopped', true));
    }
  }

  /**
   * Stop the worker for good, and stop being a runtime: the DOM listeners
   * come off, the host resources go, everything outstanding is rejected,
   * and the generation moves on so that nothing the dead worker might still
   * say is heard. No replacement is started: a runtime that spins up a fresh
   * worker for a script that just hung would run the same script into the
   * same hang, forever. `notify` is true when this is the deadline's doing
   * rather than the host's own cleanup, and tells the host to show the app
   * as failed.
   */
  private teardown(reason: string, notify: boolean): void {
    if (this.terminated) return;
    this.terminated = true;
    this.disposed = true;
    this.generation++;
    if (this.watchdog !== null) {
      clearTimeout(this.watchdog);
      this.watchdog = null;
    }
    this.unanswered.clear();
    this.late.clear();
    this.timers.dispose();
    if (typeof window !== 'undefined') {
      for (const [type, listener] of this.nativeListeners) window.removeEventListener(type, listener);
    }
    this.nativeListeners = [];
    this.bridgedEventTypes.clear();
    for (const coalescer of this.coalescers) coalescer.dispose();
    this.coalescers = [];
    // The captured keys are the host executor's, and go with it.
    this.hostExecutor.cleanup();
    this.watchedStore?.unsubscribe();
    this.watchedStore = null;
    const error = new Error(reason);
    for (const [, p] of this.pending) p.reject(error);
    this.pending.clear();
    this.worker.terminate();
    if (notify && this.onFatal) {
      try {
        this.onFatal(error);
      } catch (err) {
        console.error('[SoftN Worker] onFatal handler failed:', err);
      }
    }
  }

  private call<T = unknown>(type: 'init', payload: WorkerPayloadMap['init']): Promise<T>;
  private call<T = unknown>(type: 'call_fn', payload: WorkerPayloadMap['call_fn']): Promise<T>;
  private call<T = unknown>(type: 'resolve_host_call', payload: WorkerPayloadMap['resolve_host_call']): Promise<T>;
  private call<T = unknown>(type: 'dispatch_event', payload: WorkerPayloadMap['dispatch_event']): Promise<T>;
  private call<T = unknown>(type: 'update_context', payload: WorkerPayloadMap['update_context']): Promise<T>;
  private call<T = unknown>(type: 'observe' | 'carry_out', payload: Record<string, unknown>): Promise<T>;
  private call<T = unknown>(type: string, payload: unknown): Promise<T> {
    if (this.terminated) {
      return Promise.reject(new Error(`worker_terminated:${type}`));
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      // The script's start is not held to the soft deadline: the worker starts only once the
      // page has handed it the engine, which on a first visit over a slow line takes longer
      // than a caller waits for a function, and the app was shown as failed while its worker
      // went on to start. The hard deadline is what ends a start that never comes.
      const timeout = type === 'init' ? undefined : setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        if (ENTRY_REQUESTS.has(type)) this.late.add(id);
        reject(new Error(`worker_rpc_timeout:${type}`));
      }, WorkerScriptRuntime.RPC_TIMEOUT_MS);

      this.pending.set(id, {
        resolve: (v: unknown) => {
          clearTimeout(timeout);
          (resolve as (v: unknown) => void)(v);
        },
        reject: (e: unknown) => {
          clearTimeout(timeout);
          reject(e);
        }
      });
      try {
        this.worker.postMessage({ id, type, payload });
      } catch (error) {
        // Nothing went, so nothing is awaited: the entry and its timer stayed
        // behind for fifteen seconds after a payload that could not be cloned.
        this.pending.delete(id);
        clearTimeout(timeout);
        reject(error);
        return;
      }
      this.unanswered.set(id, { postedAt: performance.now(), type });
      this.armWatchdog();
    });
  }

  // ==========================================================================
  // ScriptRuntimeHandle implementation
  // ==========================================================================

  /**
   * The logic as the worker will compile it, for which of the host's functions
   * it names (external-values.ts): its imports are inlined in the worker, so
   * where it has any and there is a host function it could name, they are
   * read here too. Nothing is read for a host that hands the logic none, and
   * then the logic is answered at once, so `init` is posted as `loadScript`
   * is called, as it always was.
   */
  private namedLogic(script: CodeBlock): string | Promise<string> {
    const code = script.code ?? '';
    if (!this.importResolver || externalCandidates(this.externalFunctions).length === 0) return code;
    if (!/^[ \t]*import[ \t]+["']/m.test(code)) return code;
    const included = new Set<string>(this.preIncludedLogicPaths);
    if (this.logicBasePath) included.add(this.logicBasePath);
    return inlineLogicImports(
      moduleSyntaxAsScript(code),
      { resolver: this.importResolver, included },
      new Set(this.logicBasePath ? [this.logicBasePath] : []),
      this.logicBasePath
    ).catch(() => code); // What the worker will fail to inline names nothing either.
  }

  async loadScript(script: CodeBlock): Promise<ScriptLoadResult> {
    // A wait a previous script asked for holds a call id this one will reuse.
    this.timers.clear();
    const named = this.namedLogic(script);
    const namedLogic = typeof named === 'string' ? named : await named;
    const res = await this.call<{
      state: Record<string, unknown>;
      functionNames: string[];
      syncFunctionNames: string[];
      computedNames: string[];
      dbMutations: DBMutation[];
      lsMutations: LSMutation[];
      logicText?: string;
      carried?: ScriptLoadResult['carried'];
    }>('init', {
      script,
      permissions: this.permissions,
      accel: this.accelGranted,
      ...(this.carried ? { carried: this.carried } : {}),
      appId: this.appId,
      logicBasePath: this.logicBasePath,
      // Imports are placed when there is a resolver to ask, as on the main thread.
      resolveImports: typeof this.importResolver === 'function',
      observedStateNames: this.observedStateNames ? [...this.observedStateNames] : null,
      drawnNames: this.drawnNames ? [...this.drawnNames] : null,
      preIncludedLogicPaths: this.preIncludedLogicPaths,
      externalPreamble: buildExternalValuesPreamble(this.externalFunctions, namedLogic),
      dbSnapshot: this.getDBSnapshot(),
      lsSnapshot: this.getLocalStorageSnapshot(),
      // The page's key prefix for the app, which the worker's storage budget counts under.
      lsPrefix: `softn:${this.safeAppId}:`,
      syncStatus: this.getSyncStatus(),
      savedSyncRoom: this.getSavedSyncRoom(),
    });

    this.carried = null;
    Object.assign(this.context.state, res.state || {});
    // Track initial worker state for diffing in updateContext
    this.lastKnownWorkerState = { ...(res.state || {}) };

    // Whatever top-level code queued or registered. The initial state is the
    // caller's to merge, so it is not re-applied here.
    void this.applyEntry({ ...res, state: {} });

    // How each call went is kept beside its promise, which resolves either
    // way: a handler that waits for the call asks (failed-calls.ts).
    const makeAsyncFn = (name: string) => (...args: unknown[]) => {
      const outcome: CallOutcome = { failed: false };
      return withOutcome(callInWorker(name, args, outcome), outcome);
    };
    const callInWorker = async (name: string, args: unknown[], outcome: CallOutcome) => {
      // Its variables have been taken for the logic that replaces it: what a
      // call changed now would be lost.
      if (this.frozen) return undefined;
      // As the main thread's engine is given them (vm-args.ts), at any depth:
      // reduced at the top alone, `{ value: 1, done: fn }` or `[event]` could
      // not be cloned, and the function never ran in the worker.
      const safeArgs = sanitizeArgs(args);
      const payload: Record<string, unknown> = { name, args: safeArgs, ...this.storagePayload() };

      const t0 = performance.now();
      let out: EntryResult & { result: unknown };
      try {
        out = await this.call<EntryResult & { result: unknown }>('call_fn', payload);
      } catch (err) {
        // A worker that is gone has been told to the host (onFatal), and a
        // press on the app it leaves on screen is ignored, as one is when the
        // engine stops on the main thread. Anything else is a call that
        // failed, said and answered as the main-thread runtime says and
        // answers it, so the app goes on. Thrown, either reached a caller that
        // does not wait on it, and surfaced as an uncaught rejection that
        // named no function.
        if (this.terminated) return undefined;
        console.error(`[SoftN] Error executing function ${name}:`, err instanceof Error ? err.message : String(err));
        this.reportFailure(name, err);
        outcome.failed = true;
        return undefined;
      }
      if (out.failure !== undefined) {
        console.error(`[SoftN] Error executing function ${name}:`, out.failure);
        this.reportFailure(name, out.failure);
        outcome.failed = true;
      }
      const elapsed = performance.now() - t0;
      this.perfCallCount++;
      this.perfTotalMs += elapsed;
      if (t0 - this.perfLastReport > 5000) {
        debug(`[Worker RPC] ${this.perfCallCount} calls, avg ${(this.perfTotalMs / Math.max(1, this.perfCallCount)).toFixed(1)}ms, total ${this.perfTotalMs.toFixed(0)}ms (last 5s)`);
        this.perfCallCount = 0;
        this.perfTotalMs = 0;
        this.perfLastReport = t0;
      }

      // State, storage and listeners are applied before the first await in
      // applyEntry, so the caller sees them; the host calls it queued resolve
      // on their own time and must not hold a frame source's promise.
      void this.applyEntry(out);
      return out.result;
    };

    const asyncFns: Record<string, (...args: unknown[]) => Promise<unknown>> = {};
    for (const name of res.functionNames || []) {
      asyncFns[name] = makeAsyncFn(name);
    }

    const syncFns: Record<string, (...args: unknown[]) => unknown> = {};
    for (const name of res.syncFunctionNames || []) {
      syncFns[name] = makeAsyncFn(name) as unknown as (...args: unknown[]) => unknown;
    }

    const computed: Record<string, () => unknown> = {};
    for (const name of res.computedNames || []) {
      computed[name] = () => (this.context.state as Record<string, unknown>)[name];
    }

    return {
      state: res.state || {},
      functions: asyncFns,
      syncFunctions: syncFns,
      computed,
      ...(typeof res.logicText === 'string' ? { logicText: res.logicText } : {}),
      ...(res.carried ? { carried: res.carried } : {}),
    };
  }

  // ==========================================================================
  // A grant, a page drawn from new markup, and the logic that replaces this
  // ==========================================================================

  /**
   * Replace the permission config. The host calls are run on this thread and
   * read it as they are asked, so a grant is honoured from the next call on
   * and a call kept for the answer goes through. The accelerator is the one
   * thing a grant cannot give a running worker: its engine's authority was
   * fixed when it compiled the script, and the host starts the app again.
   */
  setPermissionConfig(config: PermissionConfig | null): void {
    this.permissionConfig = config;
    this.hostExecutor.setPermissionConfig(config);
  }

  consentStatus(): ConsentStatus {
    return this.hostExecutor.consentStatus();
  }

  /** See ScriptRuntimeHandle.carryOut. What was sent before this is answered before it. */
  async carryOut(): Promise<CarriedOut> {
    if (this.disposed || this.terminated) return { ok: false, why: 'its logic had stopped' };
    this.frozen = true;
    try {
      return await this.call<CarriedOut>('carry_out', {});
    } catch (error) {
      return { ok: false, why: `its variables could not be read (${error instanceof Error ? error.message : String(error)})` };
    }
  }

  /** See ScriptRuntimeHandle.observe. */
  observe(names: { observedStateNames?: ReadonlySet<string>; drawnNames?: ReadonlySet<string> }): void {
    if (this.disposed || this.frozen) return;
    this.observedStateNames = names.observedStateNames ?? null;
    this.drawnNames = names.drawnNames ?? null;
    this.call<{ state: Record<string, unknown> }>('observe', {
      observedStateNames: this.observedStateNames ? [...this.observedStateNames] : null,
      drawnNames: this.drawnNames ? [...this.drawnNames] : null,
    })
      .then(({ state }) => {
        if (this.disposed || !state) return;
        const changes: Record<string, unknown> = {};
        for (const [name, value] of Object.entries(state)) {
          if (name in this.lastKnownWorkerState) continue;
          const held = (this.context.state as Record<string, unknown>)[name];
          if (held !== value) this.staleAtObserve.set(name, held);
          changes[name] = value;
        }
        this.lastKnownWorkerState = { ...state };
        this.applyState(changes);
      })
      .catch((error) => console.error('[SoftN] Error telling the logic what the new page reads:', error));
  }

  /**
   * The storage the worker's snapshots need before an entry that runs the
   * script's own code.
   *
   * DB/LS snapshots are sent only when data has actually changed (dirty
   * flag). When only specific collections changed, a delta goes instead of
   * the full snapshot, to reduce structured-clone overhead across the worker
   * boundary.
   */
  private storagePayload(): Record<string, unknown> {
    const payload: Record<string, unknown> = {};
    if (this.dbDirty) {
      if (this.dbDirtyCollections !== null && this.dbDirtyCollections.size > 0) {
        // Send only the changed collections as a delta, and read only those:
        // the store reads a collection from storage, whole, each time it is
        // asked for one, and a delta of one collection read every collection.
        const dirty = [...this.dbDirtyCollections];
        const changed = this.getDBSnapshot(dirty);
        const delta: Record<string, unknown[]> = {};
        for (const col of dirty) {
          delta[col] = changed[col] || [];
        }
        payload.dbDelta = delta;
      } else {
        // Full snapshot (initial load or unknown which collections changed)
        payload.dbSnapshot = this.getDBSnapshot();
      }
      this.dbDirty = false;
      this.dbDirtyCollections = new Set();
    }
    if (this.lsDirty) {
      payload.lsSnapshot = this.getLocalStorageSnapshot();
      this.lsDirty = false;
    }
    // syncStatus and savedSyncRoom are tiny — always send for correctness
    payload.syncStatus = this.getSyncStatus();
    payload.savedSyncRoom = this.getSavedSyncRoom();
    return payload;
  }

  /**
   * A timer of the script's came due, or was stopped early: answer its wait in
   * the worker, where its callback runs as a handler would, with the storage
   * a handler would see. Each answer starts a chain of its own, so an interval
   * is not ended by the limit on one chain of host calls.
   */
  private timerDue(callId: number): void {
    if (this.disposed || this.frozen) return;
    this.call<EntryResult>('resolve_host_call', { callId, result: null, ...this.storagePayload() })
      .then((out) => {
        if (out.failure !== undefined) {
          console.error('[SoftN] A timer callback in the logic failed:', out.failure);
          this.reportFailure('a timer', out.failure);
        }
        return this.applyEntry(out);
      })
      .catch((err) => {
        console.error('[SoftN] A timer callback in the logic failed:', err);
        this.reportFailure('a timer', err);
      });
  }

  /** Tell the host what the console has just been told: the app's code failed in `where`. */
  private reportFailure(where: string, failure: unknown): void {
    if (this.disposed) return;
    this.onScriptFailure?.({ where, message: failureText(failure), stopped: false });
  }

  updateContext(newState: Record<string, unknown>): void {
    // Nothing more is sent to a worker whose variables have been taken.
    if (this.frozen) return;
    // The page's copy of a variable it has only just begun to read is the
    // one from when the script loaded, until what `observe` handed it lands:
    // sent as a write, it would put the starting value over the live one.
    if (this.staleAtObserve.size > 0) {
      let kept: Record<string, unknown> | null = null;
      for (const [key, stale] of this.staleAtObserve) {
        if (!(key in newState)) continue;
        if (newState[key] === this.lastKnownWorkerState[key]) this.staleAtObserve.delete(key);
        else if (newState[key] === stale) {
          kept ??= { ...newState };
          delete kept[key];
        } else this.staleAtObserve.delete(key);
      }
      if (kept) newState = kept;
    }
    Object.assign(this.context.state, newState);
    // Only send keys that differ from what the worker already has.
    // This avoids the expensive postMessage round-trip when state changes
    // originated from the worker itself (pollGameState, event handlers, etc.).
    const diff: Record<string, unknown> = {};
    let hasDiff = false;
    for (const key of Object.keys(newState)) {
      if (newState[key] !== this.lastKnownWorkerState[key]) {
        diff[key] = newState[key];
        hasDiff = true;
      }
    }
    if (!hasDiff) return;
    // Update tracking so subsequent calls don't re-send
    Object.assign(this.lastKnownWorkerState, diff);
    void this.call('update_context', { state: diff }).catch((error: unknown) => {
      // A value the page holds that cannot be posted (a function the markup
      // put in its state) made the whole update fail, and every other value
      // in it never reached the worker, nor was sent again. The engine on the
      // page takes such state as plain data and keeps its own value where it
      // is handed a function; the worker is sent the same.
      if (this.terminated || (error as { name?: unknown } | null)?.name !== 'DataCloneError') return;
      const kept: Record<string, unknown> = Object.create(null);
      for (const key of Object.keys(diff)) if (typeof diff[key] !== 'function') kept[key] = diff[key];
      const [cloneable] = sanitizeArgs([kept]);
      void this.call('update_context', { state: cloneable as Record<string, unknown> }).catch(() => {});
    });
  }

  // ==========================================================================
  // After every entry into the VM
  // ==========================================================================

  /**
   * Hand the worker's state changes to the template and to React.
   *
   * `context.state` is updated at once, so a template lookup made in the same
   * tick sees the new value. React is told once a frame rather than once an
   * entry: a frame source and an audio source together make ~130 entries a
   * second, and each one that moved a counter was a re-render of the whole
   * tree — measured as the difference between 46 and 60 painted fps on a
   * main thread throttled 2x. A hidden tab has no frames, so it flushes on a
   * timer instead.
   */
  private applyState(nextState: Record<string, unknown>): void {
    if (!nextState || Object.keys(nextState).length === 0) return;
    Object.assign(this.lastKnownWorkerState, nextState);
    Object.assign(this.context.state, nextState);
    (this.context as unknown as Record<string, unknown>)._vmDirty = true;
    Object.assign(this.pendingReactState, nextState);
    if (this.reactFlushScheduled) return;
    this.reactFlushScheduled = true;
    const flush = () => {
      this.reactFlushScheduled = false;
      const batch = this.pendingReactState;
      this.pendingReactState = {};
      if (this.disposed || Object.keys(batch).length === 0) return;
      if (this.context.batchSetState) {
        this.context.batchSetState(batch);
      } else {
        for (const [k, v] of Object.entries(batch)) this.context.setState(k, v);
      }
    };
    const hidden = typeof document !== 'undefined' && document.hidden;
    if (!hidden && typeof requestAnimationFrame === 'function') requestAnimationFrame(flush);
    else setTimeout(flush, 0);
  }

  /**
   * Everything an entry into the VM produced. The synchronous part — state,
   * storage, new listeners — is applied before the first await; the host
   * calls the script queued are then executed here, on this thread, and each
   * result is handed back to the script as another entry, whose own result is
   * applied in turn. `rounds` is shared down a chain so that one of calls made
   * from each other's callbacks goes on as a chain of its own past
   * MAX_HOST_CALL_ROUNDS, rather than one entry inside another without end.
   */
  private async applyEntry(out: EntryResult, rounds = { n: 0 }): Promise<void> {
    if (this.disposed) return;
    for (const line of out.faults ?? []) {
      printRuntimeLine(line);
      const failure = runtimeLineFailure(line);
      if (failure) this.reportFailure(failure.where, failure.message);
    }
    const dbMutationsDone = this.applyDBMutations(out.dbMutations || []);
    this.applyLSMutations(out.lsMutations || []);
    this.applyClipboardWrites(out.clipboardWrites || []);
    this.applyState(out.state || {});
    if (Array.isArray(out.eventTypes)) this.bridgeEventTypes(out.eventTypes);
    await dbMutationsDone;
    if (this.disposed) return;
    // Timers keep their own clock and are not run one after another with the
    // rest: see LogicTimers.
    await this.runHostCalls(this.timers.take(Array.isArray(out.hostCalls) ? out.hostCalls : []), rounds);
  }

  /** The host calls an entry queued, each answered as an entry of its own; `rounds` counts down the chain. */
  private async runHostCalls(calls: PendingHostCall[], rounds: { n: number }): Promise<void> {
    for (let i = 0; i < calls.length; i++) {
      const call = calls[i];
      // Asked before each call, not only after one: the entry applied below
      // returns early when the app closes during it, and the next queued call
      // (a sound to loop, a sandbox to start) would then run for an app that
      // has gone, on a host whose cleanup has already run.
      if (this.disposed) return;
      if (++rounds.n > MAX_HOST_CALL_ROUNDS) {
        // A chain this long goes on as a chain of its own, after the page's
        // turn. It used to stop here, and every call after it went unanswered
        // for good; each answer is an entry inside the one before, so a chain
        // that never stops (a long poll) would hold them all.
        const rest = calls.slice(i);
        setTimeout(() => void this.runHostCalls(rest, { n: 0 }), 0);
        return;
      }
      let result: unknown;
      try {
        result = await this.hostExecutor.executeHostCall(call);
      } catch (err) {
        // What the permission bar is asking for right now is kept until the
        // person answers, and answered then on its own (as on the main
        // thread): the calls queued behind it are not kept with it.
        if (err instanceof ConsentPendingError && err.waiting && !this.disposed) {
          void this.hostExecutor.executeHostCallWhenAllowed(call).then(
            (answer) => this.answerHostCall(call, answer),
            (refusal) => {
              console.warn(`[SoftN] ${call.kind} failed: ${String(refusal)}`);
              return this.answerHostCall(call, { error: String(refusal) });
            }
          );
          continue;
        }
        if (err instanceof ConsentPendingError) this.hostExecutor.noteConsentRefusal();
        result = { error: String(err) };
        console.warn(`[SoftN] ${call.kind} failed: ${String(err)}`);
      }
      if (this.disposed || this.frozen) return;
      let next: EntryResult;
      try {
        // With the database as it is now, as every other entry has it: a
        // callback that waited on a fetch ran against the records from
        // before it, missing what sync or the page wrote meanwhile.
        next = await this.call<EntryResult>('resolve_host_call', {
          callId: call.id,
          result,
          ...this.storagePayload(),
        });
      } catch (err) {
        console.error('[SoftN] Error resolving host callback:', err);
        this.reportFailure('a callback', err);
        return;
      }
      if (next.failure !== undefined) {
        console.error('[SoftN] Error resolving host callback:', next.failure);
        this.reportFailure('a callback', next.failure);
      }
      await this.applyEntry(next, rounds);
    }
  }

  /** Hand the script the result of a call that was kept for the person's answer, as a chain of its own. */
  private async answerHostCall(call: PendingHostCall, result: unknown): Promise<void> {
    if (this.disposed || this.frozen) return;
    try {
      const next = await this.call<EntryResult>('resolve_host_call', { callId: call.id, result, ...this.storagePayload() });
      if (next.failure !== undefined) {
        console.error('[SoftN] Error resolving host callback:', next.failure);
        this.reportFailure('a callback', next.failure);
      }
      await this.applyEntry(next);
    } catch (err) {
      console.error('[SoftN] Error resolving host callback:', err);
      this.reportFailure('a callback', err);
    }
  }

  /**
   * A DOM listener for every event type the script has registered through
   * the engine's `window.addEventListener`, forwarding what a handler can use
   * into the worker. The engine runs the script's handlers there, exactly as
   * it does on the main thread; only the DOM side lives here. Types are
   * reported after every entry, so a listener added in `_init` or in any
   * later handler is bridged by the time the entry's result is applied.
   */
  private bridgeEventTypes(types: string[]): void {
    if (typeof window === 'undefined') return;
    for (const eventType of types) {
      if (this.bridgedEventTypes.has(eventType)) continue;
      this.bridgedEventTypes.add(eventType);
      const dispatch = (props: Record<string, unknown>) => {
        if (this.disposed || this.frozen) return;
        this.call<EntryResult>('dispatch_event', {
          eventType,
          event: props,
          ...this.storagePayload(),
        })
          .then((out) => {
            if (out.failure !== undefined) {
              console.error(`[SoftN] Error in a ${eventType} listener the logic put on the window:`, out.failure);
              this.reportFailure(`a ${eventType} listener`, out.failure);
            }
            return this.applyEntry(out);
          })
          .catch((err) => {
            console.error(`[SoftN] Error in a ${eventType} listener the logic put on the window:`, String(err));
            this.reportFailure(`a ${eventType} listener`, err);
          });
      };
      // The high-frequency events cross once a frame, combined by the policy
      // the type chooses and delivered in the order they happened — the same
      // coalescer the main-thread runtime uses; see event-coalescer.ts.
      const policy = coalescePolicyFor(eventType);
      let listener: (event: Event) => void;
      if (policy !== null) {
        const coalescer = new EventCoalescer(policy, dispatch);
        this.coalescers.push(coalescer);
        listener = (event: Event) => {
          if (this.disposed || !appHears(this.hostExecutor.owner, event)) return;
          coalescer.push(extractEventProps(event));
        };
      } else {
        listener = (event: Event) => {
          // Only what is aimed at this app: see key-capture.ts.
          if (this.disposed || !appHears(this.hostExecutor.owner, event)) return;
          // A key the script asked to keep whole: cancelled here, on the
          // thread that can, before the event is sent across.
          if (shouldCaptureKey(event, this.hostExecutor.owner)) event.preventDefault();
          dispatch(extractEventProps(event));
        };
      }
      window.addEventListener(eventType, listener);
      this.nativeListeners.push([eventType, listener]);
    }
  }

  /** The element the app is drawn in (see key-capture.ts `appHears`). */
  setAppRoot(element: Element | null): void {
    setAppElement(this.hostExecutor.owner, element);
  }

  cleanup(): void {
    this.disposed = true;
    this.teardown('worker_terminated', false);
  }
}

export function createWorkerScriptRuntime(
  context: ScriptContext,
  permissions?: AppPermissions,
  appId?: string,
  importResolver?: ImportResolver,
  logicBasePath?: string,
  options?: WorkerRuntimeOptions
): ScriptRuntimeHandle {
  return new WorkerScriptRuntime(context, permissions, appId, importResolver, logicBasePath, options);
}
