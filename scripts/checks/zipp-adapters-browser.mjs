/**
 * Run a combined website with signed packs on loopback, then run
 *   SOFTN_E2E_URL=http://127.0.0.1:1503 node scripts/checks/zipp-adapters-browser.mjs
 *
 * By default test the installed signed releases. With --working-tree and
 * sibling repositories, in a fresh Chromium context replace adapter JS with
 * its working tree source. All other files (including WASM and workers) come
 * from the site. Nothing is written to the staged packs or the user's profile.
 * Run runtime-extensions.spec.ts separately to check published adapters.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { repoRoot } from '../lib/paths.mjs';

const site = new URL(process.env.SOFTN_E2E_URL || 'http://127.0.0.1:1503');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(site.hostname) && ['http:', 'https:'].includes(site.protocol),
  'Use a local SoftN site for working tree adapter checks');
const adapterUrl = /\/(?:extensions|zipp-updates)\/(zipp-(?:android|dotnet|flash))\/([^/]+)\/adapters\/softn-adapter\.js$/;
const workingTree = process.argv.includes('--working-tree');
const lock = JSON.parse(fs.readFileSync(path.join(repoRoot, 'extensions.lock.json'), 'utf8'));
console.log(workingTree ? 'Using local adapter overrides' : 'Checking deployed adapters against the release pins');
const browser = await chromium.launch();

try {
  const page = await browser.newPage({ viewport: { width: 990, height: 745 }, serviceWorkers: 'block' });
  const seen = new Set();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.on('response', response => {
    const url = new URL(response.url());
    const match = adapterUrl.exec(url.pathname);
    if (!match || url.origin !== site.origin) return;
    const [, id, version] = match;
    if (!response.ok() || (!workingTree && version !== lock.runtimes[id].version)) {
      errors.push('Unexpected adapter response ' + response.status() + ' ' + url.pathname);
    }
    seen.add(id);
  });
  if (workingTree) {
    await page.route(url => url.origin === site.origin && adapterUrl.test(url.pathname), async route => {
      const id = adapterUrl.exec(new URL(route.request().url()).pathname)[1];
      const file = path.resolve(repoRoot, '..', id, 'web/adapters/softn-adapter.js');
      await route.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(file) });
    });
  }

  // The container uses closed shadow roots. Keep references to the mounted
  // controls and inspect what the Android canvas actually drew after reload.
  await page.addInitScript(() => {
    const roots = [];
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init) {
      const root = attach.call(this, init);
      roots.push(root);
      return root;
    };
    window.mounted = selector => {
      for (const root of roots) {
        const el = root.querySelector(selector);
        if (el?.isConnected) return el;
      }
      return null;
    };
    const draw = CanvasRenderingContext2D.prototype.fillText;
    window.drawn = new Set();
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      window.drawn.add(text);
      return draw.call(this, text, ...args);
    };
  });

  const open = async file => {
    await page.goto(new URL('/web/?open=/examples/' + file + '.softn', site).href);
    await page.waitForFunction(() => window.mounted('canvas') || window.mounted('input'));
    await page.locator('.softn-runner-boot').waitFor({ state: 'detached' });
  };

  await open('DotnetOrderCalc');
  await page.waitForFunction(() => window.mounted('input')?.getBoundingClientRect().width > 0);
  assert.ok(seen.has('zipp-dotnet'));
  assert.deepEqual(errors, []);
  console.log('PASS .NET rendered a native form');

  await open('BrickBreaker');
  await page.waitForFunction(() => {
    const canvas = window.mounted('canvas');
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    const pixels = new Uint32Array(data.buffer);
    return pixels.some(pixel => pixel !== pixels[0]);
  });
  assert.ok(seen.has('zipp-flash'));
  assert.deepEqual(errors, []);
  console.log('PASS Flash rendered a nonempty SWF frame');

  await open('AndroidNotes');
  await page.waitForFunction(() => window.drawn.has('Add'));
  assert.ok(seen.has('zipp-android'));
  const bounds = await page.evaluate(() => window.mounted('canvas').getBoundingClientRect().toJSON());
  // EditText then Add, in the sample application's 360 x 640 logical space.
  const tap = (x, y) => page.mouse.click(bounds.x + bounds.width * x / 360, bounds.y + bounds.height * y / 640);
  await tap(110, 138);
  await page.waitForFunction(() => window.mounted('input')?.matches(':focus'));
  const task = 'SoftN adapter check';
  await page.keyboard.type(task);
  await page.waitForFunction(value => window.mounted('input').value === value, task);
  // Count only future draws, so the input's text cannot pass for a saved row.
  await page.evaluate(() => window.drawn.clear());
  await tap(308, 138);
  await page.waitForFunction(value => window.drawn.has(value) && [...window.drawn].some(t => t.includes('4 tasks')), task);
  const key = await page.evaluate(() => Object.keys(localStorage).find(k => k.endsWith(':zipp-android:state:v1')));
  assert.match(key, /^softn:[\da-f]{64}:v2:softn-ext:zipp-android:state:v1$/);
  await page.reload();
  await page.waitForFunction(value => window.drawn.has(value) && [...window.drawn].some(t => t.includes('4 tasks')), task);
  assert.deepEqual(errors, []);
  console.log('PASS Android Notes accepted keyboard input and restored the new SQLite task after reload');
} finally {
  await browser.close();
}
