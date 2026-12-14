/**
 * Lifecycle manager for sibling ZIPP Runtime Extension sessions inside SoftN.
 *
 * Executed lifecycle (Doc §6):
 *   resolve verified pack
 *     -> check concurrent session budget
 *     -> check experimental flag (for zipp-ios)
 *     -> verify entitlement & policy (LicenseRef-ZIPP-Runtime-Proprietary)
 *     -> compute effective capabilities (default-deny intersection)
 *     -> create scoped RuntimeContext (zero window/eval/host DB/shell)
 *     -> mount licensing disclosure bar & viewport
 *     -> adapter.mount(ctx)
 *     -> adapter.audit(pkg) (reject blocked/unsupported)
 *     -> adapter.importState?(initialState)
 *     -> adapter.load(pkg)
 *     -> adapter.start()
 *     -> dispatch / subscribe / stop / exportState / idempotent dispose
 */

import { computeEffectiveCapabilities, createScopedRuntimeContext } from './host-bridge';
import {
  DEFAULT_EXTENSION_LICENSING,
  DEFAULT_TRUSTED_ENTITLEMENT_KEYS,
  createExtensionLicenseAcceptanceRecord,
  createLocalStorageLicenseAcceptanceStore,
  evaluateExtensionEntitlement,
  isAllowlistedExtensionRuntime,
  isExtensionLicenseAccepted,
  promptExtensionLicenseAcceptance,
  renderExtensionLicenseBar,
} from './licensing';
import { ExtensionRuntimeRegistry } from './registry';
import { inspectGuestBinaryFormat } from './sniff';
import type { ContainerPermissions } from '../types';
import {
  ExtensionRuntimeError,
  PROPRIETARY_EXTENSION_LICENSE_ID,
  PROPRIETARY_EXTENSION_LICENSE_VERSION,
  type ApplicationRuntimeConfig,
  type AuditReport,
  type EntitlementEvaluationResult,
  type ExtensionHostOptions,
  type ExtensionLicenseAcceptanceRecord,
  type ExtensionLicensePromptRequest,
  type ExtensionRuntimeId,
  type GuestPackage,
  type RuntimeAdapter,
  type RuntimeEvent,
  type RuntimeInput,
  type StagedRuntimeEntry,
  type StateSnapshot,
} from './types';

interface SharedDocumentPrompt {
  promise: Promise<ExtensionLicenseAcceptanceRecord>;
  waiters: Array<{ frameEl: HTMLElement; signal: AbortSignal }>;
  hostFrameEl: HTMLElement;
  reparent: (nextFrameEl: HTMLElement) => void;
  abort: () => void;
  isAborted: () => boolean;
  persistedStores: Set<unknown>;
  persistedDefaultStorage: boolean;
}

const pendingDocumentPrompts = new WeakMap<Document, Map<string, SharedDocumentPrompt>>();
const documentPromptQueues = new WeakMap<Document, Promise<void>>();
const CLEANUP_TIMEOUT_MS = 3_000;

function raceWithAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal,
  runtimeId: ExtensionRuntimeId,
  phase: string
): Promise<T> {
  if (signal.aborted) {
    promise.catch(() => undefined);
    return Promise.reject(
      new ExtensionRuntimeError('lifecycle', `Mount aborted during ${phase}.`, { runtimeId })
    );
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const onAbort = (): void => {
      if (settled) return;
      settled = true;
      reject(new ExtensionRuntimeError('lifecycle', `Mount aborted during ${phase}.`, { runtimeId }));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

function withCleanupTimeout(promise: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return Promise.race([
    promise.then(() => undefined, () => undefined),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, CLEANUP_TIMEOUT_MS);
    }),
  ]).finally(() => {
    if (timer !== null) clearTimeout(timer);
  });
}

