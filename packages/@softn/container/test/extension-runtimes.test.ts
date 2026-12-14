import crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { zipSync } from 'fflate';
import { validateBundleEntries, validateBundleBytes, manifestRunsInContainer } from '@softn/bundle-format';
import { ContainerArchive } from '../src/archive';
import { containerRuntimeNeeds } from '../src/runtime-needs';
import { mountSoftNContainer } from '../src/softn-app';
import {
  DEFAULT_EXTENSION_LICENSING,
  DEFAULT_TRUSTED_ENTITLEMENT_KEYS,
  ExtensionRuntimeError,
  ExtensionRuntimeRegistry,
  PROPRIETARY_EXTENSION_LICENSE_ID,
  PROPRIETARY_EXTENSION_LICENSE_VERSION,
  buildStorageNamespace,
  computeEffectiveCapabilities,
  createExtensionLicenseAcceptanceRecord,
  createLocalStorageLicenseAcceptanceStore,
  createMemoryLicenseAcceptanceStore,
  evaluateExtensionEntitlement,
  exportExtensionSoftnBundle,
  extractEffectiveNetworkAllowlist,
  formatExtensionLicensingNotice,
  getActiveExtensionSessionCount,
  hostnameMatchesRule,
  inspectGuestBinaryFormat,
  isExtensionLicenseAccepted,
  mountExtensionRuntimeSession,
  normalizeHostname,
  verifyDetachedEd25519Signature,
  verifyEntitlementToken,
  type AuditReport,
  type EntitlementClaims,
  type EntitlementTokenEnvelope,
  type ExtensionLicenseAcceptanceRecord,
  type RuntimeAdapter,
  type RuntimeContext,
  type RuntimeEvent,
  type RuntimeInput,
  type StagedRuntimeEntry,
  type StateSnapshot,
  type TrustedEd25519Key,
} from '../src/runtimes';

const SPKI_PREFIX_LENGTH = 12;

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function makeEd25519KeyPair(keyId: string): { publicKey: TrustedEd25519Key; privateKey: crypto.KeyObject } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const raw = new Uint8Array(spki.buffer, spki.byteOffset + SPKI_PREFIX_LENGTH, spki.byteLength - SPKI_PREFIX_LENGTH);
  return {
    publicKey: {
      keyId,
      algorithm: 'Ed25519',
      publicKeyBase64Url: toBase64Url(raw),
      status: 'active',
    },
    privateKey,
  };
}

function makeFakeManagedPe(): Uint8Array {
  const buf = new Uint8Array(0x200);
  const dv = new DataView(buf.buffer);
  buf[0] = 0x4d; // 'M'
  buf[1] = 0x5a; // 'Z'
  dv.setUint32(0x3c, 0x80, true); // e_lfanew
  buf[0x80] = 0x50; // 'P'
  buf[0x81] = 0x45; // 'E'
  dv.setUint16(0x80 + 20, 0xe0, true); // SizeOfOptionalHeader
  const optOff = 0x80 + 24;
  dv.setUint16(optOff, 0x10b, true); // PE32
  dv.setUint32(optOff + 92, 16, true); // NumberOfRvaAndSizes
  // Data directory #14 = COM descriptor (CLR)
  dv.setUint32(optOff + 96 + 14 * 8, 0x2008, true);
  dv.setUint32(optOff + 96 + 14 * 8 + 4, 0x48, true);
  return buf;
}

function makeFakeVb6Pe(): Uint8Array {
  const buf = new Uint8Array(0x200);
  const dv = new DataView(buf.buffer);
  buf[0] = 0x4d;
  buf[1] = 0x5a;
  dv.setUint32(0x3c, 0x80, true);
  buf[0x80] = 0x50;
  buf[0x81] = 0x45;
  dv.setUint16(0x80 + 20, 0xe0, true);
  const optOff = 0x80 + 24;
  dv.setUint16(optOff, 0x10b, true);
  const marker = new TextEncoder().encode('MSVBVM60.DLL');
  buf.set(marker, 0x180);
  return buf;
}

function makeFakeNativePe(): Uint8Array {
  const buf = new Uint8Array(0x200);
  const dv = new DataView(buf.buffer);
  buf[0] = 0x4d;
  buf[1] = 0x5a;
  dv.setUint32(0x3c, 0x80, true);
  buf[0x80] = 0x50;
  buf[0x81] = 0x45;
  dv.setUint16(0x80 + 20, 0xe0, true);
  dv.setUint16(0x80 + 24, 0x10b, true);
  return buf;
}

function makeFakeEncryptedMachO(): Uint8Array {
  const buf = new Uint8Array(64);
  const dv = new DataView(buf.buffer);
  dv.setUint32(0, 0xcffaedfe, false); // MH_MAGIC_64 (LE bytes on disk)
  dv.setUint32(16, 1, true); // ncmds = 1
  dv.setUint32(32, 0x2c, true); // LC_ENCRYPTION_INFO_64
  dv.setUint32(36, 24, true); // cmdsize
  dv.setUint32(48, 1, true); // cryptid = 1 (encrypted!)
  return buf;
}

function makeStagedEntry(
  runtimeId: StagedRuntimeEntry['runtimeId'],
  experimental = runtimeId === 'zipp-ios'
): StagedRuntimeEntry {
  return {
    runtimeId,
    displayName: runtimeId.toUpperCase(),
    version: experimental ? '0.1.0-experimental.1' : '0.1.0',
    adapterApiVersion: 1,
    tag: `${runtimeId.replace('zipp-', '')}-v0.1.0`,
    basePath: `${runtimeId}/0.1.0/`,
    entry: 'adapters/softn-adapter.js',
    manifestPath: `${runtimeId}/0.1.0/runtime-manifest.json`,
    licensePath: `${runtimeId}/0.1.0/LICENSE.txt`,
    noticesPath: `${runtimeId}/0.1.0/THIRD-PARTY-NOTICES.txt`,
    archiveSha256: 'a'.repeat(64),
    manifestSha256: 'b'.repeat(64),
    signed: true,
    experimental,
    formats: runtimeId === 'zipp-dotnet' ? ['pe-managed', 'vb6'] : ['swf'],
    capabilities: { supported: ['storage', 'net'], defaultGranted: [] },
    license: PROPRIETARY_EXTENSION_LICENSE_ID,
    licensing: { ...DEFAULT_EXTENSION_LICENSING },
  };
}

function makeStubAdapter(
  id: StagedRuntimeEntry['runtimeId'],
  auditStatus: AuditReport['status'] = 'supported'
) {
  const events: string[] = [];
  let savedState: StateSnapshot | null = null;
  let capturedCtx: RuntimeContext | null = null;
  const subs = new Set<(e: RuntimeEvent) => void>();
  let disposeCount = 0;

  const adapter: RuntimeAdapter = {
    id,
    apiVersion: 1,
    experimental: id === 'zipp-ios',
    async mount(ctx) {
      capturedCtx = ctx;
      events.push('mount');
      const div = ctx.target.ownerDocument.createElement('div');
      div.setAttribute('data-stub-runtime', id);
      div.textContent = `Mounted ${id}`;
      ctx.target.appendChild(div);
    },
    async audit(pkg) {
      events.push(`audit:${pkg.entry}`);
      return {
        runtimeId: id,
        status: auditStatus,
        format: pkg.format ?? 'pe-managed',
        summary: `Stub audit ${auditStatus}`,
        entry: pkg.entry,
        findings: [],
        experimental: id === 'zipp-ios',
      };
    },
    async load(pkg) {
      events.push(`load:${pkg.entry}:${pkg.bytes.byteLength}`);
    },
    async start() {
      events.push('start');
      for (const fn of subs) fn({ type: 'state', timestamp: Date.now(), detail: { state: 'running' } });
    },
    async dispatch(input: RuntimeInput) {
      events.push(`dispatch:${input.type}`);
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    async stop() {
      events.push('stop');
    },
    async exportState() {
      return (
        savedState ?? {
          format: `${id}-storage-v1`,
          version: 1,
          runtimeId: id,
          createdAt: new Date().toISOString(),
          data: { counter: 42 },
        }
      );
    },
    async importState(state) {
      savedState = state;
      events.push(`importState:${state.format}`);
    },
    async dispose() {
      disposeCount += 1;
      events.push('dispose');
      subs.clear();
    },
  };

  return {
    adapter,
    events,
    getContext: () => capturedCtx,
    getDisposeCount: () => disposeCount,
  };
}

describe('ZIPP Runtime Extensions — signature sniffing & bundle format', () => {
  it('identifies managed PE, Classic VB6, SWF, DEX, ZBC, and rejects native PE & encrypted Mach-O', () => {
    const managed = inspectGuestBinaryFormat(makeFakeManagedPe(), 'Inventory.exe');
    expect(managed.detected).toBe(true);
    expect(managed.runtimeId).toBe('zipp-dotnet');
    expect(managed.format).toBe('pe-managed');

    const vb6 = inspectGuestBinaryFormat(makeFakeVb6Pe(), 'LegacyCalc.exe');
    expect(vb6.detected).toBe(true);
    expect(vb6.runtimeId).toBe('zipp-dotnet');
    expect(vb6.format).toBe('vb6');
    expect(vb6.optionalModules).toEqual(['vb6']);

    const native = inspectGuestBinaryFormat(makeFakeNativePe(), 'notepad-native.exe');
    expect(native.detected).toBe(false);
    expect(native.runtimeId).toBeNull();

    const swf = inspectGuestBinaryFormat(new Uint8Array([0x43, 0x57, 0x53, 10, 0, 0, 0, 0]), 'game.swf');
    expect(swf.detected).toBe(true);
    expect(swf.runtimeId).toBe('zipp-flash');
    expect(swf.format).toBe('swf');

    expect(inspectGuestBinaryFormat(new TextEncoder().encode('ZBC2test'), 'movie.zbc'))
      .toMatchObject({ detected: true, format: 'zbc', runtimeId: 'zipp-flash' });
    expect(inspectGuestBinaryFormat(new TextEncoder().encode('ZBC9test'), 'movie.zbc').detected).toBe(false);
    const dex = inspectGuestBinaryFormat(new Uint8Array([0x64, 0x65, 0x78, 0x0a, 0x30, 0x33, 0x35, 0x00]), 'classes.dex');
    expect(dex.detected).toBe(true);
    expect(dex.runtimeId).toBe('zipp-android');
    expect(dex.format).toBe('dex');

    const encIos = inspectGuestBinaryFormat(makeFakeEncryptedMachO(), 'EncryptedApp');
    expect(encIos.detected).toBe(false);
    expect(encIos.encrypted).toBe(true);
  });

  it('rejects guest-supplied remote adapter URLs and non-allowlisted runtime IDs', async () => {
    const enc = new TextEncoder();
    const badEntries = new Map<string, Uint8Array>([
      [
        'manifest.json',
        enc.encode(
          JSON.stringify({
            engine: 2,
            name: 'Evil',
            version: '1.0.0',
            applicationRuntime: {
              id: 'zipp-dotnet',
              adapterApiVersion: 1,
              entry: 'app/Test.exe',
              adapterUrl: 'https://evil.example/adapter.js',
            },
          })
        ),
      ],
      ['app/Test.exe', makeFakeManagedPe()],
    ]);
    const res = validateBundleEntries(badEntries);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.includes('disallowed field "adapterUrl"'))).toBe(true);

    const zipBytes = zipSync(Object.fromEntries(badEntries));
    const bytesCheck = validateBundleBytes(zipBytes);
    expect(bytesCheck.valid).toBe(false);

    const badUrlManifest = {
      engine: 2,
      name: 'RemoteEntry',
      version: '1.0.0',
      applicationRuntime: {
        id: 'zipp-dotnet',
        adapterApiVersion: 1,
        entry: 'https://evil.example/app.exe',
      },
    };
    const res2 = validateBundleEntries({ 'manifest.json': enc.encode(JSON.stringify(badUrlManifest)) });
    expect(res2.valid).toBe(false);
    expect(res2.errors.some((e) => e.includes('relative path'))).toBe(true);
  });

  it('exports a valid portable .softn archive with default-deny permissions and detects mode=extension before HTML', async () => {
    const exported = await exportExtensionSoftnBundle({
      name: 'Inventory Manager',
      version: '1.2.0',
      fileName: 'Inventory.exe',
      bytes: makeFakeManagedPe(),
      runtimeVersion: '0.1.0',
      dependencies: { 'config.json': new TextEncoder().encode('{"currency":"AUD"}') },
    });
    expect(exported.validation.valid).toBe(true);
    expect(manifestRunsInContainer(exported.manifest)).toBe(true);
    expect(exported.licensingNotice).toContain(PROPRIETARY_EXTENSION_LICENSE_ID);

    const archive = await ContainerArchive.open(exported.bytes);
    expect(archive.manifest.mode).toBe('extension');
    expect(archive.manifest.applicationRuntime?.id).toBe('zipp-dotnet');
    expect(archive.manifest.applicationRuntime?.entry).toBe('app/Inventory.exe');
    expect(archive.requestedCapabilities).toEqual([]);
    archive.dispose();

    const needs = await containerRuntimeNeeds(exported.bytes);
    expect(needs.applicationRuntime).toBe('zipp-dotnet');
    expect(needs.tiers).toEqual([]); // zero ZIPP JS VM engine preloaded!
  });
});

