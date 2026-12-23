// Run against a local build that includes /web/ and /examples/.
// SOFTN_E2E_URL=http://127.0.0.1:1420 node scripts/build/capture-game-previews.mjs [Offshore ...]
// Requires Playwright Chromium and ffmpeg on PATH. Regular site builds use the checked-in clips.
// For the recorded Skybound journey, run this script with the Skybound argument.
// Review the five cuts below before replacing the clip with a different playthrough.
import { chromium } from 'playwright';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const origin = process.env.SOFTN_E2E_URL || 'http://127.0.0.1:1420';
const output = fileURLToPath(new URL('../../apps/softn-site/src/previews/', import.meta.url));
mkdirSync(output, { recursive: true });

// These games play themselves behind their titles. Each cut is [levels done before, from second, to second, crop].
const played = {
  Offshore: [[0, 22, 30, '1600:900:0:0']],
  'Snowcap-Sprint': [[0, 3.4, 6.4, '1120:630:480:150'], [0, 13.9, 16.2, '1120:630:480:150'], [0, 19, 22.4, '1120:630:480:150']],
  'Dune-Rally': [[0, 0.2, 2, '1120:630:480:150'], [0, 8, 11, '1120:630:480:150'], [0, 2.4, 4.4, '1120:630:480:150'], [0, 27.6, 30.2, '1120:630:480:150']],
  Skyport: [[0, 4, 7.4, '1120:630:480:180'], [5, 5.4, 9.4, '1120:630:420:200']],
  'Motor-Works': [[0, 4, 11, '1200:675:400:225']],
  'Cargo-Drop': [[0, 10, 13.4, '1440:810:60:30'], [0, 22.6, 27, '1440:810:0:30']],
  'Tilt-Garden': [[2, 2, 4.8, '1360:765:170:30'], [5, 2, 4.8, '1360:765:150:0'], [7, 7, 10, '1360:765:120:40']],
  'Parcel-Express': [[3, 2, 6, '880:495:480:240'], [5, 3, 7, '880:495:660:300']],
};
// The still that stands where each clip will play. Needs no browser:
// node scripts/build/capture-game-previews.mjs --stills [path to Skybound-quay.png]
if (process.argv.slice(2).includes('--stills')) {
  const small = (file) => [file, fileURLToPath(new URL(`../../apps/softn-game/src/previews/${file}.jpg`, import.meta.url)), 'null'];
  // The big card's is a picture the recorded Skybound journey leaves in its dist, without the player's bar and the game's prompts.
  const quay = process.argv.find((arg) => arg.endsWith('Skybound-quay.png'))
    ?? fileURLToPath(new URL('../../examples/game-studio/skybound/dist/Skybound-quay.png', import.meta.url));
  for (const [file, picture, filter] of [['Skybound', quay, 'crop=960:540:232:78'], ...Object.keys(played).map(small)]) {
    const result = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', picture, '-vf', filter,
      '-c:v', 'libwebp', '-quality', file === 'Skybound' ? '58' : '74', '-compression_level', '6', output + file + '.webp']);
    if (result.status !== 0) throw result.error ?? new Error(String(result.stderr));
  }
  console.log('Made the stills');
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
    `[0:v]trim=start=${start}:end=${end},setpts=PTS-STARTPTS,crop=${box},scale=768:432:flags=lanczos[shot${i}]`);
  const joined = cuts.map((_, i) => `[shot${i}]`).join('') + `concat=n=${cuts.length}:v=1:a=0,fps=24`;
  const result = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', walk, '-an', '-filter_complex',
    [...shots, joined].join(';'), '-c:v', 'libx264', '-preset', 'slow', '-crf', '28', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', output + 'Skybound.mp4']);
  if (result.status !== 0) throw result.error ?? new Error(String(result.stderr));
  console.log('Captured Skybound');
}
const all = process.argv.length === 2, chosen = Object.entries(played).filter(([file]) => all || process.argv.slice(2).includes(file));
// The games are drawn on the real graphics card: a software renderer is too slow to film.
const browser = chosen.length ? await chromium.launch({ channel: 'chromium', args: ['--enable-gpu', '--ignore-gpu-blocklist'] }) : null;
const takes = mkdtempSync(join(tmpdir(), 'softn-previews-'));

/** The game's own picture, without the player's bar, the game's words or its sound. */
async function film(file, done, seconds) {
  const files = unzipSync(new Uint8Array(await (await fetch(origin + '/examples/' + file + '.softn')).arrayBuffer()));
  // The title shows the first level that is not done yet.
  const saved = { best: Array.from({ length: 8 }, (_, i) => i < done ? 30 : 0), stars: Array.from({ length: 8 }, (_, i) => i < done ? 3 : 0) };
  if (done) files['game.js'] = strToU8(`localStorage.setItem('${file.toLowerCase()}', '${JSON.stringify(saved)}');\n` + strFromU8(files['game.js']));
  const page = await browser.newPage({ viewport: { width: 1600, height: 948 } });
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
  await page.goto(origin + '/web/');
  await page.locator('input[type=file]').first().setInputFiles({ name: file + '.softn', mimeType: 'application/zip', buffer: Buffer.from(zipSync(files, { level: 1 })) });
  await page.waitForFunction(() => window.gameCanvas()?.width > 480, null, { timeout: 60000 });
  await page.waitForTimeout(4000);
  const data = await page.evaluate(ms => new Promise(resolve => {
    const recorder = new MediaRecorder(window.gameCanvas().captureStream(30), { mimeType: 'video/webm;codecs=vp9', videoBitsPerSecond: 18000000 });
    const parts = [];
    recorder.ondataavailable = e => parts.push(e.data);
    recorder.onstop = () => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.readAsDataURL(new Blob(parts));
    };
    recorder.start();
    setTimeout(() => recorder.stop(), ms);
  }), seconds * 1000);
  await page.close();
  const take = join(takes, file + '-' + done + '.webm');
  writeFileSync(take, Buffer.from(data, 'base64'));
  return take;
}
try {
  for (const [file, cuts] of chosen) {
    const levels = [...new Set(cuts.map(([done]) => done))], films = [];
    for (const done of levels) films.push(await film(file, done, Math.max(...cuts.filter(cut => cut[0] === done).map(cut => cut[2])) + 1));
    const shots = cuts.map(([done, start, end, box], i) =>
      `[${levels.indexOf(done)}:v]trim=start=${start}:end=${end},setpts=PTS-STARTPTS,crop=${box},scale=512:288:flags=lanczos,fps=24[shot${i}]`);
    const joined = cuts.map((_, i) => `[shot${i}]`).join('') + `concat=n=${cuts.length}:v=1:a=0`;
    const result = spawnSync('ffmpeg', ['-v', 'error', '-y', ...films.flatMap(take => ['-i', take]), '-an', '-filter_complex', [...shots, joined].join(';'),
      '-c:v', 'libx264', '-preset', 'slow', '-crf', file === 'Offshore' ? '30' : '27', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', output + file + '.mp4']);
    if (result.status !== 0) throw result.error ?? new Error(String(result.stderr));
    console.log('Captured ' + file);
  }
} finally {
  await browser?.close();
  rmSync(takes, { recursive: true, force: true });
}
