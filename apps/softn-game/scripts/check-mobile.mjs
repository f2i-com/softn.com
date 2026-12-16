import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const portrait = { width:412, height:915 };
const landscape = { width:915, height:412 };

// Emulates a high-density Android touchscreen. Successful draws use actual
// Chromium WebGL 2 via SwiftShader. Only the failure cases inject denials.
test('touchscreen viewport startup and recovery', async t => {
  const server = await createServer({root,server:{host:'127.0.0.1',port:0,strictPort:false,hmr:false}});
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  t.after(() => browser.close());
  t.diagnostic('Chromium ' + browser.version() + ', emulated touch input');
  const open = async (t, denial) => {
    const page = await browser.newPage({viewport:portrait,deviceScaleFactor:2.625,isMobile:true,hasTouch:true});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
    page.setDefaultTimeout(15000);
    await page.addInitScript(deny => {
      const original = HTMLCanvasElement.prototype.getContext;
      window.deny = deny;
      window.attempts = [];
      HTMLCanvasElement.prototype.getContext = function (type, attrs, ...args) {
        if (type === 'webgl2' && this.classList.contains('viewport') && attrs) {
          window.attempts.push(attrs);
          if (window.deny === 'all' || (window.deny === 'default' && attrs.powerPreference === 'default')) {
            this.dispatchEvent(new WebGLContextEvent('webglcontextcreationerror', {statusMessage:'Context limit reached'}));
            return null;
          }
        }
        return original.call(this,type,attrs,...args);
      };
    },denial);
    await page.goto(server.resolvedUrls.local[0]);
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
