#!/usr/bin/env node
/**
 * Stages tiered ZIPP `.wasm` engines, same-origin `.glue.js` modules (for strict
 * `script-src 'self'` CSP hosts), and hosted `/runtime/vendor/` libraries
 * into `dist/runtime/` so any static HTTP server or Vite host can serve `<softn-app>`.
 *
 * Verifies every ZIPP `.wasm` and `.wasm.br` tier against the declared ZIPP release's
 * `RELEASE-SHA256SUMS`, downloading missing tiers into `.zipp-release/<release>/` when needed.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { build as esbuildBuild, transformSync as esbuildTransformSync } from 'esbuild';
import {
  CACHE_DIR,
  REPOSITORY,
  ensureReleaseEngine,
  releaseOptions,
} from '../../core/scripts/fetch-zipp-release.mjs';

function minifyEsmGlue(source, label) {
  try {
    const out = esbuildTransformSync(source, {
      loader: 'js',
      format: 'esm',
      minify: true,
      target: 'es2022',
    });
    return out.code;
  } catch (err) {
    console.warn(`[container] Could not minify ${label}: ${err.message}`);
    return source;
  }
}

const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = path.resolve(PKG_DIR, '..', '..', '..');
const RUNTIME_DIR = path.join(PKG_DIR, 'dist', 'runtime');
const ENGINES_DIR = path.join(RUNTIME_DIR, 'engines');
const VENDOR_DIR = path.join(RUNTIME_DIR, 'vendor');
const CORE_DIR = path.resolve(PKG_DIR, '..', 'core');

fs.mkdirSync(ENGINES_DIR, { recursive: true });
fs.mkdirSync(VENDOR_DIR, { recursive: true });

const sha256File = (filePath) => createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');

// Ensure core's declared ZIPP release install exists before staging tiers
const wasmDir = path.join(CORE_DIR, 'wasm-zipp');
const { version, release: releaseTag } = await ensureReleaseEngine({ ...releaseOptions(), dir: wasmDir });
const sumsPath = path.join(wasmDir, 'RELEASE-SHA256SUMS');
const expectedSums = new Map();
for (const line of fs.readFileSync(sumsPath, 'utf8').split(/\r?\n/)) {
  const m = /^([0-9a-f]{64})\s+\*?(\S+)\s*$/.exec(line.trim());
  if (m) expectedSums.set(m[2], m[1]);
}

const releaseCacheDir = path.join(CACHE_DIR, releaseTag);
// A folder of the release's files given by hand (ZIPP_RELEASE_DIR), then this checkout's
// cache of what was downloaded before. No other place: a path on one person's machine was
// here, which a build anywhere else skipped and a build there took from first.
const candidateDirs = [
  process.env.ZIPP_RELEASE_DIR ? path.resolve(process.env.ZIPP_RELEASE_DIR) : null,
  releaseCacheDir,
].filter(Boolean);

const API = REPOSITORY.replace('https://github.com/', 'https://api.github.com/repos/');
let cachedReleaseAssetsPromise = null;

function apiHeaders(accept) {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  return {
    Accept: accept,
    'User-Agent': 'softn-container-sync',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

const FETCH_TIMEOUT_MS = 60_000;
const DOWNLOAD_TIMEOUT_MS = 120_000;
const ALLOW_LOCAL_FALLBACK = process.env.SOFTN_ALLOW_LOCAL_FALLBACK === '1' && process.env.CI !== 'true';
const IS_CI = process.env.CI === 'true';

function writeFileAtomic(dest, bytes) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.partial-${process.pid}-${Math.random().toString(16).slice(2, 10)}`;
  try {
    fs.writeFileSync(tmp, bytes);
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        fs.renameSync(tmp, dest);
        return;
      } catch (err) {
        if ((err?.code === 'EPERM' || err?.code === 'EBUSY' || err?.code === 'EACCES') && attempt < 4) {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * (attempt + 1));
          continue;
        }
        throw err;
      }
    }
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

class IntegrityError extends Error {
  constructor(message) {
    super(message);
    this.name = 'IntegrityError';
  }
}

function getReleaseAssetsMap(apiBase = API, tag = releaseTag) {
  const fetchMap = () =>
    fetch(`${apiBase}/releases/tags/${encodeURIComponent(tag)}`, {
      headers: apiHeaders('application/vnd.github+json'),
      redirect: 'follow',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
      .then(async (resp) => {
        if (!resp.ok) return null;
        const data = await resp.json();
        const assetPrefix = `${apiBase}/releases/assets/`;
        return new Map(
          (data.assets ?? [])
            .filter((asset) => typeof asset?.url === 'string' && asset.url.startsWith(assetPrefix))
            .map((asset) => [asset.name, asset.url])
        );
      })
      .catch(() => null);
  if (apiBase === API && tag === releaseTag) {
    if (!cachedReleaseAssetsPromise) cachedReleaseAssetsPromise = fetchMap();
    return cachedReleaseAssetsPromise;
  }
  return fetchMap();
}

async function resolveReleaseArtifact(artifactName, optional = false) {
  // Only a file the release's own checksums name, and only when its bytes are those: a file
  // with nothing to hold it to was taken as it was.
  const expected = expectedSums.get(artifactName);
  if (!expected) return null;
  for (const dir of candidateDirs) {
    const candidate = path.join(dir, artifactName);
    if (fs.existsSync(candidate) && sha256File(candidate) === expected) {
      return candidate;
    }
  }
  if (process.env.ZIPP_RELEASE_DIR) {
    return null;
  }
  // Fetch via GitHub API asset endpoint first (same resilience as fetch-zipp-release.mjs), then fallback to browser release URL
  try {
    fs.mkdirSync(releaseCacheDir, { recursive: true });
    let resp = null;
    const assetsMap = await getReleaseAssetsMap();
    const apiAssetUrl = assetsMap?.get(artifactName);
    if (apiAssetUrl) {
      resp = await fetch(apiAssetUrl, {
        headers: apiHeaders('application/octet-stream'),
        redirect: 'follow',
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      }).catch(() => null);
    }
    if (!resp || !resp.ok) {
      const url = `${REPOSITORY}/releases/download/${encodeURIComponent(releaseTag)}/${encodeURIComponent(artifactName)}`;
      resp = await fetch(url, {
        headers: { 'User-Agent': 'softn-container-sync' },
        redirect: 'follow',
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      });
    }
    if (!resp.ok) {
      if (!optional) console.warn(`[container] Download HTTP ${resp.status} for ${artifactName}`);
      return null;
    }
    const bytes = new Uint8Array(await resp.arrayBuffer());
    const digest = createHash('sha256').update(bytes).digest('hex');
    if (digest !== expected) {
      throw new IntegrityError(`SHA-256 mismatch for ${artifactName}: expected ${expected}, got ${digest}`);
    }
    const cached = path.join(releaseCacheDir, artifactName);
    writeFileAtomic(cached, bytes);
    return cached;
  } catch (err) {
    if (err instanceof IntegrityError) throw err;
    if (!optional) console.warn(`[container] Could not download ${artifactName}: ${err.message}`);
    return null;
  }
}

function copyFirstExisting(candidates, destDir, destName) {
  for (const src of candidates) {
    if (src && fs.existsSync(src)) {
      const dest = path.join(destDir, destName);
      fs.copyFileSync(src, dest);
      const kb = (fs.statSync(dest).size / 1024).toFixed(1);
      console.log(`[container] Staged ${destName} (${kb} KB) from ${path.basename(src)}`);
      return dest;
    }
  }
  return null;
}

/**
 * An engine's bindings, written beside it: the ones it carries (`zipp.glue`), or `ownGlue`, the
 * bindings file of that same engine where an install keeps them apart (core's). Never another
 * engine's, and never none: an engine that carried no bindings was given whichever of core's
 * was at hand (the TypeScript engine got the Python engine's, which import what it does not
 * have) or left without, and the build passed either way; the tier then failed where it ran.
 */
