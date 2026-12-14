import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { build } from 'esbuild';

test('GPU batches preserve pixels after edits and a full particle emitter replays from its seed', async ({ page }) => {
  const script=await build({
    entryPoints:[fileURLToPath(new URL('../helpers/instance-probe.ts',import.meta.url))],
    bundle:true,write:false,platform:'browser',format:'iife',globalName:'probe',
  });
  await page.setContent('<!doctype html><canvas width="256" height="128"></canvas>');
  test.skip(!await page.evaluate(()=>!!document.createElement('canvas').getContext('webgl2')),'Requires WebGL 2.');
  await page.addScriptTag({content:script.outputFiles[0].text});
  const result=await page.evaluate(()=>(window as unknown as { probe:typeof import('../helpers/instance-probe') }).probe.measureGPU());
  expect(result.error).toBe(0);
  expect(result.calls).toEqual([512,8,8]);
  expect(result.initialDifference).toBe(0);
  expect(result.editedDifference).toBe(0);
  expect(result.editedPixels).toBeGreaterThan(0);
  expect(result.points).toBe(131072);
  expect(result.starCalls).toBe(1);
  expect(result.off).toBe(0);
  expect(result.active).toBeGreaterThan(1000);
  expect(result.motion).toBeGreaterThan(1000);
  expect(result.replay).toBe(0);
});
