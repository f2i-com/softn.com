/**
 * Lazy same-origin registry for verified ZIPP Runtime Extension packs.
 *
 * Normal `web` and `legacy-ui` containers NEVER construct or query this
 * registry, so standard app startup triggers zero extension network requests.
 * Guest archives may NEVER supply arbitrary module URLs; only allowlisted
 * runtime IDs from the trusted same-origin `extensions/catalogue.json` (or
 * explicit host-registered adapter factories) are accepted.
 */

import { sha256Hex } from '@softn/bundle-format';
import { isAllowlistedExtensionRuntime } from './licensing';
import { verifiedSiteUpdates } from './site-updates';
import { startModuleWorker } from '../worker-start';
import {
  ExtensionRuntimeError,
  PROPRIETARY_EXTENSION_LICENSE_ID,
  type ExtensionCatalogue,
  type ExtensionRuntimeId,
  type RuntimeAdapter,
  type RuntimeAdapterFactory,
  type StagedRuntimeEntry,
} from './types';

const SAFE_REL_MODULE_RE =
  /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))(?!.*\\)(?!.*:)[A-Za-z0-9_./-]+\.m?js$/;
const SAFE_REL_DIR_RE =
  /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))(?!.*\\)(?!.*:)[A-Za-z0-9_./-]+\/$/;
const SAFE_REL_TEXT_RE =
  /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))(?!.*\\)(?!.*:)[A-Za-z0-9_./-]+\.(?:txt|md|json)$/i;

const HEX64_RE = /^[0-9a-f]{64}$/i;
const MAX_CATALOGUE_BYTES = 1024 * 1024;

function isAllowedAssetProtocol(url: URL): boolean {
  return url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'tauri:';
}

function resolveUrlOrigin(url: URL): string | null {
  if (!isAllowedAssetProtocol(url)) return null;
  if (url.origin && url.origin !== 'null') return url.origin;
  // Some URL parsers return `'null'` for custom schemes such as `tauri://localhost`.
  if (url.protocol === 'tauri:' && url.host) {
    return `tauri://${url.host.toLowerCase()}`;
  }
  return null;
}

function resolveTrustedOrigin(explicitOrigin?: string): string | null {
  if (explicitOrigin) {
    try {
      return resolveUrlOrigin(new URL(explicitOrigin));
    } catch {
      return null;
    }
  }
  if (typeof globalThis.location !== 'undefined') {
    const rawHref = globalThis.location?.origin && globalThis.location.origin !== 'null'
      ? globalThis.location.origin
      : globalThis.location?.href;
    if (rawHref && rawHref !== 'null' && rawHref !== 'about:blank') {
      try {
        return resolveUrlOrigin(new URL(rawHref));
      } catch {
        return null;
      }
    }
  }
  return null;
}

function assertSameOrigin(url: URL, explicitOrigin?: string): void {
  if (!isAllowedAssetProtocol(url)) {
    throw new ExtensionRuntimeError(
      'integrity',
      `Refusing runtime extension asset with disallowed protocol "${url.protocol}" (${url.href}).`
    );
  }
  const expected = resolveTrustedOrigin(explicitOrigin);
  if (!expected) {
    throw new ExtensionRuntimeError(
      'integrity',
      `Refusing runtime extension asset "${url.href}" without a verifiable same-origin host (pass allowedOrigin explicitly in opaque-origin/non-browser hosts).`
    );
  }
  const actual = resolveUrlOrigin(url);
  if (!actual || actual !== expected) {
    throw new ExtensionRuntimeError(
      'integrity',
      `Refusing cross-origin runtime extension asset "${url.href}" (expected origin ${expected}).`
    );
  }
}

export interface ExtensionRuntimeRegistryOptions {
  /** Base runtime URL ending in `/` (e.g. `"/runtime/"` or `"/assets/container-runtime/<digest>/"`). */
  runtimeUrl?: string;
  /** Optional explicit same-origin URL for `catalogue.json`. */
  catalogueUrl?: string;
  /** Explicit trusted `http(s)` origin required when running inside opaque-origin frames or Node/SSR. */
  allowedOrigin?: string;
  /** Optional preloaded catalogue object (avoids network fetch). */
  catalogue?: ExtensionCatalogue;
  /** Optional custom `fetch` implementation for tests/hosts. */
  fetch?: typeof globalThis.fetch;
  /** Optional custom dynamic module importer for tests. */
  importModule?: (url: string) => Promise<Record<string, unknown>>;
}

