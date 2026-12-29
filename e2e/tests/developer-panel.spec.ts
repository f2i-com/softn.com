/**
 * The developer panel over a running app: from the person's click to what the browser's storage
 * has, on the real engines. Nothing is recorded before it is opened.
 */
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { openFileInAgent } from '../helpers/agentStart';
import { keepShadowRoots, openBundle, textIn } from '../helpers/container';
import { add, listed, prepare, ready, workOrders } from '../helpers/databases';
import { BUILDER_OPEN } from '../helpers/editors';

const panel = (page: Page) => page.getByRole('region', { name: 'Developer tools' });
const tab = (page: Page, name: string) => panel(page).getByRole('tab', { name, exact: true });
async function openTools(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^More for / }).click();
  await page.getByRole('menuitem', { name: /^Developer tools/ }).click();
  await expect(tab(page, 'Requests')).toHaveAttribute('aria-selected', 'true');
}

test('a request is followed to its save, its database read, and a report has what was ticked', async ({ context, page }, info) => {
  await prepare(context);
  await openBundle(page, 'WorkOrders.softn', workOrders());
  await ready(page);
  await add(page, 'Before anybody looked');
  await listed(page, 'Before anybody looked');

  await openTools(page);
  await expect(panel(page)).toContainText('Recording.');
  await add(page, 'Fix the gate for Mrs Private');
  await listed(page, 'Fix the gate for Mrs Private');
  const saved = panel(page).getByRole('row').filter({ hasText: /Saved after [\d.]+ ms/ });
  await expect(saved).toHaveCount(1);
  await expect(saved).toContainText('POST');
  await saved.getByRole('button').click();
  await expect(panel(page)).toContainText(/INSERT INTO orders/i);
  await expect(panel(page)).toContainText(/an image of \d+ KB was given/);
  await expect(panel(page)).not.toContainText('Private');
  await page.screenshot({ path: info.outputPath('requests.png') });

  await tab(page, 'Databases').click();
  await expect(panel(page)).toContainText('app.db');
  await panel(page).getByRole('textbox').fill("SELECT title FROM orders WHERE title LIKE 'Fix the gate%'");
  await panel(page).getByRole('button', { name: 'Read', exact: true }).click();
  await expect(panel(page).getByRole('cell', { name: 'Fix the gate for Mrs Private' })).toBeVisible();
  await panel(page).getByRole('button', { name: 'Show its plan' }).click();
  await expect(panel(page).getByRole('status')).toContainText(/SCAN|SEARCH/);
  await page.screenshot({ path: info.outputPath('databases.png') });
  await panel(page).getByRole('textbox').fill('DELETE FROM orders');
  await panel(page).getByRole('button', { name: 'Read', exact: true }).click();
  await expect(panel(page).locator('.softn-dev-bad')).toHaveText(/read|query|not allowed/i);
  await listed(page, 'Fix the gate for Mrs Private');

  await tab(page, 'App').click();
  await expect(panel(page)).toContainText(/ZIPP, which runs its code\s*\d+\.\d+\.\d+/);
  await expect(panel(page)).toContainText(/XDB, which runs its SQL\s*\d+\.\d+\.\d+/);
  await page.screenshot({ path: info.outputPath('app.png') });

  await panel(page).getByRole('button', { name: 'Save a report' }).click();
  await panel(page).getByRole('checkbox', { name: /^Requests/ }).check();
  await page.screenshot({ path: info.outputPath('report.png') });
  const [download] = await Promise.all([page.waitForEvent('download'), panel(page).getByRole('button', { name: 'Save the report' }).click()]);
  const report = JSON.parse(readFileSync(await download.path(), 'utf8')) as Record<string, unknown>;
  expect(report.parts).toEqual(['versions', 'requests']);
  expect(Object.keys(report)).not.toContain('databases');
  expect(JSON.stringify(report)).not.toContain('Private');

  // Closed, it has forgotten; opened again, it begins anew.
  await panel(page).getByRole('button', { name: 'Close', exact: true }).click();
  await expect(panel(page)).toHaveCount(0);
  await openTools(page);
  await expect(panel(page)).toContainText('Recording.');
});

