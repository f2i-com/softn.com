import { validateProject, type GameProject } from '@softn/game';
import { draftFiles } from './fileStore';
import { dropBakedNavigation } from './restore';

/** Only the editor controls this identity. Opening another file, even a same-named
 * copy, must never hand it a previous game's test database or browser storage. */
export interface Snapshot { project: GameProject; previewId: string }

export function snapshot(project: GameProject): Snapshot {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const previewId = Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
  return { project, previewId };
}

/** What the browser store held when this tab last read or wrote it. */
export interface StoredDraft { text: string | null; revision: number; current?: Snapshot }

/** Drafts from earlier releases have no revision. The first ones are a bare project. */
export function parseDraft(text: string): Required<StoredDraft> {
  const data = JSON.parse(text);
  if (data?.project && typeof data.previewId === 'string' && /^[0-9a-f]{32}$/.test(data.previewId)) {
    return { text, revision: Number.isSafeInteger(data.revision) ? data.revision : 0,
      current: { project: dropBakedNavigation(validateProject(draftFiles(data.project))), previewId: data.previewId } };
  }
  return { text, revision: 0, current: snapshot(dropBakedNavigation(validateProject(draftFiles(data)))) };
}

/** A draft this editor could not open, under the key that now holds its text. */
export interface UnreadableDraft { key: string; reason: string }

function reason(text: string) {
  try { parseDraft(text); return ''; }
  catch (e) { return e instanceof Error ? e.message : String(e); }
}

/** Move the text away from the key that autosave writes. Returns the key that
 * holds it, which is still the original one if the store has no room at all. */
function keepUnreadable(key: string, text: string) {
  let backup = key + '.unreadable';
  for (let i = 2; localStorage.getItem(backup) !== null; i++) {
    if (localStorage.getItem(backup) === text) return backup;
    backup = key + '.unreadable.' + i;
  }
  try {
    localStorage.setItem(backup, text);
    return backup;
  } catch { /* A large draft may only fit once. */ }
  localStorage.removeItem(key);
  try {
    localStorage.setItem(backup, text);
    return backup;
  } catch {
    localStorage.setItem(key, text);
    return key;
  }
}

/** Open the draft in this browser, and list every one that could not be opened. */
export function openDraft(key: string): { stored: StoredDraft; unreadable: UnreadableDraft[] } {
  const stored: StoredDraft = { text: null, revision: 0 };
  const unreadable: UnreadableDraft[] = [];
  try {
    const text = localStorage.getItem(key);
    if (text) {
      try { return { stored: parseDraft(text), unreadable: listUnreadable(key) }; }
      catch (e) {
        if (keepUnreadable(key, text) === key) unreadable.push({ key, reason: e instanceof Error ? e.message : String(e) });
        // What is left there is this draft, not a newer one from another tab.
        stored.text = localStorage.getItem(key);
      }
    }
    unreadable.push(...listUnreadable(key));
  } catch { /* An unavailable browser store must not prevent starting. */ }
  return { stored, unreadable };
}

function listUnreadable(key: string) {
  const prefix = key + '.unreadable';
  return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
    .filter(name => name === prefix || name.startsWith(prefix + '.')).sort()
    .map(name => ({ key: name, reason: reason(localStorage.getItem(name)!) }));
}

/** The project inside, if the text has one, so a release that can read it opens the file. */
export function unreadableFile(key: string): { name: string; content: string } | undefined {
  const text = localStorage.getItem(key);
  if (text === null) return;
  try {
    const data = JSON.parse(text);
    const project = data.project ?? data;
    if (typeof project.name === 'string' && project.name) {
      return { name: project.name + '.game.json', content: JSON.stringify(project) };
    }
  } catch { /* Not JSON. Hand over the text as it is. */ }
  return { name: 'Game Studio draft.txt', content: text };
}
