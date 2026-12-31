import { test, expect } from '@playwright/test';
import { needs3D } from '../helpers/graphics';

test.beforeEach(async ({ page }) => {
  await page.goto('/game/');
  await expect(page.getByRole('button', { name: 'Project menu' })).toBeVisible();
});

test('search the library, switch game, undo, and filter and navigate a scene', async ({ page }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Project menu').click();
  await button('Browse examples').click();
  const gallery = page.getByRole('dialog', { name: 'Game examples' });
  const first = gallery.locator('img').first();
  await expect.poll(() => first.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(gallery.getByText('Maple Shrine', { exact: true })).toBeInViewport();
  await button('Physics').click();
  await gallery.getByRole('searchbox').fill('cloth');
  await expect(button('Open Silk Sky')).toBeVisible();
  await gallery.getByRole('searchbox').fill('no such example');
  await button('Clear filters').click();
  await button('Open Amber Run').click();
  await expect(button('Project menu')).toContainText('Amber Run');
  await button('Backend').click();
  await expect(page.getByLabel('Backend handler')).toBeVisible();
  await button('Undo (Ctrl+Z)').click();
  await expect(button('Project menu')).toContainText('Maple Shrine');
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Fox');
  await expect(page.locator('.tree-list .row.child')).toHaveCount(12);
  await page.getByLabel('Search objects').fill('player');
  await expect(page.locator('.tree-list .row.child')).toHaveCount(1);
  await expect(page.locator('.tree-list .row.child')).toHaveText('Fox');
  await page.getByLabel('Search objects').clear();
  await button('Filter objects').click();
  await button('Pickup').click();
  await expect(page.locator('.tree-list .row.child')).toHaveCount(5);
  await page.getByLabel('Search objects').fill('coin0');
  await page.getByLabel('Search objects').press('Enter');
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Coin 1');
  await button('Jump to section').click();
  await button('Physics').click();
  await expect(page.locator('.inspector summary').filter({ hasText: /^Physics$/ }).first()).toBeInViewport();
  await button('Collapse assets').click();
  await expect(page.locator('.cards')).toBeHidden();
  await button('Ready-made').click();
  await expect(page.locator('.cards')).toBeVisible();
});

test('mobile drawers, code editing and landscape orientation keep the project usable', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await click('Scene tree');
  await click('Scene settings');
  await expect(page.locator('.inspector')).toBeVisible();
  await click('Jump to section');
  await expect(page.getByRole('button', { name: 'Game camera', exact: true })).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(page.locator('.inspector')).toBeVisible();
  // Tap the exposed backdrop to the left of the inspector.
  await page.getByRole('button', { name: 'Close panel' }).click({ position: { x: 10, y: 60 } });
  await click('Script');
  const source = page.getByLabel('Game script');
  const code = 'export function start(game) {\n  game.speed = 2;\n}';
  await source.fill(code);
  await expect(page.locator('.source-colors')).toHaveText(code);
  await page.setViewportSize({ width: 820, height: 344 });
  await expect.poll(() => source.evaluate(el => el.clientHeight)).toBeGreaterThan(140);
  await expect(source).toHaveValue(code);
  await page.reload();
  await click('Script');
  await expect(source).toHaveValue(code);
  await click('Scene');
  await click('Show assets');
  await click('Ready-made');
  await expect(page.getByTitle('Add Butterfly')).toBeVisible();
});

