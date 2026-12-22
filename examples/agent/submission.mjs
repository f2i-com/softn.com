// A real Chromium registry and an isolated PHP directory. Never target a live origin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { PNG_1x1, makeBundle, skip, startServer } from '../../apps/softn-api/test/helpers/harness.mjs';

const root = fileURLToPath(new URL('../../apps/softn-site/', import.meta.url));
const names = page => page.evaluate(async () => (await document.modelContext.getTools()).map(t => t.name).sort());
const call = (page, name, args = {}) => page.evaluate(async ([name, input]) => {
  const api = document.modelContext;
  const tool = (await api.getTools()).find(t => t.name === name);
  const response = await api.executeTool(tool, JSON.stringify(input));
  return typeof response === 'string' ? JSON.parse(response) : response;
}, [name, args]);

test('authorised WebMCP submission, owner approval, thumbnail and receipt', skip, async t => {
  const server = await startServer({prefix:'softn-agent-submission-'});
  t.after(() => server.stop());
  assert.match(server.base, /^http:\/\/127\.0\.0\.1:\d+$/);
  const site = await createServer({root, server:{host:'127.0.0.1',port:0,strictPort:false,hmr:false,
    proxy:{'/api':{target:server.base,changeOrigin:false}}}});
  await site.listen();
  t.after(() => site.close());
  const browser = await chromium.launch({args:['--enable-blink-features=WebMCP,WebMCPTesting']});
  t.after(() => browser.close());
  const page = await browser.newPage({baseURL:site.resolvedUrls.local[0]});
  page.setDefaultTimeout(12000);
  const errors = [];
  let posts = 0;
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/apps') ++posts; });
  await page.goto('/publish?agent=1');
  const button = name => page.getByRole('button',{name,exact:true});
  const start = async () => {
    await button('Enable agent submission').click();
    await page.getByText('WebMCP connected').waitFor();
    assert.deepEqual(await names(page),['softn_submission_status','softn_submit_app']);
    return call(page,'softn_submission_status');
  };
  await button('Enable agent submission').waitFor();
  assert.deepEqual(await names(page),[]);
  const ready = await start();
  assert.equal(ready.phase,'waiting');
  const request = {
    submissionId:ready.submissionId, requestId:'first', category:ready.categories[0].id,
    name:'Test Almanac', description:'A local fixture', html:'<h1>Almanac</h1>',
    thumbnailBase64:PNG_1x1.toString('base64'),
  };
  const submit = payload => call(page,'softn_submit_app',payload);
  const review = await submit(request);
  assert.equal(review.phase,'pending_approval',JSON.stringify(review));
  assert.deepEqual(await submit(request),review);
  assert.equal((await submit({...request,name:'Not reviewed'})).code,'ID_CONFLICT');
  await page.getByRole('img',{name:'Proposed directory thumbnail'}).waitFor();
  assert.equal(posts,0);
  const approve = button('Approve and publish');
  assert.equal(await approve.isDisabled(),true);
  await page.getByRole('checkbox',{name:/I have reviewed/}).check();
  await approve.evaluate(button => button.click());
  assert.equal(posts,0);
  await approve.click();
  await page.getByRole('heading',{name:'Your app is published'}).or(page.getByRole('alert')).first().waitFor();
  assert.equal(await page.getByRole('alert').count(),0,(await page.getByRole('alert').allInnerTexts()).join(' '));
  const receipt = await call(page,'softn_submission_status');
  assert.equal(receipt.phase,'published');
  assert.equal(receipt.thumbnailKind,'image');
  assert.match(receipt.thumbnail,new RegExp('^' + new URL(page.url()).origin + '/api/apps/test-almanac/thumbnail[?]v=[0-9]+$'));
  assert.equal(receipt.slug,'test-almanac');
  assert.match(receipt.gitCommands,/git push softn/);
  const secret = await page.evaluate(() => JSON.parse(localStorage.getItem('softn.site.editKeys'))['test-almanac']);
  assert.equal(secret.length,40);
  assert(!JSON.stringify(receipt).includes(secret));
  assert(!(await page.locator('body').innerText()).includes(secret));
  assert.deepEqual(await submit(request),receipt);
  assert.equal(posts,1);
  const response = await fetch(server.base + '/api/apps/test-almanac/thumbnail');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),PNG_1x1);
  await button('Stop agent').click();
  assert.deepEqual(await names(page),[]);
  await button('Return to form').click();
  await page.locator('input[type=file][accept*=".softn"]').first().setInputFiles({
    name:'chosen.softn',mimeType:'application/zip',buffer:Buffer.from(makeBundle('Existing application')),
  });
  await page.getByRole('region',{name:'How it will look in the directory'}).waitFor();
  const selected = await start();
  assert.equal(selected.source,'selected');
  assert.equal((await submit(request)).code,'WRONG_MOUNT');
  const chosen = {...request,submissionId:selected.submissionId};
  assert.equal((await submit(chosen)).code,'INVALID_INPUT');
  delete chosen.html;
  assert.equal((await submit(chosen)).phase,'pending_approval');
  await button('Discard submission').click();
  assert.deepEqual(await names(page),[]);
  assert.equal(posts,1);
  // Navigating between two publish routes unmounts the old grant, even
  // when the router keeps the form mounted. Back must not start another.
  await start();
  await page.getByRole('link',{name:'Publish an app',exact:true}).click();
  await page.waitForURL('**/publish');
  assert.deepEqual(await names(page),[]);
  await page.goBack();
  await button('Enable agent submission').waitFor();
  assert.deepEqual(await names(page),[]);

  // The normal form remains available without a WebMCP provider.
  await page.evaluate(() => {
    for (const [o,k] of [[document,'modelContext'],[navigator,'modelContext'],[window,'toolManager']]) {
      Object.defineProperty(o,k,{value:undefined,configurable:true});
    }
  });
  await button('Enable agent submission').click();
  await page.getByRole('alert').filter({hasText:'WebMCP could not connect'}).waitFor();
  assert.equal(await button('Stop agent').count(),0);
  await button('Return to form').click();
  await page.getByRole('region',{name:'How it will look in the directory'}).waitFor();
  assert.equal(posts,1);
  // The ordinary owner update page can use the stored credential for this
  // listing without granting any agent tools. Use a real browser image.
  await page.goto('/publish?update=test-almanac&agent=1');
  const images = page.locator('input[type=file][accept*="image/png"]');
  const choosePicture = async color => {
    const data = await page.evaluate(fill => {
      const canvas = document.createElement('canvas');
      canvas.width = 1600;
      canvas.height = 1000;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = fill;
      ctx.fillRect(0,0,1600,1000);
      return canvas.toDataURL().split(',')[1];
    },color);
    await images.setInputFiles({name:'picture.png',mimeType:'image/png',buffer:Buffer.from(data,'base64')});
    await page.getByRole('img',{name:'The new picture'}).waitFor();
  };
  await choosePicture('#245b77');
  assert.deepEqual(await names(page),[]);
  await page.locator('input[type=file][accept*=".softn"]').first().setInputFiles({
    name:'next.softn',mimeType:'application/zip',buffer:Buffer.from(makeBundle('Next version')),
  });
  await page.getByRole('checkbox',{name:'Send the picture chosen below with this version'}).check();
  const version = page.waitForResponse(r => r.url().endsWith('/api/apps/test-almanac/versions'));
  await button('Publish the new version').click();
  const updated = (await (await version).json()).app;
  assert.equal(updated.version,2);
  await page.getByText('v2 is live.',{exact:false}).first().waitFor();
  const fitted = Buffer.from(await (await fetch(server.base + updated.thumbnail)).arrayBuffer());
  assert.equal(fitted.readUInt32BE(16),1280);
  assert.equal(fitted.readUInt32BE(20),800);
  await choosePicture('#511e34');
  const replace = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/api/apps/test-almanac/thumbnail'));
  await button('Use this picture').click();
  const changed = (await (await replace).json()).app;
  assert.equal(changed.version,2);
  assert.notEqual(changed.thumbnail,updated.thumbnail);
  assert.deepEqual(errors,[]);
  t.diagnostic('Chromium ' + browser.version() + ', local PHP directory');
});
