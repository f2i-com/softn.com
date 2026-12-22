import { create } from 'zustand';

/**
 * What a person has typed into a file and not saved, and what the file was
 * when they began. The file's version and text at that moment are what a
 * save is checked against (lib/handEdit.ts): the agent, or this project open
 * in another tab, may write the file in between, and a save must never put
 * the draft over a write it was not made from.
 */
export interface HandDraft {
  path: string;
  text: string;
  /** The file's version when the typing began. */
  baseVersion: number;
  /** Its text then. */
  baseText: string;
}

/**
 * The drafts, one for each file that has been typed in and not saved.
 *
 * Every text file is open to be typed in, so a draft begins with the first
 * letter and ends when it is saved, let go of, or typed back to what the file
 * was: there is no draft with nothing in it. They are kept in a store, not in
 * the editor, so that they outlast it. Another file, the preview or a run
 * takes nothing away, and what would lose them can ask first.
 */
interface EditState {
  drafts: ReadonlyMap<string, HandDraft>;
  /** `typed` is what the box of `path` holds now; `file` is the file that was in it, for a draft that begins here. */
  change(path: string, typed: string, file: { version: number; text: string }): void;
  close(path: string): void;
  closeAll(): void;
}

function without(drafts: ReadonlyMap<string, HandDraft>, path: string): ReadonlyMap<string, HandDraft> {
  const rest = new Map(drafts);
  rest.delete(path);
  return rest;
}

export const useEditStore = create<EditState>((set) => ({
  drafts: new Map(),
  change: (path, typed, file) =>
    set((s) => {
      const draft = s.drafts.get(path) ?? { path, text: file.text, baseVersion: file.version, baseText: file.text };
      // A text box hands its text back with \n alone, whatever the file had: a save of one word
      // in a file written with \r\n wrote every line of it again with the other ending. The
      // draft is kept in the file's own, as the agent's edit_file keeps it (executeTool.ts).
      const text = inEndingsOf(draft.baseText, typed);
      if (text === draft.baseText) return s.drafts.has(path) ? { drafts: without(s.drafts, path) } : s;
      return draft.text === text ? s : { drafts: new Map(s.drafts).set(path, { ...draft, text }) };
    }),
  close: (path) => set((s) => (s.drafts.has(path) ? { drafts: without(s.drafts, path) } : s)),
  closeAll: () => set((s) => (s.drafts.size > 0 ? { drafts: new Map() } : s)),
}));

let endingsOf: { base: string; shown: string; crlf: boolean } | null = null;

/**
 * What was typed (with \n alone) in the endings of the file it was made from, `base`. What the
 * box showed of the file is the file, whatever its endings. Otherwise a file whose endings are
 * mixed is written with the one most of its lines have, so only its odd lines change: taken as
 * \r\n for any \r\n in it, a file of \n lines with one \r\n line pasted in was written again
 * whole, and a word typed and taken back again was a change to save. Worked out once for the
 * file being typed in, not on every key.
 */
function inEndingsOf(base: string, typed: string): string {
  if (endingsOf?.base !== base) {
    let crlf = 0;
    let lf = 0;
    for (let at = base.indexOf('\n'); at !== -1; at = base.indexOf('\n', at + 1)) {
      if (base.charCodeAt(at - 1) === 13) crlf++;
      else lf++;
    }
    endingsOf = { base, shown: asTyped(base), crlf: crlf > lf };
  }
  if (typed === endingsOf.shown) return base;
  return endingsOf.crlf ? typed.replace(/\r?\n/g, '\r\n') : typed;
}

/**
 * A draft's text as a text box holds it: with \n alone. Given the \r\n the draft keeps, React
 * would find the box different on every redraw and write it again, which takes the browser's
 * own Undo in it away.
 */
export function asTyped(text: string): string {
  return text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text;
}

/** Whether something was typed into a file and is not in it. */
export function hasUnsavedDraft(): boolean {
  return useEditStore.getState().drafts.size > 0;
}

/** The files with a draft, in the order they were begun. */
export function unsavedFiles(): string[] {
  return [...useEditStore.getState().drafts.keys()];
}

// Closing the tab or reloading the page would lose the drafts: the browser asks. Asked from
// here and not from the editor, which is not on the page whenever the canvas is not (a phone
// shows one panel at a time), while the drafts still are.
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', (event) => {
    if (!hasUnsavedDraft()) return;
    event.preventDefault();
    event.returnValue = '';
  });
}
