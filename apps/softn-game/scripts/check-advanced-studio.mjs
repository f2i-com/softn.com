// Run with node --test apps/softn-game/scripts/check-advanced-studio.mjs.
// Native WebMCP only. Owner actions use a separate browser profile on an
// ephemeral localhost site. All approvals and listings die with the PHP fixture.
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { createServer } from 'vite';
import { skip, startServer } from '../../softn-api/test/helpers/harness.mjs';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const names = page => page.evaluate(async () => (await document.modelContext.getTools()).map(t => t.name));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

async function serve(t, path, base = '/', proxy) {
  const server = await createServer({
    root: fileURLToPath(new URL(path, import.meta.url)), base,
    server: { host:'127.0.0.1', port:0, strictPort:false, hmr:false, watch:null, proxy },
  });
  t.after(() => server.close());
  await server.listen();
  return new URL(server.resolvedUrls.local[0]).origin;
}

async function site(t, {app, localOnly = false}) {
  const password = randomBytes(24).toString('hex');
  const directory = localOnly ? null : await startServer({ env:{ SOFTN_AGENT_PASSWORD:password } });
  if (directory) t.after(() => directory.stop());
  const path = app ? '/builder/' : '/game/';
  const studio = await serve(t, app ? '../../softn-builder/' : '../', path);
  const origin = localOnly ? studio : await serve(t, '../../softn-site/', '/', {
    [path]: {target:studio, changeOrigin:true},
    '/api': {target:directory.base, changeOrigin:false},
  });
  const browser = await chromium.launch({args:[
    '--disable-gpu', '--disable-3d-apis', '--disable-software-rasterizer', '--use-gl=disabled',
    '--disable-webgl', '--disable-webgl2', '--disable-features=WebGPU', '--enable-blink-features=WebMCP,WebMCPTesting',
  ]});
  t.after(() => browser.close());
  t.diagnostic('GPU-disabled Chromium ' + browser.version() + ' · native WebMCP');
  const errors = [];
  async function open(url, width) {
    const page = await browser.newPage({viewport:{width, height:900}});
    page.setDefaultTimeout(20_000);
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      const request = new URL(route.request().url());
      if (request.pathname === '/api/orders' || request.pathname === '/api/scores' ||
          (localOnly && request.pathname.startsWith('/api/admin/'))) {
        errors.push('Unexpected HTTP API request');
        return route.abort();
      }
      return request.origin === origin ? route.continue() : route.abort();
    });
    await page.goto(origin + url);
    return page;
  }
  const owner = localOnly ? null : await open('/agent', 390);
  if (owner) {
    await owner.getByLabel('Owner password').fill(password);
    await button(owner, 'Sign in').click();
    await owner.getByLabel('Pairing code').waitFor();
    assert.deepEqual(await names(owner), []);
  }

  async function enable({storage = false, review = false} = {}) {
    const page = await open(path + '?agent=1' + (app ? '' : '&mode=campaign'), 1280);
    const start = button(page, 'Enable Studio agent');
    await start.waitFor();
    assert.deepEqual(await names(page), []);
    assert.equal(await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2')), false);
    const code = page.getByLabel('Allow custom JavaScript, TypeScript and a temporary backend');
    const saves = page.getByLabel('Allow private project checkpoints');
    const submit = page.getByLabel('Allow requests for owner review');
    for (const grant of [code, saves, submit]) assert.equal(await grant.isChecked(), false);
    assert.equal(await start.isDisabled(), true);
    await code.check();
    if (storage) await saves.check();
    if (review) await submit.check();
    await start.click();
    await expect.poll(() => names(page)).toContain('softn_studio_status');
    const tools = await names(page);
    assert.equal(tools.includes('softn_studio_connect'), storage);
    assert.equal(tools.includes('softn_studio_pair'), review);
    assert.ok(tools.every(name => name.startsWith('softn_studio_')));
    let nextCall = 0;
    async function call(operation, args = {}, expectedError) {
      // Keep rapid automated CRUD sequences and level polling below 10 calls/s.
      if (Date.now() < nextCall) await pause(nextCall - Date.now());
      nextCall = Date.now() + 125;
      const result = await page.evaluate(async ([op, input]) => {
        const api = document.modelContext;
        const tool = (await api.getTools()).find(t => t.name === 'softn_' + op);
        if (!tool) throw Error('Missing WebMCP tool ' + op);
        const output = await api.executeTool(tool, JSON.stringify(input));
        return typeof output === 'string' ? JSON.parse(output) : output;
      }, [operation, args]);
      assert.equal(result.ok, !expectedError, operation + ' ' + (result.code ?? '') + ' ' + (result.message ?? ''));
      if (expectedError) assert.equal(result.code, expectedError);
      return result;
    }
    let revision = 0;
    const write = async (op, args = {}, expectedError) => {
      const input = {requestId:randomUUID(), expectedRevision:revision, ...args};
      const reply = await call('studio_' + op, input, expectedError);
      if (reply.ok) revision = reply.revision;
      return reply;
    };
    const act = (op, state, args = {}) =>
      call(op, {mount:state.mount, requestId:randomUUID(), expectedRevision:state.revision, ...args});
    const stop = async () => {
      await button(page, 'Stop agent').click();
      await expect.poll(() => names(page)).toEqual([]);
      assert.deepEqual(errors, []);
      await page.close();
    };
    return {page, call, write, act, stop, status:() => call('studio_status')};
  }
  return {directory, owner, enable};
}

