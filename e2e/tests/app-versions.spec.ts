/**
 * An update of an app, and a copy a person makes of one, with what they saved in it: all of it
 * or none, and the way back.
 *
 * The app is the Work orders example, served here at an address of the directory's, first one
 * version and then the next. The storage under it is the browser's own, held back or broken off
 * by the test. What each version has in the end is read back by Node's SQLite.
 */
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { containerBundle } from '../helpers/bundle';
import { shown } from '../helpers/container';
import { add, kept, listed, prepare, ready, SEEDS, storage, titles, workOrders } from '../helpers/databases';
import { savedApp } from '../helpers/library';

// A service worker's own requests are not the page's, and in WebKit not the test's to answer.
test.use({ serviceWorkers: 'block' });

const ADDRESS = '/web/app/work-orders';
const tables = (...migrations: Array<Record<string, unknown>>) => ({
  databases: [{ name: 'app', engine: 'sqlite', file: 'app.db', persist: true, seedSql: 'backend/schema.sql', schemaVersion: 1 + migrations.length, migrations }],
});
const FIRST = workOrders();
const NEXT = workOrders({ version: '2.0.0', ...tables({ version: 2, sql: "ALTER TABLE orders ADD COLUMN note TEXT DEFAULT ''" }) });
const BROKEN = workOrders({ version: '2.0.0', ...tables({ version: 2, sql: 'ALTER TABLE orders ADD COLUMN note TEXT; INSERT INTO no_such_table VALUES (1)' }) });

/** The directory: whichever version it has now. */
async function directory(page: Page, first = FIRST): Promise<{ publish: (bundle: Buffer) => void }> {
  let current = first;
  await page.context().route('**/api/apps/work-orders**', (route) =>
    new URL(route.request().url()).pathname.endsWith('/bundle.softn')
      ? route.fulfill({ status: 200, contentType: 'application/octet-stream', body: current })
      : route.fulfill({ status: 404, json: { ok: false } }));
  return { publish: (bundle) => { current = bundle; } };
}
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const question = (page: Page, name = 'Work orders has been updated') => page.getByRole('heading', { name, exact: true });

/** What each version's database has, oldest version first, by a SQLite that is not the app's. */
async function databases(page: Page, info: TestInfo): Promise<string[][]> {
  const found = await kept(page);
  const all: string[][] = [];
  for (const [n, record] of found.entries()) all.push(await titles(record, info.outputPath(`app-${n}.db`)));
  return all.sort((a, b) => a.length - b.length || String(a).localeCompare(String(b)));
}

/** The first version, used, and then the next one published at its address. */
async function used(page: Page, next: Buffer): Promise<void> {
  await prepare(page.context());
  const { publish } = await directory(page);
  await page.goto(ADDRESS);
  await ready(page);
  await add(page, 'Before the update');
  await listed(page, 'Before the update');
  publish(next);
  await page.goto(ADDRESS);
  await expect(question(page)).toBeVisible({ timeout: 60_000 });
}

test('an update goes on with the data, and going back brings the version and its data together', { tag: '@engines', annotation: { type: 'covers', description: 'a migration' } }, async ({ page }, info) => {
  await used(page, NEXT);
  const said = page.locator('.softn-continue');
  await expect(said).toContainText('1 database');
  await expect(said).toContainText('This version changes how app.db is laid out.');
  expect(await databases(page, info)).toEqual([[...SEEDS, 'Before the update']]);
  await button(page, 'Continue with my data').click();
  await ready(page);
  await listed(page, 'Before the update');
  await add(page, 'After the update');
  await listed(page, 'After the update');

  page.once('dialog', (dialog) => { expect(dialog.message()).toMatch(/^Go back to version 1\.0\.0\? It opens with its own data/); void dialog.accept(); });
  await button(page, 'More for Work orders').click();
  await page.getByRole('menuitem', { name: /^Go back to version 1\.0\.0/ }).click();
  await ready(page);
  await listed(page, 'Before the update');
  await expect.poll(() => shown(page)).not.toContain('After the update');
  await add(page, 'Back on the first');
  await listed(page, 'Back on the first');
  const both = [[...SEEDS, 'Before the update', 'After the update'], [...SEEDS, 'Before the update', 'Back on the first']];
  await expect.poll(() => databases(page, info)).toEqual(both);

  // The address has the newer version still, and does not take them there unasked.
  await page.goto(ADDRESS);
  await expect(question(page, 'You went back to version 1.0.0')).toBeVisible({ timeout: 60_000 });
  await button(page, 'Open version 1.0.0').click();
  await listed(page, 'Back on the first');
  await page.goto(ADDRESS);
  await button(page, 'Use version 2.0.0').click({ timeout: 60_000 });
  await ready(page);
  await listed(page, 'After the update');
  expect(await databases(page, info)).toEqual(both);
});

test('an update that cannot change the database says so, and the version before it is one press away', { tag: '@engines', annotation: { type: 'covers', description: 'a migration that fails and is taken back' } }, async ({ page }, info) => {
  await used(page, BROKEN);
  await button(page, 'Continue with my data').click();
  const card = page.getByRole('alert').filter({ hasText: 'This app couldn’t start' });
  await expect(card).toContainText('no_such_table', { timeout: 60_000 });
  await expect(card).toContainText('Version 1.0.0 is still on this device, with your data as it was before the update.');
  page.once('dialog', (dialog) => void dialog.accept());
  await card.getByRole('button', { name: 'Go back to version 1.0.0' }).click();
  await ready(page);
  await listed(page, 'Before the update');
  await add(page, 'Still working');
  await listed(page, 'Still working');
  const all = await databases(page, info);
  expect(all.at(-1)).toEqual([...SEEDS, 'Before the update', 'Still working']);
  // The half of the change that went through was taken back.
  expect(all[0]).toEqual([...SEEDS, 'Before the update']);
});

