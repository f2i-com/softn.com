/**
 * Bridge connecting classic SoftN `.ui` apps (`SoftNRenderer` / `SoftNWithXDB`)
 * to an embedded sandboxed container backend (`manifest.backend` + `manifest.databases` SQLite)
 * via `@softn/container`'s `LocalBackendTransport`.
 *
 * This decouples frontend format from backend runtime: a `.ui` app can declare
 * `manifest.backend` (PHP, JS, TS, Rust, or Python) and `manifest.databases` (SQLite)
 * and call `softn.net.fetch('/api/...')` or `fetch('/api/...')` in SoftN Web,
 * Studio Preview, and Builder Preview, while external `https://...` calls continue
 * through `permission.json` + `AppNetwork.fetch`.
 */

import type { NetFetchHandler, NetFetchResult } from '@softn/core';
import type {
  BackendConfig,
  DatabaseConfig,
  LocalBackendTransport,
} from '@softn/container/backend';
import type { SqlitePersistenceStatus } from '@softn/container';
import { backendRoutes, isBackendPath } from './backendRoutes';
import { hostedContainerOptions } from './containerHost';
import type { DatabaseAccess } from './DatabaseNotice';

export interface UiBackendManifest {
  backend?: BackendConfig;
  databases?: DatabaseConfig[];
}

export interface UiBackendBridgeOptions {
  appId: string;
  manifest: Record<string, unknown> | null | undefined;
  textFiles?: Record<string, string>;
  binaryFiles?: Record<string, Uint8Array>;
  /**
   * Optional raw `.softn` ZIP archive bytes (populates text & binary files lazily when the backend starts).
   * A function is asked for them then: for an app changed since it was opened, whose bundle has to be written first.
   */
  bundleBytes?: Uint8Array | (() => Promise<Uint8Array>);
  /** Persist SQLite state in IndexedDB across reloads (true in SoftN Web, false in editor previews). */
  persistStorage?: boolean;
  /** Optional explicit container storage prefix (aligned with host origin storage cleanup). */
  storagePrefix?: string;
  /** Optional gate that returns true while consent is still pending (blocks backend startup/requests). */
  isConsentPending?: () => boolean;
  /** Optional runtime base URL override; defaults to `hostedContainerOptions().runtimeUrl`. */
  runtimeUrl?: string;
  /** Worker vs inline isolation; defaults to `'worker'` in browsers. */
  isolation?: 'worker' | 'inline';
  onConsole?: (level: 'log' | 'info' | 'warn' | 'error', text: string) => void;
  /** How each save of its databases ends, of the backend that runs now. */
  onPersistenceChange?: (status: SqlitePersistenceStatus) => void;
  /** Its databases, once the backend has started; null when it is stopped. */
  onDatabases?: (databases: DatabaseAccess | null) => void;
  /** The backend did not start, and why: a database it could not change to this version's layout, say. The app itself runs on. */
  onStartFailed?: (why: string) => void;
}

export interface UiBackendBridge {
  netFetchHandler: NetFetchHandler;
  activate(): void;
  dispose(): void;
}

/**
 * True when `manifest` declares an embedded sandboxed container backend (`manifest.backend`).
 */
export function hasEmbeddedBackend(manifest: Record<string, unknown> | null | undefined): boolean {
  if (!manifest || typeof manifest !== 'object') return false;
  const backend = manifest.backend as Record<string, unknown> | undefined;
  return Boolean(
    backend &&
      typeof backend === 'object' &&
      !Array.isArray(backend) &&
      typeof backend.runtime === 'string' &&
      backend.runtime.trim().length > 0 &&
      typeof backend.entry === 'string' &&
      backend.entry.trim().length > 0
  );
}

function extractBackendConfig(manifest: Record<string, unknown> | null | undefined): {
  backend: BackendConfig;
  databases: DatabaseConfig[];
} | null {
  if (!hasEmbeddedBackend(manifest)) return null;
  const backend = manifest!.backend as BackendConfig;
  const databases = Array.isArray(manifest!.databases)
    ? (manifest!.databases as DatabaseConfig[])
    : [];
  return { backend, databases };
}

const BLOCKED_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function normalizeHeaders(raw: unknown): Record<string, string> {
  const out: Record<string, string> = Object.create(null);
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (BLOCKED_OBJECT_KEYS.has(k.toLowerCase())) continue;
    if (v !== undefined && v !== null) {
      out[k] = String(v);
    }
  }
  return out;
}

function hasHeader(headers: Record<string, string>, lowerName: string): boolean {
  return Object.keys(headers).some((k) => k.toLowerCase() === lowerName);
}

