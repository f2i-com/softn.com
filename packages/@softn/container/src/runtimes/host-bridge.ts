/**
 * Scoped host capability calculation and RuntimeContext factory.
 *
 * Rule (Doc §7):
 *   effectiveCapability = appRequest ∩ runtimeSupported ∩ hostPolicy ∩ userConsent
 * Default-deny for every privileged capability. Commercial entitlement NEVER
 * grants additional capabilities.
 *
 * RuntimeContext exposes ZERO direct references to `window`, arbitrary JS eval,
 * host database handles, OS filesystem paths, shell commands, or privileged tokens.
 */

import { isPrivateOrLocalHost, targetsEmbeddingHost } from '../sanitize';
import type { ContainerPermissions } from '../types';
import type {
  ExtensionDisplayConfig,
  ExtensionHostKind,
  ExtensionRuntimeId,
  RuntimeContext,
  RuntimeLogger,
  RuntimeResourceLimits,
  StagedRuntimeEntry,
} from './types';

export const DEFAULT_EXTENSION_LIMITS: Readonly<RuntimeResourceLimits> = Object.freeze({
  maxStepsPerDispatch: 10_000_000,
  dispatchTimeoutMs: 30_000,
  maxMemoryBytes: 512 * 1024 * 1024,
  maxGuestPackageBytes: 64 * 1024 * 1024,
  maxStorageBytes: 32 * 1024 * 1024,
});

function encodeScopeSegment(raw: string | undefined, fallback: string): string {
  const value = typeof raw === 'string' ? raw : '';
  return value ? encodeURIComponent(value) : fallback;
}

