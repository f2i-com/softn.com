/**
 * Editing a file by hand: the rules, apart from the editor that shows them.
 *
 * Every text file in the code view can be typed in. What is typed is a draft
 * (stores/editStore.ts) until it is saved. A save is one write by the person,
 * `updateFile(path, text, 'user')`: one unit in the History panel, which Undo
 * last, Revert and Redo treat as any other; the validator, the preview and
 * the autosave follow the file store and so follow it too.
 *
 * What a save must never do is put the draft over a write it was not made
 * from. The agent may write the file after the typing began, and so may an
 * undo, a revert or a redo in the History panel; so the draft remembers the
 * file it began from, and a save is refused, with nothing written, when the
 * file is no longer that one. (A write made in another tab reaches this tab's
 * files when this tab next saves: the save brings in what the other tab
 * changed and this one did not, lib/projectMerge.ts, with a new version, so
 * a draft made from the older file is refused the same way.) While a run is
 * working nothing is saved at all: the agent would be building on a file
 * changing under it. (The agent's side has the same rule already: a file the
 * person saved after the agent read it is refused to the agent's next write as
 * "changed since you read it", executeTool.ts.)
 */

import { classifyAsset } from '@softn/core/authoring';
import { useAIStore } from '../stores/aiStore';
import { unsavedFiles, useEditStore, type HandDraft } from '../stores/editStore';
import { useVFSStore } from '../stores/vfsStore';
import { useWorkspaceStore } from '../stores/workspaceStore';
import type { VFSFile } from '../types/studio';
import { isPrivatePath } from './paths';

/** Why a file is not edited by hand, in words for the person, or null when it is. */
export function handEditRefusal(path: string, file: Pick<VFSFile, 'content'> | undefined): string | null {
  if (!file) return `${path} is not in the project.`;
  if (isPrivatePath(path)) return 'Agent keeps this file for itself (builder/ holds its notes on the project, and is not exported), so it is shown and not edited.';
  if (typeof file.content !== 'string') return `This file is kept as bytes (${classifyAsset(path).mime}), not text, so it is shown and not edited.`;
  return null;
}

/** Whether a run is working now: nothing is saved by hand until it stops. */
export function runIsWorking(): boolean {
  return useAIStore.getState().agentState === 'building';
}

/** What the box of `path` holds now: the first change begins a draft of the file as it is. */
export function typeInFile(path: string, typed: string): void {
  const file = useVFSStore.getState().files.get(path);
  const text = typeof file?.content === 'string' ? file.content : '';
  useEditStore.getState().change(path, typed, { version: file?.version ?? 0, text });
}

/** What became of a draft's file since the typing began: written by something else, or taken out of the project. */
export function draftConflict(draft: HandDraft, file: Pick<VFSFile, 'version' | 'content'> | undefined): 'changed' | 'gone' | null {
  if (!file) return 'gone';
  return file.version !== draft.baseVersion || file.content !== draft.baseText ? 'changed' : null;
}

export type HandSave =
  | { ok: true; changed: boolean }
  /** A run is working. */
  | { ok: false; kind: 'running'; message: string }
  /** The file is not the one the draft was made from. */
  | { ok: false; kind: 'changed'; message: string }
  /** The file has been deleted since. */
  | { ok: false; kind: 'gone'; message: string }
  /** A JSON file would be saved as something that is not JSON. */
  | { ok: false; kind: 'not-json'; message: string };

/** Files whose whole content has to be JSON for the app to open or its data to load. */
const JSON_FILE = /\.(json|xdb)$/i;

