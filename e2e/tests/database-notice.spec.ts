/**
 * What the person sees when an app's own database is not kept, and what they can do about it.
 *
 * The app is the Work orders example, and a classic page with a backend of the same kind. The
 * storage under them is the browser's own, broken off by the test; what is saved in the end
 * is read back by Node's SQLite.
 */
import { expect, test, type Page } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { containerBundle } from '../helpers/bundle';
import { clickIn, openBundle, shown, textIn } from '../helpers/container';
import { add, kept, listed, prepare, ready, reopen, SEEDS, storage, titles, workOrders } from '../helpers/databases';
import { savedApp } from '../helpers/library';
import { test as offlineTest } from '../helpers/offlineSite';

const notice = (page: Page) => page.locator('[data-softn-databases="unsaved"]');
const button = (page: Page, name: string) => notice(page).getByRole('button', { name, exact: true });
const refused = (page: Page) => expect.poll(() => textIn(page, '#status')).toBe('Could not update the order book. Try again.');

/** The titles in the file a button gives the person. */
async function downloaded(page: Page, name = 'Download a copy'): Promise<string[]> {
  const [download] = await Promise.all([page.waitForEvent('download'), notice(page).or(page.locator('[data-softn-databases="undecided"]')).getByRole('button', { name, exact: true }).click()]);
  expect(download.suggestedFilename()).toBe('app.db');
  const db = new DatabaseSync(await download.path(), { readOnly: true });
  try { return db.prepare('SELECT title FROM orders ORDER BY id').all().map((row) => String(row.title)); } finally { db.close(); }
}

async function start(page: Page): Promise<void> {
  await openBundle(page, 'WorkOrders.softn', workOrders());
  await ready(page);
  await add(page, 'The first');
  await listed(page, 'The first');
  await expect(notice(page)).toHaveCount(0);
}