async function checkRequest(owner, {id, code}) {
  assert.match(code, /^[A-F0-9]{8}$/);
  await owner.getByLabel('Pairing code').fill(code);
  await button(owner, 'Refresh').click();
  await owner.getByText(id, {exact:true}).waitFor();
  assert.equal(await owner.getByLabel('All apps', {exact:true}).count(), 0);
}

async function connect(owner, agent, projectId) {
  const {storage} = await agent.write('connect');
  await checkRequest(owner, storage.pairing);
  if (projectId) await owner.getByLabel('Private project').selectOption(projectId);
  else await owner.getByLabel('Project name').fill('Orders');
  const allow = button(owner, 'Allow project access');
  assert.equal(await allow.isDisabled(), true);
  await owner.getByLabel(/I checked the request ID and want to share/).check();
  await allow.click();
  await expect.poll(async () => (await agent.status()).storage.phase, {timeout:15_000}).toBe('paired');
}

async function review({owner, directory}, agent, slug, category) {
  const tested = (await agent.call('describe')).digest;
  const {pairing} = await agent.write('pair');
  assert.ok(!(await names(agent.page)).includes('softn_observe'), 'review must retire the sandbox');
  await checkRequest(owner, pairing);
  await owner.getByText(/can contain custom JavaScript or TypeScript/).waitFor();
  assert.equal(await button(owner, 'Grant access').isDisabled(), true);
  await owner.getByLabel(/I checked this client/).check();
  await button(owner, 'Grant access').click();
  await expect.poll(async () => (await agent.status()).phase, {timeout:15_000}).toBe('paired');
  const proposal = await agent.write('submit', {
    slug, author:'Studio Test', description:'A local Studio test.', ...(category && {category}),
  });
  assert.equal(proposal.phase, 'pending_approval');
  assert.equal(proposal.sha256, tested);
  const {digest} = proposal;
  const listing = () => directory.api('GET', '/api/apps/' + slug);
  const early = await agent.write('confirm', {digest});
  assert.equal(early.phase, 'pending_approval');
  assert.equal((await listing()).status, 404);
  await button(owner, 'Refresh').click();
  await owner.locator('.ea-review summary').click();
  await owner.getByText(/Untrusted custom code/).waitFor();
  await owner.getByText(/Untrusted local typescript backend/i).waitFor();
  assert.equal(await owner.locator('.ea-review code').textContent(), digest);
  const pending = owner.waitForEvent('download');
  await button(owner, 'Download exact draft').click();
  const stream = await (await pending).createReadStream();
  const archive = Buffer.concat(await stream.toArray());
  assert.equal(hash(archive), tested);
  const files = unzipSync(archive);
  const manifest = JSON.parse(strFromU8(files['manifest.json']));
  assert.equal(manifest.agent.backend, 'temporary');
  assert.equal(manifest.backend.runtime, 'typescript');
  if (category) {
    assert.match(strFromU8(files['backend/schema.sql']), /Service the elevator/);
    assert.match(strFromU8(files['backend/index.ts']), /function workTitle/);
    assert.equal(files['backend/src/title.ts'], undefined);
    assert.equal(files['STUDIO.md'], undefined, 'handoff notes must remain private');
  } else assert.ok(files['levels/summit.softn']);
  assert.equal(await button(owner, 'Approve this change').isDisabled(), true);
  await owner.getByLabel(/I reviewed this exact change/).check();
  await button(owner, 'Approve this change').click();
  await owner.getByText(/Change approved/).waitFor();
  assert.equal((await listing()).status, 404);
  assert.equal((await agent.write('confirm', {digest})).phase, 'published');
  assert.equal((await listing()).json.app.category, category || 'games');
  const live = await fetch(directory.base + '/api/apps/' + slug + '/bundle.softn');
  assert.equal(live.status, 200);
  assert.equal(hash(Buffer.from(await live.arrayBuffer())), tested);
}

