/**
 * Opt-in, offline check for SoftN contributors with sibling mqvb.com and
 * zipp-flash checkouts (including the built web/pkg-decompiler).
 * Run node scripts/checks/zipp-authoring-smoke.mjs [staged-extensions-dir]
 * after building @softn/container and staging the signed .NET and Flash packs.
 * All generated projects and bundles stay in memory.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { unzipSync } from 'fflate';
import { exportExtensionSoftnBundle } from '@softn/container/runtimes';
import { checkStagedExtensions, DEFAULT_OUT_DIR, sha256Hex } from '../../packages/@softn/container/scripts/sync-extension-assets.mjs';
import { repoRoot } from '../lib/paths.mjs';

const staged = path.resolve(process.argv[2] ?? DEFAULT_OUT_DIR);
const checked = checkStagedExtensions(staged);
assert.ok(checked.ok, checked.errors.join('\n'));
assert.equal(checked.mode, 'extended', 'Stage the signed packs with npm run sync:extensions first');
const { runtimes } = JSON.parse(readFileSync(path.join(staged, 'catalogue.json'), 'utf8'));

async function loadWasm(stem) {
  const lib = await import(pathToFileURL(stem + '.js').href);
  lib.initSync({ module: readFileSync(stem + '_bg.wasm') });
  return lib;
}

async function player(id) {
  const pack = runtimes[id];
  assert.ok(pack?.signed && pack.runtimeId === id, `Missing signed pack for ${id}`);
  const root = path.join(staged, pack.basePath);
  const lib = await loadWasm(path.join(root, 'pkg', id.replace('-', '_') + '_wasm'));
  if (id === 'zipp-flash' || id === 'zipp-android') {
    const manifest = JSON.parse(readFileSync(path.join(root, 'runtime-manifest.json'), 'utf8'));
    const reported = lib.version();
    const vm = /-zipp-(\d+\.\d+\.\d+)(?:-|$)/.exec(reported)?.[1];
    assert.ok(vm, `${id} failed to report its VM in ${reported}`);
    assert.equal('v' + vm, manifest.internalEngines.zippVm, `${id} VM differs from signed manifest`);
    console.log(`PASS ${id} ${pack.version} embeds ZIPP v${vm}`);
  }
  return lib;
}

if (runtimes['zipp-android']) await player('zipp-android');

// Run only the bytes read back from the .softn. Both the application and
// its source must survive the round trip, with no runtime bundled alongside.
async function roundTrip(id, format, fileName, bytes, sourceName, source) {
  const dependency = 'source/' + sourceName;
  const bundle = await exportExtensionSoftnBundle({
    name: fileName, fileName, bytes, dependencies: { [dependency]: source },
  });
  const files = unzipSync(bundle.bytes);
  const entry = 'app/' + fileName;
  const runtime = JSON.parse(new TextDecoder().decode(files['manifest.json'])).applicationRuntime;
  assert.deepEqual(runtime, { id, adapterApiVersion: 1, format, entry });
  assert.deepEqual(Object.keys(files).sort(), [entry, 'app/' + dependency, 'manifest.json', 'permission.json'].sort());
  assert.deepEqual(files['app/' + dependency], new Uint8Array(source));
  assert.deepEqual(files[entry], new Uint8Array(bytes));
  return files[entry];
}

// MQVB ships Roslyn output paired with the original compiler requests. The
// requests contain the source files, not a serialised MQVB designer project.
const fixtures = path.resolve(repoRoot, '../mqvb.com/tests/fixtures');
const { artifacts } = JSON.parse(readFileSync(path.join(fixtures, 'golden/manifest.json'), 'utf8'));
const dotnet = await player('zipp-dotnet');
for (const language of ['csharp', 'vb']) {
  const { fileName, requestFile, sha256 } = artifacts['two-form-counter-' + language];
  const source = readFileSync(path.join(fixtures, requestFile));
  const exe = readFileSync(path.join(fixtures, 'golden', fileName));
  assert.equal(sha256Hex(exe), sha256);
  const bytes = await roundTrip('zipp-dotnet', 'pe-managed', fileName, exe, requestFile, source);
  dotnet.loadApp(fileName, bytes, '{}', '');
  try {
    const count = result => JSON.parse(result).ui.controls.find(c => c.name === 'lblCount').text;
    assert.equal(count(dotnet.startApp(5_000_000)), '0');
    const click = JSON.stringify({ type: 'Click', control_name: 'btnIncrement' });
    assert.equal(count(dotnet.dispatchEvent(click, 5_000_000)), '1');
    console.log(`PASS MQVB ${fileName} on .NET ${runtimes['zipp-dotnet'].version}`);
  } finally {
    dotnet.stopApp();
  }
}

const compiler = await loadWasm(path.resolve(repoRoot, '../zipp-flash/web/pkg-decompiler/zipp_flash_decompiler_wasm'));
const flash = await player('zipp-flash');
for (const asVersion of [2, 3]) {
  const frame = {
    id: 'frame', startFrame: 0, duration: 1, label: '', tween: 'none', ease: 0, rotateDir: 'auto', rotateTimes: 0,
    script: 'trace("Hello SoftN");', soundId: '', soundSync: 'event', soundLoops: 1, elements: [],
  };
  const layer = {
    id: 'actions', name: 'Actions', kind: 'normal', visible: true, locked: false,
    outline: false, outlineColor: '#000000', keyframes: [frame],
  };
  const project = JSON.stringify({
    version: 1, name: 'SoftN', asVersion, width: 320, height: 200, fps: 24, bgColor: '#ffffff',
    swfVersion: 10, compression: 'fws', documentClass: '', library: [],
    scenes: [{ id: 'scene', name: 'Start', frameCount: 1, layers: [layer] }],
  });
  const swf = compiler.compileAuthoringProject(project);
  const movie = await roundTrip('zipp-flash', 'swf', 'movie.swf', swf, 'movie.zfla', new TextEncoder().encode(project));
  const vm = new flash.ZippFlashEngine();
  try {
    assert.equal(JSON.parse(vm.loadSwf(movie)).vmType, asVersion === 2 ? 'AVM1' : 'AVM2');
    vm.tickOnce();
    assert.ok(JSON.parse(vm.takeTracesJson()).includes('Hello SoftN'));
    console.log(`PASS VZFD ActionScript ${asVersion} on Flash ${runtimes['zipp-flash'].version}`);
  } finally {
    vm.free();
  }
}