async function extractGlueForWasm(wasmPath, ownGlue) {
  const name = path.basename(wasmPath);
  const glueDest = wasmPath.replace(/\.wasm$/, '.glue.js');
  let why = 'it carries no zipp.glue section';
  try {
    const raw = fs.readFileSync(wasmPath);
    const mod = await WebAssembly.compile(new Uint8Array(raw));
    const sections = WebAssembly.Module.customSections(mod, 'zipp.glue');
    if (sections.length > 0) {
      const glueText = minifyEsmGlue(new TextDecoder().decode(sections[0]), path.basename(glueDest));
      fs.writeFileSync(glueDest, glueText, 'utf8');
      console.log(`[container] Extracted ${path.basename(glueDest)} (${(glueText.length / 1024).toFixed(1)} KB minified)`);
      return;
    }
  } catch (err) {
    why = `it could not be read as WebAssembly (${err.message})`;
  }
  if (ownGlue && fs.existsSync(ownGlue)) {
    const glueText = minifyEsmGlue(fs.readFileSync(ownGlue, 'utf8'), path.basename(glueDest));
    fs.writeFileSync(glueDest, glueText, 'utf8');
    console.log(`[container] ${path.basename(glueDest)} (${(glueText.length / 1024).toFixed(1)} KB minified) from ${path.relative(REPO_ROOT, ownGlue)}`);
    return;
  }
  console.error(`[container] ${name} has no bindings: ${why}, and no bindings of its own are installed beside it. The tier cannot run without them.`);
  process.exit(1);
}

const coreJsWasm = path.join(CORE_DIR, 'wasm-zipp-web', 'zipp_wasm_bg.wasm');
const coreJsGlue = path.join(CORE_DIR, 'wasm-zipp-web', 'zipp_wasm.js');
const corePyWasm = path.join(CORE_DIR, 'wasm-zipp', 'zipp_wasm_bg.wasm');
const corePyGlue = path.join(CORE_DIR, 'wasm-zipp', 'zipp_wasm.js');
const coreTorchWasm = path.join(CORE_DIR, 'wasm-zipp-torch', 'zipp_torch.wasm');

const liteWasmSrc = await resolveReleaseArtifact(`zipp-${version}-javascript-lite.wasm`);
const liteBrSrc = await resolveReleaseArtifact(`zipp-${version}-javascript-lite.wasm.br`, true);
const jsWasmSrc = await resolveReleaseArtifact(`zipp-${version}-javascript.wasm`, true);
const jsBrSrc = await resolveReleaseArtifact(`zipp-${version}-javascript.wasm.br`, true);
const tsWasmSrc = await resolveReleaseArtifact(`zipp-${version}-javascript-typescript.wasm`);
const tsBrSrc = await resolveReleaseArtifact(`zipp-${version}-javascript-typescript.wasm.br`, true);
const pyBrSrc = await resolveReleaseArtifact(`zipp-${version}-javascript-python-base.wasm.br`, true);
const torchBrSrc = await resolveReleaseArtifact(`zipp-${version}-torch-package.wasm.br`, true);

