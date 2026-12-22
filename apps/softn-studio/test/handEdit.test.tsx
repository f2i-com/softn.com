/** @vitest-environment jsdom */
/**
 * Editing a file by hand.
 *
 * Every text file is open to be typed in: there is no Edit to press first.
 * What is typed is a draft of that file until it is saved. What is pinned here
 * is what makes that safe beside an agent that writes the same files: a save
 * is one write by the person, in the history like any other; it is never put
 * over a write it was not made from, by the agent or another tab, and never
 * made while a run is working; what was typed is not lost to another file, the
 * preview or a run, or thrown away without the person agreeing; and Studio's
 * own files and files kept as bytes stay read-only, saying why.
 */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileEditor } from '../src/components/canvas/FileEditor';
import { FilesPanel } from '../src/components/panels/FilesPanel';
import { HistoryPanel } from '../src/components/panels/HistoryPanel';
import { executeTool } from '../src/lib/agent/executeTool';
import { buildAgentSystemPrompt } from '../src/lib/agent/prompt';
import type { SuppliedFiles } from '../src/lib/changeset';
import { confirmLeaveDraft, handEditRefusal, putBackHandEdit, saveHandEdit, saveHandEdits, typeInFile, unsavedNote } from '../src/lib/handEdit';
import { beginNewProjectSession } from '../src/lib/projectSession';
import { validateProject } from '../src/lib/validator';
import { useAIStore, useEditStore, useVFSStore, useWorkspaceStore } from '../src/stores';
import { nodeEnvironment } from './helpers/agentHarness';

const MANIFEST = JSON.stringify({ name: 'Club', version: '1.0.0', main: 'ui/main.ui', files: { ui: ['ui/main.ui'], logic: ['logic/main.logic'] } }, null, 2);
const PAGE = '<logic src="../logic/main.logic" />\n\n<App>\n  <Text>Count: {count}</Text>\n</App>\n';