/**
 * Create a lazy `NetFetchHandler` bridge for a `.ui` bundle that declares `manifest.backend`.
 * Returns `null` if the manifest does not declare an embedded sandboxed backend.
 */
export function createUiBackendBridge(options: UiBackendBridgeOptions): UiBackendBridge | null {
  const extracted = extractBackendConfig(options.manifest);
  if (!extracted) return null;

  const { backend, databases } = extracted;
  let disposed = false;
  let generation = 0;
  let transportPromise: Promise<{
    transport: LocalBackendTransport;
    match: typeof import('@softn/container/backend').matchBackendTarget;
    routing: ReturnType<typeof import('@softn/container/backend').buildBackendRoutingConfig>;
    statusTextFor: typeof import('@softn/container/backend').statusTextFor;
  }> | null = null;
  let liveTransport: LocalBackendTransport | null = null;

  // Quick pre-check before starting the backend worker so unrelated external HTTPS calls
  // (like `https://api.github.com/...`) don't boot the PHP/JS/SQLite worker unnecessarily.
  const routes = backendRoutes(backend);
  const interceptOrigins = new Set(
    (Array.isArray(backend.interceptOrigins) ? backend.interceptOrigins : [])
      .filter((o): o is string => typeof o === 'string')
      .map((o) => {
        try {
          return new URL(o.trim()).origin.toLowerCase();
        } catch {
          return '';
        }
      })
      .filter(Boolean)
  );

  function looksLikeBackendUrl(rawUrl: string): boolean {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) return false;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) || trimmed.startsWith('//')) {
      try {
        const baseProto = typeof location !== 'undefined' && location.protocol ? location.protocol : 'https:';
        const parsed = trimmed.startsWith('//') ? new URL(`${baseProto}${trimmed}`) : new URL(trimmed);
        return interceptOrigins.has(parsed.origin.toLowerCase());
      } catch {
        return false;
      }
    }
    return isBackendPath(routes, trimmed);
  }

  async function ensureTransport() {
    if (transportPromise) return transportPromise;
    const gen = generation;
    const starting = (async () => {
      const container = await import('@softn/container/backend');
      const routing = container.buildBackendRoutingConfig(backend);
      const hosted = hostedContainerOptions();
      const runtimeUrl = options.runtimeUrl ?? hosted.runtimeUrl;
      const cleanId = encodeURIComponent(options.appId || 'ui_app');
      const textFiles: Record<string, string> = Object.create(null);
      const binaryFiles: Record<string, Uint8Array> = Object.create(null);
      const bundleBytes = typeof options.bundleBytes === 'function' ? await options.bundleBytes() : options.bundleBytes;
      if (bundleBytes && bundleBytes.byteLength > 0) {
        const archive = await container.ContainerArchive.open(bundleBytes);
        try {
          const exported = archive.exportBackendVfs();
          for (const [k, v] of Object.entries(exported.textFiles)) {
            if (!BLOCKED_OBJECT_KEYS.has(k)) textFiles[k] = v;
          }
          for (const [k, v] of Object.entries(exported.binaryFiles)) {
            if (!BLOCKED_OBJECT_KEYS.has(k)) binaryFiles[k] = v;
          }
        } finally {
          archive.dispose();
        }
      }
      if (options.textFiles) {
        for (const [k, v] of Object.entries(options.textFiles)) {
          if (!BLOCKED_OBJECT_KEYS.has(k)) textFiles[k] = v;
        }
      }
      if (options.binaryFiles) {
        for (const [k, v] of Object.entries(options.binaryFiles)) {
          if (!BLOCKED_OBJECT_KEYS.has(k)) binaryFiles[k] = v;
        }
      }
      const backendTier =
        backend.runtime === 'rust'
          ? 'rust'
          : backend.runtime === 'php'
            ? 'php'
            : backend.runtime === 'typescript'
              ? 'typescript'
              : backend.runtime === 'python'
                ? 'python'
                : 'javascript';
      const suppliedEngine = hosted.engineWasm?.[backendTier];
      const resolvedEngine = typeof suppliedEngine === 'function' ? await suppliedEngine() : suppliedEngine;
      const engineModule =
        resolvedEngine instanceof WebAssembly.Module || typeof resolvedEngine === 'string'
          ? resolvedEngine
          : resolvedEngine instanceof ArrayBuffer
            ? new Uint8Array(resolvedEngine)
            : resolvedEngine
              ? new Uint8Array(resolvedEngine.buffer, resolvedEngine.byteOffset, resolvedEngine.byteLength)
              : undefined;
      const transport = new container.LocalBackendTransport({
        appId: options.appId,
        storagePrefix: options.storagePrefix ?? `softn-ui-backend:${cleanId}:`,
        persistStorage: options.persistStorage ?? false,
        backend,
        databases,
        textFiles,
        binaryFiles,
        runtimeUrl,
        ...(hosted.backendWorkerUrl ? { workerUrl: hosted.backendWorkerUrl } : {}),
        isolation: options.isolation ?? 'worker',
        engineModule,
        onConsole: options.onConsole,
        onPersistenceChange: (status) => {
          if (!disposed && gen === generation) options.onPersistenceChange?.(status);
        },
      });
      if (disposed || gen !== generation) {
        transport.dispose();
        throw new Error('Backend bridge was disposed while starting.');
      }
      liveTransport = transport;
      try {
        await transport.ready;
      } catch (error) {
        // A backend that did not start is let go. Kept, its worker stayed up,
        // and the next request started another beside it: one more for every
        // request the app made after its backend failed.
        transport.dispose();
        if (liveTransport === transport) liveTransport = null;
        throw error;
      }
      if (disposed || gen !== generation) {
        transport.dispose();
        if (liveTransport === transport) liveTransport = null;
        throw new Error('Backend bridge was disposed while starting.');
      }
      options.onDatabases?.({
        flush: () => transport.flushAndAck(),
        saveAll: () => transport.saveAll(),
        export: (dbKey) => transport.exportDatabase(dbKey),
        versions: transport.databaseVersions,
        diagnostics: container.containerDiagnostics({ pageEngine: null, backend: backend.runtime }, transport),
      });
      return {
        transport,
        match: container.matchBackendTarget,
        routing,
        statusTextFor: container.statusTextFor,
      };
    })();
    transportPromise = starting;
    // Only this start is forgotten when it fails. A start the bridge was
    // disposed during fails after a newer one has begun, and forgetting that
    // one started a third: two backends ran, and the second was never stopped.
    starting.catch((error) => {
      if (transportPromise === starting) transportPromise = null;
      if (!disposed && gen === generation) options.onStartFailed?.(error instanceof Error ? error.message : String(error));
    });
    return starting;
  }

  const netFetchHandler: NetFetchHandler = async (
    url: string,
    reqOptions: Record<string, unknown>
  ): Promise<NetFetchResult | null> => {
    if (disposed || !looksLikeBackendUrl(url)) return null;
    if (options.isConsentPending?.()) {
      return {
        ok: false,
        status: 403,
        statusText: 'Forbidden',
        headers: { 'content-type': 'text/plain; charset=utf-8' },
        body: 'Embedded backend access is withheld until permissions are approved.',
      };
    }

    const { transport, match, routing, statusTextFor } = await ensureTransport();
    const method = typeof reqOptions.method === 'string' && reqOptions.method.trim()
      ? reqOptions.method.trim().toUpperCase()
      : 'GET';

    const target = match(url, routing, { method });
    if (!target) return null;

    const headers = normalizeHeaders(reqOptions.headers);
    let body: string | Uint8Array | undefined;
    if (reqOptions.body !== undefined && reqOptions.body !== null) {
      if (typeof reqOptions.body === 'string' || reqOptions.body instanceof Uint8Array) {
        body = reqOptions.body;
      } else {
        body = JSON.stringify(reqOptions.body);
        if (!hasHeader(headers, 'content-type')) {
          headers['content-type'] = 'application/json';
        }
      }
    }

    const resp = await transport.fetch({
      method,
      path: target.path,
      query: target.query,
      headers,
      body,
      url,
    });

    const respHeaders: Record<string, string> = Object.create(null);
    for (const [k, v] of resp.headers) {
      const lower = k.toLowerCase();
      if (BLOCKED_OBJECT_KEYS.has(lower) || lower === 'set-cookie' || lower === 'set-cookie2') continue;
      respHeaders[lower] = respHeaders[lower] ? `${respHeaders[lower]}, ${v}` : v;
    }

    const textBody = new TextDecoder().decode(resp.body);
    return {
      ok: resp.status >= 200 && resp.status < 300,
      status: resp.status,
      statusText: resp.statusText ?? statusTextFor(resp.status),
      headers: respHeaders,
      body: textBody,
    };
  };

  return {
    netFetchHandler,
    activate() {
      disposed = false;
    },
    dispose() {
      disposed = true;
      generation++;
      if (liveTransport) options.onDatabases?.(null);
      liveTransport?.dispose();
      liveTransport = null;
      transportPromise = null;
    },
  };
}
