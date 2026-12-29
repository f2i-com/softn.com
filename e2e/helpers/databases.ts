/**
 * An app with a SQLite database of its own (the Work orders example), and the browser's storage
 * under it: held back, broken off, and read back by the browser and by Node's SQLite alone.
 */
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { containerBundle } from './bundle';
import { clickIn, keepShadowRoots, seeIn, shown, textIn } from './container';
import { savedApp } from './library';

const example = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../examples/agent/work-orders');
const FILES = ['index.html', 'style.css', 'orders.ts', 'backend/index.ts', 'backend/schema.sql'];

const same = (text: string) => text;

/** The Work orders example; `more` goes into its manifest, and the others change its backend and its page's script. */
export function workOrders(more: Record<string, unknown> = {}, edit = same, editPage = same): Buffer {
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
export const TWO_STORES = containerBundle({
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

export type Storage = { __storage?: 'hold' | 'abort' | 'abort inventory' };

/** Lets a test hold back, or break off, what is written to the databases' storage. */
export async function prepare(context: BrowserContext): Promise<void> {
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
export const storage = (page: Page, how?: Storage['__storage']) =>
  page.evaluate((mode) => { (window as unknown as Storage).__storage = mode; }, how);

export interface Kept { key: string; dbKey: string; revision: number; checksum: string; bytes: number[] }

/** What the browser's storage has, by the browser alone. */
export function kept(page: Page): Promise<Kept[]> {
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
export async function titles(record: Kept, file: string): Promise<string[]> {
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

export const SEEDS = ['Inspect the delivery van', 'Restock the tool cabinet'];
export const ready = (page: Page) => expect.poll(() => shown(page), { timeout: 60_000 }).toContain(SEEDS[0]);

export async function add(page: Page, title: string): Promise<void> {
  await expect.poll(async () => 'disabled' in ((await seeIn(page, '#save'))?.attrs ?? { disabled: '' })).toBe(false);
  // In a preview's frame Playwright's Firefox gives the first click to the frame alone, on any page there is, and the field has the second.
  await expect.poll(async () => {
    await clickIn(page, '#title');
    return page.evaluate(() => (window as unknown as { __softnRoots?: ShadowRoot[] }).__softnRoots?.some((root) => root.activeElement?.id === 'title'));
  }).toBe(true);
  await page.keyboard.type(title);
  await expect.poll(async () => (await seeIn(page, '#title'))?.value).toBe(title);
  await clickIn(page, '#save');
}
export const listed = (page: Page, title: string) => expect.poll(() => textIn(page, '#orders')).toContain(title);

/** Open the app from Runtime's home, as somebody does who comes back to it. */
export async function reopen(page: Page, origin = ''): Promise<void> {
  await page.goto(`${origin}/web/`);
  await savedApp(page, 'Work orders').open.click({ timeout: 60_000 });
  await ready(page);
}