let root: Root;
let container: HTMLDivElement;
let confirmAnswer = true;
let asked: string[] = [];

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  useWorkspaceStore.getState().reset();
  useAIStore.getState().resetSession();
  useEditStore.getState().closeAll();
  useVFSStore.getState().reset();
  useVFSStore.getState().hydrateFiles([
    { path: 'manifest.json', content: MANIFEST },
    { path: 'ui/main.ui', content: PAGE },
    { path: 'logic/main.logic', content: 'let count = 0\n' },
    { path: 'builder/requirements.md', content: '# Club' },
    { path: 'assets/logo.png', content: new Uint8Array([137, 80, 78, 71]) },
  ]);
  confirmAnswer = true;
  asked = [];
  vi.stubGlobal('confirm', (message: string) => {
    asked.push(message);
    return confirmAnswer;
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const vfs = () => useVFSStore.getState();
const draft = (path = 'ui/main.ui') => useEditStore.getState().drafts.get(path) ?? null;
const text = (path: string) => vfs().readFile(path) as string;
const button = (name: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
const area = () => container.querySelector<HTMLTextAreaElement>('textarea');
const alertText = () => container.querySelector('[role="alert"]')?.textContent ?? null;

/** Type into the editor as a person does: the whole new text of the box. */
function type(value: string): void {
  const box = area()!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, value);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function key(init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => { area()!.dispatchEvent(event); });
  return event;
}

function open(path = 'ui/main.ui'): void {
  act(() => root.render(<FileEditor path={path} />));
}

const saveButton = () => button('Save') as HTMLButtonElement;

describe('a save by hand', () => {
  it('needs no Edit first: the file is open to be typed in, and one Save is one write the history can take back', () => {
    open();
    expect(area()!.getAttribute('aria-label')).toBe('Edit ui/main.ui');
    expect(area()!.readOnly).toBe(false);
    // Opening a file is not a change to it, and there is nothing to save yet.
    expect(draft()).toBeNull();
    expect(saveButton().disabled).toBe(true);

    type(PAGE.replace('Count:', 'Total:'));
    expect(container.textContent).toContain('Not saved');
    expect(text('ui/main.ui')).toBe(PAGE);
    act(() => saveButton().click());

    expect(text('ui/main.ui')).toContain('Total: {count}');
    expect(vfs().history.map((e) => [e.type, e.path, e.source])).toEqual([['update', 'ui/main.ui', 'user']]);
    // Not the agent's write: nothing for a run's Undo to claim.
    expect(vfs().journal).toEqual([]);
    expect(useWorkspaceStore.getState().isDirty).toBe(true);
    // The editor stays as it was, with the keyboard in it, for the next change.
    expect(area()!.value).toContain('Total: {count}');
    expect(document.activeElement).toBe(area());
    expect(container.textContent).not.toContain('Not saved');
    expect(container.querySelector('[role="status"]')!.textContent).toContain('Saved');
    expect(draft()).toBeNull();

    act(() => vfs().undoLast());
    expect(text('ui/main.ui')).toBe(PAGE);
    expect(area()!.value).toBe(PAGE);
    act(() => { vfs().redoLast(); });
    expect(text('ui/main.ui')).toContain('Total: {count}');
  });

  it('shows in the History panel as one edit of that file, with Revert, and Redo after it', () => {
    typeInFile('ui/main.ui', PAGE.replace('Count:', 'Total:'));
    expect(saveHandEdit('ui/main.ui')).toEqual({ ok: true, changed: true });
    act(() => root.render(<HistoryPanel />));
    const rows = [...container.querySelectorAll('li[data-history-unit]')];
    expect(rows.map((row) => row.textContent)).toEqual([expect.stringMatching(/^Edited.*ui\/main\.ui/)]);
    act(() => rows[0].querySelector('button')!.click());
    expect(text('ui/main.ui')).toBe(PAGE);
    // Revert is not an undo that Redo follows; Undo last is.
    act(() => vfs().updateFile('ui/main.ui', PAGE.replace('Count:', 'Sum:'), 'user'));
    act(() => button('Undo last')!.click());
    expect(text('ui/main.ui')).toBe(PAGE);
    act(() => button('Redo')!.click());
    expect(text('ui/main.ui')).toContain('Sum:');
  });

  it('has nothing to save when what was typed is taken back, and Discard takes it back at once', () => {
    open();
    type(`${PAGE}more`);
    type(PAGE);
    expect(draft()).toBeNull();
    expect(saveButton().disabled).toBe(true);
    expect(button('Discard')).toBeUndefined();

    type(`${PAGE}more`);
    act(() => button('Discard')!.click());
    expect(area()!.value).toBe(PAGE);
    expect(document.activeElement).toBe(area());
    expect(vfs().history).toEqual([]);
    expect(asked).toEqual([]);
  });

  // Ctrl+S worked only in the text box: with the keyboard anywhere else on the page the
  // browser offered to save Studio's page as a file instead.
  it('is saved by Ctrl+S wherever the keyboard is, but not from another field', () => {
    open();
    type(`${PAGE}\n<!-- one -->`);
    const press = (target: EventTarget) => {
      const event = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true });
      act(() => { target.dispatchEvent(event); });
      return event;
    };
    // Typed into another field (the AI's message box): that field's, and nothing is saved.
    const other = document.createElement('textarea');
    document.body.append(other);
    expect(press(other).defaultPrevented).toBe(false);
    expect(text('ui/main.ui')).toBe(PAGE);
    other.remove();
    expect(press(button('Copy')!).defaultPrevented).toBe(true);
    expect(text('ui/main.ui')).toBe(`${PAGE}\n<!-- one -->`);
    type(`${PAGE}\n<!-- two -->`);
    expect(press(area()!).defaultPrevented).toBe(true);
    expect(text('ui/main.ui')).toBe(`${PAGE}\n<!-- two -->`);
    // With nothing to save, it still does not offer to save the page.
    expect(press(document.body).defaultPrevented).toBe(true);
    expect(vfs().history).toHaveLength(2);
    // A file that cannot be edited leaves the key to the browser.
    open('builder/requirements.md');
    expect(press(document.body).defaultPrevented).toBe(false);
  });

  // A bundle written on Windows keeps its \r\n, and a text box hands its text back with \n
  // alone: a save that changed one word wrote every line of the file again with the other
  // ending, and a word typed and taken back again was a change to save.
  it('keeps the line endings of a file written with \\r\\n', () => {
    const windows = PAGE.replace(/\n/g, '\r\n');
    act(() => vfs().createFile('ui/win.ui', windows));
    open('ui/win.ui');
    const shown = area()!.value;
    type(shown.replace('Count:', 'Total:'));
    type(shown);
    expect(draft('ui/win.ui')).toBeNull();
    type(shown.replace('Count:', 'Total:'));
    act(() => saveButton().click());
    expect(text('ui/win.ui')).toBe(windows.replace('Count:', 'Total:'));
  });
});

