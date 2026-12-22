// @vitest-environment jsdom
/**
 * The project's name can be read in the narrowest window Design is offered in.
 *
 * At 900 pixels the toolbar's row is longer than the window, and one thing
 * in it could give way: the name, which is the one thing that is cut short
 * with an ellipsis. Every button kept its full width, and "Field Notes"
 * was "F…".
 *
 * The row measures itself (a container query, so it is the row's own width
 * that counts and not the window's), and where it is short the buttons that
 * a glance knows by their drawing give up their words: Undo and Redo, then
 * New and Open. Each keeps its name for a screen reader and its tooltip.
 * Driven in Chromium at 900 pixels for what is left to the name; what can
 * be held here is that the pieces are in place.
 *
 * Below 900 pixels the editor used not to be offered at all, because this
 * row could not be fitted: on a phone it is two rows now, Download drawn
 * without its words as well, and no control is left out of it.
 * Driven in Chromium at 360, 390, 430 and 768 pixels.
 */

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useProjectStore } from '../../stores/projectStore';
import { useDeviceCopyStore, type DeviceCopy } from '../../stores/deviceCopyStore';
import { Toolbar } from './Toolbar';

// Whether the editor can be installed is asked of the browser, which this DOM is not.
vi.mock('./useInstallPrompt', () => ({ useInstallPrompt: () => ({ canInstall: false, promptInstall: () => undefined }) }));

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

// By its path: under this DOM `import.meta.url` is an http address.
const css = readFileSync(resolve(__dirname, '../../styles/builder.css'), 'utf8').replace(/\r\n/g, '\n');
let host: HTMLDivElement;
let root: Root;
const onRun = vi.fn();
const onClose = vi.fn();
const onSave = vi.fn();