// Each tier is its own engine or the build stops. A tier's file used to be whichever engine
// could be found (a download that failed left core's JavaScript engine under the name
// `zipp-typescript.wasm`), and the build passed: every TypeScript app then failed where it
// ran. The `javascript` tier's engine is the one core installs as its JavaScript-only build,
// the same file of the same release, so that one may come from core.
function required(staged, name, how) {
  if (staged) return staged;
  console.error(`[container] ${name} is missing: ${how}`);
  process.exit(1);
}
const fromRelease = `it is ZIPP ${releaseTag}'s own file, taken from ZIPP_RELEASE_DIR, from ${path.relative(REPO_ROOT, releaseCacheDir)}, or downloaded from the release (this build could not reach it)`;

const stagedLite = required(copyFirstExisting([liteWasmSrc], ENGINES_DIR, 'zipp-javascript-lite.wasm'), 'zipp-javascript-lite.wasm', fromRelease);

const stagedJs = required(copyFirstExisting([jsWasmSrc, coreJsWasm], ENGINES_DIR, 'zipp-javascript.wasm'), 'zipp-javascript.wasm', `${fromRelease}; or core's packages/@softn/core/wasm-zipp-web/ (run fetch-zipp-release.mjs --ensure)`);

const stagedTs = required(copyFirstExisting([tsWasmSrc], ENGINES_DIR, 'zipp-typescript.wasm'), 'zipp-typescript.wasm', fromRelease);

const stagedPy = required(copyFirstExisting([corePyWasm], ENGINES_DIR, 'zipp-python-base.wasm'), 'zipp-python-base.wasm', "it is core's engine, packages/@softn/core/wasm-zipp/ (run fetch-zipp-release.mjs --ensure)");

copyFirstExisting([coreTorchWasm], ENGINES_DIR, 'zipp-torch.wasm');

// A server may prefer the .br file even after the underlying .wasm changes.
// An incremental build can keep only the compressed copies verified for this release.
for (const [tier, compressed] of Object.entries({
  'javascript-lite': liteBrSrc, javascript: jsBrSrc, typescript: tsBrSrc, 'python-base': pyBrSrc, torch: torchBrSrc,
})) {
  const name = `zipp-${tier}.wasm.br`;
  if (!copyFirstExisting([compressed], ENGINES_DIR, name)) fs.rmSync(path.join(ENGINES_DIR, name), { force: true });
}

// The two engines core installs have core's own bindings file to fall back on, each its own;
// the two only the container has must carry theirs.
const jsIsCores = !(jsWasmSrc && fs.existsSync(jsWasmSrc));
await extractGlueForWasm(stagedLite, null);
await extractGlueForWasm(stagedJs, jsIsCores ? coreJsGlue : null);
await extractGlueForWasm(stagedTs, null);
await extractGlueForWasm(stagedPy, corePyGlue);

// Optional full-stack backend WASM tiers (`zipp-php.wasm`, `zipp-rust.wasm`) from a local
// ZIPP dev checkout (`ZIPP_DEV_REPO` or sibling `zipp.org`) or `ZIPP_RELEASE_DIR`, plus
// embedded XDB SQLite WASM (`xdb-wasm.wasm` + `xdb-wasm.glue.js`) from `XDB_REPO` or sibling `xdb/xdb-rs`.
function findEmbeddedVariant(dirs, suffix) {
  for (const dir of dirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    const direct = path.join(dir, suffix);
    if (fs.existsSync(direct)) return direct;
    try {
      const files = fs.readdirSync(dir).filter((f) => f.endsWith(suffix)).sort().reverse();
      if (files.length > 0) return path.join(dir, files[0]);
    } catch {
      // ignore
    }
  }
  return null;
}

const zippDevRoots = [
  !IS_CI && process.env.ZIPP_DEV_REPO ? path.resolve(process.env.ZIPP_DEV_REPO, 'crates', 'zipp-wasm', 'dist', 'embedded') : null,
  ALLOW_LOCAL_FALLBACK ? path.resolve(REPO_ROOT, '..', 'zipp.org', 'crates', 'zipp-wasm', 'dist', 'embedded') : null,
].filter(Boolean);

function ensureBrotliTwin(wasmPath, existingBrSrc, destName, destDir = ENGINES_DIR) {
  if (copyFirstExisting([existingBrSrc], destDir, destName)) return;
  if (!wasmPath || !fs.existsSync(wasmPath)) return;
  const dest = path.join(destDir, destName);
  const compressed = zlib.brotliCompressSync(fs.readFileSync(wasmPath), {
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 6 },
  });
  fs.writeFileSync(dest, compressed);
  console.log(`[container] Compressed ${destName} (${(compressed.byteLength / 1024).toFixed(1)} KB)`);
}

function cleanTierFiles(baseName) {
  for (const suffix of ['.wasm', '.wasm.br', '.glue.js']) {
    fs.rmSync(path.join(ENGINES_DIR, `${baseName}${suffix}`), { force: true });
  }
}

const phpListed = expectedSums.has(`zipp-${version}-javascript-php.wasm`);
const phpReleaseWasm = await resolveReleaseArtifact(`zipp-${version}-javascript-php.wasm`, !phpListed || !IS_CI);
const phpReleaseBr = phpReleaseWasm ? await resolveReleaseArtifact(`zipp-${version}-javascript-php.wasm.br`, true) : null;
const phpLocalWasm = !phpReleaseWasm
  ? findEmbeddedVariant(zippDevRoots, '-javascript-php.wasm') ?? findEmbeddedVariant(zippDevRoots, 'zipp-php.wasm')
  : null;