describe('several files at once', () => {
  it('keeps what was typed in each, whichever is open, and marks each with a dot in the Files panel', () => {
    act(() => root.render(<><FilesPanel /><FileEditor path="ui/main.ui" /></>));
    const unsaved = () => [...container.querySelectorAll<HTMLElement>('[role="treeitem"]')].filter((row) => row.querySelector('.st-tree-unsaved')).map((row) => row.dataset.path);
    expect(unsaved()).toEqual([]);
    type('<App />');
    const folders = () => [...container.querySelectorAll<HTMLElement>('[role="treeitem"][aria-expanded="false"]')];
    // The folder is closed, or open and the file's own row has it: one dot, not two.
    expect(unsaved()).toHaveLength(1);
    act(() => folders().forEach((row) => row.click()));
    expect(unsaved()).toEqual(['ui/main.ui']);

    act(() => root.render(<><FilesPanel /><FileEditor path="logic/main.logic" /></>));
    expect(asked).toEqual([]);
    expect(area()!.value).toBe('let count = 0\n');
    type('let count = 5\n');
    expect(unsaved().sort()).toEqual(['logic/main.logic', 'ui/main.ui']);
    act(() => saveButton().click());
    expect(unsaved()).toEqual(['ui/main.ui']);
    expect(text('ui/main.ui')).toBe(PAGE);

    act(() => root.render(<><FilesPanel /><FileEditor path="ui/main.ui" /></>));
    expect(area()!.value).toBe('<App />');
    // The row's name is all that is read out of it, so the dot is in the name.
    const named = () => [...container.querySelectorAll('[role="treeitem"]')].map((row) => row.getAttribute('aria-label')!).filter((name) => name.includes('changes not saved'));
    expect(named()).toEqual([expect.stringMatching(/^main\.ui, .*, changes not saved$/)]);
    act(() => container.querySelector<HTMLElement>('[role="treeitem"][aria-expanded="true"]:has(+ [data-path="ui/main.ui"])')!.click());
    expect(named()).toEqual([expect.stringMatching(/^ui, folder, .*, changes not saved$/)]);
  });

  it('are saved together where the host saves the project, stopping at one that cannot be', () => {
    typeInFile('ui/main.ui', '<App />');
    typeInFile('manifest.json', '{');
    typeInFile('logic/main.logic', 'let count = 5\n');
    expect(saveHandEdits()).toMatchObject({ ok: false, kind: 'not-json' });
    expect(text('ui/main.ui')).toBe('<App />');
    expect(draft('logic/main.logic')).not.toBeNull();
    typeInFile('manifest.json', MANIFEST);
    expect(saveHandEdits()).toEqual({ ok: true, changed: true });
    expect(text('logic/main.logic')).toBe('let count = 5\n');
  });

  it('are named by a download, which leaves them out', () => {
    expect(unsavedNote()).toBe('');
    typeInFile('ui/main.ui', '<App />');
    expect(unsavedNote()).toBe('ui/main.ui has changes you have not saved, so they are not in it.');
    typeInFile('logic/main.logic', '');
    expect(unsavedNote()).toBe('ui/main.ui and logic/main.logic have changes you have not saved, so they are not in it.');
  });
});

describe('a file that changed while it was being typed in', () => {
  function typeThenTheAgentWrites(): void {
    open();
    type(PAGE.replace('Count:', 'Mine:'));
    act(() => { vfs().applyTransaction([{ op: 'update', path: 'ui/main.ui', content: PAGE.replace('Count:', 'Agent:') }], 'ai', 'step-1'); });
  }

  it('is not saved over: it says so at once, Save is off, and both texts are kept', () => {
    typeThenTheAgentWrites();
    expect(alertText()).toMatch(/ui\/main\.ui was changed after you began typing in it.*Nothing was written over/);
    expect(saveButton().disabled).toBe(true);
    key({ key: 's', ctrlKey: true });
    expect(saveHandEdit('ui/main.ui')).toMatchObject({ ok: false, kind: 'changed' });
    expect(text('ui/main.ui')).toContain('Agent:');
    expect(vfs().history).toHaveLength(1);
    // What was typed is still in the box, to be copied or gone on with.
    expect(area()!.value).toContain('Mine:');
    type(PAGE.replace('Count:', 'Mine, still:'));
    expect(alertText()).toMatch(/was changed after you began typing/);
    expect(text('ui/main.ui')).toContain('Agent:');
  });

  it('Load the file as it is now takes it, and what is typed from there can be saved', () => {
    typeThenTheAgentWrites();
    act(() => button('Load the file as it is now')!.click());
    expect(area()!.value).toBe(PAGE.replace('Count:', 'Agent:'));
    expect(alertText()).toBeNull();
    type(PAGE.replace('Count:', 'Agent and me:'));
    act(() => saveButton().click());
    expect(text('ui/main.ui')).toContain('Agent and me:');
    expect(vfs().history.map((e) => e.source)).toEqual(['ai', 'user']);
  });

  it('shows a change to a file nothing was typed in, as it is made', () => {
    open();
    act(() => { vfs().applyTransaction([{ op: 'update', path: 'ui/main.ui', content: PAGE.replace('Count:', 'Agent:') }], 'ai', 'step-1'); });
    expect(area()!.value).toContain('Agent:');
    expect(alertText()).toBeNull();
  });

  // The agent may delete or rename the file, or an undo take back the write that made it.
  it('keeps its editor when the file goes from the project, and puts the file back only when asked to', () => {
    open();
    type('<App><Text>Mine</Text></App>');
    act(() => vfs().deleteFile('ui/main.ui', 'ai'));
    expect(area()!.value).toBe('<App><Text>Mine</Text></App>');
    expect(alertText()).toMatch(/ui\/main\.ui was taken out of the project after you began typing in it/);
    expect(saveHandEdit('ui/main.ui')).toMatchObject({ ok: false, kind: 'gone' });
    expect(vfs().files.has('ui/main.ui')).toBe(false);

    act(() => useAIStore.getState().setAgentState('building'));
    expect(putBackHandEdit('ui/main.ui')).toBe(false);
    act(() => useAIStore.getState().setAgentState('idle'));
    act(() => button('Put the file back')!.click());
    expect(text('ui/main.ui')).toBe('<App><Text>Mine</Text></App>');
    expect(alertText()).toBeNull();
    expect(draft()).toBeNull();
  });
});

