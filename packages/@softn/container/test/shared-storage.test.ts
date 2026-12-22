/**
 * The same app open twice (two tabs, or two copies in one page) on one storage: what one keeps
 * is still there after the other has written, whichever of them read it first.
 */
import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { mountSoftNContainer, type SoftNContainerHandle } from '../src/index';

const LITE_WASM = new Uint8Array(fs.readFileSync(path.resolve(__dirname, '..', 'dist', 'runtime', 'engines', 'zipp-javascript-lite.wasm')));

const handles: SoftNContainerHandle[] = [];

async function open(appId: string, page: string, lite: unknown = LITE_WASM): Promise<{ run: (code: string) => Promise<string>; handle: SoftNContainerHandle }> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const handle = await mountSoftNContainer(host, {
    appId,
    isolation: 'inline',
    permissionMode: 'preapproved',
    engineWasm: { lite: lite as Uint8Array },
    source: { 'index.html': page },
  });
  handles.push(handle);
  const out = () => handle.shadowRoot.getElementById('out')!;
  let turn = 0;
  return {
    handle,
    // The page runs what is typed into its field and writes the answer beside a turn number.
    run: async (code) => {
      const field = handle.shadowRoot.getElementById('code') as HTMLInputElement;
      const mark = `${++turn}:`;
      field.value = `${mark}${code}`;
      field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      await expect.poll(() => out().textContent ?? '', { timeout: 10_000 }).toMatch(new RegExp(`^${mark}`));
      return (out().textContent ?? '').slice(mark.length);
    },
  };
}

const page = (script: string) => `<!doctype html><html><body><input id="code"><p id="out"></p><script type="module">
${script}
document.getElementById('code').addEventListener('input', async function (event) {
  const at = event.target.value.indexOf(':') + 1;
  let answer;
  try { answer = await run(event.target.value.slice(at)); } catch (error) { answer = 'error ' + error.message; }
  document.getElementById('out').textContent = event.target.value.slice(0, at) + answer;
});
</script></body></html>`;

/** `op name`: the records (`softn:db`) of one collection. */
const RECORDS = page(`
import { db } from 'softn:db';
const names = () => db.query('notes').map((n) => n.text).sort().join(',');
const find = (text) => db.query('notes').find((n) => n.text === text).id;
async function run(code) {
  const [op, a, b] = code.split(' ');
  if (op === 'add') db.create('notes', { text: a });
  if (op === 'rename') db.update(find(a), { text: b });
  if (op === 'delete') db.delete(find(a));
  if (op === 'erase') db.hardDelete('notes', find(a));
  return names();
}`);

/** `key`: adds an item to a list kept under it in localStorage and in IndexedDB; `?`: what both hold. */
const LISTS = page(`
const opened = new Promise((resolve, reject) => {
  const request = indexedDB.open('lists', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('items');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
async function run(code) {
  const list = JSON.parse(localStorage.getItem('list') || '[]');
  const base = await opened;
  if (code !== '?') {
    list.push(code);
    localStorage.setItem('list', JSON.stringify(list));
    const adding = base.transaction('items', 'readwrite');
    adding.objectStore('items').put(code, code);
    await new Promise((resolve) => { adding.oncomplete = resolve; });
  }
  const keys = await new Promise((resolve) => {
    const request = base.transaction('items').objectStore('items').getAllKeys();
    request.onsuccess = () => resolve(request.result);
  });
  return list.join(',') + ' | ' + keys.join(',');
}`);

/** Where the page's storage has the records of the one app open. */
const recordsKey = () => Object.keys(localStorage).find((key) => key.endsWith(':db'))!;

const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

/** What another tab does: its write to the storage, and the event the browser tells this one with. */
function elsewhere(key: string, value: string | null, tell = true): void {
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, value);
  if (tell) window.dispatchEvent(new StorageEvent('storage', { key, newValue: value, storageArea: localStorage }));
}

afterEach(async () => {
  for (const handle of handles.splice(0)) handle.dispose();
  document.body.innerHTML = '';
  await settle();
  localStorage.clear();
});

