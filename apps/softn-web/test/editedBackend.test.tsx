/** @vitest-environment jsdom */
/**
 * An app with a backend of its own, changed in the runtime's editor: the
 * backend runs the files as they are now. It was started from the bundle the
 * app was opened with, whatever had been changed since, so an edit to a
 * server script, or to the settings it reads, showed as kept and did nothing.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NetFetchHandler } from '@softn/core';
import { strToU8, zipSync } from 'fflate';

let request: NetFetchHandler;
vi.mock('@softn/core', async (original) => ({
  ...(await original<typeof import('@softn/core')>()),
  SoftNWithXDB: (props: { source: string; netFetchHandler: NetFetchHandler }) => {
    request = props.netFetchHandler;
    return <main>{props.source}</main>;
  },
}));

type Files = { textFiles: Record<string, string>; binaryFiles: Record<string, Uint8Array> };
const started: Files[] = [];
vi.mock('@softn/container/backend', async (original) => ({
  ...(await original<typeof import('@softn/container/backend')>()),
  LocalBackendTransport: class {
    ready = Promise.resolve();
    constructor(options: Files) {
      started.push(options);
    }
    dispose(): void {}
    async fetch() {
      return { status: 200, statusText: 'OK', headers: [] as Array<[string, string]>, body: new Uint8Array() };
    }
  },
}));

import { AppRunner } from '../src/components/AppRunner';

const files: Record<string, string> = {
  'manifest.json': JSON.stringify({ name: 'Orders', version: '1.0.0', main: 'ui/main.ui', files: { ui: ['ui/main.ui'] }, backend: { runtime: 'php', entry: 'backend/index.php', mode: 'api', routes: ['/api/'] } }),
  'ui/main.ui': '<App><Text>Orders</Text></App>',
  'backend/index.php': '<?php echo "orders";',
  'backend/settings.json': '{"currency":"EUR"}',
  'backend/old.sql': 'DROP TABLE orders;',
};
const seed = new Uint8Array([0x53, 0x51, 0x4c, 0, 1, 2]);
const bundle = zipSync({ ...Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text, true)])), 'data/app.sqlite': seed });
const opened = new Map(Object.entries(files));

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  started.length = 0;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const draw = (textFiles: ReadonlyMap<string, string>, edited = false) =>
  act(async () => root.render(<AppRunner source="orders" appName="Orders" appId="orders" active textFiles={textFiles} bundleData={bundle} edited={edited} permissionConfig={{ permissions: {} }} />));
/** The files the backend a request reaches was started with, a file's text wherever it is held. */
const runs = async () => {
  expect(await request('/api/orders', { method: 'GET' })).toMatchObject({ status: 200 });
  const { textFiles, binaryFiles } = started.at(-1)!;
  const held = new Set([...Object.keys(textFiles), ...Object.keys(binaryFiles)]);
  // As the backend reads one: its bytes first, where it was given both.
  const text = (path: string) => (path in binaryFiles ? new TextDecoder().decode(binaryFiles[path]) : textFiles[path]);
  return { held, text, database: binaryFiles['data/app.sqlite'] };
};

describe('a classic app\'s own backend', () => {
  it('runs the bundle it came with, while nothing is changed', async () => {
    await draw(opened);
    const { text, held, database } = await runs();
    expect(text('backend/settings.json')).toBe(files['backend/settings.json']);
    expect(held.has('backend/old.sql')).toBe(true);
    expect(database).toEqual(seed);
  });

  it.each([
    ['while it is open', false],
    ['before it was opened', true],
  ])('runs what it was changed to %s', async (_when, before) => {
    if (!before) {
      await draw(opened);
      await runs();
    }
    const changed = new Map(opened);
    changed.set('backend/settings.json', '{"currency":"JPY"}');
    changed.set('backend/new.sql', 'SELECT 1;');
    changed.delete('backend/old.sql');
    // Open already, the files come first: the tab is marked edited only once the change is kept, and never where it could not be.
    await draw(changed, before);
    const { text, held, database } = await runs();
    expect(text('backend/settings.json')).toBe('{"currency":"JPY"}');
    expect(text('backend/new.sql')).toBe('SELECT 1;');
    expect(held.has('backend/old.sql')).toBe(false);
    expect(database).toEqual(seed);
  });
});
