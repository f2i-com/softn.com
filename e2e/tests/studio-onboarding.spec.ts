/**
 * Agent's first visit.
 *
 * With no AI connected and nothing saved, which is what every Playwright
 * context starts as, Agent asks what to make and offers finished apps to
 * start from. It asks for an AI only once there is something to build, on the
 * page itself, and an idea that comes in the address starts nothing.
 */
import { expect, test } from '@playwright/test';
import { watchConsole } from '../helpers/console';
import { keepShadowRoots, textIn } from '../helpers/container';

test('a first visit says what to make, connects an AI when it is needed, and opens a finished app without one', async ({ page }, testInfo) => {
  const log = watchConsole(page, testInfo);
  try {
    await keepShadowRoots(page);
    await page.goto('/studio/');
    const box = page.getByRole('textbox', { name: 'What do you want to make?', exact: true });
    await expect(box).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // Without an AI, the press shows the words and the two ways on from there.
    await box.fill('A checklist for packing');
    await page.getByRole('button', { name: 'Build it', exact: true }).click();
    const step = page.locator('.st-step');
    await expect(step.getByRole('heading', { name: 'What you want to make', exact: true })).toBeFocused();
    await expect(step.locator('.st-step-idea')).toHaveText('A checklist for packing');
    const connect = page.getByRole('region', { name: 'Connect an AI to build this', exact: true });
    await expect(connect.getByText('Local model', { exact: true })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await step.getByRole('button', { name: 'Change it', exact: true }).click();
    await expect(box).toBeFocused();
    await expect(box).toHaveValue('A checklist for packing');
    await page.getByRole('button', { name: 'Build it', exact: true }).click();

    // The nearest finished app opens running, with the words waiting to be sent.
    await page.getByRole('region', { name: 'Start from a similar example', exact: true }).getByRole('button', { name: /^Trail Pack/ }).click();
    await expect(page.getByRole('textbox', { name: 'Message to AI', exact: true })).toHaveValue('Change this into: A checklist for packing');
    await expect(page.getByRole('button', { name: 'Connect an AI', exact: true })).toHaveCount(1);
    await expect.poll(() => textIn(page, '#summary'), { timeout: 60_000 }).toBe('0 of 5 packed');
    await expect(page.getByRole('navigation', { name: 'SoftN', exact: true }).first()).toBeVisible();
    expect(log.uncaught).toEqual([]);
  } finally {
    await log.attach('studio-onboarding');
  }
});

test('an idea in the address is shown with the ways to build it, and starts nothing', async ({ page }) => {
  const asked: string[] = [];
  await page.route('http://127.0.0.1:18001/**', (route) => { asked.push(route.request().url()); return route.abort(); });
  await page.goto('/studio/#idea=' + encodeURIComponent('A tea diary with a rating for each tea') + '&kind=app');
  await expect(page.locator('.st-step-idea')).toHaveText('A tea diary with a rating for each tea', { timeout: 60_000 });
  await expect(page.getByRole('region', { name: 'Connect an AI to build this', exact: true })).toBeVisible();
  // It was written once already, on the page that sent it: there is no box to write it in again.
  await expect(page.getByRole('textbox', { name: 'What do you want to make?', exact: true })).toHaveCount(0);
  await expect(page).toHaveURL(/\/studio\/$/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(asked).toEqual([]);
});