describe('while a run is working', () => {
  it('nothing is saved: Save is disabled with the reason beside it, and what is typed is kept', () => {
    open();
    type(PAGE.replace('Count:', 'Mine:'));
    act(() => useAIStore.getState().setAgentState('building'));
    expect(saveButton().disabled).toBe(true);
    expect(document.getElementById(saveButton().getAttribute('aria-describedby')!)?.textContent).toMatch(/The AI is working\. Save when it stops/);
    // The box is still the person's to type in.
    type(PAGE.replace('Count:', 'Mine, still:'));
    key({ key: 's', ctrlKey: true });
    expect(text('ui/main.ui')).toBe(PAGE);
    expect(saveHandEdit('ui/main.ui')).toMatchObject({ ok: false, kind: 'running' });

    act(() => useAIStore.getState().setAgentState('idle'));
    expect(saveButton().disabled).toBe(false);
    expect(area()!.value).toContain('Mine, still:');
    act(() => saveButton().click());
    expect(text('ui/main.ui')).toContain('Mine, still:');
  });

  it('a draft begun before it meets the same check when it ends: the run’s write is not saved over', () => {
    open();
    type(PAGE.replace('Count:', 'Mine:'));
    act(() => useAIStore.getState().setAgentState('building'));
    act(() => { vfs().applyTransaction([{ op: 'update', path: 'ui/main.ui', content: PAGE.replace('Count:', 'Agent:') }], 'ai', 'step-1'); });
    act(() => useAIStore.getState().setAgentState('idle'));
    expect(area()!.value).toContain('Mine:');
    expect(saveButton().disabled).toBe(true);
    expect(text('ui/main.ui')).toContain('Agent:');
    expect(alertText()).toMatch(/was changed after you began typing/);
  });
});

describe('leaving what is not saved', () => {
  it('asks first, naming every file: no keeps them, yes discards them', () => {
    typeInFile('ui/main.ui', '<App />');
    confirmAnswer = false;
    expect(confirmLeaveDraft()).toBe(false);
    expect(asked).toEqual([expect.stringMatching(/^ui\/main\.ui has changes you have not saved\./)]);
    expect(draft()?.text).toBe('<App />');
    typeInFile('logic/main.logic', '');
    expect(confirmLeaveDraft()).toBe(false);
    expect(asked[1]).toMatch(/^ui\/main\.ui and logic\/main\.logic have changes you have not saved\./);
    confirmAnswer = true;
    expect(confirmLeaveDraft()).toBe(true);
    expect(useEditStore.getState().drafts.size).toBe(0);
    expect(text('ui/main.ui')).toBe(PAGE);
  });

  it('is not asked by choosing another file in the Files panel: nothing is lost by it', () => {
    typeInFile('ui/main.ui', '<App />');
    useWorkspaceStore.getState().setActiveFilePath('ui/main.ui');
    act(() => root.render(<FilesPanel />));
    const other = container.querySelector<HTMLElement>('[role="treeitem"][data-path="logic/main.logic"]')!;
    act(() => other.click());
    expect(asked).toEqual([]);
    expect(useWorkspaceStore.getState().activeFilePath).toBe('logic/main.logic');
    expect(draft()?.text).toBe('<App />');
  });

  it('does not ask when there is nothing to lose', () => {
    expect(confirmLeaveDraft()).toBe(true);
    expect(asked).toEqual([]);
  });

  // Wherever the person is in Studio when they close the tab, the editor on screen or not (a
  // phone shows one panel at a time), the browser asks.
  it('is asked about by the browser when the page itself is closed or reloaded', () => {
    const leave = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leave()).toBe(false);
    typeInFile('ui/main.ui', '<App />');
    expect(leave()).toBe(true);
    useEditStore.getState().close('ui/main.ui');
    expect(leave()).toBe(false);
  });

  it('goes with its project: a draft does not outlast the project it was of', () => {
    typeInFile('ui/main.ui', '<App />');
    beginNewProjectSession();
    expect(draft()).toBeNull();
  });
});