test('a tab closed while the data is copied leaves nothing half done, and the question is asked again', async ({ page, context }, info) => {
  await used(page, NEXT);
  await storage(page, 'hold');
  await button(page, 'Continue with my data').click();
  await expect(button(page, 'Cancel')).toBeVisible();
  const mark = (of: Page) => of.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('softn-web:carrying:')).length);
  await expect.poll(() => mark(page)).toBe(1);
  await page.close();

  const again = await context.newPage();
  await again.goto(ADDRESS);
  await expect(question(again)).toBeVisible({ timeout: 60_000 });
  expect(await mark(again)).toBe(0);
  expect(await databases(again, info)).toEqual([[...SEEDS, 'Before the update']]);
  await button(again, 'Continue with my data').click();
  await ready(again);
  await listed(again, 'Before the update');
});

test('storage that refuses, and a person who stops it, leave both versions as they were', async ({ page }, info) => {
  await used(page, NEXT);
  const before = [[...SEEDS, 'Before the update']];
  await storage(page, 'abort');
  await button(page, 'Continue with my data').click();
  await expect(page.getByRole('alert')).toContainText('Your data could not be brought along.');
  await expect(page.getByRole('alert')).toContainText('Nothing was changed.');
  expect(await databases(page, info)).toEqual(before);

  await storage(page, 'hold');
  await button(page, 'Continue with my data').click();
  await button(page, 'Cancel').click();
  await storage(page);
  await expect(page.getByRole('alert')).toHaveText('Stopped. Nothing was changed.');
  expect(await databases(page, info)).toEqual(before);

  await button(page, 'Continue with my data').click();
  await ready(page);
  await listed(page, 'Before the update');
});

test('a person’s own copy of an app takes its backend’s database with it, or starts without', async ({ page }, info) => {
  await prepare(page.context());
  const counter = containerBundle({
    'manifest.json': JSON.stringify({
      name: 'Kept orders', version: '1.0.0', main: 'ui/main.ui', files: { ui: ['ui/main.ui'], logic: ['logic/main.logic'] },
      backend: { runtime: 'javascript', entry: 'backend.js', mode: 'api', routes: ['/api/'] },
      databases: [{ name: 'app', engine: 'sqlite', file: 'app.db', persist: true, seedSql: 'CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY, title TEXT)' }],
    }),
    'permission.json': JSON.stringify({ permissions: {} }),
    'ui/main.ui': '<logic src="../logic/main.logic" /><App><Button onClick={add}>Add one</Button><Text>Orders: {orders}</Text></App>',
    'logic/main.logic': "let orders = 'none yet'\nfunction add() {\n  softn.net.fetch('/api/add', { method: 'POST' }, function (answer) { orders = JSON.parse(answer.body).orders })\n}\n",
    'backend.js': `globalThis.handleRequest = () => {
  const db = sqlite.open('app.db');
  try { db.execute("INSERT INTO orders (title) VALUES ('One more')"); return { status: 200, json: { orders: db.query('SELECT count(*) AS n FROM orders').rows[0].n } }; } finally { db.close(); }
};`,
  });
  await page.context().route('**/api/apps/kept-orders**', (route) =>
    new URL(route.request().url()).pathname.endsWith('/bundle.softn')
      ? route.fulfill({ status: 200, contentType: 'application/octet-stream', body: counter })
      : route.fulfill({ status: 404, json: { ok: false } }));
  const open = async (): Promise<void> => { await page.goto('/web/app/kept-orders'); };
  const press = page.getByRole('button', { name: /^Add (?:one|1)$/ });
  const edit = async (): Promise<void> => {
    await button(page, 'Change it').click();
    await page.getByRole('menuitem', { name: /here/i }).click();
    await expect(page.getByRole('group', { name: 'Your copy starts with' })).toBeVisible({ timeout: 60_000 });
  };
  const change = async (): Promise<void> => {
    await page.locator('.softn-edit-codebox textarea').first().click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' ');
    await expect(page.locator('.softn-edit-status')).toContainText('This makes your own copy, “Kept orders (my copy', { timeout: 60_000 });
  };
  await open();
  await press.click({ timeout: 60_000 });
  await expect(page.getByText('Orders: 1')).toBeVisible();
  // Pressed again and copied at once: what is not saved yet is saved first.
  await press.click();
  await expect(page.getByText('Orders: 2')).toBeVisible();
  await edit();
  await expect(page.getByRole('radio', { name: /^My data: 1 database/ })).toBeChecked();
  await change();
  await press.click();
  await expect(page.getByText('Orders: 3')).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => databases(page, info)).toEqual([['One more', 'One more'], ['One more', 'One more', 'One more']]);

  await open();
  await expect(press).toBeVisible({ timeout: 60_000 });
  await edit();
  await page.getByRole('radio', { name: 'Nothing' }).check();
  await change();
  await press.click();
  await expect(page.getByText('Orders: 1')).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => databases(page, info)).toEqual([['One more'], ['One more', 'One more'], ['One more', 'One more', 'One more']]);
  await page.locator('.softn-frame-home').click();
  await expect(savedApp(page, 'Kept orders').card).toBeVisible();
  await expect(savedApp(page, 'Kept orders (my copy)').card).toBeVisible();
});
