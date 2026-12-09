/**
 * `@softn/container/runtimes` — Public Apache-2.0 integration layer for
 * sibling proprietary ZIPP Runtime Extensions (`zipp-dotnet`, `zipp-flash`,
 * `zipp-android`, `zipp-ios`).
 *
 * Compiled runtime WASM packs are distributed separately under
 * `LicenseRef-ZIPP-Runtime-Proprietary` via `https://github.com/f2i-com/zipp-extensions`.
 */

export * from './types';
export {
  DEFAULT_EXTENSION_LICENSING,
  DEFAULT_LICENSE_ACCEPTANCE_STORAGE_PREFIX,
  DEFAULT_TRUSTED_ENTITLEMENT_KEYS,
  isAllowlistedExtensionRuntime,
  normalizeHostname,
  hostnameMatchesRule,
  formatExtensionLicensingNotice,
  createExtensionLicenseAcceptanceRecord,
  isExtensionLicenseAccepted,
  createMemoryLicenseAcceptanceStore,
  createLocalStorageLicenseAcceptanceStore,
  verifyDetachedEd25519Signature,
  verifyEntitlementToken,
  evaluateExtensionEntitlement,
  renderExtensionLicenseBar,
  renderExtensionLicensePrompt,
  promptExtensionLicenseAcceptance,
} from './licensing';
export { inspectGuestBinaryFormat, type BinarySignatureInspection } from './sniff';
export {
  inspectStandaloneApplication,
  exportExtensionSoftnBundle,
  type StandaloneImportInspection,
  type ExportExtensionBundleOptions,
  type ExportedExtensionBundle,
} from './import-export';
export {
  DEFAULT_EXTENSION_LIMITS,
  computeEffectiveCapabilities,
  extractEffectiveNetworkAllowlist,
  buildStorageNamespace,
  createScopedRuntimeContext,
} from './host-bridge';
export { ExtensionRuntimeRegistry, type ExtensionRuntimeRegistryOptions } from './registry';
export {
  mountExtensionRuntimeSession,
  getActiveExtensionSessionCount,
  getActiveRuntimeSessionCount,
  type ExtensionSessionHandle,
  type MountExtensionSessionParams,
} from './manager';
