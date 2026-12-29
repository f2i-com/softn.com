import { expect, test } from '@playwright/test';
import { keepShadowRoots, placesIn, seeIn } from '../helpers/container';

// Run explicitly against an extended website, as runtime-extensions.spec.ts is.
test.skip(process.env.SOFTN_E2E_EXTENSIONS !== '1', 'Requires a combined site with the signed ZIPP packs');

// A .NET window was fitted to the width beside a scrollbar that came and went with it, on every frame. A test
// browser hides its scrollbars unless it is told not to, and hid that too.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

for (const [demo, width] of [['dotnet-budget-studio', 1100], ['dotnet-crm', 820]] as const) {
  test(`the window of ${demo} keeps still at ${width} px`, async ({ page }) => {
    await keepShadowRoots(page);
    await page.setViewportSize({ width, height: 860 });
    await page.goto('/runtimes?native=' + demo);
    const section = page.locator('#native-apps-showcase');
    await section.getByRole('button', { name: /^Play / }).click();
    await expect(section.locator('.demo-stage[data-live="true"]')).toBeVisible({ timeout: 30000 });
    await expect.poll(async () => (await seeIn(page, '.wf-window'))?.width ?? 0).toBeGreaterThan(0);
    // The page scrolls smoothly, and the window with it.
    await expect.poll(async () => (await placesIn(page, '.wf-window')).length).toBe(1);
  });
}