describe('an app that starts while another copy of it is writing', () => {
  it('starts from what is kept when its engine has arrived, not when it was asked for', async () => {
    const first = await open('starts-late', LISTS);
    expect(await first.run('one')).toBe('one | one');

    let arrive!: () => void;
    const arrived = new Promise<void>((resolve) => (arrive = resolve));
    const starting = open('starts-late', LISTS, async () => {
      await arrived;
      return LITE_WASM;
    });
    await settle();
    expect(await first.run('two')).toBe('one,two | one,two');
    arrive();
    const second = await starting;
    expect(await second.run('?')).toBe('one,two | one,two');
    expect(await second.run('zero')).toBe('one,two,zero | one,two,zero');
    await settle();
    expect(await first.run('?')).toBe('one,two,zero | one,two,zero');
  });
});

describe('the records of an app that is open twice', () => {
  it('has in each copy what the other one kept, changed and removed', async () => {
    const a = await open('records-twice', RECORDS);
    const b = await open('records-twice', RECORDS);
    await a.run('add milk');
    await a.run('add eggs');
    await settle();
    expect(await b.run('add tea')).toBe('eggs,milk,tea');
    await settle();
    expect(await a.run('show')).toBe('eggs,milk,tea');
    await a.run('rename milk oat-milk');
    await a.run('delete eggs');
    // Created by b, and gone for good by a's hand: b's next write does not bring it back.
    await a.run('erase tea');
    await settle();
    expect(await b.run('add bread')).toBe('bread,oat-milk');
    await settle();
    expect(await a.run('show')).toBe('bread,oat-milk');

    a.handle.dispose();
    b.handle.dispose();
    expect(await (await open('records-twice', RECORDS)).run('show')).toBe('bread,oat-milk');
  });

  it('keeps what another tab wrote a moment before this one, untold of it yet', async () => {
    const tab = await open('records-race', RECORDS);
    await tab.run('add milk');
    await tab.run('add eggs');
    await tab.run('add tea');
    const key = recordsKey();
    const kept = JSON.parse(localStorage.getItem(key)!) as { notes: Array<{ id: string; text: string; updated_at: string }> };
    const later = new Date(Date.now() + 1000).toISOString();
    const notes = kept.notes.filter((n) => n.text !== 'eggs').map((n) => (n.text === 'milk' ? { ...n, text: 'cream', updated_at: later } : n));
    notes.push({ ...kept.notes[0], id: 'theirs', text: 'theirs' });
    elsewhere(key, JSON.stringify({ ...kept, notes }), false);

    // Its own change stands (tea), and so do the change, the record and the removal of the other tab.
    await tab.run('rename tea green-tea');
    const now = () => (JSON.parse(localStorage.getItem(key)!) as typeof kept).notes.map((n) => n.text).sort();
    expect(now()).toEqual(['cream', 'green-tea', 'theirs']);
    await settle();
    expect(await tab.run('add bread')).toBe('bread,cream,green-tea,theirs');
    expect(now()).toEqual(['bread', 'cream', 'green-tea', 'theirs']);
  });

  it('keeps a change of its own over a kept record that says it is later (the clock was put back)', async () => {
    const tab = await open('records-clock', RECORDS);
    await tab.run('add milk');
    const key = recordsKey();
    const kept = JSON.parse(localStorage.getItem(key)!) as { notes: Array<{ text: string; updated_at: string }> };
    kept.notes[0].updated_at = new Date(Date.now() + 3_600_000).toISOString();
    elsewhere(key, JSON.stringify(kept));
    await settle();
    expect(await tab.run('rename milk cream')).toBe('cream');
    await settle();
    expect(await tab.run('add tea')).toBe('cream,tea');
    expect((JSON.parse(localStorage.getItem(key)!) as typeof kept).notes.map((n) => n.text)).toEqual(['cream', 'tea']);
  });

  it('forgets them when another tab clears the storage, and leaves them when what is kept cannot be read', async () => {
    const tab = await open('records-cleared', RECORDS);
    await tab.run('add milk');
    const key = recordsKey();
    elsewhere(key, '{"notes":[{"id"');
    await settle();
    expect(await tab.run('add tea')).toBe('milk,tea');
    expect(localStorage.getItem(key)).toContain('milk');

    localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage', { key: null, storageArea: localStorage }));
    await settle();
    expect(await tab.run('add bread')).toBe('bread');
  });
});
