/**
 * What a page of an app is handed by the host is the page's: temporary databases end with it,
 * and the files of one pick are all there to be read.
 */
import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { mountSoftNContainer, type SoftNContainerHandle } from '../src/index';

const ENGINES = path.resolve(__dirname, '..', 'dist', 'runtime', 'engines');
const LITE_WASM = new Uint8Array(fs.readFileSync(path.join(ENGINES, 'zipp-javascript-lite.wasm')));

let handle: SoftNContainerHandle | null = null;

async function open(source: Record<string, string>, options: Record<string, unknown> = {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  handle = await mountSoftNContainer(host, {
    appId: 'page-resources',
    isolation: 'inline',
    permissionMode: 'preapproved',
    engineWasm: { lite: LITE_WASM },
    xdbWasm: path.join(ENGINES, 'xdb-wasm.wasm'),
    xdbGlueUrl: path.join(ENGINES, 'xdb-wasm.glue.js'),
    source,
    ...options,
  });
  const root = handle.shadowRoot;
  return { text: (id: string) => root.getElementById(id)?.textContent ?? '', click: (id: string) => root.getElementById(id)!.click() };
}

afterEach(() => {
  handle?.dispose();
  handle = null;
  document.body.innerHTML = '';
  localStorage.clear();
});

describe('the temporary databases of a page', () => {
  it.each([
    ['a workspace', "const ws = await sqlite.createWorkspace(); const db = await ws.create();"],
    ['a temporary database', "const db = await sqlite.create({ temporary: true });"],
  ])('end when the app goes to its next page (%s)', async (_name, make) => {
    const page = (n: number) => `<!doctype html><html><body><p id="n">page ${n}</p><p id="out"></p><a id="go" href="p${(n + 1) % 40}.html">next</a><script type="module">
      import { sqlite } from 'softn:sqlite';
      try {
        ${make}
        await db.execute('CREATE TABLE t (a)');
        document.getElementById('out').textContent = 'made';
      } catch (error) { document.getElementById('out').textContent = 'refused: ' + error.message; }
    </script></body></html>`;
    const source: Record<string, string> = {
      'manifest.json': JSON.stringify({ engine: 2, name: 'Pages', main: 'p0.html' }),
      'permission.json': JSON.stringify({ permissions: { 'sqlite-workspace': { enabled: true } } }),
    };
    for (let n = 0; n < 40; n++) source[`p${n}.html`] = page(n);
    const app = await open(source);
    for (let n = 0; n < 40; n++) {
      await expect.poll(() => app.text('n'), { timeout: 10_000 }).toBe(`page ${n}`);
      await expect.poll(() => app.text('out'), { timeout: 10_000, interval: 5 }).not.toBe('');
      expect(`page ${n}: ${app.text('out')}`).toBe(`page ${n}: made`);
      app.click('go');
    }
  }, 60_000);
});

describe('the files of one pick', () => {
  const page = `<!doctype html><html><body><p id="out"></p><button id="go">go</button><script type="module">
    import { files } from 'softn:files';
    const kept = [];
    document.getElementById('go').addEventListener('click', async () => {
      const out = document.getElementById('out');
      out.textContent = '';
      let picked = [];
      try { picked = await files.pick({ multiple: true }); } catch (error) { out.textContent = 'refused: ' + error.message; return; }
      kept.push(...picked);
      let read = 0, closed = 0;
      for (const file of picked) try { await file.bytes(); read++; } catch { closed++; }
      let earlier = 0;
      for (const file of kept.slice(0, -picked.length)) try { await file.bytes(); earlier++; } catch {}
      out.textContent = picked.length + ' picked, ' + read + ' read, ' + closed + ' closed, ' + earlier + ' earlier';
    });
  </script></body></html>`;

  it('can all be read, and room is made by those of earlier picks', async () => {
    let count = 0;
    const app = await open(
      {
        'manifest.json': JSON.stringify({ engine: 2, name: 'Pick', main: 'index.html' }),
        'permission.json': JSON.stringify({ permissions: { files: { enabled: true } } }),
        'index.html': page,
      },
      {
        onPickFiles: async () =>
          Array.from({ length: count }, (_, i) => ({
            name: `photo${i}.jpg`,
            size: 3,
            type: 'image/jpeg',
            lastModified: 0,
            slice: async (start: number, end: number) => new Uint8Array([1, 2, 3]).slice(start, end),
          })),
      }
    );
    const pick = async (n: number) => {
      count = n;
      app.click('go');
      await expect.poll(() => app.text('out'), { timeout: 10_000 }).not.toBe('');
      const said = app.text('out');
      (handle!.shadowRoot.getElementById('out') as HTMLElement).textContent = '';
      return said;
    };
    expect(await pick(40)).toBe('40 picked, 40 read, 0 closed, 0 earlier');
    expect(await pick(100)).toBe('100 picked, 100 read, 0 closed, 28 earlier');
    expect(await pick(129)).toMatch(/^refused: At most 128 files/);
    expect(await pick(1)).toBe('1 picked, 1 read, 0 closed, 127 earlier');
  }, 30_000);
});
