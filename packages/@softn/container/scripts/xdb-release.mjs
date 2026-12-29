/**
 * Which XDB release this checkout ships, and the record of what was staged of it.
 *
 * ZIPP's install writes a SOURCE.json that says what it is. XDB had none: its tag and checksum
 * were two constants in the middle of sync-runtime-assets.mjs, and nothing after that script
 * could say which XDB a build carried. The release gate, the FormLogic archive and the release
 * notes read it from here now.
 *
 * XDB's release publishes checksums and no commit, so the record names none.
 *
 * Node built-ins only: the release gate reads this before anything is installed.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const XDB_REPOSITORY = 'https://github.com/f2i-com/xdb.org';
export const DEFAULT_XDB_RELEASE = 'v0.1.8';
export const DEFAULT_XDB_SUMS_SHA256 = '25db8d5d18ff621239544289a03a329688616a9bb7d7d184d4f59e0ce309dbc2';

const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** Beside dist/runtime/, not in it: what is in that folder is served. */
export const XDB_SOURCE_FILE = path.join(PKG_DIR, 'dist', 'xdb-source.json');
export const XDB_ENGINES_DIR = path.join(PKG_DIR, 'dist', 'runtime', 'engines');

const HEX = /^[0-9a-f]{64}$/;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The release to stage: the declared one, or XDB_RELEASE with the XDB_SUMS_SHA256 it must have. */
export function xdbPin(env = process.env) {
  const release = env.XDB_RELEASE || DEFAULT_XDB_RELEASE;
  if (!/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(release)) throw new Error(`Invalid XDB_RELEASE tag "${release}"`);
  if (release !== DEFAULT_XDB_RELEASE && !env.XDB_SUMS_SHA256) throw new Error(`XDB_RELEASE=${release} requires explicit XDB_SUMS_SHA256`);
  const sumsSha256 = (env.XDB_SUMS_SHA256 || DEFAULT_XDB_SUMS_SHA256).toLowerCase();
  if (!HEX.test(sumsSha256)) throw new Error(`Invalid XDB_SUMS_SHA256 "${sumsSha256}"`);
  return { release, version: release.slice(1), sumsSha256 };
}

/** A SHA256SUMS file as name to digest. */
export function readSums(text) {
  const sums = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^([0-9a-f]{64})\s+\*?(\S+)\s*$/.exec(line.trim());
    if (m) sums.set(m[2], m[1]);
  }
  return sums;
}

/** What a module's exports say its connection can do: `wasmconnection_export_bytes` is `export_bytes`. */
export function connectionCalls(wasm) {
  return WebAssembly.Module.exports(new WebAssembly.Module(wasm))
    .map(({ name }) => /^wasmconnection_(\w+)$/.exec(name)?.[1])
    .filter(Boolean)
    .sort();
}

/**
 * The record of a staged XDB, every digest taken from the bytes. `sums` is the release's own list:
 * with it the module must be the file the release names, and the build is `release`; without it
 * (XDB_WASM_DIR, a local checkout) the build is `local`, which no release ships.
 */
export function xdbSource({ pin, sums = null, wasm, releaseGlue, glue }) {
  const names = { wasm: `xdb-${pin.version}-wasm.wasm`, glue: `xdb-${pin.version}-wasm.js` };
  const digests = { wasm: sha256(wasm), glue: sha256(releaseGlue) };
  if (sums) {
    for (const part of ['wasm', 'glue']) {
      if (sums.get(names[part]) !== digests[part]) throw new Error(`the staged ${names[part]} is not the file XDB ${pin.release} names in its SHA256SUMS`);
    }
  }
  return {
    repository: XDB_REPOSITORY,
    build: sums ? 'release' : 'local',
    ...(sums ? { release: pin.release, version: pin.version, sumsSha256: pin.sumsSha256 } : {}),
    artifact: 'xdb-wasm.wasm',
    ...(sums ? { bundle: names.wasm } : {}),
    sha256: digests.wasm,
    // The bindings are made smaller when they are staged, so both digests: the release's and the file's.
    glue: { artifact: 'xdb-wasm.glue.js', ...(sums ? { bundle: names.glue } : {}), bundleSha256: digests.glue, sha256: sha256(glue) },
    connection: connectionCalls(wasm),
  };
}

/** The record beside a build, held to the files it speaks of. Throws with the reason; `release` refuses a local build. */
export function readXdbSource({ file = XDB_SOURCE_FILE, enginesDir = XDB_ENGINES_DIR, release = false } = {}) {
  if (!fs.existsSync(file)) throw new Error(`${path.basename(file)} is missing: the container was built before it was written, or without XDB (npm run build -w @softn/container)`);
  const source = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const [name, digest] of [[source.artifact, source.sha256], [source.glue?.artifact, source.glue?.sha256]]) {
    if (!name || path.basename(name) !== name || !HEX.test(digest ?? '')) throw new Error(`${path.basename(file)} names no file and digest for ${name ?? 'a part of XDB'}`);
    const staged = path.join(enginesDir, name);
    if (!fs.existsSync(staged)) throw new Error(`${path.basename(file)} names ${name}, which is not staged`);
    const actual = sha256(fs.readFileSync(staged));
    if (actual !== digest) throw new Error(`the staged ${name} is ${actual.slice(0, 12)}, not the ${digest.slice(0, 12)} ${path.basename(file)} records`);
  }
  if (release && source.build !== 'release') throw new Error(`the staged XDB is a ${source.build} build; a release ships only a verified XDB release`);
  if (source.build === 'release' && (!/^v\d/.test(source.release ?? '') || !HEX.test(source.sumsSha256 ?? ''))) throw new Error(`${path.basename(file)} says it is a release and does not say which`);
  return source;
}
