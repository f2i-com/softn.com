/**
 * The guides at /docs/ and the product bar that links to them.
 *
 * /docs/ is static pages generated from docs/content/softn-docs.json, served
 * beside the apps (by the host in a deployment, by scripts/dev/dev-docs.mjs under
 * `npm run dev`). A guide that exists answers 200 with its article; one that
 * does not answers a real 404, so a stale link is seen as one by a crawler
 * and a person alike, rather than the site's front page with a 200.
 *
 * The bar is the same element on every surface, with the same seven sections on
 * the site as in Runtime, Agent, Builder, Game Studio and the guides, and it is the only bar
 * a page has: the front page's own places are the hero's actions, not a second
 * row of links under the bar.
 * On a phone the bar is one 48 px row: the mark, the section's name, the theme
 * switch and Menu, which lists every section with a line about each.
 */
import { expect, test } from '@playwright/test';
import { watchConsole } from '../helpers/console';

const PRODUCTS = [
  { label: 'Apps', href: '/apps' },
  { label: 'Runtime', href: '/web/' },
  { label: 'Agent', href: '/studio/' },
  { label: 'Builder', href: '/builder/' },
  { label: 'Game Studio', href: '/game/' },
  { label: 'Publish', href: '/publish' },
  { label: 'Docs', href: '/docs/' },
] as const;

test('/docs/ serves a guide, and a guide that does not exist is a 404', async ({ page }) => {
  const index = await page.goto('/docs/');
  expect(index?.status()).toBe(200);
  const guide = page.locator('a[href="/docs/getting-started/"]').first();
  await expect(guide).toBeVisible();

  const response = await page.goto('/docs/getting-started/');
  expect(response?.status()).toBe(200);
  expect(response?.headers()['content-type']).toMatch(/text\/html/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('a[href="/docs/"]').first()).toBeAttached();

  const missing = await page.request.get('/docs/no-such-guide-e2e/');
  expect(missing.status()).toBe(404);
});

test('Agent and Game Studio have guides of their own and a link each in the bar', async ({ page }) => {
  await page.goto('/docs/');
  const input = page.getByRole('searchbox', { name: 'Search these guides' });
  await input.fill('SoftN Agent');
  await expect(page.locator('#search-results a').first()).toHaveAttribute('href', '/docs/studio/');
  await input.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('SoftN Agent');
  const nav = page.getByRole('navigation', { name: 'SoftN', exact: true }).first();
  await expect(nav.getByRole('link', { name: 'Game Studio', exact: true })).toHaveAttribute('href', '/game/');
  await expect(nav.getByRole('link', { name: 'Builder', exact: true })).toHaveAttribute('href', '/builder/');
  await nav.getByRole('link', { name: 'Agent', exact: true }).click();
  await expect(page).toHaveURL(/\/studio\/$/);
  await expect(page).toHaveTitle(/SoftN Agent/);
});

test('find the Game Studio guide by keyboard and follow the editor link on the same site', async ({ page }) => {
  await page.goto('/docs/');
  const search = page.getByRole('searchbox', { name: 'Search these guides' });
  await search.fill('game studio');
  const first = page.locator('#search-results a').first();
  await expect(first).toHaveAttribute('href', '/docs/game-studio/');
  await search.press('ArrowDown');
  await expect(first).toBeFocused();
  await first.press('ArrowUp');
  await expect(search).toBeFocused();
  await search.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('SoftN Game Studio');
  const editor = page.getByRole('link', { name: 'Open Game Studio', exact: true });
  await expect(editor).toHaveAttribute('href', '/game/');
  await editor.click();
  await expect(page.getByRole('button', { name: 'Project menu' })).toBeVisible();
});

test('guide search takes keyboard users directly to the matching Builder section', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto('/docs/');
  const search = page.getByRole('searchbox', { name: 'Search these guides' });
  await page.keyboard.press('Control+k');
  await expect(search).toBeFocused();
  await search.fill('Builder visual designers');
  await expect(page.locator('#search-results a').first()).toHaveAttribute('href', '/docs/builder/#section-visual-designers');
  await search.press('Enter');
  await expect(page.locator('#section-visual-designers')).toBeInViewport();
  await expect(page.locator('.toc-sidebar a[aria-current="location"]')).toHaveAttribute('href', '#section-visual-designers');
});

test('the bar has every section at 1024 px, and marks the one it is on', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  for (const path of ['/apps', '/web/', '/game/', '/docs/']) {
    await page.goto(path);
    const bar = page.getByRole('navigation', { name: 'SoftN', exact: true }).first();
    const links = bar.locator('.softn-bar-links a');
    await expect(links).toHaveText(PRODUCTS.map(product => product.label));
    expect(await links.evaluateAll(all => all.map(link => link.getAttribute('href')))).toEqual(PRODUCTS.map(product => product.href));
    await expect(links.last()).toBeInViewport({ ratio: 1 });
    await expect(bar.locator('.softn-bar-links [aria-current]')).toHaveText(PRODUCTS.find(product => product.href === path)!.label);
    await expect(bar.getByRole('link', { name: 'SoftN on GitHub', exact: true })).toBeInViewport({ ratio: 1 });
    await expect(bar.locator('.softn-menu')).toBeHidden();
  }
});