describe('Signed website runtime updates', () => {
  const origin = 'https://softn.test';
  const runtimeUrl = '/shared/container-runtime/012345abcdef/';
  const key = makeEd25519KeyPair('site-release');
  const pin = { ...makeStagedEntry('zipp-flash'), licenseVersion: '1.1', licenseSha256: 'a'.repeat(64) };
  const dotnet = { ...makeStagedEntry('zipp-dotnet'), licenseVersion: pin.licenseVersion, licenseSha256: pin.licenseSha256 };
  const adapter = 'export function createRuntimeAdapter() {}';
  const hash = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
  const manifest = JSON.stringify({
    manifestSchemaVersion: 1, runtimeId: 'zipp-flash', runtimeVersion: '0.1.1',
    adapterApiVersion: 1, entry: pin.entry,
    files: [{ path: pin.entry, bytes: adapter.length, sha256: hash(adapter) }],
  });
  const pinned = {
    catalogueSchemaVersion: 1, repository: 'https://github.com/f2i-com/zipp-extensions', license: pin.license,
    updatePolicy: { minSequence: 5, trustedKeys: [key.publicKey], revokedKeyIds: [] },
    runtimes: { 'zipp-flash': pin, 'zipp-dotnet': dotnet },
  };
  function signed(sequence = 6, revokedReleases: unknown[] = []) {
    const update = { ...pin, version: '0.1.1', basePath: 'zipp-flash/0.1.1/', tag: 'flash-v0.1.1',
      manifestSha256: hash(manifest), archiveSha256: 'd'.repeat(64) };
    const registryPayload = JSON.stringify({
      schemaVersion: 1, sequence, repository: pinned.repository, license: pinned.license, revokedReleases,
      runtimes: {
        'zipp-flash': { ...update, signatureKeyId: key.publicKey.keyId },
        'zipp-dotnet': { ...dotnet, signatureKeyId: key.publicKey.keyId },
      },
    });
    const bytes = Buffer.from(registryPayload);
    const registrySha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    return {
      catalogueSchemaVersion: 1, repository: pinned.repository, license: pinned.license, registrySequence: sequence,
      registryPayload, registrySha256, runtimes: { 'zipp-flash': update },
      registrySignature: {
        formatVersion: 1, algorithm: 'Ed25519', encoding: 'base64url-nopad', keyId: key.publicKey.keyId,
        signature: crypto.sign(null, bytes, key.privateKey).toString('base64url'), payloadSha256: registrySha256,
      },
    };
  }
  function host(updates: unknown, baseline: unknown = pinned, assets: Partial<Record<'manifest' | 'adapter', string | null>> = {}) {
    const requests: string[] = [];
    const registry = new ExtensionRuntimeRegistry({
      runtimeUrl, allowedOrigin: origin, fetch: async (input, init) => {
        requests.push(String(input));
        if (String(input).startsWith(origin + '/zipp-updates/zipp-flash/0.1.1/')) {
          if (init?.cache !== 'force-cache' || init.redirect !== 'error' || !init.signal) throw new Error('Expected bounded check.');
          const path = String(input).endsWith('/runtime-manifest.json') ? 'manifest' : 'adapter';
          const value = { manifest, adapter, ...assets }[path];
          return value === null ? new Response(null, { status: 404 }) : new Response(value);
        }
        const installed = String(input) === origin + '/zipp-updates/catalogue.json';
        if (installed && init?.cache !== 'no-store') throw new Error('Cached update index');
        return new Response(JSON.stringify(installed ? updates : baseline));
      },
    });
    return { registry, requests };
  }

  it('resolves a signed update alongside shipped exact versions without changing host privileges', async () => {
    const overlay = signed();
    overlay.runtimes['zipp-flash'].capabilities = { supported: ['camera'], defaultGranted: [] };
    const { registry, requests } = host(overlay);
    await registry.listInstalled();
    expect(requests.length).toBe(2);
    const [latest, exact] = await Promise.all([registry.resolve('zipp-flash'), registry.resolve('zipp-flash', '0.1.1')]);
    expect(exact.baseUrl).toEqual(latest.baseUrl);
    expect(latest.baseUrl).toBe(origin + '/zipp-updates/zipp-flash/0.1.1/');
    expect(latest.entry.capabilities.supported).toEqual(['storage', 'net']);
    expect((await registry.resolve('zipp-flash', '0.1.0')).baseUrl).toBe(origin + runtimeUrl + 'extensions/' + pin.basePath);
    expect((await registry.resolve('zipp-dotnet')).baseUrl).toBe(origin + runtimeUrl + 'extensions/zipp-dotnet/0.1.0/');
    expect(requests).toEqual([origin + runtimeUrl + 'extensions/catalogue.json', origin + '/zipp-updates/catalogue.json',
      latest.baseUrl + 'runtime-manifest.json', latest.baseUrl + pin.entry]);
    registry.invalidateCatalogue();
    await registry.listInstalled();
    expect(requests.length).toBe(6);
  });

  it('keeps signed revocations when an unrelated overlay is stale, incomplete or malformed', async () => {
    const revoked = signed(6, [{ runtimeId: 'zipp-dotnet', version: dotnet.version }]);
    for (const invalid of [
      { ...revoked, runtimes: null }, { ...revoked, registrySequence: 5 },
      { ...revoked, runtimes: { ...revoked.runtimes, 'zipp-unknown': null } },
      { ...revoked, runtimes: { 'zipp-flash': { ...pin, version: '0.0.9' } } },
    ]) {
      const { registry } = host(invalid);
      expect((await registry.resolve('zipp-flash')).entry.version).toBe(pin.version);
      await expect(registry.resolve('zipp-dotnet', dotnet.version)).rejects.toMatchObject({ code: 'not-installed' });
      expect((await registry.listInstalled()).map(r => r.runtimeId)).toEqual(['zipp-flash']);
    }
    const unsigned = host({ ...revoked, registrySignature: null });
    expect((await unsigned.registry.resolve('zipp-dotnet')).entry.version).toBe(dotnet.version);
  });

  it('keeps unrelated updates when a new deployment already ships an identical release', async () => {
    const overlay = signed();
    const combined = { ...overlay, runtimes: { ...overlay.runtimes, 'zipp-dotnet': dotnet } };
    const { registry } = host(combined);
    expect((await registry.resolve('zipp-flash')).entry.version).toBe('0.1.1');
    expect((await registry.resolve('zipp-dotnet')).baseUrl).toBe(origin + runtimeUrl + 'extensions/' + dotnet.basePath);
    const conflict = host(combined, { ...pinned, runtimes: { ...pinned.runtimes,
      'zipp-dotnet': { ...dotnet, archiveSha256: '8'.repeat(64) } } });
    expect((await conflict.registry.resolve('zipp-flash')).entry.version).toBe(pin.version);
  });

  it('preflights the selected manifest and adapter and only falls back for unpinned, unrevoked apps', async () => {
    for (const assets of [{ manifest: null }, { manifest: manifest + ' ' }, { adapter: null },
      { adapter: adapter.replace('function', 'FUNCTION') }, { adapter: adapter + ' ' }]) {
      const { registry, requests } = host(signed(), pinned, assets);
      expect((await registry.resolve('zipp-flash', pin.version)).entry.version).toBe(pin.version);
      expect(requests.length).toBe(2);
      expect((await registry.resolve('zipp-flash')).entry.version).toBe(pin.version);
      await expect(registry.resolve('zipp-flash', '0.1.1')).rejects.toMatchObject({ code: 'integrity' });
      await expect(registry.resolve('zipp-flash', '0.1.9')).rejects.toMatchObject({ code: 'version-mismatch' });
      expect(requests.length).toBe('manifest' in assets ? 3 : 4);
      const revoked = host(signed(6, [{ runtimeId: 'zipp-flash', version: pin.version }]), pinned, assets);
      await expect(revoked.registry.resolve('zipp-flash')).rejects.toMatchObject({ code: 'integrity' });
    }
  });

  it('falls back on missing or tampered overlays without accepting new paths, stale versions or revoked releases', async () => {
    const good = signed();
    const changed = (changes: object) => ({ ...good, runtimes: { 'zipp-flash': { ...good.runtimes['zipp-flash'], ...changes } } });
    for (const invalid of [
      null, {}, signed(4), signed(5), signed(6, [{ runtimeId: 'zipp-flash', version: '0.1.1' }]),
      { ...good, registryPayload: good.registryPayload + ' ' }, { ...good, registrySha256: '0'.repeat(64) },
      { ...good, registrySignature: { ...good.registrySignature, signature: 'AAAA' } },
      changed({ manifestSha256: 'f'.repeat(64) }), changed({ archiveSha256: 'e'.repeat(64) }),
      changed({ basePath: 'elsewhere/' }), changed({ entry: 'alternate.js' }), changed({ signed: false }),
    ]) {
      expect((await host(invalid).registry.resolve('zipp-flash')).entry.version).toBe(pin.version);
    }
    const { registry, requests } = host(good, { ...pinned, updatePolicy: undefined });
    expect((await registry.resolve('zipp-flash')).entry.version).toBe(pin.version);
    expect(requests.length).toBe(1);
  });
});

describe('ZIPP Runtime Extensions — licensing, Ed25519 signatures & entitlements', () => {
  it('verifies detached Ed25519 signature over exact raw UTF-8 bytes and rejects altered/revoked', async () => {
    const { publicKey, privateKey } = makeEd25519KeyPair('rel-2026');
    const raw = new TextEncoder().encode('{"runtimeId":"zipp-dotnet","v":1}\n');
    const sigBytes = crypto.sign(null, raw, privateKey);
    const envelope = {
      formatVersion: 1 as const,
      algorithm: 'Ed25519' as const,
      keyId: 'rel-2026',
      encoding: 'base64url-nopad' as const,
      payloadSha256: crypto.createHash('sha256').update(raw).digest('hex'),
      signedAt: '2026-12-09T00:00:00Z',
      signature: toBase64Url(new Uint8Array(sigBytes.buffer, sigBytes.byteOffset, sigBytes.byteLength)),
    };
    expect((await verifyDetachedEd25519Signature(raw, envelope, [publicKey])).valid).toBe(true);
    const mutated = new TextEncoder().encode('{"runtimeId":"zipp-dotnet", "v":1}\n');
    expect((await verifyDetachedEd25519Signature(mutated, envelope, [publicKey])).valid).toBe(false);
    expect((await verifyDetachedEd25519Signature(raw, envelope, [publicKey], ['rel-2026'])).valid).toBe(false);
  });

  it('enforces free non-commercial, evaluation, commercial entitlement claims, domain, expiry & offline grace', async () => {
    expect(normalizeHostname('https://Portal.Acme.COM:443/app')).toBe('portal.acme.com');
    expect(hostnameMatchesRule('a.acme.com', '*.acme.com')).toBe(true);
    expect(hostnameMatchesRule('x.y.acme.com', '*.acme.com')).toBe(false);
    expect(hostnameMatchesRule('anything.com', '*')).toBe(false);

    const free = await evaluateExtensionEntitlement({
      runtimeId: 'zipp-dotnet',
      hostKind: 'softn',
      usageMode: 'personal-noncommercial',
    });
    expect(free.allowed).toBe(true);
    expect(free.mode).toBe('free-noncommercial');

    const evalRes = await evaluateExtensionEntitlement({
      runtimeId: 'zipp-flash',
      hostKind: 'oaiy',
      usageMode: 'commercial-evaluation',
    });
    expect(evalRes.allowed).toBe(true);
    expect(evalRes.mode).toBe('commercial-evaluation');

    const denied = await evaluateExtensionEntitlement({
      runtimeId: 'zipp-dotnet',
      hostKind: 'formlogic',
      usageMode: 'commercial-production',
      hostname: 'app.acme.com',
    });
    expect(denied.allowed).toBe(false);

    const { publicKey, privateKey } = makeEd25519KeyPair('ent-2026');
    const now = 1_800_000_000;
    const payload = new TextEncoder().encode(
      JSON.stringify({
        tokenVersion: 1,
        iss: 'https://formlogic.com',
        aud: 'self-hosted',
        licenseId: 'LIC-001',
        customerId: 'CUST-1',
        licenseIdentifier: PROPRIETARY_EXTENSION_LICENSE_ID,
        usageClass: 'commercial-self-hosted',
        allowedRuntimes: ['zipp-dotnet'],
        allowedDomains: ['app.acme.com'],
        iat: now - 10,
        exp: now + 600,
        offlineGraceSeconds: 3600,
      })
    );
    const tokenSig = crypto.sign(null, payload, privateKey);
    const token = {
      tokenVersion: 1 as const,
      algorithm: 'Ed25519' as const,
      keyId: 'ent-2026',
      payloadBase64Url: toBase64Url(payload),
      signature: toBase64Url(new Uint8Array(tokenSig.buffer, tokenSig.byteOffset, tokenSig.byteLength)),
    };

    const allowed = await evaluateExtensionEntitlement({
      runtimeId: 'zipp-dotnet',
      hostKind: 'self-hosted',
      usageMode: 'commercial-production',
      hostname: 'app.acme.com',
      token,
      trustedKeys: [publicKey],
      nowUnixSeconds: now,
    });
    expect(allowed.allowed).toBe(true);
    expect(allowed.mode).toBe('commercial-entitled');

    // Wrong domain, wrong audience, expired online fail; expired offline within grace passes
    expect((await verifyEntitlementToken(token, [publicKey], { runtimeId: 'zipp-dotnet', audience: 'self-hosted', hostname: 'other.com', nowUnixSeconds: now })).valid).toBe(false);
    expect((await verifyEntitlementToken(token, [publicKey], { runtimeId: 'zipp-dotnet', audience: 'formlogic', hostname: 'app.acme.com', nowUnixSeconds: now })).valid).toBe(false);
    expect((await verifyEntitlementToken(token, [publicKey], { runtimeId: 'zipp-dotnet', audience: 'self-hosted', hostname: 'app.acme.com', nowUnixSeconds: now + 1000, offline: false })).valid).toBe(false);
    expect((await verifyEntitlementToken(token, [publicKey], { runtimeId: 'zipp-dotnet', audience: 'self-hosted', hostname: 'app.acme.com', nowUnixSeconds: now + 1000, offline: true })).valid).toBe(true);

    expect(formatExtensionLicensingNotice('zipp-ios', undefined, true)).toContain('EXPERIMENTAL');
  });

  it('intersects capabilities strictly (default-deny) and isolates storage namespaces per tenant/user/app', () => {
    const eff = computeEffectiveCapabilities({
      requested: ['net', 'storage', 'camera'],
      runtimeSupported: ['net', 'storage'],
      hostAllowed: ['storage'],
      userGranted: ['net', 'storage', 'camera'],
    });
    expect(eff).toEqual(['storage']);

    const nsA = buildStorageNamespace({ tenantId: 't1', userId: 'u1', appId: 'app1', runtimeId: 'zipp-dotnet' });
    const nsB = buildStorageNamespace({ tenantId: 't2', userId: 'u1', appId: 'app1', runtimeId: 'zipp-dotnet' });
    expect(nsA).not.toBe(nsB);
  });
});

