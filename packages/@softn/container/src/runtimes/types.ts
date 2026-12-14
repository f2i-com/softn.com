/**
 * Types for SoftN's sibling ZIPP Runtime Extension integration layer.
 *
 * Extensions (`zipp-dotnet`, `zipp-flash`, `zipp-android`, `zipp-ios`,
 * `zipp-bi`, `zipp-office`) are managed as isolated sibling runtimes — NOT as
 * `ZippEngineTier` variants — so standard Apache-2.0 SoftN `web` and
 * `legacy-ui` containers stay unaffected and download zero extension assets.
 *
 * This module is Apache-2.0 licensed. Loaded binary runtime packs carry
 * `LicenseRef-ZIPP-Runtime-Proprietary`.
 */

import type { ExtensionRuntimeId } from '@softn/bundle-format';

export type { ExtensionRuntimeId };

export const ALLOWLISTED_EXTENSION_RUNTIME_IDS: readonly ExtensionRuntimeId[] = [
  'zipp-dotnet',
  'zipp-flash',
  'zipp-android',
  'zipp-ios',
  'zipp-bi',
  'zipp-office',
] as const;

export const PROPRIETARY_EXTENSION_LICENSE_ID = 'LicenseRef-ZIPP-Runtime-Proprietary' as const;
export const PROPRIETARY_EXTENSION_LICENSE_VERSION = '1.0' as const;
export const DEFAULT_COMMERCIAL_EVALUATION_DAYS = 30;
export const DEFAULT_EXTENSION_LICENSE_URL =
  'https://github.com/f2i-com/zipp-extensions/blob/main/LICENSE-RUNTIMES.txt';
export type ExtensionLicenseIdentifier = typeof PROPRIETARY_EXTENSION_LICENSE_ID;

export type ExtensionInputFormat =
  | 'pe-managed'
  | 'vb6'
  | 'swf'
  | 'zbc'
  | 'apk'
  | 'dex'
  | 'jar'
  | 'ipa'
  | 'macho-arm64'
  | 'pbip-zip'
  | 'bi-native'
  | 'pbix'
  | 'pbit'
  | 'vba-source'
  | 'vba-project'
  | 'vba-project-bin'
  | 'access-bundle'
  | 'mdb'
  | 'accdb'
  | 'xlsx'
  | 'xlsm'
  | 'xlsb'
  | 'xls';

export type ExtensionHostKind = 'softn' | 'oaiy' | 'formlogic' | 'self-hosted' | 'oem';

export type ExtensionUsageMode =
  | 'personal-noncommercial'
  | 'educational'
  | 'commercial-evaluation'
  | 'commercial-dev'
  | 'commercial-production';

export type EntitlementUsageClass =
  | 'personal-noncommercial'
  | 'educational'
  | 'commercial-evaluation'
  | 'commercial-dev'
  | 'formlogic-hosted'
  | 'commercial-self-hosted'
  | 'enterprise'
  | 'oem';

export interface ExtensionLicensingMetadata {
  licensor?: string;
  nonCommercialDevelopment: boolean;
  commercialEvaluationPermitted?: boolean;
  commercialEvaluationDays?: number;
  publicHostingRequiresLicense?: boolean;
  permittedDevelopmentHosts: Array<'softn' | 'oaiy'>;
  commercialLicenseRequired: boolean;
  commercialLicensingUrl: string;
  licenseUrl?: string;
  redistributionRequiresPermission: boolean;
  sourceAvailable: false;
  userCodeUnencumbered?: boolean;
}

export interface ExtensionLicenseAcceptanceRecord {
  schemaVersion: 1;
  runtimeId: ExtensionRuntimeId;
  runtimeVersion: string;
  hostKind: ExtensionHostKind;
  license: ExtensionLicenseIdentifier;
  licenseVersion: string;
  licenseSha256: string | null;
  acceptedAt: string;
  usageMode: ExtensionUsageMode;
  commercialRequested?: boolean;
}

export interface ExtensionLicenseAcceptanceStore {
  get(runtimeId: ExtensionRuntimeId): Promise<ExtensionLicenseAcceptanceRecord | null> | ExtensionLicenseAcceptanceRecord | null;
  set(record: ExtensionLicenseAcceptanceRecord): Promise<void> | void;
  remove?(runtimeId: ExtensionRuntimeId): Promise<void> | void;
  list?(): Promise<ExtensionLicenseAcceptanceRecord[]> | ExtensionLicenseAcceptanceRecord[];
}

