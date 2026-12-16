// One ordinary campaign served by the directory player. A normal checkpoint
// must survive agent entry, mutation, reset and revocation in the same tab.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';
import { createServer } from 'vite';
import { keepShadowRoots, textIn } from '../../../../e2e/helpers/container.ts';

test('the /play URL uses one Skybound download for the journal and an isolated WebMCP session', async t => {
  const root = fileURLToPath(new URL('../../../../apps/softn-single/', import.meta.url));
  const bytes = await readFile(new URL('../../../../.cache/agent-check/Skybound.softn', import.meta.url));
  const digest = createHash('sha256').update(bytes).digest('hex');
  const config = {version:1, id:'skybound', title:'Skybound', basePath:'/play/skybound', bundle:'/play/skybound.softn'};
  const server = await createServer({
    root, base:'/play/', server:{host:'127.0.0.1',port:0,strictPort:false,hmr:false},
    plugins:[{name:'directory',transformIndexHtml:()=>[
      {tag:'script',attrs:{type:'application/json',id:'softn-runtime-config'},children:JSON.stringify(config)},
    ]}],
  });
  t.after(()=>server.close());
  await server.listen();
  const browser = await chromium.launch({channel:'chromium',args:['--enable-unsafe-swiftshader',
    '--enable-blink-features=WebMCP,WebMCPTesting']});
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:1280,height:900}});
  // Only the assertions about the human journal inspect the rendered UI.
  await keepShadowRoots(page);
  const errors = [];
  page.on('pageerror', e=>errors.push(e.message));
  let downloads = 0;
  await page.route('**/*.softn', route=>{
    assert.equal(new URL(route.request().url()).pathname,config.bundle);
    downloads++;
    return route.fulfill({body:bytes,contentType:'application/octet-stream'});
  });
  page.on('request', request=>{
    if (new URL(request.url()).pathname === '/api/save') errors.push('External save');
  });
  const wait = (selector, value)=>expect.poll(()=>textIn(page,selector),{timeout:30000}).toContain(value);
  const url = server.resolvedUrls.local[0] + 'skybound';
  await page.goto(url);
  await wait('#actions','New Game');
  await page.keyboard.press('n');
  await wait('#prompt','Skip');
  await page.keyboard.press('e');
  await wait('#save','Saved');
  await wait('#quest','0 / 3');
  const panel = page.getByRole('region',{name:'Agent access'});
  const click = name=>panel.getByRole('button',{name,exact:true}).click();
  const tools = ()=>page.evaluate(async ()=>(await document.modelContext.getTools()).map(t=>t.name));
  const call = (op, input = {})=>page.evaluate(async ([op,args])=>{
    const api = document.modelContext;
    const tool = (await api.getTools()).find(item=>item.name==='softn_'+op);
    const result = await api.executeTool(tool,JSON.stringify(args));
    return typeof result === 'string' ? JSON.parse(result) : result;
  },[op,input]);
  const command = (state,requestId)=>({mount:state.mount,expectedRevision:state.revision,requestId});
  await page.goto(url+'?agent=1');
  await panel.getByText(/bundled API/).waitFor();
  const count = downloads;
  assert.deepEqual(await tools(),[]);
  for (const scope of ['act','simulate','reset']) await panel.locator('input[name='+scope+']').check();
  await click('Start isolated simulation');
  await panel.getByText('WebMCP connected').waitFor({timeout:35000});
  assert.equal((await tools()).length,6);
  assert.equal((await call('describe')).digest,digest);
  const before = await call('observe');
  assert.equal(before.tick,0);
  assert.equal(before.state.publicState.activity,'intro');
  const skip = await call('perform',{...command(before,'skip'),action:'game.interact',args:{target:'skip'}});
  assert.equal(skip.state.publicState.activity,'walk');
  const after = await call('advance',{...command(skip,'advance'),ticks:60,inputs:['right']});
  assert.equal(after.tick,60);
  const reset = await call('reset',{...command(after,'reset'),seed:42});
  assert.equal(reset.tick,0);
  assert.deepEqual(reset.state.publicState,before.state.publicState);
  await click('Stop');
  assert.deepEqual(await tools(),[]);
  await click('Normal play');
  await wait('#actions','Continue');
  await page.keyboard.press('Enter');
  await wait('#quest','0 / 3');
  assert.doesNotMatch(await textIn(page,'#save'),/Session only|interrupted/);
  assert.equal(downloads,count);
  assert.deepEqual(errors,[]);
  t.diagnostic(browser.version()+' · '+digest);
});