describe('ZIPP Runtime Extensions — container mount lifecycle & isolation', () => {
  it('mounts, audits, shows licensing disclosure bar, round-trips state, and disposes cleanly', async () => {
    const fetchSpy = vi.fn();
    const registry = new ExtensionRuntimeRegistry({ runtimeUrl: '/runtime/', fetch: fetchSpy as unknown as typeof fetch });
    const stub = makeStubAdapter('zipp-dotnet', 'supported');
    registry.registerPack(makeStagedEntry('zipp-dotnet'), '/runtime/extensions/zipp-dotnet/0.1.0/');
    registry.registerAdapterFactory('zipp-dotnet', () => stub.adapter);

    const exported = await exportExtensionSoftnBundle({
      name: 'WinForms Demo',
      fileName: 'Demo.exe',
      bytes: makeFakeManagedPe(),
    });

    const hostEl = document.createElement('div');
    document.body.appendChild(hostEl);
    const beforeCount = getActiveExtensionSessionCount();

    const handle = await mountSoftNContainer(hostEl, {
      source: exported.bytes,
      extensionRuntime: {
        registry,
        hostKind: 'softn',
        usageMode: 'personal-noncommercial',
        tenantId: 'tenant-a',
        userId: 'user-1',
        initialState: {
          format: 'zipp-dotnet-storage-v1',
          version: 1,
          runtimeId: 'zipp-dotnet',
          createdAt: '2026-12-09T00:00:00Z',
          data: { restored: true },
        },
      },
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(handle.manifest.mode).toBe('extension');
    expect(handle.extensionSession?.runtimeId).toBe('zipp-dotnet');
    expect(handle.extensionSession?.entitlement.mode).toBe('free-noncommercial');
    expect(handle.extensionSession?.effectiveCapabilities).toEqual([]);
    expect(getActiveExtensionSessionCount()).toBe(beforeCount + 1);

    // Licensing disclosure bar is mounted in frameRoot (not guest viewport)
    const bar = handle.frameRoot.querySelector('[data-softn-extension-notice="zipp-dotnet"]');
    expect(bar).not.toBeNull();
    expect(bar?.textContent).toContain(PROPRIETARY_EXTENSION_LICENSE_ID);

    // Guest rendered inside closed viewport
    expect(handle.shadowRoot.querySelector('[data-stub-runtime="zipp-dotnet"]')).not.toBeNull();

    // Scoped storage namespace isolated per tenant/user
    expect(stub.getContext()?.storage.namespace).toContain('tenant-a:user-1');

    // Host visibility is not a WinForms control event.
    handle.setActive(true);
    handle.setActive(false);
    handle.setActive(true);
    // Dispatch & state export
    await handle.extensionSession!.dispatch({ type: 'click', controlId: 1 });
    const snap = await handle.extensionSession!.exportState();
    expect(snap?.data).toEqual({ restored: true });

    // Idempotent disposal
    await handle.extensionSession!.dispose();
    handle.dispose();
    expect(stub.getDisposeCount()).toBe(1);
    expect(getActiveExtensionSessionCount()).toBe(beforeCount);
    expect(stub.events).toEqual([
      'mount',
      'audit:app/Demo.exe',
      'importState:zipp-dotnet-storage-v1',
      'load:app/Demo.exe:512',
      'start',
      'dispatch:click',
      'stop',
      'dispose',
    ]);
    hostEl.remove();
  });

  it('refuses experimental zipp-ios without allowExperimental and refuses blocked audit verdict', async () => {
    const registry = new ExtensionRuntimeRegistry({ runtimeUrl: '/runtime/' });
    const iosStub = makeStubAdapter('zipp-ios', 'supported');
    registry.registerPack(makeStagedEntry('zipp-ios', true), '/runtime/extensions/zipp-ios/0.1.0-experimental.1/');
    registry.registerAdapterFactory('zipp-ios', () => iosStub.adapter);

    const enc = new TextEncoder();
    const machO = new Uint8Array(64);
    new DataView(machO.buffer).setUint32(0, 0xcffaedfe, false);
    const iosSource = {
      'manifest.json': enc.encode(
        JSON.stringify({
          engine: 2,
          name: 'iOS Sample',
          version: '1.0.0',
          applicationRuntime: { id: 'zipp-ios', adapterApiVersion: 1, entry: 'app/Counter' },
        })
      ),
      'app/Counter': machO,
    };

    const hostEl = document.createElement('div');
    const ask = vi.fn(async () => true);
    await expect(
      mountSoftNContainer(hostEl, {
        source: iosSource,
        extensionRuntime: { registry, allowExperimental: false, onRequestExperimental: ask },
      })
    ).rejects.toMatchObject({ code: 'experimental-required' });
    expect(ask).not.toHaveBeenCalled();
    await expect(mountSoftNContainer(hostEl, {
      source: iosSource,
      extensionRuntime: { registry, onRequestExperimental: async () => false },
    })).rejects.toMatchObject({ code: 'experimental-required' });
    expect(iosStub.events).toEqual([]);
    const ios = await mountSoftNContainer(hostEl, {
      source: iosSource,
      extensionRuntime: { registry, onRequestExperimental: ask },
    });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(iosStub.getContext()?.allowExperimental).toBe(true);
    ios.setActive(true);
    ios.setActive(false);
    ios.setActive(false);
    ios.setActive(true);
    expect(iosStub.events.filter(event => event.startsWith('dispatch:'))).toEqual(['dispatch:pause', 'dispatch:resume']);
    await ios.extensionSession!.dispose();
    ios.dispose();
    await expect(mountSoftNContainer(hostEl, {
      source: iosSource,
      extensionRuntime: { registry },
    })).rejects.toMatchObject({ code: 'experimental-required' });

    // Blocked audit verdict fails before load/start and cleans up worker/session count
    const blockedStub = makeStubAdapter('zipp-dotnet', 'blocked');
    registry.registerPack(makeStagedEntry('zipp-dotnet'), '/runtime/extensions/zipp-dotnet/0.1.0/');
    registry.registerAdapterFactory('zipp-dotnet', () => blockedStub.adapter);

    const dotnetSource = {
      'manifest.json': enc.encode(
        JSON.stringify({
          engine: 2,
          name: 'Blocked WinForms',
          version: '1.0.0',
          applicationRuntime: { id: 'zipp-dotnet', adapterApiVersion: 1, entry: 'app/Bad.exe' },
        })
      ),
      'app/Bad.exe': makeFakeManagedPe(),
    };

    const before = getActiveExtensionSessionCount();
    await expect(
      mountSoftNContainer(hostEl, {
        source: dotnetSource,
        extensionRuntime: { registry },
      })
    ).rejects.toBeInstanceOf(ExtensionRuntimeError);
    expect(getActiveExtensionSessionCount()).toBe(before);
    expect(blockedStub.events).not.toContain('start');
  });

  it('invokes globalThis.fetch with globalThis receiver (no browser Illegal invocation)', async () => {
    const origFetch = globalThis.fetch;
    let calledWithGlobalThis = false;
    const strictFetch = function (this: unknown) {
      if (this !== globalThis) {
        throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
      }
      calledWithGlobalThis = true;
      return Promise.resolve(new Response(null, { status: 404 }));
    } as unknown as typeof globalThis.fetch;
    globalThis.fetch = strictFetch;
    try {
      const reg = new ExtensionRuntimeRegistry({
        runtimeUrl: '/runtime/',
        allowedOrigin: 'http://127.0.0.1:4831',
      });
      const cat = await reg.loadCatalogue();
      expect(cat).toBeNull();
      expect(calledWithGlobalThis).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

describe('ZIPP Runtime Extensions — Licence v1.0 acceptance UI & persistence', () => {
  const shaV1 = 'a'.repeat(64);
  const shaV2 = 'b'.repeat(64);

  it('validates acceptance records strictly against runtimeId, licenseVersion, and licenseSha256', () => {
    const rec = createExtensionLicenseAcceptanceRecord({
      runtimeId: 'zipp-dotnet',
      runtimeVersion: '0.0.2',
      hostKind: 'softn',
      licenseVersion: PROPRIETARY_EXTENSION_LICENSE_VERSION,
      licenseSha256: shaV1,
      usageMode: 'personal-noncommercial',
      commercialRequested: true,
    });
    expect(rec.license).toBe(PROPRIETARY_EXTENSION_LICENSE_ID);
    expect(rec.licenseVersion).toBe('1.0');
    expect(rec.licenseSha256).toBe(shaV1);
    expect(rec.commercialRequested).toBe(true);

    expect(
      isExtensionLicenseAccepted(rec, {
        runtimeId: 'zipp-dotnet',
        licenseVersion: '1.0',
        licenseSha256: shaV1,
      })
    ).toBe(true);
    expect(
      isExtensionLicenseAccepted(rec, {
        runtimeId: 'zipp-flash',
        licenseVersion: '1.0',
        licenseSha256: shaV1,
      })
    ).toBe(false);
    expect(
      isExtensionLicenseAccepted(rec, {
        runtimeId: 'zipp-dotnet',
        licenseVersion: '1.1',
        licenseSha256: shaV1,
      })
    ).toBe(false);
    expect(
      isExtensionLicenseAccepted(rec, {
        runtimeId: 'zipp-dotnet',
        licenseVersion: '1.0',
        licenseSha256: shaV2,
      })
    ).toBe(false);
    expect(() =>
      createExtensionLicenseAcceptanceRecord({
        runtimeId: 'zipp-dotnet',
        runtimeVersion: '0.0.2',
        licenseSha256: 'not-a-sha256',
      })
    ).toThrow(ExtensionRuntimeError);
  });

  it('persists records in localStorage store and tolerates corrupt JSON or missing storage', () => {
    const backing = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => backing.get(k) ?? null,
      setItem: (k: string, v: string) => {
        backing.set(k, v);
      },
      removeItem: (k: string) => {
        backing.delete(k);
      },
    };
    const store = createLocalStorageLicenseAcceptanceStore('test:lic:', fakeStorage);
    const rec = createExtensionLicenseAcceptanceRecord({
      runtimeId: 'zipp-flash',
      runtimeVersion: '0.0.2',
      licenseVersion: '1.0',
      licenseSha256: shaV1,
    });
    store.set(rec);
    expect(store.get('zipp-flash')).toEqual(rec);
    expect(store.list?.()).toHaveLength(1);

    // Corrupt entry is ignored safely
    backing.set('test:lic:zipp-android', '{not-json');
    expect(store.get('zipp-android')).toBeNull();

    store.remove?.('zipp-flash');
    expect(store.get('zipp-flash')).toBeNull();

    // Unavailable storage falls back cleanly to memory
    const memFallback = createLocalStorageLicenseAcceptanceStore('test:lic:', null);
    memFallback.set(rec);
    expect(memFallback.get('zipp-flash')).toEqual(rec);
  });

  it('prompts interactive licence acceptance before adapter load, caches record, and re-prompts when licenseSha256 changes', async () => {
    const store = createMemoryLicenseAcceptanceStore();
    const acceptedRecords: ExtensionLicenseAcceptanceRecord[] = [];
    const registry = new ExtensionRuntimeRegistry({ runtimeUrl: '/runtime/' });
    let adapterFactoryCalls = 0;
    const baseEntry: StagedRuntimeEntry = {
      ...makeStagedEntry('zipp-dotnet'),
      displayName: 'ZIPP-.NET',
      version: '0.0.2',
      optionalModules: ['vb6'],
      licenseVersion: '1.0',
      licenseSha256: shaV1,
      licensing: {
        ...DEFAULT_EXTENSION_LICENSING,
        // Verify unsafe javascript: URL is sanitized back to pinned https:// URL
        licenseUrl: 'javascript:alert(1)',
        commercialLicensingUrl: 'javascript:alert(2)',
      },
    };
    registry.registerPack(baseEntry, '/runtime/extensions/zipp-dotnet/0.0.2/');
    registry.registerAdapterFactory('zipp-dotnet', () => {
      adapterFactoryCalls += 1;
      return makeStubAdapter('zipp-dotnet', 'supported').adapter;
    });

    const exported = await exportExtensionSoftnBundle({
      name: 'VB6 Inventory',
      fileName: 'Inventory.exe',
      bytes: makeFakeManagedPe(),
    });

    const frameEl = document.createElement('div');
    const viewportEl = document.createElement('div');
    frameEl.appendChild(viewportEl);
    document.body.appendChild(frameEl);

    const mountPromise = mountExtensionRuntimeSession({
      appId: 'vb6-inventory',
      runtimeUrl: '/runtime/',
      config: { id: 'zipp-dotnet', adapterApiVersion: 1, entry: 'app/Inventory.exe', format: 'pe-managed' },
      guestBytes: makeFakeManagedPe(),
      permissions: {} as never,
      requestedCapabilities: [],
      grantedCapabilities: [],
      persistStorage: false,
      frameEl,
      viewportEl,
      hostOptions: {
        registry,
        hostKind: 'softn',
        usageMode: 'personal-noncommercial',
        requireLicenseAcceptance: true,
        licenseAcceptanceStore: store,
        onLicenseAccepted: (rec) => acceptedRecords.push(rec),
      },
    });

    const findDialog = (): HTMLElement | null =>
      frameEl.querySelector('[data-softn-extension-license-dialog="zipp-dotnet"]') as HTMLElement | null;
    let dialog: HTMLElement | null = null;
    for (let i = 0; i < 20 && !dialog; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
      dialog = findDialog();
    }
    expect(dialog).not.toBeNull();
    // Adapter must NOT be instantiated before explicit acceptance!
    expect(adapterFactoryCalls).toBe(0);

    expect(dialog!.querySelector('[data-softn-license-runtime-name]')?.textContent).toBe('ZIPP-.NET + VB6');
    expect(dialog!.querySelector('[data-softn-license-sha256]')?.getAttribute('data-softn-license-sha256')).toBe(shaV1);
    const readLink = dialog!.querySelector('[data-softn-license-link]') as HTMLAnchorElement;
    const exploreLink = dialog!.querySelector('[data-softn-license-explore]') as HTMLAnchorElement;
    expect(readLink.href).toMatch(/^https:\/\/github\.com\/f2i-com\/zipp-extensions\//);
    expect(exploreLink.href).toBe('https://formlogic.com/');

    const confirmBtn = dialog!.querySelector('[data-softn-license-confirm]') as HTMLButtonElement;
    const acceptCheck = dialog!.querySelector('[data-softn-license-accept]') as HTMLInputElement;
    const commercialCheck = dialog!.querySelector('[data-softn-license-commercial]') as HTMLInputElement;
    expect(confirmBtn.disabled).toBe(true);

    // Tick both checkboxes and accept
    acceptCheck.checked = true;
    acceptCheck.dispatchEvent(new Event('change'));
    commercialCheck.checked = true;
    commercialCheck.dispatchEvent(new Event('change'));
    expect(confirmBtn.disabled).toBe(false);
    confirmBtn.click();

    const session1 = await mountPromise;
    expect(adapterFactoryCalls).toBe(1);
    expect(acceptedRecords).toHaveLength(1);
    expect(session1.licenseAcceptance).toMatchObject({
      runtimeId: 'zipp-dotnet',
      runtimeVersion: '0.0.2',
      license: PROPRIETARY_EXTENSION_LICENSE_ID,
      licenseVersion: '1.0',
      licenseSha256: shaV1,
      commercialRequested: true,
    });
    await session1.dispose();

    // Second mount via full mountSoftNContainer with identical version + SHA-256 skips dialog automatically
    const hostEl = document.createElement('div');
    document.body.appendChild(hostEl);
    const handle2 = await mountSoftNContainer(hostEl, {
      source: exported.bytes,
      extensionRuntime: {
        registry,
        hostKind: 'softn',
        usageMode: 'personal-noncommercial',
        requireLicenseAcceptance: true,
        licenseAcceptanceStore: store,
      },
    });
    expect(adapterFactoryCalls).toBe(2);
    expect(handle2.extensionSession?.licenseAcceptance?.licenseSha256).toBe(shaV1);
    await handle2.extensionSession!.dispose();
    handle2.dispose();

    // Upgrading to a new LICENSE.txt SHA-256 invalidates previous acceptance and re-prompts!
    registry.registerPack(
      { ...baseEntry, version: '0.0.3', licenseSha256: shaV2 },
      '/runtime/extensions/zipp-dotnet/0.0.3/'
    );
    const customHook = vi.fn().mockResolvedValue(false);
    const beforeCount = getActiveExtensionSessionCount();
    await expect(
      mountSoftNContainer(hostEl, {
        source: exported.bytes,
        extensionRuntime: {
          registry,
          requireLicenseAcceptance: true,
          licenseAcceptanceStore: store,
          onRequestLicenseAcceptance: customHook,
        },
      })
    ).rejects.toMatchObject({ code: 'license-not-accepted' });
    expect(customHook).toHaveBeenCalledTimes(1);
    expect(adapterFactoryCalls).toBe(2);
    expect(getActiveExtensionSessionCount()).toBe(beforeCount);

    // Interactive Cancel button also rejects cleanly with license-not-accepted and releases slot
    const cancelMount = mountExtensionRuntimeSession({
      appId: 'vb6-inventory',
      runtimeUrl: '/runtime/',
      config: { id: 'zipp-dotnet', adapterApiVersion: 1, entry: 'app/Inventory.exe', format: 'pe-managed' },
      guestBytes: makeFakeManagedPe(),
      permissions: {} as never,
      requestedCapabilities: [],
      grantedCapabilities: [],
      persistStorage: false,
      frameEl,
      viewportEl,
      hostOptions: {
        registry,
        requireLicenseAcceptance: true,
        licenseAcceptanceStore: store,
      },
    });
    let dialog2: HTMLElement | null = null;
    for (let i = 0; i < 20 && !dialog2; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
      dialog2 = findDialog();
    }
    expect(dialog2).not.toBeNull();
    (dialog2!.querySelector('[data-softn-license-cancel]') as HTMLButtonElement).click();
    await expect(cancelMount).rejects.toMatchObject({ code: 'license-not-accepted' });
    expect(adapterFactoryCalls).toBe(2);
    expect(getActiveExtensionSessionCount()).toBe(beforeCount);
    expect(findDialog()).toBeNull();

    // Escape key also cancels cleanly
    const escMount = mountExtensionRuntimeSession({
      appId: 'vb6-inventory',
      runtimeUrl: '/runtime/',
      config: { id: 'zipp-dotnet', adapterApiVersion: 1, entry: 'app/Inventory.exe', format: 'pe-managed' },
      guestBytes: makeFakeManagedPe(),
      permissions: {} as never,
      requestedCapabilities: [],
      grantedCapabilities: [],
      persistStorage: false,
      frameEl,
      viewportEl,
      hostOptions: {
        registry,
        requireLicenseAcceptance: true,
        licenseAcceptanceStore: store,
      },
    });
    let dialog3: HTMLElement | null = null;
    for (let i = 0; i < 20 && !dialog3; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
      dialog3 = findDialog();
    }
    expect(dialog3).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await expect(escMount).rejects.toMatchObject({ code: 'license-not-accepted' });
    expect(getActiveExtensionSessionCount()).toBe(beforeCount);
    expect(findDialog()).toBeNull();

    frameEl.remove();
    hostEl.remove();
  });

  it('enforces resourceDefaults.maxConcurrentSessions per runtime without blocking sibling runtimes', async () => {
    const registry = new ExtensionRuntimeRegistry({ runtimeUrl: '/runtime/' });
    for (const [id, cap] of [
      ['zipp-dotnet', 4],
      ['zipp-flash', 4],
      ['zipp-android', 1],
    ] as const) {
      const base = makeStagedEntry(id);
      registry.registerPack(
        {
          ...base,
          resourceDefaults: { ...base.resourceDefaults, maxConcurrentSessions: cap },
        },
        `/runtime/extensions/${id}/${base.version}/`
      );
      registry.registerAdapterFactory(id, () => makeStubAdapter(id, 'supported').adapter);
    }

    const mkMount = (id: 'zipp-dotnet' | 'zipp-flash' | 'zipp-android', entry: string, format: 'pe-managed' | 'swf' | 'apk', bytes: Uint8Array) => {
      const frame = document.createElement('div');
      const vp = document.createElement('div');
      frame.appendChild(vp);
      return mountExtensionRuntimeSession({
        appId: `app-${id}`,
        runtimeUrl: '/runtime/',
        config: { id, adapterApiVersion: 1, entry, format },
        guestBytes: bytes,
        permissions: {} as never,
        requestedCapabilities: [],
        grantedCapabilities: [],
        persistStorage: false,
        frameEl: frame,
        viewportEl: vp,
        hostOptions: { registry, showLicenseNotice: false },
      });
    };

    const s1 = await mkMount('zipp-dotnet', 'app/a.exe', 'pe-managed', makeFakeManagedPe());
    const s2 = await mkMount('zipp-flash', 'app/b.swf', 'swf', new Uint8Array([0x46, 0x57, 0x53, 9, 0, 0, 0, 0]));
    // Even with 2 other runtime sessions active, the first zipp-android session (cap=1) succeeds.
    const s3 = await mkMount('zipp-android', 'app/c.apk', 'apk', new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]));
    expect(getActiveExtensionSessionCount()).toBe(3);

    // A second concurrent zipp-android session exceeds zipp-android's per-runtime cap (1).
    await expect(
      mkMount('zipp-android', 'app/c2.apk', 'apk', new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]))
    ).rejects.toMatchObject({ code: 'budget' });
    expect(getActiveExtensionSessionCount()).toBe(3);

    await s3.dispose();
    await s2.dispose();
    await s1.dispose();
    expect(getActiveExtensionSessionCount()).toBe(0);
  });

  it('blocks octal/hex IPv4, private wildcard hosts, and VB6 entitlement bypass; rejects truncated/x86_64 Mach-O', async () => {
    const allowed = extractEffectiveNetworkAllowlist(['net'], {
      permissions: {
        net: {
          enabled: true,
          allowed_hosts: [
            'api.example.com',
            '*.cdn.example.com',
            '0177.0.0.1',
            '0x7f.0.0.1',
            '127.0.1',
            '*.local',
            '*.internal',
            'metadata.goog',
            '192.0.2.1',
            '0:0:0:0:0:ffff:127.0.0.1',
          ],
        },
      },
    } as never);
    expect(allowed).toEqual(['api.example.com', '*.cdn.example.com']);

    // Truncated Mach-O load commands fail closed (encrypted: true)
    const truncMachO = new Uint8Array(40);
    const tdv = new DataView(truncMachO.buffer);
    tdv.setUint32(0, 0xcffaedfe, false);
    tdv.setUint32(4, 0x0100000c, true); // ARM64
    tdv.setUint32(16, 2, true); // claims 2 commands, truncated inside first
    const truncInfo = inspectGuestBinaryFormat(truncMachO, 'trunc');
    expect(truncInfo.detected).toBe(false);
    expect(truncInfo.encrypted).toBe(true);

    // x86_64 Mach-O rejected (non-ARM64)
    const x64MachO = new Uint8Array(32);
    const xdv = new DataView(x64MachO.buffer);
    xdv.setUint32(0, 0xcffaedfe, false);
    xdv.setUint32(4, 0x01000007, true); // CPU_TYPE_X86_64
    xdv.setUint32(16, 0, true);
    const x64Info = inspectGuestBinaryFormat(x64MachO, 'x64');
    expect(x64Info.detected).toBe(false);
    expect(x64Info.encrypted).toBeUndefined();

    // VB6 binary without optionalModules: ['vb6'] in manifest MUST fail entitlement when token omits 'vb6'
    const kp = makeEd25519KeyPair('ent-vb6');
    const claims: EntitlementClaims = {
      tokenVersion: 1,
      licenseIdentifier: PROPRIETARY_EXTENSION_LICENSE_ID,
      licenseId: 'lic-no-vb6',
      customerId: 'cust-1',
      iss: 'https://formlogic.com',
      aud: 'formlogic',
      usageClass: 'formlogic-hosted',
      allowedRuntimes: ['zipp-dotnet'],
      allowedModules: [],
      iat: Math.floor(Date.now() / 1000) - 60,
      exp: Math.floor(Date.now() / 1000) + 3600,
    };
    const payloadBytes = new TextEncoder().encode(JSON.stringify(claims));
    const sigBuf = crypto.sign(null, payloadBytes, kp.privateKey);
    const token: EntitlementTokenEnvelope = {
      tokenVersion: 1,
      algorithm: 'Ed25519',
      keyId: kp.publicKey.keyId,
      payloadBase64Url: toBase64Url(payloadBytes),
      signature: toBase64Url(new Uint8Array(sigBuf.buffer, sigBuf.byteOffset, sigBuf.byteLength)),
    };
    const registry = new ExtensionRuntimeRegistry({ runtimeUrl: '/runtime/' });
    registry.registerPack(makeStagedEntry('zipp-dotnet'), '/runtime/extensions/zipp-dotnet/0.0.2/');
    registry.registerAdapterFactory('zipp-dotnet', () => makeStubAdapter('zipp-dotnet', 'supported').adapter);
    const frame = document.createElement('div');
    const vp = document.createElement('div');
    frame.appendChild(vp);
    await expect(
      mountExtensionRuntimeSession({
        appId: 'vb6-sneak',
        runtimeUrl: '/runtime/',
        config: { id: 'zipp-dotnet', adapterApiVersion: 1, entry: 'app/Legacy.exe', format: 'pe-managed' },
        guestBytes: makeFakeVb6Pe(),
        permissions: {} as never,
        requestedCapabilities: [],
        grantedCapabilities: [],
        persistStorage: false,
        frameEl: frame,
        viewportEl: vp,
        hostOptions: {
          registry,
          hostKind: 'formlogic',
          usageMode: 'commercial-production',
          entitlementToken: token,
          trustedEntitlementKeys: [kp.publicKey],
          showLicenseNotice: false,
        },
      })
    ).rejects.toMatchObject({ code: 'entitlement', message: expect.stringMatching(/vb6/i) });
  });

  it('rewrites archive-local Flash <embed>/<object> tags into sandboxed <softn-app> and strips remote ones', async () => {
    const { ContainerArchive } = await import('../src/archive');
    const { prepareHtmlDocument } = await import('../src/sanitize');
    const { flashEmbedSource, nestedAppSource } = await import('../src/host-policy');
    const swfBytes = new Uint8Array([0x46, 0x57, 0x53, 9, 8, 0, 0, 0]);
    const html = `<!doctype html><html><body>
      <softn-app id="direct" src="games/clock.swf" width="600" height="450"></softn-app>
      <embed id="legacy-embed" src="games/clock.swf" type="application/x-shockwave-flash" width="320" height="240" allowscriptaccess="always">
      <object id="legacy-obj" data="games/clock.swf" width="400" height="300"><param name="allowscriptaccess" value="always"></object>
      <object id="param-obj" width="200" height="150"><param name="movie" value="games/clock.swf"></object>
      <embed id="remote-embed" src="https://evil.example/pwn.swf" width="320" height="240">
      <object id="non-flash" data="games/readme.txt" width="200" height="100"></object>
    </body></html>`;
    const archive = await ContainerArchive.open({
      'manifest.json': JSON.stringify({ engine: 2, name: 'Flash Arcade', version: '1.0.0', main: 'index.html' }),
      'index.html': html,
      'games/clock.swf': swfBytes,
      'games/readme.txt': 'hello',
    });
    try {
      expect(flashEmbedSource('games/clock.swf', { archive, entryPath: 'index.html' })).toBe('/games/clock.swf');
      expect(flashEmbedSource('https://evil.example/pwn.swf', { archive, entryPath: 'index.html' })).toBeNull();
      expect(flashEmbedSource('games/readme.txt', { archive, entryPath: 'index.html' })).toBeNull();
      expect(nestedAppSource('games/clock.swf', { archive, entryPath: 'index.html' })).toBe('/games/clock.swf');
      const prepared = await prepareHtmlDocument(
        html,
        'index.html',
        archive,
        { permissions: {} } as never,
        false,
        undefined,
        { frames: false, apps: true }
      );
      const vp = document.createElement('div');
      const docRoot = document.createElement('div');
      prepared.mountInitialDom(vp, new Map(), docRoot);
      // Zero real <embed> or <object> elements exist!
      expect(vp.querySelectorAll('embed, object')).toHaveLength(0);
      const apps = Array.from(vp.querySelectorAll('softn-app'));
      expect(apps.map((a) => [a.id, a.getAttribute('src')])).toEqual([
        ['direct', '/games/clock.swf'],
        ['legacy-embed', '/games/clock.swf'],
        ['legacy-obj', '/games/clock.swf'],
        ['param-obj', '/games/clock.swf'],
      ]);
      expect(vp.querySelector('#legacy-embed')?.getAttribute('allowscriptaccess')).toBeNull();
    } finally {
      archive.dispose();
    }
  });

  it('supports static fallback <object><embed>, <template> embeds, and dynamic <object><param>/deferred data switching', async () => {
    const { ContainerArchive } = await import('../src/archive');
    const { prepareHtmlDocument, sanitizeHostAssetUrl } = await import('../src/sanitize');
    const { HostDomPatcher } = await import('../src/dom-patcher');
    const swfBytes = new Uint8Array([0x46, 0x57, 0x53, 9, 8, 0, 0, 0]);
    const html = `<!doctype html><html><body>
      <object id="fallback-obj" data="games/missing.swf" width="300" height="200">
        <embed src="games/a.swf" width="300" height="200">
      </object>
      <template id="tpl"><embed id="tpl-embed" src="games/b.swf" width="240" height="180"></template>
    </body></html>`;
    const archive = await ContainerArchive.open({
      'manifest.json': JSON.stringify({ engine: 2, name: 'Flash Dynamic', version: '1.0.0', main: 'index.html' }),
      'index.html': html,
      'games/a.swf': swfBytes,
      'games/b.swf': swfBytes,
    });
    try {
      const prepared = await prepareHtmlDocument(
        html,
        'index.html',
        archive,
        { permissions: {} } as never,
        false,
        undefined,
        { frames: false, apps: true }
      );
      const vp = document.createElement('div');
      const docRoot = document.createElement('div');
      prepared.mountInitialDom(vp, new Map(), docRoot);
      expect(vp.querySelector('#fallback-obj')?.localName).toBe('softn-app');
      expect(vp.querySelector('#fallback-obj')?.getAttribute('src')).toBe('/games/a.swf');
      const tplSeed = prepared.seed.body.find((n) => n.t === 'template' && n.a?.id === 'tpl');
      expect(tplSeed?.tpl?.[0]?.t).toBe('softn-app');
      expect(tplSeed?.tpl?.[0]?.a?.src).toBe('/games/b.swf');

      // Dynamic worker-created <object><param name="movie">, deferred <embed>, and data mutation
      const dynRoot = document.createElement('div');
      const dynVp = document.createElement('div');
      dynRoot.appendChild(dynVp);
      document.body.appendChild(dynRoot);
      const started: string[] = [];
      const patcher = new HostDomPatcher({
        viewportEl: dynVp,
        docRootEl: dynRoot,
        archive,
        entryPath: 'index.html',
        permissions: { permissions: {} },
        netGranted: false,
        embeds: { frames: false, apps: true },
        callbacks: {
          onEvent: () => undefined,
          onSync: () => undefined,
          onNestedApp: (_box, src) => {
            started.push(src);
            let done!: () => void;
            const ended = new Promise<void>((r) => { done = r; });
            return { dispose: () => done(), ended };
          },
        },
      });
      try {
        // 1. Empty <object>, appended to viewport, then <param name="movie" value="games/a.swf"> appended later
        patcher.applyOps([
          ['e', 10, 'object', { id: 'dyn-obj', width: '320', height: '240' }],
          ['c', 1, [10]],
        ]);
        expect(dynVp.querySelector('softn-app')).toBeNull();
        patcher.applyOps([
          ['e', 11, 'param', { name: 'movie', value: 'games/a.swf' }],
          ['c', 10, [11]],
        ]);
        const promoted = dynVp.querySelector('#dyn-obj') as HTMLElement | null;
        expect(promoted?.localName).toBe('softn-app');
        expect(promoted?.getAttribute('src')).toBe('/games/a.swf');
        expect(promoted?.style.width).toBe('320px');

        // 2. Switching SWF via setAttribute('data', 'games/b.swf') and updating width style
        patcher.applyOps([
          ['a', 10, 'data', 'games/b.swf'],
          ['a', 10, 'width', '480'],
        ]);
        expect(promoted?.getAttribute('src')).toBe('/games/b.swf');
        expect(promoted?.style.width).toBe('480px');
        await Promise.resolve();
        await Promise.resolve();
        expect(started).toEqual(['/games/a.swf', '/games/b.swf']);

        // 3. Deferred <embed> promoted once src is set
        patcher.applyOps([
          ['e', 20, 'embed', { id: 'dyn-emb' }],
          ['c', 1, [10, 20]],
          ['a', 20, 'src', 'games/a.swf'],
        ]);
        expect(dynVp.querySelector('#dyn-emb')?.localName).toBe('softn-app');
        expect(dynVp.querySelector('#dyn-emb')?.getAttribute('src')).toBe('/games/a.swf');
        expect(dynVp.querySelectorAll('embed, object')).toHaveLength(0);
      } finally {
        patcher.dispose();
        dynRoot.remove();
      }

      // Control-character normalization in sanitizeHostAssetUrl
      const normalized = sanitizeHostAssetUrl(
        'src',
        'https\t://allowed.example/pic.png',
        'img',
        'index.html',
        archive,
        { permissions: { net: { enabled: true, allowed_hosts: ['allowed.example'] } } },
        true
      );
      expect(normalized).toBe('https://allowed.example/pic.png');
    } finally {
      archive.dispose();
    }
  });

  it('renders compact licence bar with Website Live Pty Ltd, validates licensePath, rejects invalid 0xCAFEBABE, and scopes Escape', async () => {
    const { renderExtensionLicenseBar, renderExtensionLicensePrompt } = await import('../src/runtimes/licensing');
    const bar = renderExtensionLicenseBar(document, {
      runtimeId: 'zipp-flash',
      version: '0.0.3',
      licenseVersion: '1.0',
      mode: 'free-noncommercial',
      notice: 'Full notice text',
      experimental: false,
      licensingUrl: 'https://formlogic.com',
      compact: true,
    });
    expect(bar.getAttribute('data-softn-extension-notice-compact')).toBe('true');
    expect(bar.textContent).toContain('Website Live Pty Ltd');
    expect(bar.textContent).toContain('zipp-flash v0.0.3');

    // Escape stops immediate propagation so a second listener does not cancel a sibling prompt
    let cancelled1 = 0;
    let cancelled2 = 0;
    const req = {
      runtimeId: 'zipp-flash' as const,
      displayName: 'ZIPP-Flash',
      runtimeVersion: '0.0.3',
      experimental: false,
      hostKind: 'softn' as const,
      usageMode: 'personal-noncommercial' as const,
      license: PROPRIETARY_EXTENSION_LICENSE_ID,
      licenseVersion: '1.0',
      licenseSha256: 'a'.repeat(64),
      licensing: {
        nonCommercialDevelopment: true,
        commercialLicenseRequired: true,
        commercialLicensingUrl: 'https://formlogic.com',
        permittedDevelopmentHosts: ['softn' as const, 'oaiy' as const],
        redistributionRequiresPermission: true,
        sourceAvailable: false as const,
      },
    };
    const p1 = renderExtensionLicensePrompt(document, { request: req, onAccept: () => undefined, onCancel: () => { cancelled1++; } });
    const p2 = renderExtensionLicensePrompt(document, { request: req, onAccept: () => undefined, onCancel: () => { cancelled2++; } });
    document.body.append(p1.element, p2.element);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    expect(cancelled1 + cancelled2).toBe(1);
    p1.dispose();
    p2.dispose();

    // 0xCAFEBABE with major version 30 (< 45) must NOT be misclassified as JVM .class
    const bogusCafe = new Uint8Array([0xca, 0xfe, 0xba, 0xbe, 0x00, 0x00, 0x00, 30]);
    expect(inspectGuestBinaryFormat(bogusCafe, 'weird.bin').detected).toBe(false);

    // Registry rejects traversal in licensePath
    const reg = new ExtensionRuntimeRegistry({ runtimeUrl: '/runtime/' });
    const badEntry = { ...makeStagedEntry('zipp-flash'), licensePath: '../secret.txt' };
    expect(() => reg.registerPack(badEntry, '/runtime/extensions/zipp-flash/0.0.3/')).toThrow(/licensePath/i);
  });

  it('scopes stored licence acceptance by hostKind and usageMode rank, and cycles Tab deterministically', async () => {
    const { renderExtensionLicensePrompt } = await import('../src/runtimes/licensing');
    const sha = 'b'.repeat(64);
    const freeRec = createExtensionLicenseAcceptanceRecord({
      runtimeId: 'zipp-flash',
      runtimeVersion: '0.0.3',
      hostKind: 'softn',
      licenseVersion: '1.0',
      licenseSha256: sha,
      usageMode: 'personal-noncommercial',
    });
    expect(isExtensionLicenseAccepted(freeRec, { runtimeId: 'zipp-flash', licenseVersion: '1.0', licenseSha256: sha, hostKind: 'softn', usageMode: 'personal-noncommercial' })).toBe(true);
    expect(isExtensionLicenseAccepted(freeRec, { runtimeId: 'zipp-flash', licenseVersion: '1.0', licenseSha256: sha, hostKind: 'softn', usageMode: 'commercial-evaluation' })).toBe(false);
    expect(isExtensionLicenseAccepted(freeRec, { runtimeId: 'zipp-flash', licenseVersion: '1.0', licenseSha256: sha, hostKind: 'softn', usageMode: 'commercial-production' })).toBe(false);
    expect(isExtensionLicenseAccepted(freeRec, { runtimeId: 'zipp-flash', licenseVersion: '1.0', licenseSha256: sha, hostKind: 'self-hosted', usageMode: 'personal-noncommercial' })).toBe(false);
    expect(isExtensionLicenseAccepted({ ...freeRec, usageMode: 'bogus-mode' }, { runtimeId: 'zipp-flash', licenseVersion: '1.0', licenseSha256: sha, hostKind: 'softn', usageMode: 'personal-noncommercial' })).toBe(false);

    const devRec = createExtensionLicenseAcceptanceRecord({
      runtimeId: 'zipp-flash',
      runtimeVersion: '0.0.3',
      hostKind: 'self-hosted',
      licenseVersion: '1.0',
      licenseSha256: sha,
      usageMode: 'commercial-dev',
    });
    expect(isExtensionLicenseAccepted(devRec, { runtimeId: 'zipp-flash', licenseVersion: '1.0', licenseSha256: sha, hostKind: 'self-hosted', usageMode: 'commercial-dev' })).toBe(true);
    expect(isExtensionLicenseAccepted(devRec, { runtimeId: 'zipp-flash', licenseVersion: '1.0', licenseSha256: sha, hostKind: 'self-hosted', usageMode: 'commercial-production' })).toBe(false);

    let accepted = false;
    const prompt = renderExtensionLicensePrompt(document, {
      request: {
        runtimeId: 'zipp-flash',
        displayName: 'ZIPP-Flash',
        runtimeVersion: '0.0.3',
        experimental: false,
        hostKind: 'softn',
        usageMode: 'personal-noncommercial',
        license: PROPRIETARY_EXTENSION_LICENSE_ID,
        licenseVersion: '1.0',
        licenseSha256: sha,
        licensing: {
          nonCommercialDevelopment: true,
          commercialLicenseRequired: true,
          commercialLicensingUrl: 'https://formlogic.com',
          permittedDevelopmentHosts: ['softn', 'oaiy'],
          redistributionRequiresPermission: true,
          sourceAvailable: false,
        },
      },
      onAccept: () => { accepted = true; },
      onCancel: () => undefined,
    });
    document.body.append(prompt.element);
    try {
      const checkboxes = Array.from(prompt.element.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
      expect(checkboxes.length).toBe(2);
      const acceptCheck = checkboxes[0];
      const commercialCheck = checkboxes[1];
      const acceptBtn = Array.from(prompt.element.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
        /accept licence/i.test(b.textContent || '')
      )!;
      expect(acceptBtn).toBeDefined();
      expect(acceptBtn.disabled).toBe(true);

      // Check the acceptance box, then Tab -> commercialCheck -> Tab -> acceptBtn
      acceptCheck.focus();
      acceptCheck.checked = true;
      acceptCheck.dispatchEvent(new Event('change', { bubbles: true }));
      expect(acceptBtn.disabled).toBe(false);

      const tab1 = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      acceptCheck.dispatchEvent(tab1);
      expect(tab1.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(commercialCheck);

      const tab2 = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      commercialCheck.dispatchEvent(tab2);
      expect(tab2.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(acceptBtn);

      // Shift+Tab steps back to commercialCheck
      const shiftTab = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
      acceptBtn.dispatchEvent(shiftTab);
      expect(shiftTab.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(commercialCheck);

      acceptBtn.click();
      expect(accepted).toBe(true);

      // Short-container layout: scrollable backdrop + max-height: 100% flex card + scrollable body + pinned footer
      expect(prompt.element.style.overflowY).toBe('auto');
      expect(prompt.element.style.alignItems).toBe('flex-start');
      const cardEl = prompt.element.querySelector<HTMLElement>('[data-softn-license-card]');
      const bodyEl = prompt.element.querySelector<HTMLElement>('[data-softn-license-body]');
      const footerEl = prompt.element.querySelector<HTMLElement>('[data-softn-license-footer]');
      expect(cardEl?.style.maxHeight).toBe('100%');
      expect(cardEl?.style.display).toBe('flex');
      expect(cardEl?.style.margin).toBe('auto');
      expect(bodyEl?.style.overflowY).toBe('auto');
      expect(bodyEl?.style.minHeight).toBe('0');
      expect(footerEl?.contains(acceptBtn)).toBe(true);
    } finally {
      prompt.dispose();
    }
  });

  it('includes reflected DOM attribute prototypes for dynamic param, object, and embed elements in guest-web-apis', async () => {
    const { GUEST_WEB_APIS_SOURCE } = await import('../src/guest-web-apis');
    expect(GUEST_WEB_APIS_SOURCE).toContain('ParamProto');
    expect(GUEST_WEB_APIS_SOURCE).toContain('ObjectProto');
    expect(GUEST_WEB_APIS_SOURCE).toContain('EmbedProto');
    expect(GUEST_WEB_APIS_SOURCE).toContain("['value', 'value']");
    expect(GUEST_WEB_APIS_SOURCE).toContain("['data', 'data']");
  });

  it('stops disconnected SWF embeds immediately and retries transient concurrent-session budget rejections on rapid switches', async () => {
    const { HostDomPatcher } = await import('../src/dom-patcher');
    const swf = new Uint8Array([0x46, 0x57, 0x53, 9, 8, 0, 0, 0]);
    const archive = await ContainerArchive.open(
      zipSync({
        'manifest.json': new TextEncoder().encode(JSON.stringify({ name: 'Rapid', version: '1.0.0', engine: 2, main: 'index.html' })),
        'index.html': new TextEncoder().encode('<!doctype html><body></body>'),
        'games/a.swf': swf,
        'games/b.swf': swf,
        'games/c.swf': swf,
        'games/d.swf': swf,
        'games/e.swf': swf,
      })
    );
    const root = document.createElement('div');
    const vp = document.createElement('div');
    root.appendChild(vp);
    document.body.appendChild(root);
    let activeSlots = 0;
    const MAX_SLOTS = 2;
    const disposedSrcs: string[] = [];
    const liveSrcs: string[] = [];
    const pendingTeardowns: Array<() => void> = [];
    const patcher = new HostDomPatcher({
      docRootEl: root,
      viewportEl: vp,
      archive,
      entryPath: 'index.html',
      permissions: { permissions: {} },
      netGranted: false,
      embeds: { frames: false, apps: true },
      callbacks: {
        onEvent: () => undefined,
        onSync: () => undefined,
        onNestedApp: (_box, src) => {
          if (activeSlots >= MAX_SLOTS) {
            return {
              dispose: () => undefined,
              ended: Promise.resolve(),
              shouldRetry: () => true,
            };
          }
          activeSlots++;
          liveSrcs.push(src);
          let finish!: () => void;
          const ended = new Promise<void>((r) => { finish = r; });
          let stopped = false;
          return {
            dispose: () => {
              if (stopped) return;
              stopped = true;
              disposedSrcs.push(src);
              pendingTeardowns.push(() => {
                activeSlots--;
                finish();
              });
            },
            ended,
          };
        },
      },
    });
    try {
      // Rapidly replace brand-new <embed> elements 5 times while previous Workers are still finishing async teardown.
      const files = ['a', 'b', 'c', 'd', 'e'];
      for (let i = 0; i < files.length; i++) {
        const id = 100 + i;
        patcher.applyOps([
          ['e', id, 'embed', { src: `games/${files[i]}.swf` }],
          ['c', 1, [id]],
        ]);
      }
      // First two grabbed slots and were immediately requested to dispose when disconnected.
      expect(disposedSrcs).toEqual(['/games/a.swf', '/games/b.swf']);
      // Flush microtasks so `e.swf` sees its transient budget rejection, then complete async teardown of `a` & `b`.
      await Promise.resolve();
      await Promise.resolve();
      while (pendingTeardowns.length > 0) pendingTeardowns.shift()!();
      await Promise.resolve();
      await Promise.resolve();
      // Final connected embed (`e.swf`) automatically recovered and booted — no permanent black screen!
      expect(liveSrcs[liveSrcs.length - 1]).toBe('/games/e.swf');
      expect(activeSlots).toBe(1);
    } finally {
      while (pendingTeardowns.length > 0) pendingTeardowns.shift()!();
      patcher.dispose();
      root.remove();
      archive.dispose();
    }
  });

  it('pins default entitlement key, rejects stale localStorage fallback, blocks encrypted ARM64_32 FAT Mach-O, validates callback usageMode, and promotes dynamic <object><embed>', async () => {
    // 1. Default entitlement signing key matches extensions.lock.json
    expect(DEFAULT_TRUSTED_ENTITLEMENT_KEYS.some((k) => k.keyId === 'zipp-ext-entitlement-2026-1' && k.status === 'active')).toBe(true);

    // 2. LocalStorage quota failure falls back to memory without stale persistent record shadowing it
    const oldRec = createExtensionLicenseAcceptanceRecord({
      runtimeId: 'zipp-flash',
      runtimeVersion: '0.0.2',
      hostKind: 'softn',
      licenseVersion: '0.9',
      licenseSha256: 'a'.repeat(64),
      usageMode: 'personal-noncommercial',
    });
    const newRec = createExtensionLicenseAcceptanceRecord({
      runtimeId: 'zipp-flash',
      runtimeVersion: '0.0.3',
      hostKind: 'softn',
      licenseVersion: '1.0',
      licenseSha256: 'b'.repeat(64),
      usageMode: 'commercial-production',
    });
    const backing = new Map<string, string>([[`softn:test:zipp-flash`, JSON.stringify(oldRec)]]);
    const failingStorage = {
      getItem: (k: string) => backing.get(k) ?? null,
      setItem: () => { throw new Error('QuotaExceededError'); },
      removeItem: () => { throw new Error('ReadOnly'); },
    };
    const lsStore = createLocalStorageLicenseAcceptanceStore('softn:test:', failingStorage);
    lsStore.set(newRec);
    expect(lsStore.get('zipp-flash')).toMatchObject({ licenseVersion: '1.0', licenseSha256: 'b'.repeat(64) });

    // 3. FAT Mach-O with encrypted 32-bit ARM64_32 slice (0xcefaedfe + LC_ENCRYPTION_INFO cryptid=1) fails closed
    const fat = new Uint8Array(8 + 20 + 28 + 20);
    const fdv = new DataView(fat.buffer);
    fdv.setUint32(0, 0xcafebabe, false); // FAT_MAGIC (big-endian)
    fdv.setUint32(4, 1, false); // nfat = 1
    fdv.setUint32(8, 0x0200000c, false); // CPU_TYPE_ARM64_32
    fdv.setUint32(16, 28, false); // sliceOff = 28
    fdv.setUint32(20, 48, false); // sliceSize = 28 + 20
    fdv.setUint32(28, 0xcefaedfe, false); // MH_MAGIC (32-bit little-endian)
    fdv.setUint32(32, 0x0200000c, true); // cputype = ARM64_32
    fdv.setUint32(44, 1, true); // ncmds = 1
    fdv.setUint32(56, 0x21, true); // LC_ENCRYPTION_INFO
    fdv.setUint32(60, 20, true); // cmdsize = 20
    fdv.setUint32(72, 1, true); // cryptid = 1 (encrypted)
    const fatInfo = inspectGuestBinaryFormat(fat, 'watch-app');
    expect(fatInfo.detected).toBe(false);
    expect(fatInfo.encrypted).toBe(true);

    // 4. Custom onRequestLicenseAcceptance returning lower-rank usageMode is rejected for commercial-production
    const kp = makeEd25519KeyPair('ent-k-cb');
    const now = Math.floor(Date.now() / 1000);
    const claims: EntitlementClaims = {
      tokenVersion: 1,
      licenseIdentifier: PROPRIETARY_EXTENSION_LICENSE_ID,
      licenseId: 'lic-cb-1',
      customerId: 'acct-1',
      iss: 'https://formlogic.com',
      aud: 'self-hosted',
      usageClass: 'commercial-self-hosted',
      allowedRuntimes: ['zipp-flash'],
      iat: now - 10,
      exp: now + 3600,
    };
    const payloadBytes = new TextEncoder().encode(JSON.stringify(claims));
    const sigBuf = crypto.sign(null, payloadBytes, kp.privateKey);
    const tok: EntitlementTokenEnvelope = {
      tokenVersion: 1,
      algorithm: 'Ed25519',
      keyId: kp.publicKey.keyId,
      payloadBase64Url: toBase64Url(payloadBytes),
      signature: toBase64Url(new Uint8Array(sigBuf.buffer, sigBuf.byteOffset, sigBuf.byteLength)),
    };
    const reg = new ExtensionRuntimeRegistry({ runtimeUrl: '/runtime/' });
    const entry = {
      ...makeStagedEntry('zipp-flash'),
      licenseVersion: '1.0',
      licenseSha256: 'c'.repeat(64),
    };
    reg.registerPack(entry, '/runtime/extensions/zipp-flash/0.0.3/');
    reg.registerAdapterFactory('zipp-flash', () => makeStubAdapter('zipp-flash', 'supported').adapter);
    const frame = document.createElement('div');
    const vp = document.createElement('div');
    frame.appendChild(vp);
    await expect(
      mountExtensionRuntimeSession({
        appId: 'cb-usage-rank',
        runtimeUrl: '/runtime/',
        config: { id: 'zipp-flash', adapterApiVersion: 1, entry: 'app/a.swf', format: 'swf' },
        guestBytes: new Uint8Array([0x46, 0x57, 0x53, 9, 0, 0, 0, 0]),
        permissions: {} as never,
        requestedCapabilities: [],
        grantedCapabilities: [],
        persistStorage: false,
        frameEl: frame,
        viewportEl: vp,
        hostOptions: {
          registry: reg,
          hostKind: 'self-hosted',
          usageMode: 'commercial-production',
          entitlementToken: tok,
          trustedEntitlementKeys: [kp.publicKey],
          requireLicenseAcceptance: true,
          licenseAcceptanceStore: createMemoryLicenseAcceptanceStore(),
          onRequestLicenseAcceptance: () =>
            createExtensionLicenseAcceptanceRecord({
              runtimeId: 'zipp-flash',
              runtimeVersion: '0.0.3',
              hostKind: 'self-hosted',
              licenseVersion: '1.0',
              licenseSha256: 'c'.repeat(64),
              usageMode: 'personal-noncommercial',
            }),
        },
      })
    ).rejects.toMatchObject({ code: 'license-not-accepted' });

    // 5. Dynamic <object><embed> where embed.src is mutated AFTER appendChild promotes parent <object>
    const { HostDomPatcher } = await import('../src/dom-patcher');
    const swfArchive = await ContainerArchive.open({
      'manifest.json': JSON.stringify({ name: 'DynObjEmbed', version: '1.0.0', engine: 2, main: 'index.html' }),
      'index.html': '<!doctype html><html><body></body></html>',
      'games/late.swf': new Uint8Array([0x46, 0x57, 0x53, 9, 0, 0, 0, 0]),
    });
    const hostRoot = document.createElement('div');
    const hostVp = document.createElement('div');
    hostRoot.appendChild(hostVp);
    document.body.appendChild(hostRoot);
    const started: string[] = [];
    const dynPatcher = new HostDomPatcher({
      docRootEl: hostRoot,
      viewportEl: hostVp,
      archive: swfArchive,
      entryPath: 'index.html',
      permissions: { permissions: {} },
      netGranted: false,
      embeds: { frames: false, apps: true },
      callbacks: {
        onEvent: () => undefined,
        onSync: () => undefined,
        onNestedApp: (_box, src) => {
          started.push(src);
          return { dispose: () => undefined, ended: Promise.resolve() };
        },
      },
    });
    try {
      dynPatcher.applyOps([
        ['e', 200, 'object', { type: 'application/x-shockwave-flash' }],
        ['e', 201, 'embed', {}],
        ['c', 200, [201]],
        ['c', 1, [200]],
      ]);
      expect(started).toEqual([]);
      dynPatcher.applyOps([['a', 201, 'src', 'games/late.swf']]);
      expect(started).toEqual(['/games/late.swf']);
    } finally {
      dynPatcher.dispose();
      hostRoot.remove();
      swfArchive.dispose();
    }

    // 6. Queued modal license prompt abort eviction & follower persistence / callback delivery
    const storeA = createMemoryLicenseAcceptanceStore();
    const storeB = createMemoryLicenseAcceptanceStore();
    const acceptedA = vi.fn();
    const acceptedB = vi.fn();
    const promptReg = new ExtensionRuntimeRegistry({ runtimeUrl: '/runtime/' });
    promptReg.registerPack(makeStagedEntry('zipp-flash'), '/runtime/extensions/zipp-flash/0.1.0/');
    promptReg.registerAdapterFactory('zipp-flash', () => makeStubAdapter('zipp-flash', 'supported').adapter);
    const swfBytes = new Uint8Array([0x46, 0x57, 0x53, 9, 0, 0, 0, 0]);
    const swfManifest = {
      id: 'zipp-flash' as const,
      adapterApiVersion: 1 as const,
      entry: 'app/demo.swf',
      format: 'swf' as const,
    };

    const mkFrames = () => {
      const frame = document.createElement('div');
      const vp = document.createElement('div');
      document.body.append(frame, vp);
      return { frame, vp, cleanup: () => { frame.remove(); vp.remove(); } };
    };
    const f1 = mkFrames();
    const f2 = mkFrames();
    const f3 = mkFrames();
    try {
      // First mount opens modal prompt and is aborted before user decides -> must NOT poison the next mount
      const ac1 = new AbortController();
      const firstMount = mountExtensionRuntimeSession({
        appId: 'queued-1',
        runtimeUrl: '/runtime/',
        viewportEl: f1.vp,
        frameEl: f1.frame,
        config: swfManifest,
        guestBytes: swfBytes,
        requestedCapabilities: [],
        grantedCapabilities: [],
        permissions: { permissions: {} },
        persistStorage: false,
        signal: ac1.signal,
        hostOptions: {
          registry: promptReg,
          hostKind: 'softn',
          usageMode: 'personal-noncommercial',
          requireLicenseAcceptance: true,
          licenseAcceptanceStore: storeA,
        },
      });
      await vi.waitFor(() =>
        expect(f1.frame.querySelector('[data-softn-extension-license-dialog="zipp-flash"]')).not.toBeNull()
      );
      ac1.abort();
      await expect(firstMount).rejects.toThrow();

      // Two concurrent mounts share ONE fresh modal prompt; both distinct stores + callbacks must receive acceptance
      const secondMount = mountExtensionRuntimeSession({
        appId: 'queued-2',
        runtimeUrl: '/runtime/',
        viewportEl: f2.vp,
        frameEl: f2.frame,
        config: swfManifest,
        guestBytes: swfBytes,
        requestedCapabilities: [],
        grantedCapabilities: [],
        permissions: { permissions: {} },
        persistStorage: false,
        hostOptions: {
          registry: promptReg,
          hostKind: 'softn',
          usageMode: 'personal-noncommercial',
          requireLicenseAcceptance: true,
          licenseAcceptanceStore: storeA,
          onLicenseAccepted: acceptedA,
        },
      });
      const thirdMount = mountExtensionRuntimeSession({
        appId: 'queued-3',
        runtimeUrl: '/runtime/',
        viewportEl: f3.vp,
        frameEl: f3.frame,
        config: swfManifest,
        guestBytes: swfBytes,
        requestedCapabilities: [],
        grantedCapabilities: [],
        permissions: { permissions: {} },
        persistStorage: false,
        hostOptions: {
          registry: promptReg,
          hostKind: 'softn',
          usageMode: 'personal-noncommercial',
          requireLicenseAcceptance: true,
          licenseAcceptanceStore: storeB,
          onLicenseAccepted: acceptedB,
        },
      });
      await vi.waitFor(() =>
        expect(f2.frame.querySelector('[data-softn-extension-license-dialog="zipp-flash"]')).not.toBeNull()
      );
      // Coalesced: thirdMount waits on secondMount's dialog rather than opening a second dialog
      expect(f3.frame.querySelector('[data-softn-extension-license-dialog="zipp-flash"]')).toBeNull();

      const dialog = f2.frame.querySelector('[data-softn-extension-license-dialog="zipp-flash"]') as HTMLElement;
      const acceptCheck = dialog.querySelector('[data-softn-license-accept]') as HTMLInputElement;
      const confirmBtn = dialog.querySelector('[data-softn-license-confirm]') as HTMLButtonElement;
      acceptCheck.checked = true;
      acceptCheck.dispatchEvent(new Event('change'));
      confirmBtn.click();

      const [m2, m3] = await Promise.all([secondMount, thirdMount]);
      try {
        expect(acceptedA).toHaveBeenCalledTimes(1);
        expect(acceptedB).toHaveBeenCalledTimes(1);
        expect(await storeA.get('zipp-flash')).not.toBeNull();
        expect(await storeB.get('zipp-flash')).not.toBeNull();
      } finally {
        await m2.dispose();
        await m3.dispose();
      }
    } finally {
      f1.cleanup();
      f2.cleanup();
      f3.cleanup();
    }

    // 7. Archive listVirtualDirectory({ includePrivate: false }) hides private dirs and manifest DB paths
    const privArchive = await ContainerArchive.open({
      'manifest.json': JSON.stringify({
        name: 'PrivateListing',
        version: '1.0.0',
        engine: 2,
        main: 'index.html',
        databases: [{ name: 'main', file: 'data/secret.sqlite' }],
      }),
      'index.html': '<!doctype html><p>ok</p>',
      'assets/logo.txt': 'logo',
      'server/secret.php': '<?php echo 1;',
      'data/secret.sqlite': new Uint8Array([1, 2, 3]),
    });
    try {
      const rootListing = privArchive.listVirtualDirectory('/', { includePrivate: false });
      const rootDirs = rootListing.filter((e) => e.kind === 'dir').map((e) => e.name);
      expect(rootDirs).not.toContain('server');
      expect(rootDirs).toContain('assets');
      const dataListing = privArchive.listVirtualDirectory('/data', { includePrivate: false });
      const dataFiles = dataListing.filter((e) => e.kind === 'file').map((e) => e.name);
      expect(dataFiles).not.toContain('secret.sqlite');
    } finally {
      privArchive.dispose();
    }
  });
});

describe('ZIPP Runtime Extensions — zipp-office & zipp-bi sniffing, bundling, entitlements & nested embeds', () => {
  const enc = new TextEncoder();

  function makeUtf16LeBytes(text: string): Uint8Array {
    const out = new Uint8Array(text.length * 2);
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      out[i * 2] = code & 0xff;
      out[i * 2 + 1] = (code >> 8) & 0xff;
    }
    return out;
  }

  function makeOle2WithMarker(markerUtf16: string): Uint8Array {
    const marker = makeUtf16LeBytes(markerUtf16);
    const buf = new Uint8Array(512 + marker.length);
    buf.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
    buf.set(marker, 64);
    return buf;
  }

  function makeAccessHeader(sig: 'Standard Jet DB' | 'Standard ACE DB'): Uint8Array {
    const buf = new Uint8Array(64);
    buf.set([0x00, 0x01, 0x00, 0x00], 0);
    buf.set(enc.encode(sig), 4);
    return buf;
  }

  it('sniffs Office (VBA, Access, Excel, encrypted OLE2) and BI (PBIP, bi-native, PBIX/PBIT) without misclassifying SoftN archives', async () => {
    // Jet .mdb & ACE .accdb
    const mdb = inspectGuestBinaryFormat(makeAccessHeader('Standard Jet DB'), 'Northwind.mdb');
    expect(mdb).toMatchObject({ detected: true, runtimeId: 'zipp-office', format: 'mdb', optionalModules: ['access'] });

    const accdb = inspectGuestBinaryFormat(makeAccessHeader('Standard ACE DB'), 'Orders.accdb');
    expect(accdb).toMatchObject({ detected: true, runtimeId: 'zipp-office', format: 'accdb', optionalModules: ['access'] });

    // OLE2 BIFF8 .xls, vbaProject.bin, and encrypted Office refusal
    const xls = inspectGuestBinaryFormat(makeOle2WithMarker('\0Workbook\0'), 'Budget.xls');
    expect(xls).toMatchObject({ detected: true, runtimeId: 'zipp-office', format: 'xls', optionalModules: ['excel'] });

    const vbaBin = inspectGuestBinaryFormat(makeOle2WithMarker('PROJECT'), 'vbaProject.bin');
    expect(vbaBin).toMatchObject({ detected: true, runtimeId: 'zipp-office', format: 'vba-project-bin' });

    const encryptedOle = makeOle2WithMarker('EncryptedPackage');
    const encRes = inspectGuestBinaryFormat(encryptedOle, 'Secret.xlsx');
    expect(encRes).toMatchObject({ detected: false, encrypted: true, runtimeId: 'zipp-office' });
    await expect(
      exportExtensionSoftnBundle({ name: 'Locked', fileName: 'Secret.xlsx', bytes: encryptedOle })
    ).rejects.toMatchObject({ code: 'unsupported-format', runtimeId: 'zipp-office' });

    // OOXML .xlsx, .xlsm, .xlsb
    const xlsxZip = zipSync({ 'xl/workbook.xml': enc.encode('<workbook/>') });
    expect(inspectGuestBinaryFormat(xlsxZip, 'Book1.xlsx')).toMatchObject({
      detected: true,
      runtimeId: 'zipp-office',
      format: 'xlsx',
      optionalModules: ['excel'],
    });

    const xlsmZip = zipSync({
      'xl/workbook.xml': enc.encode('<workbook/>'),
      'xl/vbaProject.bin': makeOle2WithMarker('PROJECT'),
    });
    expect(inspectGuestBinaryFormat(xlsmZip, 'Macros.xlsm')).toMatchObject({
      detected: true,
      runtimeId: 'zipp-office',
      format: 'xlsm',
      optionalModules: ['excel'],
    });

    const xlsbZip = zipSync({ 'xl/workbook.bin': new Uint8Array([1, 2, 3, 4]) });
    expect(inspectGuestBinaryFormat(xlsbZip, 'Fast.xlsb')).toMatchObject({
      detected: true,
      runtimeId: 'zipp-office',
      format: 'xlsb',
      optionalModules: ['excel'],
    });

    // Access Mode A ZIP & JSON, VBA project ZIP / JSON / .bas
    const accessZip = zipSync({ 'access-export.json': enc.encode('{"tables":[],"forms":[]}') });
    expect(inspectGuestBinaryFormat(accessZip, 'app-access.zip')).toMatchObject({
      detected: true,
      runtimeId: 'zipp-office',
      format: 'access-bundle',
      optionalModules: ['access'],
    });
    expect(
      inspectGuestBinaryFormat(enc.encode('{"tables":[{"name":"Items"}],"forms":[]}'), 'access-export.json')
    ).toMatchObject({ detected: true, runtimeId: 'zipp-office', format: 'access-bundle', optionalModules: ['access'] });

    const vbaZip = zipSync({ 'vba-project.json': enc.encode('{"modules":[{"name":"Mod1","code":"Sub Go()\\nEnd Sub"}]}') });
    expect(inspectGuestBinaryFormat(vbaZip, 'macros.zip')).toMatchObject({
      detected: true,
      runtimeId: 'zipp-office',
      format: 'vba-project',
    });
    expect(
      inspectGuestBinaryFormat(enc.encode('Attribute VB_Name = "Calc"\nPublic Function AddOne(x) As Long\nAddOne = x + 1\nEnd Function\n'), 'Calc.bas')
    ).toMatchObject({ detected: true, runtimeId: 'zipp-office', format: 'vba-source' });

    // ZIPP-BI: PBIP ZIP, inspect-only PBIX/PBIT, and FormLogic bi-native JSON
    const pbipZip = zipSync({
      'Sales.pbip': enc.encode('{"version":"1.0"}'),
      'Sales.Report/definition.pbir': enc.encode('{}'),
      'Sales.SemanticModel/definition/model.tmdl': enc.encode('model Model'),
    });
    expect(inspectGuestBinaryFormat(pbipZip, 'sales.pbip.zip')).toMatchObject({
      detected: true,
      runtimeId: 'zipp-bi',
      format: 'pbip-zip',
    });

    const pbixZip = zipSync({ DataModelSchema: enc.encode('{}'), 'Report/Layout': enc.encode('{}') });
    const pbixRes = inspectGuestBinaryFormat(pbixZip, 'Legacy.pbix');
    expect(pbixRes).toMatchObject({ detected: true, runtimeId: 'zipp-bi', format: 'pbix' });
    expect(pbixRes.warnings.some((w) => /inspect-only/i.test(w))).toBe(true);
    expect(inspectGuestBinaryFormat(pbixZip, 'Template.pbit')).toMatchObject({
      detected: true,
      runtimeId: 'zipp-bi',
      format: 'pbit',
    });

    const biNative = enc.encode(JSON.stringify({ kind: 'zipp-bi-native-bundle', schemaVersion: 1, title: 'Sales' }));
    expect(inspectGuestBinaryFormat(biNative, 'sales.bi.json')).toMatchObject({
      detected: true,
      runtimeId: 'zipp-bi',
      format: 'bi-native',
    });

    // Guard: SoftN archive carrying manifest.json + an xlsx file is NOT misclassified as zipp-office
    const softnWithAsset = zipSync({
      'manifest.json': enc.encode('{"name":"WebApp","version":"1.0.0","engine":2,"main":"index.html"}'),
      'index.html': enc.encode('<!doctype html><p>hi</p>'),
      'xl/workbook.xml': enc.encode('<workbook/>'),
    });
    expect(inspectGuestBinaryFormat(softnWithAsset, 'webapp.softn').detected).toBe(false);
  });

  it('exports valid zipp-office & zipp-bi .softn bundles and enforces optionalModules entitlements', async () => {
    const xlsmZip = zipSync({
      'xl/workbook.xml': enc.encode('<workbook/>'),
      'xl/vbaProject.bin': makeOle2WithMarker('PROJECT'),
    });
    const officeBundle = await exportExtensionSoftnBundle({
      name: 'Forecast Model',
      fileName: 'Forecast.xlsm',
      bytes: xlsmZip,
      runtimeVersion: '0.0.1',
    });
    expect(officeBundle.validation.valid).toBe(true);
    expect(officeBundle.applicationRuntime.id).toBe('zipp-office');
    expect(officeBundle.applicationRuntime.format).toBe('xlsm');
    expect(officeBundle.applicationRuntime.optionalModules).toEqual(['excel']);

    const officeNeeds = await containerRuntimeNeeds(officeBundle.bytes);
    expect(officeNeeds.applicationRuntime).toBe('zipp-office');
    expect(officeNeeds.tiers).toEqual([]);

    const biBytes = enc.encode(JSON.stringify({ kind: 'zipp-bi-native-bundle', schemaVersion: 1, title: 'Revenue' }));
    const biBundle = await exportExtensionSoftnBundle({
      name: 'Revenue BI',
      fileName: 'revenue.bi.json',
      bytes: biBytes,
      runtimeVersion: '0.0.1',
    });
    expect(biBundle.validation.valid).toBe(true);
    expect(biBundle.applicationRuntime.id).toBe('zipp-bi');
    expect(biBundle.applicationRuntime.format).toBe('bi-native');
    const biNeeds = await containerRuntimeNeeds(biBundle.bytes);
    expect(biNeeds.applicationRuntime).toBe('zipp-bi');
    expect(biNeeds.tiers).toEqual([]);

    // Commercial entitlement checks optionalModules: ['excel'] on zipp-office
    const { publicKey, privateKey } = makeEd25519KeyPair('ent-office-2026');
    const now = 1_800_000_000;
    const signClaims = (claims: EntitlementClaims): EntitlementTokenEnvelope => {
      const payload = enc.encode(JSON.stringify(claims));
      const sig = crypto.sign(null, payload, privateKey);
      return {
        tokenVersion: 1,
        algorithm: 'Ed25519',
        keyId: 'ent-office-2026',
        payloadBase64Url: toBase64Url(payload),
        signature: toBase64Url(new Uint8Array(sig.buffer, sig.byteOffset, sig.byteLength)),
      };
    };

    const baseOfficeToken = signClaims({
      tokenVersion: 1,
      iss: 'https://formlogic.com',
      aud: 'self-hosted',
      licenseId: 'LIC-OFF-1',
      customerId: 'CUST-1',
      licenseIdentifier: PROPRIETARY_EXTENSION_LICENSE_ID,
      usageClass: 'commercial-self-hosted',
      allowedRuntimes: ['zipp-office'],
      allowedDomains: ['office.acme.com'],
      iat: now - 10,
      exp: now + 600,
    });
    const deniedExcel = await evaluateExtensionEntitlement({
      runtimeId: 'zipp-office',
      hostKind: 'self-hosted',
      usageMode: 'commercial-production',
      hostname: 'office.acme.com',
      optionalModules: ['excel'],
      token: baseOfficeToken,
      trustedKeys: [publicKey],
      nowUnixSeconds: now,
    });
    expect(deniedExcel.allowed).toBe(false);

    const excelToken = signClaims({
      tokenVersion: 1,
      iss: 'https://formlogic.com',
      aud: 'self-hosted',
      licenseId: 'LIC-OFF-2',
      customerId: 'CUST-1',
      licenseIdentifier: PROPRIETARY_EXTENSION_LICENSE_ID,
      usageClass: 'commercial-self-hosted',
      allowedRuntimes: ['zipp-office', 'zipp-bi'],
      allowedModules: ['excel', 'access'],
      allowedDomains: ['office.acme.com'],
      iat: now - 10,
      exp: now + 600,
    });
    const allowedExcel = await evaluateExtensionEntitlement({
      runtimeId: 'zipp-office',
      hostKind: 'self-hosted',
      usageMode: 'commercial-production',
      hostname: 'office.acme.com',
      optionalModules: ['excel'],
      token: excelToken,
      trustedKeys: [publicKey],
      nowUnixSeconds: now,
    });
    expect(allowedExcel.allowed).toBe(true);
    expect(allowedExcel.mode).toBe('commercial-entitled');
  });

  it('mounts zipp-office & zipp-bi containers cleanly and detects nested .pbip.zip embeds in web containers', async () => {
    const registry = new ExtensionRuntimeRegistry({ runtimeUrl: '/runtime/' });
    const biStub = makeStubAdapter('zipp-bi', 'supported');
    const officeStub = makeStubAdapter('zipp-office', 'supported');
    registry.registerPack(
      {
        ...makeStagedEntry('zipp-bi'),
        version: '0.0.1',
        tag: 'bi-v0.0.1',
        basePath: 'zipp-bi/0.0.1/',
        formats: ['pbip-zip', 'bi-native', 'pbix', 'pbit'],
        licenseVersion: '1.1',
      },
      '/runtime/extensions/zipp-bi/0.0.1/'
    );
    registry.registerAdapterFactory('zipp-bi', () => biStub.adapter);

    registry.registerPack(
      {
        ...makeStagedEntry('zipp-office'),
        version: '0.0.1',
        tag: 'office-v0.0.1',
        basePath: 'zipp-office/0.0.1/',
        formats: ['vba-source', 'vba-project', 'vba-project-bin', 'access-bundle', 'mdb', 'accdb', 'xlsx', 'xlsm', 'xlsb', 'xls'],
        optionalModules: ['access', 'excel'],
        licenseVersion: '1.1',
      },
      '/runtime/extensions/zipp-office/0.0.1/'
    );
    registry.registerAdapterFactory('zipp-office', () => officeStub.adapter);

    const pbipZip = zipSync({
      'Sales.pbip': enc.encode('{"version":"1.0"}'),
      'Sales.Report/definition.pbir': enc.encode('{}'),
    });

    // 1. Standalone .softn bundle wrapping a .pbip.zip mounts zipp-bi cleanly
    const biExported = await exportExtensionSoftnBundle({
      name: 'Sales Dashboard',
      fileName: 'sales.pbip.zip',
      bytes: pbipZip,
      runtimeVersion: '0.0.1',
    });
    const hostBi = document.createElement('div');
    document.body.appendChild(hostBi);
    const biHandle = await mountSoftNContainer(hostBi, {
      source: biExported.bytes,
      extensionRuntime: { registry, hostKind: 'softn', usageMode: 'personal-noncommercial' },
    });
    try {
      expect(biHandle.manifest.mode).toBe('extension');
      expect(biHandle.extensionSession?.runtimeId).toBe('zipp-bi');
      expect(biHandle.extensionSession?.effectiveCapabilities).toEqual([]);
      expect(biHandle.shadowRoot.querySelector('[data-stub-runtime="zipp-bi"]')).not.toBeNull();
    } finally {
      biHandle.dispose();
      hostBi.remove();
    }

    // 2. Standalone .softn bundle wrapping an Excel .xlsx mounts zipp-office cleanly
    const xlsxZip = zipSync({ 'xl/workbook.xml': enc.encode('<workbook/>') });
    const officeExported = await exportExtensionSoftnBundle({
      name: 'Budget Model',
      fileName: 'budget.xlsx',
      bytes: xlsxZip,
      runtimeVersion: '0.0.1',
    });
    const hostOffice = document.createElement('div');
    document.body.appendChild(hostOffice);
    const officeHandle = await mountSoftNContainer(hostOffice, {
      source: officeExported.bytes,
      extensionRuntime: { registry, hostKind: 'softn', usageMode: 'personal-noncommercial' },
    });
    try {
      expect(officeHandle.manifest.mode).toBe('extension');
      expect(officeHandle.extensionSession?.runtimeId).toBe('zipp-office');
      expect(officeHandle.shadowRoot.querySelector('[data-stub-runtime="zipp-office"]')).not.toBeNull();
    } finally {
      officeHandle.dispose();
      hostOffice.remove();
    }

    // 3. Container runtime needs discovers nested .pbip.zip and .xlsx inside a standard HTML web app
    const webAppArchive = zipSync({
      'manifest.json': enc.encode(JSON.stringify({ name: 'AnalyticsPortal', version: '1.0.0', engine: 2, main: 'index.html' })),
      'index.html': enc.encode('<!doctype html><softn-app src="reports/sales.pbip.zip"></softn-app><softn-app src="sheets/model.xlsx"></softn-app>'),
      'reports/sales.pbip.zip': pbipZip,
      'sheets/model.xlsx': xlsxZip,
    });
    const portalNeeds = await containerRuntimeNeeds(webAppArchive);
    expect(portalNeeds.applicationRuntimes).toContain('zipp-bi');
    expect(portalNeeds.applicationRuntimes).toContain('zipp-office');
  });
});
