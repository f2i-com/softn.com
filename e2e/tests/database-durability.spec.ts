/**
 * "Saved" is said of an app's database when the browser's storage has it, and not before.
 *
 * The container's own tests hold the storage back with one of their own. Here the worker, the
 * SQLite engine and IndexedDB are the real ones, the app is the Work orders example, and what is
 * kept is read back without any of them: the bytes, from the browser's storage, by Node's SQLite.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { containerBundle } from '../helpers/bundle';
import { clickIn, keepShadowRoots, openBundle, seeIn, shown, textIn } from '../helpers/container';
import { savedApp } from '../helpers/library';
import { test as offlineTest } from '../helpers/offlineSite';

const example = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../examples/agent/work-orders');
const FILES = ['index.html', 'style.css', 'orders.ts', 'backend/index.ts', 'backend/schema.sql'];

const same = (text: string) => text;

/** The Work orders example; `more` goes into its manifest, and the others change its backend and its page's script. */
function workOrders(more: Record<string, unknown> = {}, edit = same, editPage = same): Buffer {
  const manifest = JSON.parse(readFileSync(path.join(example, 'manifest.json'), 'utf8'));
  delete manifest.agent;
  return containerBundle({
    'manifest.json': JSON.stringify({ ...manifest, ...more }),
    ...Object.fromEntries(FILES.map((file) => {
      const text = readFileSync(path.join(example, file), 'utf8');
      return [file, file === 'backend/index.ts' ? edit(text) : file === 'orders.ts' ? editPage(text) : text];
    })),
  });
}

/** Two databases; each button writes in one of them, and its answer waits for the storage. */
const TWO_STORES = containerBundle({
  'manifest.json': JSON.stringify({
    name: 'Two stores', version: '1.0.0', engine: 2, main: 'index.html',
    backend: { runtime: 'javascript', entry: 'backend.js', mode: 'api', routes: ['/api/'] },
    databases: ['inventory', 'orders'].map((name) => ({ name, engine: 'sqlite', file: `${name}.db`, persist: true, seedSql: 'CREATE TABLE IF NOT EXISTS rows (id INTEGER PRIMARY KEY)' })),
  }),
  'index.html': `<!doctype html><title>Two stores</title><button id="inventory">Inventory</button><button id="orders">Orders</button><p id="out">Starting</p>
<script>for (const name of ['inventory', 'orders']) document.getElementById(name).onclick = async () => {
  document.getElementById('out').textContent = 'Saving';
  const answer = await fetch('/api/' + name, { method: 'POST' }).then((r) => (r.ok ? 'saved' : 'failed'), () => 'failed');
  document.getElementById('out').textContent = name + ' ' + answer;
};
document.getElementById('out').textContent = 'Ready';</script>`,
  'backend.js': `globalThis.handleRequest = (req) => {
  const db = sqlite.open(req.path.slice(5) + '.db');
  try { db.execute('INSERT INTO rows DEFAULT VALUES'); } finally { db.close(); }
  return { status: 200, headers: { 'X-SoftN-Flush': 'sqlite' }, json: {} };
};`,
});

type Storage = { __storage?: 'hold' | 'abort' | 'abort inventory' };

/** Lets a test hold back, or break off, what is written to the databases' storage. */
async function prepare(context: BrowserContext): Promise<void> {
  await keepShadowRoots(context);
  await context.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<typeof put>) {
      const request = put.apply(this, args);
      if (this.transaction.db.name !== 'softn-container-sqlite') return request;
      const now = () => (window as unknown as Storage).__storage;
      if (now() === 'abort' || (now() === 'abort inventory' && String(args[1]).endsWith('inventory.db'))) this.transaction.abort();
      // A transaction with a request in it is not committed.
      const wait = () => { if (now() === 'hold') this.get('nothing').onsuccess = wait; };
      wait();
      return request;
    } as typeof put;
  });
}
const storage = (page: Page, how?: Storage['__storage']) =>
  page.evaluate((mode) => { (window as unknown as Storage).__storage = mode; }, how);

interface Kept { key: string; dbKey: string; revision: number; checksum: string; bytes: number[] }

/** What the browser's storage has, by the browser alone. */
function kept(page: Page): Promise<Kept[]> {
  return page.evaluate(() => new Promise<Kept[]>((resolve, reject) => {
    const open = indexedDB.open('softn-container-sqlite');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const found: Kept[] = [];
      const cursor = db.transaction('blobs').objectStore('blobs').openCursor();
      cursor.onerror = () => reject(cursor.error);
      cursor.onsuccess = () => {
        const at = cursor.result;
        if (!at) { db.close(); return resolve(found); }
        const { dbKey, revision, checksum, bytes } = at.value;
        found.push({ key: String(at.key), dbKey, revision, checksum, bytes: [...new Uint8Array(bytes)] });
        at.continue();
      };
    };
  }));
}