beforeEach(() => {
  onRun.mockClear();
  onClose.mockClear();
  onSave.mockClear();
  useDeviceCopyStore.setState({ copy: 'none', file: null });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  useProjectStore.getState().reset();
  useProjectStore.getState().setName('Field Notes');
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const nothing = () => undefined;
  act(() =>
    root.render(
      React.createElement(Toolbar, { view: 'design', onViewChange: nothing, onSave, onNew: nothing, onOpen: nothing, onShortcuts: nothing, onDownload: nothing, onPublish: nothing, onRun, onClose, activeFileType: 'ui' })
    )
  );
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const item = (name: string) => [...host.querySelectorAll<HTMLButtonElement>('[role=menuitem]')].find((b) => b.querySelector('.wb-menu-label')?.textContent === name);
const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.getAttribute('aria-label') === name);

describe('the toolbar in a narrow window', () => {
  it('returns keyboard focus to the project actions button on Escape', () => {
    const more = button('More project actions')!;
    act(() => more.click());
    expect(more.getAttribute('aria-expanded')).toBe('true');
    const open = item('Open')!;
    expect(document.getElementById(more.getAttribute('aria-controls')!)?.contains(open)).toBe(true);
    open.focus();
    act(() => { open.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(more);
  });

  it('walks the menu with the arrows, goes to an item by its letter, and does what is chosen with the focus back on the button', () => {
    const more = button('More project actions')!;
    act(() => more.click());
    expect(document.activeElement).toBe(item('New'));
    const press = (key: string) => act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
    press('ArrowDown');
    expect(document.activeElement).toBe(item('Open'));
    press('End');
    expect(document.activeElement).toBe(item('Close project'));
    press('ArrowDown');
    expect(document.activeElement).toBe(item('New'));
    press('k');
    expect(document.activeElement).toBe(item('Keyboard shortcuts'));
    act(() => item('Close project')!.click());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[role=menu]')).toBeNull();
    expect(document.activeElement).toBe(more);
  });

  it('keeps Close project out of the row, where Clear stood beside New and Open', () => {
    expect(button('Close project')).toBeUndefined();
    expect(button('Clear')).toBeUndefined();
  });

  it('has the project’s name for the page’s heading', () => {
    expect(host.querySelector('h1')?.textContent).toBe('Field Notes');
  });

  it('offers Run once, outside the menu, which had it a second time as "Open in Runtime"', () => {
    act(() => button('More project actions')!.click());
    expect([...host.querySelectorAll('[role=menuitem] .wb-menu-label')].map((label) => label.textContent)).toEqual(['New', 'Open', 'Publish', 'Keyboard shortcuts', 'Close project']);
    act(() => button('More project actions')!.click());
    const run = button('Run')!;
    expect(run.closest('.wb-menu-group')).toBeNull();
    act(() => run.click());
    expect(onRun).toHaveBeenCalledTimes(1);
  });

  it('measures its own row', () => {
    expect(host.querySelector('[role="toolbar"]')!.classList.contains('bl-toolbar')).toBe(true);
    expect(/\.bl-toolbar\s*\{[^}]*container-type:\s*inline-size/.test(css)).toBe(true);
  });

  it('has buttons that can give up their words and keep their names', () => {
    for (const [name, step] of [['Undo', '1'], ['Redo', '1'], ['New', '2'], ['Open', '2']] as const) {
      const tool = button(name)!;
      expect(tool, name).toBeDefined();
      expect(tool.getAttribute('data-compact'), name).toBe(step);
      // The word is still there to be read, and is what is put out of sight.
      expect(tool.querySelector('.wb-tool-label')?.textContent, name).toBe(name);
      expect(tool.getAttribute('title'), name).toContain(name);
    }
    // Download says what it does in every width but a phone's, the last step.
    const download = button('Download .softn')!;
    expect(download.getAttribute('data-compact')).toBe('3');
    expect(download.querySelector('.wb-tool-label')?.textContent).toBe('Download .softn');
  });

  it('has one button that keeps a file, and the file on disk in the menu', () => {
    // "Save" and "Export" stood side by side, and each gave a person a file.
    expect(button('Save')).toBeUndefined();
    expect(button('Export')).toBeUndefined();
    act(() => button('More project actions')!.click());
    // This browser has no way to write to a file: it would only download another.
    expect(item('Save to a file')).toBeUndefined();
    act(() => button('More project actions')!.click());

    Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: () => undefined });
    try {
      act(() => useDeviceCopyStore.setState({ copy: 'saved', file: null }));
      act(() => button('More project actions')!.click());
      expect(item('Save to a file')).toBeDefined();
      act(() => useDeviceCopyStore.setState({ copy: 'saved', file: 'field-notes.softn' }));
      act(() => item('Save to the same file')!.click());
      expect(onSave).toHaveBeenCalledTimes(1);
    } finally {
      delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
    }
  });

  it('says beside the name where the project is kept', () => {
    const said = () => host.querySelector('[data-saved]')?.textContent;
    const kept = (copy: DeviceCopy, file: string | null = null) => act(() => useDeviceCopyStore.setState({ copy, file }));
    // It said "Unsaved" from the first moment, over a copy this browser had.
    act(() => useProjectStore.getState().setVersion('1.0.1'));
    kept('saving');
    expect(said()).toBe('Saving…');
    kept('saved');
    expect(said()).toBe('Saved on this device');
    kept('saved', 'field-notes.softn');
    expect(said()).toBe('Saved on this device, not yet in field-notes.softn');
    kept('failed');
    expect(said()).toBe('Not saved');
    kept('large');
    expect(said()).toBe('Too large to keep in this browser');
    act(() => useProjectStore.getState().markClean());
    kept('saved', 'field-notes.softn');
    expect(said()).toBe('Saved on this device');
    // As it was in the place it came from, with nothing to lose: nothing is said.
    kept('none');
    expect(said()).toBeUndefined();
  });

  it('says beside the name what the project is a copy of', () => {
    expect(host.querySelector('[data-remix-of]')).toBeNull();
    act(() => useProjectStore.getState().setRemixOf('customer-service', 'Service Desk'));
    expect(host.querySelector('[data-remix-of]')?.textContent).toBe('Remix of Service Desk');
    // Kept by an editor that knew only its name in the directory.
    act(() => useProjectStore.getState().setRemixOf('customer-service'));
    expect(host.querySelector('[data-remix-of]')?.textContent).toBe('Remix of customer-service');
  });

  it('is two rows on a phone, with nothing dropped', () => {
    // The editor measures itself, and the toolbar's second row goes by that width.
    expect(/\.bl-shell\s*\{[^}]*container-type:\s*inline-size/.test(css)).toBe(true);
    const phone = /@container bl-shell \(max-width:\s*(\d+)px\)\s*\{\s*\.bl-toolbar\s*\{([^}]*)\}/.exec(css);
    expect(phone, 'the rule for the row on a phone').not.toBeNull();
    expect(phone![2]).toContain('flex-wrap: wrap');
    // Below the narrowest window the one-row steps are made for.
    expect(Number(phone![1])).toBeLessThan(900);
    // The words of the last step are clipped, not removed, as the others are.
    const last = /\.wb-tool\[data-compact='3'\]\s+\.wb-tool-label\s*\{([^}]*)\}/.exec(css);
    expect(last, 'the rule for Download').not.toBeNull();
    expect(last![1]).toContain('clip-path: inset(50%)');
    expect(last![1]).not.toContain('display: none');
    // Every control of the one row is in the two: what the second row holds is marked for it,
    // and no rule of the phone's takes a control off the page.
    for (const tool of ['undo', 'redo', 'views', 'download']) {
      expect(host.querySelector(`[data-tool="${tool}"]`), tool).not.toBeNull();
    }
    // What is off the row there is in the menu instead, by the same name.
    act(() => button('More project actions')!.click());
    for (const name of ['New', 'Open', 'Publish', 'Keyboard shortcuts', 'Close project']) expect(item(name), name).toBeDefined();
    const block = css.slice(css.indexOf('@container bl-shell (max-width: 899px) {\n  .bl-toolbar {'));
    const hidden = [...block.slice(0, block.indexOf('\n}\n')).matchAll(/([^{}]+)\{[^}]*display:\s*none[^}]*\}/g)].map((m) => m[1].trim());
    expect(hidden).toEqual(['.bl-toolbar > [data-toolbar-divider],\n  .bl-toolbar > [data-toolbar-spacer]']);
  });

  it('puts the words out of sight where the row is short, the undo pair first, in a way a screen reader still reads', () => {
    const rule = (step: string) => new RegExp(`@container[^{]*\\(max-width:\\s*(\\d+)px\\)\\s*\\{\\s*\\.wb-tool\\[data-compact='${step}'\\]\\s+\\.wb-tool-label\\s*\\{([^}]*)\\}`).exec(css);
    const first = rule('1');
    const second = rule('2');
    expect(first, 'the rule for Undo and Redo').not.toBeNull();
    expect(second, 'the rule for New and Open').not.toBeNull();
    expect(Number(first![1])).toBeGreaterThan(Number(second![1]));
    for (const found of [first!, second!]) {
      // Clipped to nothing, not `display: none`: the name stays in the accessibility tree.
      expect(found[2]).toContain('position: absolute');
      expect(found[2]).toContain('clip-path: inset(50%)');
      expect(found[2]).not.toContain('display: none');
    }
  });

  it('moves Publish into the menu before New and Open lose their words, which a window of 1024 pixels keeps', () => {
    const publish = /@container bl-toolbar \(max-width:\s*(\d+)px\)\s*\{\s*\.bl-toolbar > \[data-tool='publish'\]\s*\{\s*display: none;\s*\}\s*\.wb-menu \[data-when='short'\]\s*\{\s*display: grid;/.exec(css);
    expect(publish, 'the rule for Publish').not.toBeNull();
    const words = (step: string) => Number(new RegExp(`@container bl-toolbar[^{]*max-width:\\s*(\\d+)px\\)\\s*\\{\\s*\\.wb-tool\\[data-compact='${step}'\\]`).exec(css)![1]);
    expect(Number(publish![1])).toBeGreaterThan(words('2'));
    for (const step of ['2', '3']) expect(words(step)).toBeLessThan(1024);
  });

  it('gives the name the room that is left, and the whole of it in a tooltip', () => {
    const name = host.querySelector<HTMLElement>('[data-project-name]')!;
    expect(name.textContent).toBe('Field Notes');
    expect(name.getAttribute('title')).toContain('Field Notes');
    // It may shrink, and is the last to: nothing else in the row may.
    expect(name.parentElement!.className).toBe('bl-project');
    expect(/\.bl-project \{[^}]*flex: 0 1 auto;/.test(css)).toBe(true);
    expect(/\.bl-project h1 \{[^}]*text-overflow: ellipsis;/.test(css)).toBe(true);
  });
});
