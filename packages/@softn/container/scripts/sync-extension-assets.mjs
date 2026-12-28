#!/usr/bin/env node
/**
 * Build-time verifier & atomic stager for proprietary ZIPP Runtime Extension packs
 * pinned in `extensions.lock.json` (`https://github.com/f2i-com/zipp-extensions`).
 *
 * Mirrors `sync-runtime-assets.mjs` security guarantees:
 *  - Core-only profile (`--profile core`, the default) stages ZERO proprietary assets
 *    and removes any leftover `dist/runtime/extensions/` directory.
 *  - Extended profile (`--profile extended` or `SOFTN_WITH_EXTENSIONS=1`) resolves each
 *    enabled (or `--runtime <id>` / `--all`) pack from an explicit offline cache directory
 *    (`--cache-dir <dir>` / `SOFTN_EXTENSIONS_DIR`) or from GitHub Releases of
 *    `f2i-com/zipp-extensions` (API-first + browser release fallback, cached in
 *    `.zipp-extensions-release/<tag>/`).
 *  - Verifies exact SHA-256 digests (`archiveSha256`, `manifestSha256`, `sumsSha256`),
 *    optional detached Ed25519 signature over raw UTF-8 `runtime-manifest.json` bytes
 *    BEFORE JSON.parse, normalized paths, case collisions, symlinks, entry/file/total
 *    expansion limits, decompression bomb ratio, CRC-32, forbidden paths/secrets,
 *    `LicenseRef-ZIPP-Runtime-Proprietary` metadata, and bidirectional file inventory.
 *  - Unpacks into a temporary sibling folder and swaps atomically into
 *    `dist/runtime/extensions/<runtimeId>/<version>/`; failures leave zero partial files.
 *  - Generates `dist/runtime/extensions/catalogue.json` for same-origin lazy loading.
 *
 * Uses Node.js built-ins ONLY (zero npm dependencies).
 *
 * Usage:
 *   node packages/@softn/container/scripts/sync-extension-assets.mjs [--profile core|extended] [--all] [--runtime zipp-dotnet[,zipp-flash]] [--cache-dir <dir>] [--lock <file>] [--out <dir>] [--require-signature] [--check] [--clean]
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(PKG_DIR, '..', '..', '..');

export const DEFAULT_LOCK_PATH = path.join(REPO_ROOT, 'extensions.lock.json');
export const DEFAULT_OUT_DIR = path.join(PKG_DIR, 'dist', 'runtime', 'extensions');
export const DEFAULT_CACHE_DIR = path.join(REPO_ROOT, '.zipp-extensions-release');
export const ALLOWLISTED_RUNTIMES = new Set([
  'zipp-dotnet',
  'zipp-flash',
  'zipp-android',
  'zipp-ios',
  'zipp-bi',
  'zipp-office',
]);
export const PROPRIETARY_LICENSE = 'LicenseRef-ZIPP-Runtime-Proprietary';

const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const HEX64_RE = /^[0-9a-f]{64}$/;
const UNSAFE_SEGMENTS = new Set(['', '.', '..', '__proto__', 'constructor', 'prototype']);
const LIMITS = Object.freeze({
  maxEntries: 256,
  maxSingleFileBytes: 64 * 1024 * 1024,
  maxTotalExpandedBytes: 128 * 1024 * 1024,
  maxCompressionRatio: 200,
});

const FORBIDDEN_PATTERNS = [
  /(?:^|\/)\.(?:git|github)(?:\/|$)/i,
  /(?:^|\/)(?:src|crates|target|node_modules|fixtures|third-party-(?:apps|apks)|pkg-compiler|pkg-decompiler|pkg-build|toolchain)(?:\/|$)/i,
  /\.(?:rs|map|pdb|dwp|pem|key|priv|p12|pfx|exe|dll|apk|dex|ipa|swf|abf|pbix|pbit|mdb|accdb|xlsx|xlsm|xlsb|xls)$/i,
  /(?:^|\/)Cargo\.(?:toml|lock)$/i,
  /(?:^|\/)\.env(?:\.|$)/i,
];

const SECRET_PATTERNS = [
  /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{30,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
];

export const sha256Hex = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

export function validatePackPath(name) {
  if (typeof name !== 'string' || !name) return 'empty entry path';
  if (name.startsWith('/') || name.includes('\\') || name.includes(':')) {
    return `unsafe non-normalized path "${name}"`;
  }
  if (/[\u0000-\u001f\u007f]/.test(name)) return `control character in path "${name}"`;
  if (name.length > 512) return `path exceeds 512 chars`;
  for (const seg of name.split('/')) {
    if (UNSAFE_SEGMENTS.has(seg)) return `unsafe path segment "${seg}" in "${name}"`;
  }
  return null;
}

export function verifyDetachedEd25519(rawBytes, sigEnvelope, trustedKeys = [], revokedKeyIds = []) {
  if (!sigEnvelope || typeof sigEnvelope !== 'object') {
    return { valid: false, reason: 'signature envelope is not an object' };
  }
  if (sigEnvelope.formatVersion !== 1 || sigEnvelope.algorithm !== 'Ed25519' || sigEnvelope.encoding !== 'base64url-nopad') {
    return { valid: false, reason: 'unsupported signature header' };
  }
  const keyId = String(sigEnvelope.keyId ?? '').trim();
  if (!keyId) return { valid: false, reason: 'missing keyId' };
  if (new Set(revokedKeyIds).has(keyId)) return { valid: false, reason: `keyId "${keyId}" is revoked` };
  const rec = trustedKeys.find((k) => k && k.keyId === keyId && k.algorithm === 'Ed25519');
  if (!rec || rec.status !== 'active' || !rec.publicKeyBase64Url) {
    return { valid: false, reason: `keyId "${keyId}" is unknown, revoked, or inactive` };
  }
  const actualSha = sha256Hex(rawBytes);
  if (sigEnvelope.payloadSha256 !== actualSha) {
    return { valid: false, reason: `payloadSha256 mismatch (expected ${sigEnvelope.payloadSha256}, got ${actualSha})` };
  }
  if (!/^[A-Za-z0-9_-]+$/.test(String(sigEnvelope.signature ?? '')) || !/^[A-Za-z0-9_-]{43}$/.test(rec.publicKeyBase64Url)) {
    return { valid: false, reason: 'malformed base64url key or signature' };
  }
  const rawPub = Buffer.from(rec.publicKeyBase64Url, 'base64url');
  const sig = Buffer.from(sigEnvelope.signature, 'base64url');
  if (rawPub.length !== 32 || sig.length !== 64) {
    return { valid: false, reason: 'invalid Ed25519 key or signature byte length' };
  }
  const pubKey = crypto.createPublicKey({ key: Buffer.concat([SPKI_ED25519_PREFIX, rawPub]), format: 'der', type: 'spki' });
  const ok = crypto.verify(null, Buffer.from(rawBytes), pubKey, sig);
  return ok ? { valid: true, reason: 'verified', keyId } : { valid: false, reason: 'Ed25519 signature mismatch' };
}

export function extractZipSafely(zipBuffer) {
  const buf = Buffer.isBuffer(zipBuffer) ? zipBuffer : Buffer.from(zipBuffer);
  if (buf.length < 22) throw new Error('Archive too small to be a ZIP');
  const minOff = Math.max(0, buf.length - 65557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= minOff; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50 && i + 22 + buf.readUInt16LE(i + 20) === buf.length) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('ZIP End of Central Directory missing');
  if (buf.readUInt16LE(eocd + 4) !== 0 || buf.readUInt16LE(eocd + 6) !== 0) {
    throw new Error('Multi-disk ZIP archives are rejected');
  }
  const totalEntries = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new Error('ZIP64 archives are rejected');
  }
  if (totalEntries > LIMITS.maxEntries) {
    throw new Error(`Archive entry count ${totalEntries} exceeds limit ${LIMITS.maxEntries}`);
  }
  if (cdOffset + cdSize > eocd) throw new Error('ZIP Central Directory out of bounds');

  const files = new Map();
  const seenLower = new Map();
  let expanded = 0;
  let pos = cdOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    if (pos + 46 > cdOffset + cdSize || buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error(`Corrupt ZIP central directory entry ${i}`);
    }
    const verMade = buf.readUInt16LE(pos + 4);
    const flags = buf.readUInt16LE(pos + 8);
    const method = buf.readUInt16LE(pos + 10);
    const crc = buf.readUInt32LE(pos + 16);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const extAttrs = buf.readUInt32LE(pos + 38);
    const localOffset = buf.readUInt32LE(pos + 42);
    if ((flags & 0x01) !== 0) throw new Error('Encrypted ZIP entries are forbidden');
    const nameEnd = pos + 46 + nameLen;
    if (nameEnd + extraLen + commentLen > cdOffset + cdSize) throw new Error(`Truncated ZIP entry ${i}`);
    const name = new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(pos + 46, nameEnd));
    pos = nameEnd + extraLen + commentLen;

    const hostOs = verMade >> 8;
    const unixMode = (hostOs === 3 || hostOs === 19) ? (extAttrs >>> 16) & 0o170000 : 0;
    if (unixMode === 0o120000) throw new Error(`Symlink entry forbidden: "${name}"`);
    if ((extAttrs & 0x0400) !== 0) throw new Error(`Reparse-point/symlink entry forbidden: "${name}"`);
    if (name.endsWith('/')) continue;

    const pathErr = validatePackPath(name);
    if (pathErr) throw new Error(pathErr);
    if (files.has(name)) throw new Error(`Duplicate ZIP entry "${name}"`);
    const lower = name.toLowerCase();
    if (seenLower.has(lower)) throw new Error(`Case collision: "${name}" vs "${seenLower.get(lower)}"`);
    seenLower.set(lower, name);

    if (uncompSize > LIMITS.maxSingleFileBytes) throw new Error(`Entry "${name}" exceeds per-file size limit`);
    if (expanded + uncompSize > LIMITS.maxTotalExpandedBytes) throw new Error('Archive exceeds total expanded size limit');
    if (compSize > 0 && uncompSize > 1024 * 1024 && uncompSize / compSize > LIMITS.maxCompressionRatio) {
      throw new Error(`Compression bomb threshold exceeded on "${name}"`);
    }
    if (localOffset + 30 > cdOffset || buf.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`Corrupt local header for "${name}"`);
    }
    const dataStart = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
    if (dataStart + compSize > cdOffset) throw new Error(`Truncated payload for "${name}"`);
    const payload = buf.subarray(dataStart, dataStart + compSize);
    const inflated = method === 0
      ? Buffer.from(payload)
      : method === 8
        ? zlib.inflateRawSync(payload, { maxOutputLength: LIMITS.maxSingleFileBytes })
        : (() => { throw new Error(`Unsupported ZIP compression method ${method}`); })();
    if (inflated.length !== uncompSize) throw new Error(`Inflated length mismatch for "${name}"`);
    if ((zlib.crc32(inflated) >>> 0) !== crc) throw new Error(`CRC-32 mismatch for "${name}"`);
    expanded += inflated.length;
    if (expanded > LIMITS.maxTotalExpandedBytes) throw new Error('Actual expanded size exceeds limit');
    files.set(name, inflated);
  }
  return files;
}

function parseSums(text) {
  const out = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^([0-9a-f]{64})\s+\*?(.+?)\s*$/i.exec(line.trim());
    if (m) out.set(m[2], m[1].toLowerCase());
  }
  return out;
}

function apiHeaders(accept) {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  return {
    Accept: accept,
    'User-Agent': 'softn-extension-sync',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

const PINNED_EXTENSION_REPOSITORY = 'https://github.com/f2i-com/zipp-extensions';
const SAFE_SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const MAX_DOWNLOAD_BYTES = 128 * 1024 * 1024;
const tagAssetsCache = new Map();

function assertSafeSegment(value, label) {
  if (typeof value !== 'string' || !SAFE_SEGMENT_RE.test(value) || value === '.' || value === '..' || value.includes('..')) {
    throw new Error(`Unsafe ${label}: "${String(value ?? '')}"`);
  }
  return value;
}

function assertInsideRoot(root, candidate, label) {
  const resolvedRoot = path.resolve(root);
  const resolvedCandidate = path.resolve(candidate);
  const sep = resolvedRoot.endsWith(path.sep) ? '' : path.sep;
  if (resolvedCandidate !== resolvedRoot && !resolvedCandidate.startsWith(resolvedRoot + sep)) {
    throw new Error(`Path traversal refused for ${label}: "${candidate}"`);
  }
  return resolvedCandidate;
}

function renameWithRetry(src, dest) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.renameSync(src, dest);
      return;
    } catch (err) {
      if ((err?.code === 'EPERM' || err?.code === 'EBUSY' || err?.code === 'EACCES') && attempt < 4) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
}

function writeFileAtomic(dest, bytes) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.partial-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  try {
    fs.writeFileSync(tmp, bytes);
    renameWithRetry(tmp, dest);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

async function readBoundedResponse(resp, maxBytes, label) {
  const declared = Number(resp.headers?.get?.('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > maxBytes) {
    void resp.body?.cancel?.().catch(() => {});
    throw new Error(`${label} exceeds ${maxBytes} byte download limit`);
  }
  const reader = resp.body?.getReader?.();
  if (!reader) {
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length > maxBytes) throw new Error(`${label} exceeds ${maxBytes} byte download limit`);
    return buf;
  }
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        void reader.cancel().catch(() => {});
        throw new Error(`${label} exceeds ${maxBytes} byte download limit`);
      }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

function getTagAssets(apiBase, tag) {
  const key = `${apiBase}#${tag}`;
  if (!tagAssetsCache.has(key)) {
    const assetPrefix = `${apiBase}/releases/assets/`;
    tagAssetsCache.set(
      key,
      fetch(`${apiBase}/releases/tags/${encodeURIComponent(tag)}`, {
        headers: apiHeaders('application/vnd.github+json'),
        signal: AbortSignal.timeout(60_000),
      })
        .then(async (relResp) => {
          if (!relResp.ok) return null;
          const data = await relResp.json();
          return new Map(
            (data.assets ?? [])
              .filter((a) => typeof a?.url === 'string' && a.url.startsWith(assetPrefix))
              .map((a) => [a.name, a.url])
          );
        })
        .catch(() => null)
    );
  }
  return tagAssetsCache.get(key);
}

async function fetchReleaseAsset(repository, tag, fileName, optional = false, maxBytes = MAX_DOWNLOAD_BYTES) {
  if (repository !== PINNED_EXTENSION_REPOSITORY) {
    throw new Error(`Refusing to fetch release assets from unpinned repository "${repository}"`);
  }
  const apiBase = repository.replace('https://github.com/', 'https://api.github.com/repos/');
  try {
    const assetsMap = await getTagAssets(apiBase, tag);
    const assetUrl = assetsMap?.get(fileName);
    if (assetUrl) {
      const dl = await fetch(assetUrl, {
        headers: apiHeaders('application/octet-stream'),
        redirect: 'follow',
        signal: AbortSignal.timeout(120_000),
      });
      if (dl.ok) return await readBoundedResponse(dl, maxBytes, `${tag}/${fileName}`);
    }
  } catch (err) {
    if (String(err?.message ?? '').includes('download limit')) throw err;
    // fall through to direct release URL
  }
  try {
    const direct = `${repository}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(fileName)}`;
    const resp = await fetch(direct, {
      headers: { 'User-Agent': 'softn-extension-sync' },
      redirect: 'follow',
      signal: AbortSignal.timeout(120_000),
    });
    if (resp.ok) return await readBoundedResponse(resp, maxBytes, `${tag}/${fileName}`);
    if (!optional) throw new Error(`HTTP ${resp.status} downloading ${direct}`);
    return null;
  } catch (err) {
    if (optional && !String(err?.message ?? '').includes('download limit')) return null;
    throw new Error(`Could not fetch ${tag}/${fileName} from ${repository}: ${err.message}`);
  }
}

function findPackDir(dirs, tag, runtimeId, archiveFile) {
  assertSafeSegment(tag, 'lock tag');
  assertSafeSegment(runtimeId, 'runtimeId');
  assertSafeSegment(archiveFile, 'archiveFile');
  for (const dir of dirs) {
    if (!dir) continue;
    for (const base of [path.join(dir, tag), path.join(dir, runtimeId), dir]) {
      const candidate = assertInsideRoot(dir, path.join(base, archiveFile), 'cached archive');
      if (fs.existsSync(candidate) && !fs.lstatSync(candidate).isSymbolicLink() && fs.statSync(candidate).isFile()) {
        const readOpt = (name) => {
          const f = assertInsideRoot(dir, path.join(base, name), name);
          return fs.existsSync(f) && !fs.lstatSync(f).isSymbolicLink() && fs.statSync(f).isFile()
            ? fs.readFileSync(f)
            : null;
        };
        return {
          archiveBytes: fs.readFileSync(candidate),
          sumsBytes: readOpt('SHA256SUMS'),
          sigBytes: readOpt('runtime-manifest.sig'),
        };
      }
    }
  }
  return null;
}

export function verifyAndUnpackLockedPack({
  runtimeId,
  lockEntry,
  archiveBytes,
  signatureEnvelope = null,
  sumsBytes = null,
  trustedKeys = [],
  revokedKeyIds = [],
  requireSignature = false,
}) {
  if (!ALLOWLISTED_RUNTIMES.has(runtimeId)) {
    throw new Error(`Runtime "${runtimeId}" is not in the host allowlist`);
  }
  if (!HEX64_RE.test(String(lockEntry.archiveSha256 ?? '')) || !HEX64_RE.test(String(lockEntry.manifestSha256 ?? ''))) {
    throw new Error(`${runtimeId}: lock entry missing valid 64-hex archiveSha256 or manifestSha256`);
  }
  if (typeof lockEntry.archiveBytes === 'number' && Number.isFinite(lockEntry.archiveBytes) && archiveBytes.length !== lockEntry.archiveBytes) {
    throw new Error(`${runtimeId}: archive byte length mismatch (lock=${lockEntry.archiveBytes}, actual=${archiveBytes.length})`);
  }
  const actualArchiveSha = sha256Hex(archiveBytes);
  if (actualArchiveSha !== lockEntry.archiveSha256.toLowerCase()) {
    throw new Error(`${runtimeId}: archive SHA-256 mismatch (lock=${lockEntry.archiveSha256}, actual=${actualArchiveSha})`);
  }
  if (lockEntry.sumsSha256 && !sumsBytes) {
    throw new Error(`${runtimeId}: SHA256SUMS is pinned in extensions.lock.json but missing`);
  }
  if (sumsBytes) {
    if (lockEntry.sumsSha256 && sha256Hex(sumsBytes) !== lockEntry.sumsSha256.toLowerCase()) {
      throw new Error(`${runtimeId}: SHA256SUMS digest mismatch against extensions.lock.json`);
    }
    const sums = parseSums(sumsBytes);
    if (sums.get(lockEntry.archiveFile) !== actualArchiveSha) {
      throw new Error(`${runtimeId}: SHA256SUMS entry for ${lockEntry.archiveFile} does not match archive`);
    }
  }

  const files = extractZipSafely(archiveBytes);
  for (const [rel, buf] of files) {
    for (const pat of FORBIDDEN_PATTERNS) {
      if (pat.test(rel)) throw new Error(`${runtimeId}: forbidden file in archive: "${rel}"`);
    }
    if (/\.(?:js|mjs|css|json|txt|ts)$/i.test(rel) && buf.length <= 8 * 1024 * 1024) {
      const txt = buf.toString('utf8');
      for (const sec of SECRET_PATTERNS) {
        if (sec.test(txt)) throw new Error(`${runtimeId}: potential secret detected in "${rel}"`);
      }
    }
  }

  const manifestBytes = files.get('runtime-manifest.json');
  if (!manifestBytes) throw new Error(`${runtimeId}: archive missing runtime-manifest.json`);
  const actualManifestSha = sha256Hex(manifestBytes);
  if (actualManifestSha !== lockEntry.manifestSha256.toLowerCase()) {
    throw new Error(`${runtimeId}: runtime-manifest.json SHA-256 mismatch (lock=${lockEntry.manifestSha256}, actual=${actualManifestSha})`);
  }

  if (signatureEnvelope) {
    if (lockEntry.signatureKeyId !== undefined && signatureEnvelope.keyId !== lockEntry.signatureKeyId) {
      throw new Error(`${runtimeId}: runtime-manifest.sig signing key does not match lock signatureKeyId`);
    }
    const sigRes = verifyDetachedEd25519(manifestBytes, signatureEnvelope, trustedKeys, revokedKeyIds);
    if (!sigRes.valid) throw new Error(`${runtimeId}: runtime-manifest.sig invalid: ${sigRes.reason}`);
  } else if (requireSignature || lockEntry.signatureKeyId !== undefined) {
    throw new Error(`${runtimeId}: runtime-manifest.sig required but missing`);
  }

  const manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes));
  if (manifest.manifestSchemaVersion !== 1) throw new Error(`${runtimeId}: unsupported manifestSchemaVersion`);
  if (manifest.runtimeId !== runtimeId) throw new Error(`${runtimeId}: manifest runtimeId mismatch (${manifest.runtimeId})`);
  if (manifest.runtimeVersion !== lockEntry.version) {
    throw new Error(`${runtimeId}: manifest version ${manifest.runtimeVersion} != lock ${lockEntry.version}`);
  }
  if (lockEntry.licenseVersion !== undefined && manifest.licenseVersion !== lockEntry.licenseVersion) {
    throw new Error(`${runtimeId}: signed manifest licenseVersion does not match lock licenseVersion`);
  }
  if (manifest.adapterApiVersion !== lockEntry.adapterApiVersion || manifest.adapterApiVersion !== 1) {
    throw new Error(`${runtimeId}: adapterApiVersion mismatch (${manifest.adapterApiVersion})`);
  }
  if (manifest.license !== PROPRIETARY_LICENSE) {
    throw new Error(`${runtimeId}: manifest license must be ${PROPRIETARY_LICENSE}`);
  }
  if (manifest.licensing?.sourceAvailable !== false || manifest.licensing?.commercialLicenseRequired !== true) {
    throw new Error(`${runtimeId}: manifest licensing policy is incomplete`);
  }
  if (runtimeId === 'zipp-ios' && manifest.experimental !== true) {
    throw new Error('zipp-ios manifest must declare experimental=true');
  }
  if (!Array.isArray(manifest.capabilities?.defaultGranted) || manifest.capabilities.defaultGranted.length !== 0) {
    throw new Error(`${runtimeId}: manifest must declare empty defaultGranted capabilities`);
  }

  const listed = new Set();
  for (const item of manifest.files ?? []) {
    if (item.path === 'runtime-manifest.json' || item.path === 'runtime-manifest.sig') {
      throw new Error(`${runtimeId}: self-referential hash for ${item.path}`);
    }
    const content = files.get(item.path);
    if (!content) throw new Error(`${runtimeId}: missing inventoried file "${item.path}"`);
    if (content.length !== item.bytes) throw new Error(`${runtimeId}: byte length mismatch for "${item.path}"`);
    if (sha256Hex(content) !== item.sha256) throw new Error(`${runtimeId}: SHA-256 mismatch for "${item.path}"`);
    listed.add(item.path);
  }
  for (const rel of files.keys()) {
    if (rel === 'runtime-manifest.json') continue;
    if (!listed.has(rel)) throw new Error(`${runtimeId}: unexpected unlisted file "${rel}"`);
  }
  if (!listed.has('LICENSE.txt') || !listed.has('THIRD-PARTY-NOTICES.txt') || !listed.has(manifest.entry)) {
    throw new Error(`${runtimeId}: archive missing required LICENSE.txt, THIRD-PARTY-NOTICES.txt, or entry module`);
  }
  const actualLicenseSha256 = sha256Hex(files.get('LICENSE.txt'));
  if (manifest.licenseSha256 !== undefined) {
    if (typeof manifest.licenseSha256 !== 'string' || !HEX64_RE.test(manifest.licenseSha256)) {
      throw new Error(`${runtimeId}: manifest.licenseSha256 must be a 64-char lowercase hex SHA-256`);
    }
    if (manifest.licenseSha256 !== actualLicenseSha256) {
      throw new Error(`${runtimeId}: manifest.licenseSha256 mismatch (manifest=${manifest.licenseSha256}, LICENSE.txt=${actualLicenseSha256})`);
    }
  }
  if (lockEntry.licenseSha256 && String(lockEntry.licenseSha256).toLowerCase() !== actualLicenseSha256) {
    throw new Error(`${runtimeId}: LICENSE.txt SHA-256 mismatch against extensions.lock.json`);
  }
  if (
    manifest.licenseVersion !== undefined &&
    (typeof manifest.licenseVersion !== 'string' || !/^[0-9]+\.[0-9]+(?:\.[0-9]+)?(?:-[0-9A-Za-z.-]+)?$/.test(manifest.licenseVersion))
  ) {
    throw new Error(`${runtimeId}: invalid manifest.licenseVersion "${String(manifest.licenseVersion)}"`);
  }

  return { files, manifest, archiveSha256: actualArchiveSha, manifestSha256: actualManifestSha, licenseSha256: actualLicenseSha256 };
}

function stageAtomically(destDir, files) {
  const parent = path.dirname(destDir);
  fs.mkdirSync(parent, { recursive: true });
  const tmpDir = path.join(parent, `.${path.basename(destDir)}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
  const prevDir = path.join(parent, `.${path.basename(destDir)}.old-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
  try {
    fs.mkdirSync(tmpDir, { recursive: true });
    for (const [rel, buf] of files) {
      const target = path.join(tmpDir, ...rel.split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, buf);
    }
    if (fs.existsSync(destDir)) {
      renameWithRetry(destDir, prevDir);
    }
    renameWithRetry(tmpDir, destDir);
    fs.rmSync(prevDir, { recursive: true, force: true });
  } catch (err) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (!fs.existsSync(destDir) && fs.existsSync(prevDir)) {
      try {
        renameWithRetry(prevDir, destDir);
      } catch {
        // leave error visible
      }
    }
    throw err;
  }
}

function siteUpdatePolicy(lock) {
  return {
    minSequence: lock.registry.minSequence,
    trustedKeys: lock.trustedKeys.filter(key => key.purpose === 'release-signing' && key.algorithm === 'Ed25519'),
    revokedKeyIds: lock.revokedKeyIds ?? [],
  };
}

export async function syncExtensions({
  lockPath = DEFAULT_LOCK_PATH,
  outDir = DEFAULT_OUT_DIR,
  cacheDirs = [],
  downloadCacheDir = DEFAULT_CACHE_DIR,
  profile = 'core',
  runtimeFilter = null,
  includeAll = false,
  requireSignature = false,
  siteUpdates = false,
  offlineOnly = false,
} = {}) {
  if (profile === 'core') {
    fs.rmSync(outDir, { recursive: true, force: true });
    return { profile: 'core', staged: [] };
  }

  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  if (lock.lockVersion !== 1) throw new Error(`Unsupported extensions.lock.json lockVersion ${lock.lockVersion}`);
  const repository = lock.registry?.repository;
  if (repository !== PINNED_EXTENSION_REPOSITORY) {
    throw new Error(`extensions.lock.json registry.repository must be ${PINNED_EXTENSION_REPOSITORY}`);
  }

  const trustedKeys = Array.isArray(lock.trustedKeys) ? lock.trustedKeys : [];
  const revokedKeyIds = Array.isArray(lock.revokedKeyIds) ? lock.revokedKeyIds : [];
  const hasActiveKey = trustedKeys.some((k) => k?.status === 'active' && k?.publicKeyBase64Url);
  const enforceSig = requireSignature || hasActiveKey;

  if (runtimeFilter) {
    for (const wanted of runtimeFilter) {
      if (!ALLOWLISTED_RUNTIMES.has(wanted) || !Object.prototype.hasOwnProperty.call(lock.runtimes ?? {}, wanted)) {
        throw new Error(`Unknown or non-allowlisted runtime in --runtime: "${wanted}"`);
      }
    }
  }

  const selectedIds = [];
  for (const [id, entry] of Object.entries(lock.runtimes ?? {})) {
    if (!ALLOWLISTED_RUNTIMES.has(id)) throw new Error(`Non-allowlisted runtime "${id}" in lock file`);
    if (runtimeFilter) {
      if (runtimeFilter.has(id)) selectedIds.push(id);
    } else if (includeAll || entry.enabled === true) {
      selectedIds.push(id);
    }
  }

  if (selectedIds.length === 0) {
    fs.rmSync(outDir, { recursive: true, force: true });
    return { profile: 'extended', staged: [] };
  }

  const searchDirs = [...cacheDirs.map((d) => path.resolve(d)), path.resolve(downloadCacheDir)];
  const staged = [];
  const dates = [];
  const stagedTree = new Map();
  let sampleLicenseBytes = null;

  for (const runtimeId of selectedIds) {
    const entry = lock.runtimes[runtimeId];
    assertSafeSegment(entry.tag, `${runtimeId}.tag`);
    assertSafeSegment(entry.version, `${runtimeId}.version`);
    assertSafeSegment(entry.archiveFile, `${runtimeId}.archiveFile`);
    const localPack = findPackDir(searchDirs, entry.tag, runtimeId, entry.archiveFile);
    let archiveBytes = localPack?.archiveBytes ?? null;
    let sumsBytes = localPack?.sumsBytes ?? null;
    let sigBytes = localPack?.sigBytes ?? null;
    let downloadedFromRemote = false;

    if (!archiveBytes) {
      if (offlineOnly) {
        throw new Error(`${runtimeId}: ${entry.archiveFile} not found in offline cache dir(s): ${searchDirs.join(', ')}`);
      }
      const maxArchive = typeof entry.archiveBytes === 'number' && entry.archiveBytes > 0
        ? Math.min(entry.archiveBytes, MAX_DOWNLOAD_BYTES)
        : MAX_DOWNLOAD_BYTES;
      archiveBytes = await fetchReleaseAsset(repository, entry.tag, entry.archiveFile, false, maxArchive);
      downloadedFromRemote = true;
    }
    if (!offlineOnly) {
      if (!sumsBytes) {
        sumsBytes = await fetchReleaseAsset(repository, entry.tag, 'SHA256SUMS', !entry.sumsSha256, 1024 * 1024);
        if (sumsBytes) downloadedFromRemote = true;
      }
      if (!sigBytes) {
        sigBytes = await fetchReleaseAsset(repository, entry.tag, 'runtime-manifest.sig', !enforceSig, 64 * 1024);
        if (sigBytes) downloadedFromRemote = true;
      }
    }

    let signatureEnvelope = null;
    if (sigBytes) {
      try {
        signatureEnvelope = JSON.parse(sigBytes.toString('utf8'));
      } catch (err) {
        throw new Error(`${runtimeId}: malformed runtime-manifest.sig JSON (${err instanceof Error ? err.message : String(err)})`);
      }
    }
    const verified = verifyAndUnpackLockedPack({
      runtimeId,
      lockEntry: entry,
      archiveBytes,
      signatureEnvelope,
      sumsBytes,
      trustedKeys,
      revokedKeyIds,
      requireSignature: enforceSig,
    });

    // Persist to local download cache ONLY AFTER full archive, SHA256SUMS, and signature verification.
    if (downloadedFromRemote) {
      const tagCache = assertInsideRoot(downloadCacheDir, path.join(downloadCacheDir, entry.tag), 'tag cache');
      writeFileAtomic(assertInsideRoot(tagCache, path.join(tagCache, entry.archiveFile), 'cached archive'), archiveBytes);
      if (sumsBytes) writeFileAtomic(path.join(tagCache, 'SHA256SUMS'), sumsBytes);
      if (sigBytes) writeFileAtomic(path.join(tagCache, 'runtime-manifest.sig'), sigBytes);
    }

    assertSafeSegment(verified.manifest.runtimeVersion, `${runtimeId}.manifest.runtimeVersion`);
    const prefix = `${runtimeId}/${verified.manifest.runtimeVersion}/`;
    for (const [rel, buf] of verified.files) {
      stagedTree.set(`${prefix}${rel}`, buf);
    }
    if (!sampleLicenseBytes && verified.files.has('LICENSE.txt')) {
      sampleLicenseBytes = verified.files.get('LICENSE.txt');
    }

    const made = Date.parse(verified.manifest.generatedAt);
    if (!Number.isNaN(made)) dates.push(new Date(made).toISOString().replace(/\.\d{3}Z$/, 'Z'));
    staged.push({
      runtimeId,
      displayName: verified.manifest.displayName,
      version: verified.manifest.runtimeVersion,
      adapterApiVersion: verified.manifest.adapterApiVersion,
      tag: entry.tag,
      basePath: prefix,
      entry: verified.manifest.entry,
      manifestPath: `${prefix}runtime-manifest.json`,
      licensePath: `${prefix}LICENSE.txt`,
      noticesPath: `${prefix}THIRD-PARTY-NOTICES.txt`,
      archiveSha256: verified.archiveSha256,
      manifestSha256: verified.manifestSha256,
      signed: Boolean(signatureEnvelope),
      experimental: verified.manifest.experimental === true,
      experimentalNotice: verified.manifest.experimentalNotice ?? null,
      executionModel: verified.manifest.executionModel ?? 'dedicated-worker',
      formats: verified.manifest.supportedInputKinds,
      optionalModules: verified.manifest.optionalModules ? Object.keys(verified.manifest.optionalModules).sort() : [],
      capabilities: verified.manifest.capabilities,
      resourceDefaults: verified.manifest.resourceDefaults,
      sizes: verified.manifest.sizes ?? {},
      license: verified.manifest.license,
      ...(typeof verified.manifest.licenseVersion === 'string'
        ? { licenseVersion: verified.manifest.licenseVersion }
        : {}),
      licenseSha256: verified.licenseSha256,
      licensing: verified.manifest.licensing,
    });
  }

  if (sampleLicenseBytes) {
    stagedTree.set('LICENSE-RUNTIMES.txt', sampleLicenseBytes);
  }
  // The newest pack's own date, not today's: the site names its runtime folder by what is in it, and a
  // build with nothing new must keep that name, or every visitor fetches every engine again.
  const newest = dates.sort().at(-1) ?? '1970-01-01T00:00:00Z';
  const catalogue = {
    catalogueSchemaVersion: 1,
    ...(siteUpdates && enforceSig ? { updatePolicy: siteUpdatePolicy(lock) } : {}),
    generatedAt: newest,
    repository,
    license: PROPRIETARY_LICENSE,
    runtimes: Object.fromEntries(staged.map((s) => [s.runtimeId, s])),
  };
  stagedTree.set('catalogue.json', Buffer.from(`${JSON.stringify(catalogue, null, 2)}\n`, 'utf8'));
  // Swap the entire extensions output directory atomically so partial runs or stale versions never remain.
  stageAtomically(outDir, stagedTree);
  return { profile: 'extended', staged, catalogue };
}

export function checkStagedExtensions(
  outDir = DEFAULT_OUT_DIR,
  lockPath = DEFAULT_LOCK_PATH,
  options = {}
) {
  const allowPrecompressedTwins = options?.allowPrecompressedTwins === true;
  const resolvedOut = path.resolve(outDir);
  if (!fs.existsSync(resolvedOut)) {
    return { ok: true, mode: 'core-only', count: 0, errors: [] };
  }
  if (fs.lstatSync(resolvedOut).isSymbolicLink()) {
    return { ok: false, mode: 'extended', count: 0, errors: ['extensions output directory cannot be a symlink'] };
  }
  const catPath = path.join(resolvedOut, 'catalogue.json');
  if (!fs.existsSync(catPath)) {
    const leftover = fs.readdirSync(resolvedOut);
    if (leftover.length === 0) {
      return { ok: true, mode: 'core-only', count: 0, errors: [] };
    }
    return {
      ok: false,
      mode: 'extended',
      count: 0,
      errors: [`extensions directory exists without catalogue.json (unexpected entries: ${leftover.join(', ')})`],
    };
  }
  const errors = [];
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  const cat = JSON.parse(fs.readFileSync(catPath, 'utf8'));
  if (cat.updatePolicy !== undefined && JSON.stringify(cat.updatePolicy) !== JSON.stringify(siteUpdatePolicy(lock))) {
    errors.push('catalogue update policy does not match the locked registry and release keys');
  }
  if (cat.license !== PROPRIETARY_LICENSE) {
    errors.push(`catalogue.json license must be ${PROPRIETARY_LICENSE}`);
  }
  const expectedFiles = new Set(['catalogue.json']);
  const licTop = path.join(resolvedOut, 'LICENSE-RUNTIMES.txt');
  const topLicenseSha =
    fs.existsSync(licTop) && !fs.lstatSync(licTop).isSymbolicLink()
      ? sha256Hex(fs.readFileSync(licTop))
      : null;
  if (fs.existsSync(licTop)) expectedFiles.add('LICENSE-RUNTIMES.txt');
  const seenLicenseShas = new Set();

  const entries = Object.entries(cat.runtimes ?? {});
  for (const [key, item] of entries) {
    if (!item || typeof item !== 'object') {
      errors.push(`catalogue entry "${key}" must be an object`);
      continue;
    }
    if (item.runtimeId !== key || !ALLOWLISTED_RUNTIMES.has(item.runtimeId)) {
      errors.push(`Staged runtime "${String(item.runtimeId)}" is invalid or not allowlisted`);
      continue;
    }
    const locked = lock.runtimes?.[item.runtimeId];
    if (!locked) {
      errors.push(`Staged runtime "${item.runtimeId}" is not in extensions.lock.json`);
      continue;
    }
    if (typeof item.version !== 'string' || !SAFE_SEGMENT_RE.test(item.version) || item.version.includes('..')) {
      errors.push(`${item.runtimeId}: unsafe staged version "${String(item.version)}"`);
      continue;
    }
    if (item.version !== locked.version) {
      errors.push(`${item.runtimeId}: staged version ${item.version} != lock ${locked.version}`);
    }
    if (String(item.archiveSha256 ?? '').toLowerCase() !== String(locked.archiveSha256 ?? '').toLowerCase()) {
      errors.push(`${item.runtimeId}: catalogue archiveSha256 mismatch against lockfile`);
    }
    if (String(item.manifestSha256 ?? '').toLowerCase() !== String(locked.manifestSha256 ?? '').toLowerCase()) {
      errors.push(`${item.runtimeId}: catalogue manifestSha256 mismatch against lockfile`);
    }
    if (item.license !== PROPRIETARY_LICENSE) {
      errors.push(`${item.runtimeId}: catalogue license must be ${PROPRIETARY_LICENSE}`);
    }
    const prefix = `${item.runtimeId}/${item.version}/`;
    if (item.basePath !== prefix) {
      errors.push(`${item.runtimeId}: catalogue basePath "${String(item.basePath)}" != expected "${prefix}"`);
    }
    const baseDir = assertInsideRoot(resolvedOut, path.join(resolvedOut, item.runtimeId, item.version), item.runtimeId);
    const manPath = path.join(baseDir, 'runtime-manifest.json');
    if (!fs.existsSync(manPath) || fs.lstatSync(manPath).isSymbolicLink()) {
      errors.push(`${item.runtimeId}: missing or symlinked staged runtime-manifest.json`);
      continue;
    }
    expectedFiles.add(`${prefix}runtime-manifest.json`);
    const manBytes = fs.readFileSync(manPath);
    if (sha256Hex(manBytes) !== String(locked.manifestSha256 ?? '').toLowerCase()) {
      errors.push(`${item.runtimeId}: staged runtime-manifest.json digest mismatch`);
      continue;
    }
    const manifest = JSON.parse(manBytes.toString('utf8'));
    if (item.entry !== manifest.entry) {
      errors.push(`${item.runtimeId}: catalogue entry "${item.entry}" != manifest entry "${manifest.entry}"`);
    }
    const licPath = path.join(baseDir, 'LICENSE.txt');
    if (fs.existsSync(licPath) && !fs.lstatSync(licPath).isSymbolicLink()) {
      const stagedLicSha = sha256Hex(fs.readFileSync(licPath));
      seenLicenseShas.add(stagedLicSha);
      if (manifest.licenseSha256 && String(manifest.licenseSha256).toLowerCase() !== stagedLicSha) {
        errors.push(`${item.runtimeId}: staged LICENSE.txt digest mismatch against manifest.licenseSha256`);
      }
      if (item.licenseSha256 && String(item.licenseSha256).toLowerCase() !== stagedLicSha) {
        errors.push(`${item.runtimeId}: staged LICENSE.txt digest mismatch against catalogue.json`);
      }
      if (locked.licenseSha256 && String(locked.licenseSha256).toLowerCase() !== stagedLicSha) {
        errors.push(`${item.runtimeId}: staged LICENSE.txt digest mismatch against extensions.lock.json`);
      }
    }
    for (const f of manifest.files ?? []) {
      const pathErr = validatePackPath(f.path);
      if (pathErr) {
        errors.push(`${item.runtimeId}: invalid manifest file path: ${pathErr}`);
        continue;
      }
      const full = assertInsideRoot(baseDir, path.join(baseDir, ...f.path.split('/')), f.path);
      expectedFiles.add(`${prefix}${f.path}`);
      if (!fs.existsSync(full)) {
        errors.push(`${item.runtimeId}: missing staged file ${f.path}`);
      } else if (fs.lstatSync(full).isSymbolicLink()) {
        errors.push(`${item.runtimeId}: symlinked staged file forbidden: ${f.path}`);
      } else if (sha256Hex(fs.readFileSync(full)) !== String(f.sha256 ?? '').toLowerCase()) {
        errors.push(`${item.runtimeId}: tampered staged file ${f.path}`);
      }
    }
  }

  if (topLicenseSha && seenLicenseShas.size > 0 && !seenLicenseShas.has(topLicenseSha)) {
    errors.push('Top-level LICENSE-RUNTIMES.txt digest does not match any staged runtime LICENSE.txt');
  }

  // Bidirectional walk: reject any symlink or extra unlisted file inside outDir.
  const walk = (dir, relPrefix) => {
    for (const ent of fs.readdirSync(dir)) {
      const full = path.join(dir, ent);
      const rel = `${relPrefix}${ent}`;
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink()) {
        errors.push(`Symlink forbidden inside staged extensions: ${rel}`);
      } else if (st.isDirectory()) {
        walk(full, `${rel}/`);
      } else if (st.isFile()) {
        const isAllowedTwin =
          allowPrecompressedTwins &&
          (rel.endsWith('.br') || rel.endsWith('.gz')) &&
          expectedFiles.has(rel.slice(0, -3));
        if (!expectedFiles.has(rel) && !isAllowedTwin) {
          errors.push(`Unexpected unlisted file in staged extensions: ${rel}`);
        }
      } else {
        errors.push(`Unsupported filesystem entry in staged extensions: ${rel}`);
      }
    }
  };
  walk(resolvedOut, '');

  return { ok: errors.length === 0, mode: 'extended', count: entries.length, errors };
}

function getOpt(args, flag) {
  const i = args.indexOf(flag);
  if (i < 0) return undefined;
  const val = args[i + 1];
  if (val === undefined || val.startsWith('--')) {
    throw new Error(`Flag ${flag} requires a value`);
  }
  return val;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const lockPath = path.resolve(getOpt(args, '--lock') ?? DEFAULT_LOCK_PATH);
  const outDir = path.resolve(getOpt(args, '--out') ?? DEFAULT_OUT_DIR);

  if (args.includes('--clean')) {
    fs.rmSync(outDir, { recursive: true, force: true });
    console.log(`[extensions] Cleaned ${path.relative(REPO_ROOT, outDir)} (core-only profile).`);
    process.exit(0);
  }

  if (args.includes('--check')) {
    const res = checkStagedExtensions(outDir, lockPath);
    if (!res.ok) {
      console.error('[extensions] Verification FAILED:');
      for (const e of res.errors) console.error(`  - ${e}`);
      process.exit(1);
    }
    console.log(`[extensions] Verified OK (${res.mode}, ${res.count} runtime(s) staged).`);
    process.exit(0);
  }

  const rawProfile = getOpt(args, '--profile') ?? process.env.SOFTN_EXTENSIONS_PROFILE ?? (process.env.SOFTN_WITH_EXTENSIONS === '1' ? 'extended' : 'core');
  if (rawProfile !== 'core' && rawProfile !== 'extended') {
    console.error(`[extensions] Invalid --profile "${rawProfile}" (expected core or extended)`);
    process.exit(2);
  }
  const runtimeArg = getOpt(args, '--runtime') ?? process.env.SOFTN_EXTENSIONS_RUNTIMES;
  const runtimeFilter = runtimeArg ? new Set(runtimeArg.split(',').map((s) => s.trim()).filter(Boolean)) : null;
  const cacheArg = getOpt(args, '--cache-dir') ?? process.env.SOFTN_EXTENSIONS_DIR;
  const cacheDirs = cacheArg ? cacheArg.split(path.delimiter).map((s) => s.trim()).filter(Boolean) : [];
  const includeAll = args.includes('--all');
  const requireSignature = args.includes('--require-signature') || process.env.SOFTN_EXTENSIONS_REQUIRE_SIG === '1';
  const offlineOnly = args.includes('--offline') || Boolean(cacheArg);

  const res = await syncExtensions({
    lockPath,
    outDir,
    cacheDirs,
    profile: rawProfile,
    runtimeFilter,
    includeAll,
    requireSignature,
    offlineOnly,
  });

  if (res.staged.length === 0) {
    console.log(`[extensions] Profile=${res.profile}: zero proprietary extension packs staged (Apache-2.0 core only).`);
  } else {
    console.log(`[extensions] Staged ${res.staged.length} verified proprietary runtime pack(s) (${PROPRIETARY_LICENSE}):`);
    for (const s of res.staged) {
      console.log(`  - ${s.runtimeId}@${s.version} (${s.tag}${s.experimental ? ', EXPERIMENTAL' : ''}, signed=${s.signed})`);
    }
  }
}