export interface ExtensionLicensePromptRequest {
  runtimeId: ExtensionRuntimeId;
  displayName: string;
  runtimeVersion: string;
  optionalModules?: readonly string[];
  experimental: boolean;
  hostKind: ExtensionHostKind;
  usageMode: ExtensionUsageMode;
  license: ExtensionLicenseIdentifier;
  licenseVersion: string;
  licenseSha256: string | null;
  licensing: ExtensionLicensingMetadata;
  localLicenseUrl?: string;
  title?: string;
  subtitle?: string;
  /** Optional AbortSignal cancelled when the requesting mount unmounts or is superseded. */
  signal?: AbortSignal;
}

export interface ExtensionDisplayConfig {
  width?: number;
  height?: number;
  scale?: number;
  density?: number;
  darkMode?: boolean;
  fitViewport?: boolean;
}

export interface ApplicationRuntimeConfig {
  id: ExtensionRuntimeId;
  adapterApiVersion: 1;
  entry: string;
  runtimeVersion?: string;
  format?: ExtensionInputFormat;
  optionalModules?: string[];
  args?: string[];
  display?: ExtensionDisplayConfig;
  experimentalAcknowledged?: boolean;
}

export interface TrustedEd25519Key {
  keyId: string;
  algorithm: 'Ed25519';
  publicKeyBase64Url: string | null;
  status: 'active' | 'pending-owner-provisioning' | 'revoked';
}

export interface DetachedEd25519Signature {
  formatVersion: 1;
  algorithm: 'Ed25519';
  keyId: string;
  encoding: 'base64url-nopad';
  payloadSha256: string;
  signedAt: string;
  signature: string;
}

export interface EntitlementTokenEnvelope {
  tokenVersion: 1;
  algorithm: 'Ed25519';
  keyId: string;
  payloadBase64Url: string;
  signature: string;
}

export interface EntitlementClaims {
  tokenVersion: 1;
  iss: string;
  aud: ExtensionHostKind;
  licenseId: string;
  customerId: string;
  licenseeName?: string;
  licenseIdentifier: ExtensionLicenseIdentifier;
  usageClass: EntitlementUsageClass;
  allowedRuntimes: ExtensionRuntimeId[];
  allowedModules?: string[];
  allowedDomains?: string[];
  nbf?: number;
  iat: number;
  exp: number;
  offlineGraceSeconds?: number;
}

export interface EntitlementEvaluationResult {
  allowed: boolean;
  mode: 'free-noncommercial' | 'commercial-evaluation' | 'commercial-entitled' | 'denied';
  license: ExtensionLicenseIdentifier;
  reason: string;
  notice: string;
  claims?: EntitlementClaims;
  inOfflineGrace?: boolean;
}

export interface StagedRuntimeEntry {
  runtimeId: ExtensionRuntimeId;
  displayName: string;
  version: string;
  adapterApiVersion: 1;
  tag: string;
  basePath: string;
  entry: string;
  manifestPath: string;
  licensePath: string;
  noticesPath: string;
  archiveSha256: string;
  manifestSha256: string;
  signed: boolean;
  experimental: boolean;
  experimentalNotice?: string | null;
  executionModel?: 'dedicated-worker' | 'worker-with-canvas-host' | 'hybrid-worker-pending';
  formats: string[];
  optionalModules?: string[];
  capabilities: {
    supported: string[];
    defaultGranted: readonly [];
    stateSnapshot?: boolean;
    semanticUiTree?: boolean;
    audioOutput?: boolean;
    canvasRendering?: boolean;
    workerOffscreenCanvas?: boolean;
  };
  resourceDefaults?: {
    maxStepsPerDispatch?: number;
    dispatchTimeoutMs?: number;
    maxMemoryBytes?: number;
    maxGuestPackageBytes?: number;
    maxStorageBytes?: number;
    maxConcurrentSessions?: number;
  };
  sizes?: Record<string, number>;
  license: ExtensionLicenseIdentifier;
  licenseVersion?: string;
  licenseSha256?: string;
  licensing: ExtensionLicensingMetadata;
}

export interface ExtensionCatalogue {
  catalogueSchemaVersion: 1;
  /** Only a signed, site-staged catalogue opts in to operator-installed updates. */
  updatePolicy?: {
    minSequence: number;
    trustedKeys: TrustedEd25519Key[];
    revokedKeyIds: string[];
  };
  generatedAt: string;
  repository: string;
  license: ExtensionLicenseIdentifier;
  runtimes: Partial<Record<ExtensionRuntimeId, StagedRuntimeEntry>>;
}

