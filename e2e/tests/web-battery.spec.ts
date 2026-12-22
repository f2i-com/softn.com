/**
 * What a web container answers an app, against what this browser answers the same script.
 *
 * The scripts are the container's own (packages/@softn/container/test/web-battery): some 280
 * small things an app asks of the page it is in. Each is run twice here, in a plain page and
 * as an app opened in the built runtime, and the two answers are compared. A check whose
 * answer is known to differ is in known-differences.json, with why.
 *
 * The unit suite compares the container in jsdom with the answers Chromium gave before; to
 * write those anew after a check is added or changed:
 *
 *   SOFTN_BATTERY_RECORD=1 npx playwright test web-battery --project=chromium
 */
import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { containerBundle } from '../helpers/bundle';
import { keepShadowRoots, openBundle } from '../helpers/container';

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../packages/@softn/container/test/web-battery');
const read = (name: string): string => fs.readFileSync(path.join(HERE, name), 'utf8');
const known = JSON.parse(read('known-differences.json')) as Record<string, Record<string, string>>;
const ANSWERS = path.join(HERE, 'chromium-answers.json');
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8' };

const filesOf = (set: string): Record<string, string> => ({
  ...(JSON.parse(read('files.json')) as Record<string, string>),
  'index.html': read('page.html').replaceAll('BATTERY', set),
  'harness.js': read('harness.js'),
  [`${set}.js`]: read(`${set}.js`),
});

for (const set of ['basics', 'more', 'parts']) {
  test(`the same script answers alike in a page and in a web container: ${set}`, async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'where browsers differ, a container answers as Chromium does');
    test.setTimeout(180_000);
    const files = filesOf(set);

    const plain = await context.newPage();
    await plain.route('**/battery-page/**', async (route) => {
      const url = new URL(route.request().url());
      const name = url.pathname.split('/battery-page/')[1] || 'index.html';
      const body = files[name];
      await route.fulfill(body === undefined ? { status: 404, body: '' } : { status: 200, contentType: TYPES[path.extname(name)], body: route.request().method() === 'HEAD' ? '' : body });
    });
    await plain.goto('/battery-page/');
    const native = JSON.parse((await plain.locator('#result').textContent({ timeout: 60_000 }))!) as Record<string, string>;
    await plain.close();

    if (process.env.SOFTN_BATTERY_RECORD) {
      const answers = JSON.parse(fs.readFileSync(ANSWERS, 'utf8')) as Record<string, Record<string, string>>;
      fs.writeFileSync(ANSWERS, JSON.stringify({ ...answers, [set]: native }, null, 1) + '\n');
    }

    // An app that sets no colour is drawn in the site's text colour, and told so. The plain page's is black.
    await page.addInitScript(() => addEventListener('DOMContentLoaded', () => {
      const black = document.createElement('style');
      black.textContent = 'body, body * { color: #000 !important }';
      document.head.append(black);
    }));
    await keepShadowRoots(page);
    await openBundle(page, `${set}.softn`, containerBundle(files));
    const said = () => page.evaluate(() =>
      ((window as unknown as { __softnRoots?: ShadowRoot[] }).__softnRoots ?? []).map((root) => root.querySelector('#result')?.textContent ?? '').join(''));
    await expect.poll(said, { timeout: 90_000, message: 'the battery ran in the container' }).not.toBe('');
    const mine = JSON.parse(await said()) as Record<string, string>;

    const compared = Object.keys(native).filter((name) => !(name in known[set]));
    // Something ran: a set with nothing left to compare would pass.
    expect(compared.length).toBeGreaterThan(50);
    const pick = (all: Record<string, string>) => Object.fromEntries(compared.map((name) => [name, all[name]]));
    expect(pick(mine)).toEqual(pick(native));
  });
}
