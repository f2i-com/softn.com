/**
 * The object layouts of an app that uses three.js (src/guest-three-layouts.ts).
 *
 * The engine keeps 4,096 layouts and loading three.js takes them all, so the objects a scene is
 * made of were each read at three to four times the cost. Theirs are made first now, on the first
 * line of the program. That @softn/game's classes still match is tested with it (its layouts.test.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mountSoftNContainer } from '../src/index';
import { ThreeWorkerHost } from '../src/three-worker-host';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LITE_WASM = path.join(PKG_ROOT, 'dist', 'runtime', 'engines', 'zipp-javascript-lite.wasm');

// What the first line does is not to be seen from the app: a mark in its place is.
vi.mock('../src/guest-three-layouts', () => ({
  GUEST_THREE_LAYOUTS: 'globalThis.__first = [typeof __softnShell, typeof __softnModules, typeof document].join();',
}));

async function open(source: Record<string, string>) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const errors: Array<{ message: string; file?: string; line?: number }> = [];
  const handle = await mountSoftNContainer(host, {
    isolation: 'inline',
    engineWasm: { lite: LITE_WASM },
    permissionMode: 'deny',
    vendorModules: { three: readFileSync(path.join(PKG_ROOT, 'dist', 'runtime', 'vendor', 'three.js'), 'utf8') },
    onError: (error) => errors.push(error),
    source: { 'index.html': '<!doctype html><html><body><p id="out">waiting</p><script type="module" src="main.js"></script></body></html>', ...source },
  });
  return { handle, errors, text: () => handle.shadowRoot.querySelector('#out')?.textContent ?? '' };
}

describe('the layouts of an app that uses three.js', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    // The renderer is the browser's: jsdom has none.
    vi.stubGlobal('OffscreenCanvas', class {});
    vi.spyOn(ThreeWorkerHost.prototype, 'ensureLoaded').mockResolvedValue(true);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('are made before anything else, and an error is still told at its own line', async () => {
    const start = "import { Vector3 } from 'three';\ndocument.getElementById('out').textContent = __first + ' ' + new Vector3(3, 4, 0).length();\n";
    const { handle, errors, text } = await open({ 'main.js': start });
    await expect.poll(text, { timeout: 15_000 }).toBe('undefined,undefined,undefined 5');
    expect(errors).toEqual([]);
    handle.dispose();
    await expect(open({ 'main.js': `${start}const = 1;\n` })).rejects.toMatchObject({ file: 'main.js', line: 3, column: 7 });
  });

  it('are not made for an app that does not use it', async () => {
    const { handle, errors, text } = await open({ 'main.js': `document.getElementById('out').textContent = typeof __first;` });
    await expect.poll(text, { timeout: 10_000 }).toBe('undefined');
    expect(errors).toEqual([]);
    handle.dispose();
  });

  it('take one line and no name, and leave the engine room for the container’s own', async () => {
    const { GUEST_THREE_LAYOUTS, THREE_LAYOUTS } = await vi.importActual<typeof import('../src/guest-three-layouts')>('../src/guest-three-layouts');
    expect(GUEST_THREE_LAYOUTS).not.toMatch(/[\r\n\u2028\u2029]/);
    const made = new Set<object>();
    const before = Object.getOwnPropertyNames(globalThis).length;
    new Function('Object', GUEST_THREE_LAYOUTS)({
      defineProperty: (object: object, name: string, own: PropertyDescriptor) => made.add(Object.defineProperty(object, name, own)),
    });
    expect(Object.getOwnPropertyNames(globalThis)).toHaveLength(before);
    const mesh = [...made].find((object) => 'geometry' in object && 'isObject3D' in object)!;
    expect(Object.getOwnPropertyNames(mesh).slice(0, 5)).toEqual(['isObject3D', 'id', 'uuid', 'name', 'type']);
    expect(Object.getOwnPropertyDescriptor(mesh, 'id')).toMatchObject({ writable: false, enumerable: false, configurable: false });
    expect(Object.getOwnPropertyDescriptor(mesh, 'position')).toMatchObject({ writable: false, enumerable: true, configurable: true });
    const layouts = new Set(THREE_LAYOUTS.split(',').flatMap((list) => list.split(' ').map((_, last, names) => names.slice(0, last + 1).join(' '))));
    expect(layouts.size).toBeGreaterThan(300);
    expect(layouts.size).toBeLessThan(1000);
  });
});
