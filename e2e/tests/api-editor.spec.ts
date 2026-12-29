/**
 * "App tables and API" in both editors, in a browser: customers and their invoices put into an app
 * somebody wrote, tried on a copy on the real engines first, then used by the running app, and
 * changed in the other editor with the hand-written part as it was.
 */
import { readFile } from 'node:fs/promises';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { openFileInAgent } from '../helpers/agentStart';
import { keepShadowRoots, openBundle, textIn } from '../helpers/container';
import { ready, workOrders } from '../helpers/databases';
import { BUILDER_OPEN, builderDownload } from '../helpers/editors';

const dialog = (page: Page) => page.getByRole('dialog');
async function openEditor(page: Page): Promise<void> {
  const files = page.getByRole('button', { name: 'Files', exact: true });
  const add = page.getByRole('button', { name: 'Add to the project', exact: true });
  await expect(add.or(files).first()).toBeVisible({ timeout: 60_000 });
  if (!await add.isVisible()) await files.click();
  await add.click();
  await page.getByRole('menuitem', { name: 'App tables and API', exact: true }).click();
}
async function tried(page: Page): Promise<void> {
  await dialog(page).getByRole('button', { name: 'See what would change' }).click();
  await expect(dialog(page).getByRole('status')).toContainText('The migration was run, taken back and run again', { timeout: 60_000 });
}
async function saved(page: Page, info: TestInfo, button: ReturnType<Page['getByRole']>, name: string) {
  const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
  const path = info.outputPath(name);
  await download.saveAs(path);
  const bytes = await readFile(path);
  const files = unzipSync(new Uint8Array(bytes));
  return { bytes, files: Object.fromEntries(Object.entries(files).map(([file, data]) => [file, strFromU8(data)])) };
}

test('customers and invoices, from the Agent to the running app and to Builder', async ({ page }, info) => {
  test.setTimeout(180_000);
  await keepShadowRoots(page);
  await page.goto('/studio/');
  // Its page shows what the new routes answer.
  const app = workOrders({}, undefined, (text) => `${text}
document.title = 'Work orders';
(async () => {
  const send = (path, method, body) => fetch(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.status);
  const said = [];
  said.push(await send('/api/customers', 'POST', { name: 'Ada', email: 'ada@example.com' }));
  said.push(await send('/api/customers', 'POST', { name: 'Ada', email: 'ada@example.com' }));
  said.push(await send('/api/invoices', 'POST', { number: 'A-1', total: 10, customer_id: 1 }));
  said.push(await send('/api/invoices', 'POST', { number: 'A-2', total: 10, customer_id: 9 }));
  said.push(await send('/api/customers/1', 'DELETE'));
  const p = document.createElement('p'); p.id = 'said'; p.textContent = said.join(' '); document.body.append(p);
})();
`);
  const own = strFromU8(unzipSync(new Uint8Array(app))['backend/index.ts']);
  await openFileInAgent(page, 'WorkOrders.softn', app);
  await ready(page);
  await openEditor(page);
  await expect(dialog(page).getByLabel('Table name').first()).toHaveValue('customers');
  await page.screenshot({ path: info.outputPath('design.png') });
  await tried(page);
  await expect(dialog(page).getByRole('status')).toContainText('The API of invoices: 10 requests answered as they should.');
  await expect(dialog(page).getByLabel('The migration', { exact: true })).toContainText('REFERENCES "customers" ("id") ON DELETE RESTRICT');
  await expect(dialog(page).getByLabel('The way back', { exact: true })).toContainText('DROP TABLE "customers"');
  await page.screenshot({ path: info.outputPath('change.png') });
  await dialog(page).getByRole('button', { name: 'Put it in the app' }).click();
  await expect(dialog(page)).toHaveCount(0);
  // A duplicate, an invoice of nobody, and a customer who has one are refused.
  await expect.poll(() => textIn(page, '#said').catch(() => ''), { timeout: 60_000 }).toBe('201 409 201 422 409');
  const agent = await saved(page, info, page.getByRole('button', { name: 'Download .softn', exact: true }), 'agent.softn');
  expect(agent.files['backend/index.ts'].startsWith(own)).toBe(true);

  await page.goto('/builder/');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: BUILDER_OPEN }).click()]);
  await chooser.setFiles(info.outputPath('agent.softn'));
  await openEditor(page);
  // What people have in their databases stays as it is; what is new may be added.
  await expect(dialog(page).getByLabel('Field 1 of customers')).toBeDisabled();
  await dialog(page).getByRole('button', { name: 'Add a field' }).first().click();
  await dialog(page).getByLabel('Field 3 of customers').fill('phone');
  await tried(page);
  await expect(dialog(page).getByLabel('The migration', { exact: true })).toHaveText('ALTER TABLE "customers" ADD COLUMN "phone" TEXT;');
  await dialog(page).getByRole('button', { name: 'Put it in the app' }).click();
  await expect(dialog(page)).toHaveCount(0);
  const builder = await saved(page, info, await builderDownload(page), 'builder.softn');
  expect(builder.files['backend/index.ts'].startsWith(own)).toBe(true);
  expect(JSON.parse(builder.files['manifest.json']).databases[0].migrations).toHaveLength(2);

  // The app as Agent made it is used, and then the one from Builder: the rows are there, with the new field.
  await openBundle(page, 'Shop.softn', builder.bytes);
  await expect.poll(() => textIn(page, '#said').catch(() => ''), { timeout: 60_000 }).toBe('201 409 201 422 409');
});

test('it fits a phone', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto('/studio/');
  await openFileInAgent(page, 'WorkOrders.softn', workOrders());
  await openEditor(page);
  await expect(dialog(page).getByRole('button', { name: 'See what would change' })).toBeInViewport();
  expect(await dialog(page).evaluate((el) => el.scrollWidth <= el.clientWidth && [...el.querySelectorAll('input, select, button')].every((one) => one.getBoundingClientRect().right <= innerWidth))).toBe(true);
  await page.screenshot({ path: info.outputPath('phone.png') });
});
