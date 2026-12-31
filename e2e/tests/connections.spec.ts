/**
 * Four apps that work together (examples/connected-apps): one reads the fields of another that the
 * person allowed, and tells it things that arrive once, however often they are sent. On the real
 * engines and the browser's own storage, with each app's database read by Node's SQLite.
 */
import { writeFileSync } from 'node:fs';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { filesOf, pack } from '../../examples/connected-apps/pack.mjs';
import { clickIn, openBundle, seeIn, textIn } from '../helpers/container';
import { kept, prepare, storage } from '../helpers/databases';
import { savedApp } from '../helpers/library';

type App = 'customers' | 'inventory' | 'invoicing' | 'appointments';
const NAMES: Record<App, string> = { customers: 'Customers', inventory: 'Inventory', invoicing: 'Invoicing', appointments: 'Appointments' };
const LISTS: Record<App, string> = { customers: '#activity', inventory: '#items', invoicing: '#invoices', appointments: '#appointments' };
const bundle = (app: App) => Buffer.from(pack(filesOf(app)));

const says = (page: Page, selector: string, text: string | RegExp) => expect.poll(() => textIn(page, selector).catch(() => null), { timeout: 60_000 }).toMatch(text);
const started = (page: Page, app: App) => says(page, LISTS[app], /\S/);
async function open(page: Page, app: App): Promise<void> {
  await openBundle(page, `${app}.softn`, bundle(app));
  await started(page, app);
}
async function again(page: Page, app: App): Promise<void> {
  await page.goto('/web/');
  await savedApp(page, NAMES[app]).open.click({ timeout: 60_000 });
  await started(page, app);
}
async function fill(page: Page, fields: Record<string, string>): Promise<void> {
  for (const [id, text] of Object.entries(fields)) {
    await clickIn(page, `#${id}`);
    await page.keyboard.press('Control+A');
    await page.keyboard.type(text);
    await expect.poll(async () => (await seeIn(page, `#${id}`))?.value).toBe(text);
  }
  await page.keyboard.press('Enter');
}
async function allow(page: Page, module: 'customers' | 'stock'): Promise<void> {
  const yes = page.getByRole('dialog').getByRole('button', { name: 'Allow', exact: true });
  // An app that got no for an answer can ask again after a moment, at another press.
  await expect(async () => {
    await clickIn(page, `#connect-${module}`);
    await expect(yes).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await yes.click();
  await says(page, `#${module}-state`, /: from /);
}
async function rows(page: Page, info: TestInfo, app: App, sql: string): Promise<unknown[]> {
  const { DatabaseSync } = await import('node:sqlite');
  const record = (await kept(page)).find(({ dbKey }) => dbKey.endsWith(`${app}.db`))!;
  const file = info.outputPath(`${app}.db`);
  writeFileSync(file, Buffer.from(record.bytes));
  const db = new DatabaseSync(file, { readOnly: true });
  try { return db.prepare(sql).all().map((row) => ({ ...row })); } finally { db.close(); }
}
const ada = { name: 'Ada', email: 'ada@example.com', phone: '555-0100', note: 'owes money' };

test.beforeEach(({ context }) => prepare(context));

test('an invoice is written to a customer of another app, with the fields that were allowed and no others', async ({ page, context, browserName }, info) => {
  test.setTimeout(240_000);
  await open(page, 'customers');
  await fill(page, ada);
  await says(page, '#customers', /Ada/);
  await open(page, 'inventory');
  await fill(page, { name: 'Lamp', price: '12.5', amount: '8' });
  await says(page, '#items', /Lamp, 12\.50, 8 in stock/);

  await open(page, 'invoicing');
  await says(page, '#customers-state', /Nobody has allowed/);
  expect((await seeIn(page, '#customer'))!.attrs).toHaveProperty('disabled');
  // No is an answer, and nothing is read.
  await clickIn(page, '#connect-customers');
  const dialog = page.getByRole('dialog', { name: 'Let Invoicing use Customers?' });
  await expect(dialog).toContainText('To write invoices to them.');
  await expect(dialog).toContainText('id, name, email');
  await expect(dialog).not.toContainText('phone');
  await dialog.evaluate((el) => Promise.all(el.getAnimations().map((one) => one.finished)));
  await page.screenshot({ path: info.outputPath('ask.png') });
  await dialog.getByRole('button', { name: 'Not now' }).click();
  await expect(dialog).toHaveCount(0);
  await says(page, '#customers-state', /Nobody has allowed/);

  await allow(page, 'customers');
  await allow(page, 'stock');
  await says(page, '#customer', /Ada \(ada@example\.com\)/);
  // Both other apps are closed. Nothing of this needs a network either. (Told to be offline, Playwright's
  // WebKit starts no Worker, though the service worker has its file, so there it is done with a network.
  // With the connection really gone it does: database-durability.spec.ts.)
  await context.setOffline(browserName !== 'webkit');
  await fill(page, { quantity: '3' });
  await says(page, '#invoices', /1: Ada, 3 × Lamp, 37\.50/);
  await says(page, '#item', /5 in stock/);
  await context.setOffline(false);
  await expect.poll(() => textIn(page, '#customers-state')).toBe('Customers: from Customers');

  // Each has its own database, and what was not allowed is in none but its own.
  const all = await kept(page);
  expect(all.map(({ dbKey }) => dbKey.split(/[/:]/).at(-1)).sort()).toEqual(['customers.db', 'inventory.db', 'invoicing.db']);
  for (const { dbKey, bytes } of all) {
    const text = Buffer.from(bytes).toString('latin1');
    for (const secret of ['555-0100', 'owes money']) expect(text.includes(secret), `${secret} in ${dbKey}`).toBe(dbKey.endsWith('customers.db'));
  }
  expect(await rows(page, info, 'customers', 'SELECT app, customer_id, what FROM activity')).toEqual([{ app: 'Invoicing', customer_id: 1, what: 'Invoice 1 over 37.50' }]);
  // The id it came with says which app sent it, so another one's first invoice is not taken for this.
  const [{ delivery }] = await rows(page, info, 'customers', 'SELECT delivery FROM activity') as { delivery: string }[];
  expect(delivery).toMatch(/^[0-9a-f]{12}:\S+$/);

  // The third app that uses them is asked about for itself.
  await open(page, 'appointments');
  await says(page, '#customers-state', /Nobody has allowed/);
  await allow(page, 'customers');
  await says(page, '#customer', /^Ada$/);
  await clickIn(page, '#at');
  // Each browser has its own way to type a day, so it is put in as Playwright's fill() does.
  await page.evaluate(() => {
    const at = (window as unknown as { __softnRoots: ShadowRoot[] }).__softnRoots.map((root) => root.querySelector<HTMLInputElement>('#at')).find((one) => one?.isConnected)!;
    at.value = '2027-02-02T09:30';
    for (const type of ['input', 'change']) at.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
  });
  await page.keyboard.press('Enter');
  await says(page, '#appointments', /2027-02-02 09:30: Ada/);
  await expect.poll(() => rows(page, info, 'customers', 'SELECT app FROM activity ORDER BY rowid')).toEqual([{ app: 'Invoicing' }, { app: 'Appointments' }]);
  await again(page, 'customers');
  await says(page, '#activity', /Ada: Appointment on 2027-02-02 at 09:30 \(Appointments\)/);
  await says(page, '#activity', /Ada: Invoice 1 over 37\.50 \(Invoicing\)/);

  // Taken back from the app that is used, it ends for the one that uses it.
  await page.getByRole('button', { name: 'More for Customers' }).click();
  await page.getByRole('menuitem', { name: 'Connections' }).click();
  const list = page.getByRole('dialog', { name: 'Connections of Customers' });
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await page.screenshot({ path: info.outputPath('list.png') });
  await list.getByRole('button', { name: 'Take back what Invoicing may do with Customers' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await list.getByRole('button', { name: 'Close' }).click();
  await again(page, 'invoicing');
  await says(page, '#customers-state', /Nobody has allowed/);
  await says(page, '#stock-state', /from Inventory/);
  await says(page, '#invoices', /1: Ada, 3 × Lamp/);
});

test('of two apps with one name the person says which, and the other one is asked nothing', async ({ page }, info) => {
  test.setTimeout(240_000);
  await open(page, 'customers');
  await fill(page, ada);
  await says(page, '#customers', /Ada/);
  // Anybody can call an app "Customers".
  const files = filesOf('customers');
  const manifest = JSON.parse(files['manifest.json']);
  await openBundle(page, 'another.softn', Buffer.from(pack({ ...files, 'manifest.json': JSON.stringify({ ...manifest, version: '9.9.9' }) })));
  await started(page, 'customers');
  await fill(page, { ...ada, name: 'Nobody', email: 'nobody@example.com' });
  await says(page, '#customers', /Nobody/);

  await open(page, 'invoicing');
  await clickIn(page, '#connect-customers');
  const dialog = page.getByRole('dialog', { name: 'Let Invoicing use another app?' });
  await expect(dialog.getByRole('radio')).toHaveCount(2);
  for (const one of await dialog.getByRole('radio').all()) await expect(one).not.toBeChecked();
  const yes = dialog.getByRole('button', { name: 'Allow', exact: true });
  await page.waitForTimeout(1_500);
  await expect(yes).toBeDisabled();
  await dialog.evaluate((el) => Promise.all(el.getAnimations().map((one) => one.finished)));
  await page.screenshot({ path: info.outputPath('which.png') });
  await dialog.getByRole('radio', { name: /Version 1\.0\.0, opened from a file/ }).check();
  await yes.click();
  await says(page, '#customers-state', /: from Customers/);
  await expect.poll(() => textIn(page, '#customer')).toMatch(/Ada/);
  expect(await textIn(page, '#customer')).not.toContain('Nobody');
});

test('what cannot be saved by the other app is sent again, and is there once', async ({ page, context }, info) => {
  test.setTimeout(240_000);
  await open(page, 'inventory');
  await fill(page, { name: 'Lamp', price: '10', amount: '8' });
  await says(page, '#items', /Lamp/);
  // Customers stays open, in a tab of its own: it is the copy there that answers.
  const other = await context.newPage();
  await open(other, 'customers');
  await fill(other, ada);
  await says(other, '#customers', /Ada/);
  await page.bringToFront();
  await open(page, 'invoicing');
  await allow(page, 'customers');
  await allow(page, 'stock');

  // It takes the invoice, and the browser does not keep its database: it has not arrived.
  await storage(other, 'abort');
  await fill(page, { quantity: '1' });
  await says(page, '#customers-state', /from Customers, 1 to be sent/);
  expect(await rows(page, info, 'customers', 'SELECT count(*) AS n FROM activity')).toEqual([{ n: 0 }]);
  await storage(other);
  await expect.poll(() => rows(page, info, 'customers', 'SELECT what FROM activity'), { timeout: 60_000 }).toEqual([{ what: 'Invoice 1 over 10.00' }]);
  await again(other, 'customers');
  await says(other, '#activity', /^Ada: Invoice 1 over 10\.00 \(Invoicing\)$/);
  await again(page, 'invoicing');
  await says(page, '#customers-state', /^Customers: from Customers$/);
});

test.describe('the other app is updated', () => {
  // A service worker's own requests are not the page's to answer.
  test.use({ serviceWorkers: 'block' });

  test('a version that fits goes on being used with the data it went on with, and one that does not is said', async ({ page, context }) => {
    test.setTimeout(240_000);
    let current = bundle('customers');
    await context.route('**/api/apps/customers**', (route) =>
      new URL(route.request().url()).pathname.endsWith('/bundle.softn')
        ? route.fulfill({ status: 200, contentType: 'application/octet-stream', body: current })
        : route.fulfill({ status: 404, json: { ok: false } }));
    const update = async (version: string, module: string) => {
      const files = filesOf('customers');
      const manifest = JSON.parse(files['manifest.json']);
      manifest.version = version;
      manifest.connections.offers[0].version = module;
      current = Buffer.from(pack({ ...files, 'manifest.json': JSON.stringify(manifest) }));
      await page.goto('/web/app/customers');
      await page.getByRole('button', { name: 'Continue with my data' }).click({ timeout: 60_000 });
      await says(page, '#customers', /Ada/);
    };
    await page.goto('/web/app/customers');
    await started(page, 'customers');
    await fill(page, ada);
    await says(page, '#customers', /Ada/);
    await open(page, 'invoicing');
    await allow(page, 'customers');

    await update('1.1.0', '1.1');
    await fill(page, { ...ada, name: 'Grace', email: 'grace@example.com' });
    await says(page, '#customers', /Grace/);
    await again(page, 'invoicing');
    // The version the person went on with, and not the one they allowed, which has the data of that day still.
    await says(page, '#customer', /Grace/);

    await update('2.0.0', '2.0');
    await again(page, 'invoicing');
    await says(page, '#customers-state', /Customers cannot be used\. It has version 2\.0 of “customers”, and 1\.0 is needed\./);
    expect((await seeIn(page, '#customer'))!.attrs).toHaveProperty('disabled');
  });
});