/** Why `text` is not what a JSON file can hold, or null when it parses. */
function jsonProblem(text: string): string | null {
  try {
    JSON.parse(text);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/** What happened to a draft's file, for the person whose draft it is. */
export function conflictWords(path: string, conflict: 'changed' | 'gone'): string {
  return conflict === 'gone'
    ? `${path} was taken out of the project after you began typing in it. What you typed is still here: put the file back with it, or discard it.`
    : `${path} was changed after you began typing in it, by the AI, by an undo in History or in another tab. Nothing was written over, and what you typed is not saved. Copy what you want to keep, then load the file as it is now.`;
}

/**
 * Save the draft of `path`. Nothing is written unless every rule holds: no run
 * is working, the file is still the one the draft began from, and a JSON file
 * is still JSON (or `evenIfNotJson`, which is the person having been told and
 * choosing to). With no draft there is nothing to save, and no empty unit is
 * left in the history.
 */
export function saveHandEdit(path: string, options: { evenIfNotJson?: boolean } = {}): HandSave {
  const draft = useEditStore.getState().drafts.get(path);
  if (!draft) return { ok: true, changed: false };
  if (runIsWorking()) {
    return { ok: false, kind: 'running', message: 'The AI is working, and may be reading this file. Save when it stops. What you typed is kept until then.' };
  }
  const conflict = draftConflict(draft, useVFSStore.getState().files.get(path));
  if (conflict) return { ok: false, kind: conflict, message: conflictWords(path, conflict) };
  if (JSON_FILE.test(path) && !options.evenIfNotJson) {
    const problem = jsonProblem(draft.text);
    if (problem) {
      return {
        ok: false,
        kind: 'not-json',
        message: `${path} would no longer be JSON (${problem}).${path === 'manifest.json' ? ' The app cannot be opened, run or downloaded until its manifest is.' : ''} Keep editing to fix it, or save it as it is.`,
      };
    }
  }
  write(draft, `Edited ${path}`);
  return { ok: true, changed: true };
}

/** Save every draft there is, stopping at the first that cannot be. */
export function saveHandEdits(): HandSave {
  let changed = false;
  for (const path of unsavedFiles()) {
    const saved = saveHandEdit(path);
    if (!saved.ok) return saved;
    changed ||= saved.changed;
  }
  return { ok: true, changed };
}

/** Put a file that has gone from the project back, with what was typed in it. Refused while a run is working, as a save is. */
export function putBackHandEdit(path: string): boolean {
  const draft = useEditStore.getState().drafts.get(path);
  if (!draft || runIsWorking() || useVFSStore.getState().files.has(path)) return false;
  write(draft, `Put back ${path}`);
  return true;
}

function write(draft: HandDraft, line: string): void {
  const { path, text } = draft;
  const vfs = useVFSStore.getState();
  if (vfs.files.has(path)) vfs.updateFile(path, text, 'user');
  else vfs.createFile(path, text, 'user');
  const ws = useWorkspaceStore.getState();
  ws.setDirty(true);
  ws.addConsoleOutput(`[You] ${line}`);
  useEditStore.getState().close(path);
}

/** Let go of what was typed in `path`: the editor shows the file as it is now. */
export function discardHandEdit(path: string): void {
  useEditStore.getState().close(path);
}

/** "a.js", "a.js and b.css", or "a.js, b.css and 2 more". */
export function listFiles(paths: readonly string[]): string {
  if (paths.length <= 2) return paths.join(' and ');
  if (paths.length === 3) return `${paths[0]}, ${paths[1]} and ${paths[2]}`;
  return `${paths[0]}, ${paths[1]} and ${paths.length - 2} more files`;
}

/** What a download, a run or an upload leaves out, for the line that says it is done. Empty when it has everything. */
export function unsavedNote(): string {
  const paths = unsavedFiles();
  if (paths.length === 0) return '';
  return paths.length === 1
    ? `${paths[0]} has changes you have not saved, so they are not in it.`
    : `${listFiles(paths)} have changes you have not saved, so they are not in it.`;
}

/**
 * Ask before something takes the drafts away: another project, an import, the
 * way to the home page or to the Builder. (Another file and the preview take
 * nothing away.) True when there is nothing to lose or the person agrees to
 * lose it, and then the drafts are discarded; false when they would rather
 * stay, and the caller does nothing.
 */
export function confirmLeaveDraft(): boolean {
  const paths = unsavedFiles();
  if (paths.length === 0) return true;
  const said = paths.length === 1
    ? `${paths[0]} has changes you have not saved.\n\nLeave it and discard them? Press Cancel to go back and save.`
    : `${listFiles(paths)} have changes you have not saved.\n\nLeave them and discard the changes? Press Cancel to go back and save.`;
  if (!window.confirm(said)) return false;
  useEditStore.getState().closeAll();
  return true;
}
