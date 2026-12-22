import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const portrait = { width:412, height:915 };
const landscape = { width:915, height:412 };

async function verifySoftware(page) {
  // Sample the real CPU canvas. The sky alone is one colour.
  return page.waitForFunction(() => {
    const c = document.querySelector('canvas.viewport[data-profile=software]');
    if (!c || c.width <= 300) return false;
    const data = c.getContext('2d').getImageData(0,0,c.width,c.height).data;
    const colors = new Set();
    for (let i=0;i<data.length;i+=64) colors.add((data[i]<<16)+(data[i+1]<<8)+data[i+2]);
    return colors.size > 80;
  });
}

// Emulates a high-density Android touchscreen. Successful draws use actual
// Chromium WebGL 2 via SwiftShader. Only the failure cases inject denials.
test('touchscreen viewport startup and recovery', async t => {
  const server = await createServer({root,server:{host:'127.0.0.1',port:0,strictPort:false,hmr:false}});
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  t.after(() => browser.close());
  t.diagnostic('Chromium ' + browser.version() + ', emulated touch input');
  const open = async (t, denial, query = '') => {
    const page = await browser.newPage({viewport:portrait,deviceScaleFactor:2.625,isMobile:true,hasTouch:true});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', event => {
      if (event.type() === 'error' && /WebGLProgram: Shader Error/.test(event.text())) errors.push(event.text());
    });
    t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
    page.setDefaultTimeout(15000);
    await page.addInitScript(deny => {
      const original = HTMLCanvasElement.prototype.getContext;
      window.deny = deny;
      window.attempts = [];
      window.graphics = {framebuffers:0, triangles:0};
      const draw = WebGL2RenderingContext.prototype.drawElements;
      WebGL2RenderingContext.prototype.drawElements = function(mode, count, ...args) {
        if (mode === this.TRIANGLES && this.canvas.classList?.contains('viewport')) window.graphics.triangles += count / 3;
        return draw.call(this,mode,count,...args);
      };
      const create = WebGL2RenderingContext.prototype.createFramebuffer;
      WebGL2RenderingContext.prototype.createFramebuffer = function() {
        if (this.canvas.classList?.contains('viewport')) window.graphics.framebuffers++;
        return create.call(this);
      };
      HTMLCanvasElement.prototype.getContext = function (type, attrs, ...args) {
        if (type === 'webgl2' && this.classList.contains('viewport') && attrs) {
          window.attempts.push(attrs);
          if (window.deny === 'blocked') {
            this.dispatchEvent(new WebGLContextEvent('webglcontextcreationerror', {statusMessage:'Web page caused context loss and was blocked'}));
            return null;
          }
          if (window.deny === 'all' || (window.deny === 'default' && attrs.powerPreference === 'default')) {
            this.dispatchEvent(new WebGLContextEvent('webglcontextcreationerror', {statusMessage:'Context limit reached'}));
            return null;
          }
        }
        return original.call(this,type,attrs,...args);
      };
    },denial);
    await page.goto(server.resolvedUrls.local[0] + query);
    return page;
  };
  const verify = async (page, profile) => {
    const canvas = page.locator('canvas.viewport[data-profile="' + profile + '"]');
    await canvas.waitFor();
    const info = await canvas.evaluate(async node => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const gl = node.getContext('webgl2');
      return {attributes:gl.getContextAttributes(), width:gl.drawingBufferWidth, client:node.clientWidth,
        draws:gl.getParameter(gl.CURRENT_PROGRAM) !== null};
    });
    assert.equal(info.attributes.antialias,false);
    assert.equal(info.width,info.client);
    assert.ok(info.width > 200 && info.draws, JSON.stringify(info));
    return canvas;
  };

  await t.test('mobile draws at 1x, then recovers from WebGL context loss', async t => {
    const page = await open(t,'none');
    const canvas = await verify(page,'mobile');
    await canvas.evaluate(node => node.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
    await verify(page,'compatibility');
    assert.equal(await page.locator('.viewport-error').count(),0);
  });
  await t.test('denied initial context uses a fresh low-power context', async t => {
    const page = await open(t,'default');
    await verify(page,'compatibility');
    assert.deepEqual(await page.evaluate(() => window.attempts.map(a => a.powerPreference)), ['default','low-power']);
  });
  await t.test('Skybound opens with no off-screen passes, including after edits and rotation', async t => {
    const page = await open(t,'none','?example=skybound');
    await page.locator('header').getByText(/Skybound/).first().waitFor({state:'attached'});
    await verify(page,'mobile');
    await page.waitForFunction(() => window.graphics.triangles > 100000);
    await page.locator('[title="Grid (G)"]').tap();
    await page.setViewportSize(landscape);
    await verify(page,'mobile');
    assert.equal(await page.evaluate(() => window.attempts.length),1);
    assert.equal(await page.evaluate(() => window.graphics.framebuffers),0);
    await page.locator('button[title="Play game"]').tap();
    const status = page.locator('footer .engine b');
    await page.waitForFunction(() => document.querySelector('.player [role=alert]') ||
      /WebGL 2|WebGPU/.test(document.querySelector('footer .engine b')?.textContent ?? ''), null, {timeout:60000});
    assert.deepEqual(await page.locator('.player [role=alert]').allTextContents(),[]);
    assert.match(await status.textContent(), /WebGL 2|WebGPU/);
    // Use Chromium's accessibility tree and a real touch. The game stays
    // in its closed shadow root, with its original script and ZIPP worker.
    const cdp = await page.context().newCDPSession(page);
    const accessible = async pattern => {
      const deadline = Date.now() + 30000;
      while (Date.now() < deadline) {
        const {nodes} = await cdp.send('Accessibility.getFullAXTree');
        const node = nodes.find(item => pattern.test(item.name?.value));
        if (node) return node;
        await new Promise(resolve => setTimeout(resolve, 150));
      }
      assert.fail('Missing Skybound control or objective ' + pattern);
    };
    // A live menu can still have a blank canvas behind it. Sample the
    // composited game (including its shadow DOM) across a change in aspect
    // ratio. A restarted worker would create a different New Game button.
    const start = await accessible(/^New Game/);
    for (const size of [landscape, portrait, portrait, landscape]) {
      await page.setViewportSize(size);
      const png = await page.locator('.game-host').screenshot({scale:'css'});
      const lit = await page.evaluate(async data => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + data;
        await image.decode();
        const context = document.createElement('canvas').getContext('2d');
        // The unobscured right side shows the sky, airship and dock.
        context.drawImage(image, image.width / 2, 0, image.width / 2, image.height, 0, 0, 32, 32);
        const pixels = context.getImageData(0, 0, 32, 32).data;
        let count = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] + pixels[i+1] + pixels[i+2] > 240) count++;
        }
        return count;
      }, png.toString('base64'));
      assert.ok(lit > 100, 'Skybound title backdrop went dark');
      assert.equal((await accessible(/^New Game/)).backendDOMNodeId, start.backendDOMNodeId);
    }
    const {model} = await cdp.send('DOM.getBoxModel',{backendNodeId:start.backendDOMNodeId});
    const [x1,y1,,,x2,y2] = model.border;
    await page.touchscreen.tap((x1+x2)/2,(y1+y2)/2);
    await accessible(/^Mend the airship/);
    await accessible(/^Jump$/);
    assert.deepEqual(await page.locator('.player [role=alert]').allTextContents(),[]);
    if (process.env.SOFTN_MOBILE_SCREENSHOT) await page.screenshot({path:process.env.SOFTN_MOBILE_SCREENSHOT+'play.png',scale:'css'});
    await page.getByRole('button',{name:'Pause game'}).tap();
    await page.getByRole('button',{name:'Resume game'}).waitFor();
    await page.locator('button.stop').tap();
    await verify(page,'mobile');
    assert.equal(await page.evaluate(() => window.graphics.framebuffers),0);
  });
  await t.test('Chrome block stops automatic retries and Skybound remains viewable in Software 3D', async t => {
    const page = await open(t,'blocked','?example=skybound');
    const alert = page.locator('.viewport-error');
    await alert.getByText(/Browser blocked WebGL/).waitFor();
    await alert.getByText('Details').tap();
    await alert.getByText('Web page caused context loss and was blocked').waitFor();
    await alert.getByText('Details').tap();
    const selected = page.getByLabel('Select object on map');
    const [id] = await selected.selectOption({index:3});
    await page.locator('nav[aria-label=Workspace] button').filter({hasText:'Script'}).tap();
    await page.locator('nav[aria-label=Workspace] button').filter({hasText:'Scene'}).tap();
    assert.equal(await selected.inputValue(), id);
    if (process.env.SOFTN_MOBILE_SCREENSHOT) await page.screenshot({path:process.env.SOFTN_MOBILE_SCREENSHOT+'blocked.png',scale:'css'});
    await page.getByRole('button',{name:'Software 3D',exact:true}).tap();
    const software = page.locator('canvas.viewport[data-profile=software]');
    await software.waitFor();
    await verifySoftware(page);
    if (process.env.SOFTN_MOBILE_SCREENSHOT) await page.screenshot({path:process.env.SOFTN_MOBILE_SCREENSHOT+'software.png',scale:'css'});
    await software.tap({position:{x:200,y:185}});
    await page.waitForFunction(() => {
      const name = document.querySelector('.tree-list .row.selected .node')?.textContent ?? '';
      return name && name !== 'dock' && !name.startsWith('Skybound');
    });
    const choice = await page.locator('.tree-list .row.selected .node').textContent();
    await page.setViewportSize(landscape);
    await page.waitForFunction(() => { const c=document.querySelector('canvas.viewport'); return c && c.width > c.height; });
    await page.getByRole('button',{name:'2D map',exact:true}).tap();
    assert.equal(await selected.locator('option:checked').textContent(),choice);
    assert.equal(await page.evaluate(() => window.attempts.length),1);
    await page.evaluate(() => { window.deny = 'none'; });
    await page.getByRole('button',{name:'Retry 3D'}).tap();
    await verify(page,'mobile');
    assert.equal(await page.evaluate(() => window.attempts.length),2);
  });
  await t.test('direct Software 3D launch draws Skybound with GPU and WebGL disabled', async t => {
    const cpu = await chromium.launch({args:['--disable-gpu','--disable-webgl']});
    t.after(() => cpu.close());
    const page = await cpu.newPage({viewport:portrait,deviceScaleFactor:2.625,isMobile:true,hasTouch:true});
    await page.addInitScript(() => {
      const context = HTMLCanvasElement.prototype.getContext;
      window.gpuRequests = 0;
      HTMLCanvasElement.prototype.getContext = function (name,...args) {
        if (/webgl|webgpu/i.test(name)) window.gpuRequests++;
        return context.call(this,name,...args);
      };
    });
    await page.goto(server.resolvedUrls.local[0]+'?example=skybound&graphics=software');
    await verifySoftware(page);
    await page.getByRole('button',{name:'WebGL 2',exact:true}).waitFor();
    assert.equal(await page.evaluate(() => window.gpuRequests),0);
    assert.equal(await page.locator('.viewport-error').count(),0);
    if (process.env.SOFTN_MOBILE_SCREENSHOT) await page.screenshot({path:process.env.SOFTN_MOBILE_SCREENSHOT+'cpu.png',scale:'css'});
  });
  await t.test('no WebGL keeps selection and retry usable in both orientations', async t => {
    const page = await open(t,'all');
    await page.getByRole('region',{name:'2D scene map'}).waitFor();
    await page.locator('footer .engine b').getByText('2D map').waitFor();
    const alert = page.locator('.viewport-error');
    await alert.getByText('Details').tap();
    await alert.getByText('Context limit reached').waitFor();
    await alert.getByText('Details').tap();
    const select = page.getByLabel('Select object on map');
    const [id] = await select.selectOption({index:2});
    assert.ok(id);
    const retry = page.getByRole('button',{name:'Retry 3D'});
    for (const viewport of [portrait,landscape]) {
      await page.setViewportSize(viewport);
      await retry.tap({trial:true, timeout:4000});
      await select.tap({trial:true, timeout:4000});
      assert.equal(await select.inputValue(),id);
      const map = await page.locator('.scene-map-plan').boundingBox();
      assert.ok(map.width > 100 && map.height > 80,JSON.stringify(map));
      if (process.env.SOFTN_MOBILE_SCREENSHOT) await page.screenshot({path:process.env.SOFTN_MOBILE_SCREENSHOT + viewport.width + '.png',scale:'css'});
    }
    assert.equal(await page.evaluate(() => window.attempts.length),2);
    // The footer is intentionally hidden in landscape on short screens.
    await page.setViewportSize(portrait);
    await page.getByRole('button', {name:'Inspector', exact:true}).tap();
    const name = page.locator('.inspector').getByRole('textbox',{name:'Name',exact:true}).first();
    await name.fill('Mobile edit');
    await name.blur();
    await page.getByRole('button',{name:'Close panel'}).evaluate(el => el.click());
    await select.locator('option:checked').filter({hasText:'Mobile edit'}).waitFor({state:'attached'});
    await page.evaluate(() => { window.deny = 'none'; });
    await retry.tap();
    const canvas = await verify(page,'mobile');
    await page.locator('footer .engine b').getByText('WebGL 2').waitFor();
    await page.evaluate(() => { window.deny = 'all'; });
    await canvas.evaluate(node => node.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
    await select.waitFor();
    assert.equal(await select.inputValue(),id);
    assert.equal(await select.locator('option:checked').textContent(),'Mobile edit');
  });
});
