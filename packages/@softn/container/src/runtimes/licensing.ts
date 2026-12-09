/**
 * Licensing metadata, disclosure banner, detached Ed25519 verification, and
 * commercial entitlement enforcement for proprietary ZIPP Runtime Extensions.
 *
 * Standard Apache-2.0 SoftN `web` and `legacy-ui` containers NEVER call into
 * this gate and remain unrestricted for commercial and non-commercial use.
 * Commercial entitlements NEVER increase sandbox capabilities.
 */

import {
  ALLOWLISTED_EXTENSION_RUNTIME_IDS,
  DEFAULT_COMMERCIAL_EVALUATION_DAYS,
  DEFAULT_EXTENSION_LICENSE_URL,
  ExtensionRuntimeError,
  PROPRIETARY_EXTENSION_LICENSE_ID,
  PROPRIETARY_EXTENSION_LICENSE_VERSION,
  type DetachedEd25519Signature,
  type EntitlementClaims,
  type EntitlementEvaluationResult,
  type EntitlementTokenEnvelope,
  type ExtensionHostKind,
  type ExtensionLicenseAcceptanceRecord,
  type ExtensionLicenseAcceptanceStore,
  type ExtensionLicensePromptRequest,
  type ExtensionLicensingMetadata,
  type ExtensionRuntimeId,
  type ExtensionUsageMode,
  type TrustedEd25519Key,
} from './types';

export const DEFAULT_EXTENSION_LICENSING: Readonly<ExtensionLicensingMetadata> =
  Object.freeze<ExtensionLicensingMetadata>({
    licensor: 'Website Live Pty Ltd',
    nonCommercialDevelopment: true,
    commercialEvaluationPermitted: true,
    commercialEvaluationDays: DEFAULT_COMMERCIAL_EVALUATION_DAYS,
    publicHostingRequiresLicense: true,
    permittedDevelopmentHosts: ['softn', 'oaiy'],
    commercialLicenseRequired: true,
    commercialLicensingUrl: 'https://formlogic.com',
    licenseUrl: DEFAULT_EXTENSION_LICENSE_URL,
    redistributionRequiresPermission: true,
    sourceAvailable: false,
    userCodeUnencumbered: true,
  });

export const DEFAULT_LICENSE_ACCEPTANCE_STORAGE_PREFIX = 'softn:zipp-ext:license-acceptance:v1:';

/**
 * Pinned Ed25519 public key(s) used to verify commercial entitlement tokens
 * issued by Website Live Pty Ltd (FormLogic / self-hosted / enterprise / OEM).
 * Matches `entitlementKeys` in `extensions.lock.json`. Callers may override
 * with an explicit `trustedEntitlementKeys` array (including `[]` to disable).
 */
export const DEFAULT_TRUSTED_ENTITLEMENT_KEYS: readonly TrustedEd25519Key[] = Object.freeze([
  Object.freeze<TrustedEd25519Key>({
    keyId: 'zipp-ext-entitlement-2026-1',
    algorithm: 'Ed25519',
    publicKeyBase64Url: 'JR9MkvH1JY6p7tmOPl-HJVMggPTs7PUuYVvB_2sWOK4',
    status: 'active',
  }),
]);

const ALLOWLIST_SET = new Set<string>(ALLOWLISTED_EXTENSION_RUNTIME_IDS);
const BASE64URL_NOPAD_RE = /^[A-Za-z0-9_-]+$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
const MAX_OFFLINE_GRACE_SECONDS = 30 * 24 * 60 * 60;

export function isAllowlistedExtensionRuntime(id: unknown): id is ExtensionRuntimeId {
  return typeof id === 'string' && ALLOWLIST_SET.has(id);
}

function decodeBase64Url(input: string): Uint8Array {
  if (typeof input !== 'string' || !input || !BASE64URL_NOPAD_RE.test(input)) {
    throw new Error('Expected unpadded base64url string');
  }
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('Web Crypto subtle API is unavailable');
  const digest = await subtle.digest('SHA-256', toArrayBuffer(bytes));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function verifyEd25519Raw(
  publicKey32: Uint8Array,
  signature64: Uint8Array,
  message: Uint8Array
): Promise<boolean> {
  if (publicKey32.byteLength !== 32 || signature64.byteLength !== 64) return false;
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return false;
  const key = await subtle.importKey('raw', toArrayBuffer(publicKey32), { name: 'Ed25519' }, false, ['verify']);
  return subtle.verify({ name: 'Ed25519' }, key, toArrayBuffer(signature64), toArrayBuffer(message));
}

export function normalizeHostname(host: string): string {
  if (typeof host !== 'string') return '';
  let value = host.trim().toLowerCase();
  if (!value) return '';
  if (value.includes('://')) {
    try {
      value = new URL(value).hostname.toLowerCase();
    } catch {
      return '';
    }
    if (value.startsWith('[') && value.endsWith(']')) {
      value = value.slice(1, -1);
    }
  } else {
    const slash = value.indexOf('/');
    if (slash >= 0) value = value.slice(0, slash);
    if (value.startsWith('[')) {
      const end = value.indexOf(']');
      if (end < 0) return '';
      value = value.slice(1, end);
    } else {
      const firstColon = value.indexOf(':');
      // Only strip `:port` when there is a single colon (leave unbracketed IPv6 intact).
      if (firstColon >= 0 && firstColon === value.lastIndexOf(':')) {
        value = value.slice(0, firstColon);
      }
    }
  }
  return value.replace(/\.+$/, '');
}

export function hostnameMatchesRule(hostname: string, rule: string): boolean {
  const normHost = normalizeHostname(hostname);
  const normRule = normalizeHostname(rule);
  if (!normHost || !normRule || normRule === '*') return false;
  if (normRule.startsWith('*.')) {
    const base = normRule.slice(2);
    if (!base.includes('.')) return false;
    if (!normHost.endsWith(`.${base}`)) return false;
    const prefix = normHost.slice(0, normHost.length - base.length - 1);
    return prefix.length > 0 && !prefix.includes('.');
  }
  return normHost === normRule;
}

export function formatExtensionLicensingNotice(
  runtimeId: ExtensionRuntimeId,
  licensing: Partial<ExtensionLicensingMetadata> = DEFAULT_EXTENSION_LICENSING,
  experimental = false,
  licenseVersion: string = PROPRIETARY_EXTENSION_LICENSE_VERSION
): string {
  const url = licensing.commercialLicensingUrl || DEFAULT_EXTENSION_LICENSING.commercialLicensingUrl;
  const evalDays =
    typeof licensing.commercialEvaluationDays === 'number' &&
    Number.isInteger(licensing.commercialEvaluationDays) &&
    licensing.commercialEvaluationDays > 0
      ? licensing.commercialEvaluationDays
      : DEFAULT_COMMERCIAL_EVALUATION_DAYS;
  const hosts =
    Array.isArray(licensing.permittedDevelopmentHosts) && licensing.permittedDevelopmentHosts.length > 0
      ? licensing.permittedDevelopmentHosts.map((h) => (h === 'softn' ? 'SoftN' : 'OAIY')).join(' and ')
      : 'SoftN and OAIY';
  const parts = [
    `${runtimeId} is a proprietary compiled runtime extension (${PROPRIETARY_EXTENSION_LICENSE_ID} v${licenseVersion}, Copyright Website Live Pty Ltd, ABN 71 656 677 280, ACN 656 677 280; source code is private).`,
    `Free for personal, educational, and non-commercial development and testing in official ${hosts} distributions.`,
  ];
  if (licensing.commercialEvaluationPermitted !== false) {
    parts.push(
      `Limited internal, non-production commercial evaluation is permitted for up to ${evalDays} days; a commercial licence is required before commencing any commercial use outside the scope or duration of the permitted evaluation.`
    );
  }
  parts.push(
    `Public or production hosting (commercial or non-commercial), commercial self-hosting, OEM embedding, or redistribution requires an appropriate licence (${url}).`,
    'Your applications, source code, and data remain yours and may be sold independently without runtime bundling. ZIPP Core and SoftN Core remain Apache-2.0.'
  );
  if (experimental) {
    parts.push('EXPERIMENTAL: Research runtime supporting a documented subset only.');
  }
  return parts.join(' ');
}

function sanitizeSafeHttpsUrl(raw: string | undefined, fallback: string): string {
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = new URL(raw.trim());
      if (parsed.protocol === 'https:') return parsed.href;
    } catch {
      // fall back to pinned https URL
    }
  }
  return fallback;
}