test('it stays with its app when another is on screen, and ends with it', async ({ context, page }) => {
  await prepare(context);
  await openBundle(page, 'WorkOrders.softn', workOrders());
  await ready(page);
  await openTools(page);
  await page.getByRole('button', { name: 'SoftN Runtime' }).click();
  await expect(panel(page)).toBeHidden();
  await page.goBack();
  await expect(panel(page)).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(panel(page)).toHaveCount(0);
});

/** The editors' previews keep nothing, and the panel says so. */
async function inPreview(page: Page): Promise<void> {
  await expect(panel(page)).toContainText('Recording.');
  await add(page, 'In the preview');
  await listed(page, 'In the preview');
  await expect(panel(page).getByRole('row').filter({ hasText: 'Not kept in a preview' })).toHaveCount(1);
  await tab(page, 'Databases').click();
  await expect(panel(page)).toContainText('id INTEGER, title TEXT, done INTEGER');
  await panel(page).getByRole('textbox').fill('SELECT count(*) AS all_of_them FROM orders');
  await panel(page).getByRole('button', { name: 'Read', exact: true }).click();
  await expect(panel(page).getByRole('columnheader', { name: 'all_of_them' })).toBeVisible();
}

test('the same panel is beside Builder’s preview', async ({ page }, info) => {
  await keepShadowRoots(page);
  await page.goto('/builder/');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: BUILDER_OPEN }).click()]);
  await chooser.setFiles({ name: 'WorkOrders.softn', mimeType: 'application/octet-stream', buffer: workOrders() });
  await page.getByRole('button', { name: 'Preview', exact: true }).first().click();
  await ready(page);
  await page.getByRole('button', { name: 'Developer tools', exact: true }).click();
  await inPreview(page);
  await page.screenshot({ path: info.outputPath('builder.png') });
});

test('the same panel is beside the Agent’s preview', async ({ page }, info) => {
  await keepShadowRoots(page);
  await page.goto('/studio/');
  await openFileInAgent(page, 'WorkOrders.softn', workOrders());
  await ready(page);
  await page.getByRole('button', { name: 'Developer tools', exact: true }).click();
  await inPreview(page);
  await page.screenshot({ path: info.outputPath('agent.png') });
});

test('Game Studio has it under the running game, beside its own console', async ({ page }, info) => {
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2') &&
    typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(1, 1).getContext('webgl2'))), 'Requires WebGL 2.');
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await click('Project menu');
  const picker = page.waitForEvent('filechooser');
  await click('Open project');
  await (await picker).setFiles({ name: 'Scores.game.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ name: 'Scores', version: 1, background: '#252a35', sun: 2, speed: 3.5, radius: 4.45, nodes: [] })) });
  await click('Backend');
  await page.getByLabel('Backend language').selectOption('ts');
  await click('Add backend');
  await click('Play');
  await click('Developer tools');
  await expect.poll(() => textIn(page, '#message'), { timeout: 30_000 }).not.toBeNull();
  await expect(tab(page, 'Requests')).toBeVisible();
  // Its own console is the one there is.
  await expect(panel(page).getByRole('tab')).toHaveText(['Requests', 'Databases', 'App']);
  await tab(page, 'App').click();
  await expect(panel(page)).toContainText(/Backend\s*typescript/);
  await page.screenshot({ path: info.outputPath('game.png') });
  await click('Stop');
  await expect(panel(page)).toHaveCount(0);
});

test('it fits a phone', async ({ context, page }, info) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await prepare(context);
  await openBundle(page, 'WorkOrders.softn', workOrders());
  await ready(page);
  await openTools(page);
  await add(page, 'On a phone');
  await listed(page, 'On a phone');
  await expect(panel(page).getByRole('row').filter({ hasText: 'Saved after' })).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('phone.png') });
  expect(await panel(page).evaluate((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth)).toBe(true);
  await expect(panel(page).getByRole('button', { name: 'Close', exact: true })).toBeInViewport();
});
