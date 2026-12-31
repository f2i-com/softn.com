import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { needs3D } from '../helpers/graphics';

const helper = (name: string) => fileURLToPath(new URL('../helpers/' + name, import.meta.url));
const bundle = async (name: string, footer = '') => (await build({ entryPoints: [helper(name)], bundle: true, write: false,
  format: 'iife', globalName: 'probe', footer: { js: footer } })).outputFiles[0].text;

test('mipmaps made by hand are the ones the driver makes, on a chip that cannot be asked', async ({ page }) => {
  await page.goto('/robots.txt');
  await needs3D(page, 'page');
  await page.addScriptTag({ content: await bundle('mipmap-probe.ts') });
  const seen = await page.evaluate(() =>
    (window as unknown as { probe: typeof import('../helpers/mipmap-probe') }).probe.mipmapPixels());
  for (const [kind, apart] of Object.entries(seen.apart)) expect(apart, kind).toBeLessThanOrEqual(3);
  // The picture compared is not one flat colour.
  for (const [kind, spread] of Object.entries(seen.spread)) expect(spread, kind).toBeGreaterThan(40);
  expect(seen).toMatchObject({ kept: true, corner: 200, top: 0, errors: [0, 0], bare: true, guarded: false });
});

test('a game plays on a phone whose driver loses its graphics over mipmaps', async ({ page }) => {
  test.setTimeout(120_000);
  const chip = await bundle('pixel-chip.ts', 'probe.pixelChip();');
  await page.addInitScript(chip => {
    const Start = window.Worker, shown: number[] = [];
    (window as unknown as { shown: number[] }).shown = shown;
    const file = (text: string) => URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));
    window.Worker = class extends Start {
      constructor(url: string | URL, options?: WorkerOptions) {
        const own = /container-worker/.test(String(url));
        super(own ? file(`import ${JSON.stringify(file(chip))};import ${JSON.stringify(new URL(url, location.href).href)};`) : url, options);
      }
    };
    const small = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const show = ImageBitmapRenderingContext.prototype.transferFromImageBitmap;
    ImageBitmapRenderingContext.prototype.transferFromImageBitmap = function (picture) {
      if (picture && shown.length < 40) {
        small.clearRect(0, 0, 4, 4);
        small.drawImage(picture, 0, 0, 4, 4);
        shown.push(small.getImageData(0, 0, 4, 4).data.reduce((sum, v) => sum + v, 0));
      }
      return show.call(this, picture);
    };
  }, chip);
  await page.goto('/web/?open=/examples/Tilt-Garden.softn');
  await needs3D(page);
  const shown = () => page.evaluate(() => (window as unknown as { shown: number[] }).shown);
  await expect.poll(async () => (await shown()).length, { timeout: 90_000 }).toBeGreaterThan(5);
  // Lost graphics hand over a picture with nothing in it.
  expect((await shown()).filter(sum => sum === 0)).toEqual([]);
});
