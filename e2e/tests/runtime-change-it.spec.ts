/**
 * "Change it": the way from an app that is running, or saved on this device,
 * to a copy of it in an editor. The copy goes through the browser's own
 * storage; the runtime and the app stay where they are.
 */
import { expect, test, type Page } from '@playwright/test';
import { pageBundle } from '../helpers/bundle';
import { savedApp } from '../helpers/library';

const APP = pageBundle({
  id: 'softn-e2e-change-it',
  name: 'Harbour Log',
  html: '<!DOCTYPE html><html><head><title>Harbour Log</title></head><body><h1>Boats in today</h1></body></html>',
});

async function openApp(page: Page): Promise<void> {
  await page.goto('/web/');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open a file', exact: true }).click();
  await (await chooser).setFiles({ name: 'Harbour Log.softn', mimeType: 'application/octet-stream', buffer: APP });
  await expect(page.getByRole('heading', { name: 'Boats in today' })).toBeVisible({ timeout: 60_000 });
}

for (const [way, address] of [['By hand', /\/builder\//], ['With AI', /\/studio\//]] as const) {
  test(`${way} opens a copy of the running app, sends it nowhere, and leaves the app running`, async ({ page, context }) => {
    const sent: string[] = [];
    context.on('request', (request) => { if (request.method() !== 'GET') sent.push(`${request.method()} ${request.url()}`); });
    await openApp(page);
    await page.getByRole('button', { name: 'Change it', exact: true }).click();
    const [editor] = await Promise.all([context.waitForEvent('page'), page.getByRole('menuitem', { name: way }).click()]);
    await expect(editor).toHaveURL(address, { timeout: 60_000 });
    await expect(editor.getByText('Harbour Log').first()).toBeVisible({ timeout: 60_000 });
    expect(await editor.evaluate(() => window.opener)).toBeNull();
    await expect(page.getByRole('heading', { name: 'Boats in today' })).toBeVisible();
    expect(sent).toEqual([]);
  });
}

test('a saved app is run and changed from its card, on a phone too', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openApp(page);
  await page.locator('.softn-frame-home').click();
  const { card, open } = savedApp(page, 'Harbour Log');
  await expect(open).toBeVisible();
  await card.getByRole('button', { name: 'More for Harbour Log' }).click();
  await expect(card.getByRole('menuitem', { name: /^Remove/ })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await card.getByRole('button', { name: 'Change it: Harbour Log' }).click();
  await expect(card.getByRole('menuitem', { name: /^With AI/ })).toBeInViewport({ ratio: 1 });
  const [editor] = await Promise.all([context.waitForEvent('page'), card.getByRole('menuitem', { name: 'By hand' }).click()]);
  await expect(editor.getByText('Harbour Log').first()).toBeVisible({ timeout: 60_000 });
  await open.click();
  await expect(page.getByRole('heading', { name: 'Boats in today' })).toBeVisible();
});
