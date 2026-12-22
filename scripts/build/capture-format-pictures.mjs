// Takes the pictures of the demos of other formats from the demos themselves: one of each for /runtimes, which
// stands where the demo runs until somebody presses Play, and five smaller ones for the front page.
// Run against a local site that serves /runtimes and /examples/ and has the add-ons:
// SOFTN_E2E_URL=http://127.0.0.1:1421 node scripts/build/capture-format-pictures.mjs [demo-id ...]
// Requires Playwright Chromium. Site builds use the checked-in pictures.
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const origin = process.env.SOFTN_E2E_URL || 'http://127.0.0.1:1421';
const output = fileURLToPath(new URL('../../apps/softn-site/src/previews/formats/', import.meta.url));
const MAX_BYTES = 60_000;

/** For the front page: the part of the demo's own screen that says what it is, 4 by 3, in CSS pixels. */
const CARDS = {
  'brick-breaker': { name: 'flash', box: [169, 62, 620, 465] },
  'office-excel-invoice': { name: 'excel', box: [0, 144, 552, 414] },
  'office-access-crm': { name: 'access', box: [222, 60, 560, 420] },
  'dotnet-budget-studio': { name: 'dotnet', box: [0, 0, 700, 525] },
  'android-pocket-pulse': { name: 'android', box: [0, 6, 360, 270] },
};

mkdirSync(output, { recursive: true });
const only = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2, colorScheme: 'light' });

  /** Part of a screenshot as a WebP no larger than MAX_BYTES. */
  const save = async (png, name, width, box) => {
    const webp = await page.evaluate(async ({ png, width, box, max }) => {
      const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + png)).blob());
      const [x, y, w, h] = box ? box.map((n) => n * devicePixelRatio) : [0, 0, image.width, image.height];
      const canvas = new OffscreenCanvas(width, Math.round((width * h) / w));
      const context = canvas.getContext('2d');
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, x, y, w, h, 0, 0, canvas.width, canvas.height);
      for (let quality = 0.86; ; quality -= 0.06) {
        const blob = await canvas.convertToBlob({ type: 'image/webp', quality });
        if (blob.size > max && quality > 0.3) continue;
        const bytes = new Uint8Array(await blob.arrayBuffer());
        return { size: bytes.length, height: canvas.height, data: btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')) };
      }
    }, { png: png.toString('base64'), width, box, max: MAX_BYTES });
    if (webp.size > MAX_BYTES) throw new Error(`${name} is ${webp.size} bytes`);
    writeFileSync(`${output}${name}.webp`, Buffer.from(webp.data, 'base64'));
    console.log(`${name}.webp ${width}x${webp.height} ${(webp.size / 1024).toFixed(1)} KB`);
  };

  await page.goto(origin + '/runtimes');
  await page.locator('.demo-list').first().waitFor();
  const demos = await page.locator('.demo-list [role="tab"]').evaluateAll((tabs) => tabs.map((tab) => tab.id.replace('demo-tab-', '')));
  for (const id of demos) {
    if (only.length > 0 && !only.includes(id)) continue;
    await page.goto(origin + '/runtimes');
    const tab = page.locator(`#demo-tab-${id}`);
    await tab.click();
    const section = page.locator('section', { has: tab });
    await section.locator('.demo-stage[data-live="true"]').waitFor({ timeout: 120_000 });
    // The program itself, or the whole stage where it fills that.
    const screen = section.locator('.demo-screen');
    await page.waitForTimeout(6000);
    await page.mouse.move(2, 2);
    const png = await screen.screenshot();
    const { width, height } = await screen.boundingBox();
    // Without its outermost pixel, where the stage's border comes through.
    await save(png, `stage-${id}`, Math.round(Math.min(width * 1.5, 1200)), [1, 1, width - 2, height - 2]);
    if (CARDS[id]) await save(png, `card-${CARDS[id].name}`, 480, CARDS[id].box);
  }
} finally {
  await browser.close();
}
