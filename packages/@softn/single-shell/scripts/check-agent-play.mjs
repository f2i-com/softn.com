// Run after npm run agent:examples. Use the same
// inline directory configuration and archive loader as /play/<slug>.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../../../apps/softn-single/', import.meta.url));
const archive = new URL('../../../../.cache/agent-check/Sinder.softn', import.meta.url);
const config = { version:1, id:'sinder', title:'Sinder on the Quay', basePath:'/play/sinder',
  bundle:'/play/sinder.softn', directory:{runs:'/api/apps/sinder/runs'} };

test('directory player defers normal launch, grants one isolated session and handles renderer failure', async t => {
  const bytes = await readFile(archive);
  const server = await createServer({
    root, base:'/play/', server:{host:'127.0.0.1', port:0, strictPort:false},
    plugins:[{name:'directory-config', transformIndexHtml(_html, context) {
      const inline = context.originalUrl?.includes('/counter') ?
        {...config,id:'counter',title:'Counter',basePath:'/play/counter',bundle:'/play/counter.softn'} : config;
      return [
        {tag:'script', attrs:{type:'application/json', id:'softn-runtime-config'}, children:JSON.stringify(inline)},
        {tag:'div', attrs:{id:'softn-ssr-view'}, children:'Preview', injectTo:'body-prepend'},
      ];
    }}],
  });
  t.after(()=>server.close());
  await server.listen();
  const browser = await chromium.launch({args:['--disable-gpu','--disable-3d-apis','--disable-software-rasterizer',
    '--use-gl=disabled','--disable-webgl','--disable-webgl2','--disable-features=WebGPU',
    '--enable-blink-features=WebMCP,WebMCPTesting']});
  t.after(()=>browser.close());
  t.diagnostic('Chromium ' + browser.version());
  const page = await browser.newPage();
  const errors = [];
  let runs = 0, workers = 0;
  page.on('worker',()=>workers++);
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(15000);
  await page.route('**/sinder.softn',route=>route.fulfill({body:bytes,contentType:'application/octet-stream'}));
  await page.route('**/api/apps/sinder/runs',route=>{
    runs++;
    return route.fulfill({json:{ok:true}});
  });
  const toolCount = ()=>page.evaluate(async ()=>(await document.modelContext.getTools()).length);
  await page.goto(server.resolvedUrls.local[0]+'sinder?agent=1');
  const panel = page.getByRole('region',{name:'Agent access'});
  const click = name=>panel.getByRole('button',{name,exact:true}).click();
  await panel.getByText('Start isolated simulation').waitFor();
  assert.equal(await page.locator('#softn-ssr-view').count(),0);
  assert.equal(await toolCount(),0);
  assert.equal(workers,0);
  await panel.getByLabel('Advance the game clock and move the player').check();
  await panel.getByLabel('Run listed actions on this copy').check();
  await click('Start isolated simulation');
  await panel.getByText('WebMCP connected').waitFor();
  assert.equal(await toolCount(),5);
  const state = await page.evaluate(async ()=>{
    const api = document.modelContext;
    const tool = (await api.getTools()).find(t=>t.name==='softn_observe');
    const response = await api.executeTool(tool,'{}');
    return typeof response === 'string' ? JSON.parse(response) : response;
  });
  assert.equal(state.tick,0);
  await click('Pause');
  await click('Resume');
  await panel.getByLabel('forward').check();
  await click('Advance');
  const output = panel.locator('pre');
  await output.filter({hasText:'"ticksApplied": 60'}).waitFor();
  await panel.getByLabel('target').fill('sinder');
  await click('Interact with a nearby target');
  await output.filter({hasText:'meet_sinder'}).waitFor();
  assert.equal(runs,0);
  await click('Stop');
  assert.equal(await toolCount(),0);
  await click('Normal play');
  await panel.getByRole('status').filter({hasText:'Graphics startup failed'}).waitFor();
  await click('Start isolated simulation');
  await panel.getByText('WebMCP connected').waitFor();
  assert.equal(await toolCount(),3);
  await page.evaluate(()=>{
    Object.defineProperty(document,'hidden',{value:true,configurable:true});
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden;
  });
  assert.equal(await toolCount(),0);
  assert.deepEqual(errors,[]);
  await t.test('a human edit invalidates the panel revision until Observe', async () => {
    const counter = await readFile(new URL('../../../../apps/softn-web/public/agent-examples/AgentCounter.softn', import.meta.url));
    await page.route('**/counter.softn',route=>route.fulfill({body:counter,contentType:'application/octet-stream'}));
    await page.goto(server.resolvedUrls.local[0]+'counter?agent=1');
    await panel.getByLabel('Run listed actions on this copy').check();
    await click('Enable agent');
    await panel.getByText('WebMCP connected').waitFor();
    await click('Observe');
    await output.filter({hasText:'"count": 0'}).waitFor();
    // The next focusable element after the result belongs to the guest.
    await output.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await new Promise(resolve=>setTimeout(resolve,100));
    await click('Add one');
    await output.filter({hasText:'STALE_REVISION'}).waitFor();
    await click('Observe');
    await output.filter({hasText:'"count": 1'}).waitFor();
    await click('Add one');
    await output.filter({hasText:'"count": 2'}).waitFor();
    await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide')));
    assert.equal(await toolCount(),0);
    assert.deepEqual(errors,[]);
  });
});
