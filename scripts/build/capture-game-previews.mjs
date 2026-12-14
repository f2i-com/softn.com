// Run against a local build that includes /web/ and /examples/.
// SOFTN_E2E_URL=http://127.0.0.1:1420 node scripts/build/capture-game-previews.mjs [Maple-Shrine ...]
// Requires Playwright Chromium and ffmpeg on PATH. Regular site builds use the checked-in clips.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const origin = process.env.SOFTN_E2E_URL || 'http://127.0.0.1:1420';
const output = fileURLToPath(new URL('../../apps/softn-site/src/previews/', import.meta.url));
mkdirSync(output, { recursive: true });
const paths = {
  'Maple-Shrine': [['', 350], ['ds', 520], ['d ', 480], ['w', 660], ['wa', 540], ['a', 730], ['s', 480], ['', 440]],
  'Amber-Run': [['', 350], ['w', 1560], ['d', 1000], ['', 730]],
  'Manta-School': [['w', 1500], ['wa', 850], ['w', 1250], ['wd', 1150], ['w', 500]],
};
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  for (const [file, moves] of Object.entries(paths)) {
    if (process.argv.length > 2 && !process.argv.slice(2).includes(file)) continue;
    const page = await browser.newPage({ viewport: { width: 640, height: 408 } });
    await page.addInitScript(() => {
      const attach = Element.prototype.attachShadow;
      window.roots = [];
      Element.prototype.attachShadow = function(init) {
        const root = attach.call(this, init);
        window.roots.push(root);
        return root;
      };
      window.gameCanvas = () => window.roots.flatMap(r => [...r.querySelectorAll('canvas#view')]).find(c => c.isConnected);
    });
    await page.goto(origin + '/web/?open=/examples/' + file + '.softn');
    await page.waitForFunction(() => window.gameCanvas()?.width >= 480 && window.roots.some(r => r.querySelector('#score')?.textContent));
    await page.waitForTimeout(1400);
    // Capture only the rendered scene, without the player's controls or audio.
    const { x, y } = await page.evaluate(() => {
      const canvas = window.gameCanvas();
      const box = canvas.getBoundingClientRect();
      const recorder = new MediaRecorder(canvas.captureStream(24), { mimeType: 'video/webm;codecs=vp8', videoBitsPerSecond: 5000000 });
      const parts = [];
      recorder.ondataavailable = e => parts.push(e.data);
      window.finish = () => new Promise(resolve => {
        recorder.onstop = () => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result.split(',')[1]);
          reader.readAsDataURL(new Blob(parts));
        };
        recorder.stop();
      });
      recorder.start();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    });
    await page.mouse.click(x, y);
    for (const [keys, duration] of moves) {
      for (const key of keys) await page.keyboard.down(key);
      await page.waitForTimeout(duration);
      for (const key of keys) await page.keyboard.up(key);
    }
    const data = await page.evaluate(() => window.finish());
    const result = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', 'pipe:0', '-an', '-vf',
      'fps=24,scale=512:288:force_original_aspect_ratio=increase,crop=512:288', '-c:v', 'libx264', '-preset', 'slow',
      '-crf', '23', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', output + file + '.mp4'],
      { input: Buffer.from(data, 'base64') });
    if (result.status !== 0) throw result.error ?? new Error(String(result.stderr));
    console.log('Captured ' + file);
    await page.close();
  }
} finally {
  await browser.close();
}
