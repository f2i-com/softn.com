/**
 * Unit tests for `packages/@softn/container/scripts/sync-extension-assets.mjs`
 * covering atomic staging, core-only zero-proprietary guarantee, SHA-256 tamper
 * detection, Ed25519 detached signature checks, and forbidden-file rejection.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  PROPRIETARY_LICENSE,
  checkStagedExtensions,
  sha256Hex,
  syncExtensions,
  verifyAndUnpackLockedPack,
} from '../../packages/@softn/container/scripts/sync-extension-assets.mjs';
import { isHostedRuntimeFile } from '../build/container-runtime-assets.mjs';
import {
  analyzeHostedAppNeeds,
  pruneHostedRuntimeEntries,
  shouldPruneWebrootAsset,
} from '../build/prune-hosted-runtime.mjs';

function makeZip(entries) {
  const local = [];
  const cd = [];
  let off = 0;
  for (const { name, data } of entries) {
    const nb = Buffer.from(name, 'utf8');
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const comp = zlib.deflateRawSync(raw);
    const crc = zlib.crc32(raw) >>> 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nb.length, 26);
    local.push(lh, nb, comp);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(0x0314, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nb.length, 28);
    ch.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    ch.writeUInt32LE(off, 42);
    cd.push(ch, nb);
    off += lh.length + nb.length + comp.length;
  }
  const cdBuf = Buffer.concat(cd);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(off, 16);
  return Buffer.concat([...local, cdBuf, eocd]);
}

function makeFixturePack() {
  const adapter = Buffer.from('export function createRuntimeAdapter() { return { id: "zipp-dotnet", apiVersion: 1 }; }\n');
  const lic = Buffer.from(`Proprietary licence (${PROPRIETARY_LICENSE})\n`);
  const notices = Buffer.from('Third-party notices\n');
  const manifest = {
    manifestSchemaVersion: 1,
    runtimeId: 'zipp-dotnet',
    displayName: 'ZIPP-.NET',
    runtimeVersion: '0.1.0',
    adapterApiVersion: 1,
    sourceCommit: '1'.repeat(40),
    generatedAt: '2026-12-09T00:00:00Z',
    internalEngines: {},
    supportedInputKinds: ['pe-managed'],
    requiredHostApis: ['Worker', 'WebAssembly'],
    license: PROPRIETARY_LICENSE,
    licensing: {
      nonCommercialDevelopment: true,
      commercialEvaluationPermitted: true,
      permittedDevelopmentHosts: ['softn', 'oaiy'],
      commercialLicenseRequired: true,
      commercialLicensingUrl: 'https://formlogic.com',
      redistributionRequiresPermission: true,
      sourceAvailable: false,
      userCodeUnencumbered: true,
    },
    noticeFiles: { license: 'LICENSE.txt', thirdPartyNotices: 'THIRD-PARTY-NOTICES.txt' },
    experimental: false,
    capabilities: { supported: ['storage'], defaultGranted: [] },
    resourceDefaults: {},
    entry: 'adapters/softn-adapter.js',
    files: [
      { path: 'adapters/softn-adapter.js', bytes: adapter.length, sha256: sha256Hex(adapter) },
      { path: 'LICENSE.txt', bytes: lic.length, sha256: sha256Hex(lic) },
      { path: 'THIRD-PARTY-NOTICES.txt', bytes: notices.length, sha256: sha256Hex(notices) },
    ],
  };
  const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  const zip = makeZip([
    { name: 'runtime-manifest.json', data: manifestBytes },
    { name: 'adapters/softn-adapter.js', data: adapter },
    { name: 'LICENSE.txt', data: lic },
    { name: 'THIRD-PARTY-NOTICES.txt', data: notices },
  ]);
  return { zip, manifestBytes, manifest };
}

test('syncExtensions stages signed offline pack atomically, detects tamper, and keeps core profile empty', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'softn-ext-sync-'));
  try {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const rawPub = publicKey.export({ type: 'spki', format: 'der' }).subarray(12);
    const { zip, manifestBytes } = makeFixturePack();
    const sig = {
      formatVersion: 1,
      algorithm: 'Ed25519',
      keyId: 'test-k1',
      encoding: 'base64url-nopad',
      payloadSha256: sha256Hex(manifestBytes),
      signedAt: '2026-12-09T00:00:00Z',
      signature: Buffer.from(crypto.sign(null, manifestBytes, privateKey)).toString('base64url'),
    };
    const sums = Buffer.from(`${sha256Hex(zip)}  zipp-dotnet-0.1.0.zip\n${sha256Hex(manifestBytes)}  runtime-manifest.json\n`);

    const cacheDir = path.join(tmp, 'cache');
    const tagDir = path.join(cacheDir, 'dotnet-v0.1.0');
    fs.mkdirSync(tagDir, { recursive: true });
    fs.writeFileSync(path.join(tagDir, 'zipp-dotnet-0.1.0.zip'), zip);
    fs.writeFileSync(path.join(tagDir, 'SHA256SUMS'), sums);
    fs.writeFileSync(path.join(tagDir, 'runtime-manifest.sig'), JSON.stringify(sig));

    const lockPath = path.join(tmp, 'extensions.lock.json');
    const lock = {
      lockVersion: 1,
      registry: { repository: 'https://github.com/f2i-com/zipp-extensions', minSequence: 1 },
      license: PROPRIETARY_LICENSE,
      trustedKeys: [{ keyId: 'test-k1', algorithm: 'Ed25519', publicKeyBase64Url: rawPub.toString('base64url'), status: 'active' }],
      runtimes: {
        'zipp-dotnet': {
          enabled: true,
          version: '0.1.0',
          adapterApiVersion: 1,
          tag: 'dotnet-v0.1.0',
          archiveFile: 'zipp-dotnet-0.1.0.zip',
          archiveSha256: sha256Hex(zip),
          manifestSha256: sha256Hex(manifestBytes),
          sumsSha256: sha256Hex(sums),
          license: PROPRIETARY_LICENSE,
          licensing: {
            nonCommercialDevelopment: true,
            permittedDevelopmentHosts: ['softn', 'oaiy'],
            commercialLicenseRequired: true,
            commercialLicensingUrl: 'https://formlogic.com',
            redistributionRequiresPermission: true,
            sourceAvailable: false,
          },
          experimental: false,
        },
      },
    };
    fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2));

    const outDir = path.join(tmp, 'staged');
    const res = await syncExtensions({
      lockPath,
      outDir,
      cacheDirs: [cacheDir],
      profile: 'extended',
      requireSignature: true,
      offlineOnly: true,
    });
    assert.equal(res.staged.length, 1);
    assert.equal(res.staged[0].signed, true);
    assert.equal(res.catalogue.updatePolicy, undefined);
    const pinned = { runtimeId: 'zipp-dotnet', archiveBytes: zip, sumsBytes: sums, signatureEnvelope: sig,
      trustedKeys: lock.trustedKeys, lockEntry: { ...lock.runtimes['zipp-dotnet'], signatureKeyId: 'test-k1' } };
    assert.throws(() => verifyAndUnpackLockedPack({
      ...pinned, lockEntry: { ...pinned.lockEntry, signatureKeyId: 'test-other' },
    }), /signatureKeyId/);
    assert.throws(() => verifyAndUnpackLockedPack({ ...pinned, signatureEnvelope: null }), /required but missing/);
    assert.equal(fs.existsSync(path.join(outDir, 'catalogue.json')), true);
    assert.equal(fs.existsSync(path.join(outDir, 'LICENSE-RUNTIMES.txt')), true);
    assert.equal(checkStagedExtensions(outDir, lockPath).ok, true);
    // Dated by its packs: staged again on another day, it is the same file.
    assert.equal(res.catalogue.generatedAt, '2026-12-09T00:00:00Z');

    // Tampering with staged adapter is caught by --check
    const adapterPath = path.join(outDir, 'zipp-dotnet', '0.1.0', 'adapters', 'softn-adapter.js');
    fs.appendFileSync(adapterPath, '// tampered\n');
    const tamperedCheck = checkStagedExtensions(outDir, lockPath);
    assert.equal(tamperedCheck.ok, false);

    // Wrong archive hash fails before unpacking
    const badZip = Buffer.from(zip);
    badZip[badZip.length - 1] ^= 0xff;
    assert.throws(() =>
      verifyAndUnpackLockedPack({
        runtimeId: 'zipp-dotnet',
        lockEntry: lock.runtimes['zipp-dotnet'],
        archiveBytes: badZip,
      })
    );

    // Core profile removes staged proprietary artifacts completely
    const coreRes = await syncExtensions({ lockPath, outDir, profile: 'core' });
    assert.equal(coreRes.staged.length, 0);
    assert.equal(fs.existsSync(outDir), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('isHostedRuntimeFile excludes proprietary extensions/ unless extended profile is explicitly enabled', () => {
  assert.equal(isHostedRuntimeFile('extensions/catalogue.json', { includeExtensions: false }), false);
  assert.equal(isHostedRuntimeFile('extensions/zipp-dotnet/0.1.0/worker.js', { includeExtensions: false }), false);
  assert.equal(isHostedRuntimeFile('extensions/catalogue.json', { includeExtensions: true }), true);
  assert.equal(isHostedRuntimeFile('extensions/zipp-dotnet/0.1.0/pkg/zipp_dotnet_wasm_bg.wasm', { includeExtensions: true }), true);
  assert.equal(isHostedRuntimeFile('extensions/zipp-dotnet/0.1.0/pkg/zipp_dotnet_wasm_bg.wasm.br', { includeExtensions: true }), false);
});

test('prune-hosted-runtime keeps required extension packs, prunes unused ones, and strips metadata for core web apps', () => {
  const swfBytes = Buffer.from([0x46, 0x57, 0x53, 9, 0, 0, 0, 0]);
  // Standalone SWF bundle needs zipp-flash and does NOT need zipp-javascript-lite.wasm
  const standaloneNeeds = analyzeHostedAppNeeds(
    {
      name: 'Starfield',
      version: '1.0.0',
      engine: 2,
      main: 'app/game.swf',
      applicationRuntime: { id: 'zipp-flash', adapterApiVersion: 1, entry: 'app/game.swf', format: 'swf' },
    },
    { 'app/game.swf': swfBytes }
  );
  assert.deepEqual(standaloneNeeds.applicationRuntimes, ['zipp-flash']);
  assert.equal(standaloneNeeds.containerNeedsLiteEngine, false);
  assert.equal(
    shouldPruneWebrootAsset('assets/container-runtime/0123456789ab/extensions/zipp-flash/0.0.3/worker.js', standaloneNeeds),
    false
  );
  assert.equal(
    shouldPruneWebrootAsset('assets/container-runtime/0123456789ab/extensions/catalogue.json', standaloneNeeds),
    false
  );
  assert.equal(
    shouldPruneWebrootAsset('assets/container-runtime/0123456789ab/extensions/zipp-dotnet/0.0.2/worker.js', standaloneNeeds),
    true
  );

  // HTML arcade embedding .swf files needs BOTH lite JS engine and zipp-flash
  const arcadeNeeds = analyzeHostedAppNeeds(
    { name: 'Arcade', version: '1.0.0', engine: 2, main: 'index.html' },
    { 'index.html': '<!doctype html><embed src="games/a.swf">', 'games/a.swf': swfBytes }
  );
  assert.deepEqual(arcadeNeeds.applicationRuntimes, ['zipp-flash']);
  assert.equal(arcadeNeeds.containerNeedsLiteEngine, true);

  // Pure HTML app prunes all extensions/ files including catalogue.json and LICENSE-RUNTIMES.txt
  const plainNeeds = analyzeHostedAppNeeds(
    { name: 'Plain', version: '1.0.0', engine: 2, main: 'index.html' },
    { 'index.html': '<!doctype html><p>Hello</p>' }
  );
  assert.deepEqual(plainNeeds.applicationRuntimes, []);
  assert.equal(
    shouldPruneWebrootAsset('assets/container-runtime/0123456789ab/extensions/catalogue.json', plainNeeds),
    true
  );
  assert.equal(
    shouldPruneWebrootAsset('assets/container-runtime/0123456789ab/extensions/LICENSE-RUNTIMES.txt', plainNeeds),
    true
  );

  // Standalone extension app prunes classic UI / core-runtime chunks and compressed twins
  assert.equal(
    shouldPruneWebrootAsset('assets/UiApplicationSurface-abc123.js.br', standaloneNeeds),
    true
  );
  assert.equal(
    shouldPruneWebrootAsset('assets/container-runtime/0123456789ab/pkg/softn_wasm_bg.wasm.gz', standaloneNeeds),
    true
  );
});

test('pruneHostedRuntimeEntries merges nested .softn needs safely and rewrites catalogue.json without stale twins', () => {
  const swfBytes = Buffer.from([0x46, 0x57, 0x53, 9, 0, 0, 0, 0]);
  const childZip = makeZip([
    {
      name: 'manifest.json',
      data: JSON.stringify({
        name: 'Child3DAndFlash',
        version: '1.0.0',
        engine: 2,
        main: 'index.html',
      }),
    },
    {
      name: 'index.html',
      data: '<!doctype html><script type="module">import * as THREE from "three"; new THREE.Scene();</script><embed src="mini.swf">',
    },
    { name: 'mini.swf', data: swfBytes },
  ]);

  const entries = {
    'webroot/assets/vendor-three-abc.js': Buffer.from('// three'),
    'webroot/assets/vendor-three-abc.js.br': Buffer.from('// three br'),
    'webroot/assets/container-runtime/0123456789ab/extensions/catalogue.json': Buffer.from(
      JSON.stringify({
        schemaVersion: 1,
        license: PROPRIETARY_LICENSE,
        runtimes: {
          'zipp-flash': { runtimeId: 'zipp-flash', version: '0.0.3' },
          'zipp-dotnet': { runtimeId: 'zipp-dotnet', version: '0.0.2' },
        },
      })
    ),
    'webroot/assets/container-runtime/0123456789ab/extensions/catalogue.json.br': Buffer.from('stale-br'),
    'webroot/assets/container-runtime/0123456789ab/extensions/catalogue.json.gz': Buffer.from('stale-gz'),
    'webroot/assets/container-runtime/0123456789ab/extensions/zipp-flash/0.0.3/worker.js': Buffer.from('// flash'),
    'webroot/assets/container-runtime/0123456789ab/extensions/zipp-dotnet/0.0.2/worker.js': Buffer.from('// dotnet'),
  };

  const { needs } = pruneHostedRuntimeEntries(
    entries,
    { name: 'ParentHost', version: '1.0.0', engine: 2, main: 'index.html' },
    { 'index.html': '<!doctype html><div id="app"></div>', 'embedded/child.softn': childZip }
  );

  // Nested .softn features (three + zipp-flash) merged into parent needs
  assert.equal(needs.usesThree, true);
  assert.deepEqual(needs.applicationRuntimes, ['zipp-flash']);
  assert.ok(entries['webroot/assets/vendor-three-abc.js']);
  assert.ok(entries['webroot/assets/container-runtime/0123456789ab/extensions/zipp-flash/0.0.3/worker.js']);
  assert.equal(entries['webroot/assets/container-runtime/0123456789ab/extensions/zipp-dotnet/0.0.2/worker.js'], undefined);

  // Rewritten catalogue.json advertises only zipp-flash and deletes stale .br/.gz twins
  const rewrittenCat = JSON.parse(
    entries['webroot/assets/container-runtime/0123456789ab/extensions/catalogue.json'].toString('utf8')
  );
  assert.deepEqual(Object.keys(rewrittenCat.runtimes), ['zipp-flash']);
  assert.equal(entries['webroot/assets/container-runtime/0123456789ab/extensions/catalogue.json.br'], undefined);
  assert.equal(entries['webroot/assets/container-runtime/0123456789ab/extensions/catalogue.json.gz'], undefined);
});

test('syncExtensions stages signed zipp-office & zipp-bi packs (v1.1 licence), rejects Office/BI guest binaries, and prunes cleanly', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'softn-ext-office-bi-'));
  try {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const rawPub = publicKey.export({ type: 'spki', format: 'der' }).subarray(12);

    const makeRuntimePack = (runtimeId, displayName, formats, extraEntries = []) => {
      const adapter = Buffer.from(`export function createRuntimeAdapter() { return { id: "${runtimeId}", apiVersion: 1 }; }\n`);
      const lic = Buffer.from(`ZIPP RUNTIME EXTENSIONS PROPRIETARY LICENCE\nIdentifier: ${PROPRIETARY_LICENSE}\nVersion: 1.1\n`);
      const notices = Buffer.from(`Third-party notices for ${runtimeId}\n`);
      const manifest = {
        manifestSchemaVersion: 1,
        runtimeId,
        displayName,
        runtimeVersion: '0.0.1',
        adapterApiVersion: 1,
        sourceCommit: '2'.repeat(40),
        generatedAt: '2026-12-09T00:00:00Z',
        internalEngines: {},
        supportedInputKinds: formats,
        requiredHostApis: ['Worker', 'WebAssembly'],
        license: PROPRIETARY_LICENSE,
        licenseVersion: '1.1',
        licenseSha256: sha256Hex(lic),
        licensing: {
          licensor: 'Website Live Pty Ltd',
          nonCommercialDevelopment: true,
          commercialEvaluationPermitted: true,
          commercialEvaluationDays: 30,
          publicHostingRequiresLicense: true,
          permittedDevelopmentHosts: ['softn', 'oaiy'],
          commercialLicenseRequired: true,
          commercialLicensingUrl: 'https://formlogic.com',
          licenseUrl: 'https://github.com/f2i-com/zipp-extensions/blob/main/LICENSE-RUNTIMES.txt',
          redistributionRequiresPermission: true,
          sourceAvailable: false,
          userCodeUnencumbered: true,
        },
        noticeFiles: { license: 'LICENSE.txt', thirdPartyNotices: 'THIRD-PARTY-NOTICES.txt' },
        experimental: false,
        capabilities: { supported: ['storage'], defaultGranted: [] },
        resourceDefaults: {},
        entry: 'adapters/softn-adapter.js',
        files: [
          { path: 'adapters/softn-adapter.js', bytes: adapter.length, sha256: sha256Hex(adapter) },
          { path: 'LICENSE.txt', bytes: lic.length, sha256: sha256Hex(lic) },
          { path: 'THIRD-PARTY-NOTICES.txt', bytes: notices.length, sha256: sha256Hex(notices) },
        ],
      };
      const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
      const zip = makeZip([
        { name: 'runtime-manifest.json', data: manifestBytes },
        { name: 'adapters/softn-adapter.js', data: adapter },
        { name: 'LICENSE.txt', data: lic },
        { name: 'THIRD-PARTY-NOTICES.txt', data: notices },
        ...extraEntries,
      ]);
      const sig = {
        formatVersion: 1,
        algorithm: 'Ed25519',
        keyId: 'test-k2',
        encoding: 'base64url-nopad',
        payloadSha256: sha256Hex(manifestBytes),
        signedAt: '2026-12-09T00:00:00Z',
        signature: Buffer.from(crypto.sign(null, manifestBytes, privateKey)).toString('base64url'),
      };
      return { zip, manifestBytes, lic, sig };
    };

    const officePack = makeRuntimePack('zipp-office', 'ZIPP-Office', ['vba-source', 'xlsx', 'mdb', 'accdb']);
    const biPack = makeRuntimePack('zipp-bi', 'ZIPP-BI', ['pbip-zip', 'bi-native', 'pbix', 'pbit']);

    const cacheDir = path.join(tmp, 'cache');
    const writeCache = (tag, file, pack) => {
      const dir = path.join(cacheDir, tag);
      fs.mkdirSync(dir, { recursive: true });
      const sums = Buffer.from(`${sha256Hex(pack.zip)}  ${file}\n${sha256Hex(pack.manifestBytes)}  runtime-manifest.json\n`);
      fs.writeFileSync(path.join(dir, file), pack.zip);
      fs.writeFileSync(path.join(dir, 'SHA256SUMS'), sums);
      fs.writeFileSync(path.join(dir, 'runtime-manifest.sig'), JSON.stringify(pack.sig));
      return sums;
    };
    const officeSums = writeCache('office-v0.0.1', 'zipp-office-0.0.1.zip', officePack);
    const biSums = writeCache('bi-v0.0.1', 'zipp-bi-0.0.1.zip', biPack);

    const lockPath = path.join(tmp, 'extensions.lock.json');
    const lock = {
      lockVersion: 1,
      registry: { repository: 'https://github.com/f2i-com/zipp-extensions', minSequence: 12 },
      license: PROPRIETARY_LICENSE,
      trustedKeys: [{ keyId: 'test-k2', algorithm: 'Ed25519', publicKeyBase64Url: rawPub.toString('base64url'), status: 'active' }],
      runtimes: {
        'zipp-office': {
          enabled: true,
          version: '0.0.1',
          adapterApiVersion: 1,
          tag: 'office-v0.0.1',
          archiveFile: 'zipp-office-0.0.1.zip',
          archiveSha256: sha256Hex(officePack.zip),
          manifestSha256: sha256Hex(officePack.manifestBytes),
          sumsSha256: sha256Hex(officeSums),
          license: PROPRIETARY_LICENSE,
          licenseVersion: '1.1',
          licenseSha256: sha256Hex(officePack.lic),
          experimental: false,
        },
        'zipp-bi': {
          enabled: true,
          version: '0.0.1',
          adapterApiVersion: 1,
          tag: 'bi-v0.0.1',
          archiveFile: 'zipp-bi-0.0.1.zip',
          archiveSha256: sha256Hex(biPack.zip),
          manifestSha256: sha256Hex(biPack.manifestBytes),
          sumsSha256: sha256Hex(biSums),
          license: PROPRIETARY_LICENSE,
          licenseVersion: '1.1',
          licenseSha256: sha256Hex(biPack.lic),
          experimental: false,
        },
      },
    };
    fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2));

    const outDir = path.join(tmp, 'staged');
    const res = await syncExtensions({
      lockPath,
      outDir,
      cacheDirs: [cacheDir],
      profile: 'extended',
      requireSignature: true,
      offlineOnly: true,
    });
    assert.equal(res.staged.length, 2);
    assert.equal(checkStagedExtensions(outDir, lockPath).ok, true);
    assert.throws(() => verifyAndUnpackLockedPack({
      runtimeId: 'zipp-office', lockEntry: { ...lock.runtimes['zipp-office'], licenseVersion: '9.9' },
      archiveBytes: officePack.zip, sumsBytes: officeSums, signatureEnvelope: officePack.sig, trustedKeys: lock.trustedKeys,
    }), /licenseVersion/);

    // Forbidden Office/BI sample files inside packs are rejected
    for (const badName of ['sample.xlsx', 'sample.accdb', 'cache.abf', 'report.pbix']) {
      const badPack = makeRuntimePack('zipp-office', 'ZIPP-Office', ['xlsx'], [{ name: badName, data: 'forbidden' }]);
      assert.throws(() =>
        verifyAndUnpackLockedPack({
          runtimeId: 'zipp-office',
          lockEntry: {
            ...lock.runtimes['zipp-office'],
            archiveSha256: sha256Hex(badPack.zip),
            manifestSha256: sha256Hex(badPack.manifestBytes),
          },
          archiveBytes: badPack.zip,
        })
      );
    }

    // Hosted runtime pruning retains zipp-office & zipp-bi when referenced, and prunes unused runtimes
    const portalNeeds = analyzeHostedAppNeeds(
      { name: 'OfficeBiPortal', version: '1.0.0', engine: 2, main: 'index.html' },
      {
        'index.html': '<!doctype html><softn-app src="sheets/budget.xlsx"></softn-app><softn-app src="dash/sales.bi.json"></softn-app>',
        'sheets/budget.xlsx': Buffer.from([0x50, 0x4b, 0x03, 0x04]),
        'dash/sales.bi.json': Buffer.from('{"kind":"zipp-bi-native-bundle"}'),
      }
    );
    assert.ok(portalNeeds.applicationRuntimes.includes('zipp-office'));
    assert.ok(portalNeeds.applicationRuntimes.includes('zipp-bi'));
    assert.equal(
      shouldPruneWebrootAsset('assets/container-runtime/0123456789ab/extensions/zipp-office/0.0.1/worker.js', portalNeeds),
      false
    );
    assert.equal(
      shouldPruneWebrootAsset('assets/container-runtime/0123456789ab/extensions/zipp-bi/0.0.1/worker.js', portalNeeds),
      false
    );
    assert.equal(
      shouldPruneWebrootAsset('assets/container-runtime/0123456789ab/extensions/zipp-flash/0.0.3/worker.js', portalNeeds),
      true
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