export type ExtensionErrorCode =
  | 'unsupported-format'
  | 'version-mismatch'
  | 'integrity'
  | 'permission'
  | 'entitlement'
  | 'budget'
  | 'timeout'
  | 'crash'
  | 'lifecycle'
  | 'not-installed'
  | 'experimental-required'
  | 'license-not-accepted';

export class ExtensionRuntimeError extends Error {
  readonly code: ExtensionErrorCode;
  readonly runtimeId?: ExtensionRuntimeId;
  readonly detail?: unknown;

  constructor(
    code: ExtensionErrorCode,
    message: string,
    options?: { runtimeId?: ExtensionRuntimeId; detail?: unknown; cause?: unknown }
  ) {
    super(message);
    this.name = 'ExtensionRuntimeError';
    this.code = code;
    this.runtimeId = options?.runtimeId;
    this.detail = options?.detail;
    if (options?.cause !== undefined) {
      (this as { cause?: unknown }).cause = options.cause;
    }
  }
}

export type AuditStatus = 'supported' | 'partial' | 'blocked' | 'unsupported';

export interface AuditFinding {
  code: string;
  severity: 'info' | 'warn' | 'error';
  message: string;
}

export interface AuditReport {
  runtimeId: ExtensionRuntimeId;
  status: AuditStatus;
  format: string;
  summary: string;
  entry: string;
  findings: AuditFinding[];
  unsupportedApis?: string[];
  nativeLibraries?: string[];
  requestedCapabilities?: string[];
  experimental?: boolean;
  raw?: unknown;
}

export interface GuestPackage {
  entry: string;
  name: string;
  bytes: Uint8Array;
  format?: ExtensionInputFormat;
  files?: ReadonlyMap<string, Uint8Array>;
  optionalModules?: string[];
  args?: string[];
  display?: ExtensionDisplayConfig;
  requestedCapabilities?: string[];
}

export interface RuntimeResourceLimits {
  maxStepsPerDispatch: number;
  dispatchTimeoutMs: number;
  maxMemoryBytes: number;
  maxGuestPackageBytes: number;
  maxStorageBytes: number;
}

export interface RuntimeLogger {
  info(message: string, detail?: unknown): void;
  warn(message: string, detail?: unknown): void;
  error(message: string, detail?: unknown): void;
}

export interface RuntimeStorageScope {
  namespace: string;
  tenantId?: string;
  userId?: string;
  appId: string;
  persist: boolean;
  maxBytes: number;
}

export interface RuntimeContext {
  target: HTMLElement;
  baseUrl: string;
  sessionId: string;
  appId: string;
  hostKind: ExtensionHostKind;
  effectiveCapabilities: readonly string[];
  networkAllowlist: readonly string[];
  limits: RuntimeResourceLimits;
  storage: RuntimeStorageScope;
  signal: AbortSignal;
  logger: RuntimeLogger;
  allowExperimental?: boolean;
  display?: ExtensionDisplayConfig;
}

export interface RuntimeInput {
  type: string;
  [key: string]: unknown;
}

export interface RuntimeEvent {
  type: 'state' | 'status' | 'audit' | 'frame' | 'log' | 'storage' | 'error' | 'exited' | 'notice';
  timestamp: number;
  detail?: unknown;
}

export interface StateSnapshot {
  format: string;
  version: number;
  runtimeId: ExtensionRuntimeId;
  runtimeVersion?: string;
  createdAt: string;
  data: unknown;
}

export interface RuntimeAdapter {
  readonly id: ExtensionRuntimeId;
  readonly apiVersion: 1;
  readonly experimental?: boolean;
  mount(ctx: RuntimeContext): Promise<void>;
  audit(pkg: GuestPackage): Promise<AuditReport>;
  load(pkg: GuestPackage): Promise<void>;
  start(): Promise<void>;
  dispatch(event: RuntimeInput): Promise<void>;
  subscribe(fn: (event: RuntimeEvent) => void): () => void;
  stop(): Promise<void>;
  dispose(): Promise<void>;
  exportState?(): Promise<StateSnapshot | null>;
  importState?(state: StateSnapshot): Promise<void>;
}

export type RuntimeAdapterFactory = (options: {
  baseUrl: string;
  entry: StagedRuntimeEntry;
}) => Promise<RuntimeAdapter> | RuntimeAdapter;