/** The titles in a kept database, by a SQLite that has nothing to do with the app's. */
async function titles(record: Kept, file: string): Promise<string[]> {
  const { DatabaseSync } = await import('node:sqlite');
  const bytes = Buffer.from(record.bytes);
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(record.checksum);
  writeFileSync(file, bytes);
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    expect(db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
    return db.prepare('SELECT title FROM orders ORDER BY id').all().map((row) => String(row.title));
  } finally {
    db.close();
  }
}

const SEEDS = ['Inspect the delivery van', 'Restock the tool cabinet'];
const ready = (page: Page) => expect.poll(() => shown(page), { timeout: 60_000 }).toContain(SEEDS[0]);

async function add(page: Page, title: string): Promise<void> {
  await expect.poll(async () => 'disabled' in ((await seeIn(page, '#save'))?.attrs ?? { disabled: '' })).toBe(false);
  await clickIn(page, '#title');
  await page.keyboard.type(title);
  await expect.poll(async () => (await seeIn(page, '#title'))?.value).toBe(title);
  await clickIn(page, '#save');
}
const listed = (page: Page, title: string) => expect.poll(() => textIn(page, '#orders')).toContain(title);

/** Open the app from Runtime's home, as somebody does who comes back to it. */
async function reopen(page: Page, origin = ''): Promise<void> {
  await page.goto(`${origin}/web/`);
  await savedApp(page, 'Work orders').open.click({ timeout: 60_000 });
  await ready(page);
}

test('a work order that was saved is there after the browser was closed at once', async ({ playwright, browserName, baseURL }, info) => {
  const start = async (profile: string) => {
    const context = await playwright[browserName].launchPersistentContext(info.outputPath(profile), { baseURL, viewport: { width: 1280, height: 800 } });
    await prepare(context);
    return { context, page: context.pages()[0] ?? (await context.newPage()) };
  };
  let { context, page } = await start('profile');
  try {
    await openBundle(page, 'WorkOrders.softn', workOrders());
    await ready(page);
    await add(page, 'Fix the garage door');
    await listed(page, 'Fix the garage door');
    // The app said so; nothing else is waited for.
    await context.close();

    ({ context, page } = await start('profile'));
    await page.goto('/web/');
    const [record, ...others] = await kept(page);
    expect(others).toEqual([]);
    expect(record.dbKey).toBe('app.db');
    expect(await titles(record, info.outputPath('kept.db'))).toEqual([...SEEDS, 'Fix the garage door']);
    await reopen(page);
    await listed(page, 'Fix the garage door');
    await context.close();

    // Somebody else's browser has none of it.
    ({ context, page } = await start('another-profile'));
    await openBundle(page, 'WorkOrders.softn', workOrders());
    await ready(page);
    expect(await textIn(page, '#orders')).not.toContain('garage');
  } finally {
    await context.close();
  }
});

test('an order is not in the list until the storage has it, and not at all when it refuses', async ({ context, page }, info) => {
  await prepare(context);
  await openBundle(page, 'WorkOrders.softn', workOrders());
  await ready(page);
  await add(page, 'The first');
  await listed(page, 'The first');
  const before = (await kept(page))[0].revision;

  await storage(page, 'hold');
  await add(page, 'The one that waits');
  await page.waitForTimeout(1500);
  expect(await textIn(page, '#orders')).not.toContain('waits');
  await storage(page);
  await listed(page, 'The one that waits');
  expect((await kept(page))[0].revision).toBe(before + 1);

  await storage(page, 'abort');
  await add(page, 'The one that is refused');
  await expect.poll(() => textIn(page, '#status')).toBe('Could not update the order book. Try again.');
  expect(await textIn(page, '#orders')).not.toContain('refused');
  // What was good before is there still.
  expect(await titles((await kept(page))[0], info.outputPath('before.db'))).toEqual([...SEEDS, 'The first', 'The one that waits']);

  // The next save has all of it: the app's own database never lost the row.
  await storage(page);
  await clickIn(page, '#title');
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Delete');
  await add(page, 'The last');
  await listed(page, 'The last');
  await reopen(page);
  expect(await titles((await kept(page))[0], info.outputPath('after.db'))).toEqual([
    ...SEEDS, 'The first', 'The one that waits', 'The one that is refused', 'The last',
  ]);
});

