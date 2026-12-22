// Run against a local build that includes /web/ and /examples/.
// SOFTN_E2E_URL=http://127.0.0.1:1420 node scripts/build/capture-game-previews.mjs [Maple-Shrine ...]
// Requires Playwright Chromium and ffmpeg on PATH. Regular site builds use the checked-in clips.
// For the recorded Skybound journey, run this script with the Skybound argument.
// Review the five cuts below before replacing the clip with a different playthrough.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const origin = process.env.SOFTN_E2E_URL || 'http://127.0.0.1:1420';
const output = fileURLToPath(new URL('../../apps/softn-site/src/previews/', import.meta.url));
mkdirSync(output, { recursive: true });
// The still that stands where each clip will play. Needs no browser:
// node scripts/build/capture-game-previews.mjs --stills [path to Skybound-quay.png]
if (process.argv.slice(2).includes('--stills')) {
  const small = (file) => [file, fileURLToPath(new URL(`../../apps/softn-game/src/previews/${file}.jpg`, import.meta.url)), 'null'];
  // The big card's is a picture the recorded Skybound journey leaves in its dist, without the player's bar and the game's prompts.
  const quay = process.argv.find((arg) => arg.endsWith('Skybound-quay.png'))
    ?? fileURLToPath(new URL('../../examples/game-studio/skybound/dist/Skybound-quay.png', import.meta.url));
  for (const [file, picture, filter] of [['Skybound', quay, 'crop=960:540:232:78'], ...['Maple-Shrine', 'Amber-Run', 'Manta-School'].map(small)]) {
    const result = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', picture, '-vf', filter,
      '-c:v', 'libwebp', '-quality', file === 'Skybound' ? '58' : '74', '-compression_level', '6', output + file + '.webp']);
    if (result.status !== 0) throw result.error ?? new Error(String(result.stderr));
  }
  console.log('Made the four stills');
}
if (process.argv.slice(2).includes('Skybound')) {
  const walk = fileURLToPath(new URL('../../examples/game-studio/skybound/dist/Skybound-playthrough.webm', import.meta.url));
  // The real 1280 x 720 run includes the player's top bar, captions and prompts.
  // Sinder turns to the quay, the ship approaches Bellspire, then the courier
  // crosses its hanging bridge and reveals the restored beacon.
  const cuts = [
    [6.96, 7.68, '992:558:144:54'],
    [9.44, 11.04, '992:558:144:54'],
    [64.36, 66.76, '992:558:136:126'],
    [69.28, 71.12, '928:522:176:198'],
    [83.92, 85.44, '992:558:144:54'],
  ];
  const shots = cuts.map(([start, end, box], i) =>
    `[0:v]trim=start=${start}:end=${end},setpts=PTS-STARTPTS,crop=${box},scale=512:288[shot${i}]`);
  const join = cuts.map((_, i) => `[shot${i}]`).join('') + `concat=n=${cuts.length}:v=1:a=0,fps=24`;
  const result = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', walk, '-an', '-filter_complex',
    [...shots, join].join(';'), '-c:v', 'libx264', '-preset', 'slow', '-crf', '24', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', output + 'Skybound.mp4']);
  if (result.status !== 0) throw result.error ?? new Error(String(result.stderr));
  console.log('Captured Skybound');
}
const paths = {
  'Maple-Shrine': [['', 350], ['ds', 520], ['d ', 480], ['w', 660], ['wa', 540], ['a', 730], ['s', 480], ['', 440]],
  'Amber-Run': [['', 350], ['w', 1560], ['d', 1000], ['', 730]],
  'Manta-School': [['w', 1500], ['wa', 850], ['w', 1250], ['wd', 1150], ['w', 500]],
};
const chosen = Object.entries(paths).filter(([file]) => process.argv.length === 2 || process.argv.slice(2).includes(file));
const browser = chosen.length ? await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }) : null;
try {
  for (const [file, moves] of chosen) {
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
  await browser?.close();
}