describe('what is not edited by hand', () => {
  it('Studio’s own files are shown and not edited, and say why', () => {
    open('builder/requirements.md');
    expect(area()!.readOnly).toBe(true);
    expect(area()!.getAttribute('aria-label')).toBe('Source of builder/requirements.md');
    expect(button('Save')).toBeUndefined();
    expect(container.textContent).toMatch(/Agent keeps this file for itself.*shown and not edited/);
    expect(handEditRefusal('assets/logo.png', vfs().files.get('assets/logo.png'))).toMatch(/kept as bytes \(image\/png\), not text/);
    expect(handEditRefusal('ui/missing.ui', undefined)).toMatch(/not in the project/);
    expect(handEditRefusal('ui/main.ui', vfs().files.get('ui/main.ui'))).toBeNull();
  });

  it('the manifest is, but not into something that is not JSON without being told what that does', () => {
    open('manifest.json');
    type(`${MANIFEST.slice(0, -1)}`);
    act(() => saveButton().click());
    expect(text('manifest.json')).toBe(MANIFEST);
    expect(alertText()).toMatch(/manifest\.json would no longer be JSON \(.+\)\. The app cannot be opened, run or downloaded until its manifest is\./);
    act(() => button('Keep editing')!.click());
    expect(alertText()).toBeNull();
    expect(area()!.value).toBe(MANIFEST.slice(0, -1));
    act(() => saveButton().click());
    act(() => button('Save it as it is')!.click());
    expect(text('manifest.json')).toBe(MANIFEST.slice(0, -1));
    expect(alertText()).toBeNull();
  });
});

describe('what follows a save', () => {
  it('the validator judges the file as saved, as it does an agent’s write', () => {
    const errorsNow = () => validateProject(vfs().files, null).filter((e) => e.level === 'error').map((e) => e.message);
    expect(errorsNow()).toEqual([]);
    const before = vfs().files;
    typeInFile('manifest.json', MANIFEST.replace('"main": "ui/main.ui"', '"main": "ui/gone.ui"'));
    expect(saveHandEdit('manifest.json')).toEqual({ ok: true, changed: true });
    // The file store holds a new set of files, which is what the validator, the preview and
    // the autosave each follow.
    expect(vfs().files).not.toBe(before);
    expect(errorsNow().join(' ')).toMatch(/ui\/gone\.ui/);
  });

  it('the agent’s next write to a file the person saved since it read it is refused as changed', async () => {
    const seen: SuppliedFiles = new Map();
    const ctx = { seen, env: nodeEnvironment, blueprint: null, newTransactionId: () => `t-${Math.random()}` };
    const call = (name: string, input: Record<string, unknown>) => executeTool({ id: `c-${Math.random()}`, name, input }, ctx);
    expect((await call('read_file', { path: 'ui/main.ui' })).isError).toBe(false);
    typeInFile('ui/main.ui', PAGE.replace('Count:', 'Mine:'));
    saveHandEdit('ui/main.ui');
    const refused = await call('edit_file', { path: 'ui/main.ui', old_string: 'Count:', new_string: 'Agent:' });
    expect(refused.isError).toBe(true);
    expect(refused.content).toMatch(/ui\/main\.ui changed since you read it .* the person may have edited it\. Read it again before changing it\./);
    expect(text('ui/main.ui')).toContain('Mine:');
    // And it is told what to do with what it reads then.
    expect(buildAgentSystemPrompt('anthropic')).toMatch(/The person can edit files by hand between your steps\..*do not put the old text back/);
  });
});