test('an answer waits for the storage only when the backend says so in it', async ({ context, page }) => {
  await prepare(context);
  // Its answers do not ask for it. The page's requests do, which is not theirs to say.
  const files = workOrders({}, (backend) => backend.replace(", 'X-SoftN-Flush':'sqlite'", ''), (script) => script.replace("'Content-Type':'application/json'", "'Content-Type':'application/json', 'X-SoftN-Flush':'sqlite'"));
  await openBundle(page, 'WorkOrders.softn', files);
  await ready(page);
  await storage(page, 'hold');
  await add(page, 'Not waited for');
  await listed(page, 'Not waited for');
  await storage(page);
});

test('without IndexedDB a work order is kept in the browser\'s other storage', async ({ context, page }, info) => {
  await prepare(context);
  await context.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (this: IDBFactory, name: string, version?: number) {
      if (name === 'softn-container-sqlite') throw new DOMException('Not here', 'SecurityError');
      return open.call(this, name, version);
    };
  });
  await openBundle(page, 'WorkOrders.softn', workOrders());
  await ready(page);
  await add(page, 'Kept elsewhere');
  await listed(page, 'Kept elsewhere');
  const [record, ...others] = await page.evaluate(() => Object.entries(localStorage)
    .filter(([key]) => key.endsWith(':sqlite:app.db'))
    .map(([key, value]) => ({ bytes: [...atob(value)].map((c) => c.charCodeAt(0)), ...JSON.parse(localStorage.getItem(key.replace(':sqlite:', ':sqlite-meta:'))!) })));
  expect(others).toEqual([]);
  expect(await titles(record as Kept, info.outputPath('kept.db'))).toEqual([...SEEDS, 'Kept elsewhere']);
  await reopen(page);
  await listed(page, 'Kept elsewhere');
});

test('an order the disk has no room for is not called saved', async ({ context, page, browserName, baseURL }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium lets a test say how much room there is.');
  await prepare(context);
  // Before anything is kept: the browser counts the room there is when it first opens a database.
  const devtools = await context.newCDPSession(page);
  await devtools.send('Storage.overrideQuotaForOrigin', { origin: new URL(baseURL!).origin, quotaSize: 1 });
  await openBundle(page, 'WorkOrders.softn', workOrders());
  // Its first list asks for a save as well.
  await expect.poll(() => textIn(page, '#status'), { timeout: 60_000 }).toBe('Could not update the order book. Try again.');
  await add(page, 'One too many');
  await page.waitForTimeout(500);
  expect(await textIn(page, '#orders')).not.toContain('One too many');
  expect(await kept(page)).toEqual([]);
});

test('a save of everything is none while one of the databases is not kept', async ({ context, page }) => {
  await prepare(context);
  await openBundle(page, 'TwoStores.softn', TWO_STORES);
  await expect.poll(() => textIn(page, '#out'), { timeout: 60_000 }).toBe('Ready');
  const says = (what: string) => expect.poll(() => textIn(page, '#out')).toBe(what);
  await storage(page, 'abort inventory');
  await clickIn(page, '#inventory');
  await says('inventory failed');
  await clickIn(page, '#orders');
  await says('orders failed');
  // With the storage well again, the next save has both.
  await storage(page);
  await clickIn(page, '#orders');
  await says('orders saved');
  const count = async (dbKey: string, file: string) => {
    const { DatabaseSync } = await import('node:sqlite');
    writeFileSync(file, Buffer.from((await kept(page)).find((record) => record.dbKey === dbKey)!.bytes));
    const db = new DatabaseSync(file, { readOnly: true });
    try { return db.prepare('SELECT count(*) AS n FROM rows').get()!.n; } finally { db.close(); }
  };
  expect(await count('inventory.db', test.info().outputPath('inventory.db'))).toBe(1);
  expect(await count('orders.db', test.info().outputPath('orders.db'))).toBe(2);
});

test('a tab that is behind does not write over what the other one saved', async ({ context, page }, info) => {
  await prepare(context);
  await openBundle(page, 'WorkOrders.softn', workOrders());
  await ready(page);
  await add(page, 'From the first tab');
  await listed(page, 'From the first tab');
  const second = await context.newPage();
  await reopen(second);
  await add(second, 'From the second tab');
  await listed(second, 'From the second tab');
  await page.bringToFront();
  await add(page, 'Too late');
  await expect.poll(() => textIn(page, '#status')).toBe('Could not update the order book. Try again.');
  expect(await titles((await kept(page))[0], info.outputPath('kept.db'))).toEqual([...SEEDS, 'From the first tab', 'From the second tab']);
});

