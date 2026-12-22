import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';
import { expect, test } from '@playwright/test';
import { keepShadowRoots, seeIn, textIn } from '../helpers/container';

test('race through all six Neon Run gates with imported Godot material maps in ZIPP', async ({ page }) => {
  test.setTimeout(120000);
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2') &&
    typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(1,1).getContext('webgl2'))), 'Requires WebGL 2.');
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  const message = () => expect.poll(() => textIn(page, '#message'), { timeout: 30000 });
  await click('Project menu');
  await click('Import Godot');
  await page.getByRole('button', { name: /Try Neon Run/ }).click();
  await expect(page.getByLabel('Entry scene')).toHaveValue('Neon-Run/run.scn');
  await expect(page.getByText('76 material graphs')).toBeVisible();
  await expect(page.getByText('76 shaded')).toBeVisible();
  await click('Open converted scene');
  await expect(page.getByRole('button', { name: 'Edit material nodes' })).toBeVisible();
  // Inspect real decoded pixels from the saved road, including linear data
  // in the normal and ORM slots and the bright line in the emission map.
  await click('Project menu');
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: /Save project/ }).click();
  const project = JSON.parse(await readFile(await (await saved).path(), 'utf8'));
  const road = project.nodes.find((node: { name: string }) => node.name === 'Highway');
  const { texture, maps } = road.shader.program;
  expect(texture).toMatchObject({ width: 192, height: 192, linear: false });
  expect(maps.map((image: { linear: boolean }) => image.linear)).toEqual([true,false,true]);
  const emission = Uint8Array.from(atob(maps[1].rgba), c => c.charCodeAt(0));
  expect(emission[0]).toBeGreaterThan(120);
  expect(emission[1]).toBeLessThan(30);
  expect(emission[2]).toBeGreaterThan(70);
  const exported = page.waitForEvent('download');
  await page.getByRole('button',{name:'Share',exact:true}).click();
  await page.getByRole('button',{name:/^Download \.softn/}).click();
  const bundle = await readFile(await (await exported).path());
  const files = unzipSync(Uint8Array.from(bundle));
  const scene = JSON.parse(strFromU8(files['scene.json']));
  const packed = scene.nodes.find((node: { name: string }) => node.name === 'Highway').shader.program;
  const originals = [texture, ...maps];
  for (const [slot, image] of [packed.texture, ...packed.maps].entries()) {
    expect(image.rgba).toBe('');
    const pixels = strFromU8(files['textures/' + image.archiveId + '.rgba']);
    expect(pixels === originals[slot].rgba).toBe(true);
  }
  await click('Play');
  await message().toContain('Space to race');
  // Keep each key down until the next gate, including on software WebGL.
  // Alternate arrows and letters for consecutive turns in the same direction.
  const keys = ['Space','ArrowLeft','ArrowRight','d','ArrowLeft','a'];
  for (const [index,key] of keys.entries()) {
    await page.keyboard.down(key);
    try {
      if (index === keys.length - 1) await message().toContain('Run complete!');
      else await message().toContain('Rings collected  ·  ' + (index + 1));
    } finally { await page.keyboard.up(key); }
  }

  // Also exercise the binary archive path in the universal player. Editor
  // Play supplies uncompressed files directly to the container.
  await page.goto('/web/');
  const chooser = page.waitForEvent('filechooser');
  await click('Open file');
  await (await chooser).setFiles({ name: 'NeonRun.softn', mimeType: 'application/octet-stream', buffer: bundle });
  await message().toContain('Space to race');
  await expect.poll(async () => (await seeIn(page, '#view'))?.attrs['data-game-renderer'],
    { timeout: 30000 }).toMatch(/^(webgpu|webgl2)$/);
});