export class ExtensionRuntimeRegistry {
  private readonly runtimeBaseUrl: string;
  private readonly catalogueUrl: string;
  private readonly allowedOrigin?: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly importModule: (url: string) => Promise<Record<string, unknown>>;
  private readonly registeredPacks = new Map<
    ExtensionRuntimeId,
    { entry: StagedRuntimeEntry; baseUrl: string }
  >();
  private readonly registeredFactories = new Map<ExtensionRuntimeId, RuntimeAdapterFactory>();
  private cataloguePromise: Promise<ExtensionCatalogue | null> | null = null;

  constructor(options: ExtensionRuntimeRegistryOptions = {}) {
    this.allowedOrigin = options.allowedOrigin;
    const fallbackOrigin =
      resolveTrustedOrigin(options.allowedOrigin) ??
      (typeof globalThis.location !== 'undefined' &&
      globalThis.location?.href &&
      globalThis.location.href !== 'about:blank' &&
      /^(?:https?|tauri):\/\//i.test(globalThis.location.href)
        ? globalThis.location.href
        : 'https://softn.local/');
    const rawRuntime = options.runtimeUrl || '/runtime/';
    const normalizedRuntime = rawRuntime.endsWith('/') ? rawRuntime : `${rawRuntime}/`;
    this.runtimeBaseUrl = new URL(normalizedRuntime, fallbackOrigin).href;
    this.catalogueUrl = options.catalogueUrl
      ? new URL(options.catalogueUrl, fallbackOrigin).href
      : new URL('extensions/catalogue.json', this.runtimeBaseUrl).href;
    this.fetchImpl = options.fetch
      ? (input, init) => options.fetch!(input, init)
      : typeof globalThis.fetch === 'function'
        ? (input, init) => globalThis.fetch(input, init)
        : (undefined as unknown as typeof globalThis.fetch);
    this.importModule =
      options.importModule ??
      ((url: string) => import(/* @vite-ignore */ url) as Promise<Record<string, unknown>>);

    if (options.catalogue) {
      this.cataloguePromise = Promise.resolve(this.validateCatalogue(options.catalogue));
    }
  }

