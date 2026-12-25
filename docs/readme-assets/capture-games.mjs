// Capture the example games and Game Studio for README.md, from a local
// build that has the examples in it (npm run build:site -- --with-demos).
// SOFTN_E2E_URL=http://127.0.0.1:1420 node docs/readme-assets/capture-games.mjs [Offshore ... studio]
// The games play themselves behind their titles: each picture is one frame of the game's own
// canvas, cut to the part that moves. Nothing is retouched.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const origin = process.env.SOFTN_E2E_URL || 'http://127.0.0.1:1420';
const output = process.env.CAPTURE_TO || fileURLToPath(new URL('./', import.meta.url));
mkdirSync(output, { recursive: true });
/** The second the frame is taken at, and what of the 1600 x 900 canvas is shown: x, y, width. */
const games = {
  Offshore: [26, 0, 0, 1600],
  'Snowcap-Sprint': [15, 400, 150, 1200],
  'Dune-Rally': [9.5, 400, 150, 1200],
  Skyport: [6, 400, 150, 1200],
  'Tilt-Garden': [3, 160, 0, 1440],
  'Motor-Works': [8, 400, 225, 1200],
  'Cargo-Drop': [12, 60, 30, 1440],
};
const WIDTH = 1120;
const chosen = process.argv.slice(2);
const wanted = (name) => chosen.length === 0 || chosen.includes(name);

// The games are drawn on the real graphics card, which a software renderer cannot keep up with.
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-gpu', '--ignore-gpu-blocklist'] });
const open = async (options) => {
  const context = await browser.newContext({ serviceWorkers: 'block', ...options });
  const page = await context.newPage();
  // A game's canvas is in a closed root of its own.
  await page.addInitScript(() => {
    const attach = Element.prototype.attachShadow;
    const roots = [];
    Element.prototype.attachShadow = function (init) { const root = attach.call(this, init); roots.push(root); return root; };
    window.gameCanvas = () => roots.flatMap((root) => [...root.querySelectorAll('canvas#view')]).find((one) => one.isConnected);
  });
  return page;
};

async function game(name, [second, x, y, width]) {
  const page = await open({ viewport: { width: 1600, height: 948 } });
  await page.goto(`${origin}/web/?open=/examples/${name}.softn`);
  await page.waitForFunction(() => window.gameCanvas()?.width > 480, null, { timeout: 60_000 });
  await page.waitForTimeout(4000 + second * 1000);
  const picture = await page.evaluate(([left, top, wide, to]) => new Promise((resolve, reject) => {
    const canvas = window.gameCanvas();
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = canvas.captureStream();
    video.onloadeddata = () => {
      const scale = canvas.width / 1600;
      const small = document.createElement('canvas');
      [small.width, small.height] = [to, Math.round((to * 9) / 16)];
      const c = small.getContext('2d');
      c.imageSmoothingQuality = 'high';
      c.drawImage(video, left * scale, top * scale, wide * scale, (wide * scale * 9) / 16, 0, 0, small.width, small.height);
      resolve(small.toDataURL('image/jpeg', 0.84).split(',')[1]);
    };
    video.onerror = reject;
    void video.play();
  }), [x, y, width, WIDTH]);
  writeFileSync(`${output}/game-${name.toLowerCase()}.jpg`, Buffer.from(picture, 'base64'));
  await page.context().close();
  console.log('Captured', name);
}

for (const [name, how] of Object.entries(games)) if (wanted(name)) await game(name, how);

if (wanted('studio')) {
  // The scene Game Studio opens with, and an example from its menu.
  for (const [example, file] of [[null, 'game-studio'], ['Skyport', 'game-studio-skyport']]) {
    const page = await open({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5, colorScheme: 'dark' });
    await page.goto(`${origin}/game/`);
    await page.locator('button.node').first().waitFor({ timeout: 60_000 });
    if (example) {
      await page.getByRole('button', { name: 'Project menu', exact: true }).click();
      await page.getByRole('button', { name: `Load ${example}`, exact: true }).click();
    }
    await page.waitForTimeout(8000);
    await page.screenshot({ path: `${output}/${file}.jpg`, type: 'jpeg', quality: 86, animations: 'disabled' });
    await page.context().close();
    console.log('Captured', file);
  }
}

await browser.close();