const phpWasmSrc = phpReleaseWasm ?? phpLocalWasm;
// Never pair a verified release `.wasm` with an unrelated local `.wasm.br`.
const phpBrSrc = phpReleaseWasm ? phpReleaseBr : null;
if (phpListed && IS_CI && !phpReleaseWasm) {
  required(null, 'zipp-php.wasm', fromRelease);
}
const stagedPhp = copyFirstExisting([phpWasmSrc], ENGINES_DIR, 'zipp-php.wasm');
if (stagedPhp) {
  ensureBrotliTwin(stagedPhp, phpBrSrc, 'zipp-php.wasm.br');
  await extractGlueForWasm(stagedPhp, null);
} else {
  cleanTierFiles('zipp-php');
}

const rustListed = expectedSums.has(`zipp-${version}-javascript-rust.wasm`);
const rustReleaseWasm = await resolveReleaseArtifact(`zipp-${version}-javascript-rust.wasm`, !rustListed || !IS_CI);
const rustReleaseBr = rustReleaseWasm ? await resolveReleaseArtifact(`zipp-${version}-javascript-rust.wasm.br`, true) : null;
const rustLocalWasm = !rustReleaseWasm
  ? findEmbeddedVariant(zippDevRoots, '-javascript-rust.wasm') ?? findEmbeddedVariant(zippDevRoots, 'zipp-rust.wasm')
  : null;
const rustWasmSrc = rustReleaseWasm ?? rustLocalWasm;
const rustBrSrc = rustReleaseWasm ? rustReleaseBr : null;
if (rustListed && IS_CI && !rustReleaseWasm) {
  required(null, 'zipp-rust.wasm', fromRelease);
}
const stagedRust = copyFirstExisting([rustWasmSrc], ENGINES_DIR, 'zipp-rust.wasm');
if (stagedRust) {
  ensureBrotliTwin(stagedRust, rustBrSrc, 'zipp-rust.wasm.br');
  await extractGlueForWasm(stagedRust, null);
} else {
  cleanTierFiles('zipp-rust');
}

// Embedded XDB SQLite WASM (`xdb-wasm.wasm`, `xdb-wasm.wasm.br`, `xdb-wasm.glue.js`):
// Fetch SHA256SUMS-verified release assets from f2i-com/xdb.org (cached in .xdb-release/<tag>/),
// with explicit local override via XDB_WASM_DIR/XDB_REPO (or SOFTN_ALLOW_LOCAL_FALLBACK=1 outside CI).
const XDB_REPOSITORY = 'https://github.com/f2i-com/xdb.org';
const XDB_API = XDB_REPOSITORY.replace('https://github.com/', 'https://api.github.com/repos/');
const DEFAULT_XDB_RELEASE = 'v0.1.4';
const DEFAULT_XDB_SUMS_SHA256 = '1deef347722934bc87389c22b5c92a550084ff815f21247eb0455ff82edb7b2c';
const XDB_RELEASE_TAG = process.env.XDB_RELEASE || DEFAULT_XDB_RELEASE;
if (!/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(XDB_RELEASE_TAG)) {
  throw new Error(`Invalid XDB_RELEASE tag "${XDB_RELEASE_TAG}"`);
}
if (XDB_RELEASE_TAG !== DEFAULT_XDB_RELEASE && !process.env.XDB_SUMS_SHA256) {
  throw new Error(`XDB_RELEASE=${XDB_RELEASE_TAG} requires explicit XDB_SUMS_SHA256`);
}
const XDB_VERSION = XDB_RELEASE_TAG.replace(/^v/, '');
const XDB_SUMS_SHA256 = (process.env.XDB_SUMS_SHA256 || DEFAULT_XDB_SUMS_SHA256).toLowerCase();
if (!/^[0-9a-f]{64}$/.test(XDB_SUMS_SHA256)) {
  throw new Error(`Invalid XDB_SUMS_SHA256 "${XDB_SUMS_SHA256}"`);
}
const xdbCacheDir = path.join(REPO_ROOT, '.xdb-release', XDB_RELEASE_TAG);