function sanitizeOptionalSameOriginUrl(raw: string | undefined): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    const allowedProto =
      parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'tauri:';
    if (!allowedProto) return null;
    if (typeof globalThis.location === 'undefined') return null;
    const locRaw =
      globalThis.location?.origin && globalThis.location.origin !== 'null'
        ? globalThis.location.origin
        : globalThis.location?.href;
    if (!locRaw || locRaw === 'null' || locRaw === 'about:blank') return null;
    const locUrl = new URL(locRaw);
    const locOrigin =
      locUrl.origin && locUrl.origin !== 'null'
        ? locUrl.origin
        : locUrl.protocol === 'tauri:' && locUrl.host
          ? `tauri://${locUrl.host.toLowerCase()}`
          : null;
    const parsedOrigin =
      parsed.origin && parsed.origin !== 'null'
        ? parsed.origin
        : parsed.protocol === 'tauri:' && parsed.host
          ? `tauri://${parsed.host.toLowerCase()}`
          : null;
    if (!locOrigin || !parsedOrigin || parsedOrigin !== locOrigin) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Create a structured local/server licence acceptance record capturing runtime,
 * licence version, exact `LICENSE.txt` SHA-256 digest, and UTC timestamp.
 */
export function createExtensionLicenseAcceptanceRecord(options: {
  runtimeId: ExtensionRuntimeId;
  runtimeVersion: string;
  hostKind?: ExtensionHostKind;
  licenseVersion?: string;
  licenseSha256?: string | null;
  acceptedAt?: string;
  usageMode?: ExtensionUsageMode;
  commercialRequested?: boolean;
}): ExtensionLicenseAcceptanceRecord {
  if (!isAllowlistedExtensionRuntime(options.runtimeId)) {
    throw new ExtensionRuntimeError(
      'unsupported-format',
      `Cannot record licence acceptance for unknown runtime "${String(options.runtimeId)}".`
    );
  }
  let sha: string | null = null;
  if (options.licenseSha256 !== undefined && options.licenseSha256 !== null) {
    const normalized = String(options.licenseSha256).toLowerCase();
    if (!HEX64_RE.test(normalized)) {
      throw new ExtensionRuntimeError(
        'integrity',
        'licenseSha256 must be a 64-character lowercase hex SHA-256 digest or null.',
        { runtimeId: options.runtimeId }
      );
    }
    sha = normalized;
  }
  return {
    schemaVersion: 1,
    runtimeId: options.runtimeId,
    runtimeVersion: String(options.runtimeVersion ?? ''),
    hostKind: options.hostKind ?? 'softn',
    license: PROPRIETARY_EXTENSION_LICENSE_ID,
    licenseVersion: String(options.licenseVersion || PROPRIETARY_EXTENSION_LICENSE_VERSION),
    licenseSha256: sha,
    acceptedAt: options.acceptedAt || new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    usageMode: options.usageMode ?? 'personal-noncommercial',
    ...(options.commercialRequested ? { commercialRequested: true } : {}),
  };
}

/**
 * Verify whether an existing acceptance record satisfies the required runtime,
 * licence version, and exact `LICENSE.txt` SHA-256 digest. Updating the licence
 * text or version automatically returns `false` so the host re-prompts.
 */
export function isExtensionLicenseAccepted(
  record: unknown,
  expected: {
    runtimeId: ExtensionRuntimeId;
    licenseVersion?: string;
    licenseSha256?: string | null;
    hostKind?: ExtensionHostKind;
    usageMode?: ExtensionUsageMode;
  }
): record is ExtensionLicenseAcceptanceRecord {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return false;
  const rec = record as Partial<ExtensionLicenseAcceptanceRecord>;
  if (rec.schemaVersion !== 1) return false;
  if (rec.license !== PROPRIETARY_EXTENSION_LICENSE_ID) return false;
  if (!isAllowlistedExtensionRuntime(rec.runtimeId) || rec.runtimeId !== expected.runtimeId) return false;
  if (typeof rec.acceptedAt !== 'string' || Number.isNaN(Date.parse(rec.acceptedAt))) return false;
  if (expected.licenseVersion && rec.licenseVersion !== expected.licenseVersion) return false;
  if (expected.licenseSha256) {
    const targetSha = expected.licenseSha256.toLowerCase();
    if (typeof rec.licenseSha256 !== 'string' || rec.licenseSha256.toLowerCase() !== targetSha) {
      return false;
    }
  }
  if (expected.hostKind && rec.hostKind !== expected.hostKind) {
    return false;
  }
  if (expected.usageMode) {
    const rank = (m: unknown): number => {
      if (m === 'personal-noncommercial' || m === 'educational') return 1;
      if (m === 'commercial-evaluation') return 2;
      if (m === 'commercial-dev') return 3;
      if (m === 'commercial-production') return 4;
      return 0;
    };
    const recRank = rec.usageMode === undefined ? 1 : rank(rec.usageMode);
    if (recRank === 0 || recRank < rank(expected.usageMode)) {
      return false;
    }
  }
  return true;
}

