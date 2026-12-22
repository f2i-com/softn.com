/**
 * Builder → Run → the runtime, and Builder → Publish, on the built
 * deployment. SHR-01, SHR-02 and QA-01 in the audit, Builder's half.
 *
 * Run stages the bundle and shows a ready link; clicking it is what opens
 * Runtime. Publish asks what a listing needs in a dialog of Builder's own.
 * Pinned here against the real dialogs, the real hand-off store and the real
 * receiver page.
 *
 * Which assertion catches which regression:
 *   SHR-02  the editor's URL is unchanged after staging and after the link
 *           is clicked; there are exactly two pages; the receiver has no
 *           opener.
 *   SHR-01  the link's href is `/web/?open=handoff&handoff=<id>` and the
 *           receiver runs the app.
 */
import { expect, test } from '@playwright/test';
import { watchConsole } from '../helpers/console';
import { DEMO } from '../helpers/demo';
import { openBuilderWithDemo } from '../helpers/editors';

const HANDOFF_ID = /[A-Za-z0-9-]{16,64}/;

test.describe('Builder publishes, and hands a bundle to the runtime', () => {
  test('Publish opens a dialog of its own with the app in it, and leaves the editor where it is', async ({ page, context }, testInfo) => {
    const log = watchConsole(page, testInfo);
    const editorUrl = await openBuilderWithDemo(page);
    await page.getByRole('button', { name: 'Publish', exact: true }).press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Publish an app', exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('textbox', { name: /^Name/ })).toHaveValue(DEMO.name);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Publish', exact: true })).toBeFocused();
    expect(page.url()).toBe(editorUrl);
    expect(context.pages()).toHaveLength(1);
    await log.attach('builder');
    expect(log.uncaught).toEqual([]);
  });

  test('Run stages the bundle and the link opens the runtime with the app rendered', async ({ page, context }, testInfo) => {
    const log = watchConsole(page, testInfo);
    const editorUrl = await openBuilderWithDemo(page);
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    const status = page.getByRole('dialog', { name: 'Open in Runtime', exact: true }).getByRole('status').filter({ hasText: 'is ready for Runtime' });
    await expect(status).toBeVisible({ timeout: 30_000 });
    expect(page.url()).toBe(editorUrl);

    const link = status.getByRole('link', { name: 'Open in a new tab', exact: true });
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /\bnoopener\b/);
    const href = await link.getAttribute('href');
    await expect(status.getByRole('link', { name: 'Open here', exact: true })).toHaveAttribute('href', href!);
    expect(href).toMatch(new RegExp(`^/web/\\?open=handoff&handoff=${HANDOFF_ID.source}$`));

    const [popup] = await Promise.all([context.waitForEvent('page'), link.click()]);
    const popupLog = watchConsole(popup, testInfo);
    await popup.waitForLoadState('domcontentloaded');
    expect(await popup.evaluate(() => window.opener === null), 'rel=noopener: the receiver must not hold the editor').toBe(true);
    await expect(popup).toHaveURL(/\/web\//);
    await expect(popup.getByText(DEMO.firstScreenText)).toBeVisible({ timeout: 60_000 });
    await expect(popup.getByText('This copy was opened already')).toHaveCount(0);

    expect(context.pages()).toHaveLength(2);
    expect(page.url()).toBe(editorUrl);

    await log.attach('builder');
    await popupLog.attach('runtime');
    expect(log.uncaught).toEqual([]);
    expect(popupLog.uncaught).toEqual([]);
  });
});
