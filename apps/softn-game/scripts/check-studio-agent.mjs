// Run with node --test apps/softn-game/scripts/check-studio-agent.mjs.
// The two browser profiles share a disposable PHP directory, never a live site.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { createServer } from 'vite';
import { skip, startServer } from '../../softn-api/test/helpers/harness.mjs';
import { keepShadowRoots, textIn } from '../../../e2e/helpers/container.ts';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const names = page => page.evaluate(async () => (await document.modelContext.getTools()).map(t => t.name).sort());
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

async function download(page, name) {
  const pending = page.waitForEvent('download');
  await button(page, name).click();
  const stream = await (await pending).createReadStream();
  return Buffer.concat(await stream.toArray());
}

async function serve(t, path, proxy) {
  const server = await createServer({
    root: fileURLToPath(new URL(path, import.meta.url)),
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null, proxy },
  });
  t.after(() => server.close());
  await server.listen();
  return new URL(server.resolvedUrls.local[0]).origin;
}

async function openStudio(t, base, { webmcp = true, rendered = false } = {}) {
  const graphics = rendered ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [
    '--disable-gpu', '--disable-3d-apis', '--disable-software-rasterizer', '--use-gl=disabled',
    '--disable-webgl', '--disable-webgl2', '--disable-features=WebGPU',
  ];
  const browser = await chromium.launch({ args: [
    ...graphics,
    (webmcp ? '--enable-' : '--disable-') + 'blink-features=WebMCP,WebMCPTesting',
  ] });
  t.after(() => browser.close());
  t.diagnostic('Chromium ' + browser.version() + (rendered ? ' SwiftShader' : ' without GPU') +
    (webmcp ? ' · native WebMCP' : ' · manual fallback'));
  const errors = [];
  async function open(path, width) {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    // Only the rendered test inspects the ordinary player's score and HUD.
    if (rendered) await keepShadowRoots(page);
    page.setDefaultTimeout(20_000);
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route =>
      new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    await page.goto(base + path);
    return page;
  }
  const agent = await open('/game/?agent=1', webmcp ? 1280 : 390);
  await button(agent, 'Enable Studio agent').waitFor();
  if (webmcp) assert.deepEqual(await names(agent), []);
  if (!rendered) assert.equal(await agent.evaluate(() => !!document.createElement('canvas').getContext('webgl2')), false);
  const call = (operation, args = {}) => agent.evaluate(async ([op, params]) => {
    const api = document.modelContext;
    const tool = (await api.getTools()).find(item => item.name === 'softn_' + op);
    if (!tool) throw new Error('Missing WebMCP tool ' + op);
    const result = await api.executeTool(tool, JSON.stringify(params));
    return typeof result === 'string' ? JSON.parse(result) : result;
  }, [operation, args]);
  return { open, agent, errors, call };
}

test('the manual tools on a phone viewport can test, save and open a game without WebMCP', async t => {
  const { agent, errors } = await openStudio(t, await serve(t, '../'), { webmcp: false });
  await button(agent, 'Enable Studio agent').click();
  await agent.getByText(/WebMCP unavailable/).waitFor();
  await agent.getByText('Run tools manually').click();
  const dialog = agent.getByRole('dialog', { name: 'Studio agent' });
  const run = async op => {
    await dialog.getByRole('combobox', { name: 'Tool' }).selectOption('softn_' + op);
    await button(dialog, 'Run tool').click();
    return JSON.parse(await dialog.locator('pre[aria-live]').innerText());
  };
  const draft = await run('studio_design');
  assert.equal(draft.phase, 'designed');
  assert.equal((await run('studio_test')).phase, 'playing');
  assert.equal((await run('advance')).state.terminal, true);
  await dialog.getByText('Playtest completed').waitFor();
  assert.equal(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth), true);
  assert.equal(await dialog.getByRole('img', { name: 'Cover for ' + draft.name }).evaluate(image => image.naturalWidth), 640);
  assert.equal(hash(await download(agent, 'Download game')), draft.sha256);
  assert.equal(JSON.parse(await download(agent, 'Save project')).name, draft.name);
  const replace = button(agent, 'Replace editor scene with draft');
  assert.equal(await replace.count(), 0);
  await button(agent, 'Stop agent').click();
  await replace.click();
  await agent.getByText(draft.name, { exact: true }).first().waitFor();
  assert.deepEqual(errors, []);
});

