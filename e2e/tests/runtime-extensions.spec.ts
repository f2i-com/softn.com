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
