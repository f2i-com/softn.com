/**
 * The landing page leads with the apps and has starters to change, and Fieldnotes
 * is the shipped app that keeps what is typed in it. These checks use the built,
 * same-origin deployment and real browser storage; no AI provider, mocked
 * application records, or API keys.
 */
import { expect, test } from '@playwright/test';
import { unzipSync } from 'fflate';
import { watchConsole } from '../helpers/console';

const BUNDLE_PATH = '/examples/Fieldnotes.softn';

test('each starter runs, and opens to be changed, from the same shipped app', async ({ page, request }) => {
  await page.goto('/#offline-examples');
  for (const [name, source] of [['Trail Pack', 'app.js'], ['Ratio Bar', 'main.jsx'], ['Swatchbook', 'App.vue']]) {
    const card = page.locator('#offline-examples').getByRole('listitem').filter({ hasText: name });
    await card.locator('img').evaluate((image: HTMLImageElement) => image.decode());
    const run = card.getByRole('link', { name: 'Run it: ' + name, exact: true });
    const bundle = new URL((await run.getAttribute('href'))!, page.url()).searchParams.get('open');
    expect(bundle).toMatch(/^\/examples\/[^/]+\.softn$/);
    const archive = await request.get(bundle!);
    expect(archive.ok()).toBe(true);
    const bytes = new Uint8Array(await archive.body());
    expect(Array.from(bytes.subarray(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect(Object.keys(unzipSync(bytes))).toContain(source);
    await card.getByText('Change it', { exact: true }).click();
    for (const [label, path] of [[/^Run it/, '/web/'], [/^With AI/, '/studio/'], [/^By hand/, '/builder/']] as const) {
      const link = new URL((await card.getByRole('link', { name: label }).getAttribute('href'))!, page.url());
      expect(link.origin).toBe(new URL(page.url()).origin);
      expect(link.pathname).toBe(path);
      expect(link.searchParams.get('open')).toBe(bundle);
    }
    // The open menu may lie over the next card.
    await page.keyboard.press('Escape');
  }
  // Changing one starts with the code, and with the running app in sight where there is room for both. A phone shows the app, and the code is one tap away.
  const first = page.locator('#offline-examples').getByRole('listitem').filter({ hasText: 'Trail Pack' });
  await first.getByText('Change it', { exact: true }).click();
  await first.getByRole('link', { name: /^By hand/ }).click();
  const { width } = page.viewportSize()!;
  if (width < 640) {
    await expect(page.getByRole('button', { name: 'Preview', exact: true })).toHaveAttribute('aria-pressed', 'true', { timeout: 60_000 });
    await expect(page.getByRole('button', { name: 'Code', exact: true })).toBeInViewport({ ratio: 1 });
    return;
  }
  await expect(page.locator('textarea.softn-editor-field')).toHaveValue(/<title>Trail Pack<\/title>/, { timeout: 60_000 });
  if (width >= 1024) await expect(page.getByRole('button', { name: 'Live preview' })).toHaveAttribute('aria-pressed', 'true');
});

test.describe('landing workspace and the Fieldnotes teaching app', () => {
  test('the hero is the apps to play, the box to make one is under it, and the steps start with opening one', async ({ page }, testInfo) => {
    const log = watchConsole(page, testInfo);
    try {
      await page.goto('/');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Open an app. Change it. Share it as one file.');
      const hero = page.locator('#top');
      await expect(hero.getByRole('link', { name: 'Browse apps', exact: true })).toHaveAttribute('href', '/apps');
      await expect(hero.getByRole('button', { name: 'Open a file', exact: true })).toBeVisible();
      await hero.getByRole('link', { name: 'Make your own', exact: true }).click();
      const create = page.locator('#create');
      const make = create.getByRole('link', { name: 'Build it', exact: true });
      await expect(make).toBeInViewport({ ratio: 1 });
      // What is typed goes along to Agent.
      await create.getByRole('textbox', { name: 'What do you want to make?' }).fill('A tide table');
      await expect(make).toHaveAttribute('href', /^\/studio\/#/);
      // The directory's featured shelf is the hero's picture: the deployment seeds it from the shipped examples.
      const names = hero.locator('.stage-names button');
      await expect(names.first()).toBeVisible({ timeout: 30_000 });
      expect(await names.count()).toBeGreaterThanOrEqual(3);
      await expect(hero.getByRole('link', { name: /^About it: / })).toHaveAttribute('href', /^\/app\//);
      // Nothing runs on the front page: no app is embedded in it.
      await expect(page.locator('iframe')).toHaveCount(0);

      // There is one bar, with no second row of links under it (docs-and-bar.spec.ts holds a phone's first screen).
      await expect(page.getByRole('navigation', { name: 'On this page', exact: true })).toHaveCount(0);
      await page.goto('/#how');
      const how = page.locator('#how');
      await expect(how).toBeInViewport();
      const steps = how.locator('.how-steps li');
      await expect(steps.getByRole('heading')).toHaveText(['Open an app', 'Change it', 'Share it as one file']);
      await expect(steps.first().getByRole('link', { name: 'Apps', exact: true })).toHaveAttribute('href', '/apps');
      await expect(page.locator('#why')).toContainText('Every app runs in a sandbox.');
      // Old addresses of parts that have moved or been folded together still land on something.
      for (const id of ['create', 'idea', 'try-it', 'offline-examples', 'games', 'directory', 'why', 'flash-showcase', 'office-bi-showcase', 'native-apps-showcase']) {
        await page.goto('/#' + id);
        await expect(page.locator('#' + id)).toBeInViewport();
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await testInfo.attach('landing-apps-hero', { body: await page.screenshot(), contentType: 'image/png' });
      expect(log.uncaught).toEqual([]);
    } finally {
      await log.attach('landing-apps-hero');
    }
  });

  test('the live sample stays separate from saved Fieldnotes tasks', async ({ page }) => {
    await page.goto(`/web/?open=${encodeURIComponent(BUNDLE_PATH)}`);
    await expect(page.locator('#fn-title')).toBeVisible({ timeout: 60_000 });
    await page.locator('#fn-title').fill('My saved runtime task');
    await page.getByRole('button', { name: /Add task/ }).click();
    await expect(page.locator('[aria-label="Total tasks"]')).toHaveText('6');
    await page.goto('/web/?preview=fieldnotes');
    await expect(page.locator('[aria-label="Total tasks"]')).toHaveText('5', { timeout: 60_000 });
    await expect(page.getByText('My saved runtime task', { exact: true })).toHaveCount(0);
    await page.locator('#fn-title').fill('Disposable preview task');
    await page.getByRole('button', { name: /Add task/ }).click();
    await expect(page.locator('[aria-label="Total tasks"]')).toHaveText('6');
    await page.reload();
    await expect(page.locator('[aria-label="Total tasks"]')).toHaveText('5', { timeout: 60_000 });
    await page.goto(`/web/?open=${encodeURIComponent(BUNDLE_PATH)}`);
    await expect(page.getByText('My saved runtime task', { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('Disposable preview task', { exact: true })).toHaveCount(0);
    await expect(page.locator('[aria-label="Total tasks"]')).toHaveText('6');
  });

  test('Try Fieldnotes creates a task, updates its dashboard, and keeps completion after reload', async ({ page }, testInfo) => {
    const log = watchConsole(page, testInfo);
    try {
      await page.goto(`/web/?open=${encodeURIComponent(BUNDLE_PATH)}`);
      await expect(page.getByRole('heading', { name: 'Make space for what matters.', exact: true })).toBeVisible({ timeout: 60_000 });
      const total = page.locator('[aria-label="Total tasks"]');
      const active = page.locator('[aria-label="Active tasks"]');
      const done = page.locator('[aria-label="Completed tasks"]');
      await expect(total).toHaveText(/^\d+$/);
      await expect(active).toHaveText(/^\d+$/);
      await expect(done).toHaveText(/^\d+$/);
      const before = {
        total: Number(await total.textContent()),
        active: Number(await active.textContent()),
        done: Number(await done.textContent()),
      };
      const title = `${testInfo.project.name} fieldnotes persistence check`;
      await page.locator('#fn-title').fill(title);
      await page.locator('#fn-lane').selectOption('Build');
      await page.getByRole('button', { name: /Add task/ }).click();

      const complete = page.getByRole('button', { name: `Complete ${title}`, exact: true });
      const reopen = page.getByRole('button', { name: `Reopen ${title}`, exact: true });
      await expect(complete).toBeVisible();
      await expect(page.locator('.fn-task').filter({ hasText: title })).toHaveCount(1);
      await expect(page.locator('#fn-title')).toHaveValue('');
      await expect(total).toHaveText(String(before.total + 1));
      await expect(active).toHaveText(String(before.active + 1));
      await expect(done).toHaveText(String(before.done));

      await complete.click();
      await expect(reopen).toBeVisible();
      await expect(active).toHaveText(String(before.active));
      await expect(done).toHaveText(String(before.done + 1));
      const filters = page.getByRole('group', { name: 'Filter tasks', exact: true });
      await filters.getByRole('button', { name: 'Active', exact: true }).click();
      await expect(reopen).toHaveCount(0);
      await filters.getByRole('button', { name: 'Done', exact: true }).click();
      await expect(reopen).toBeVisible();

      // A fresh runtime must restore the stored record, not reseed away changes.
      await page.reload();
      await expect(reopen).toBeVisible({ timeout: 60_000 });
      await expect(complete).toHaveCount(0);
      await expect(page.locator('.fn-task').filter({ hasText: title })).toHaveCount(1);
      await expect(total).toHaveText(String(before.total + 1));
      await expect(done).toHaveText(String(before.done + 1));
      await expect(page.getByRole('alert')).toHaveCount(0);
      await testInfo.attach('fieldnotes-persisted-task', { body: await page.screenshot(), contentType: 'image/png' });
      expect(log.uncaught).toEqual([]);
    } finally {
      await log.attach('fieldnotes-runtime');
    }
  });
});
