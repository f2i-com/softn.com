// @vitest-environment jsdom
/**
 * The files of a project's backend are in its tree, and what is added is
 * named for what it is.
 *
 * Over the files stood six small boxes without a word on them, the bolt of
 * "New code file" being also the mark app.js and style.css had, and under
 * them a list of their own for a backend's files, with a "+" of its own and
 * a line about nothing when there were none.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { strToU8, zipSync } from 'fflate';
import { answerConfirm, currentConfirm } from '../../utils/confirm';
import { useFilesStore } from '../../stores/filesStore';
import { useProjectStore } from '../../stores/projectStore';
import { loadBundle } from '../../utils/bundleLoader';
import { startBlankProject } from '../../utils/newProject';
import { commitProjectSnapshot, prepareProjectSnapshot } from '../../utils/openProject';
import { FileNavigator } from './FileNavigator';

let host: HTMLDivElement;
let root: Root;

const rows = () => [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')].map((row) => `${'  '.repeat(Number(row.getAttribute('aria-level')) - 1)}${row.textContent}`);
const row = (name: string) => [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((el) => el.textContent === name)!;
const press = (target: Element, key: string) => act(() => { target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
const extras = () => useProjectStore.getState().source.extraEntries;

function mount(): void {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(React.createElement(FileNavigator)));
}

async function open(files: Record<string, string>): Promise<void> {
  commitProjectSnapshot(prepareProjectSnapshot(await loadBundle(zipSync(Object.fromEntries(Object.entries({
    'manifest.json': JSON.stringify({ name: 'Shop', version: '1.0.0', main: 'ui/main.ui', files: { ui: ['ui/main.ui'], logic: [], xdb: [], assets: [] } }),
    'ui/main.ui': '<App>\n  <Text>Hello</Text>\n</App>\n',
    ...files,
  }).map(([path, text]) => [path, strToU8(text, true)]))))));
}

/** Choose from "+ Add", give the backend file's path, and press Enter. */
function addBackendFile(name: string): string {
  act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Add to the project"]')!.click());
  act(() => host.querySelector<HTMLButtonElement>('[role="menuitem"][data-action="add-backend-file"]')!.click());
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Backend file path"]')!;
  const begun = input.value;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, begun + name);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  press(input, 'Enter');
  return begun;
}

beforeEach(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = true; });
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('"+ Add"', () => {
  it('names each thing it adds, with a drawing of it', () => {
    startBlankProject();
    mount();
    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Add to the project"]')!.click());
    const items = [...host.querySelectorAll('[role="menuitem"]')];
    expect(items.map((item) => item.textContent)).toEqual(['Page', 'Code file', 'Picture or other file', 'Folder', 'Backend file', 'App tables and API', 'FormLogic tables and API']);
    for (const item of items) expect(item.querySelector('svg'), item.textContent!).not.toBeNull();
  });
});

describe('the drawing of a file', () => {
  it('is another for a page, a script, a style sheet and a picture', () => {
    startBlankProject();
    act(() => { for (const name of ['data.json']) useFilesStore.getState().createFile('', name, 'logic'); });
    mount();
    const drawings = ['index.html', 'app.js', 'style.css', 'data.json'].map((name) => row(name).querySelector('svg')!.innerHTML);
    expect(new Set(drawings).size).toBe(4);
  });
});

describe('a backend kept beside the project’s own files', () => {
  it('is in the tree, under its folder, and opens from the keyboard', async () => {
    await open({ 'server/index.php': '<?php', 'server/lib/db.php': '<?php', 'server/schema.sql': 'create table a (b);' });
    mount();
    // The schema is one of the project's own files, and the folder has both.
    expect(rows().slice(-5)).toEqual(['server', '  schema.sql', '  lib', '    db.php', '  index.php']);
    expect(host.querySelector('[data-extra-files-section] [data-extra-file]')).toBeNull();

    row('schema.sql').focus();
    press(row('schema.sql'), 'ArrowDown');
    expect(document.activeElement).toBe(row('lib'));
    press(row('lib'), 'ArrowLeft');
    expect(rows()).not.toContain('    db.php');
    press(row('lib'), 'ArrowDown');
    press(row('index.php'), 'Enter');
    expect(useProjectStore.getState().activeExtraPath).toBe('server/index.php');
    expect(row('index.php').getAttribute('aria-selected')).toBe('true');
    // One file is the open one: the page's row is not marked as well.
    expect(host.querySelectorAll('[aria-selected="true"]')).toHaveLength(1);
  });

  it('is deleted from the menu of its row, once that is confirmed', async () => {
    await open({ 'server/index.php': '<?php' });
    mount();
    act(() => { row('index.php').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); });
    act(() => [...host.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent === 'Delete')!.click());
    expect(extras().has('server/index.php')).toBe(true);
    await act(async () => { answerConfirm(currentConfirm()!.id, true); });
    expect(extras().has('server/index.php')).toBe(false);
    expect(row('server')).toBeUndefined();
  });

  it('gets a new file where the others are', async () => {
    await open({ 'server/index.php': '<?php' });
    mount();
    expect(addBackendFile('more.php')).toBe('server/');
    expect(extras().has('server/more.php')).toBe(true);
    expect(row('more.php').getAttribute('aria-selected')).toBe('true');
  });

  it('is listed under the tree only when it is none of the backend’s', async () => {
    await open({ 'server/index.php': '<?php', 'README.md': 'Hello', 'server/vendor/a.php': '<?php' });
    mount();
    const others = host.querySelector('[data-extra-files-section]')!;
    expect([...others.querySelectorAll('[data-extra-file]')].map((el) => el.getAttribute('data-extra-file'))).toEqual(['README.md']);
    expect(others.textContent).toContain('Dependencies');
    expect(rows()).not.toContain('README.md');
  });
});

it('makes a web project’s backend file one of its own, as it is when the project is opened', () => {
  startBlankProject();
  mount();
  expect(addBackendFile('index.php')).toBe('backend/');
  expect([...useFilesStore.getState().logicFiles.values()].map((file) => file.path)).toContain('backend/index.php');
  expect(extras().size).toBe(0);
  expect(rows()).toEqual(expect.arrayContaining(['backend', '  index.php']));
});
