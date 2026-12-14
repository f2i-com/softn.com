#!/usr/bin/env node
/** Review a signed distribution checkout and advance the reproducible build pins.
 * The local lock is the trust root. Never import a public key from the update.
 * By default only report. --apply verifies the complete candidate in isolation. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import {
  ALLOWLISTED_RUNTIMES, DEFAULT_LOCK_PATH, checkStagedExtensions, sha256Hex,
  syncExtensions, verifyDetachedEd25519,
} from '../../packages/@softn/container/scripts/sync-extension-assets.mjs';

const samePolicy = ['adapterApiVersion', 'license', 'licenseVersion', 'licenseSha256',
  'licensing', 'experimental', 'formats', 'optionalModules'];
const digests = ['archiveSha256', 'manifestSha256', 'sumsSha256'];
const releaseFields = ['version', 'tag', 'archiveFile', 'archiveBytes', ...digests, 'signatureKeyId'];

function stableVersion(version) {
  if (typeof version !== 'string' || !/^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/.test(version)) {
    throw new Error('Review non-stable versions manually.');
  }
  const [major, minor, patch] = version.split('.').map(BigInt);
  return (major * 1000000000n + minor) * 1000000000n + patch;
}

export function planExtensionPins(lock, bytes, signature) {
  if (lock.lockVersion !== 1 || lock.registry?.repository !== 'https://github.com/f2i-com/zipp-extensions') {
    throw new Error('Unsupported extension lock.');
  }
  const keys = lock.trustedKeys.filter(k => k.purpose === 'release-signing');
  const verified = verifyDetachedEd25519(bytes, signature, keys, lock.revokedKeyIds);
  if (!verified.valid) throw new Error('Invalid registry signature. ' + verified.reason);
  const registry = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  const digest = sha256Hex(bytes);
  if (registry.schemaVersion !== 1 || registry.repository !== lock.registry.repository ||
      !Array.isArray(registry.revokedReleases) || !Number.isSafeInteger(registry.sequence) ||
      !Number.isSafeInteger(lock.registry.minSequence) || registry.sequence < lock.registry.minSequence) {
    throw new Error('Unrecognised registry or sequence rollback.');
  }
  if (registry.sequence === lock.registry.minSequence) {
    if (digest !== lock.registry.registrySha256) throw new Error('Different registry at the same sequence.');
  } else if (['license', 'licenseVersion', 'licenseSha256'].some(k => registry[k] !== lock[k])) {
    throw new Error('Registry licence changed. Review the new terms before updating.');
  }
  const next = structuredClone(lock);
  const changes = [];
  for (const [id, previous] of Object.entries(lock.runtimes)) {
    const current = registry.runtimes?.[id];
    if (!ALLOWLISTED_RUNTIMES.has(id) || !current ||
        current.tag !== id.slice(5) + '-v' + current.version ||
        current.archiveFile !== id + '-' + current.version + '.zip' ||
        !Number.isSafeInteger(current.archiveBytes) || current.archiveBytes < 1 ||
        !digests.every(k => typeof current[k] === 'string' && /^[a-f0-9]{64}$/.test(current[k])) ||
        !keys.some(k => k.keyId === current.signatureKeyId && k.status === 'active') ||
        lock.revokedKeyIds?.includes(current.signatureKeyId)) {
      throw new Error(id + ' has an invalid release or untrusted signing key.');
    }
    if (registry.revokedReleases.some(r => r.runtimeId === id && r.version === current.version)) {
      throw new Error(id + ' release is revoked.');
    }
    if (samePolicy.some(k => !isDeepStrictEqual(previous[k], current[k]))) {
      throw new Error(id + ' compatibility or licence changed. Review this release manually.');
    }
    if (current.version === previous.version) {
      if (releaseFields.some(k => previous[k] !== current[k])) throw new Error(id + ' published release changed.');
      continue;
    }
    if (registry.sequence === lock.registry.minSequence || stableVersion(current.version) <= stableVersion(previous.version)) {
      throw new Error(id + ' version rollback or missing sequence increment.');
    }
    const entry = next.runtimes[id];
    for (const key of releaseFields) entry[key] = current[key];
    if (entry.notes) entry.notes = entry.notes.replace(previous.tag, current.tag);
    changes.push(id + ' ' + previous.version + ' → ' + entry.version);
  }
  next.registry.minSequence = registry.sequence;
  next.registry.registrySha256 = digest;
  return { next, changes };
}

export async function applyExtensionPins(previousBytes, next, lockPath = DEFAULT_LOCK_PATH, options = {}) {
  const root = path.dirname(path.resolve(lockPath));
  const dir = fs.mkdtempSync(path.join(root, '.verify-extensions-'));
  const candidate = path.join(dir, 'candidate.json');
  const outDir = path.join(dir, 'verified');
  try {
    fs.writeFileSync(candidate, JSON.stringify(next, null, 2) + '\n');
    const { staged } = await syncExtensions({ ...options, lockPath: candidate, outDir, profile: 'extended',
      requireSignature: true, includeAll: true });
    const result = checkStagedExtensions(outDir, candidate);
    if (!result.ok || staged.length !== Object.keys(next.runtimes).length || !staged.length) {
      throw new Error('Incomplete candidate. ' + result.errors.join(' '));
    }
    if (!fs.readFileSync(lockPath).equals(previousBytes)) throw new Error('Lock changed during verification. Retry.');
    fs.renameSync(candidate, lockPath);
  } finally {
    if (path.dirname(dir) === root && path.basename(dir).startsWith('.verify-extensions-')) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: {
    from: { type: 'string' }, apply: { type: 'boolean' }, offline: { type: 'boolean' },
  } });
  const from = path.resolve(values.from || path.join(path.dirname(DEFAULT_LOCK_PATH), '..', 'zipp-extensions'));
  const previous = fs.readFileSync(DEFAULT_LOCK_PATH);
  const lock = JSON.parse(previous);
  const { next, changes } = planExtensionPins(lock, fs.readFileSync(path.join(from, 'registry.json')),
    JSON.parse(fs.readFileSync(path.join(from, 'registry.sig'), 'utf8')));
  console.log('Verified registry sequence ' + next.registry.minSequence);
  for (const change of changes) console.log(change);
  if (lock.registry.registrySha256 === next.registry.registrySha256) console.log('Pins already current.');
  else if (!values.apply) console.log('Review only. Pass --apply to verify packs and write extensions.lock.json.');
  else {
    await applyExtensionPins(previous, next, DEFAULT_LOCK_PATH, {
      offlineOnly: values.offline || Boolean(process.env.SOFTN_EXTENSIONS_DIR),
      cacheDirs: (process.env.SOFTN_EXTENSIONS_DIR || '').split(path.delimiter).filter(Boolean),
    });
    console.log('Updated extensions.lock.json. Run npm run sync:extensions to stage the verified versions.');
  }
}