async function fetchXdbReleaseAssets() {
  if (process.env.XDB_WASM_DIR) return null;
  let xdbAssetsMapPromise = null;
  const getXdbAssets = () => {
    if (!xdbAssetsMapPromise) xdbAssetsMapPromise = getReleaseAssetsMap(XDB_API, XDB_RELEASE_TAG);
    return xdbAssetsMapPromise;
  };
  const downloadXdb = async (assetName) => {
    let resp = null;
    const assetsMap = await getXdbAssets();
    const apiAssetUrl = assetsMap?.get(assetName);
    if (apiAssetUrl) {
      resp = await fetch(apiAssetUrl, {
        headers: apiHeaders('application/octet-stream'),
        redirect: 'follow',
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      }).catch(() => null);
    }
    if (!resp || !resp.ok) {
      const url = `${XDB_REPOSITORY}/releases/download/${encodeURIComponent(XDB_RELEASE_TAG)}/${encodeURIComponent(assetName)}`;
      resp = await fetch(url, {
        headers: { 'User-Agent': 'softn-container-sync' },
        redirect: 'follow',
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      });
    }
    return resp.ok ? Buffer.from(await resp.arrayBuffer()) : null;
  };
  try {
    fs.mkdirSync(xdbCacheDir, { recursive: true });
    const sumsCache = path.join(xdbCacheDir, 'SHA256SUMS');
    let sumsBytes = fs.existsSync(sumsCache) ? fs.readFileSync(sumsCache) : null;
    if (!sumsBytes || createHash('sha256').update(sumsBytes).digest('hex') !== XDB_SUMS_SHA256) {
      sumsBytes = await downloadXdb('SHA256SUMS');
      if (!sumsBytes) return null;
      const got = createHash('sha256').update(sumsBytes).digest('hex');
      if (got !== XDB_SUMS_SHA256) {
        throw new IntegrityError(`XDB ${XDB_RELEASE_TAG} SHA256SUMS mismatch: expected ${XDB_SUMS_SHA256}, got ${got}`);
      }
      writeFileAtomic(sumsCache, sumsBytes);
    }
    const xdbSums = new Map();
    for (const line of sumsBytes.toString('utf8').split(/\r?\n/)) {
      const m = /^([0-9a-f]{64})\s+\*?(\S+)\s*$/.exec(line.trim());
      if (m) xdbSums.set(m[2], m[1]);
    }
    const resolveXdb = async (assetName) => {
      const expected = xdbSums.get(assetName);
      if (!expected) return null;
      const cached = path.join(xdbCacheDir, assetName);
      if (fs.existsSync(cached) && sha256File(cached) === expected) return cached;
      const bytes = await downloadXdb(assetName);
      if (!bytes) return null;
      const digest = createHash('sha256').update(bytes).digest('hex');
      if (digest !== expected) {
        throw new IntegrityError(`SHA-256 mismatch for ${assetName}: expected ${expected}, got ${digest}`);
      }
      writeFileAtomic(cached, bytes);
      return cached;
    };
    const wasm = await resolveXdb(`xdb-${XDB_VERSION}-wasm.wasm`);
    const br = await resolveXdb(`xdb-${XDB_VERSION}-wasm.wasm.br`);
    const glue = await resolveXdb(`xdb-${XDB_VERSION}-wasm.js`);
    return { wasm, br, glue };
  } catch (err) {
    if (err instanceof IntegrityError) throw err;
    console.warn(`[container] Could not fetch XDB ${XDB_RELEASE_TAG} release assets: ${err.message}`);
    return null;
  }
}

const xdbRelease = await fetchXdbReleaseAssets();
const xdbPkgDirs = [
  process.env.XDB_WASM_DIR ? path.resolve(process.env.XDB_WASM_DIR) : null,
  !IS_CI && process.env.XDB_REPO ? path.resolve(process.env.XDB_REPO, 'crates', 'xdb-wasm', 'dist') : null,
  !IS_CI && process.env.XDB_REPO ? path.resolve(process.env.XDB_REPO, 'crates', 'xdb-wasm', 'pkg') : null,
  ALLOW_LOCAL_FALLBACK ? path.resolve(REPO_ROOT, '..', 'xdb', 'xdb-rs', 'crates', 'xdb-wasm', 'dist') : null,
  ALLOW_LOCAL_FALLBACK ? path.resolve(REPO_ROOT, '..', 'xdb', 'xdb-rs', 'crates', 'xdb-wasm', 'pkg') : null,
].filter(Boolean);

const xdbFromRelease = Boolean(xdbRelease?.wasm && xdbRelease?.glue);
const xdbWasmSrc = xdbFromRelease
  ? xdbRelease.wasm
  : findEmbeddedVariant(xdbPkgDirs, '-wasm.wasm') ?? findEmbeddedVariant(xdbPkgDirs, 'xdb_wasm_bg.wasm');
const xdbBrSrc = xdbFromRelease ? xdbRelease.br : null;
const xdbGlueSrc = xdbFromRelease
  ? xdbRelease.glue
  : findEmbeddedVariant(xdbPkgDirs, '-wasm.js') ?? findEmbeddedVariant(xdbPkgDirs, 'xdb_wasm.js');
if (IS_CI && !xdbWasmSrc && !process.env.XDB_WASM_DIR) {
  required(null, 'xdb-wasm.wasm', `XDB ${XDB_RELEASE_TAG} verified release assets could not be resolved`);
}
const stagedXdb = copyFirstExisting([xdbWasmSrc], ENGINES_DIR, 'xdb-wasm.wasm');
if (stagedXdb && xdbGlueSrc && fs.existsSync(xdbGlueSrc)) {
  ensureBrotliTwin(stagedXdb, xdbBrSrc, 'xdb-wasm.wasm.br');
  const dest = path.join(ENGINES_DIR, 'xdb-wasm.glue.js');
  const minified = minifyEsmGlue(fs.readFileSync(xdbGlueSrc, 'utf8'), 'xdb-wasm.glue.js');
  fs.writeFileSync(dest, minified, 'utf8');
  console.log(`[container] Staged xdb-wasm.glue.js (${(minified.length / 1024).toFixed(1)} KB minified)`);
} else {
  cleanTierFiles('xdb-wasm');
}

