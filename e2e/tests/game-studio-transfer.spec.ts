import { expect, test, type Page } from '@playwright/test';
import { BUILDER_EXPORT_TITLE } from '../helpers/editors';
import { keepShadowRoots, textIn } from '../helpers/container';

async function sendCopy(scene: Page, tool: 'Continue in Agent' | 'Play in Runtime' | 'Continue in Builder') {
  await scene.getByRole('button', { name: 'Share', exact: true }).click();
  await scene.getByRole('button', { name: new RegExp('^' + tool) }).click();
  const dialog = scene.getByRole('dialog', { name: tool });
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
  const { page: agent, href } = await sendCopy(page, 'Continue in Agent');
  await expect(agent).toHaveURL(/\/studio\/$/);
  const edit = agent.getByRole('button', { name: 'Open Game Studio', exact: true });
  await edit.click({ timeout: 30000 });
  const editor = agent.frameLocator('[title="Game Studio editor"]');
  await editor.getByRole('button', { name: 'Script', exact: true }).click();
  const copy = editor.getByLabel('Game script', { exact: true });
  await expect(copy).toHaveValue(code);
  await expect(editor.getByRole('button', { name: 'Share', exact: true })).toHaveCount(0);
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
  const { page: builder } = await sendCopy(page, 'Continue in Builder');
  await expect(builder).toHaveURL(/\/builder\/$/);
  await expect(builder.getByTitle('Maple Shrine', { exact: true }).first()).toBeVisible({ timeout: 30000 });
  await score(builder, 0);
  await builder.close();
  const { page: player } = await sendCopy(page, 'Play in Runtime');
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
  const trigger = page.getByRole('button', { name: 'Share', exact: true });
  await trigger.press('ArrowDown');
  await expect(page.getByRole('button', { name: /^Publish to SoftN/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /^Continue in Agent/ })).toBeFocused();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Continue in Agent' });
  await expect(dialog.getByRole('alert')).toContainText('storage is unavailable');
  await expect(dialog.getByRole('link')).toHaveCount(0);
  const downloaded = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download .softn' }).press('Enter');
  expect((await downloaded).suggestedFilename()).toBe('Maple Shrine.softn');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('Builder creates a game and keeps Game Studio edits across a phone layout and reopen', async ({ page }, testInfo) => {
  test.setTimeout(120000);
  await keepShadowRoots(page);
  await page.goto('/builder/');
  test.skip(!await page.evaluate(() => typeof OffscreenCanvas !== 'undefined' &&
    Boolean(new OffscreenCanvas(1, 1).getContext('webgl2'))), 'Requires 3D acceleration');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('New').click();
  const create = page.getByRole('dialog');
  await create.getByRole('radio', { name: /Game Studio/ }).check();
  await create.getByRole('button', { name: 'Create game', exact: true }).click();

  const frame = page.frameLocator('iframe[title="Game Studio editor"]');
  const script = frame.getByLabel('Game script', { exact: true });
  const editScript = () => frame.getByRole('button', { name: 'Script', exact: true }).click();
  await expect(frame.getByRole('button', { name: 'Project menu' })).toContainText('Maple Shrine', { timeout: 30000 });
  await expect(frame.getByText('Apply changes to save in Builder')).toBeVisible();
  await editScript();
  // Collect every pickup on start, distinguishing the edited preview from the starter.
  const code = [
    'export function start(game) {',
    '  for (const item of game.pickups) game.objects.get(item.id).position.copy(game.player.position);',
    '}',
  ].join('\n');
  await script.fill(code);
  await page.setViewportSize({ width: 390, height: 780 });
  await expect(script).toHaveValue(code);
  await expect(button('Apply changes')).toBeInViewport();
  await button('Apply changes').click();
  await expect(page.locator('iframe[title="Game Studio editor"]')).toHaveCount(0);
  await score(page, 5);

  await page.setViewportSize({ width: 1280, height: 800 });
  await button('Open Game Studio').click();
  await editScript();
  await expect(script).toHaveValue(code);
  await script.fill('// Unapplied edits should stay out of Builder');
  page.once('dialog', dialog => dialog.accept());
  await button('Discard').click();
  await expect(page.locator('iframe[title="Game Studio editor"]')).toHaveCount(0);
  await score(page, 5);

  // A downloaded game should reopen in the editor with only the applied edits.
  await page.getByTitle(BUILDER_EXPORT_TITLE).click();
  const download = page.waitForEvent('download');
  await button('Export .softn').click();
  const saved = testInfo.outputPath('maple.softn');
  await (await download).saveAs(saved);
  const picker = page.waitForEvent('filechooser');
  await button('Open').click();
  await (await picker).setFiles(saved);
  await editScript();
  await expect(script).toHaveValue(code);
  expect(await page.evaluate(() => localStorage.getItem('softn.game.project.v1'))).toBeNull();
});

test('Builder opens a saved .game.json without overwriting the standalone draft', async ({ page }, testInfo) => {
  test.setTimeout(120000);
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(() => typeof OffscreenCanvas !== 'undefined' &&
    Boolean(new OffscreenCanvas(1, 1).getContext('webgl2'))), 'Requires 3D acceleration');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Script').click();
  const source = page.getByLabel('Game script', { exact: true });
  const code = (await source.inputValue()) + '\n// Imported from a local project';
  await source.fill(code);
  await button('Project menu').click();
  const [saved] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /^Save project/ }).click(),
  ]);
  expect(saved.suggestedFilename()).toBe('Maple Shrine.game.json');
  const file = testInfo.outputPath(saved.suggestedFilename());
  await saved.saveAs(file);

  // Give the standalone editor a newer revision than the file Builder is opening.
  const draft = code + '\n// Private to the standalone workspace';
  await source.fill(draft);
  const readDraft = () => page.evaluate(() => localStorage.getItem('softn.game.project.v1'));
  await expect.poll(readDraft).toContain('Private to the standalone workspace');
  const before = await readDraft();
  await page.goto('/builder/');
  const [picking] = await Promise.all([page.waitForEvent('filechooser'), button('Open').click()]);
  await picking.setFiles(file);
  const frame = page.frameLocator('iframe[title="Game Studio editor"]');
  await frame.getByRole('button', { name: 'Script', exact: true }).click({ timeout: 30000 });
  const imported = frame.getByLabel('Game script', { exact: true });
  await expect(imported).toHaveValue(code);
  await imported.fill(code + '\n// Edited in Builder only');
  await button('Apply changes').click();
  await expect(page.locator('iframe[title="Game Studio editor"]')).toHaveCount(0);
  await score(page, 0);
  expect(await readDraft()).toBe(before);
});
