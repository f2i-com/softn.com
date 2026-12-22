// @vitest-environment jsdom
/**
 * A new file never takes the place of one the project has.
 *
 * A project's files are held in two places: the tree (`filesStore`) and the files kept beside it
 * (`source.extraEntries`: server code, a site's other files). Each refused a name it had itself
 * and knew nothing of the other's. The form for a backend file asked neither: typing the path of
 * a file already there put a blank one in its place, with nothing asked and nothing to undo it.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { useFilesStore } from '../../stores/filesStore';
import { useProjectStore } from '../../stores/projectStore';
import { buildProjectBundle } from '../../utils/buildProjectBundle';
import { loadBundle } from '../../utils/bundleLoader';
import { commitProjectSnapshot, prepareProjectSnapshot } from '../../utils/openProject';
import { FileNavigator } from './FileNavigator';

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const WORK = '<?php echo "two hundred lines of work";';
const PAGE = '<App>\n  <Text>Hello</Text>\n</App>\n';

let host: HTMLDivElement;
let root: Root;

const entry = (path: string): string | null => {
  const bytes = useProjectStore.getState().source.extraEntries.get(path);
  return bytes ? strFromU8(bytes) : null;
};
const exported = async (path: string): Promise<string> => strFromU8(unzipSync(await buildProjectBundle())[path]);
const alertText = (): string => host.querySelector('[role="alert"]')?.textContent ?? '';

function type(input: HTMLInputElement, value: string): void {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** Choose from "+ Add". */
function add(action: string): void {
  act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Add to the project"]')!.click());
  act(() => host.querySelector<HTMLButtonElement>(`[role="menuitem"][data-action="${action}"]`)!.click());
}

/** Type a path for "+ Add", Backend file, and take it by Enter or by its button. */
function addFile(path: string, by: 'enter' | 'button'): void {
  const field = () => host.querySelector<HTMLInputElement>('input[aria-label="Backend file path"]');
  if (!field()) add('add-backend-file');
  type(field()!, path);
  act(() => {
    if (by === 'enter') field()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    else [...host.querySelectorAll('button')].find((button) => button.textContent === 'Create')!.click();
  });
}

/** Type a name in the form that a choice of "+ Add" opens, and press Enter. */
function quickCreate(action: string, name: string): void {
  add(action);
  const input = host.querySelector<HTMLInputElement>('input[type="text"]')!;
  type(input, name);
  act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
}

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  commitProjectSnapshot(prepareProjectSnapshot(await loadBundle(zipSync({
    'manifest.json': strToU8(JSON.stringify({
      name: 'Shop', version: '1.0.0', main: 'ui/main.ui', files: { ui: ['ui/main.ui'], logic: [], xdb: [], assets: [] },
    }), true),
    'ui/main.ui': strToU8(PAGE, true),
    'server/index.php': strToU8(WORK, true),
    'ui/notes.ui': strToU8('kept as it came', true),
  }))));
  // Not listed by the manifest, so it is one of the files kept beside the tree.
  expect(entry('ui/notes.ui')).toBe('kept as it came');
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(React.createElement(FileNavigator)));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('a new file at a path that is taken', () => {
  it.each(['enter', 'button'] as const)('is refused for a file kept beside the tree, by name (%s)', async (by) => {
    for (const path of ['server/index.php', '/server//index.php ']) {
      addFile(path, by);
      expect(alertText()).toContain('server/index.php already exists');
      expect(entry('server/index.php')).toBe(WORK);
    }
    // The form is left open, to choose another name.
    expect(host.querySelector('input[aria-label="Backend file path"]')).not.toBeNull();
    expect(await exported('server/index.php')).toBe(WORK);
  });

  it('is refused for a file the tree has, which would have been left out of the export', async () => {
    addFile('ui/main.ui', 'enter');
    expect(alertText()).toContain('ui/main.ui already exists');
    expect(entry('ui/main.ui')).toBeNull();
    expect(await exported('ui/main.ui')).toBe(PAGE);
  });

  it('is refused in the tree for a file kept beside it', async () => {
    quickCreate('add-page', 'notes');
    expect(alertText()).toContain('ui/notes.ui already exists');
    expect([...useFilesStore.getState().uiFiles.values()].map((file) => file.path)).toEqual(['ui/main.ui']);
    expect(await exported('ui/notes.ui')).toBe('kept as it came');
  });

  it('is refused from the quick-create form for server code', () => {
    act(() => { useFilesStore.getState().createFolder('', 'server'); });
    const folder = useFilesStore.getState().getNodeByPath('server')!;
    act(() => useFilesStore.setState({ activeFileId: folder.id }));
    quickCreate('add-code', 'index.php');
    expect(alertText()).toContain('server/index.php already exists');
    expect(entry('server/index.php')).toBe(WORK);
  });

  it('is made where nothing is', () => {
    addFile('server/new.php', 'button');
    expect(alertText()).toBe('');
    expect(entry('server/new.php')).toContain('<?php');
    expect(useProjectStore.getState().activeExtraPath).toBe('server/new.php');
  });
});
