/**
 * @vitest-environment jsdom
 *
 * An editor's service worker answers for a page from its next load, so an engine a preview
 * downloads on the first visit passes it by. PHP, Rust, SQLite and torch are not installed
 * with the editor (scripts/build/on-demand-chunks.mjs), and are kept from there, so that
 * what was previewed online opens offline.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepPreviewEngines } from '../src/keepPreviewEngines';

const O = 'https://softn.example';
const folder = `${O}/shared/container-runtime/0123456789ab`;
let stored: Record<string, string[]>;
let report: (names: string[]) => void;
let observed: unknown;

function page(controller: unknown, answer: () => Response = () => new Response('wasm')) {
  stored = {};
  observed = undefined;
  vi.stubGlobal('location', new URL(`${O}/studio/`));
  vi.stubGlobal('navigator', { serviceWorker: { controller } });
  vi.stubGlobal('fetch', vi.fn(async () => answer()));
  vi.stubGlobal('caches', {
    open: async (name: string) => ({
      match: async (url: string) => (stored[name]?.includes(url) ? new Response('') : undefined),
      put: async (url: string) => void (stored[name] ??= []).push(url),
    }),
  });
  vi.stubGlobal('PerformanceObserver', class {
    constructor(private tell: (list: { getEntries: () => Array<{ name: string }> }) => void) {
      report = (names) => this.tell({ getEntries: () => names.map((name) => ({ name })) });
    }
    observe(options: unknown) {
      observed = options;
    }
  });
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

beforeEach(() => page(null));
afterEach(() => vi.unstubAllGlobals());

describe('the engines a preview downloads before the editor’s worker answers for the page', () => {
  it('are kept where the worker looks for them', async () => {
    keepPreviewEngines();
    expect(observed).toEqual({ type: 'resource', buffered: true });
    report([`${folder}/engines/zipp-php.wasm`, `${folder}/engines/xdb-wasm.wasm`, `${O}/studio/assets/core-runtime/zipp_torch.wasm`]);
    report([`${folder}/engines/zipp-php.wasm`, `${O}/builder/assets/container-runtime/0123456789ab/engines/zipp-rust.wasm`]);
    await settled();
    expect(stored).toEqual({
      'softn-container-runtime': [
        `${folder}/engines/zipp-php.wasm`,
        `${folder}/engines/xdb-wasm.wasm`,
        `${O}/builder/assets/container-runtime/0123456789ab/engines/zipp-rust.wasm`,
      ],
      'softn-worker-assets': [`${O}/studio/assets/core-runtime/zipp_torch.wasm`],
    });
    // The file the preview has just had, from the browser's own cache where that has it.
    expect(vi.mocked(fetch).mock.calls.every(([, init]) => init?.cache === 'force-cache')).toBe(true);
  });

  it('and nothing else that is fetched is', async () => {
    keepPreviewEngines();
    report([
      `${O}/studio/assets/index-abcdefgh.js`,
      `${folder}/engines/zipp-javascript-lite.wasm`,
      'https://elsewhere.example/shared/container-runtime/0123456789ab/engines/zipp-php.wasm',
      `${folder}/engines/zipp-php.wasm?x=1`,
      `${O}/api/engines/zipp-php.wasm`,
      'not an address',
    ]);
    await settled();
    expect(fetch).not.toHaveBeenCalled();
    expect(stored).toEqual({});
  });

  it('not a page a host answers with in place of a file, nor a failure', async () => {
    for (const answer of [
      () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }),
      () => new Response('', { status: 404 }),
      () => { throw new TypeError('offline'); },
    ]) {
      page(null, answer);
      keepPreviewEngines();
      report([`${folder}/engines/zipp-php.wasm`]);
      await settled();
      expect(stored).toEqual({});
    }
  });

  it('are left to the worker where it answers for the page, and to nobody where there is none', () => {
    page({});
    keepPreviewEngines();
    expect(observed).toBeUndefined();
    page(null);
    vi.stubGlobal('navigator', {});
    keepPreviewEngines();
    expect(observed).toBeUndefined();
  });
});
