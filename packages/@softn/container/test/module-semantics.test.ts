/**
 * What a JavaScript module may rely on in a browser, in a whole app in the engine.
 *
 * Its code is strict and has no `this` of its own, and one that stopped has run: it was sloppy,
 * with the linker's own table for `this`, and run again at the next import. (The linker's side
 * is in r4-guest-esm-bindings.test.ts.)
 */
import { beforeEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mountSoftNContainer } from '../src/index';

const LITE_WASM = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'runtime', 'engines', 'zipp-javascript-lite.wasm');
const TS_WASM = path.join(path.dirname(LITE_WASM), 'zipp-typescript.wasm');

async function open(source: Record<string, string>) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const said: string[] = [];
  const handle = await mountSoftNContainer(host, {
    isolation: 'inline',
    engineWasm: { lite: LITE_WASM, typescript: TS_WASM },
    permissionMode: 'deny',
    onConsole: (level, text) => said.push(`${level}: ${text}`),
    onError: (error) => said.push(`failed: ${error.message}`),
    source,
  });
  return { handle, said, text: () => handle.shadowRoot.querySelector('#out')?.textContent ?? '' };
}
const page = (scripts: string) => `<!doctype html><html><body><p id="out">waiting</p>${scripts}</body></html>`;
const shows = '; document.getElementById("out").textContent = said.join(" ");';

describe('a module in an app', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('is strict, with no this, and a script beside it is not', async () => {
    const strict = `const name = (run) => { try { run(); return 'let through'; } catch (e) { return e.name; } };
      const said = [typeof this, typeof (function () { return this; })(), name(() => { mistyped = 1; }), name(() => { ns.value = 2; }), typeof mistyped];`;
    const { handle, said, text } = await open({
      'values.js': 'export const value = 1;',
      'late.js': `import * as ns from './values.js'; ${strict} export { said };`,
      'main.js': `import * as ns from './values.js'; ${strict} said.push((await import('./late.js')).said, typeof loose, sloppy)${shows}`,
      'index.html': page('<script>loose = 1; var sloppy = typeof this;</script><script type="module" src="main.js"></script>'),
    });
    await expect.poll(text, { timeout: 5_000 }).toBe('undefined undefined ReferenceError TypeError undefined undefined,undefined,ReferenceError,TypeError,undefined number object');
    expect(said).toEqual([]);
    handle.dispose();
  });

  it('written in the page as TypeScript, may import a type', async () => {
    const { handle, said, text } = await open({
      'shapes.ts': 'export interface Shape { w: number; h: number }\nexport const area = (s: Shape): number => s.w * s.h;',
      'index.html': page('<script type="module" lang="ts">import { Shape, area } from "./shapes.ts"; const s: Shape = { w: 3, h: 4 }; document.getElementById("out")!.textContent = String(area(s));</script>'),
    });
    await expect.poll(text, { timeout: 15_000 }).toBe('12');
    expect(said).toEqual([]);
    handle.dispose();
  });

  it('is told of a name a library of SoftN’s has not got, and goes on', async () => {
    const { handle, said, text } = await open({
      'main.js': `import htm, { missing } from 'htm'; const said = [typeof htm, typeof missing]${shows}`,
      'index.html': page('<script type="module" src="main.js"></script>'),
    });
    await expect.poll(text, { timeout: 5_000 }).toBe('object undefined');
    expect(said).toEqual(["warn: main.js: SoftN's copy of 'htm' does not provide an export named 'missing'"]);
    handle.dispose();
  });

  it('that asks another for a name it does not export does not run, and says why', async () => {
    const { handle, said, text } = await open({
      'lib.js': 'export const here = 1;',
      'main.js': `import { gone } from './lib.js'; const said = ['ran']${shows}`,
      'index.html': page('<script type="module" src="main.js"></script><script type="module">document.getElementById("out").dataset.next = "ran"</script>'),
    });
    await expect.poll(() => said.join('\n'), { timeout: 5_000 }).toContain("main.js: the module './lib.js' does not provide an export named 'gone'");
    expect(text()).toBe('waiting');
    expect(handle.shadowRoot.querySelector('#out')?.getAttribute('data-next')).toBe('ran');
    handle.dispose();
  });

  it('that stopped is not run again', async () => {
    const { handle, text } = await open({
      'broken.js': 'globalThis.runs = (globalThis.runs || 0) + 1; throw new Error("stopped " + runs);',
      'main.js': `const said = []; for (let i = 0; i < 3; i++) await import('./broken.js').catch((e) => said.push(e.message)); said.push(runs)${shows}`,
      'index.html': page('<script type="module" src="main.js"></script>'),
    });
    await expect.poll(text, { timeout: 5_000 }).toBe('stopped 1 stopped 1 stopped 1 1');
    handle.dispose();
  });
});