const cove = {
  name: 'Cove', pickups: [{ id: 'pearl', x: 0, z: -3 }], unlockFinal: true,
  hazards: [{ id: 'lava', x: 1.7, z: 0, width: 0.35, depth: 2 }],
  quests: [{ id: 'guide', x: 1, z: 0, message: 'Go north.' }],
};

test('an agent-designed quest can also be won in ordinary rendered Play with E and W', async t => {
  const { agent, errors, call } = await openStudio(t, await serve(t, '../'), { rendered: true });
  await button(agent, 'Enable Studio agent').click();
  await expect.poll(() => names(agent)).toContain('softn_studio_design');
  const draft = await call('studio_design', { design: cove, expectedRevision: 0, requestId: 'draft' });
  assert.equal(draft.phase, 'designed');
  assert.equal(hash(await download(agent, 'Download game')), draft.sha256);
  await button(agent, 'Stop agent').click();
  await button(agent, 'Replace editor scene with draft').click();
  assert.deepEqual(await names(agent), []);
  await agent.getByTitle('Play game', { exact: true }).click();
  const message = expected => expect.poll(() => textIn(agent, '#message'), { timeout: 30_000 }).toContain(expected);
  await message('E to use');
  await agent.keyboard.press('e');
  await message('Final pickup unlocked!');
  await agent.keyboard.down('w');
  try { await message('All collected!'); }
  finally { await agent.keyboard.up('w'); }
  assert.match(await textIn(agent, '#score'), /1\s*\/\s*1/);
  await agent.getByTitle('Stop (Ctrl+Enter)', { exact: true }).click();
  assert.deepEqual(errors, []);
});

test('local authoring keeps the open project private and exposes no directory tools', async t => {
  const { agent, errors, call } = await openStudio(t, await serve(t, '../'));
  const editor = () => agent.evaluate(() => localStorage.getItem('softn.game.project.v1'));
  await expect.poll(editor).not.toBeNull();
  const original = await editor();
  assert.equal(await agent.getByLabel('Allow requests for owner review').isChecked(), false);
  await button(agent, 'Enable Studio agent').click();
  await expect.poll(() => names(agent)).toContain('softn_studio_status');
  assert.deepEqual(await names(agent), ['softn_studio_design', 'softn_studio_status', 'softn_studio_test']);
  const design = cove;
  const draft = await call('studio_design', { design, expectedRevision: 0, requestId: 'draft' });
  assert.equal(draft.revision, 1);
  const conflict = await call('studio_design', { design: { ...design, name: 'Other' }, expectedRevision: 0, requestId: 'draft' });
  assert.equal(conflict.code, 'ID_CONFLICT');
  assert.deepEqual((await call('studio_status')).design, design);
  assert.equal((await call('studio_test', { expectedRevision: 1, requestId: 'test' })).phase, 'playing');
  const before = await call('observe');
  assert.equal(before.state.publicState.lockedPickup, 'pearl');
  const collision = await call('advance', {
    requestId: 'hit', expectedRevision: before.revision, mount: before.mount, ticks: 60, inputs: ['right'],
  });
  assert.equal(collision.state.publicState.lastHazard, 'lava');
  assert.ok(collision.state.runId > before.state.runId);
  const quest = await call('perform', {
    requestId: 'greet', expectedRevision: collision.revision, mount: collision.mount,
    action: 'game.interact', args: { target: 'guide' },
  });
  assert.deepEqual(quest.state.objectives, ['guide']);
  assert.equal(quest.state.publicState.lockedPickup, null);
  const win = await call('advance', {
    requestId: 'finish', expectedRevision: quest.revision, mount: quest.mount, ticks: 90, inputs: ['forward'],
  });
  assert.equal(win.state.terminal, true);
  assert.equal(win.state.score, 1);
  const reset = await call('reset', { requestId: 'restart', expectedRevision: win.revision, mount: win.mount, seed: 42 });
  assert.deepEqual(reset.state.objectives, []);
  await button(agent, 'Close dialog').click();
  assert.deepEqual(await names(agent), []);
  assert.equal(await editor(), original);
  assert.deepEqual(errors, []);
});

