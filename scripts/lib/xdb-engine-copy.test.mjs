import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { XDB_ENGINE_EXPORTS, archiveXdbProblems, isXdbEngineWasm, recordedXdb } from './xdb-engine-copy.mjs';
import { ZIPP_ENGINE_EXPORTS } from './zipp-engine-copy.mjs';
import { DEFAULT_XDB_RELEASE, DEFAULT_XDB_SUMS_SHA256, readSums, readXdbSource, xdbPin, xdbSource } from '../../packages/@softn/container/scripts/xdb-release.mjs';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** A valid module exporting one function under each name, and `mark` in a custom section so two of them differ. */
function moduleExporting(names, mark = '') {
  const section = (id, payload) => [id, payload.length & 0x7f | 0x80, payload.length >> 7, ...payload];
  const text = (s) => [Buffer.byteLength(s), ...Buffer.from(s)];
  return Buffer.from([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    ...section(0, [...text('mark'), ...Buffer.from(mark)]),
    ...section(1, [1, 0x60, 0, 0]),
    ...section(3, [1, 0]),
    ...section(7, [names.length, ...names.flatMap((name) => [...text(name), 0x00, 0])]),
    ...section(10, [1, 2, 0, 0x0b]),
  ]);
}

const pin = { release: 'v1.2.3', version: '1.2.3', sumsSha256: 'a'.repeat(64) };
const wasm = moduleExporting([...XDB_ENGINE_EXPORTS, 'wasmconnection_execute_json'], '1.2.3');
const releaseGlue = Buffer.from('export default function init() { }\n');
const glue = Buffer.from('export default function init(){}');
const sums = readSums(`${sha256(wasm)}  xdb-1.2.3-wasm.wasm\n${sha256(releaseGlue)} *xdb-1.2.3-wasm.js\n`);
const source = xdbSource({ pin, sums, wasm, releaseGlue, glue });
const RUNTIME = 'hosted-runtime/assets/container-runtime/0123456789ab/engines';
const archive = (over = {}) => new Map(Object.entries({
  [`${RUNTIME}/xdb-wasm.wasm`]: { data: wasm, mode: 0o644 },
  [`${RUNTIME}/xdb-wasm.glue.js`]: glue,
  'zipp/zipp_wasm_bg.wasm': moduleExporting(ZIPP_ENGINE_EXPORTS),
  ...over,
}));

test('XDB is told by what it exports, whatever the file is called', () => {
  assert.ok(WebAssembly.validate(wasm), 'the fixture is a real module');
  assert.equal(isXdbEngineWasm(wasm), true);
  assert.equal(isXdbEngineWasm(moduleExporting(ZIPP_ENGINE_EXPORTS)), false);
  assert.equal(isXdbEngineWasm(Buffer.from('<!doctype html>')), false);
});

test('the record says which release was staged, from its bytes', () => {
  assert.deepEqual(source, {
    repository: 'https://github.com/f2i-com/xdb.org',
    build: 'release',
    release: 'v1.2.3',
    version: '1.2.3',
    sumsSha256: 'a'.repeat(64),
    artifact: 'xdb-wasm.wasm',
    bundle: 'xdb-1.2.3-wasm.wasm',
    sha256: sha256(wasm),
    glue: { artifact: 'xdb-wasm.glue.js', bundle: 'xdb-1.2.3-wasm.js', bundleSha256: sha256(releaseGlue), sha256: sha256(glue) },
    connection: ['execute_json', 'export_bytes', 'open'],
  });
});

test('a module the release does not name is not recorded as that release', () => {
  assert.throws(() => xdbSource({ pin, sums, wasm: moduleExporting(XDB_ENGINE_EXPORTS, 'other'), releaseGlue, glue }), /xdb-1\.2\.3-wasm\.wasm is not the file XDB v1\.2\.3 names/);
  assert.throws(() => xdbSource({ pin, sums, wasm, releaseGlue: Buffer.from('//'), glue }), /xdb-1\.2\.3-wasm\.js is not the file/);
  const local = xdbSource({ pin, wasm, releaseGlue, glue });
  assert.equal(local.build, 'local');
  assert.equal(local.release, undefined, 'a local build claims no release');
});

test('an archive with the recorded XDB in it has nothing wrong', () => {
  assert.deepEqual(archiveXdbProblems(archive(), source), { copies: [`${RUNTIME}/xdb-wasm.wasm`], problems: [] });
});

