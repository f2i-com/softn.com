import { expect, test, type Page } from '@playwright/test';
import { keepShadowRoots, textIn } from '../helpers/container';

async function sendCopy(scene: Page, tool: 'Agent' | 'Universal player' | 'Builder') {
  await scene.getByRole('button', { name: 'Open in another SoftN app' }).click();
  await scene.getByRole('button', { name: new RegExp('^' + tool) }).click();
  const dialog = scene.getByRole('dialog', { name: 'Open in ' + tool });
  const link = dialog.getByRole('link', { name: 'Open in new tab' });
  await expect(link).toBeInViewport({ ratio: 1 });
  await expect(link).toBeFocused();
  const href = await link.getAttribute('href');
  const opening = scene.context().waitForEvent('page');
  await link.click();
  const page = await opening;
  await page.waitForLoadState('domcontentloaded');
  expect(await page.evaluate(() => window.opener === null)).toBe(true);
  await expect(dialog).toHaveCount(0);
  await expect(scene).toHaveURL(/\/game\//);
  return { page, href: new URL(href!, scene.url()).href };
}

const score = (page: Page, amount: number) =>
  expect.poll(() => textIn(page, '#score'), { timeout: 30000 }).toContain(amount + ' / 5');

test('a game edited through Agent and Game Studio runs from Builder and returns to Agent', async ({ page, context }) => {
  test.setTimeout(150000);
  await keepShadowRoots(context);
  await page.goto('/#create');
  test.skip(!await page.evaluate(() => typeof OffscreenCanvas !== 'undefined' &&
    Boolean(new OffscreenCanvas(1, 1).getContext('webgl2'))), 'Requires 3D acceleration');
  const tools = page.locator('#create .start-tool');
  await expect(tools.locator('strong')).toHaveText(['Agent', 'Builder', 'Game Studio', 'Runtime']);
  await tools.filter({ hasText: 'Game Studio' }).click();
  await page.getByRole('button', { name: 'Script', exact: true }).click();
  const script = page.getByLabel('Game script', { exact: true });
  const code = (await script.inputValue()) + '\n// Came from Game Studio';
  await script.fill(code);
  const { page: agent, href } = await sendCopy(page, 'Agent');
  await expect(agent).toHaveURL(/\/studio\/$/);
  const edit = agent.getByRole('button', { name: 'Open Game Studio', exact: true });
  await edit.click({ timeout: 30000 });
  const editor = agent.frameLocator('[title="Game Studio editor"]');
  await editor.getByRole('button', { name: 'Script', exact: true }).click();
  const copy = editor.getByLabel('Game script', { exact: true });
  await expect(copy).toHaveValue(code);
  await expect(editor.getByRole('button', { name: 'Open in another SoftN app' })).toHaveCount(0);
  const winning = code.replace('game.speed = game.project.speed;',
    'for (const item of game.pickups) game.objects.get(item.id).position.copy(game.player.position);');
  expect(winning).not.toBe(code);
  await copy.fill(winning);
  await agent.getByRole('button', { name: 'Apply changes' }).click();
  await score(agent, 5);
  await agent.getByRole('button', { name: 'Open in Builder' }).click();
  await expect(agent).toHaveURL(/\/builder\//);
  const back = agent.getByRole('button', { name: /Back to Agent/ });
  await expect(back).toBeVisible({ timeout: 30000 });
  await agent.getByRole('button', { name: 'Run', exact: true }).click();
  const ready = agent.getByRole('status').filter({ hasText: 'is ready for the runtime' });
  const opened = context.waitForEvent('page');
  await ready.getByRole('link', { name: /Open in t/ }).click();
  const player = await opened;
  await score(player, 5);
  await player.close();
  await agent.keyboard.press('Escape');
  await back.click();
  await expect(agent).toHaveURL(/\/studio\//);
  await score(agent, 5);
  await expect(script).toHaveValue(code);
  const replay = await context.newPage();
  await replay.goto(href);
  await expect(replay.getByRole('alert').filter({ hasText: 'already been used' })).toBeVisible();
  await expect(replay).toHaveURL(/\/studio\/$/);
});

test('Game Studio can send independent playable copies to Builder and Runtime on a phone', async ({ page, context }) => {
  test.setTimeout(90000);
  await keepShadowRoots(context);
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto('/game/');
  test.skip(!await page.evaluate(() => typeof OffscreenCanvas !== 'undefined' &&
    Boolean(new OffscreenCanvas(1, 1).getContext('webgl2'))), 'Requires 3D acceleration');
  const { page: builder } = await sendCopy(page, 'Builder');
  await expect(builder).toHaveURL(/\/builder\/$/);
  await expect(builder.getByTitle('Maple Shrine', { exact: true }).first()).toBeVisible({ timeout: 30000 });
  await score(builder, 0);
  await builder.close();
  const { page: player } = await sendCopy(page, 'Universal player');
  await expect(player).toHaveURL(/\/web\//);
  await score(player, 0);
});

test('Game Studio offers a keyboard-accessible file export if local transfers are unavailable', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', {
      configurable: true,
      get() { throw new DOMException('Storage blocked', 'SecurityError'); },
    });
  });
  await page.goto('/game/');
  const trigger = page.getByRole('button', { name: 'Open in another SoftN app' });
  await trigger.press('ArrowDown');
  await expect(page.getByRole('button', { name: /^Agent/ })).toBeFocused();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Open in Agent' });
  await expect(dialog.getByRole('alert')).toContainText('storage is unavailable');
  await expect(dialog.getByRole('link')).toHaveCount(0);
  const downloaded = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export .softn' }).press('Enter');
  expect((await downloaded).suggestedFilename()).toBe('Maple Shrine.softn');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});
