/**
 * The CLI verifies, extracts and publishes complete releases before switching
 * catalogue.json. The browser also checks the signed registry against the
 * immutable site's release keyring. No URL, adapter, permission, resource limit
 * or trusted key is taken from the mutable catalogue.
 */
import { isAllowlistedExtensionRuntime, verifyDetachedEd25519Signature } from './licensing';
import type { DetachedEd25519Signature, ExtensionCatalogue, StagedRuntimeEntry } from './types';

interface SiteUpdates extends ExtensionCatalogue {
  registrySequence: number;
  registrySha256: string;
  registryPayload: string;
  registrySignature: DetachedEd25519Signature;
}

const stable = /^(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})$/;
function newer(version: string, pinned: string): boolean {
  if (typeof version !== 'string' || !stable.test(version) || !stable.test(pinned)) return false;
  const a = version.split('.').map(Number);
  const b = pinned.split('.').map(Number);
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

export async function verifiedSiteUpdates(pinned: ExtensionCatalogue, input: unknown) {
  const policy = pinned.updatePolicy;
  const overlay = input as Partial<SiteUpdates> | null;
  if (!overlay || !policy || !Number.isSafeInteger(policy.minSequence) ||
      typeof overlay.registryPayload !== 'string' || !overlay.registrySignature) return null;

  const result = await verifyDetachedEd25519Signature(
    new TextEncoder().encode(overlay.registryPayload), overlay.registrySignature, policy.trustedKeys, policy.revokedKeyIds
  ).catch(() => null); // Browsers without Web Crypto can still use the shipped packs.
  if (!result?.valid) return null;
  let registry;
  try { registry = JSON.parse(overlay.registryPayload); } catch { return null; }
  if (registry?.schemaVersion !== 1 || registry.repository !== pinned.repository ||
      registry.license !== pinned.license || !Number.isSafeInteger(registry.sequence) ||
      registry.sequence < policy.minSequence ||
      !Array.isArray(registry.revokedReleases)) return null;

  const revoked = (entry: StagedRuntimeEntry) => registry.revokedReleases.some(
    (record: { runtimeId: string; version: string }) =>
      record?.runtimeId === entry.runtimeId && record.version === entry.version
  );
  // A signed revocation stands independently of the mutable installation
  // index. Discard partial updates as a unit without reinstating revoked pins.
  const fallback = { ...pinned.runtimes };
  for (const entry of Object.values(fallback)) if (entry && revoked(entry)) delete fallback[entry.runtimeId];
  const shippedOnly = { catalogue: { ...pinned, runtimes: fallback }, fallback };
  if (registry.sequence === policy.minSequence || registry.sequence !== overlay.registrySequence ||
      overlay.catalogueSchemaVersion !== 1 || overlay.repository !== pinned.repository ||
      overlay.license !== pinned.license || overlay.registrySignature.payloadSha256 !== overlay.registrySha256 ||
      !overlay.runtimes || typeof overlay.runtimes !== 'object' || Array.isArray(overlay.runtimes)) return shippedOnly;
  const runtimes = { ...fallback };
  for (const [id, entry] of Object.entries(overlay.runtimes)) {
    if (!isAllowlistedExtensionRuntime(id)) return shippedOnly;
    const base = pinned.runtimes[id];
    const release = registry.runtimes?.[id];
    if (!base?.signed || !release || !entry || entry.runtimeId !== id || entry.signed !== true ||
        typeof entry.version !== 'string' || entry.version !== release.version || revoked(entry) ||
        release.adapterApiVersion !== 1 || entry.adapterApiVersion !== 1 ||
        release.tag !== entry.tag || entry.entry !== base.entry || entry.basePath !== id + '/' + entry.version + '/' ||
        typeof entry.archiveSha256 !== 'string' || typeof entry.manifestSha256 !== 'string' ||
        release.archiveSha256 !== entry.archiveSha256 || release.manifestSha256 !== entry.manifestSha256 ||
        !/^[a-f0-9]{64}$/i.test(entry.archiveSha256) || !/^[a-f0-9]{64}$/i.test(entry.manifestSha256) ||
        release.license !== base.license || release.licenseVersion !== base.licenseVersion ||
        !base.licenseSha256 || release.licenseSha256 !== base.licenseSha256 ||
        release.experimental !== base.experimental || entry.experimental !== base.experimental ||
        !policy.trustedKeys.some(key => key.keyId === release.signatureKeyId && key.status === 'active') ||
        policy.revokedKeyIds.includes(release.signatureKeyId)) return shippedOnly;

    // A fresh deployment may already ship one exact release from the last
    // successful update. Use that immutable copy and keep checking other IDs.
    if (entry.version === base.version && entry.tag === base.tag &&
        entry.manifestSha256 === base.manifestSha256 && entry.archiveSha256 === base.archiveSha256) continue;
    if (!newer(entry.version, base.version)) return shippedOnly;

    // Preserve the capabilities and the host's experimental and licence checks.
    const basePath = id + '/' + entry.version + '/';
    runtimes[id] = {
      ...base, basePath, version: entry.version, tag: release.tag,
      archiveSha256: release.archiveSha256, manifestSha256: release.manifestSha256,
      licensePath: basePath + 'LICENSE.txt', noticesPath: basePath + 'THIRD-PARTY-NOTICES.txt',
      manifestPath: basePath + 'runtime-manifest.json',
    };
  }
  return { catalogue: { ...pinned, runtimes }, fallback };
}
