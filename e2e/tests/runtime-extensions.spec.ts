import { expect, test, type Page } from '@playwright/test';
import { clickIn, keepShadowRoots, seeIn } from '../helpers/container';

// Run explicitly against an extended website. Core-only archives intentionally
// contain none of these proprietary fixtures' player packs.
test.skip(process.env.SOFTN_E2E_EXTENSIONS !== '1', 'Requires a combined site with the signed ZIPP packs');

function watchPacks(page: Page) {
  const loaded = new Set<string>();
  page.on('request', request => {
    const runtime = new URL(request.url()).pathname.match(/\/(?:extensions|zipp-updates)\/(zipp-[a-z]+)\//)?.[1];
    if (runtime) loaded.add(runtime);
  });
  return loaded;
}

for (const [file, pack, selector] of [
  ['DotnetOrderCalc', 'zipp-dotnet', 'input'],
  ['BrickBreaker', 'zipp-flash', 'canvas'],
  ['AndroidNotes', 'zipp-android', 'canvas'],
]) {
  test(file + ' loads only its own ZIPP pack', async ({ page }) => {
    await keepShadowRoots(page);
    const packs = watchPacks(page);
    const errors: string[] = [];
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
    await page.goto('/web/?open=/examples/' + file + '.softn');
    await expect.poll(async () => (await seeIn(page, selector))?.width ?? 0).toBeGreaterThan(0);
    await expect(page.locator('.softn-runner-boot')).toHaveCount(0);
    expect([...packs]).toEqual([pack]);
    expect(errors).toEqual([]);
  });
}

test('a player can decline iOS, then allow one launch, including in a nested hub', async ({ page }) => {
  await keepShadowRoots(page);
  const packs = watchPacks(page);
  const url = '/web/?open=/examples/IosCounter.softn';
  const dialog = page.getByRole('dialog', { name: /experimental iOS/ });
  const run = dialog.getByRole('button', { name: 'Run once' });
  await page.goto(url);
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alert').filter({ hasText: 'declined' })).toBeVisible();
  expect(packs.has('zipp-ios')).toBe(false);
  await page.goto(url);
  await run.click();
  await expect.poll(async () => (await seeIn(page, 'zipp-ios'))?.width ?? 0).toBeGreaterThan(0);
  await expect.poll(async () => (await seeIn(page, 'canvas'))?.width ?? 0).toBeGreaterThan(0);
  expect(packs.has('zipp-ios')).toBe(true);

  await page.goto('/web/?open=/examples/NativeAppsHub.softn');
  const tab = '[data-app="ios-focus"]';
  // The hub draws its static tabs before ZIPP binds their click handlers.
  // Wait for the initial .NET form to finish opening.
  await expect.poll(async () => (await seeIn(page, 'input'))?.width ?? 0).toBeGreaterThan(0);
  await clickIn(page, tab);
  await expect(dialog).toContainText('Desktop & Mobile Hub');
  await run.click();
  await expect.poll(async () => (await seeIn(page, 'zipp-ios'))?.width ?? 0).toBeGreaterThan(0);
  await expect.poll(async () => (await seeIn(page, 'canvas'))?.width ?? 0).toBeGreaterThan(0);
});

test('homepage starts only visible demos, remembers Stop and switches Flash games', async ({ page }) => {
  await keepShadowRoots(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const packs = watchPacks(page);
  const bundles: string[] = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.endsWith('.softn')) bundles.push(path);
  });
  await page.goto('/');
  const flash = page.locator('#flash-showcase');
  await expect(flash.getByRole('tab', { name: /Brick Breaker/ })).toHaveAttribute('aria-selected', 'true');
  expect(packs.size).toBe(0);
  expect(bundles).toEqual([]);
  const stage = flash.locator('.flash-viewport');
  await stage.scrollIntoViewIfNeeded();
  await expect.poll(() => packs.has('zipp-flash'), { timeout: 30000 }).toBe(true);
  await expect(flash.locator('.flash-status-dot.is-live')).toBeVisible();
  expect(bundles).toContain('/examples/BrickBreaker.softn');
  await flash.getByRole('button', { name: 'Stop', exact: true }).click();
  await page.locator('#office-bi-showcase .flash-viewport').scrollIntoViewIfNeeded();
  await expect.poll(() => bundles).toContain('/examples/OfficeBiWorkspace.softn');
  await page.locator('#native-apps-showcase .native-desktop-viewport').scrollIntoViewIfNeeded();
  await expect.poll(() => bundles).toContain('/examples/DotnetBudgetStudio.softn');
  await stage.scrollIntoViewIfNeeded();
  await expect(flash.locator('.flash-idle')).toBeVisible();
  await flash.getByRole('tab', { name: /Starfield Shooter/ }).click();
  await expect.poll(() => bundles).toContain('/examples/StarfieldShooter.softn');
  await expect(flash.locator('.flash-status-dot.is-live')).toBeVisible();
  expect(bundles.filter(path => path.endsWith('/BrickBreaker.softn'))).toHaveLength(1);
});

test('single and dual Flash cabinets fit a phone after rotation', async ({ page }) => {
  await keepShadowRoots(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?flash=flash-arcade#flash-showcase');
  const stage = page.locator('#flash-showcase .flash-viewport');
  await stage.scrollIntoViewIfNeeded();
  const layout = () => page.evaluate(() => {
    const roots = (window as unknown as { __softnRoots: ShadowRoot[] }).__softnRoots;
    const canvases = roots.flatMap(root => Array.from(root.querySelectorAll('canvas')))
      .filter(c => c.isConnected && c.clientWidth > 0);
    const visible = canvases.filter(c => {
      const rect = c.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= window.innerWidth;
    });
    return [canvases.length, visible.length];
  });
  await expect.poll(layout, { timeout: 30000 }).toEqual([1, 1]);
  await page.setViewportSize({ width: 320, height: 680 });
  await clickIn(page, '#mode-dual');
  await expect.poll(layout, { timeout: 30000 }).toEqual([2, 2]);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect.poll(layout).toEqual([2, 2]);
});
