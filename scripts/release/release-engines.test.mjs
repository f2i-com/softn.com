import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { checkRecord, compareEngines, previousEngines, readEngines, recordName, siteEngineProblems } from './release-engines.mjs';
import { XDB_ENGINE_EXPORTS } from '../lib/xdb-engine-copy.mjs';
import { ZIPP_ENGINE_EXPORTS } from '../lib/zipp-engine-copy.mjs';
import { readSums, xdbSource } from '../../packages/@softn/container/scripts/xdb-release.mjs';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const digest = (letter) => letter.repeat(64);
const record = (tag = 'v0.0.67', over = {}) => ({
  formatVersion: 1,
  tag,
  zipp: { release: 'v0.0.57', revision: digest('0').slice(0, 40), sumsSha256: digest('a'), files: { 'zipp-php.wasm': digest('b'), 'zipp_wasm_bg.wasm': digest('c') }, ...over.zipp },
  xdb: { release: 'v0.1.8', sumsSha256: digest('d'), files: { 'xdb-wasm.wasm': digest('e') }, ...over.xdb },
});
const before = { tag: 'v0.0.67', record: record() };

test('the same files are unchanged engines, and nothing else is', () => {
  assert.deepEqual(compareEngines(record('v0.0.68'), before), { changed: false, why: 'the same files as in v0.0.67: ZIPP v0.0.57, XDB v0.1.8' });
  const changed = (over, why) => assert.deepEqual(compareEngines(record('v0.0.68', over), before), { changed: true, why });
  changed({ zipp: { release: 'v0.0.58', sumsSha256: digest('f') } }, 'ZIPP v0.0.57 became v0.0.58');
  changed({ xdb: { release: 'v0.1.9', sumsSha256: digest('f') } }, 'XDB v0.1.8 became v0.1.9');
  // A release published again under its own tag, and the same release staged otherwise.
  changed({ xdb: { sumsSha256: digest('f') } }, 'XDB v0.1.8 is not the one v0.0.67 shipped (its checksums differ)');
  changed({ zipp: { files: { 'zipp-php.wasm': digest('f'), 'zipp-rust.wasm': digest('1'), 'zipp_wasm_bg.wasm': digest('c') } } }, 'ZIPP v0.0.57 is shipped with other files than in v0.0.67 (zipp-php.wasm, zipp-rust.wasm)');
});

/** GitHub, as far as this script asks it. */
function github(releases, assets = {}, { status = 200 } = {}) {
  const asked = [];
  const answer = async (url) => {
    asked.push(url);
    if (url.includes('/releases?')) return new Response(JSON.stringify(releases), { status });
    const bytes = assets[Number(url.slice(url.lastIndexOf('/') + 1))];
    return bytes ? new Response(bytes) : new Response('', { status: 404 });
  };
  return Object.assign(answer, { asked });
}
const release = (tag, { id, digest: known, ...over } = {}) => ({ tag_name: tag, draft: false, prerelease: false, assets: id ? [{ id, name: recordName(tag), ...(known ? { digest: known } : {}) }] : [], ...over });
const bytes = Buffer.from(JSON.stringify(record()));

test('the release before is the newest published one with a smaller number', async () => {
  const fetch = github([
    release('v0.0.9', { id: 9 }), release('v0.0.67', { id: 67, digest: `sha256:${sha256(bytes)}` }), release('v0.0.70', { id: 70 }), release('v0.0.68', { id: 68 }),
    release('v0.0.69', { id: 69, draft: true }), release('v0.0.67-beta.1', { id: 66, prerelease: true }), release('nightly', { id: 1 }),
  ], { 67: bytes });
  // v0.0.68 itself may be there already, when its run is started again.
  const found = await previousEngines({ tag: 'v0.0.68', fetch });
  assert.equal(found.tag, 'v0.0.67');
  assert.deepEqual(found.record, record());
  assert.equal(compareEngines(record('v0.0.68'), found).changed, false);
});

test('whatever keeps the two from being compared counts as changed, and says what it was', async () => {
  const cases = [
    [github([]), /there is no release before v0\.0\.68/],
    [github([release('v0.0.67')]), /v0\.0\.67 was released without a record of its engines/],
    // An older one has a record; it is not the release before.
    [github([release('v0.0.67'), release('v0.0.66', { id: 66 })], { 66: bytes }), /v0\.0\.67 was released without a record/],
    [github([], {}, { status: 503 }), /could not be read \(503\)/],
    [github([release('v0.0.67', { id: 67 })]), /the record of v0\.0\.67 could not be read \(404\)/],
    [github([release('v0.0.67', { id: 67, digest: `sha256:${digest('0')}` })], { 67: bytes }), /is not the file GitHub has the digest of/],
    [github([release('v0.0.67', { id: 67 })], { 67: Buffer.from('<html>') }), /could not be asked for/],
    [github([release('v0.0.67', { id: 67 })], { 67: Buffer.from(JSON.stringify(record('v0.0.60'))) }), /says it is of v0\.0\.60/],
    [github([release('v0.0.67', { id: 67 })], { 67: Buffer.from(JSON.stringify({ ...record(), formatVersion: 2 })) }), /of a form this script does not read/],
    [async () => { throw new Error('no network'); }, /could not be asked for \(no network\)/],
  ];
  for (const [fetch, why] of cases) {
    const verdict = compareEngines(record('v0.0.68'), await previousEngines({ tag: 'v0.0.68', fetch }));
    assert.equal(verdict.changed, true);
    assert.match(verdict.why, why);
  }
});

