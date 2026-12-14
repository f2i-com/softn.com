import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { editorAssetsPlugin, selectEditorPacks, stageEditorAssets } from './editor-assets.mjs';

const extended = { SOFTN_EXTENSIONS_PROFILE: 'extended' };

function temporaryWorkspace(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'softn-editors-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('editor selection respects the build profile and requires local authoring tools', t => {
  const dir = temporaryWorkspace(t);
  const root = path.join(dir, 'site');
  assert.deepEqual(selectEditorPacks(extended, root), []);
  assert.throws(() => selectEditorPacks({ ...extended, SOFTN_EDITOR_PACKS: 'mqvb' }, root), /missing/);
  assert.throws(() => selectEditorPacks({ ...extended, SOFTN_EDITOR_PACKS: 'other' }, root), /SOFTN_EDITOR_PACKS/);
  for (const rel of [
    'scripts/build-softn-editor.mjs', 'ide/node_modules/vite/bin/vite.js',
    'web/pkg/zipp_flash_wasm_bg.wasm', 'web/pkg-decompiler/zipp_flash_decompiler_wasm_bg.wasm',
  ]) {
    const file = path.join(dir, 'zipp-flash', rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '');
  }
  assert.deepEqual(selectEditorPacks(extended, root), ['flash']);
  assert.deepEqual(selectEditorPacks({ ...extended, SOFTN_EDITOR_PACKS: 'none' }, root), []);
  assert.deepEqual(selectEditorPacks({ SOFTN_EXTENSIONS_PROFILE: 'core', SOFTN_EDITOR_PACKS: 'flash' }, root), []);
  assert.deepEqual(selectEditorPacks({ ...extended, SOFTN_EDITOR_PACKS: 'flash,flash' }, root), ['flash']);
});

test('core builds expose an empty catalogue and staging never empties an existing tree', t => {
  const outDir = path.join(temporaryWorkspace(t), 'editors');
  const options = { outDir, env: { SOFTN_WITH_EXTENSIONS: '0' } };
  stageEditorAssets(options);
  assert.deepEqual(fs.readdirSync(outDir), ['catalogue.json']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(outDir, 'catalogue.json'), 'utf8')), { version: 1, editors: [] });
  assert.throws(() => stageEditorAssets(options), { code: 'EEXIST' });
});

test('dev serves built frames and compiler binaries unchanged under /editors/', async t => {
  const dir = temporaryWorkspace(t);
  fs.mkdirSync(path.join(dir, 'flash'));
  fs.writeFileSync(path.join(dir, 'flash/index.html'), 'editor');
  fs.writeFileSync(path.join(dir, 'flash/compiler.wasm'), Buffer.from([0, 1, 2, 3]));
  fs.writeFileSync(path.join(dir, 'sdk.js'), 'export {}');
  let handler;
  editorAssetsPlugin(dir).configureServer({ middlewares: { use(fn) { handler = fn; } } });
  const server = http.createServer((req, res) => handler(req, res, () => res.end('site')));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port;
  const page = await fetch(url + '/editors/flash/?softn=1');
  assert.equal(page.headers.get('cross-origin-embedder-policy'), 'credentialless');
  assert.equal(await page.text(), 'editor');
  const wasm = await fetch(url + '/editors/flash/compiler.wasm');
  assert.equal(wasm.headers.get('content-type'), 'application/wasm');
  assert.deepEqual([...new Uint8Array(await wasm.arrayBuffer())], [0, 1, 2, 3]);
  const sdk = await fetch(url + '/editors/sdk.js', { method: 'HEAD' });
  assert.match(sdk.headers.get('content-type'), /javascript/);
  assert.equal(await sdk.text(), '');
  assert.equal((await fetch(url + '/editors/unknown.js')).status, 404);
  assert.equal((await fetch(url + '/editors/%2e%2e%2fprivate')).status, 404);
  assert.equal((await fetch(url + '/editors/flash/', { method: 'POST' })).status, 405);
  assert.equal(await (await fetch(url + '/studio/')).text(), 'site');
});
