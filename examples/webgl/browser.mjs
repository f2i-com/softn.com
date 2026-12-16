// Exercise the packed application in a real ZIPP worker. All requests use local files.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const runtime = fileURLToPath(new URL('../../packages/@softn/container/dist/runtime/', import.meta.url));
const bundle = fileURLToPath(new URL('Prism.softn', import.meta.url));
const origin = 'http://127.0.0.1:4490';

for (const [query, expected, args] of [
  ['', 'WebGL 2', ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']],
  ['?version=1', 'WebGL 1', ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']],
  ['', 'WebGL unavailable · Canvas 2D', ['--disable-gpu', '--disable-webgl', '--disable-software-rasterizer']],
]) {
  test(expected, { timeout: 30_000 }, async (t) => {
    const browser = await chromium.launch({ args });
    t.after(() => browser.close());
    const page = await browser.newPage({ serviceWorkers: 'block' });
    const requested = new Set();
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      requested.add(url.pathname);
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<div id="mount"></div>' });
      if (url.pathname === '/Prism.softn') return route.fulfill({ path: bundle });
      const file = path.resolve(runtime, '.' + url.pathname);
      return file.startsWith(runtime) ? route.fulfill({ path: file }) : route.abort();
    });
    await page.goto(origin);
    const result = await page.evaluate(async (query) => {
      const { mountSoftNContainer } = await import('/softn.js');
      const mount = document.getElementById('mount');
      const handle = await mountSoftNContainer(mount, {
        source: '/Prism.softn', initialPath: '/index.html' + query, runtimeUrl: '/',
        isolation: 'worker', permissionMode: 'deny',
      });
      try {
        // Sample the host's transferred frame independently of the guest's status text.
        const sample = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        const pixel = (x, y) => Array.from(sample.getImageData(x, y, 1, 1).data);
        const deadline = performance.now() + 10_000;
        while (performance.now() < deadline) {
          await new Promise(requestAnimationFrame);
          const canvas = handle.shadowRoot.querySelector('#scene');
          if (!canvas) continue;
          sample.drawImage(canvas, 0, 0, 300, 150);
          const center = pixel(150, 75);
          if (center[3]) return {
            status: handle.shadowRoot.querySelector('#status').textContent,
            closed: mount.shadowRoot === null, center, corner: pixel(5, 5),
          };
        }
        throw Error('No frame. ' + handle.shadowRoot.querySelector('#status')?.textContent);
      } finally {
        handle.dispose();
      }
    }, query);
    assert.ok(requested.has('/container-worker.js') && requested.has('/engines/zipp-javascript-lite.wasm'));
    assert.equal(result.closed, true);
    assert.equal(result.status, expected);
    assert.deepEqual(result.corner, [12, 20, 39, 255]);
    assert.ok(result.center.every((v, i) => Math.abs(v - [144, 168, 246, 255][i]) <= 2), String(result.center));
  });
}