  /** Programmatically register a verified runtime pack entry (host/admin API only). */
  registerPack(entry: StagedRuntimeEntry, baseUrl: string): void {
    this.validateEntry(entry);
    const resolved = new URL(baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`, this.runtimeBaseUrl);
    if (!isAllowedAssetProtocol(resolved)) {
      throw new ExtensionRuntimeError(
        'integrity',
        `Refusing registered pack baseUrl with disallowed protocol "${resolved.protocol}".`,
        { runtimeId: entry.runtimeId }
      );
    }
    const expected = resolveTrustedOrigin(this.allowedOrigin) ?? resolveUrlOrigin(new URL(this.runtimeBaseUrl));
    const actual = resolveUrlOrigin(resolved);
    if (!expected || !actual || actual !== expected) {
      throw new ExtensionRuntimeError(
        'integrity',
        `Refusing cross-origin registered pack baseUrl "${resolved.href}" (expected origin ${expected ?? 'verifiable same-origin'}).`,
        { runtimeId: entry.runtimeId }
      );
    }
    this.registeredPacks.set(entry.runtimeId, { entry, baseUrl: resolved.href });
  }

  /** Programmatically register an adapter factory (used by FormLogic/OAIY custom hosts and tests). */
  registerAdapterFactory(id: ExtensionRuntimeId, factory: RuntimeAdapterFactory): void {
    if (!isAllowlistedExtensionRuntime(id)) {
      throw new ExtensionRuntimeError('unsupported-format', `Runtime "${String(id)}" is not allowlisted.`);
    }
    this.registeredFactories.set(id, factory);
  }

  /** Clear cached catalogue fetch so a subsequent call revalidates from same-origin server. */
  invalidateCatalogue(): void {
    this.cataloguePromise = null;
  }

  private validateEntry(entry: StagedRuntimeEntry): void {
    if (!isAllowlistedExtensionRuntime(entry.runtimeId)) {
      throw new ExtensionRuntimeError('integrity', `Catalogue contains non-allowlisted runtime "${String(entry.runtimeId)}".`);
    }
    if (entry.adapterApiVersion !== 1) {
      throw new ExtensionRuntimeError(
        'version-mismatch',
        `Runtime "${entry.runtimeId}" uses unsupported adapterApiVersion ${String(entry.adapterApiVersion)} (expected 1).`,
        { runtimeId: entry.runtimeId }
      );
    }
    if (entry.license !== PROPRIETARY_EXTENSION_LICENSE_ID) {
      throw new ExtensionRuntimeError(
        'integrity',
        `Runtime "${entry.runtimeId}" missing required licence "${PROPRIETARY_EXTENSION_LICENSE_ID}".`,
        { runtimeId: entry.runtimeId }
      );
    }
    if (entry.licensing?.sourceAvailable !== false || entry.licensing?.commercialLicenseRequired !== true) {
      throw new ExtensionRuntimeError(
        'integrity',
        `Runtime "${entry.runtimeId}" carries incomplete licensing metadata.`,
        { runtimeId: entry.runtimeId }
      );
    }
    if (entry.runtimeId === 'zipp-ios' && entry.experimental !== true) {
      throw new ExtensionRuntimeError(
        'integrity',
        'zipp-ios must be marked experimental=true.',
        { runtimeId: 'zipp-ios' }
      );
    }
    if (!SAFE_REL_DIR_RE.test(entry.basePath)) {
      throw new ExtensionRuntimeError(
        'integrity',
        `Unsafe basePath "${String(entry.basePath)}" for runtime "${entry.runtimeId}".`,
        { runtimeId: entry.runtimeId }
      );
    }
    if (!SAFE_REL_MODULE_RE.test(entry.entry)) {
      throw new ExtensionRuntimeError(
        'integrity',
        `Unsafe entry module path "${String(entry.entry)}" for runtime "${entry.runtimeId}".`,
        { runtimeId: entry.runtimeId }
      );
    }
    if (typeof entry.archiveSha256 !== 'string' || !HEX64_RE.test(entry.archiveSha256)) {
      throw new ExtensionRuntimeError(
        'integrity',
        `Invalid or missing archiveSha256 digest for runtime "${entry.runtimeId}".`,
        { runtimeId: entry.runtimeId }
      );
    }
    if (typeof entry.manifestSha256 !== 'string' || !HEX64_RE.test(entry.manifestSha256)) {
      throw new ExtensionRuntimeError(
        'integrity',
        `Invalid or missing manifestSha256 digest for runtime "${entry.runtimeId}".`,
        { runtimeId: entry.runtimeId }
      );
    }
    if (entry.licenseSha256 !== undefined && (typeof entry.licenseSha256 !== 'string' || !HEX64_RE.test(entry.licenseSha256))) {
      throw new ExtensionRuntimeError(
        'integrity',
        `Invalid licenseSha256 digest for runtime "${entry.runtimeId}".`,
        { runtimeId: entry.runtimeId }
      );
    }
    if (
      entry.licensePath !== undefined &&
      entry.licensePath !== '' &&
      (typeof entry.licensePath !== 'string' || !SAFE_REL_TEXT_RE.test(entry.licensePath))
    ) {
      throw new ExtensionRuntimeError(
        'integrity',
        `Unsafe licensePath "${String(entry.licensePath)}" for runtime "${entry.runtimeId}".`,
        { runtimeId: entry.runtimeId }
      );
    }
    if (
      entry.noticesPath !== undefined &&
      entry.noticesPath !== '' &&
      (typeof entry.noticesPath !== 'string' || !SAFE_REL_TEXT_RE.test(entry.noticesPath))
    ) {
      throw new ExtensionRuntimeError(
        'integrity',
        `Unsafe noticesPath "${String(entry.noticesPath)}" for runtime "${entry.runtimeId}".`,
        { runtimeId: entry.runtimeId }
      );
    }
    if (
      entry.licenseVersion !== undefined &&
      (typeof entry.licenseVersion !== 'string' || !/^[0-9]+\.[0-9]+(?:\.[0-9]+)?(?:-[0-9A-Za-z.-]+)?$/.test(entry.licenseVersion))
    ) {
      throw new ExtensionRuntimeError(
        'integrity',
        `Invalid licenseVersion "${String(entry.licenseVersion)}" for runtime "${entry.runtimeId}".`,
        { runtimeId: entry.runtimeId }
      );
    }
  }

  private validateCatalogue(raw: unknown): ExtensionCatalogue {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ExtensionRuntimeError('integrity', 'extensions/catalogue.json must be a JSON object.');
    }
    const cat = raw as ExtensionCatalogue;
    if (cat.catalogueSchemaVersion !== 1) {
      throw new ExtensionRuntimeError(
        'version-mismatch',
        `Unsupported extensions catalogueSchemaVersion ${String(cat.catalogueSchemaVersion)}.`
      );
    }
    if (cat.license !== PROPRIETARY_EXTENSION_LICENSE_ID) {
      throw new ExtensionRuntimeError(
        'integrity',
        `extensions/catalogue.json missing required license "${PROPRIETARY_EXTENSION_LICENSE_ID}".`
      );
    }
    if (cat.runtimes !== undefined) {
      if (!cat.runtimes || typeof cat.runtimes !== 'object' || Array.isArray(cat.runtimes)) {
        throw new ExtensionRuntimeError('integrity', 'extensions/catalogue.json runtimes field must be a JSON object.');
      }
      for (const [key, entry] of Object.entries(cat.runtimes)) {
        if (!entry) continue;
        if (entry.runtimeId !== key) {
          throw new ExtensionRuntimeError('integrity', `Catalogue key "${key}" != runtimeId "${entry.runtimeId}".`);
        }
        this.validateEntry(entry);
      }
    }
    return cat;
  }

  private async fetchBytes(url: URL, limit: number, cache: RequestCache, signal?: AbortSignal) {
    assertSameOrigin(url, this.allowedOrigin);
    const fetchFn = this.fetchImpl;
    if (typeof fetchFn !== 'function') return undefined;
    const resp = await fetchFn(url.href, {
      credentials: 'same-origin',
      cache,
      signal,
      redirect: 'error',
    });
    if (resp.url) {
      assertSameOrigin(new URL(resp.url), this.allowedOrigin);
    }
    if (resp.status === 404) return undefined;
    if (!resp.ok) {
      throw new ExtensionRuntimeError(
        'not-installed',
        `Failed to fetch extension asset (${resp.status}) at ${url.href}.`
      );
    }
    const contentLen = Number(resp.headers?.get?.('content-length') ?? '0');
    if (Number.isFinite(contentLen) && contentLen > limit) {
      throw new ExtensionRuntimeError(
        'integrity',
        `${url.pathname} exceeds ${limit} byte safety cap.`
      );
    }
    if (resp.body && typeof resp.body.getReader === 'function') {
      const reader = resp.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        for (let next = await reader.read(); !next.done; next = await reader.read()) {
          const value = next.value;
          if (value) {
            total += value.byteLength;
            if (total > limit) {
              await reader.cancel().catch(() => undefined);
              throw new ExtensionRuntimeError(
                'integrity',
                `${url.pathname} exceeds ${limit} byte safety cap.`
              );
            }
            chunks.push(value);
          }
        }
      } finally {
        reader.releaseLock();
      }
      const combined = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) {
        combined.set(c, off);
        off += c.byteLength;
      }
      return combined;
    }
    const bytes = typeof resp.arrayBuffer === 'function'
      ? new Uint8Array(await resp.arrayBuffer()) : new TextEncoder().encode(await resp.text());
    if (bytes.byteLength > limit) {
      throw new ExtensionRuntimeError('integrity', `${url.pathname} exceeds ${limit} byte safety cap.`);
    }
    return bytes;
  }

  private async fetchCatalogue(url: URL, limit: number, signal?: AbortSignal): Promise<unknown> {
    const bytes = await this.fetchBytes(url, limit, signal ? 'no-store' : 'no-cache', signal);
    return bytes && JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  }

  // Pair each catalogue with its own baseline. A session being resolved during
  // invalidateCatalogue() must not mix an old version with the next release.
  private readonly shipped = new WeakMap<ExtensionCatalogue, ExtensionCatalogue['runtimes']>();
  private readonly checked = new WeakMap<StagedRuntimeEntry, Promise<boolean>>();

  // Only preflight the selected update. A partial deployment can leave a valid
  // catalogue pointing to missing files. Check raw bytes before importing JS.
  private async verifyInstalledUpdate(entry: StagedRuntimeEntry, base: URL): Promise<boolean> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const raw = await this.fetchBytes(new URL('runtime-manifest.json', base), 1024 * 1024, 'force-cache', controller.signal);
      if (!raw || await sha256Hex(raw) !== entry.manifestSha256) return false;
      const manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
      if (manifest?.manifestSchemaVersion !== 1 || manifest.runtimeId !== entry.runtimeId ||
          manifest.runtimeVersion !== entry.version || manifest.adapterApiVersion !== 1 ||
          manifest.entry !== entry.entry || !Array.isArray(manifest.files)) return false;
      const adapters = manifest.files.filter((file: { path: string }) => file?.path === entry.entry);
      if (adapters.length !== 1) return false;
      const { bytes, sha256 } = adapters[0];
      if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > 4 * 1024 * 1024 || !HEX64_RE.test(sha256)) return false;
      const source = await this.fetchBytes(new URL(entry.entry, base), bytes, 'force-cache', controller.signal);
      return !!source && source.byteLength === bytes && await sha256Hex(source) === sha256;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  private async applySiteUpdates(pinned: ExtensionCatalogue, url: URL): Promise<ExtensionCatalogue> {
    if (!pinned.updatePolicy || !/^https?:$/.test(url.protocol) ||
        !/^\/shared\/container-runtime\/[a-f0-9]{12}\/extensions\/catalogue\.json$/.test(url.pathname)) return pinned;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    let overlay: unknown;
    try {
      overlay = await this.fetchCatalogue(new URL('/zipp-updates/catalogue.json', url), 4 * MAX_CATALOGUE_BYTES, controller.signal);
    } catch {
      // Offline, no PHP installation or unreadable update catalogue.
      return pinned;
    } finally {
      clearTimeout(timer);
    }
    // The verified fallback can exclude revoked versions, including when the
    // mutable installation index contains an invalid or out-of-date entry.
    const updates = await verifiedSiteUpdates(pinned, overlay);
    if (!updates) return pinned;
    this.shipped.set(updates.catalogue, updates.fallback);
    return updates.catalogue;
  }

  /** Lazily fetch and validate the same-origin `extensions/catalogue.json`. Returns `null` on core-only hosts (404). */
  async loadCatalogue(): Promise<ExtensionCatalogue | null> {
    if (!this.cataloguePromise) {
      const pending = (async () => {
        const url = new URL(this.catalogueUrl);
        const raw = await this.fetchCatalogue(url, MAX_CATALOGUE_BYTES);
        return raw === undefined ? null : this.applySiteUpdates(this.validateCatalogue(raw), url);
      })().catch((err) => {
        if (this.cataloguePromise === pending) {
          this.cataloguePromise = null;
        }
        throw err;
      });
      this.cataloguePromise = pending;
    }
    return this.cataloguePromise;
  }

  /** List all installed runtimes (registered packs merged with same-origin catalogue). */
  async listInstalled(): Promise<StagedRuntimeEntry[]> {
    const merged = new Map<ExtensionRuntimeId, StagedRuntimeEntry>();
    const cat = await this.loadCatalogue().catch(() => null);
    if (cat?.runtimes) {
      for (const entry of Object.values(cat.runtimes)) {
        if (entry) merged.set(entry.runtimeId, entry);
      }
    }
    for (const { entry } of this.registeredPacks.values()) {
      merged.set(entry.runtimeId, entry);
    }
    return [...merged.values()].sort((a, b) => a.runtimeId.localeCompare(b.runtimeId));
  }

  /** Resolve a single allowlisted runtime entry and its verified same-origin base URL. */
  async resolve(id: ExtensionRuntimeId, requestedVersion?: string): Promise<{ entry: StagedRuntimeEntry; baseUrl: string }> {
    if (!isAllowlistedExtensionRuntime(id)) {
      throw new ExtensionRuntimeError(
        'unsupported-format',
        `Runtime "${String(id)}" is not an allowlisted ZIPP runtime extension.`
      );
    }
    const local = this.registeredPacks.get(id);
    if (local) return local;

    const cat = await this.loadCatalogue();
    const shipped = cat && this.shipped.get(cat);
    const original = shipped?.[id];
    let entry = original && original.version === requestedVersion ? original : cat?.runtimes?.[id];
    if (!entry) {
      throw new ExtensionRuntimeError(
        'not-installed',
        `Runtime extension "${id}" is not installed on this SoftN host (core-only distribution). Run sync-extension-assets.mjs --profile extended to stage verified runtime packs.`,
        { runtimeId: id }
      );
    }
    if (requestedVersion && requestedVersion !== entry.version) {
      throw new ExtensionRuntimeError('version-mismatch', `Requested ${id} version "${requestedVersion}" is unavailable.`, { runtimeId: id });
    }
    if (shipped && original !== entry) {
      const base = new URL(entry.basePath, new URL('/zipp-updates/', this.catalogueUrl));
      assertSameOrigin(base, this.allowedOrigin);
      const check = this.checked.get(entry) ?? this.verifyInstalledUpdate(entry, base);
      this.checked.set(entry, check);
      if (await check) return { entry, baseUrl: base.href };
      if (!original || requestedVersion) {
        throw new ExtensionRuntimeError('integrity', `Could not verify the installed ${id} version "${entry.version}".`, { runtimeId: id });
      }
      entry = original;
    }
    const baseUrl = new URL(entry.basePath, this.catalogueUrl);
    assertSameOrigin(baseUrl, this.allowedOrigin);
    return { entry, baseUrl: baseUrl.href };
  }

  /** Instantiate the Adapter API v1 from an already-resolved pack record (avoids double-resolve races). */
  async loadAdapterFromResolved(resolved: {
    entry: StagedRuntimeEntry;
    baseUrl: string;
  }): Promise<{ adapter: RuntimeAdapter; entry: StagedRuntimeEntry; baseUrl: string }> {
    const { entry, baseUrl } = resolved;
    const id = entry.runtimeId;
    const factory = this.registeredFactories.get(id);
    if (factory) {
      const adapter = await factory({ baseUrl, entry });
      if (!adapter || adapter.id !== id || adapter.apiVersion !== 1) {
        throw new ExtensionRuntimeError(
          'version-mismatch',
          `Registered adapter factory for "${id}" returned an invalid API v1 adapter.`,
          { runtimeId: id }
        );
      }
      return { adapter, entry, baseUrl };
    }

    const entryUrl = new URL(entry.entry, baseUrl);
    assertSameOrigin(entryUrl, this.allowedOrigin);
    const mod = await this.importModule(entryUrl.href);
    const createFn = mod.createRuntimeAdapter;
    if (typeof createFn !== 'function') {
      throw new ExtensionRuntimeError(
        'integrity',
        `Adapter module "${entry.entry}" for "${id}" does not export createRuntimeAdapter().`,
        { runtimeId: id }
      );
    }
    const adapter = await (createFn as (opts: Record<string, unknown>) => RuntimeAdapter | Promise<RuntimeAdapter>)({
      baseUrl,
      manifest: entry,
      workerFactory: (workerUrl: string | URL, workerOpts?: WorkerOptions) =>
        startModuleWorker(String(workerUrl), workerOpts),
    });
    if (!adapter || adapter.id !== id || adapter.apiVersion !== 1) {
      throw new ExtensionRuntimeError(
        'version-mismatch',
        `Adapter module for "${id}" does not match Adapter API v1.`,
        { runtimeId: id }
      );
    }
    return { adapter, entry, baseUrl };
  }

  /** Lazily import and instantiate the Adapter API v1 for `id`. */
  async loadAdapter(
    id: ExtensionRuntimeId
  ): Promise<{ adapter: RuntimeAdapter; entry: StagedRuntimeEntry; baseUrl: string }> {
    const resolved = await this.resolve(id);
    return this.loadAdapterFromResolved(resolved);
  }
}
