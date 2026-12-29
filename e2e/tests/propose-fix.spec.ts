/**
 * "Propose a fix" in the Agent, in a browser: a request that fails is chosen in the developer
 * panel, the person's model (a stand-in here) answers, its test runs on a copy on the real
 * engines, and the app changes when the person says so and not before.
 */
import { expect, test, type Page } from '@playwright/test';
import { openFileInAgent } from '../helpers/agentStart';
import { keepShadowRoots, textIn } from '../helpers/container';
import { add, ready, workOrders } from '../helpers/databases';

const MODEL = 'http://localhost:11999';
const FIX = {
  diagnosis: 'The program writes to a column called "titel", which the table does not have.',
  changes: [{ path: 'backend/index.ts', find: 'INSERT INTO orders (titel)', replace: 'INSERT INTO orders (title)' }],
  test: { name: 'An order can be added', steps: [{ method: 'POST', path: '/api/orders', body: { command: 'add', title: 'Check the lamps' }, expect: { status: 200, contains: ['Check the lamps'] } }] },
};
const panel = (page: Page) => page.getByRole('region', { name: 'Developer tools' });
const dialog = (page: Page) => page.getByRole('dialog');

async function brokenApp(page: Page): Promise<string[]> {
  const sent: string[] = [];
  await page.route(`${MODEL}/**`, async (route) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    sent.push(route.request().postData() ?? '');
    return route.fulfill({ json: { choices: [{ message: { content: JSON.stringify(FIX) }, finish_reason: 'stop' }], usage: {} }, headers: cors });
  });
  await keepShadowRoots(page);
  await page.addInitScript((baseUrl) => {
    localStorage.setItem('softn.studio.settings.v1', JSON.stringify({
      providers: [{ id: 'mine', name: 'My own model', type: 'custom', apiKey: '', baseUrl, modelId: 'a-model' }], activeProviderId: 'mine',
      modelProfile: { architect: '', builder: '', repair: '', vision: '' }, maxIterations: 10, tokenBudget: 100000,
    }));
  }, `${MODEL}/v1`);
  await page.goto('/studio/');
  await openFileInAgent(page, 'WorkOrders.softn', workOrders({}, (text) => text.replace('INSERT INTO orders (title)', 'INSERT INTO orders (titel)')));
  await ready(page);
  await page.getByRole('button', { name: 'Developer tools', exact: true }).click();
  // The preview is smaller from then on.
  await expect(panel(page)).toContainText('Recording.');
  await add(page, 'For Mrs Private');
  await expect.poll(() => textIn(page, '#status')).toContain('Could not update');
  await panel(page).getByRole('row').filter({ hasText: '500' }).getByRole('button').click();
  await expect(panel(page)).toContainText('It failed (SQLite error');
  await panel(page).getByRole('button', { name: 'Propose a fix' }).click();
  return sent;
}

test('a fix is asked for, tried on a copy, shown, and applied when the person says so', async ({ page }, info) => {
  const sent = await brokenApp(page);
  await expect(dialog(page)).toContainText('This goes to My own model (a-model).');
  await expect(dialog(page)).toContainText('failed with SQLite error');
  await page.screenshot({ path: info.outputPath('ask.png') });
  expect(sent).toEqual([]);
  await dialog(page).getByRole('button', { name: 'Ask for a fix' }).click();
  await expect(dialog(page).getByRole('status')).toHaveText('“An order can be added” fails in the app as it is and passes with the change.', { timeout: 60_000 });
  await expect(dialog(page).getByLabel('Changes to backend/index.ts')).toContainText('INSERT INTO orders (title)');
  await page.screenshot({ path: info.outputPath('fix.png') });
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain('SQLite error');
  expect(sent[0]).not.toContain('Private');
  // The app is as it was, until this.
  await dialog(page).getByRole('button', { name: 'Apply this change' }).click();
  await expect(dialog(page)).toHaveCount(0);
  await ready(page);
  await add(page, 'It works now');
  await expect.poll(() => textIn(page, '#orders'), { timeout: 30_000 }).toContain('It works now');
});

test('discarded, it changes nothing', async ({ page }) => {
  await brokenApp(page);
  await dialog(page).getByRole('button', { name: 'Ask for a fix' }).click();
  await expect(dialog(page).getByRole('button', { name: 'Apply this change' })).toBeEnabled({ timeout: 60_000 });
  await dialog(page).getByRole('button', { name: 'Discard it' }).click();
  await page.getByRole('button', { name: 'Files', exact: true }).click();
  await expect(page.getByText('tests', { exact: true })).toHaveCount(0);
});