test('a record that does not say which engines it means is not compared with', () => {
  assert.equal(checkRecord(record(), 'v0.0.67'), null);
  for (const over of [{ xdb: { sumsSha256: 'x' } }, { xdb: { files: {} } }, { zipp: { release: '' } }, { zipp: { files: { a: 'b' } } }]) assert.match(checkRecord(record('v0.0.67', over), 'v0.0.67'), /does not say which (ZIPP|XDB) it was/);
  assert.match(checkRecord(null, 'v0.0.67'), /of a form/);
});

/** A valid module exporting one function under each name, with `mark` in it. */
function moduleExporting(names, mark) {
  const section = (id, payload) => [id, payload.length & 0x7f | 0x80, payload.length >> 7, ...payload];
  const text = (s) => [Buffer.byteLength(s), ...Buffer.from(s)];
  return Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...section(0, [...text('mark'), ...Buffer.from(mark)]), ...section(1, [1, 0x60, 0, 0]), ...section(3, [1, 0]), ...section(7, [names.length, ...names.flatMap((name) => [...text(name), 0, 0])]), ...section(10, [1, 2, 0, 0x0b])]);
}

test('the record is made from the bytes, and a build whose engines are not their releases\' has none', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'softn-release-engines-'));
  try {
    const [wasmDir, enginesDir, site] = ['wasm', 'engines', 'site'].map((name) => path.join(dir, name));
    for (const folder of [wasmDir, enginesDir, path.join(site, 'shared/engines')]) fs.mkdirSync(folder, { recursive: true });
    const core = moduleExporting(ZIPP_ENGINE_EXPORTS, 'core');
    const php = moduleExporting(ZIPP_ENGINE_EXPORTS, 'php');
    const xdb = moduleExporting(XDB_ENGINE_EXPORTS, 'xdb');
    const sums = `${sha256(core)}  zipp-0.0.57-javascript-python-base.wasm\n${sha256(php)}  zipp-0.0.57-javascript-php.wasm\n`;
    const notices = 'notices\n';
    fs.writeFileSync(path.join(wasmDir, 'zipp_wasm_bg.wasm'), core);
    fs.writeFileSync(path.join(wasmDir, 'RELEASE-SHA256SUMS'), sums);
    fs.writeFileSync(path.join(wasmDir, 'NOTICES.txt'), notices);
    fs.writeFileSync(path.join(wasmDir, 'SOURCE.json'), JSON.stringify({ repository: 'r', license: 'l', build: 'release', release: 'v0.0.57', version: '0.0.57', revision: '1'.repeat(40), artifact: 'zipp_wasm_bg.wasm', sha256: sha256(core), sumsSha256: sha256(sums), notices: { file: 'NOTICES.txt', sha256: sha256(notices) } }));
    fs.writeFileSync(path.join(enginesDir, 'zipp-php.wasm'), php);
    fs.writeFileSync(path.join(enginesDir, 'zipp-python-base.wasm'), core);
    fs.writeFileSync(path.join(enginesDir, 'xdb-wasm.wasm'), xdb);
    fs.writeFileSync(path.join(enginesDir, 'xdb-wasm.glue.js'), 'glue');
    const xdbSourceFile = path.join(dir, 'xdb-source.json');
    const pin = { release: 'v0.1.8', version: '0.1.8', sumsSha256: digest('d') };
    const source = xdbSource({ pin, sums: readSums(`${sha256(xdb)}  xdb-0.1.8-wasm.wasm\n${sha256('glue')}  xdb-0.1.8-wasm.js`), wasm: xdb, releaseGlue: 'glue', glue: 'glue' });
    fs.writeFileSync(xdbSourceFile, JSON.stringify(source));
    const read = () => readEngines({ tag: 'v0.0.68', wasmDir, enginesDir, xdbSourceFile });
    const made = read();
    assert.deepEqual(made.zipp.files, { 'zipp_wasm_bg.wasm': sha256(core), 'zipp-php.wasm': sha256(php), 'zipp-python-base.wasm': sha256(core) });
    assert.deepEqual(made.xdb, { release: 'v0.1.8', sumsSha256: digest('d'), files: { 'xdb-wasm.wasm': sha256(xdb) } });
    assert.equal(checkRecord(made, 'v0.0.68'), null, 'the next release can read it');

    // The site carries them under whatever names the build gave them.
    fs.writeFileSync(path.join(site, 'zipp_wasm_bg-1a2b.wasm'), core);
    assert.deepEqual(siteEngineProblems(site, made).problems, ['the site carries no XDB']);
    fs.writeFileSync(path.join(site, 'shared/engines/xdb-wasm.wasm'), xdb);
    fs.writeFileSync(path.join(site, 'kernels.wasm'), moduleExporting(['relu'], ''));
    assert.deepEqual(siteEngineProblems(site, made), { found: { zipp: 1, xdb: 1 }, problems: [] });
    fs.writeFileSync(path.join(site, 'shared/engines/old.wasm'), moduleExporting(XDB_ENGINE_EXPORTS, 'older'));
    assert.deepEqual(siteEngineProblems(site, made).problems, ['shared/engines/old.wasm is XDB, and not a file of v0.1.8']);

    fs.writeFileSync(path.join(enginesDir, 'zipp-php.wasm'), core);
    assert.throws(read, /the staged zipp-php\.wasm is not zipp-0\.0\.57-javascript-php\.wasm of ZIPP v0\.0\.57/);
    fs.writeFileSync(path.join(enginesDir, 'zipp-php.wasm'), php);
    fs.writeFileSync(xdbSourceFile, JSON.stringify({ ...source, build: 'local' }));
    assert.throws(read, /a release ships only a verified XDB release/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