test('the menu opens, closes and gives focus back by keyboard at 320 px', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  for (const path of ['/', '/game/', '/docs/']) {
    await page.goto(path);
    const menu = page.locator('.softn-bar .softn-menu');
    const toggle = menu.locator('summary');
    const game = menu.getByRole('link', { name: 'Game Studio Make a 2D or 3D game' });
    await toggle.focus();
    await toggle.press('Enter');
    await expect(game).toBeVisible();
    // Safari's Tab passes links by, unless its settings say otherwise.
    if (browserName === 'webkit') await menu.getByRole('link').first().focus();
    else await page.keyboard.press('Tab');
    await expect(menu.getByRole('link').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(toggle).toBeFocused();
    await expect(game).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

test.describe('at 390 px', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  for (const [where, path] of [['the site', '/'], ['the runtime', '/web/'], ['Agent', '/studio/'], ['Builder', '/builder/'], ['Game Studio', '/game/'], ['the docs', '/docs/']] as const) {
  test(`on ${where}, the bar is one row and its menu lists every section`, async ({
    page,
  }, testInfo) => {
    const log = watchConsole(page, testInfo);
    try {
      await page.goto(path);
      const bar = page.getByRole('navigation', { name: 'SoftN', exact: true }).first();
      await expect(bar).toBeVisible({ timeout: 30_000 });
      await expect.poll(async () => (await bar.boundingBox())?.height).toBe(48);
      await expect(bar.locator('.softn-bar-links')).toBeHidden();
      const here = PRODUCTS.find((product) => product.href === path);
      if (here) await expect(bar.locator('.softn-bar-here')).toHaveText(here.label);
      const toggle = bar.locator('.softn-menu > summary');
      await expect(toggle).toHaveText('Menu');
      await expect(toggle).toBeInViewport({ ratio: 1 });
      await toggle.click();
      const rows = bar.locator('.softn-menu-list a');
      await expect(rows).toHaveCount(PRODUCTS.length + 1);
      for (const [i, product] of PRODUCTS.entries()) {
        const row = rows.nth(i);
        await expect(row.locator('strong')).toHaveText(product.label);
        await expect(row.locator('span')).not.toBeEmpty();
        await expect(row).toHaveAttribute('href', product.href);
        await expect(row).toBeInViewport({ ratio: 1 });
        expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        if (product === here) await expect(row).toHaveAttribute('aria-current', 'page');
      }
      await expect(rows.last().locator('strong')).toHaveText('GitHub');
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
        'the page does not scroll sideways'
      ).toBe(true);
      expect(log.uncaught).toEqual([]);
    } finally {
      await log.attach(`product-bar-390-${where.replace(/ /g, '-')}`);
    }
  });
  }

  test('on the front page, one bar, and the ways in and the first app are in the first screen', async ({ page }, testInfo) => {
    const log = watchConsole(page, testInfo);
    try {
      await page.goto('/');
      const bar = page.getByRole('navigation', { name: 'SoftN', exact: true });
      await expect(bar.first()).toBeVisible({ timeout: 30_000 });
      await expect(bar).toHaveCount(1);
      // The second row of links the front page had under the bar is gone, here and everywhere.
      await expect(page.getByRole('navigation', { name: 'On this page', exact: true })).toHaveCount(0);
      const hero = page.locator('#top');
      const browse = hero.getByRole('link', { name: 'Browse apps', exact: true });
      await expect(browse).toHaveAttribute('href', '/apps');
      await expect(browse).toBeInViewport({ ratio: 1 });
      await expect(hero.getByRole('button', { name: 'Open a file', exact: true })).toBeInViewport({ ratio: 1 });
      await expect(hero.getByRole('link', { name: 'Make your own', exact: true })).toBeInViewport({ ratio: 1 });
      // Under them one app, large, with its name and its Play. A name shows its own app, on a wide screen too.
      const stage = hero.locator('.stage:not(.stage-skeleton)');
      const names = stage.locator('.stage-names button');
      const play = stage.getByRole('link', { name: /^Play / });
      await expect(play).toBeInViewport({ ratio: 1, timeout: 30_000 });
      await expect(names.first()).toBeInViewport({ ratio: 1 });
      await expect(names.first()).toHaveAttribute('aria-pressed', 'true');
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        for (const i of [1, 0]) {
          const name = (await names.nth(i).textContent())!.trim();
          await names.nth(i).click();
          await expect(play).toHaveAccessibleName('Play ' + name);
          await expect(play).toBeInViewport({ ratio: 1 });
          await expect(stage.locator('.stage-view[data-on] img')).toBeVisible();
          // What the picture opens is what Play opens.
          expect(await stage.locator('.stage-view[data-on] a').getAttribute('href')).toBe(await play.getAttribute('href'));
        }
      }
      await page.setViewportSize({ width: 390, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
      await page.goto('/apps');
      await expect(page.getByRole('navigation', { name: 'SoftN', exact: true }).first()).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole('navigation', { name: 'On this page', exact: true })).toHaveCount(0);
      expect(log.uncaught).toEqual([]);
    } finally {
      await log.attach('landing-first-screen-390');
    }
  });
});