test('Builder edits a business app, restores source in a fresh profile and submits only the tested archive', skip, async t => {
  const env = await site(t, {app:true});
  const first = await env.enable({storage:true});
  await first.write('create', {name:'Work orders', template:'starter'});
  const draft = await first.status();
  assert.ok(draft.files.some(f => f.path === 'orders.ts' && f.length > 0));
  const path = 'backend/schema.sql';
  const read = agent => agent.call('studio_read', {path, offset:0});
  const find = 'Inspect the delivery van';
  const text = 'Service the elevator';
  const note = 'Handoff for the next session. Check the order titles.';
  assert.ok((await read(first)).text.includes(find));
  await first.write('edit', {changes:[
    {mode:'write', path:'STUDIO.md', text:note},
    {mode:'replace', path, find, text},
    {mode:'write', path:'backend/src/title.ts', text:"function workTitle(value:string) { return value.trim().replace(/\\s+/g, ' '); }"},
    {mode:'replace', path:'backend/index.ts', find:'data.title.trim()', text:'workTitle(data.title)'},
  ]});
  const built = await first.write('build');
  await connect(env.owner, first);
  const {storage} = await first.write('save', {base:'', label:'First dispatch'});
  assert.match(storage.latest, /^[a-f0-9]{64}$/);
  assert.equal(storage.checkpoints[0].label, 'First dispatch');
  await first.stop();

  const agent = await env.enable({storage:true, review:true});
  assert.deepEqual((await agent.status()).files, []);
  await connect(env.owner, agent, storage.project.id);
  await agent.write('restore', {id:storage.latest});
  assert.ok((await read(agent)).text.includes(text));
  assert.equal((await agent.call('studio_read', {path:'STUDIO.md', offset:0})).text, note);
  assert.equal((await agent.write('build')).sha256, built.sha256);
  await agent.write('test');
  const before = await agent.call('observe');
  assert.equal(before.state.orders[0].title, text);
  assert.equal(before.state.total, 2);
  const perform = (state, action, args) => agent.act('perform', state, {action:'orders.' + action,args});
  const added = await perform(before, 'add', {title:"Check   Bob's truck"});
  assert.equal(added.state.orders[2].title, "Check Bob's truck");
  const renamed = await perform(added, 'rename', {id:3, title:'Road test'});
  assert.equal(renamed.state.orders[2].title, 'Road test');
  const toggled = await perform(renamed, 'toggle', {id:3});
  assert.equal(toggled.state.orders[2].done, 1);
  const removed = await perform(toggled, 'remove', {id:3});
  assert.deepEqual(removed.state, before.state);
  const privateText = await perform(removed, 'add', {title:'token=demo'});
  assert.equal(privateText.state.orders[2].title, '[redacted]');
  const fresh = await agent.act('reset', privateText);
  const after = await perform(fresh, 'add', {title:'Check tyres'});
  assert.equal(after.state.orders[2].id, 3, 'The temporary database should reset its sequence too');
  const receipt = {mount:after.mount, gameRevision:after.revision};
  await agent.write('verify', {...receipt, expected:{total:99}}, 'ASSERTION_FAILED');
  await agent.write('pair', {}, 'PLAYTEST_REQUIRED');
  await agent.write('verify', {...receipt, expected:{total:3, open:2}});
  await review(env, agent, 'work-orders', 'business');
  await agent.stop();
});