function isDisallowedNetworkHost(raw: string): boolean {
  if (
    !raw ||
    raw.includes('://') ||
    raw.includes('/') ||
    raw.includes('\\') ||
    raw.includes('?') ||
    raw.includes('#') ||
    raw.includes('@') ||
    raw.includes('%') ||
    /\s/.test(raw)
  ) {
    return true;
  }
  const h = raw.startsWith('[') && raw.endsWith(']') ? raw.slice(1, -1) : raw;
  if (!h || h === '*') return true;
  // Reject port-qualified hosts (single colon outside IPv6).
  const firstColon = h.indexOf(':');
  if (firstColon >= 0 && firstColon === h.lastIndexOf(':')) return true;

  // Wildcards must be a single leading `*.` over a valid public multi-label domain (no `*.*`, `*.com`, `*.local`, `*.internal`).
  if (h.includes('*')) {
    if (!h.startsWith('*.')) return true;
    const base = h.slice(2);
    if (!base || base.includes('*') || !base.includes('.')) return true;
    const labels = base.split('.');
    if (labels.length < 2 || labels.some((l) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) {
      return true;
    }
    return isDisallowedNetworkHost(base);
  }

  // Parse via WHATWG URL so octal/hex/3-part IPv4 literals (0177.0.0.1, 0x7f.0.0.1, 127.0.1)
  // and expanded/IPv4-mapped IPv6 addresses are canonically normalized before inspection.
  let parsed: URL;
  try {
    const bracketed = h.includes(':') ? `[${h}]` : h;
    parsed = new URL(`https://${bracketed}/`);
  } catch {
    return true;
  }
  if (parsed.port) return true;
  const canonical = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (!canonical) return true;
  if (isPrivateOrLocalHost(canonical)) return true;
  if (targetsEmbeddingHost(parsed.href)) return true;

  // Reject non-IPv6 inputs that aren't valid multi-label DNS names or canonical IPv4 addresses.
  if (!canonical.startsWith('[')) {
    if (!canonical.includes('.')) return true;
    const labels = canonical.split('.');
    if (labels.some((l) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) return true;
  }
  return false;
}

/**
 * Compute strict intersection of requested, runtime-supported, host-allowed,
 * and user-granted capabilities.
 */
export function computeEffectiveCapabilities(params: {
  requested: readonly string[];
  runtimeSupported: readonly string[];
  hostAllowed?: readonly string[];
  userGranted: readonly string[];
}): string[] {
  const supported = new Set(params.runtimeSupported);
  const granted = new Set(params.userGranted);
  const hostAllowed = params.hostAllowed ? new Set(params.hostAllowed) : null;

  const effective: string[] = [];
  for (const cap of params.requested) {
    if (!supported.has(cap)) continue;
    if (!granted.has(cap)) continue;
    if (hostAllowed && !hostAllowed.has(cap)) continue;
    if (!effective.includes(cap)) effective.push(cap);
  }
  return effective.sort();
}

/**
 * Extract normalized network allowlist hosts ONLY when `'net'` is in the
 * effective capability intersection. Omits wildcard `*` and private/loopback rules.
 */
export function extractEffectiveNetworkAllowlist(
  effectiveCapabilities: readonly string[],
  permissions: ContainerPermissions
): string[] {
  if (!effectiveCapabilities.includes('net')) return [];
  const rawHosts = permissions.permissions?.net?.allowed_hosts;
  if (!Array.isArray(rawHosts)) return [];
  const clean: string[] = [];
  for (const entry of rawHosts) {
    if (typeof entry !== 'string') continue;
    const h = entry.trim().toLowerCase().replace(/\.+$/, '');
    if (isDisallowedNetworkHost(h)) continue;
    if (!clean.includes(h)) clean.push(h);
  }
  return clean;
}

export function buildStorageNamespace(params: {
  storagePrefix?: string;
  tenantId?: string;
  userId?: string;
  appId: string;
  runtimeId: ExtensionRuntimeId;
}): string {
  const presenceMask = `${params.storagePrefix ? '1' : '0'}${params.tenantId ? '1' : '0'}${params.userId ? '1' : '0'}`;
  const parts = [
    ...(params.storagePrefix ? [encodeURIComponent(params.storagePrefix)] : []),
    'softn-ext',
    encodeScopeSegment(params.tenantId, 'local'),
    encodeScopeSegment(params.userId, 'default'),
    encodeScopeSegment(params.appId, 'app'),
    encodeScopeSegment(params.runtimeId, 'rt'),
    `m${presenceMask}`,
  ];
  return parts.join(':');
}

export function createScopedRuntimeContext(params: {
  target: HTMLElement;
  baseUrl: string;
  sessionId: string;
  appId: string;
  hostKind: ExtensionHostKind;
  entry: StagedRuntimeEntry;
  effectiveCapabilities: readonly string[];
  permissions: ContainerPermissions;
  persistStorage: boolean;
  storagePrefix?: string;
  tenantId?: string;
  userId?: string;
  signal: AbortSignal;
  allowExperimental?: boolean;
  display?: ExtensionDisplayConfig;
  limitOverrides?: Partial<RuntimeResourceLimits>;
  onLog?: (level: 'info' | 'warn' | 'error', message: string, detail?: unknown) => void;
}): RuntimeContext {
  const rd = params.entry.resourceDefaults ?? {};
  const ov = params.limitOverrides ?? {};
  const clamp = (val: number | undefined, fallback: number, max: number): number => {
    const n = typeof val === 'number' && Number.isFinite(val) && val > 0 ? Math.floor(val) : fallback;
    return Math.min(n, max);
  };

  const limits: RuntimeResourceLimits = Object.freeze({
    maxStepsPerDispatch: clamp(ov.maxStepsPerDispatch ?? rd.maxStepsPerDispatch, DEFAULT_EXTENSION_LIMITS.maxStepsPerDispatch, 200_000_000),
    dispatchTimeoutMs: clamp(ov.dispatchTimeoutMs ?? rd.dispatchTimeoutMs, DEFAULT_EXTENSION_LIMITS.dispatchTimeoutMs, 120_000),
    maxMemoryBytes: clamp(ov.maxMemoryBytes ?? rd.maxMemoryBytes, DEFAULT_EXTENSION_LIMITS.maxMemoryBytes, 1024 * 1024 * 1024),
    maxGuestPackageBytes: clamp(ov.maxGuestPackageBytes ?? rd.maxGuestPackageBytes, DEFAULT_EXTENSION_LIMITS.maxGuestPackageBytes, 128 * 1024 * 1024),
    maxStorageBytes: clamp(ov.maxStorageBytes ?? rd.maxStorageBytes, DEFAULT_EXTENSION_LIMITS.maxStorageBytes, 128 * 1024 * 1024),
  });

  const logger: RuntimeLogger = Object.freeze({
    info(message: string, detail?: unknown) {
      params.onLog?.('info', String(message).slice(0, 4096), detail);
    },
    warn(message: string, detail?: unknown) {
      params.onLog?.('warn', String(message).slice(0, 4096), detail);
    },
    error(message: string, detail?: unknown) {
      params.onLog?.('error', String(message).slice(0, 4096), detail);
    },
  });

  const networkAllowlist = Object.freeze(
    extractEffectiveNetworkAllowlist(params.effectiveCapabilities, params.permissions)
  );

  return Object.freeze({
    target: params.target,
    baseUrl: params.baseUrl,
    sessionId: params.sessionId,
    appId: params.appId,
    hostKind: params.hostKind,
    effectiveCapabilities: Object.freeze([...params.effectiveCapabilities]),
    networkAllowlist,
    limits,
    storage: Object.freeze({
      namespace: buildStorageNamespace({
        storagePrefix: params.storagePrefix,
        tenantId: params.tenantId,
        userId: params.userId,
        appId: params.appId,
        runtimeId: params.entry.runtimeId,
      }),
      tenantId: params.tenantId,
      userId: params.userId,
      appId: params.appId,
      persist: params.persistStorage,
      maxBytes: limits.maxStorageBytes,
    }),
    signal: params.signal,
    logger,
    allowExperimental: params.allowExperimental === true,
    display: params.display ? Object.freeze({ ...params.display }) : undefined,
  });
}