test('a Studio agent repairs and wins a game before submitting the tested build for separate owner approval', skip, async t => {
  const password = randomBytes(24).toString('hex');
  const directory = await startServer({ env: { SOFTN_AGENT_PASSWORD: password } });
  t.after(() => directory.stop());
  // Mirror npm run dev. Preserve the public Host for PHP's origin checks.
  const base = await serve(t, '../../softn-site/', {
    '/game/': { target: await serve(t, '../'), changeOrigin: true },
    '/api': { target: directory.base, changeOrigin: false },
  });
  const { agent, open, errors, call } = await openStudio(t, base);
  const owner = await open('/agent', 390);
  await owner.getByLabel('Owner password').fill(password);
  await button(owner, 'Sign in').click();
  await owner.getByLabel('Pairing code').waitFor();
  assert.deepEqual(await names(owner), []);
  const adminRequests = [];
  agent.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/api/admin/')) adminRequests.push(path);
  });
  await agent.getByLabel('Allow requests for owner review').check();
  await button(agent, 'Enable Studio agent').click();
  await expect.poll(() => names(agent)).toContain('softn_studio_status');
  const tools = await names(agent);
  assert.ok(tools.every(name => name.startsWith('softn_studio_')));
  const status = () => call('studio_status');
  const write = (op, requestId, expectedRevision, data = {}) =>
    call('studio_' + op, { requestId, expectedRevision, ...data });
  const play = async requestId => {
    const before = await call('observe');
    assert.equal(before.ok, true, before.code);
    assert.equal(before.tick, 0);
    const args = { requestId, mount: before.mount, expectedRevision: before.revision, ticks: 90, inputs: ['forward'] };
    const moved = await call('advance', args);
    assert.equal(moved.ok, true);
    assert.deepEqual((await call('advance', args)).state, moved.state);
    assert.deepEqual((await call('observe')).state, moved.state);
    return {args, moved};
  };
  const design = { name: 'Lantern Trail', pickups: [{ id: 'star', x: 0, z: -3 }] };
  const blocked = { ...design, blocks: [{ id: 'wall', x: 0, z: -1.5, width: 4, height: 2, depth: 0.5 }] };
  assert.equal((await status()).revision, 0);
  assert.equal((await write('design', 'build', 0, { design: blocked })).revision, 1);
  assert.equal((await write('design', 'build', 0, { design: blocked })).replayed, true);
  assert.equal((await write('test', 'try', 1)).phase, 'playing');
  assert.equal((await write('pair', 'try', 1)).code, 'ID_CONFLICT');
  const {moved: {state:failed}} = await play('blocked');
  assert.equal(failed.terminal, false);
  assert.equal(failed.tick, 90);
  assert.ok(failed.player.position[2] > -1.5, 'the wall must block movement toward the star');
  assert.equal((await write('pair', 'premature', 1)).code, 'PLAYTEST_REQUIRED');
  assert.equal((await write('design', 'fix', 1, { design })).revision, 2);
  assert.deepEqual(await names(agent), tools, 'changing the draft must end the old simulation');
  assert.equal((await write('test', 'stale', 1)).code, 'STALE_REVISION');
  assert.equal((await write('test', 'retest', 2)).phase, 'playing');
  const tested = (await call('describe')).digest;
  assert.match(tested, /^[a-f0-9]{64}$/);
  const {args, moved} = await play('collect');
  const won = moved.state;
  assert.equal(won.terminal, true);
  assert.equal(won.score, 1);
  assert.deepEqual(won.inventory, ['star']);
  // Retrying a winning move after a reset must not qualify this run.
  const fresh = await call('reset', {requestId:'clear', mount:moved.mount, expectedRevision:moved.revision});
  assert.equal(fresh.tick, 0, fresh.code);
  const replay = await call('advance', args);
  assert.equal(replay.state.terminal, true);
  assert.equal((await write('pair', 'stale-win', 2)).code, 'PLAYTEST_REQUIRED');
  const finish = await call('advance', {...args, requestId:'finish', expectedRevision:fresh.revision});
  assert.equal(finish.state.terminal, true);
  assert.deepEqual(adminRequests, [], 'authoring and testing should be local');
  t.diagnostic('Blocked at z=' + failed.player.position[2] + ', repaired game won at tick ' + won.tick);

  const { pairing } = await write('pair', 'pair', 2);
  assert.match(pairing.code, /^[A-F0-9]{8}$/);
  await owner.getByLabel('Pairing code').fill(pairing.code.toLowerCase());
  await button(owner, 'Refresh').click();
  await owner.getByText(pairing.id, { exact: true }).waitFor();
  assert.equal(await owner.getByLabel('All apps', { exact: true }).count(), 0);
  assert.equal(await owner.getByLabel(/Allow changes without further review/).count(), 0);
  assert.equal(await button(owner, 'Grant access').isDisabled(), true);
  await owner.getByLabel(/I checked this client/).check();
  await button(owner, 'Grant access').click();
  await expect.poll(async () => (await status()).phase, { timeout: 15_000 }).toBe('paired');
  assert.equal((await names(agent)).includes('softn_publish_version'), false);
  const slug = 'lantern-trail';
  const listing = () => directory.api('GET', '/api/apps/' + slug);
  const proposal = await write('submit', 'submit', 2, { slug, author: 'Studio Test', description: 'Reach the star.' });
  assert.equal(proposal.phase, 'pending_approval');
  assert.equal(proposal.sha256, tested);
  const { digest } = proposal;
  assert.match(digest, /^[a-f0-9]{64}$/);
  const early = await write('confirm', 'early', 2, { digest });
  assert.equal(early.phase, 'pending_approval');
  assert.equal((await write('design', 'swap', 2, { design: blocked })).code, 'REVIEW_LOCKED');
  assert.equal((await listing()).status, 404);

  await button(owner, 'Refresh').click();
  await owner.locator('.ea-review summary').click();
  assert.equal(await owner.locator('.ea-review code').textContent(), digest);
  const archive = await download(owner, 'Download exact draft');
  assert.equal(hash(archive), tested);
  const files = unzipSync(archive);
  const scene = JSON.parse(strFromU8(files['scene.json']));
  assert.equal(scene.name, design.name);
  assert.ok(scene.nodes.some(node => node.id === 'star'));
  assert.equal(scene.nodes.some(node => node.id === 'wall'), false);
  const manifest = JSON.parse(strFromU8(files['manifest.json']));
  assert.equal(manifest.agent.mode, 'headless');
  assert.equal(manifest.thumbnail, 'cover.jpg');
  assert.equal(await button(owner, 'Approve this change').isDisabled(), true);
  await owner.getByLabel(/I reviewed this exact change/).check();
  await button(owner, 'Approve this change').click();
  await owner.getByText(/Change approved/).waitFor();
  assert.equal((await status()).phase, 'approved');
  assert.equal((await listing()).status, 404, 'approval alone must not publish the game');
  const invalid = await write('confirm', 'wrong-digest', 2, { digest: '0'.repeat(64) });
  assert.equal(invalid.code, 'NO_MATCHING_PROPOSAL');
  const receipt = await write('confirm', 'publish', 2, { digest });
  assert.equal(receipt.phase, 'published');
  assert.doesNotMatch(JSON.stringify(receipt), /editKey|token/i);
  const { app } = (await listing()).json;
  assert.equal(app.version, 1);
  assert.equal(app.category, 'games');
  assert.equal(app.author, 'Studio Test');
  assert.equal(app.thumbnailKind, 'image');
  const picture = await fetch(directory.base + '/api/apps/' + slug + '/thumbnail');
  assert.equal(hash(Buffer.from(await picture.arrayBuffer())), hash(files[manifest.thumbnail]));
  const live = await fetch(directory.base + '/api/apps/' + slug + '/bundle.softn');
  assert.equal(live.status, 200);
  assert.equal(hash(Buffer.from(await live.arrayBuffer())), tested);
  t.diagnostic('Tested, reviewed and published locally with SHA-256 ' + tested);
  await button(agent, 'Stop agent').click();
  assert.deepEqual(await names(agent), []);
  await owner.getByText('Ended sessions (1)').waitFor();
  assert.deepEqual(errors, []);
});