/** In-memory acceptance store for Node, SSR, ephemeral sessions, and tests. */
export function createMemoryLicenseAcceptanceStore(): ExtensionLicenseAcceptanceStore {
  const map = new Map<ExtensionRuntimeId, ExtensionLicenseAcceptanceRecord>();
  return {
    get(runtimeId) {
      return map.get(runtimeId) ?? null;
    },
    set(record) {
      map.set(record.runtimeId, { ...record });
    },
    remove(runtimeId) {
      map.delete(runtimeId);
    },
    list() {
      return [...map.values()].map((r) => ({ ...r }));
    },
  };
}

/**
 * Browser `localStorage`-backed acceptance store with graceful in-memory fallback
 * when storage is unavailable (private browsing, opaque origins, or SSR).
 */
export function createLocalStorageLicenseAcceptanceStore(
  keyPrefix: string = DEFAULT_LICENSE_ACCEPTANCE_STORAGE_PREFIX,
  storageOverride?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
): ExtensionLicenseAcceptanceStore {
  const fallback = createMemoryLicenseAcceptanceStore();
  const fallbackDirty = new Set<ExtensionRuntimeId>();
  const resolveStorage = (): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null => {
    if (storageOverride !== undefined) return storageOverride;
    try {
      return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
    } catch {
      return null;
    }
  };
  return {
    get(runtimeId) {
      if (!isAllowlistedExtensionRuntime(runtimeId)) return null;
      if (fallbackDirty.has(runtimeId)) {
        const mem = fallback.get(runtimeId);
        if (mem) return mem;
      }
      const store = resolveStorage();
      if (!store) return fallback.get(runtimeId);
      try {
        const raw = store.getItem(`${keyPrefix}${runtimeId}`);
        if (!raw) return fallback.get(runtimeId);
        const parsed = JSON.parse(raw) as unknown;
        return isExtensionLicenseAccepted(parsed, { runtimeId }) ? parsed : fallback.get(runtimeId);
      } catch {
        return fallback.get(runtimeId);
      }
    },
    set(record) {
      if (!isAllowlistedExtensionRuntime(record.runtimeId)) return;
      const store = resolveStorage();
      if (!store) {
        fallbackDirty.add(record.runtimeId);
        fallback.set(record);
        return;
      }
      try {
        store.setItem(`${keyPrefix}${record.runtimeId}`, JSON.stringify(record));
        fallbackDirty.delete(record.runtimeId);
        fallback.set(record);
      } catch {
        // Best-effort clear of any stale record in persistent storage so an older
        // version/usageMode cannot shadow the newer in-memory fallback record.
        try {
          store.removeItem(`${keyPrefix}${record.runtimeId}`);
        } catch {
          // ignore
        }
        fallbackDirty.add(record.runtimeId);
        fallback.set(record);
      }
    },
    remove(runtimeId) {
      if (!isAllowlistedExtensionRuntime(runtimeId)) return;
      fallbackDirty.delete(runtimeId);
      const store = resolveStorage();
      if (store) {
        try {
          store.removeItem(`${keyPrefix}${runtimeId}`);
        } catch {
          // ignore
        }
      }
      fallback.remove?.(runtimeId);
    },
    list() {
      const records: ExtensionLicenseAcceptanceRecord[] = [];
      for (const id of ALLOWLISTED_EXTENSION_RUNTIME_IDS) {
        const rec = this.get(id);
        if (rec && !(rec instanceof Promise)) records.push(rec);
      }
      return records;
    },
  };
}

export async function verifyDetachedEd25519Signature(
  payloadBytes: Uint8Array,
  envelope: DetachedEd25519Signature,
  trustedKeys: readonly TrustedEd25519Key[],
  revokedKeyIds: readonly string[] = []
): Promise<{ valid: boolean; reason: string; keyId?: string }> {
  if (!envelope || typeof envelope !== 'object') {
    return { valid: false, reason: 'signature envelope is missing or invalid' };
  }
  if (envelope.formatVersion !== 1 || envelope.algorithm !== 'Ed25519' || envelope.encoding !== 'base64url-nopad') {
    return { valid: false, reason: 'unsupported detached signature envelope format' };
  }
  const keyId = typeof envelope.keyId === 'string' ? envelope.keyId.trim() : '';
  if (!keyId) return { valid: false, reason: 'signature envelope missing keyId' };
  if (revokedKeyIds.includes(keyId)) return { valid: false, reason: `signing key "${keyId}" is revoked`, keyId };
  const keyRec = trustedKeys.find((k) => k.keyId === keyId && k.algorithm === 'Ed25519');
  if (!keyRec || keyRec.status !== 'active' || !keyRec.publicKeyBase64Url) {
    return { valid: false, reason: `signing key "${keyId}" is unknown, revoked, or inactive`, keyId };
  }
  if (!HEX64_RE.test(String(envelope.payloadSha256 ?? ''))) {
    return { valid: false, reason: 'invalid payloadSha256 in signature envelope', keyId };
  }
  const actualSha = await sha256Hex(payloadBytes);
  if (actualSha !== envelope.payloadSha256) {
    return { valid: false, reason: `payload SHA-256 mismatch (expected ${envelope.payloadSha256}, got ${actualSha})`, keyId };
  }
  try {
    const pub = decodeBase64Url(keyRec.publicKeyBase64Url);
    const sig = decodeBase64Url(envelope.signature);
    const ok = await verifyEd25519Raw(pub, sig, payloadBytes);
    return ok
      ? { valid: true, reason: 'signature verified', keyId }
      : { valid: false, reason: 'Ed25519 signature verification failed', keyId };
  } catch (err) {
    return { valid: false, reason: err instanceof Error ? err.message : String(err), keyId };
  }
}

