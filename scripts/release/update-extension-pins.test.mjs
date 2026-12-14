import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { test } from 'node:test';
import { DEFAULT_LOCK_PATH, sha256Hex } from '../../packages/@softn/container/scripts/sync-extension-assets.mjs';
import { applyExtensionPins, planExtensionPins } from './update-extension-pins.mjs';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
function setup() {
  const lock = JSON.parse(fs.readFileSync(DEFAULT_LOCK_PATH));
  const keyId = 'test-only';
  lock.trustedKeys = [{ keyId, status: 'active', algorithm: 'Ed25519', purpose: 'release-signing',
    publicKeyBase64Url: publicKey.export({ format: 'jwk' }).x }];
  for (const record of Object.values(lock.runtimes)) record.signatureKeyId = keyId;
  const registry = {
    schemaVersion: 1, repository: lock.registry.repository, sequence: lock.registry.minSequence + 1,
    license: lock.license, licenseVersion: lock.licenseVersion, licenseSha256: lock.licenseSha256,
    revokedReleases: [], runtimes: structuredClone(lock.runtimes),
  };
  const entry = registry.runtimes['zipp-flash'];
  const version = '100.0.0';
  Object.assign(entry, { version, tag: 'flash-v' + version, archiveFile: 'zipp-flash-' + version + '.zip',
    manifestSha256: '1'.repeat(64), archiveSha256: '2'.repeat(64), sumsSha256: '3'.repeat(64),
    enabled: true, source: 'untrusted', notes: 'ignore this' });
  function plan(tamper = false) {
    const bytes = Buffer.from(JSON.stringify(registry));
    const signature = { keyId, algorithm: 'Ed25519', formatVersion: 1, encoding: 'base64url-nopad',
      payloadSha256: sha256Hex(bytes), signature: sign(null, bytes, privateKey).toString('base64url') };
    if (tamper) bytes[0] ^= 1;
    return planExtensionPins(lock, bytes, signature);
  }
  return { lock, registry, entry, plan };
}

test('signed pins advance without importing policy, keys or enabled flags', () => {
  const { plan, lock, registry, entry } = setup();
  const { next, changes } = plan();
  assert.equal(changes.length, 1);
  assert.equal(next.registry.minSequence, registry.sequence);
  const pin = next.runtimes['zipp-flash'];
  assert.equal(pin.tag, entry.tag);
  assert.equal(pin.archiveSha256, entry.archiveSha256);
  assert.match(pin.notes, /flash-v100\.0\.0/);
  assert.equal(pin.enabled, lock.runtimes['zipp-flash'].enabled);
  assert.equal(pin.source, 'github-release');
  assert.deepEqual(next.trustedKeys, lock.trustedKeys);
  assert.deepEqual(next.runtimes['zipp-ios'], lock.runtimes['zipp-ios']);
});

test('refuse tampering, revocation, replay and incompatible changes', () => {
  assert.throws(() => setup().plan(true), /signature/);
  for (const [modify, error] of [
    [s => s.registry.sequence -= 2, /rollback/],
    [s => s.registry.sequence--, /same sequence/],
    [s => s.registry.revokedReleases.push({ runtimeId: 'zipp-flash', version: s.entry.version }), /revoked/],
    [s => s.lock.revokedKeyIds = ['test-only'], /revoked/],
    [s => s.entry.licenseVersion = '99.0', /licence/],
    [s => s.registry.runtimes['zipp-android'].archiveSha256 = 'a'.repeat(64), /published release changed/],
    [s => s.entry.experimental = true, /compatibility/],
    [s => s.entry.archiveFile = '../another.zip', /invalid release/],
    [s => Object.assign(s.entry, { version: '0.0.0', tag: 'flash-v0.0.0', archiveFile: 'zipp-flash-0.0.0.zip' }), /rollback/],
  ]) {
    const state = setup();
    modify(state);
    assert.throws(() => state.plan(), error);
  }
});

test('offline failure leaves the previous lock intact and no half-written candidate', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'test-softn-pins-'));
  t.after(() => {
    if (path.dirname(dir) === path.resolve(os.tmpdir()) && path.basename(dir).startsWith('test-softn-pins-')) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  const { lock, plan } = setup();
  const previous = Buffer.from(JSON.stringify(lock));
  const file = path.join(dir, 'extensions.lock.json');
  fs.writeFileSync(file, previous);
  await assert.rejects(applyExtensionPins(previous, plan().next, file, {
    downloadCacheDir: path.join(dir, 'empty'), offlineOnly: true,
  }), /not found in offline cache/);
  assert.deepEqual(fs.readFileSync(file), previous);
  assert.deepEqual(fs.readdirSync(dir), ['extensions.lock.json']);
});
