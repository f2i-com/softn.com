import { test, type Page } from '@playwright/test';

/**
 * Leave a test out where the browser has no 3D for it, and say so.
 *
 * A game, and a 3D scene of a web app, is drawn on a canvas in a Worker, and a browser can have
 * WebGL 2 on a page and none there: the WebKit that Playwright drives on Linux is one. Asked of
 * the page, as the tests used to, it says yes, and each then waited a minute or more for a game
 * that had said it cannot start. `'page'` is for a test that draws on the page alone: the
 * editor's scene, or a shader by itself.
 *
 * Call it once a page of the site is open, whose rules a Worker of the test's own is under too.
 *
 * With SOFTN_E2E_3D=required a browser without 3D fails instead. The nightly run asks that of
 * Chromium and Firefox, which have it there: a machine that lost its graphics would otherwise
 * pass by leaving out every game.
 */
export async function needs3D(page: Page, where: 'worker' | 'page' = 'worker'): Promise<void> {
  if (await draws3D(page, where)) return;
  const reason = where === 'worker' ? 'This browser draws no 3D in a worker, where a game is drawn.' : 'This browser has no WebGL 2.';
  if (process.env.SOFTN_E2E_3D === 'required') throw new Error(reason + ' SOFTN_E2E_3D says it has to.');
  test.skip(true, reason);
}

export async function draws3D(page: Page, where: 'worker' | 'page' = 'worker'): Promise<boolean> {
  if (!(await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2'))))) return false;
  if (where === 'page') return true;
  return page.evaluate(() => {
    const code = "postMessage(typeof OffscreenCanvas === 'function' && Boolean(new OffscreenCanvas(1, 1).getContext('webgl2')))";
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    const worker = new Worker(url);
    return new Promise<boolean>((resolve, reject) => {
      worker.onmessage = ({ data }) => resolve(data === true);
      // Not an answer: the page would not start it.
      worker.onerror = (event) => reject(new Error('The Worker that asks for WebGL 2 did not start: ' + event.message));
    }).finally(() => {
      worker.terminate();
      URL.revokeObjectURL(url);
    });
  });
}
