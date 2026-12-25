/**
 * A first visit to the Builder, and what comes back on the second.
 *
 * The Builder opened on eighteen lines of index.html. It asks what is to be
 * built, opens a finished app with the app running beside its code, and says
 * that it is saved on this device from the start. It closes a project without
 * taking it away: Undo has it back for ten seconds. The next visit goes
 * straight to the work.
 */
import { expect, test } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
import { watchConsole } from '../helpers/console';
import { clickIn, keepShadowRoots, textIn } from '../helpers/container';
import { BUILDER_DOWNLOAD, BUILDER_OPEN } from '../helpers/editors';

const PACKED = '#summary';

test('a first visit chooses an app, closes it, takes that back, and finds it on the next visit', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const log = watchConsole(page, testInfo);
  await keepShadowRoots(page);
  await page.goto('/builder/');
  const start = page.getByRole('heading', { level: 1, name: 'What do you want to build?' });
  await expect(start).toBeVisible();
  await page.getByRole('button', { name: /^Trail Pack/ }).click();

  // The code, and the app it makes running beside it.
  const project = page.getByRole('heading', { level: 1, name: 'Trail Pack', exact: true });
  await expect(project).toBeVisible();
  await expect(start).toHaveCount(0);
  const kept = page.getByText('Saved on this device', { exact: true }).first();
  await expect(kept).toBeVisible();
  const live = page.getByRole('button', { name: 'Live preview', exact: true });
  await expect(live).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => textIn(page, PACKED), { timeout: 60_000 }).toBe('0 of 5 packed');
  await clickIn(page, '#pack-water');
  await expect.poll(() => textIn(page, PACKED)).toBe('1 of 5 packed');

  const code = page.getByRole('textbox', { name: 'Edit app.js', exact: true });
  await code.fill((await code.inputValue()).replace('Water bottle', 'Two water bottles'));
  await expect(kept).toBeVisible();

  await page.getByRole('button', { name: 'More project actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Close project', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Close it', exact: true }).click();
  await expect(start).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(project).toBeVisible();
  await expect(code).toHaveValue(/Two water bottles/);

  // Put away, it stays away.
  await live.click();
  await expect(live).toHaveAttribute('aria-pressed', 'false');

  await page.getByRole('button', { name: BUILDER_DOWNLOAD, exact: true }).focus();
  await page.waitForTimeout(1_500);
  await page.reload();
  await expect(project).toBeVisible();
  await expect(start).toHaveCount(0);
  await expect(live).toHaveAttribute('aria-pressed', 'false');
  await expect(code).toHaveValue(/Two water bottles/);
  await log.attach('builder-start');
  expect(log.uncaught).toEqual([]);
});

test('a project with more in it than the browser’s text store holds comes back whole', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const log = watchConsole(page, testInfo);
  await keepShadowRoots(page);
  await page.goto('/builder/');
  const file = zipSync({
    'manifest.json': strToU8(JSON.stringify({ name: 'Heavy Sea', version: '1.0.0', engine: 2, main: 'index.html' })),
    'index.html': strToU8('<!doctype html><title>Heavy Sea</title><p id="summary">…</p><script src="app.js"></script>'),
    'app.js': strToU8("Promise.all(['assets/sea.png', 'land/north.bin'].map((path) => fetch(path).then((r) => r.arrayBuffer()))).then((files) => {\n  document.getElementById('summary').textContent = 'Found ' + files.map((file) => file.byteLength).join(' and ');\n});\n"),
    'assets/sea.png': new Uint8Array(6_000_000).fill(7),
    'land/north.bin': new Uint8Array(5_000_000).fill(9),
  });
  const choosing = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: BUILDER_OPEN }).click();
  await (await choosing).setFiles({ name: 'heavy-sea.softn', mimeType: 'application/zip', buffer: Buffer.from(file) });

  const project = page.getByRole('heading', { level: 1, name: 'Heavy Sea', exact: true });
  await expect(project).toBeVisible();
  await expect(page.getByText('Saved on this device', { exact: true }).first()).toBeVisible();
  await expect.poll(() => textIn(page, PACKED), { timeout: 60_000 }).toBe('Found 6000000 and 5000000');
  await page.reload();
  await expect(project).toBeVisible();
  await expect.poll(() => textIn(page, PACKED), { timeout: 60_000 }).toBe('Found 6000000 and 5000000');
  await expect(page.getByText('Saved on this device', { exact: true }).first()).toBeVisible();
  await log.attach('builder-start-large');
  expect(log.uncaught).toEqual([]);
});

test('on a phone the same choices open the app running, and the keyboard reaches each of them', async ({ page }) => {
  await keepShadowRoots(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/builder/');
  const app = page.getByRole('button', { name: /^Ratio Bar/ });
  await app.focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: /^Swatchbook/ })).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await app.press('Enter');
  await expect(page.getByRole('button', { name: 'Preview', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => textIn(page, '#water'), { timeout: 60_000 }).toBe('320 g');
});