test('another XDB anywhere in the archive, other bindings, or none at all, is said', () => {
  const other = moduleExporting(XDB_ENGINE_EXPORTS, '1.2.2');
  assert.match(archiveXdbProblems(archive({ [`${RUNTIME}/xdb-wasm.wasm`]: other }), source).problems.join('\n'), /is XDB, but not XDB v1\.2\.3/);
  assert.match(archiveXdbProblems(archive({ 'app-editors/studio/assets/db-1a2b.wasm': other }), source).problems.join('\n'), /studio\/assets\/db-1a2b\.wasm is XDB, but not XDB v1\.2\.3[^]*has no bindings beside it/);
  assert.match(archiveXdbProblems(archive({ [`${RUNTIME}/xdb-wasm.glue.js`]: Buffer.from('// of another') }), source).problems.join('\n'), /is not the bindings of XDB v1\.2\.3/);
  assert.match(archiveXdbProblems(new Map(), source).problems.join('\n'), /no XDB matches/);
});

test('a reader takes an archive from before the record as it was, and holds a newer one to what it says', () => {
  const older = { schema: 'softn-formlogic-runtime', formatVersion: 2, tag: 'v0.0.67' };
  assert.deepEqual(recordedXdb(older, new Map()), { recorded: false, problems: [] });
  assert.deepEqual(recordedXdb({ ...older, xdb: source }, archive()), { recorded: true, problems: [] });
  const swapped = moduleExporting(XDB_ENGINE_EXPORTS, 'swapped');
  assert.match(recordedXdb({ ...older, xdb: source }, archive({ [`${RUNTIME}/xdb-wasm.wasm`]: swapped })).problems.join('\n'), /is XDB, but not XDB v1\.2\.3/);
  for (const broken of [null, {}, { ...source, sha256: 'v1.2.3' }, { ...source, glue: undefined }]) {
    assert.deepEqual(recordedXdb({ ...older, xdb: broken }, archive()).problems, ['the archive names an XDB without its digests']);
  }
});

test('the record beside a build is held to the staged files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'softn-xdb-source-'));
  try {
    const file = path.join(dir, 'xdb-source.json');
    const read = (options) => readXdbSource({ file, enginesDir: dir, ...options });
    assert.throws(() => read(), /xdb-source\.json is missing/);
    fs.writeFileSync(path.join(dir, 'xdb-wasm.wasm'), wasm);
    fs.writeFileSync(path.join(dir, 'xdb-wasm.glue.js'), glue);
    fs.writeFileSync(file, JSON.stringify(source));
    assert.deepEqual(read({ release: true }), source);
    // The engine moved on and the record did not.
    fs.writeFileSync(path.join(dir, 'xdb-wasm.wasm'), moduleExporting(XDB_ENGINE_EXPORTS, 'later'));
    assert.throws(() => read(), /the staged xdb-wasm\.wasm is [0-9a-f]{12}, not the [0-9a-f]{12} xdb-source\.json records/);
    fs.writeFileSync(path.join(dir, 'xdb-wasm.wasm'), wasm);
    fs.writeFileSync(file, JSON.stringify(xdbSource({ pin, wasm, releaseGlue, glue })));
    assert.equal(read().build, 'local');
    assert.throws(() => read({ release: true }), /a release ships only a verified XDB release/);
    fs.writeFileSync(file, JSON.stringify({ ...source, artifact: '../xdb-wasm.wasm' }));
    assert.throws(() => read(), /names no file and digest/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('another release than the declared one is taken only with its checksum', () => {
  assert.deepEqual(xdbPin({}), { release: DEFAULT_XDB_RELEASE, version: DEFAULT_XDB_RELEASE.slice(1), sumsSha256: DEFAULT_XDB_SUMS_SHA256 });
  assert.throws(() => xdbPin({ XDB_RELEASE: 'v9.9.9' }), /requires explicit XDB_SUMS_SHA256/);
  assert.throws(() => xdbPin({ XDB_RELEASE: 'latest' }), /Invalid XDB_RELEASE/);
  assert.throws(() => xdbPin({ XDB_SUMS_SHA256: 'nope' }), /Invalid XDB_SUMS_SHA256/);
  assert.equal(xdbPin({ XDB_RELEASE: 'v9.9.9', XDB_SUMS_SHA256: 'B'.repeat(64) }).sumsSha256, 'b'.repeat(64));
});