export async function verifyEntitlementToken(
  token: EntitlementTokenEnvelope | string,
  trustedKeys: readonly TrustedEd25519Key[],
  options: {
    runtimeId: ExtensionRuntimeId;
    audience?: ExtensionHostKind;
    hostname?: string;
    optionalModules?: readonly string[];
    revokedKeyIds?: readonly string[];
    nowUnixSeconds?: number;
    offline?: boolean;
    expectedIssuer?: string;
    usageMode?: ExtensionUsageMode;
  }
): Promise<{ valid: boolean; reason: string; claims?: EntitlementClaims; inOfflineGrace?: boolean }> {
  let envelope: unknown = token;
  if (typeof token === 'string') {
    try {
      envelope = JSON.parse(token);
    } catch {
      return { valid: false, reason: 'entitlement token is not valid JSON' };
    }
  }
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    return { valid: false, reason: 'entitlement token must be an object' };
  }
  const envObj = envelope as Partial<EntitlementTokenEnvelope>;
  if (envObj.tokenVersion !== 1 || envObj.algorithm !== 'Ed25519') {
    return { valid: false, reason: 'unsupported entitlement token version or algorithm' };
  }
  const keyId = typeof envObj.keyId === 'string' ? envObj.keyId.trim() : '';
  if (!keyId) return { valid: false, reason: 'entitlement token missing keyId' };
  if (options.revokedKeyIds?.includes(keyId)) {
    return { valid: false, reason: `entitlement signing key "${keyId}" has been revoked` };
  }
  const keyRec = trustedKeys.find((k) => k.keyId === keyId && k.algorithm === 'Ed25519');
  if (!keyRec || keyRec.status !== 'active' || !keyRec.publicKeyBase64Url) {
    return { valid: false, reason: `untrusted or inactive entitlement signing key "${keyId}"` };
  }

  let payloadBytes: Uint8Array;
  let sigBytes: Uint8Array;
  let pubBytes: Uint8Array;
  try {
    payloadBytes = decodeBase64Url(String(envObj.payloadBase64Url ?? ''));
    sigBytes = decodeBase64Url(String(envObj.signature ?? ''));
    pubBytes = decodeBase64Url(keyRec.publicKeyBase64Url);
  } catch (err) {
    return { valid: false, reason: `malformed entitlement encoding: ${err instanceof Error ? err.message : String(err)}` };
  }

  let ok = false;
  try {
    ok = await verifyEd25519Raw(pubBytes, sigBytes, payloadBytes);
  } catch (err) {
    return {
      valid: false,
      reason: `Ed25519 verification unavailable or failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!ok) return { valid: false, reason: 'entitlement token Ed25519 signature mismatch' };

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payloadBytes));
  } catch {
    return { valid: false, reason: 'entitlement token payload is not valid UTF-8 JSON' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, reason: 'entitlement token payload must be a JSON object' };
  }
  const claims = parsed as EntitlementClaims;
  if (claims.tokenVersion !== 1) return { valid: false, reason: 'unsupported entitlement claims version' };
  if (claims.licenseIdentifier !== PROPRIETARY_EXTENSION_LICENSE_ID) {
    return { valid: false, reason: `invalid licenseIdentifier "${String(claims.licenseIdentifier)}"` };
  }
  if (typeof claims.licenseId !== 'string' || !claims.licenseId || typeof claims.customerId !== 'string' || !claims.customerId) {
    return { valid: false, reason: 'entitlement claims missing licenseId or customerId' };
  }
  if (typeof claims.iss !== 'string' || !claims.iss) {
    return { valid: false, reason: 'entitlement claims missing issuer (iss)' };
  }
  const expectedIssuer = options.expectedIssuer;
  if (expectedIssuer && claims.iss !== expectedIssuer) {
    return { valid: false, reason: `entitlement issuer "${claims.iss}" does not match "${expectedIssuer}"` };
  }
  const requiredUsageMode = options.usageMode;
  const PROD_CLASSES = new Set(['formlogic-hosted', 'commercial-self-hosted', 'enterprise', 'oem']);
  const DEV_CLASSES = new Set([...PROD_CLASSES, 'commercial-dev']);
  if (requiredUsageMode === 'commercial-production' && !PROD_CLASSES.has(claims.usageClass)) {
    return {
      valid: false,
      reason: `entitlement usageClass "${String(claims.usageClass)}" does not authorize commercial-production`,
    };
  }
  if (requiredUsageMode === 'commercial-dev' && !DEV_CLASSES.has(claims.usageClass)) {
    return {
      valid: false,
      reason: `entitlement usageClass "${String(claims.usageClass)}" does not authorize commercial-dev`,
    };
  }
  if (
    options.audience &&
    options.audience !== 'softn' &&
    options.audience !== 'oaiy' &&
    !PROD_CLASSES.has(claims.usageClass)
  ) {
    return {
      valid: false,
      reason: `entitlement usageClass "${String(claims.usageClass)}" does not authorize hosted/production audience "${options.audience}"`,
    };
  }
  if (options.audience && claims.aud !== options.audience) {
    return { valid: false, reason: `entitlement audience "${String(claims.aud)}" does not match "${options.audience}"` };
  }
  if (!Array.isArray(claims.allowedRuntimes) || !claims.allowedRuntimes.includes(options.runtimeId)) {
    return { valid: false, reason: `entitlement does not include runtime "${options.runtimeId}"` };
  }
  if (options.optionalModules && options.optionalModules.length > 0) {
    if (!Array.isArray(claims.allowedModules)) {
      return {
        valid: false,
        reason: `entitlement does not declare allowedModules for requested module(s): ${options.optionalModules.join(', ')}`,
      };
    }
    const missing = options.optionalModules.filter((m) => !claims.allowedModules?.includes(m));
    if (missing.length > 0) {
      return { valid: false, reason: `entitlement does not authorize module(s): ${missing.join(', ')}` };
    }
  }

  const now =
    options.nowUnixSeconds !== undefined
      ? options.nowUnixSeconds
      : Math.floor(Date.now() / 1000);
  if (typeof now !== 'number' || !Number.isFinite(now)) {
    return { valid: false, reason: 'invalid evaluation timestamp' };
  }
  if (claims.nbf !== undefined) {
    if (typeof claims.nbf !== 'number' || !Number.isFinite(claims.nbf)) {
      return { valid: false, reason: 'entitlement token has invalid nbf timestamp' };
    }
    if (now < claims.nbf) {
      return { valid: false, reason: 'entitlement token is not yet valid (nbf)' };
    }
  }
  if (
    typeof claims.iat !== 'number' ||
    !Number.isFinite(claims.iat) ||
    typeof claims.exp !== 'number' ||
    !Number.isFinite(claims.exp) ||
    claims.exp <= claims.iat
  ) {
    return { valid: false, reason: 'entitlement token has invalid iat/exp timestamps' };
  }
  let inOfflineGrace = false;
  if (now > claims.exp) {
    const grace =
      options.offline === true &&
      typeof claims.offlineGraceSeconds === 'number' &&
      Number.isFinite(claims.offlineGraceSeconds)
        ? Math.max(0, Math.min(MAX_OFFLINE_GRACE_SECONDS, claims.offlineGraceSeconds))
        : 0;
    if (grace > 0 && now <= claims.exp + grace) {
      inOfflineGrace = true;
    } else {
      return { valid: false, reason: 'entitlement token has expired' };
    }
  }

  if (Array.isArray(claims.allowedDomains) && claims.allowedDomains.length > 0) {
    const host = normalizeHostname(options.hostname ?? '');
    if (!host) {
      return { valid: false, reason: 'entitlement token requires a hostname for domain matching' };
    }
    if (!claims.allowedDomains.some((rule) => hostnameMatchesRule(host, rule))) {
      return { valid: false, reason: `hostname "${host}" is not authorized by entitlement token` };
    }
  }

  return {
    valid: true,
    reason: inOfflineGrace ? 'commercial entitlement verified (offline grace)' : 'commercial entitlement verified',
    claims,
    inOfflineGrace,
  };
}

export async function evaluateExtensionEntitlement(options: {
  runtimeId: ExtensionRuntimeId;
  hostKind: ExtensionHostKind;
  usageMode: ExtensionUsageMode;
  hostname?: string;
  optionalModules?: readonly string[];
  token?: EntitlementTokenEnvelope | string | null;
  trustedKeys?: readonly TrustedEd25519Key[];
  revokedKeyIds?: readonly string[];
  nowUnixSeconds?: number;
  offline?: boolean;
  licensing?: Partial<ExtensionLicensingMetadata>;
  experimental?: boolean;
  licenseVersion?: string;
  expectedIssuer?: string;
}): Promise<EntitlementEvaluationResult> {
  const licensing: ExtensionLicensingMetadata = {
    ...DEFAULT_EXTENSION_LICENSING,
    ...(options.licensing ?? {}),
    sourceAvailable: false,
  };
  const notice = formatExtensionLicensingNotice(
    options.runtimeId,
    licensing,
    options.experimental ?? options.runtimeId === 'zipp-ios',
    options.licenseVersion
  );

  if (!isAllowlistedExtensionRuntime(options.runtimeId)) {
    return {
      allowed: false,
      mode: 'denied',
      license: PROPRIETARY_EXTENSION_LICENSE_ID,
      reason: `Runtime "${String(options.runtimeId)}" is not allowlisted.`,
      notice,
    };
  }

  const permittedDevHosts = new Set<string>(licensing.permittedDevelopmentHosts ?? ['softn', 'oaiy']);

  if (options.usageMode === 'personal-noncommercial' || options.usageMode === 'educational') {
    if (licensing.nonCommercialDevelopment && permittedDevHosts.has(options.hostKind)) {
      return {
        allowed: true,
        mode: 'free-noncommercial',
        license: PROPRIETARY_EXTENSION_LICENSE_ID,
        reason: `Permitted under the free non-commercial development licence for ${options.hostKind}.`,
        notice,
      };
    }
  }

  if (options.usageMode === 'commercial-evaluation') {
    if (licensing.commercialEvaluationPermitted !== false && permittedDevHosts.has(options.hostKind)) {
      const evalDays =
        typeof licensing.commercialEvaluationDays === 'number' &&
        Number.isInteger(licensing.commercialEvaluationDays) &&
        licensing.commercialEvaluationDays > 0
          ? licensing.commercialEvaluationDays
          : DEFAULT_COMMERCIAL_EVALUATION_DAYS;
      return {
        allowed: true,
        mode: 'commercial-evaluation',
        license: PROPRIETARY_EXTENSION_LICENSE_ID,
        reason: `Permitted for up to ${evalDays} days of internal, non-production commercial evaluation in ${options.hostKind}. A commercial licence is required before commencing any commercial use outside the permitted evaluation period.`,
        notice,
      };
    }
  }

  if (!options.token) {
    return {
      allowed: false,
      mode: 'denied',
      license: PROPRIETARY_EXTENSION_LICENSE_ID,
      reason: `Commercial licence required for "${options.usageMode}" on host "${options.hostKind}". Obtain a licence at ${licensing.commercialLicensingUrl}.`,
      notice,
    };
  }

  const verified = await verifyEntitlementToken(options.token, options.trustedKeys ?? [], {
    runtimeId: options.runtimeId,
    audience: options.hostKind,
    hostname: options.hostname,
    optionalModules: options.optionalModules,
    revokedKeyIds: options.revokedKeyIds,
    nowUnixSeconds: options.nowUnixSeconds,
    offline: options.offline,
    usageMode: options.usageMode,
    expectedIssuer: options.expectedIssuer,
  });

  if (!verified.valid) {
    return {
      allowed: false,
      mode: 'denied',
      license: PROPRIETARY_EXTENSION_LICENSE_ID,
      reason: `Commercial entitlement rejected: ${verified.reason}.`,
      notice,
    };
  }

  return {
    allowed: true,
    mode: 'commercial-entitled',
    license: PROPRIETARY_EXTENSION_LICENSE_ID,
    reason: verified.reason,
    notice,
    claims: verified.claims,
    inOfflineGrace: verified.inOfflineGrace,
  };
}

/**
 * Pure-DOM (zero `innerHTML`) disclosure bar rendered inside SoftN's container
 * `frameRoot` whenever a proprietary runtime extension runs.
 */
export function renderExtensionLicenseBar(
  doc: Document,
  info: {
    runtimeId: ExtensionRuntimeId;
    version: string;
    licenseVersion?: string;
    mode: EntitlementEvaluationResult['mode'];
    notice: string;
    experimental: boolean;
    licensingUrl: string;
    commercialEvaluationDays?: number;
    compact?: boolean;
  }
): HTMLElement {
  const compact = Boolean(info.compact);
  const bar = doc.createElement('div');
  bar.setAttribute('role', 'status');
  bar.setAttribute('data-softn-extension-notice', info.runtimeId);
  if (compact) bar.setAttribute('data-softn-extension-notice-compact', 'true');
  bar.style.cssText = [
    'display:flex',
    'align-items:center',
    'justify-content:space-between',
    compact ? 'gap:6px' : 'gap:10px',
    compact ? 'padding:2px 8px' : 'padding:6px 12px',
    compact
      ? 'font:11px/1.25 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif'
      : 'font:12px/1.35 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif',
    info.experimental
      ? 'background:#3b1d0a;color:#fed7aa;border-bottom:1px solid #9a3412'
      : 'background:#0f172a;color:#e2e8f0;border-bottom:1px solid #334155',
    'flex:0 0 auto',
    'min-width:0',
  ].join(';');

  const textWrap = doc.createElement('span');
  if (compact) {
    textWrap.style.cssText =
      'min-width:0;flex:1 1 auto;white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
  }
  const badge = doc.createElement('strong');
  badge.textContent = compact
    ? info.experimental
      ? `${info.runtimeId} v${info.version} · EXP · Proprietary`
      : `${info.runtimeId} v${info.version} · Proprietary`
    : info.experimental
      ? `${info.runtimeId} v${info.version} · EXPERIMENTAL · Proprietary`
      : `${info.runtimeId} v${info.version} · Proprietary Runtime`;
  const detail = doc.createElement('span');
  const evalDays =
    typeof info.commercialEvaluationDays === 'number' &&
    Number.isInteger(info.commercialEvaluationDays) &&
    info.commercialEvaluationDays > 0
      ? info.commercialEvaluationDays
      : DEFAULT_COMMERCIAL_EVALUATION_DAYS;
  const modeLabel =
    info.mode === 'free-noncommercial'
      ? compact
        ? 'Free dev/test'
        : 'Free local dev/test'
      : info.mode === 'commercial-evaluation'
        ? compact
          ? `Eval (${evalDays}d)`
          : `Commercial evaluation (${evalDays}d max, non-prod)`
        : compact
          ? 'Licensed'
          : 'Commercial licence active';
  const licVerTag = info.licenseVersion ? ` v${info.licenseVersion}` : '';
  const safeLicensingUrl = sanitizeSafeHttpsUrl(
    info.licensingUrl,
    DEFAULT_EXTENSION_LICENSING.commercialLicensingUrl
  );
  detail.textContent = compact
    ? ` · Website Live Pty Ltd · ${modeLabel} · ${PROPRIETARY_EXTENSION_LICENSE_ID}${licVerTag} · ${safeLicensingUrl}`
    : ` (${modeLabel} · Website Live Pty Ltd · ${PROPRIETARY_EXTENSION_LICENSE_ID}${licVerTag}). Public/production hosting & commercial use require a licence at ${safeLicensingUrl}. Your app code stays yours.`;
  textWrap.append(badge, detail);
  textWrap.title = info.notice;

  const dismiss = doc.createElement('button');
  dismiss.type = 'button';
  dismiss.textContent = compact ? '×' : 'Dismiss';
  dismiss.setAttribute('aria-label', 'Dismiss proprietary runtime licensing notice');
  dismiss.title = 'Dismiss notice';
  dismiss.style.cssText = compact
    ? 'background:transparent;color:inherit;border:1px solid currentColor;border-radius:3px;padding:0 5px;font:inherit;line-height:1.25;cursor:pointer;opacity:0.85;flex:0 0 auto'
    : 'background:transparent;color:inherit;border:1px solid currentColor;border-radius:4px;padding:2px 8px;font:inherit;cursor:pointer;opacity:0.85;flex:0 0 auto';
  dismiss.addEventListener('click', () => {
    bar.remove();
  });

  bar.append(textWrap, dismiss);
  return bar;
}

function formatRuntimeDisplayTitle(request: ExtensionLicensePromptRequest): string {
  const base = request.displayName || request.runtimeId;
  if (
    request.runtimeId === 'zipp-dotnet' &&
    request.optionalModules?.includes('vb6') &&
    !/vb6/i.test(base)
  ) {
    return `${base} + VB6`;
  }
  return base;
}

let licensePromptSeq = 0;

/**
 * Pure-DOM (zero `innerHTML`) interactive licence acceptance dialog for SoftN
 * and OAIY when installing or launching a proprietary ZIPP Runtime Extension.
 */
export function renderExtensionLicensePrompt(
  doc: Document,
  options: {
    request: ExtensionLicensePromptRequest;
    onAccept: (record: ExtensionLicenseAcceptanceRecord) => void;
    onCancel: () => void;
    onExploreCommercial?: (url: string) => void;
  }
): { element: HTMLElement; dispose: () => void } {
  const { request } = options;
  const licensing = { ...DEFAULT_EXTENSION_LICENSING, ...(request.licensing ?? {}) };
  const licenseUrl = sanitizeSafeHttpsUrl(licensing.licenseUrl, DEFAULT_EXTENSION_LICENSE_URL);
  const commercialUrl = sanitizeSafeHttpsUrl(
    licensing.commercialLicensingUrl,
    DEFAULT_EXTENSION_LICENSING.commercialLicensingUrl
  );
  const localLicUrl = sanitizeOptionalSameOriginUrl(request.localLicenseUrl);
  const evalDays =
    typeof licensing.commercialEvaluationDays === 'number' &&
    Number.isInteger(licensing.commercialEvaluationDays) &&
    licensing.commercialEvaluationDays > 0
      ? licensing.commercialEvaluationDays
      : DEFAULT_COMMERCIAL_EVALUATION_DAYS;

  const overlay = doc.createElement('div');
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('data-softn-extension-license-dialog', request.runtimeId);
  const headingId = `softn-ext-lic-title-${request.runtimeId}-${++licensePromptSeq}`;
  overlay.setAttribute('aria-labelledby', headingId);
  overlay.style.cssText = [
    'position:fixed',
    'inset:0',
    'z-index:2147483000',
    'display:flex',
    'align-items:flex-start',
    'justify-content:center',
    'padding:12px',
    'overflow-y:auto',
    'overscroll-behavior:contain',
    'background:rgba(2,6,23,0.72)',
    'backdrop-filter:blur(4px)',
    'font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif',
    'color:#0f172a',
    'box-sizing:border-box',
  ].join(';');

  const card = doc.createElement('div');
  card.setAttribute('data-softn-license-card', '');
  card.style.cssText = [
    'width:100%',
    'max-width:480px',
    'max-height:100%',
    'margin:auto',
    'display:flex',
    'flex-direction:column',
    'min-height:0',
    'overflow:hidden',
    'background:#ffffff',
    'color:#0f172a',
    'border:1px solid #cbd5e1',
    'border-radius:14px',
    'box-shadow:0 24px 60px rgba(15,23,42,0.32)',
    'padding:18px 20px',
    'box-sizing:border-box',
  ].join(';');

  const header = doc.createElement('div');
  header.style.cssText = 'flex:0 0 auto;margin-bottom:10px';
  const title = doc.createElement('h2');
  title.id = headingId;
  title.textContent = request.title || 'Install ZIPP Runtime Extension';
  title.style.cssText = 'margin:0 0 2px;font-size:18px;font-weight:700;letter-spacing:-0.01em;color:#0f172a';
  const subtitle = doc.createElement('div');
  const hostLabel =
    request.hostKind === 'oaiy'
      ? 'OAIY'
      : request.hostKind === 'formlogic'
        ? 'FormLogic'
        : 'SoftN';
  subtitle.textContent = request.subtitle || `${hostLabel} runtime extension licence agreement`;
  subtitle.style.cssText = 'font-size:12px;color:#64748b';
  header.append(title, subtitle);

  const identity = doc.createElement('div');
  identity.style.cssText =
    'padding:12px 14px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0;margin-bottom:14px';
  const runtimeName = doc.createElement('div');
  runtimeName.setAttribute('data-softn-license-runtime-name', '');
  runtimeName.textContent = formatRuntimeDisplayTitle(request);
  runtimeName.style.cssText = 'font-size:15px;font-weight:700;color:#0f172a';
  const runtimeMeta = doc.createElement('div');
  runtimeMeta.style.cssText = 'font-size:12px;color:#475569;margin-top:2px;display:flex;flex-wrap:wrap;gap:6px;align-items:center';
  const metaText = doc.createElement('span');
  metaText.textContent = `Version ${request.runtimeVersion} · Proprietary runtime · Licence v${request.licenseVersion}`;
  runtimeMeta.append(metaText);
  if (request.experimental) {
    const expPill = doc.createElement('span');
    expPill.textContent = 'EXPERIMENTAL';
    expPill.style.cssText =
      'font-size:10px;font-weight:700;letter-spacing:0.04em;padding:1px 6px;border-radius:999px;background:#ffedd5;color:#9a3412;border:1px solid #fdba74';
    runtimeMeta.append(expPill);
  }
  identity.append(runtimeName, runtimeMeta);
  if (request.licenseSha256) {
    const digestEl = doc.createElement('div');
    digestEl.setAttribute('data-softn-license-sha256', request.licenseSha256);
    digestEl.title = `SHA-256 of LICENSE.txt: ${request.licenseSha256}`;
    digestEl.textContent = `${PROPRIETARY_EXTENSION_LICENSE_ID} · sha256: ${request.licenseSha256.slice(0, 16)}…`;
    digestEl.style.cssText =
      'font:11px/1.3 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#64748b;margin-top:4px;word-break:break-all';
    identity.append(digestEl);
  }

  const summary = doc.createElement('div');
  summary.style.cssText =
    'padding:12px 13px;border-radius:10px;border:1px solid #e2e8f0;background:#ffffff;margin-bottom:4px';
  const summaryTitle = doc.createElement('div');
  summaryTitle.textContent =
    request.usageMode === 'commercial-evaluation'
      ? `Commercial evaluation licence (${evalDays} days max)`
      : request.usageMode === 'commercial-dev' || request.usageMode === 'commercial-production'
        ? 'Commercial runtime licence'
        : 'Free development licence';
  summaryTitle.style.cssText = 'font-size:13px;font-weight:700;color:#0f172a;margin-bottom:8px';
  summary.append(summaryTitle);

  const list = doc.createElement('ul');
  list.style.cssText = 'list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:5px;font-size:13px';
  const rows: Array<{ allowed: boolean; text: string }> = [
    { allowed: true, text: 'Personal and educational development & testing in SoftN / OAIY' },
    { allowed: true, text: `Single org-wide technical evaluation (${evalDays} days max, non-production; ongoing commercial development requires a licence)` },
    { allowed: true, text: 'Offline development, caching and local serving for authorised testing' },
    { allowed: false, text: 'Unauthorised public or production hosting (commercial or non-commercial)' },
    { allowed: false, text: 'Unauthorised redistribution, mirroring or runtime-as-a-service' },
  ];
  for (const row of rows) {
    const li = doc.createElement('li');
    li.style.cssText = 'display:flex;align-items:flex-start;gap:8px;color:#1e293b';
    const icon = doc.createElement('span');
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = row.allowed ? '✓' : '✕';
    icon.style.cssText = row.allowed
      ? 'font-weight:700;color:#15803d;flex:0 0 auto;width:14px'
      : 'font-weight:700;color:#b91c1c;flex:0 0 auto;width:14px';
    const label = doc.createElement('span');
    label.textContent = row.text;
    li.append(icon, label);
    list.append(li);
  }
  summary.append(list);

  const ownNote = doc.createElement('p');
  ownNote.textContent =
    'Licensor: Website Live Pty Ltd (ABN 71 656 677 280, ACN 656 677 280 · effective 2026-12-09 · NSW, Australia law subject to mandatory statutory rights). Your apps, code and data remain yours and may be sold independently without runtime bundling. SoftN Core and ZIPP Core remain Apache-2.0.';
  ownNote.style.cssText = 'margin:10px 0 8px;font-size:12px;color:#334155';
  summary.append(ownNote);

  if (request.experimental) {
    const expNote = doc.createElement('p');
    expNote.textContent =
      'Experimental research runtime: supports only authorised, unencrypted ARM64 binaries targeting the documented subset. Encrypted App Store IPAs are refused; no DRM decryption or Apple SDK binaries are included.';
    expNote.style.cssText =
      'margin:0 0 8px;padding:8px 10px;border-radius:8px;background:#fff7ed;border:1px solid #fed7aa;color:#9a3412;font-size:12px';
    summary.append(expNote);
  }

  const linksRow = doc.createElement('div');
  linksRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:12px;font-size:12px';
  const readLink = doc.createElement('a');
  readLink.href = licenseUrl;
  readLink.target = '_blank';
  readLink.rel = 'noopener noreferrer';
  readLink.setAttribute('data-softn-license-link', '');
  readLink.textContent = 'Read proprietary runtime licence';
  readLink.style.cssText = 'color:#1d4ed8;text-decoration:underline;font-weight:500';
  linksRow.append(readLink);
  if (localLicUrl) {
    const localLink = doc.createElement('a');
    localLink.href = localLicUrl;
    localLink.target = '_blank';
    localLink.rel = 'noopener noreferrer';
    localLink.textContent = 'View packaged LICENSE.txt';
    localLink.style.cssText = 'color:#475569;text-decoration:underline';
    linksRow.append(localLink);
  }
  summary.append(linksRow);

  const checksWrap = doc.createElement('div');
  checksWrap.style.cssText = 'display:flex;flex-direction:column;gap:6px;margin-bottom:10px';

  const makeCheck = (name: string, labelText: string): HTMLInputElement => {
    const label = doc.createElement('label');
    label.style.cssText =
      'display:flex;align-items:flex-start;gap:8px;font-size:13px;color:#0f172a;cursor:pointer;user-select:none';
    const input = doc.createElement('input');
    input.type = 'checkbox';
    input.name = name;
    input.setAttribute(`data-softn-license-${name}`, '');
    input.style.cssText = 'margin-top:3px;cursor:pointer;accent-color:#0f172a';
    const span = doc.createElement('span');
    span.textContent = labelText;
    label.append(input, span);
    checksWrap.append(label);
    return input;
  };

  const acceptCheck = makeCheck(
    'accept',
    'I have read and accept the full runtime licence (and have authority to bind my organisation if accepting on its behalf).'
  );
  const commercialCheck = makeCheck('commercial', 'I require commercial licensing.');

  const commercialHint = doc.createElement('div');
  commercialHint.hidden = true;
  commercialHint.style.cssText =
    'padding:8px 10px;border-radius:8px;background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a;font-size:12px;margin-bottom:14px';
  commercialHint.textContent = `FormLogic paid plans include hosted commercial rights. Annual self-hosted, Enterprise, and OEM licences are available at ${commercialUrl}.`;

  const actions = doc.createElement('div');
  actions.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center';

  const acceptBtn = doc.createElement('button');
  acceptBtn.type = 'button';
  acceptBtn.disabled = true;
  acceptBtn.setAttribute('data-softn-license-confirm', '');
  acceptBtn.textContent = 'Accept licence to continue';
  acceptBtn.style.cssText = [
    'flex:1 1 auto',
    'padding:9px 14px',
    'border-radius:8px',
    'border:1px solid #0f172a',
    'background:#0f172a',
    'color:#ffffff',
    'font:600 13px/1.2 inherit',
    'cursor:not-allowed',
    'opacity:0.45',
  ].join(';');

  const exploreLink = doc.createElement('a');
  exploreLink.href = commercialUrl;
  exploreLink.target = '_blank';
  exploreLink.rel = 'noopener noreferrer';
  exploreLink.setAttribute('data-softn-license-explore', '');
  exploreLink.textContent = 'Explore commercial licensing';
  exploreLink.style.cssText = [
    'padding:9px 12px',
    'border-radius:8px',
    'border:1px solid #cbd5e1',
    'background:#ffffff',
    'color:#0f172a',
    'font:500 13px/1.2 inherit',
    'text-decoration:none',
    'text-align:center',
  ].join(';');
  if (options.onExploreCommercial) {
    exploreLink.addEventListener('click', (ev) => {
      ev.preventDefault();
      options.onExploreCommercial?.(commercialUrl);
    });
  }

  const cancelBtn = doc.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.setAttribute('data-softn-license-cancel', '');
  cancelBtn.textContent = 'Cancel';
  cancelBtn.style.cssText = [
    'padding:9px 12px',
    'border-radius:8px',
    'border:1px solid transparent',
    'background:transparent',
    'color:#475569',
    'font:500 13px/1.2 inherit',
    'cursor:pointer',
  ].join(';');

  const updateState = (): void => {
    acceptBtn.disabled = !acceptCheck.checked;
    acceptBtn.style.opacity = acceptCheck.checked ? '1' : '0.45';
    acceptBtn.style.cursor = acceptCheck.checked ? 'pointer' : 'not-allowed';
    commercialHint.hidden = !commercialCheck.checked;
  };
  acceptCheck.addEventListener('change', updateState);
  commercialCheck.addEventListener('change', updateState);

  const previousFocus =
    doc.activeElement instanceof HTMLElement ? doc.activeElement : null;

  let closed = false;
  const dispose = (): void => {
    if (closed) return;
    closed = true;
    doc.removeEventListener('keydown', onKeyDown);
    if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    if (previousFocus && previousFocus.isConnected && typeof previousFocus.focus === 'function') {
      try {
        previousFocus.focus({ preventScroll: true });
      } catch {
        // ignore focus restoration errors
      }
    }
  };

  const getFocusable = (): HTMLElement[] =>
    Array.from(
      card.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    ).filter((el) => !el.hidden);

  const isOverlayVisible = (): boolean => {
    if (!overlay.isConnected) return false;
    // In jsdom getClientRects() returns empty; check explicit hidden ancestors there.
    const view = doc.defaultView;
    if (typeof overlay.getClientRects === 'function' && view && !/jsdom/i.test(view.navigator?.userAgent ?? '')) {
      if (overlay.getClientRects().length === 0) return false;
    }
    return true;
  };

  const onKeyDown = (ev: KeyboardEvent): void => {
    if (!isOverlayVisible()) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      dispose();
      options.onCancel();
      return;
    }
    if (ev.key === 'Tab') {
      const focusable = getFocusable();
      if (focusable.length === 0) return;
      const root = overlay.getRootNode();
      const active =
        root instanceof ShadowRoot
          ? root.activeElement
          : doc.activeElement;
      const idx = active instanceof HTMLElement ? focusable.indexOf(active) : -1;
      // Explicitly advance focus across the dialog's focusable elements so Tab / Shift+Tab
      // remains deterministic inside closed ShadowRoot containers across all Chromium WebViews.
      ev.preventDefault();
      ev.stopImmediatePropagation();
      const nextIdx =
        idx === -1
          ? (ev.shiftKey ? focusable.length - 1 : 0)
          : (idx + (ev.shiftKey ? -1 : 1) + focusable.length) % focusable.length;
      focusable[nextIdx].focus();
    }
  };
  doc.addEventListener('keydown', onKeyDown);

  acceptBtn.addEventListener('click', () => {
    if (!acceptCheck.checked || closed) return;
    const record = createExtensionLicenseAcceptanceRecord({
      runtimeId: request.runtimeId,
      runtimeVersion: request.runtimeVersion,
      hostKind: request.hostKind,
      licenseVersion: request.licenseVersion,
      licenseSha256: request.licenseSha256,
      usageMode: request.usageMode,
      commercialRequested: commercialCheck.checked,
    });
    dispose();
    options.onAccept(record);
  });

  cancelBtn.addEventListener('click', () => {
    if (closed) return;
    dispose();
    options.onCancel();
  });

  const bodyScroll = doc.createElement('div');
  bodyScroll.setAttribute('data-softn-license-body', '');
  bodyScroll.style.cssText =
    'flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding-right:2px';
  bodyScroll.append(identity, summary);

  const footer = doc.createElement('div');
  footer.setAttribute('data-softn-license-footer', '');
  footer.style.cssText =
    'flex:0 0 auto;margin-top:10px;padding-top:10px;border-top:1px solid #e2e8f0';

  actions.append(acceptBtn, exploreLink, cancelBtn);
  footer.append(checksWrap, commercialHint, actions);
  card.append(header, bodyScroll, footer);
  overlay.append(card);
  queueMicrotask(() => {
    if (!closed && typeof acceptCheck.focus === 'function') {
      try {
        acceptCheck.focus({ preventScroll: true });
      } catch {
        // ignore focus failures in non-interactive DOM environments
      }
    }
  });

  return { element: overlay, dispose };
}

/**
 * Mount the interactive licence acceptance dialog into `container` and resolve
 * with the recorded `ExtensionLicenseAcceptanceRecord`, or reject with
 * `ExtensionRuntimeError('license-not-accepted', ...)` if cancelled or aborted.
 */
export function promptExtensionLicenseAcceptance(
  doc: Document,
  container: HTMLElement,
  options: {
    request: ExtensionLicensePromptRequest;
    signal?: AbortSignal;
    onExploreCommercial?: (url: string) => void;
  }
): Promise<ExtensionLicenseAcceptanceRecord> {
  const { request, signal } = options;
  if (signal?.aborted) {
    return Promise.reject(
      new ExtensionRuntimeError(
        'license-not-accepted',
        `Licence acceptance for "${request.runtimeId}" was cancelled.`,
        { runtimeId: request.runtimeId }
      )
    );
  }
  return new Promise<ExtensionLicenseAcceptanceRecord>((resolve, reject) => {
    let settled = false;
    const onAbort = (): void => {
      if (settled) return;
      settled = true;
      rendered.dispose();
      reject(
        new ExtensionRuntimeError(
          'license-not-accepted',
          `Licence acceptance for "${request.runtimeId}" was cancelled.`,
          { runtimeId: request.runtimeId }
        )
      );
    };
    const rendered = renderExtensionLicensePrompt(doc, {
      request,
      onExploreCommercial: options.onExploreCommercial,
      onAccept: (record) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        resolve(record);
      },
      onCancel: () => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        reject(
          new ExtensionRuntimeError(
            'license-not-accepted',
            `User declined the proprietary runtime licence (${PROPRIETARY_EXTENSION_LICENSE_ID} v${request.licenseVersion}) for "${request.runtimeId}".`,
            { runtimeId: request.runtimeId }
          )
        );
      },
    });
    signal?.addEventListener('abort', onAbort, { once: true });
    container.appendChild(rendered.element);
  });
}
