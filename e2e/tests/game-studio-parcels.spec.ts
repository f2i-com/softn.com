import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { keepShadowRoots, textIn } from '../helpers/container';

test('reverse the Split Conveyor and route four parcels into matching chutes in ZIPP', async ({ page }) => {
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2') &&
    typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(1,1).getContext('webgl2'))), 'Requires WebGL 2.');
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  const message = () => expect.poll(() => textIn(page, '#message'), { timeout: 30000 });
  const score = () => expect.poll(() => textIn(page, '#score'), { timeout: 20000 });
  await click('Project menu');
  const chooser = page.waitForEvent('filechooser');
  await click('Open project');
  await (await chooser).setFiles(resolve('examples/game-studio/Split-Conveyor.game.json'));
  await expect(page.getByText('Split Conveyor', { exact: true }).first()).toBeVisible();
  await page.locator('button.node').filter({ hasText: 'Mint · parcel 1' }).click();
  await expect(page.getByLabel('Lock motion Z')).toBeChecked();
  await expect(page.getByLabel('Lock spin X')).toBeChecked();
  await expect(page.getByLabel('Lock spin Z')).not.toBeChecked();
  // The scene has the same name as its belt.
  await page.locator('button.node[title="belt"]').click();
  await expect(page.getByLabel('Surface velocity (units/s) X')).toHaveValue('0');
  await click('Play');
  for (const [i, key] of ['a','d','d','a'].entries()) {
    // Release after each score and wait until the next load is armed,
    // including two successive loads sent in the same direction.
    await message().toContain(key === 'a' ? 'Send it left' : 'Send it right');
    await page.keyboard.down(key);
    try { await score().toBe((i + 1) + ' / 4'); }
    finally { await page.keyboard.up(key); }
  }
  await message().toContain('All parcels delivered!');
  await page.keyboard.press('r');
  await score().toBe('0 / 4');
  await message().toContain('Send it left');
});