test('a save that failed stays said until it is mended, by the keyboard alone, once', async ({ context, page }, info) => {
  await prepare(context);
  await start(page);
  await storage(page, 'abort');
  await add(page, 'Not kept yet');
  await refused(page);
  await expect(notice(page).getByRole('alert')).toHaveText('Your last changes are not saved.');
  await expect(notice(page)).toContainText('app.db');
  await expect(notice(page)).toContainText(/Last saved today at/);

  // The app goes on under it, and another failure says nothing twice.
  await notice(page).evaluate((el) => { (el.querySelector('[role=alert]') as unknown as { same: boolean }).same = true; });
  await clickIn(page, '#title');
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Delete');
  await add(page, 'Nor this');
  await page.waitForTimeout(500);
  expect(await notice(page).count()).toBe(1);
  expect(await notice(page).evaluate((el) => (el.querySelector('[role=alert]') as unknown as { same?: boolean }).same)).toBe(true);

  await button(page, 'Try again').focus();
  await page.keyboard.press('Enter');
  await expect(notice(page).getByRole('alert').nth(1)).toContainText('Still not saved.');
  await page.keyboard.press('Tab');
  await expect(button(page, 'Download a copy')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(button(page, 'Try again')).toBeFocused();
  await storage(page);
  await page.keyboard.press('Enter');
  await expect(notice(page)).toHaveCount(0);
  // The button went with it; the keys are the app's again.
  expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
  expect(await titles((await kept(page))[0], info.outputPath('kept.db'))).toEqual([...SEEDS, 'The first', 'Not kept yet', 'Nor this']);
});

test('what cannot be saved can be downloaded, and the last save opened again', async ({ context, page }) => {
  await prepare(context);
  await start(page);
  await storage(page, 'abort');
  await add(page, 'Only here');
  await refused(page);
  expect(await downloaded(page)).toEqual([...SEEDS, 'The first', 'Only here']);

  await button(page, 'Go back to the last save').click();
  await expect(notice(page)).toContainText(/The app starts again with app\.db \(\d+ KB, saved today at .*\)\. What you changed since then is gone\./);
  await button(page, 'Keep working').click();
  await expect(button(page, 'Go back')).toHaveCount(0);
  await button(page, 'Go back to the last save').click();
  await button(page, 'Go back').click();
  await expect(notice(page)).toHaveCount(0);
  await expect.poll(() => textIn(page, '#orders').catch(() => ''), { timeout: 60_000 }).toContain('The first');
  expect(await textIn(page, '#orders')).not.toContain('Only here');
  // And it saves again.
  await storage(page);
  await add(page, 'After it');
  await listed(page, 'After it');
});

test('a tab that is behind is told, may keep its own work, and never writes over the newer', async ({ context, page }, info) => {
  await prepare(context);
  await start(page);
  const second = await context.newPage();
  await reopen(second);
  await add(second, 'From the second tab');
  await listed(second, 'From the second tab');
  await page.bringToFront();
  await add(page, 'Too late');
  await refused(page);
  await expect(notice(page).getByRole('alert')).toHaveText('This app was changed somewhere else.');
  // There is no way to press the older over the newer.
  await expect(button(page, 'Try again')).toHaveCount(0);
  expect(await downloaded(page)).toEqual([...SEEDS, 'The first', 'Too late']);
  const newer = [...SEEDS, 'The first', 'From the second tab'];
  expect(await titles((await kept(page))[0], info.outputPath('kept.db'))).toEqual(newer);
  await button(page, 'Open the saved data').click();
  await expect(notice(page)).toHaveCount(0);
  await expect.poll(() => textIn(page, '#orders').catch(() => ''), { timeout: 60_000 }).toContain('From the second tab');
  await add(page, 'In time');
  await listed(page, 'In time');
  expect(await titles((await kept(page))[0], info.outputPath('after.db'))).toEqual([...newer, 'In time']);
});

test('on a narrow screen all of it can be read and pressed, and the app used under it', async ({ context, page }) => {
  await prepare(context);
  await start(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await storage(page, 'abort');
  await add(page, 'On a phone');
  await refused(page);
  await button(page, 'Go back to the last save').click();
  await expect(button(page, 'Keep working')).toBeVisible();
  const said = await notice(page).evaluate((el) => {
    const box = el.getBoundingClientRect();
    return { width: el.scrollWidth <= el.clientWidth, height: box.height, buttons: [...el.querySelectorAll('button')].map((b) => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && r.height >= 32; }) };
  });
  expect(said.width).toBe(true);
  expect(said.buttons.length).toBeGreaterThanOrEqual(4);
  expect(said.buttons).not.toContain(false);
  expect(said.height, 'the app is still there under it').toBeLessThan(420);
  await storage(page);
  await clickIn(page, '#title');
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Delete');
  await add(page, 'On a phone, again');
  await expect(notice(page)).toHaveCount(0);
  await listed(page, 'On a phone, again');
});

test('of two sets of data an older SoftN left, the person chooses, and neither is lost', async ({ context, page }, info) => {
  await prepare(context);
  const databases = [{ name: 'app', engine: 'sqlite', persist: true, seedSql: 'backend/schema.sql' }];
  await openBundle(page, 'WorkOrders.softn', workOrders({ databases }));
  await ready(page);
  await add(page, 'Under the file');
  await listed(page, 'Under the file');
  await page.goto('/web/');
  // The same app, by its bare name, a row behind: as two ways of opening it in one app left them.
  const [record] = await kept(page);
  const file = info.outputPath('other.db');
  writeFileSync(file, Buffer.from(record.bytes));
  const db = new DatabaseSync(file);
  db.exec("UPDATE orders SET title = 'Under the name' WHERE title = 'Under the file'");
  db.close();
  await page.evaluate(async (bytes) => {
    const checksum = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)))].map((b) => b.toString(16).padStart(2, '0')).join('');
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('softn-container-sqlite');
      open.onsuccess = () => {
        const tx = open.result.transaction('blobs', 'readwrite');
        const store = tx.objectStore('blobs');
        store.openCursor().onsuccess = (event) => {
          const at = (event.target as IDBRequest<IDBCursorWithValue>).result;
          store.put({ ...at.value, dbKey: 'app', checksum, byteLength: bytes.length, bytes: new Uint8Array(bytes).buffer }, String(at.key).replace(/app\.db$/, 'app'));
        };
        tx.oncomplete = () => { open.result.close(); resolve(); };
        tx.onabort = () => reject(tx.error);
      };
    });
  }, [...readFileSync(file)]);
  expect((await kept(page)).map(({ dbKey }) => dbKey).sort()).toEqual(['app', 'app.db']);

  await page.goto('/web/');
  await savedApp(page, 'Work orders').open.click({ timeout: 60_000 });
  await ready(page);
  const both = page.locator('[data-softn-databases="undecided"]');
  await expect(both.getByRole('status')).toContainText('more than one set of saved data');
  await both.getByRole('button', { name: 'Compare them' }).click();
  await expect(both.getByRole('listitem')).toHaveCount(2);
  // Each by its own name until the person says: this app opens it by the file, and may by the name.
  await expect(both.getByRole('listitem').filter({ hasText: '(in use)' })).toHaveCount(2);
  expect(await textIn(page, '#orders')).toContain('Under the file');
  await both.getByRole('button', { name: 'Use app from now on', exact: true }).click();
  await expect.poll(() => textIn(page, '#orders').catch(() => ''), { timeout: 60_000 }).toContain('Under the name');
  await expect(both).toHaveCount(0);
  expect((await kept(page)).map(({ dbKey }) => dbKey).sort()).toEqual(['app', 'app.db']);
  await reopen(page);
  await listed(page, 'Under the name');
  await add(page, 'And after');
  await listed(page, 'And after');
  const now = await kept(page);
  expect(await titles(now.find(({ dbKey }) => dbKey === 'app')!, info.outputPath('name.db'))).toEqual([...SEEDS, 'Under the name', 'And after']);
  expect(await titles(now.find(({ dbKey }) => dbKey === 'app.db')!, info.outputPath('file.db'))).toEqual([...SEEDS, 'Under the file']);
  await expect(both).toHaveCount(0);
});