test('keyboard navigation and undo keep each example’s backend with its own project', async ({ page }) => {
  const menu = page.getByRole('button', { name: 'Project menu' });
  const backend = page.getByRole('button', { name: 'Backend', exact: true });
  await page.keyboard.press('?');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  await page.keyboard.press('Escape');
  await menu.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'New scene' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();

  for (const [term, title] of [['xdb', 'Amber Run'], ['maple', 'Maple Shrine']]) {
    await page.keyboard.press('Control+k');
    const search = page.getByLabel('Search examples');
    await search.fill(term);
    if (term === 'xdb') {
      // Both projects now save to XDB. Enter opens only an unambiguous result.
      await expect(page.getByRole('button', { name: 'Open Skybound', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Open Amber Run', exact: true })).toBeVisible();
      await search.press('Enter');
      await expect(search).toBeFocused();
      await search.fill('xdb amber');
    }
    await search.press('Enter');
    await expect(menu).toContainText(title);
    await backend.click();
    if (term === 'xdb') await expect(page.getByLabel('Backend handler')).toBeVisible();
    else await expect(page.getByRole('button', { name: 'Add backend' })).toBeVisible();
  }
  await page.keyboard.press('Control+z');
  await expect(menu).toContainText('Amber Run');
  await backend.click();
  await expect(page.getByLabel('Backend handler')).toBeVisible();
  await page.keyboard.press('Control+Shift+z');
  await expect(menu).toContainText('Maple Shrine');
  await backend.click();
  await expect(page.getByRole('button', { name: 'Add backend' })).toBeVisible();
});

test('expand a filtered quick search into the gallery and choose a result by keyboard', async ({ page }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Project menu').click();
  await page.getByLabel('Find an example').fill('cloth');
  await button('Browse examples').click();
  const search = page.getByLabel('Search examples');
  await expect(search).toHaveValue('cloth');
  await expect(search).toBeFocused();
  await search.press('ArrowDown');
  await expect(button('Open Silk Sky')).toBeFocused();
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 820, height: 344 });
  await page.keyboard.press('Control+k');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await expect(button('Open Maple Shrine')).toBeInViewport({ ratio: 1 });
});

test('rotate a logic graph and undo while debugging on a phone', async ({ page }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Logic').click();
  await button('Try a sprint example').click();
  await page.setViewportSize({ width: 320, height: 600 });
  const nodes = page.locator('.logic-node');
  await expect(nodes).toHaveCount(4);
  for (const node of await nodes.all()) await expect(node).toBeInViewport({ ratio: 1 });
  await button('Output · Set speed').first().press('Enter');
  await button('Input · Key held?').press('Enter');
  await expect(page.getByText(/wire would create a loop/)).toBeVisible();
  await button('Debug').click();
  await expect(button('Scene tree')).toBeHidden();
  await expect(button('Inspector')).toBeHidden();
  await expect(button('Frame all nodes')).toBeVisible();
  await expect(button('End debug')).toBeInViewport({ ratio: 1 });
  await button('Undo (Ctrl+Z)').click();
  await expect(page.locator('.logic-lab')).toBeHidden();
  await expect(button('Try a sprint example')).toBeVisible();
  await expect(button('Scene tree')).toBeVisible();
  await button('Redo (Ctrl+Y)').click();
  await expect(button('Debug')).toBeVisible();
  await expect(nodes).toHaveCount(4);
});

test('try Manta School without replacing the open draft, then edit and undo', async ({ page }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Project menu').click();
  await button('Browse examples').click();
  const search = page.getByRole('dialog', { name: 'Game examples' }).getByRole('searchbox');
  await search.fill('reef');
  const play = button('Play Manta School');
  await play.click();
  await expect(page.locator('.now-playing')).toHaveText('Manta School');
  await expect(page.locator('.player .loading')).toHaveCount(0, { timeout: 30000 });
  await button('Pause game').click();
  await button('Resume game').click();
  await expect(button('Pause game')).toBeVisible();
  await button('Stop').click();
  await expect(search).toHaveValue('reef');
  await expect(button('Project menu')).toContainText('Maple Shrine');
  await play.click();
  await button('Edit example').click();
  await expect(button('Project menu')).toContainText('Manta School');
  await button('Undo (Ctrl+Z)').click();
  await expect(button('Project menu')).toContainText('Maple Shrine');
});

test('the bar of the site is over the studio, and leaves a phone on its side to the scene', async ({ page }) => {
  const bar = page.getByRole('navigation', { name: 'SoftN', exact: true });
  const box = async (selector: string) => (await page.locator(selector).boundingBox())!;
  const menu = page.getByRole('button', { name: 'Project menu' });
  for (const [width, height] of [[1280, 800], [768, 1024], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(async () => (await box('.softn-bar')).height).toBe(48);
    const studio = await box('main');
    expect([studio.y, studio.height, studio.width], `${width} px`).toEqual([48, height - 48, width]);
    // What opens in the window opens under the bar and is whole.
    await menu.click();
    const list = await box('.file .options');
    expect(list.y).toBeGreaterThanOrEqual((await box('.file > button')).y + (await box('.file > button')).height);
    expect(list.y + list.height).toBeLessThanOrEqual(height);
    await page.keyboard.press('Escape');
  }
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(bar).toBeHidden();
  expect((await box('main')).height).toBe(390);
  await menu.click();
  await expect(page.getByRole('link', { name: 'SoftN home' })).toHaveAttribute('href', /\/$/);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(bar).toBeVisible();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(bar).toBeHidden();
  expect((await box('main')).height).toBe(800);
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(bar).toBeVisible();
});

test('the studio is in the theme of the site, and its scene is dark in both', async ({ page, context }) => {
  await needs3D(page);
  const ground = (selector: string) => page.locator(selector).first().evaluate(el => {
    const [r, g, b] = getComputedStyle(el).backgroundColor.match(/[\d.]+/g)!.map(Number);
    return (r + g + b) / 3 > 128 ? 'light' : 'dark';
  });
  const all = async () => [await ground('main'), await ground('.inspector'), await ground('.canvas-frame'), await ground('.toolbox')];
  await page.evaluate(() => localStorage.setItem('softn.site.theme', 'light'));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('.toolbox')).toBeVisible();
  expect(await all()).toEqual(['light', 'light', 'dark', 'dark']);
  await page.getByRole('button', { name: 'Switch to dark mode' }).click();
  expect(await all()).toEqual(['dark', 'dark', 'dark', 'dark']);
  // Another tab of the site, while a game plays and there is no bar.
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  const other = await context.newPage();
  await other.goto('/game/');
  await other.getByRole('button', { name: 'Switch to light mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('there is room to draw a sprite on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const button = (name: string | RegExp) => page.getByRole('button', { name });
  await button('Project menu').click();
  await button('New scene').click();
  await button(/2D platformer/).click();
  await button(/Edit sprites|Draw pictures/).first().click();
  const area = page.locator('.sprite-area');
  await expect.poll(async () => (await area.boundingBox())!.height).toBeGreaterThan(250);
  await expect.poll(async () => (await area.locator('canvas').boundingBox())!.width).toBeGreaterThan(200);
  // The list of sheets above it is whole as well.
  expect(await page.locator('.sprite-body > nav').evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
});