export interface ExtensionHostOptions {
  /** Embedding host identity (governs free non-commercial development vs commercial entitlement checks). Default: `'softn'`. */
  hostKind?: ExtensionHostKind;
  /** Declared usage mode. Default: `'personal-noncommercial'`. */
  usageMode?: ExtensionUsageMode;
  /** Optional Ed25519-signed commercial entitlement token. Never widens sandbox capabilities. */
  entitlementToken?: EntitlementTokenEnvelope | string | null;
  /** Trusted Ed25519 entitlement verification public keys. */
  trustedEntitlementKeys?: readonly TrustedEd25519Key[];
  /** Revoked signing key IDs. */
  revokedKeyIds?: readonly string[];
  /** Explicit hostname override for domain-bound entitlements. */
  hostname?: string;
  /** Whether offline grace period may be considered for expired tokens. */
  offline?: boolean;
  /** Explicit opt-in required to mount experimental runtimes such as `zipp-ios`. */
  allowExperimental?: boolean;
  /** Trusted host prompt for one mount. An explicit allowExperimental setting takes precedence. */
  onRequestExperimental?: (runtimeId: ExtensionRuntimeId, signal: AbortSignal) => Promise<boolean>;
  /** Tenant scope for namespaced storage isolation. */
  tenantId?: string;
  /** User scope for namespaced storage isolation. */
  userId?: string;
  /** Host-policy ceiling on capabilities granted to extension runtimes (default-deny). */
  hostAllowedCapabilities?: readonly string[];
  /** Explicit override URL for same-origin `extensions/catalogue.json`. */
  catalogueUrl?: string;
  /** Explicit trusted `http(s)` or `tauri` origin required in opaque-origin frames (e.g. FormLogic `srcdoc` iframes) or Node/SSR. */
  allowedOrigin?: string;
  /** Optional expected issuer (`iss`) claim required when verifying commercial entitlement tokens. */
  expectedIssuer?: string;
  /** Show dismissible proprietary licensing / experimental notice bar in the container frame (default `true`). */
  showLicenseNotice?: boolean;
  /** Render the dismissible licensing notice bar as a single compact ellipsized line (enabled automatically for nested embedded apps). */
  compactLicenseNotice?: boolean;
  /** Render the extension stage without outer backdrop chrome so the host can frame the runtime directly (e.g. frameless desktop window or phone hardware bezel). Default: `false`. */
  frameless?: boolean;
  /** Require explicit recorded acceptance of the runtime's proprietary licence version and SHA-256 before loading the adapter (default `false` for headless programmatic callers; enable in interactive SoftN / OAIY flows). */
  requireLicenseAcceptance?: boolean;
  /** Bypass interactive prompt when the embedding host has already captured verified acceptance (e.g. server-side commercial account record). */
  preAcceptedLicense?: boolean;
  /** Optional persistence store for local licence acceptance records (defaults to `localStorage` when available). */
  licenseAcceptanceStore?: ExtensionLicenseAcceptanceStore;
  /** Optional custom handler invoked when licence acceptance is required (e.g. React modal or OAIY native dialog). */
  onRequestLicenseAcceptance?: (
    request: ExtensionLicensePromptRequest
  ) => Promise<ExtensionLicenseAcceptanceRecord | boolean | null> | ExtensionLicenseAcceptanceRecord | boolean | null;
  /** Callback fired whenever a new licence acceptance record is confirmed (e.g. to mirror to a server-side commercial audit log). */
  onLicenseAccepted?: (record: ExtensionLicenseAcceptanceRecord) => void;
  /** Reject packages whose audit status is `'blocked'` or `'unsupported'` (default `true`). */
  rejectBlocked?: boolean;
  /** Optional custom registry instance (useful for FormLogic/OAIY shared registries and tests). */
  registry?: {
    resolve(id: ExtensionRuntimeId, requestedVersion?: string): Promise<{ entry: StagedRuntimeEntry; baseUrl: string }>;
    loadAdapter(id: ExtensionRuntimeId): Promise<{ adapter: RuntimeAdapter; entry: StagedRuntimeEntry; baseUrl: string }>;
    loadAdapterFromResolved?(resolved: { entry: StagedRuntimeEntry; baseUrl: string }): Promise<{ adapter: RuntimeAdapter; entry: StagedRuntimeEntry; baseUrl: string }>;
  };
  /** Optional state snapshot to restore before `start()`. */
  initialState?: StateSnapshot | null;
  /** Maximum aggregate concurrent extension sessions allowed (default `8`). */
  maxConcurrentSessions?: number;
  /** Resource limit overrides. */
  resourceLimits?: Partial<RuntimeResourceLimits>;
  onEntitlementResult?: (result: EntitlementEvaluationResult) => void;
  onExtensionAudit?: (report: AuditReport) => void;
  onExtensionEvent?: (event: RuntimeEvent) => void;
}
