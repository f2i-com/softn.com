/** `window.print()` in an app: the browser's print, at the person's word, with the app's page by itself. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mountSoftNContainer } from '../src/index';
import type { SoftNContainerOptions } from '../src/types';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LITE_WASM = path.join(PKG_ROOT, 'dist', 'runtime', 'engines', 'zipp-javascript-lite.wasm');
const settle = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));

/** What the page looks like each time the browser prints it. */
let printed: string[] = [];
let blocked = false;
const print = window.print;

async function open(extra: Partial<SoftNContainerOptions> = {}) {
  document.body.innerHTML = '<nav id="nav" style="display: flex">site</nav><main id="main" style="height: 300px; overflow: hidden"><p id="beside">beside</p><div id="host"></div></main>';
  const said: string[] = [];
  const handle = await mountSoftNContainer(document.querySelector<HTMLElement>('#host')!, {
    isolation: 'inline',
    engineWasm: { lite: LITE_WASM },
    permissionMode: 'deny',
    onConsole: (level, text) => said.push(`${level}: ${text}`),
    source: {
      'index.html': `<!doctype html><html><body><button id="print">Print</button><button id="twice">Twice</button><p id="seen">ready</p><script>
        window.print();
        document.getElementById('print').addEventListener('click', function () { document.getElementById('seen').textContent = 'asked'; window.print(); });
        document.getElementById('twice').addEventListener('click', function () { print(); print(); });
      </script></body></html>`,
    },
    ...extra,
  });
  await settle();
  return { handle, said, click: (selector: string) => handle.shadowRoot.querySelector<HTMLElement>(selector)!.click(), seen: () => handle.shadowRoot.querySelector('#seen')!.textContent };
}

const styles = () => ['#nav', '#main', '#beside', '#host'].map((s) => document.querySelector(s)!.getAttribute('style') ?? '');

beforeEach(() => {
  localStorage.clear();
  printed = [];
  blocked = false;
  window.print = () => {
    if (blocked) return;
    window.dispatchEvent(new Event('beforeprint'));
    printed.push(styles().join(' | '));
    window.dispatchEvent(new Event('afterprint'));
  };
});
afterEach(() => { window.print = print; });

describe('window.print()', () => {
  it('prints the app’s page by itself after a click, and puts the page back as it was', async () => {
    const { handle, click, seen } = await open();
    // By itself, as the page starts: nobody clicked anything.
    expect(printed).toEqual([]);
    const before = styles();
    const frame = handle.frameRoot.innerHTML;
    click('#print');
    await expect.poll(() => printed.length).toBe(1);
    // What the click changed is on the page that is printed.
    expect(seen()).toBe('asked');
    const [nav, main, beside, host] = printed[0].split(' | ');
    expect(nav).toContain('display: none');
    expect(beside).toContain('display: none');
    for (const around of [main, host]) {
      expect(around).toContain('height: auto');
      expect(around).toContain('overflow: visible');
    }
    expect(styles()).toEqual(before);
    expect(handle.frameRoot.innerHTML).toBe(frame);
    // One click, one print; the next click may ask again.
    await settle(600);
    click('#twice');
    await settle(200);
    expect(printed.length).toBe(2);
    handle.dispose();
  });

  it('does nothing where the host says so', async () => {
    const { handle, click } = await open({ printing: 'deny' });
    click('#print');
    await settle(200);
    expect(printed).toEqual([]);
    handle.dispose();
  });

  it('says so in the app’s console where the browser does not begin (a sandbox without allow-modals)', async () => {
    blocked = true;
    const { handle, said, click } = await open();
    const before = styles();
    click('#print');
    await expect.poll(() => said.join('\n'), { timeout: 3000 }).toContain('allow-modals');
    expect(styles()).toEqual(before);
    // And what is printed later by the person is the whole page, as ever.
    window.dispatchEvent(new Event('beforeprint'));
    expect(styles()).toEqual(before);
    handle.dispose();
  });
});
