// Run after build:packages: node --test apps/softn-game/scripts/check-skybound-sources.mjs
// Reads editable projects, uses only loopback servers and never approves an upload.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { unzipSync } from 'fflate';
import { createServer } from 'vite';
import { skip, startServer } from '../../softn-api/test/helpers/harness.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const skybound = new URL('../../../examples/game-studio/skybound/projects/', import.meta.url);
const load = async name => JSON.parse(await readFile(new URL(name + '.game.json', skybound), 'utf8'));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
let files, bytes, reference, child, title;

// Split the author's actual guest scripts and backend into virtual files. Only
// the ordinary Studio exporter may generate the embedded Bellspire archive.
function sources(home, bellspire) {
  const files = new Map([['backend/main.ts', home.backend.code], ['backend/schema.sql', home.backend.schema]]);
  delete home.backend;
  delete home.levels;
  const models = new Map();
  for (const [project, dir] of [[home, ''], [bellspire, 'levels/bellspire/']]) {
    files.set(dir + 'game.' + project.language, project.code);
    delete project.code;
    for (const node of [...project.nodes, ...project.prefabs.flatMap(p => p.nodes)]) {
      if (!node.model) continue;
      const {source} = node.model;
      if (!models.has(source)) {
        const path = 'assets/model' + models.size + '.gltf';
        models.set(source, path);
        files.set(path, source);
      }
      node.model.source = models.get(source);
    }
    files.set(dir + 'scene.game.json', JSON.stringify(project));
  }
  return files;
}

before(async () => {
  const server = await createServer({root, server:{middlewareMode:true, watch:null, hmr:false},
    optimizeDeps:{noDiscovery:true, include:[]}, appType:'custom'});
  try {
    const {compileCampaign} = await server.ssrLoadModule('/src/agentCampaign.ts');
    const {checkedFiles} = await server.ssrLoadModule('/src/studioFiles.ts');
    const {bundleGame, embeddedLevel} = await server.ssrLoadModule('/src/bundle.ts');
    const home = await load('Driftwood');
    const bellspire = await load('Bellspire');
    title = home.name;
    child = bundleGame(bellspire);
    reference = bundleGame({...home, levels:[embeddedLevel('bellspire', child)]});
    files = checkedFiles(sources(home, bellspire));
    bytes = bundleGame(compileCampaign(files));
  } finally {
    await server.close();
  }
});

test('real campaign and Bellspire match ordinary Studio exports byte for byte', t => {
  const linked = unzipSync(bytes)['levels/bellspire.softn'];
  assert.equal(digest(bytes), digest(reference));
  assert.equal(digest(linked), digest(child));
  const total = [...files.values()].reduce((sum, source) => sum + Buffer.byteLength(source), 0);
  t.diagnostic(files.size + ' sources (' + total + ' bytes)');
  t.diagnostic('Skybound ' + bytes.length + ' bytes ' + digest(bytes));
  t.diagnostic('Bellspire ' + linked.length + ' bytes ' + digest(linked));
});

test('private checkpoints round-trip every source and a separate grant stages the compiled game', skip, async t => {
  const password = randomBytes(24).toString('hex');
  const server = await startServer({env:{SOFTN_AGENT_PASSWORD:password}});
  t.after(() => server.stop());
  async function post(action, body, headers = {}) {
    const result = await server.api('POST', '/api/admin/agent/' + action, {body, headers:{Origin:server.base, ...headers}});
    assert.equal(result.status, 200, action + ' failed with HTTP ' + result.status);
    return result.json;
  }
  const owner = {'X-SoftN-Owner':(await post('login', {password})).token};
  async function pair(purpose, options) {
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const {id, code} = await post('pair', {challenge, purpose, ...(purpose === 'checkpoint' && {mode:'studio-game'})});
    await post('grant', {id, code, purpose, ...options}, owner);
    return {'X-SoftN-Session':(await post('claim', {id, verifier})).token};
  }
  const privateGrant = await pair('checkpoint', {mode:'studio-game', projectName:'Skybound'});
  const saved = await post('checkpoint', {op:'save', base:'', label:'Source', files:Object.fromEntries(files)}, privateGrant);
  const restored = await post('checkpoint', {op:'restore', id:saved.saved}, privateGrant);
  assert.equal(Object.keys(restored.files).length, files.size);
  for (const [path, source] of files) assert.ok(restored.files[path] === source, path);
  const review = await pair('studio-game', {scopes:['create','publish'], apps:[], minutes:15, autonomous:false});
  const data = new FormData();
  for (const [key, value] of Object.entries({name:title, slug:'skybound', author:'SoftN', description:'Local staging check.'}))
    data.append(key, value);
  data.append('bundle', new Blob([bytes]), 'Skybound.softn');
  const response = await post('studio', data, review);
  assert.equal(response.sha256, digest(bytes));
});

test('GPU-disabled Studio runs the original Skybound intro, Sinder and player movement', async t => {
  const server = await createServer({root, server:{host:'127.0.0.1', port:0, strictPort:false, hmr:false, watch:null}});
  t.after(() => server.close());
  await server.listen();
  const url = server.resolvedUrls.local[0];
  const origin = new URL(url).origin;
  const browser = await chromium.launch({args:['--disable-gpu', '--disable-3d-apis', '--disable-software-rasterizer',
    '--disable-webgl', '--disable-webgl2', '--use-gl=disabled', '--disable-features=WebGPU']});
  t.after(() => browser.close());
  t.diagnostic('Chromium ' + browser.version());
  const page = await browser.newPage({serviceWorkers:'block'});
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(url);
  const click = name => page.getByRole('button', {name, exact:true}).click();
  await click('Project menu');
  const chosen = page.waitForEvent('filechooser');
  await click('Open project');
  await (await chosen).setFiles({name:'Skybound.softn', mimeType:'application/octet-stream', buffer:Buffer.from(bytes)});
  await page.getByText(title, {exact:true}).first().waitFor();
  await click('Project menu');
  await click('Agent simulation');
  const dialog = page.getByRole('dialog', {name:'Agent simulation'});
  const read = async () => JSON.parse(await dialog.locator('pre').innerText());
  await click('Start isolated simulation');
  assert.equal((await read()).publicState.activity, 'intro');
  await click('Interact with skip');
  await click('Interact with sinder');
  await dialog.locator('pre').filter({hasText:/"hints": 1/}).waitFor();
  const start = await read();
  await click('Advance');
  await dialog.locator('pre').filter({hasText:/"tick": 60/}).waitFor();
  const moved = await read();
  assert.equal(moved.publicState.activity, 'walk');
  assert.ok(moved.player.position[2] < start.player.position[2]);
  await click('Stop simulation');
});
