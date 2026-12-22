/** @vitest-environment jsdom */
/**
 * A copy of somebody's app says so beside its name, and opens on something a
 * person can read. A remix of Service Desk was called "Service Desk", like
 * the app it was taken from, and Code showed seventeen lines round an empty
 * `<div id="app"></div>`.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RemixNote } from '../src/components/common/RemixNote';
import { fileToRead } from '../src/lib/copyOpened';
import { useWorkspaceStore } from '../src/stores';
import type { VFSFile } from '../src/types/studio';

describe('beside the name of a copy', () => {
  let root: Root;
  let container: HTMLDivElement;
  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    useWorkspaceStore.getState().reset();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });
  const draw = async (answer: () => Promise<Response>) => {
    vi.stubGlobal('fetch', vi.fn(answer));
    await act(async () => { root.render(<RemixNote />); });
  };

  it('is the app it was made from, by its name, and nothing once the credit is taken off', async () => {
    useWorkspaceStore.getState().setRemixOf('customer-service');
    await draw(async () => Response.json({ ok: true, app: { name: 'Service Desk' } }));
    expect(container.textContent).toBe('Remix of Service Desk');
    act(() => useWorkspaceStore.getState().setRemixOf(null));
    expect(container.textContent).toBe('');
  });

  it('is only that it is a remix when the directory does not answer, and nothing when the app is gone from it', async () => {
    useWorkspaceStore.getState().setRemixOf('customer-service');
    await draw(async () => { throw new TypeError('Failed to fetch'); });
    expect(container.textContent).toBe('Remix');
    act(() => useWorkspaceStore.getState().setRemixOf(null));
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: false, error: 'No app is published under that name.' }, { status: 404 })));
    await act(async () => useWorkspaceStore.getState().setRemixOf('trail-log'));
    expect(container.textContent).toBe('');
  });
});

describe('the file a copy opens on', () => {
  const app = (files: Record<string, string>): Map<string, VFSFile> => new Map(Object.entries({
    'manifest.json': JSON.stringify({ engine: 2, name: 'Desk', version: '1.0.0', main: 'index.html' }), ...files,
  }).map(([path, content]) => [path, { path, content, mimeType: 'text/plain', lastModified: 0, lastModifiedBy: 'user', version: 1 }]));
  const shell = '<!doctype html><html><head><title>Desk</title><style>body{margin:0}</style></head><body><div id="app"></div><script type="module" src="js/main.js"></script></body></html>';

  it('is the script when the page is an empty shell that loads it', () => {
    expect(fileToRead(app({ 'index.html': shell, 'js/main.js': 'const tickets = [];\nshow(tickets);\n' }))).toBe('js/main.js');
  });

  it('is the script too when the page is only a title over the element the script fills', () => {
    const titled = shell.replace('<div id="app">', '<h1>Tickets</h1><p>What people asked for.</p><div id="app">');
    expect(fileToRead(app({ 'index.html': titled, 'js/main.js': 'show();' }))).toBe('js/main.js');
  });

  it('is the page when the app is written in it, or the script was packed by a tool', () => {
    for (const written of ['<h1>Tickets</h1><p>Nobody has asked for anything.</p>', '<h1>Tickets</h1><button>New ticket</button><ul id="list"></ul>']) {
      expect(fileToRead(app({ 'index.html': shell.replace('<div id="app"></div>', written), 'js/main.js': 'show();' }))).toBe('index.html');
    }
    expect(fileToRead(app({ 'index.html': shell, 'js/main.js': 'var a=1;'.repeat(400) }))).toBe('index.html');
  });
});