// Stage externally hosted vendor libraries (`/runtime/vendor/three.js` + `/runtime/vendor/gltf-loader.js`)
copyFirstExisting(
  [path.join(REPO_ROOT, 'node_modules', 'three', 'build', 'three.module.min.js')],
  VENDOR_DIR,
  'three.js'
);
// The WebGPU host uses Three's shader graph, but never its ScriptableNode
// JavaScript interpreter. Exclude that compiler from the distributed worker
// even on a host that permits dynamic code. Keep upstream sources untouched.
{
  const source = fs.readFileSync(path.join(REPO_ROOT, 'node_modules', 'three', 'build', 'three.webgpu.js'), 'utf8');
  const safe = source.replace(
    'this._method = new Function( ...parametersProps, code );',
    'throw new Error("ScriptableNode JavaScript is unavailable in the SoftN WebGPU worker.");'
  );
  if (/\b(?:new\s+Function|eval)\s*\(/.test(safe)) {
    throw new Error('Review the Three.js WebGPU build before staging. It still contains a dynamic JavaScript compiler.');
  }
  // Three r170 compiles the matrix array for the first *visible* count.
  // Moving between LOD bands later grows that count, dropping the new
  // instances. Size the binding for the allocation and keep the actual
  // draw count dynamic. Single-instance batches also need distinct bindings.
  // Update colour and interleaved matrix versions BEFORE geometry uploads
  // so a compacted slot never flashes the previous occupant's colour.
  const patchClass = (text, signature, changes) => {
    const start = text.indexOf(signature);
    const end = text.indexOf('\n}', start);
    let body = text.slice(start, end);
    for (const [from, to] of changes) {
      if (start < 0 || end < 0 || !body.includes(from) || body.indexOf(from) !== body.lastIndexOf(from)) {
        throw new Error('Review the Three.js WebGPU renderer workaround before staging: ' + signature + ' ' + from);
      }
      body = body.replace(from, to);
    }
    return text.slice(0, start) + body + text.slice(end);
  };
  // r170 visits an analytic light for every receiving material. Turning
  // shadow casting off must release its map only once and invalidate the
  // multiplied colour node, or a later toggle reuses a disposed texture.
  const shadow = patchClass(safe, 'class ShadowNode extends Node {', [
    ['this.shadowMap.dispose();', 'this.shadowMap?.dispose();'],
  ]);
  const lights = patchClass(shadow, 'class AnalyticLightNode extends LightingNode {', [
    ['this.shadowNode.dispose();', `this.shadowNode.dispose();
      this.shadowNode = null;
      this.shadowColorNode = null;`],
  ]);
  const instances = patchClass(lights, 'class InstanceNode extends Node {', [
    // Match the SDK's minimum batch capacity, including streamed LODs. Their
    // ordinary direct draws (including shadows) keep the original stream.
    ['instanceMesh.count <= 1000', 'instanceAttribute.count <= 1000 && !( instanceAttribute.count >= 4 && instanceMesh.material.isMeshStandardMaterial )'],
    ['Math.max( instanceMesh.count, 1 )', 'Math.max( instanceAttribute.count, 1 )'],
    ['this.updateType = NodeUpdateType.FRAME;', 'this.updateBeforeType = NodeUpdateType.RENDER;'],
    ['update( /*frame*/ ) {', 'updateBefore( /*frame*/ ) {'],
  ]);
  const staged = patchClass(instances, 'class RenderObject {', [
    ['if ( object.count > 1 )', 'if ( object.isInstancedMesh || object.count > 1 )'],
    // r170 bakes the instance streams into its node builder. Changing a
    // material version alone won't rebuild them if the cache key matches.
    // Track allocation changes, never ordinary matrix or tint writes.
    // A mesh can lose and regain its tint while offscreen. A layout of
    // the same length can still refer to a different allocation.
    ['class RenderObject {', `const softnStreamIds = new WeakMap();
  let softnNextStreamId = 1;
  function softnStreamId( attribute ) {
    if ( ! attribute ) return 0;
    if ( ! softnStreamIds.has( attribute ) ) softnStreamIds.set( attribute, softnNextStreamId ++ );
    return softnStreamIds.get( attribute );
  }
  class RenderObject {`],
    ['this.initialNodesCacheKey = this.getDynamicCacheKey();', `if ( object.isInstancedMesh ) {
      this.softnMatrix = object.instanceMatrix;
      this.softnColor = object.instanceColor;
    }
    this.initialNodesCacheKey = this.getDynamicCacheKey();`],
    ['get needsUpdate() {', `get needsUpdate() {
    if ( this.object.isInstancedMesh && ( this.softnMatrix !== this.object.instanceMatrix ||
      this.softnColor !== this.object.instanceColor ) ) return true;`],
    ["cacheKey += object.uuid + ',';", `cacheKey += object.uuid + ',';
      if ( object.isInstancedMesh ) {
        cacheKey += softnStreamId( object.instanceMatrix ) + ',' + softnStreamId( object.instanceColor ) + ',';
      }`],
  ]);
  // r170 indexes a draw by mesh and material but retains its first geometry.
  // A cloth restart or mesh swap can destroy those vertex buffers before
  // the next draw. Release the cached draw and bind the replacement.
  const draws = patchClass(staged, 'class RenderObjects {', [
    ['if ( renderObject === undefined ) {', `if ( renderObject && renderObject.geometry !== object.geometry ) {
      renderObject.dispose();
      renderObject = undefined;
    }
    if ( renderObject === undefined ) {`],
  ]);
  // Give equivalent per-instance uniform buffers the same WGSL source across
  // cells. The uniform name is scoped to one program. RenderObject still keys
  // the bindings by mesh UUID, so transforms and colours remain independent.
  const wgsl = patchClass(draws, 'class WGSLNodeBuilder extends NodeBuilder {', [
    ['NodeBuffer_${ node.id }.${name}', 'NodeBuffer_${ name }.${name}'],
    ["'NodeBuffer_' + bufferNode.id", "'NodeBuffer_' + uniform.name"],
  ]);
  // r170 compileAsync walks an entire scene and changes the active render
  // list. Reuse its single-object path with the last real pass's lights and
  // framebuffer. Never render a hidden object just to compile its shaders.
  const prepare = patchClass(wgsl, 'class Renderer {', [
    // For updated batches, avoid rebuilding a sphere over every instance
    // just before computing visibility on the GPU. Retain the cheap test
    // for cached spheres and Three's fallback for other views and draws.
    ['! object.frustumCulled || _frustum.intersectsObject( object )', `! object.frustumCulled ||
      ( object.isInstancedMesh && object.boundingSphere === null && this.backend.softnVisibility?.projectInstances?.( object, camera ) ) ||
      _frustum.intersectsObject( object )`],
    ['_createObjectPipeline( object, material, scene, camera, lightsNode, passId ) {', `
  async softnPrepareObject( object, scene, camera, target ) {
    if ( ! this._initialized || this._isDeviceLost ) return;
    const previous = this._currentRenderContext;
    const pending = this._compilationPromises;
    const output = this.getRenderTarget();
    const promises = [];
    try {
      this.setRenderTarget( target || this._getFrameBufferTarget() );
      const context = this._renderContexts.get( scene, camera, this._renderTarget );
      if ( ! context.clippingContext ) return;
      this._currentRenderContext = context;
      this._compilationPromises = promises;
      const lights = this._renderLists.get( scene, camera ).lightsNode;
      this._createObjectPipeline( object, object.material, scene, camera, lights, null );
    } finally {
      this._currentRenderContext = previous;
      this._compilationPromises = pending;
      this.setRenderTarget( output );
    }
    await Promise.all( promises );
  }

  _createObjectPipeline( object, material, scene, camera, lightsNode, passId ) {`],
  ]);
  // The stock async pipeline path assumes no render until compileAsync
  // resolves. Gameplay continues here. If a draw wins the race or the driver
  // rejects async compilation, use the normal synchronous path on first use.
  const pipelines = patchClass(prepare, 'class WebGPUPipelineUtils {', [
    [`const p = new Promise( ( resolve /*, reject*/ ) => {

				device.createRenderPipelineAsync( pipelineDescriptor ).then( pipeline => {

					pipelineData.pipeline = pipeline;
					resolve();

				} );

			} );`, `pipelineData.pendingDescriptor = pipelineDescriptor;
      const p = device.createRenderPipelineAsync( pipelineDescriptor ).then( pipeline => {
        if ( pipelineData.pendingDescriptor === pipelineDescriptor ) {
          pipelineData.pipeline = pipeline;
          pipelineData.pendingDescriptor = null;
        }
      } );`],
  ]);
  const ready = patchClass(pipelines, 'class WebGPUBackend extends Backend {', [
    // Keep generated stages local to this device across streamed returns.
    ['module: this.device.createShaderModule( { code: program.code, label: program.stage } ),',
      'module: this.softnShaderModule?.( program.code, program.stage ) ?? this.device.createShaderModule( { code: program.code, label: program.stage } ),'],
    // Indirect draws can use per-pass compacted instance streams. Encode the
    // visibility pass after Three has updated its buffers and submit it just
    // before the associated render commands. Older workers have no hook.
    ['get coordinateSystem() {', 'get softnIndirect() { return true; }\n\n  get coordinateSystem() {'],
    ['if ( object.isBatchedMesh === true ) {', `if ( object.isInstancedMesh && this.softnVisibility?.draw( renderObject, drawParams, vertexBuffers, hasIndex, renderContextData ) ) {
      info.update( object, drawParams.vertexCount, drawParams.instanceCount );
      return;
    }

    if ( object.isBatchedMesh === true ) {`],
    ['this.device.queue.submit( [ renderContextData.encoder.finish() ] );', `const visibility = this.softnVisibility?.finish( renderContext );
    const draw = renderContextData.encoder.finish();
    this.device.queue.submit( visibility ? [ visibility, draw ] : [ draw ] );`],
    [`const pipelineGPU = this.get( pipeline ).pipeline;
		const currentSets = renderContextData.currentSets;`, `const data = this.get( pipeline );
    if ( data.pendingDescriptor ) {
      data.pipeline = this.device.createRenderPipeline( data.pendingDescriptor );
      data.pendingDescriptor = null;
    }
    const pipelineGPU = data.pipeline;
    const currentSets = renderContextData.currentSets;`],
  ]);
  const { code } = esbuildTransformSync(ready, {
    loader: 'js', format: 'esm', minify: true, target: 'es2022', legalComments: 'inline',
  });
  fs.mkdirSync(VENDOR_DIR, { recursive: true });
  fs.writeFileSync(path.join(VENDOR_DIR, 'three-webgpu.js'), code);
}

// Stage SoftN's Rust/WASM Container Kernel (`crates/softn-wasm`) into `/runtime/pkg/`
// so zero-React legacy v1 `.ui` compilation and Rust kernel APIs load lazily on demand.
{
  const kernelSrcDir = path.join(PKG_DIR, 'wasm-kernel');
  const pkgDestDir = path.join(RUNTIME_DIR, 'pkg');
  if (fs.existsSync(path.join(kernelSrcDir, 'softn_wasm_bg.wasm'))) {
    fs.mkdirSync(pkgDestDir, { recursive: true });
    const stagedKernelWasm = copyFirstExisting(
      [path.join(kernelSrcDir, 'softn_wasm_bg.wasm')],
      pkgDestDir,
      'softn_wasm_bg.wasm'
    );
    ensureBrotliTwin(stagedKernelWasm, null, 'softn_wasm_bg.wasm.br', pkgDestDir);
    const kernelJsSrc = path.join(kernelSrcDir, 'softn_wasm.js');
    if (fs.existsSync(kernelJsSrc)) {
      const dest = path.join(pkgDestDir, 'softn_wasm.js');
      const minified = minifyEsmGlue(fs.readFileSync(kernelJsSrc, 'utf8'), 'softn_wasm.js');
      fs.writeFileSync(dest, minified, 'utf8');
      console.log(`[container] Staged softn_wasm.js (${(minified.length / 1024).toFixed(1)} KB minified)`);
    }
  }
}

// Bundle GLTFLoader + MeshoptDecoder against external `./three.js` so `ThreeWorkerHost`
// and `<softn-scene3d>` can load `.glb` / `.gltf` models using the exact same Three.js
// namespace (with zero extra copies of Three.js).
{
  const gltfLoaderSrc = path.join(REPO_ROOT, 'node_modules', 'three', 'examples', 'jsm', 'loaders', 'GLTFLoader.js');
  const meshoptSrc = path.join(REPO_ROOT, 'node_modules', 'three', 'examples', 'jsm', 'libs', 'meshopt_decoder.module.js');
  if (fs.existsSync(gltfLoaderSrc) && fs.existsSync(meshoptSrc)) {
    const outFile = path.join(VENDOR_DIR, 'gltf-loader.js');
    await esbuildBuild({
      stdin: {
        contents: `export { GLTFLoader } from ${JSON.stringify(gltfLoaderSrc)};\nexport { MeshoptDecoder } from ${JSON.stringify(meshoptSrc)};\n`,
        resolveDir: path.dirname(gltfLoaderSrc),
        loader: 'js',
      },
      bundle: true,
      format: 'esm',
      minify: true,
      outfile: outFile,
      plugins: [
        {
          name: 'external-three',
          setup(build) {
            build.onResolve({ filter: /^three$/ }, () => ({ path: './three.js', external: true }));
          },
        },
      ],
    });
    const kb = (fs.statSync(outFile).size / 1024).toFixed(1);
    console.log(`[container] Bundled gltf-loader.js (${kb} KB)`);
  }
}

// Bundle `<softn-scene3d>` WebGL2 PBR engine against external `./three.js` & `./gltf-loader.js`
// so host apps (`softn-single`, `softn-single-private`, `softn-web`, `formlogic-host`) never
// bundle duplicate copies of Three.js or GLTFLoader into their own Vite `assets/`.
{
  const scene3dSrc = path.join(PKG_DIR, 'src', 'ui-extensions', 'scene3d-engine.js');
  if (fs.existsSync(scene3dSrc)) {
    const outFile = path.join(VENDOR_DIR, 'scene3d-engine.js');
    await esbuildBuild({
      entryPoints: [scene3dSrc],
      bundle: true,
      format: 'esm',
      minify: true,
      target: 'es2022',
      outfile: outFile,
      plugins: [
        {
          name: 'external-scene3d-vendors',
          setup(build) {
            build.onResolve({ filter: /^three$/ }, () => ({ path: './three.js', external: true }));
            build.onResolve(
              { filter: /^three\/examples\/jsm\/(?:loaders\/GLTFLoader|libs\/meshopt_decoder\.module)\.js$/ },
              () => ({ path: './gltf-loader.js', external: true })
            );
          },
        },
      ],
    });
    const kb = (fs.statSync(outFile).size / 1024).toFixed(1);
    console.log(`[container] Bundled scene3d-engine.js (${kb} KB)`);
  }
}

// Optional extended profile: automatically re-stage verified, Ed25519-signed proprietary
// ZIPP runtime extensions after tsup cleans `dist/` when explicitly opted in via env.
// Core-only default builds stay 100% Apache-2.0 with zero proprietary files staged.
if (process.env.SOFTN_WITH_EXTENSIONS === '1' || process.env.SOFTN_EXTENSIONS_PROFILE === 'extended') {
  const { syncExtensions } = await import('./sync-extension-assets.mjs');
  const runtimeArg = process.env.SOFTN_EXTENSIONS_RUNTIMES;
  const runtimeFilter = runtimeArg
    ? new Set(runtimeArg.split(',').map((s) => s.trim()).filter(Boolean))
    : null;
  const cacheArg = process.env.SOFTN_EXTENSIONS_DIR;
  const cacheDirs = cacheArg
    ? cacheArg.split(path.delimiter).map((s) => s.trim()).filter(Boolean)
    : [];
  const res = await syncExtensions({
    profile: 'extended',
    runtimeFilter,
    includeAll: !runtimeFilter,
    cacheDirs,
    offlineOnly: Boolean(cacheArg),
    requireSignature: process.env.SOFTN_EXTENSIONS_REQUIRE_SIG !== '0',
    siteUpdates: process.env.SOFTN_SITE_EXTENSION_UPDATES === '1',
  });
  console.log(
    `[container] Staged ${res.staged.length} verified proprietary extension pack(s): ${res.staged
      .map((s) => `${s.runtimeId}@${s.version}`)
      .join(', ')}`
  );
}
