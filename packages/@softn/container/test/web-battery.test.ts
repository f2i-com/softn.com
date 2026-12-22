/**
 * What a web container answers an app, against what Chromium answers the same script.
 *
 * The scripts in web-battery/ ask some 280 small things of the page they are in: an address
 * taken apart, a table given a row, a stream piped, a style read back. Chromium's answers
 * are kept beside them (e2e/tests/web-battery.spec.ts runs the same scripts in the browser
 * and in the built runtime, and writes the answers anew when asked to). A check whose answer
 * is known to differ is in known-differences.json, with why.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mountSoftNContainer } from '../src/index';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LITE_WASM = path.join(HERE, '..', 'dist', 'runtime', 'engines', 'zipp-javascript-lite.wasm');
const read = (name: string): string => fs.readFileSync(path.join(HERE, 'web-battery', name), 'utf8');
const answers = JSON.parse(read('chromium-answers.json')) as Record<string, Record<string, string>>;
const known = JSON.parse(read('known-differences.json')) as Record<string, Record<string, string>>;
const files = JSON.parse(read('files.json')) as Record<string, string>;

/** Asked of the page itself, which jsdom does not lay out, scroll, animate or start a Worker in: the browser's spec has them. */
const NEEDS_A_BROWSER = new Set([
  'canvas', 'canvasurl', 'image', 'resizeobs', 'animend', 'scrollheight', 'scrolltoev', 'transitionend', 'ev_trans', 'path_draw',
]);

// A window to go by, and black text in it, as a browser has: jsdom gives a page neither.
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(700);
  const plain = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el, part) => {
    const style = plain(el, part);
    const read = style.getPropertyValue.bind(style);
    style.getPropertyValue = (name) => (name === 'color' && read(name) === 'inherit' ? 'rgb(0, 0, 0)' : read(name));
    return style;
  });
});
afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ''; });

async function run(set: string): Promise<Record<string, string>> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const handle = await mountSoftNContainer(host, {
    isolation: 'inline',
    engineWasm: { lite: LITE_WASM },
    permissionMode: 'preapproved',
    source: {
      ...files,
      'index.html': read('page.html').replaceAll('BATTERY', set),
      'harness.js': read('harness.js'),
      [`${set}.js`]: read(`${set}.js`),
    },
  });
  try {
    const said = () => handle.shadowRoot.querySelector('#result')?.textContent ?? '';
    await expect.poll(said, { timeout: 60_000, interval: 50 }).not.toBe('');
    return JSON.parse(said()) as Record<string, string>;
  } finally {
    handle.dispose();
  }
}

describe('the same script in a browser and in a web container', () => {
  it.each(['basics', 'more', 'parts'])('answers alike: %s', async (set) => {
    const mine = await run(set);
    const compared = Object.keys(answers[set]).filter((name) => !(name in known[set]) && !NEEDS_A_BROWSER.has(name));
    const pick = (all: Record<string, string>) => Object.fromEntries(compared.map((name) => [name, all[name]]));
    expect(pick(mine)).toEqual(pick(answers[set]));
  }, 90_000);
});