function coalesceDocumentLicensePrompt(
  doc: Document,
  frameEl: HTMLElement,
  key: string,
  request: ExtensionLicensePromptRequest,
  waiterSignal: AbortSignal
): Promise<{ record: ExtensionLicenseAcceptanceRecord; shared: SharedDocumentPrompt }> {
  if (waiterSignal.aborted) {
    return Promise.reject(
      new ExtensionRuntimeError('license-not-accepted', `Licence acceptance for "${request.runtimeId}" was cancelled.`, {
        runtimeId: request.runtimeId,
      })
    );
  }
  let map = pendingDocumentPrompts.get(doc);
  if (!map) {
    map = new Map();
    pendingDocumentPrompts.set(doc, map);
  }
  let shared = map.get(key);
  if (shared && shared.isAborted()) {
    map.delete(key);
    shared = undefined;
  }
  if (!shared) {
    const promptAbort = new AbortController();
    const waiters: Array<{ frameEl: HTMLElement; signal: AbortSignal }> = [];
    let dialogEl: HTMLElement | null = null;
    const prevQueue = documentPromptQueues.get(doc) ?? null;

    const mountPrompt = (): Promise<ExtensionLicenseAcceptanceRecord> => {
      if (promptAbort.signal.aborted) {
        return Promise.reject(
          new ExtensionRuntimeError('license-not-accepted', `Licence acceptance for "${request.runtimeId}" was cancelled.`, {
            runtimeId: request.runtimeId,
          })
        );
      }
      const targetFrame =
        (shared && shared.hostFrameEl.isConnected ? shared.hostFrameEl : null) ??
        waiters.find((w) => !w.signal.aborted && w.frameEl.isConnected)?.frameEl ??
        (doc.body && doc.body.isConnected ? doc.body : frameEl);
      if (shared) shared.hostFrameEl = targetFrame;
      const childBefore = new Set(Array.from(targetFrame.children));
      const p = promptExtensionLicenseAcceptance(doc, targetFrame, {
        request,
        signal: promptAbort.signal,
      });
      // Capture the freshly appended dialog element so we can reparent it if the first host unmounts.
      for (let i = targetFrame.children.length - 1; i >= 0; i -= 1) {
        const child = targetFrame.children[i];
        if (!childBefore.has(child) && child instanceof HTMLElement) {
          dialogEl = child;
          break;
        }
      }
      return p;
    };

    let releaseQueue!: () => void;
    const nextTail = new Promise<void>((resolve) => {
      releaseQueue = resolve;
    });
    documentPromptQueues.set(doc, nextTail);

    const runPrompt = async (): Promise<ExtensionLicenseAcceptanceRecord> => {
      if (prevQueue) {
        await prevQueue;
      }
      try {
        return await mountPrompt();
      } finally {
        releaseQueue();
        if (documentPromptQueues.get(doc) === nextTail) {
          documentPromptQueues.delete(doc);
        }
      }
    };

    shared = {
      promise: Promise.resolve() as unknown as Promise<ExtensionLicenseAcceptanceRecord>,
      waiters,
      hostFrameEl: frameEl,
      reparent: (nextFrameEl: HTMLElement) => {
        if (dialogEl && nextFrameEl.isConnected && dialogEl.parentNode !== nextFrameEl) {
          nextFrameEl.appendChild(dialogEl);
        }
      },
      abort: () => promptAbort.abort(),
      isAborted: () => promptAbort.signal.aborted,
      persistedStores: new Set<unknown>(),
      persistedDefaultStorage: false,
    };
    const activeShared = shared;
    activeShared.promise = (prevQueue ? runPrompt() : (async () => {
      try {
        return await mountPrompt();
      } finally {
        releaseQueue();
        if (documentPromptQueues.get(doc) === nextTail) {
          documentPromptQueues.delete(doc);
        }
      }
    })()).finally(() => {
      if (map?.get(key) === activeShared) map.delete(key);
    });
    map.set(key, activeShared);
  }
  const active = shared;
  const waiterEntry = { frameEl, signal: waiterSignal };
  active.waiters.push(waiterEntry);
  return new Promise<{ record: ExtensionLicenseAcceptanceRecord; shared: SharedDocumentPrompt }>((resolve, reject) => {
    let done = false;
    const removeWaiter = (): void => {
      const idx = active.waiters.indexOf(waiterEntry);
      if (idx !== -1) active.waiters.splice(idx, 1);
    };
    const onAbort = (): void => {
      if (done) return;
      done = true;
      removeWaiter();
      if (active.waiters.length === 0) {
        // Evict immediately so a subsequent mount for `key` while another runtime holds
        // `documentPromptQueues` never coalesces onto this aborted entry.
        if (map?.get(key) === active) map.delete(key);
        active.abort();
      } else if (active.hostFrameEl === frameEl || !active.hostFrameEl.isConnected) {
        const nextHost =
          active.waiters.find((w) => !w.signal.aborted && w.frameEl.isConnected)?.frameEl ??
          (doc.body && doc.body.isConnected ? doc.body : null);
        if (nextHost) {
          active.hostFrameEl = nextHost;
          active.reparent(nextHost);
        }
        // Keep the prompt alive while non-aborted waiters still remain even if their host
        // frame is momentarily detached (e.g. during a DOM move or tab transition).
      }
      reject(
        new ExtensionRuntimeError('license-not-accepted', `Licence acceptance for "${request.runtimeId}" was cancelled.`, {
          runtimeId: request.runtimeId,
        })
      );
    };
    waiterSignal.addEventListener('abort', onAbort, { once: true });
    active.promise.then(
      (rec) => {
        if (done) return;
        done = true;
        removeWaiter();
        waiterSignal.removeEventListener('abort', onAbort);
        resolve({ record: rec, shared: active });
      },
      (err) => {
        if (done) return;
        done = true;
        removeWaiter();
        waiterSignal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

let activeExtensionSessions = 0;
const activeSessionsByRuntime = new Map<ExtensionRuntimeId, number>();
let sessionSeq = 0;

export function getActiveExtensionSessionCount(): number {
  return activeExtensionSessions;
}

export function getActiveRuntimeSessionCount(runtimeId: ExtensionRuntimeId): number {
  return activeSessionsByRuntime.get(runtimeId) ?? 0;
}

export interface ExtensionSessionHandle {
  readonly sessionId: string;
  readonly runtimeId: ExtensionRuntimeId;
  readonly runtimeVersion: string;
  readonly entry: StagedRuntimeEntry;
  readonly entitlement: EntitlementEvaluationResult;
  readonly licenseAcceptance: ExtensionLicenseAcceptanceRecord | null;
  readonly auditReport: AuditReport;
  readonly effectiveCapabilities: readonly string[];
  dispatch(event: RuntimeInput): Promise<void>;
  subscribe(fn: (event: RuntimeEvent) => void): () => void;
  stop(): Promise<void>;
  exportState(): Promise<StateSnapshot | null>;
  importState(snapshot: StateSnapshot): Promise<void>;
  dispose(): Promise<void>;
}

export interface MountExtensionSessionParams {
  appId: string;
  runtimeUrl: string;
  config: ApplicationRuntimeConfig;
  guestBytes: Uint8Array;
  guestFiles?: ReadonlyMap<string, Uint8Array>;
  /** Optional lazy loader invoked only after preflight checks & byte budget pass. */
  loadGuestFiles?: (maxTotalBytes: number) => ReadonlyMap<string, Uint8Array>;
  permissions: ContainerPermissions;
  requestedCapabilities: readonly string[];
  grantedCapabilities: readonly string[];
  persistStorage: boolean;
  storagePrefix?: string;
  frameEl: HTMLElement;
  viewportEl: HTMLElement;
  hostOptions?: ExtensionHostOptions;
  onStatus?: (status: { phase: 'opening' | 'awaiting-license' | 'starting-frontend' | 'ready'; message: string; percent?: number; detail?: string }) => void;
  onConsole?: (level: 'log' | 'info' | 'warn' | 'error', text: string) => void;
  onError?: (err: Error) => void;
  /** Optional external AbortSignal cancelling an in-flight mount (including pending licence prompts). */
  signal?: AbortSignal;
  /** Optional race guard: returns false if the embedding container already unmounted. */
  isStillOwned?: () => boolean;
}

export async function mountExtensionRuntimeSession(
  params: MountExtensionSessionParams
): Promise<ExtensionSessionHandle> {
  const opts = params.hostOptions ?? {};
  const runtimeId = params.config.id;
  const maxConcurrent = Math.max(1, Math.min(opts.maxConcurrentSessions ?? 8, 32));

  if (!isAllowlistedExtensionRuntime(runtimeId)) {
    throw new ExtensionRuntimeError(
      'unsupported-format',
      `Runtime "${String(runtimeId)}" is not allowlisted.`
    );
  }
  if (params.config.adapterApiVersion !== 1) {
    throw new ExtensionRuntimeError(
      'version-mismatch',
      `Bundle requires adapterApiVersion ${String(params.config.adapterApiVersion)}; host supports v1.`,
      { runtimeId }
    );
  }
  if (activeExtensionSessions >= maxConcurrent) {
    throw new ExtensionRuntimeError(
      'budget',
      `Concurrent extension session budget reached (${activeExtensionSessions}/${maxConcurrent}).`,
      { runtimeId }
    );
  }

  // Reserve the global host concurrency slot synchronously before any `await`.
  // The per-runtime slot is reserved atomically right after `registry.resolve()` so
  // concurrent mounts racing a per-pack cap do not cause a thundering-herd reject of all callers.
  activeExtensionSessions += 1;
  let runtimeSlotReserved = false;
  let slotReleased = false;
  const releaseSlot = (): void => {
    if (!slotReleased) {
      slotReleased = true;
      activeExtensionSessions = Math.max(0, activeExtensionSessions - 1);
      if (runtimeSlotReserved) {
        runtimeSlotReserved = false;
        const nextForRuntime = Math.max(0, (activeSessionsByRuntime.get(runtimeId) ?? 1) - 1);
        if (nextForRuntime === 0) activeSessionsByRuntime.delete(runtimeId);
        else activeSessionsByRuntime.set(runtimeId, nextForRuntime);
      }
    }
  };

  let adapter: RuntimeAdapter | null = null;
  let entry: StagedRuntimeEntry;
  let baseUrl: string;
  const sessionId = `ext-${++sessionSeq}-${Date.now().toString(36)}`;
  const abortController = new AbortController();
  const onExternalAbort = (): void => {
    abortController.abort();
  };
  if (params.signal) {
    if (params.signal.aborted) abortController.abort();
    else params.signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  let disposed = false;
  let cleanupPromise: Promise<void> | null = null;
  let noticeBar: HTMLElement | null = null;
  let unsubAdapter: (() => void) | null = null;
  const externalListeners = new Set<(event: RuntimeEvent) => void>();

  const assertOwned = (stage: string): void => {
    if (disposed || abortController.signal.aborted || (params.isStillOwned && !params.isStillOwned())) {
      throw new ExtensionRuntimeError('lifecycle', `Container unmounted during ${stage}.`, {
        runtimeId,
      });
    }
  };

  const cleanup = (): Promise<void> => {
    if (cleanupPromise) return cleanupPromise;
    disposed = true;
    abortController.abort();
    if (params.signal) {
      params.signal.removeEventListener('abort', onExternalAbort);
    }
    cleanupPromise = (async () => {
      if (unsubAdapter) {
        try {
          unsubAdapter();
        } catch {
          // ignore
        }
        unsubAdapter = null;
      }
      if (adapter) {
        try {
          await withCleanupTimeout(Promise.resolve(adapter.stop()));
        } catch {
          // ignore stop failures during teardown
        }
        try {
          await withCleanupTimeout(Promise.resolve(adapter.dispose()));
        } catch {
          // ensure idempotent cleanup
        }
      }
      if (noticeBar && noticeBar.parentNode) {
        noticeBar.parentNode.removeChild(noticeBar);
        noticeBar = null;
      }
      externalListeners.clear();
      releaseSlot();
    })();
    return cleanupPromise;
  };

  try {
    assertOwned('extension preflight');

    // Fast bounded signature check before downloading or booting any runtime WASM.
    const preCheck = inspectGuestBinaryFormat(params.guestBytes, params.config.entry);
    if (preCheck.encrypted) {
      throw new ExtensionRuntimeError('unsupported-format', preCheck.summary, { runtimeId });
    }
    if (preCheck.detected && preCheck.runtimeId && preCheck.runtimeId !== runtimeId) {
      throw new ExtensionRuntimeError(
        'unsupported-format',
        `Guest entry "${params.config.entry}" matches ${preCheck.runtimeId} (${preCheck.format}), not declared runtime ${runtimeId}.`,
        { runtimeId }
      );
    }

    const registry =
      opts.registry ??
      new ExtensionRuntimeRegistry({
        runtimeUrl: params.runtimeUrl,
        catalogueUrl: opts.catalogueUrl,
        allowedOrigin: opts.allowedOrigin,
      });

    // 1. Resolve verified same-origin pack metadata (single resolve reused for adapter load)
    params.onStatus?.({
      phase: 'opening',
      message: `Resolving ${runtimeId} runtime…`,
      percent: 15,
      detail: runtimeId,
    });
    const resolved = await registry.resolve(runtimeId, params.config.runtimeVersion);
    entry = resolved.entry;
    baseUrl = resolved.baseUrl;
    assertOwned('extension resolve');

    // Enforce optional per-pack runtimeVersion exact pin if declared by the bundle.
    if (params.config.runtimeVersion && params.config.runtimeVersion !== entry.version) {
      throw new ExtensionRuntimeError(
        'version-mismatch',
        `Bundle requests ${runtimeId} version "${params.config.runtimeVersion}", but host provides "${entry.version}".`,
        { runtimeId }
      );
    }

    // Atomically check and reserve the per-runtime slot against the pack's own
    // `resourceDefaults.maxConcurrentSessions` (global cap is enforced above).
    const packMax = entry.resourceDefaults?.maxConcurrentSessions;
    const currentRuntimeCount = activeSessionsByRuntime.get(runtimeId) ?? 0;
    if (typeof packMax === 'number' && Number.isFinite(packMax) && packMax >= 1) {
      const effectiveMax = Math.min(maxConcurrent, Math.floor(packMax));
      if (currentRuntimeCount >= effectiveMax) {
        throw new ExtensionRuntimeError(
          'budget',
          `Concurrent extension session budget reached for ${runtimeId} (${currentRuntimeCount}/${effectiveMax}).`,
          { runtimeId }
        );
      }
    }
    activeSessionsByRuntime.set(runtimeId, currentRuntimeCount + 1);
    runtimeSlotReserved = true;

    // 2. Experimental runtime guard (`zipp-ios` requires explicit opt-in)
    let experimentalAllowed = opts.allowExperimental === true;
    if (entry.experimental && opts.allowExperimental === undefined && opts.onRequestExperimental) {
      assertOwned('experimental runtime confirmation');
      const answer = await raceWithAbort(
        opts.onRequestExperimental(runtimeId, abortController.signal),
        abortController.signal, runtimeId, 'experimental runtime confirmation'
      );
      assertOwned('experimental runtime confirmation');
      experimentalAllowed = answer === true;
    }
    if (entry.experimental && !experimentalAllowed) {
      throw new ExtensionRuntimeError(
        'experimental-required',
        opts.onRequestExperimental && opts.allowExperimental === undefined
          ? 'The experimental runtime was declined. Reopen the app to choose again.'
          : entry.experimentalNotice ||
            `Runtime "${runtimeId}" is experimental and requires explicit allowExperimental: true opt-in.`,
        { runtimeId }
      );
    }

    // 3. Evaluate LicenseRef-ZIPP-Runtime-Proprietary policy & optional signed entitlement token
    const hostKind = opts.hostKind ?? 'softn';
    const usageMode = opts.usageMode ?? 'personal-noncommercial';
    const currentHost =
      opts.hostname ??
      (typeof globalThis.location !== 'undefined' ? globalThis.location.hostname : '');
    // Merge manifest-declared optionalModules with binary-sniffed modules (e.g. Classic VB6 PE)
    // so omitting `optionalModules: ["vb6"]` from manifest.json cannot bypass entitlement claims.
    const mergedOptionalModules = Array.from(
      new Set([...(params.config.optionalModules ?? []), ...(preCheck.optionalModules ?? [])])
    );
    const entitlement = await evaluateExtensionEntitlement({
      runtimeId,
      hostKind,
      usageMode,
      hostname: currentHost,
      optionalModules: mergedOptionalModules.length > 0 ? mergedOptionalModules : undefined,
      token: opts.entitlementToken,
      trustedKeys: opts.trustedEntitlementKeys ?? DEFAULT_TRUSTED_ENTITLEMENT_KEYS,
      revokedKeyIds: opts.revokedKeyIds,
      offline: opts.offline,
      licensing: entry.licensing ?? DEFAULT_EXTENSION_LICENSING,
      experimental: entry.experimental,
      licenseVersion: entry.licenseVersion,
      expectedIssuer: opts.expectedIssuer,
    });
    try {
      opts.onEntitlementResult?.(entitlement);
    } catch {
      // isolate host listener errors
    }
    assertOwned('extension entitlement check');

    if (!entitlement.allowed) {
      throw new ExtensionRuntimeError('entitlement', entitlement.reason, {
        runtimeId,
        detail: entitlement,
      });
    }

    // 3b. Enforce recorded acceptance of the exact proprietary licence version & SHA-256 BEFORE loading any runtime module/WASM
    let licenseAcceptance: ExtensionLicenseAcceptanceRecord | null = null;
    if (opts.requireLicenseAcceptance === true && opts.preAcceptedLicense !== true) {
      const store = opts.licenseAcceptanceStore ?? createLocalStorageLicenseAcceptanceStore();
      const expectedVersion = entry.licenseVersion || PROPRIETARY_EXTENSION_LICENSE_VERSION;
      const expectedSha = entry.licenseSha256 ? entry.licenseSha256.toLowerCase() : null;
      const existing = await store.get(runtimeId);
      assertOwned('extension licence lookup');

      if (
        isExtensionLicenseAccepted(existing, {
          runtimeId,
          licenseVersion: expectedVersion,
          licenseSha256: expectedSha,
          hostKind,
          usageMode,
        })
      ) {
        licenseAcceptance = existing;
      } else {
        let localLicenseUrl: string | undefined;
        try {
          const licRel =
            typeof entry.licensePath === 'string' && entry.licensePath.startsWith(entry.basePath)
              ? entry.licensePath.slice(entry.basePath.length)
              : 'LICENSE.txt';
          localLicenseUrl = new URL(licRel || 'LICENSE.txt', baseUrl).href;
        } catch {
          localLicenseUrl = undefined;
        }
        const promptRequest: ExtensionLicensePromptRequest = {
          runtimeId,
          displayName: entry.displayName,
          runtimeVersion: entry.version,
          optionalModules: entry.optionalModules,
          experimental: entry.experimental,
          hostKind,
          usageMode,
          license: PROPRIETARY_EXTENSION_LICENSE_ID,
          licenseVersion: expectedVersion,
          licenseSha256: expectedSha,
          licensing: { ...DEFAULT_EXTENSION_LICENSING, ...(entry.licensing ?? {}), sourceAvailable: false },
          localLicenseUrl,
          signal: abortController.signal,
        };

        params.onStatus?.({
          phase: 'awaiting-license',
          message: `Waiting for ${entry.displayName || runtimeId} licence acceptance…`,
          percent: 35,
          detail: `${PROPRIETARY_EXTENSION_LICENSE_ID} v${expectedVersion}`,
        });
        let accepted: ExtensionLicenseAcceptanceRecord | null = null;
        if (opts.onRequestLicenseAcceptance) {
          const response = await new Promise<ExtensionLicenseAcceptanceRecord | boolean | null>(
            (resolve, reject) => {
              if (abortController.signal.aborted) {
                reject(
                  new ExtensionRuntimeError(
                    'license-not-accepted',
                    `Licence acceptance for "${runtimeId}" was cancelled.`,
                    { runtimeId }
                  )
                );
                return;
              }
              let settled = false;
              const onAbort = (): void => {
                if (settled) return;
                settled = true;
                reject(
                  new ExtensionRuntimeError(
                    'license-not-accepted',
                    `Licence acceptance for "${runtimeId}" was cancelled.`,
                    { runtimeId }
                  )
                );
              };
              abortController.signal.addEventListener('abort', onAbort, { once: true });
              Promise.resolve()
                .then(() => opts.onRequestLicenseAcceptance!(promptRequest))
                .then(
                  (val) => {
                    if (settled) return;
                    settled = true;
                    abortController.signal.removeEventListener('abort', onAbort);
                    resolve(val);
                  },
                  (err) => {
                    if (settled) return;
                    settled = true;
                    abortController.signal.removeEventListener('abort', onAbort);
                    reject(err);
                  }
                );
            }
          );
          assertOwned('extension licence callback');
          if (response === true) {
            accepted = createExtensionLicenseAcceptanceRecord({
              runtimeId,
              runtimeVersion: entry.version,
              hostKind,
              licenseVersion: expectedVersion,
              licenseSha256: expectedSha,
              usageMode,
            });
          } else if (
            isExtensionLicenseAccepted(response, {
              runtimeId,
              licenseVersion: expectedVersion,
              licenseSha256: expectedSha,
              hostKind,
              usageMode,
            })
          ) {
            accepted = response;
          }
          if (!accepted) {
            throw new ExtensionRuntimeError(
              'license-not-accepted',
              `Proprietary runtime licence (${PROPRIETARY_EXTENSION_LICENSE_ID} v${expectedVersion}) was not accepted for "${runtimeId}".`,
              { runtimeId }
            );
          }
          await store.set(accepted);
          licenseAcceptance = accepted;
          try {
            opts.onLicenseAccepted?.(accepted);
          } catch {
            // isolate host listener errors
          }
        } else {
          const doc = params.frameEl.ownerDocument;
          if (!doc) {
            throw new ExtensionRuntimeError(
              'license-not-accepted',
              `Licence acceptance (${PROPRIETARY_EXTENSION_LICENSE_ID} v${expectedVersion}) is required for "${runtimeId}" and no interactive document or onRequestLicenseAcceptance handler was provided.`,
              { runtimeId }
            );
          }
          const promptKey = `${runtimeId}@${expectedVersion}:${expectedSha ?? ''}:${hostKind}:${usageMode}`;
          const { record, shared } = await coalesceDocumentLicensePrompt(
            doc,
            params.frameEl,
            promptKey,
            promptRequest,
            abortController.signal
          );
          assertOwned('extension licence prompt');
          // Persist once per distinct resolved store (custom store or default localStorage)
          // and notify each surviving waiter's callback (skipping aborted leaders).
          if (opts.licenseAcceptanceStore) {
            if (!shared.persistedStores.has(opts.licenseAcceptanceStore)) {
              shared.persistedStores.add(opts.licenseAcceptanceStore);
              await opts.licenseAcceptanceStore.set(record);
            }
          } else if (!shared.persistedDefaultStorage) {
            shared.persistedDefaultStorage = true;
            await store.set(record);
          }
          licenseAcceptance = record;
          try {
            opts.onLicenseAccepted?.(record);
          } catch {
            // isolate host listener errors
          }
        }
      }
    }

    // 4. Compute strict default-deny capability intersection (entitlement NEVER increases capability!)
    const effectiveCapabilities = computeEffectiveCapabilities({
      requested: params.requestedCapabilities,
      runtimeSupported: entry.capabilities?.supported ?? [],
      hostAllowed: opts.hostAllowedCapabilities,
      userGranted: params.grantedCapabilities,
    });

    // 5. Create strictly scoped RuntimeContext first so maxGuestPackageBytes can be enforced before loading files/adapter
    const ctx = createScopedRuntimeContext({
      target: params.viewportEl,
      baseUrl,
      sessionId,
      appId: params.appId,
      hostKind,
      entry,
      effectiveCapabilities,
      permissions: params.permissions,
      persistStorage: params.persistStorage,
      storagePrefix: params.storagePrefix,
      tenantId: opts.tenantId,
      userId: opts.userId,
      signal: abortController.signal,
      allowExperimental: experimentalAllowed,
      display: params.config.display,
      limitOverrides: opts.resourceLimits,
      onLog: (level, message) => {
        params.onConsole?.(level, `[${runtimeId}] ${message}`);
      },
    });

    if (params.guestBytes.byteLength > ctx.limits.maxGuestPackageBytes) {
      throw new ExtensionRuntimeError(
        'budget',
        `Guest entry "${params.config.entry}" (${params.guestBytes.byteLength} bytes) exceeds maxGuestPackageBytes (${ctx.limits.maxGuestPackageBytes}).`,
        { runtimeId }
      );
    }

    const guestFiles = params.guestFiles ?? params.loadGuestFiles?.(ctx.limits.maxGuestPackageBytes);
    if (guestFiles) {
      let totalBytes = guestFiles.has(params.config.entry) ? 0 : params.guestBytes.byteLength;
      for (const fileBytes of guestFiles.values()) {
        totalBytes += fileBytes.byteLength;
        if (totalBytes > ctx.limits.maxGuestPackageBytes) {
          throw new ExtensionRuntimeError(
            'budget',
            `Guest package exceeds maxGuestPackageBytes (${ctx.limits.maxGuestPackageBytes}).`,
            { runtimeId }
          );
        }
      }
    }

    // 6. Lazily load same-origin verified adapter module from the single resolved record
    params.onStatus?.({
      phase: 'starting-frontend',
      message: `Starting ${entry.displayName || runtimeId} v${entry.version}…`,
      percent: 65,
      detail: `${runtimeId}@${entry.version}`,
    });
    const loaded = registry.loadAdapterFromResolved
      ? await registry.loadAdapterFromResolved(resolved)
      : await registry.loadAdapter(runtimeId);
    const activeAdapter: RuntimeAdapter = loaded.adapter;
    adapter = activeAdapter;
    assertOwned('extension adapter load');

    // 7. Display licensing & experimental notice bar in the container frame (pure DOM, zero innerHTML)
    const doc = params.frameEl.ownerDocument;
    if (opts.showLicenseNotice !== false && doc) {
      noticeBar = renderExtensionLicenseBar(doc, {
        runtimeId,
        version: entry.version,
        licenseVersion: entry.licenseVersion,
        mode: entitlement.mode,
        notice: entitlement.notice,
        experimental: entry.experimental,
        commercialEvaluationDays: entry.licensing?.commercialEvaluationDays,
        compact: Boolean(opts.compactLicenseNotice),
        licensingUrl:
          entry.licensing?.commercialLicensingUrl ||
          DEFAULT_EXTENSION_LICENSING.commercialLicensingUrl,
      });
      params.frameEl.insertBefore(noticeBar, params.frameEl.firstChild);
    }

    const emitExternal = (event: RuntimeEvent): void => {
      if (disposed) return;
      try {
        opts.onExtensionEvent?.(event);
      } catch {
        // isolate host callback errors so listeners and onError still run
      }
      for (const fn of externalListeners) {
        try {
          fn(event);
        } catch {
          // isolate subscriber errors
        }
      }
    };

    unsubAdapter = activeAdapter.subscribe((event) => {
      if (disposed) return;
      emitExternal(event);
      if (event.type === 'error' && params.onError) {
        const msg =
          event.detail && typeof event.detail === 'object' && 'message' in event.detail
            ? String((event.detail as { message: unknown }).message)
            : String(event.detail ?? 'Extension runtime error');
        try {
          params.onError(new ExtensionRuntimeError('crash', msg, { runtimeId, detail: event.detail }));
        } catch {
          // isolate host callback errors
        }
      }
    });

    // 8. Mount adapter
    await raceWithAbort(activeAdapter.mount(ctx), abortController.signal, runtimeId, 'extension mount');
    assertOwned('extension mount');

    // 9. Bounded guest package audit
    const pkg: GuestPackage = {
      entry: params.config.entry,
      name: params.config.entry.split('/').pop() || params.config.entry,
      bytes: params.guestBytes,
      format: params.config.format ?? preCheck.format ?? undefined,
      files: guestFiles,
      optionalModules: mergedOptionalModules.length > 0 ? mergedOptionalModules : undefined,
      args: params.config.args,
      display: params.config.display,
      requestedCapabilities: [...params.requestedCapabilities],
    };

    const auditReport = await raceWithAbort(activeAdapter.audit(pkg), abortController.signal, runtimeId, 'extension audit');
    try {
      opts.onExtensionAudit?.(auditReport);
    } catch {
      // isolate host callback errors
    }
    assertOwned('extension audit');

    if (
      opts.rejectBlocked !== false &&
      (auditReport.status === 'blocked' || auditReport.status === 'unsupported')
    ) {
      throw new ExtensionRuntimeError(
        auditReport.status === 'blocked' ? 'permission' : 'unsupported-format',
        `${runtimeId} audit ${auditReport.status}: ${auditReport.summary}`,
        { runtimeId, detail: auditReport }
      );
    }

    // 10. Optional initial state restore (before start)
    if (opts.initialState && typeof activeAdapter.importState === 'function') {
      await raceWithAbort(
        activeAdapter.importState(opts.initialState),
        abortController.signal,
        runtimeId,
        'extension state import'
      );
      assertOwned('extension state import');
    }

    // 11. Load & Start
    await raceWithAbort(activeAdapter.load(pkg), abortController.signal, runtimeId, 'extension load');
    assertOwned('extension load');
    await raceWithAbort(activeAdapter.start(), abortController.signal, runtimeId, 'extension start');
    assertOwned('extension start');
    return {
      sessionId,
      runtimeId,
      runtimeVersion: entry.version,
      entry,
      entitlement,
      licenseAcceptance,
      auditReport,
      effectiveCapabilities,
      async dispatch(event: RuntimeInput): Promise<void> {
        if (disposed) {
          throw new ExtensionRuntimeError('lifecycle', 'Extension session is disposed.', { runtimeId });
        }
        await activeAdapter.dispatch(event);
      },
      subscribe(fn: (event: RuntimeEvent) => void): () => void {
        if (disposed) return () => undefined;
        externalListeners.add(fn);
        return () => {
          externalListeners.delete(fn);
        };
      },
      async stop(): Promise<void> {
        if (disposed) return;
        await activeAdapter.stop();
      },
      async exportState(): Promise<StateSnapshot | null> {
        if (disposed || typeof activeAdapter.exportState !== 'function') return null;
        return activeAdapter.exportState();
      },
      async importState(snapshot: StateSnapshot): Promise<void> {
        if (disposed) {
          throw new ExtensionRuntimeError('lifecycle', 'Extension session is disposed.', { runtimeId });
        }
        if (typeof activeAdapter.importState !== 'function') {
          throw new ExtensionRuntimeError(
            'unsupported-format',
            `Runtime "${runtimeId}" does not support state snapshot import.`,
            { runtimeId }
          );
        }
        await activeAdapter.importState(snapshot);
      },
      dispose: cleanup,
    };
  } catch (err) {
    await cleanup();
    throw err;
  }
}
