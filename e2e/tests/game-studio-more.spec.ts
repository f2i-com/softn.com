import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { keepShadowRoots, textIn } from '../helpers/container';

test.beforeEach(async ({ page }) => {
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2') &&
    typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(1,1).getContext('webgl2'))), 'Requires WebGL 2.');
});

const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
const message = (page: Page) => expect.poll(() => textIn(page, '#message'), { timeout: 30000 });

test('edit Sun Chaser IK and guide the stretched flower through all three raindrops', async ({ page }) => {
  await click(page, 'Project menu');
  await click(page, 'Import Blender');
  await page.getByRole('button', { name: /Try Sun Chaser/ }).click();
  await expect(page.getByText('3 live constraints')).toBeVisible();
  await click(page, 'Open converted scene');
  await page.locator('button.node').filter({ hasText: /^Sprout$/ }).click();
  const cap = page.getByLabel('Max length', { exact: true });
  await expect(cap).toHaveValue('10');
  await expect(page.getByRole('button', { name: 'IK Lock X' })).toHaveAttribute('aria-pressed','true');
  await expect(page.getByLabel('IK max Z')).toHaveValue('83');
  await page.getByLabel('IK joint', { exact: true }).selectOption({ label: 'Stem' });
  await expect(page.getByLabel('Stretch value')).toHaveValue('0.79');
  await page.getByLabel('Stretch value').fill('0.9');
  await cap.fill('1.8');
  const stack = page.getByLabel('Constraint stack');
  await stack.selectOption('1');
  await expect(page.getByLabel('Lock axis Z')).toHaveValue('1');
  await stack.selectOption('0');
  await expect(cap).toHaveValue('1.8');
  await click(page, 'Play');
  await message(page).toContain('Reach left for rain');
  await page.keyboard.down('ArrowLeft');
  try { await message(page).toContain('Sweep right'); }
  finally { await page.keyboard.up('ArrowLeft'); }
  await page.keyboard.down('ArrowRight');
  try { await message(page).toContain('Garden watered!'); }
  finally { await page.keyboard.up('ArrowRight'); }
  await expect.poll(() => textIn(page, '#score')).toContain('3 / 3');
});

test('edit Candy Tower ribbons and bent canes and play the evaluated meshes in ZIPP', async ({ page }) => {
  const select = (name: string) => page.locator('button.node').filter({ hasText: name }).click();
  await click(page, 'Project menu');
  await click(page, 'Import Blender');
  await page.getByRole('button', { name: /Try Candy Tower/ }).click();
  await expect(page.getByText('35 with modifiers')).toBeVisible();
  await click(page, 'Open converted scene');
  await select('Berry ribbon');
  await expect(page.getByLabel('Iterations')).toHaveValue('2');
  await page.getByLabel('Steps', { exact: true }).fill('32');
  await expect(page.getByText(/650 result vertices/)).toBeVisible();
  await select('Right cane');
  await expect(page.getByLabel('Deform method')).toHaveValue('twist');
  await page.locator('.modifier-name').last().click();
  await expect(page.getByLabel('Deform method')).toHaveValue('bend');
  await page.getByLabel('Angle °', { exact: true }).fill('90');
  await click(page, 'Script');
  await page.getByLabel('Game script').fill(`export function update(game) {
    const ribbon = game.project.nodes.find(n => n.name === 'Berry ribbon');
    const cane = game.project.nodes.find(n => n.name === 'Right cane');
    const lastRing = cane.mesh.vertices.slice(-11);
    if (ribbon.mesh.vertices.length === 650 && lastRing.every(v => v[1] > .2) &&
        !ribbon.modifiers && !cane.modifiers) {
      document.getElementById('message').textContent = 'Spirals and hooks';
    }
  }`);
  await click(page, 'Play');
  await message(page).toBe('Spirals and hooks');
});

test('stack all three resting loads until they make contact and sleep', async ({ page }) => {
  await click(page, 'Project menu');
  const chooser = page.waitForEvent('filechooser');
  await click(page, 'Open project');
  await (await chooser).setFiles(resolve('examples/game-studio/Resting-Loads.game.json'));
  await expect(page.getByText('Resting Loads', { exact: true }).first()).toBeVisible();
  await click(page, 'Play');
  await message(page).toContain('Space to drop');
  for (let count = 1; count <= 3; count++) {
    await page.keyboard.down('Space');
    try { await message(page).not.toContain('Space to drop'); }
    finally { await page.keyboard.up('Space'); }
    await expect.poll(() => textIn(page, '#score'), { timeout: 20000 }).toContain(count + ' / 3');
  }
  await message(page).toContain('Cargo secured!');
});

test('play the Echo Garden binary Godot scene and its inherited encore round', async ({ page }) => {
  await click(page, 'Project menu');
  await click(page, 'Import Godot');
  await page.getByRole('button', { name: /Try Echo Garden/ }).click();
  await expect(page.getByLabel('Entry scene')).toHaveValue('Echo-Garden/garden.scn');
  await expect(page.getByText('Script included')).toBeVisible();
  await click(page, 'Open converted scene');
  await click(page, 'Play');
  await message(page).toContain('Repeat with arrows');
  for (const key of ['ArrowLeft','ArrowRight','ArrowUp','ArrowRight']) {
    await page.keyboard.press(key, { delay: 250 });
  }
  await message(page).toContain('Garden in bloom!');
  await page.keyboard.down('Space');
  try { await message(page).toContain('Encore'); }
  finally { await page.keyboard.up('Space'); }
  await message(page).toContain('Repeat with arrows');
  for (const key of ['ArrowRight','ArrowUp','ArrowRight','ArrowLeft']) {
    await page.keyboard.press(key, { delay: 250 });
  }
  await message(page).toContain('Encore complete!');
});