test('a classic app with a database of its own is told of in the same way', async ({ context, page }) => {
  await prepare(context);
  await openBundle(page, 'Counter.softn', containerBundle({
    'manifest.json': JSON.stringify({
      name: 'Kept counter', version: '1.0.0', main: 'ui/main.ui', files: { ui: ['ui/main.ui'], logic: ['logic/main.logic'] },
      backend: { runtime: 'javascript', entry: 'backend.js', mode: 'api', routes: ['/api/'] },
      databases: [{ name: 'app', engine: 'sqlite', file: 'app.db', persist: true, seedSql: 'CREATE TABLE IF NOT EXISTS rows (id INTEGER PRIMARY KEY)' }],
    }),
    'permission.json': JSON.stringify({ permissions: {} }),
    'ui/main.ui': '<logic src="../logic/main.logic" /><App><Button onClick={add}>Add one</Button><Text>Rows: {rows}</Text></App>',
    'logic/main.logic': "let rows = 'none yet'\nfunction add() {\n  softn.net.fetch('/api/add', { method: 'POST' }, function (answer) { rows = JSON.parse(answer.body).rows })\n}\n",
    'backend.js': `globalThis.handleRequest = () => {
  const db = sqlite.open('app.db');
  try { db.execute('INSERT INTO rows DEFAULT VALUES'); return { status: 200, json: { rows: db.query('SELECT count(*) AS n FROM rows').rows[0].n } }; } finally { db.close(); }
};`,
  }));
  const press = page.getByRole('button', { name: 'Add one' });
  await press.click({ timeout: 60_000 });
  await expect(page.getByText('Rows: 1')).toBeVisible();
  await expect.poll(async () => (await kept(page)).length).toBe(1);
  await expect(notice(page)).toHaveCount(0);
  await storage(page, 'abort');
  await press.click();
  await expect(page.getByText('Rows: 2')).toBeVisible();
  await expect(notice(page).getByRole('alert')).toHaveText('Your last changes are not saved.', { timeout: 20_000 });
  await storage(page);
  await button(page, 'Try again').click();
  await expect(notice(page)).toHaveCount(0);
  await page.goto('/web/');
  await savedApp(page, 'Kept counter').open.click({ timeout: 60_000 });
  await press.click({ timeout: 60_000 });
  await expect(page.getByText('Rows: 3')).toBeVisible();
});

offlineTest('without a connection the notice says the same and does the same', async ({ context, page, offlineSite, browserName }) => {
  offlineTest.setTimeout(180_000);
  offlineTest.skip(browserName === 'webkit' && process.platform === 'win32', 'Playwright’s WebKit on Windows does not reload a page from its service worker offline');
  await prepare(context);
  await page.goto(`${offlineSite.origin}/web/`);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open a file', exact: true }).click({ timeout: 60_000 });
  await (await chooser).setFiles({ name: 'WorkOrders.softn', mimeType: 'application/octet-stream', buffer: workOrders() });
  await ready(page);
  await page.locator('.softn-frame-home').first().click();
  await expect(savedApp(page, 'Work orders').offline).toHaveAttribute('data-state', 'ready', { timeout: 120_000 });
  offlineSite.disconnect();
  await reopen(page, offlineSite.origin);
  await storage(page, 'abort');
  await add(page, 'On the train');
  await refused(page);
  await expect(notice(page).getByRole('alert')).toHaveText('Your last changes are not saved.');
  expect(await downloaded(page)).toEqual([...SEEDS, 'On the train']);
  await storage(page);
  await button(page, 'Try again').click();
  await expect(notice(page)).toHaveCount(0);
  await reopen(page, offlineSite.origin);
  await listed(page, 'On the train');
  expect(await shown(page)).toContain('On the train');
});
