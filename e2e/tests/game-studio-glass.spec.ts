import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { keepShadowRoots, textIn } from '../helpers/container';

test('measure glass absorption, Fresnel, displacement, roughness and capture fallback on WebGL 2', async ({ page }) => {
  // Bundle the production shader and capture pass without assuming a live Vite
  // server, a deployed SDK URL or any test hooks in the Studio application.
  const script = await build({
    entryPoints: [fileURLToPath(new URL('../helpers/glass-probe.ts', import.meta.url))],
    bundle: true, write: false, platform: 'browser', format: 'iife', globalName: 'probe',
  });
  await page.setContent('<!doctype html><canvas width="128" height="128"></canvas>');
  test.skip(!await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2')), 'Requires WebGL 2.');
  await page.addScriptTag({ content: script.outputFiles[0].text });
  const pixels = await page.evaluate(() => {
    const w = window as unknown as { probe: typeof import('../helpers/glass-probe') };
    return w.probe.glassPixels();
  });
  // Allow two 8-bit levels for framebuffer precision across GPUs.
  const check = (pixel: number[], expected: number[]) =>
    expected.forEach((v, i) => expect(Math.abs(pixel[i] - v), JSON.stringify(pixel)).toBeLessThanOrEqual(2));
  check(pixels.ordinary, [255,255,255,255]);
  check(pixels.tint, [64,128,255,255]);
  check(pixels.double, [16,64,255,255]);
  check(pixels.transmission, pixels.tint);
  check(pixels.reflection, [10,10,10,255]); // 4% reflectance at normal incidence for IOR 1.5.
  expect(pixels.grazing[0]).toBeGreaterThan(130);
  check(pixels.incident, [128,128,128,255]);
  for (const bent of [pixels.bent,pixels.perspective]) {
    expect(bent[0]).toBeLessThan(pixels.incident[0] - 10);
    expect(bent[0]).toBeGreaterThan(60);
  }
  check(pixels.sharp, [0,0,0,255]);
  check(pixels.frosted, [128,128,128,255]);
  expect(pixels.fallback[3]).toBeGreaterThan(0);
  expect(pixels.fallback[3]).toBeLessThan(255);
});

test('edit an imported glass material, preview its reflectance and run the three lenses on ZIPP', async ({ page }) => {
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2') &&
    typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(1,1).getContext('webgl2'))), 'Requires WebGL 2.');
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await click('Project menu');
  await click('Import Blender');
  const pending = page.waitForEvent('filechooser');
  await click('Choose .blend file');
  await (await pending).setFiles(fileURLToPath(new URL('../../apps/softn-game/test/fixtures/Lenses.blend', import.meta.url)));
  await expect(page.getByText('3 material graphs')).toBeVisible();
  await click('Open converted scene');
  await page.locator('button.node').filter({ hasText: 'Glass' }).click();
  await click('Edit material nodes');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Select Glass node' }).click();
  await expect(dialog.getByRole('button', { name: 'Disconnect Thickness', exact: true })).toBeVisible();
  await dialog.getByLabel('Material preset').selectOption('Glass');
  await dialog.getByLabel('Thickness', { exact: true }).fill('0.85');
  await dialog.getByLabel('Preview output').selectOption('Reflectance');
  await expect(dialog.locator('.mat-status')).toContainText('Reflectance');
  await dialog.getByLabel('Preview output').selectOption('');
  await expect(dialog.locator('.mat-status')).toContainText('Compiled');
  await click('Apply material');
  await click('Script');
  await page.getByLabel('Game script').fill(`export function update(game) {
    const panes = game.project.nodes.filter(n => n.shader?.program?.sceneColor);
    const lens = panes.find(n => n.name === 'Glass');
    if (game.time > 0.15 && panes.length === 3 && lens.shader.program.fragment.includes('vec3(0.85)')) {
      document.getElementById('message').textContent = 'Three glass lenses';
    }
  }`);
  await click('Play');
  await expect.poll(() => textIn(page, '#message'), { timeout: 30000 }).toBe('Three glass lenses');
});
