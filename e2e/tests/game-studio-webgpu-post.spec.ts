import { fileURLToPath } from 'node:url';
import { expect,test } from '@playwright/test';
import { build } from 'esbuild';

const force=process.env.SOFTN_TEST_WEBGPU==='1';
if(force)test.use({channel:'chromium',launchOptions:{
  args:['--enable-unsafe-webgpu','--enable-unsafe-swiftshader','--use-webgpu-adapter=swiftshader'],
}});

test('measure WebGPU reflections, focus and light scattering before and after resizing',async({page})=>{
  // WebGPU requires a secure context. Intercept the page so this isolated test
  // runs against the source pass, without a test entry point in the built site.
  await page.route('**/webgpu-post-probe',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'}));
  await page.goto('http://localhost/webgpu-post-probe');
  const script=await build({
    entryPoints:[fileURLToPath(new URL('../helpers/webgpu-post-probe.ts',import.meta.url))],
    bundle:true,write:false,platform:'browser',format:'iife',globalName:'probe',
  });
  await page.addScriptTag({content:script.outputFiles[0].text});
  const pixels=await page.evaluate(()=>{
    const w=window as unknown as {probe:typeof import('../helpers/webgpu-post-probe')};
    return w.probe.postPixels();
  });
  test.skip(!force && !pixels,'Requires WebGPU. Set SOFTN_TEST_WEBGPU=1 to use a software adapter.');
  expect(pixels).not.toBeNull();
  expect(pixels!.error).toBeUndefined();
  expect(pixels!.floor).toBeGreaterThan(3000);
  expect(pixels!.notFloor).toBe(0);
  expect(pixels!.orthoFloor).toBeGreaterThan(3000);
  expect(pixels!.blurred).toBeGreaterThan(3000);
  expect(pixels!.sharp).toBe(0);
  expect(pixels!.mist).toBeGreaterThan(50000);
  expect(pixels!.lit).toBeGreaterThan(10000);
  // With a one-unit travel cap at density ln(2), a red surface is half as
  // bright in linear space, which maps to 188 in an 8-bit sRGB framebuffer.
  expect(Math.abs(pixels!.red-188)).toBeLessThanOrEqual(2);
  expect(pixels!.reset).toBe(0);
  expect(pixels!.combined).toBeGreaterThan(10000);
});