test('Builder can create a client-only JavaScript app from empty files without directory permissions', async t => {
  const env = await site(t, {app:true, localOnly:true});
  const agent = await env.enable();
  await agent.write('create', {name:'Tally', template:'empty'});
  const manifest = {name:'Tally', version:'1.0.0', engine:2, main:'ui/tally.html',
    agent:{version:1, mode:'app', scopes:['observe','act'], fields:['count'], actions:['count.add']}};
  const files = {
    'manifest.json': JSON.stringify(manifest),
    'ui/tally.html': '<output id="count">0</output><script type="module" src="./index.js"></script>',
    'ui/index.js': [
      "import { next } from './math.js';",
      'let count=0;',
      "function run() { count=next(count); document.getElementById('count').textContent=String(count); }",
      "softn.agent?.register({observe:()=>({count}),actions:{'count.add':{label:'Add two',run}}});",
    ].join('\n'),
    'ui/math.js': 'export const next = x => x + 2;',
  };
  const changes = Object.entries(files).map(([path,text]) => ({mode:'write',path,text}));
  await agent.write('edit', {changes});
  await agent.write('build');
  await agent.write('test');
  const initial = await agent.call('observe');
  const after = await agent.act('perform', initial, {action:'count.add', args:{}});
  const verified = await agent.write('verify', {mount:after.mount, gameRevision:after.revision, expected:{count:2}});
  assert.equal(verified.phase, 'tested');
  await agent.write('edit', {changes:[{mode:'replace', path:'ui/math.js', find:'+ 2', text:'+ 3'}]});
  assert.ok(!(await names(agent.page)).includes('softn_observe'), 'editing must dispose the tested app');
  await agent.write('test');
  const corrected = await agent.act('perform', await agent.call('observe'), {action:'count.add', args:{}});
  assert.equal(corrected.state.count, 3);
  manifest.agent.scopes = ['observe'];
  manifest.agent.actions = [];
  await agent.write('edit', {changes:[
    {mode:'write',path:'manifest.json',text:JSON.stringify(manifest)},
    {mode:'write',path:'ui/index.js',text:'softn.agent?.register({observe:()=>({count:0}),actions:{}});'},
  ]});
  await agent.write('test');
  assert.ok(!(await names(agent.page)).includes('softn_perform'));
  const dashboard = await agent.call('observe');
  const check = await agent.write('verify', {mount:dashboard.mount, gameRevision:dashboard.revision, expected:{count:0}});
  assert.equal(check.phase, 'tested');
  await agent.stop();
});

test('Game Studio plays a TypeScript and JavaScript campaign across levels before owner review', skip, async t => {
  const env = await site(t, {app:false});
  const agent = await env.enable({review:true});
  await agent.write('create', {name:'Silver Pass', template:'starter'});
  const text = 'Head north to cross the pass.';
  await agent.write('edit', {changes:[{
    mode:'replace', path:'src/route.ts', find:'Walk forward through the gate to the summit.', text,
  }]});
  await agent.write('build');
  await agent.write('test');
  const home = await agent.call('observe');
  assert.equal(home.state.scene, 'home');
  assert.equal(home.state.publicState.entryCount, 1);
  assert.equal(home.state.publicState.objective, text);
  const move = state => agent.act('advance', state, {ticks:90, inputs:['forward']});
  await move(home);
  await expect.poll(async () => (await agent.call('observe')).state.scene, {timeout:15_000}).toBe('summit');
  const summit = await agent.call('observe');
  assert.equal(summit.state.publicState.journalFound, true);
  assert.equal(summit.state.publicState.crossed, true);
  const won = await move(summit);
  assert.equal(won.state.terminal, true);
  assert.deepEqual(won.state.inventory, ['moonstone']);
  await review(env, agent, 'silver-pass');
  await agent.stop();
});