test('a database an older SoftN saved under its name goes on there, by its name and by its file', async ({ context, page }, info) => {
  await prepare(context);
  // Declared by a name alone. It is written by that name, and read by the file that makes.
  const databases = [{ name: 'app', engine: 'sqlite', persist: true, seedSql: 'backend/schema.sql' }];
  const byBothNames = (backend: string) => backend.replace("sqlite.open('app.db')", "sqlite.open(req.method === 'POST' ? 'app' : 'app.db')");
  await openBundle(page, 'WorkOrders.softn', workOrders({ databases }, byBothNames));
  await ready(page);
  await add(page, 'From an older SoftN');
  await listed(page, 'From an older SoftN');
  await reopen(page);
  await listed(page, 'From an older SoftN');
  await page.goto('/web/');
  // One database, whichever name it was opened by.
  expect((await kept(page)).map((record) => record.dbKey)).toEqual(['app.db']);
  // An older SoftN had it under the bare name.
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('softn-container-sqlite');
    open.onsuccess = () => {
      const tx = open.result.transaction('blobs', 'readwrite');
      const store = tx.objectStore('blobs');
      const cursor = store.openCursor();
      cursor.onsuccess = () => {
        const at = cursor.result!;
        store.delete(at.key);
        store.put({ ...at.value, dbKey: 'app' }, String(at.key).replace(/app\.db$/, 'app'));
      };
      tx.oncomplete = () => { open.result.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  }));
  const [old] = await kept(page);
  expect(old.dbKey).toBe('app');

  await reopen(page);
  await listed(page, 'From an older SoftN');
  await add(page, 'From this one');
  await listed(page, 'From this one');
  const now = await kept(page);
  expect(now.map((record) => record.dbKey)).toEqual(['app']);
  expect(await titles(now[0], info.outputPath('kept.db'))).toEqual([...SEEDS, 'From an older SoftN', 'From this one']);
  await reopen(page);
  await listed(page, 'From this one');
});

offlineTest('a work order is saved without a connection', async ({ context, page, offlineSite, browserName }, info) => {
  offlineTest.setTimeout(180_000);
  offlineTest.skip(browserName === 'webkit' && process.platform === 'win32', 'Playwright’s WebKit on Windows does not reload a page from its service worker offline');
  await prepare(context);
  await page.goto(`${offlineSite.origin}/web/`);
  await expect(page.getByRole('heading', { name: 'Your apps', exact: true })).toBeVisible({ timeout: 60_000 });
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open a file', exact: true }).click();
  await (await chooser).setFiles({ name: 'WorkOrders.softn', mimeType: 'application/octet-stream', buffer: workOrders() });
  await ready(page);
  // Home, on the page that is fetching what the app needs without a connection.
  await page.locator('.softn-frame-home').first().click();
  await expect(savedApp(page, 'Work orders').offline).toHaveAttribute('data-state', 'ready', { timeout: 120_000 });
  offlineSite.disconnect();
  await reopen(page, offlineSite.origin);
  await add(page, 'Written on the train');
  await listed(page, 'Written on the train');
  await reopen(page, offlineSite.origin);
  await listed(page, 'Written on the train');
  expect(await titles((await kept(page))[0], info.outputPath('kept.db'))).toEqual([...SEEDS, 'Written on the train']);
});

offlineTest('a work order goes along into the next version of the app', async ({ context, page, offlineSite }, info) => {
  await prepare(context);
  // Where the directory has an app. Its next version is at the same address.
  const address = '/api/apps/work-orders/bundle.softn';
  offlineSite.files.set(address, workOrders());
  await page.goto(`${offlineSite.origin}/web/?open=${address}`);
  await ready(page);
  await add(page, 'From the first version');
  await listed(page, 'From the first version');
  offlineSite.files.set(address, workOrders({ version: '1.1.0' }));
  await page.goto('about:blank');
  await page.goto(`${offlineSite.origin}/web/?open=${address}`);
  await page.getByRole('button', { name: 'Continue with my data', exact: true }).click({ timeout: 60_000 });
  await ready(page);
  await listed(page, 'From the first version');
  await add(page, 'From the second');
  await listed(page, 'From the second');
  // The version before it keeps its own, to go back to.
  const both = (await kept(page)).sort((a, b) => a.revision - b.revision);
  expect(both).toHaveLength(2);
  expect(await titles(both[0], info.outputPath('first.db'))).toEqual([...SEEDS, 'From the first version']);
  expect(await titles(both[1], info.outputPath('second.db'))).toEqual([...SEEDS, 'From the first version', 'From the second']);
});
