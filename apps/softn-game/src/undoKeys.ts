import { useEffect, useLayoutEffect, useRef } from 'react';

interface Key { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }
export function undoKey({ key, ctrlKey, metaKey, altKey, shiftKey }: Key) {
  if (!ctrlKey && !metaKey || altKey) return;
  const letter = key.toLowerCase();
  return letter === 'y' || letter === 'z' && shiftKey ? 'redo' : letter === 'z' ? 'undo' : undefined;
}

const noText = ['range', 'checkbox', 'radio', 'color', 'file', 'button', 'submit', 'reset'];
/** What is typed in a field that holds text. Undefined for sliders, lists and everything else. */
function typedIn(field: EventTarget | null) {
  if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement && !noText.includes(field.type)) return field.value;
}

/**
 * Ctrl+Z and Ctrl+Y for a document with a history of its own, wherever the keyboard is.
 *
 * What a text field hands on while it is typed in is in that history already, and the
 * browser's own undo would come back as one more edit. The browser only undoes typing the
 * document does not have yet: a search, half a number, a name before Enter.
 *
 * Returns whether the key was one of the two.
 */
export function useUndoKeys(document_: unknown, undo: () => void, redo: () => void) {
  const known = useRef<{ field: Element | null; text?: string }>({ field: null });
  function settle() {
    const field = document.activeElement;
    known.current = { field, text: typedIn(field) };
  }
  useLayoutEffect(settle, [document_]);
  useEffect(() => {
    document.addEventListener('focusin', settle);
    return () => document.removeEventListener('focusin', settle);
  }, []);
  return (e: Key & { target: EventTarget | null; preventDefault(): void }) => {
    const key = undoKey(e);
    if (!key) return false;
    const text = typedIn(e.target);
    if (text !== undefined && e.target === known.current.field && text !== known.current.text) return true;
    e.preventDefault();
    // A field shows what was typed into it until it is left.
    const field = text === undefined ? undefined : e.target as HTMLElement;
    field?.blur();
    (key === 'undo' ? undo : redo)();
    field?.focus({ preventScroll: true });
    return true;
  };
}

/** The same for a dialog that edits a draft. The editor behind it leaves the keys alone meanwhile. */
export function useDialogUndo(draft: unknown, undo: () => void, redo: () => void) {
  const keys = useUndoKeys(draft, undo, redo);
  useEffect(() => {
    document.addEventListener('keydown', keys);
    return () => document.removeEventListener('keydown', keys);
  });
}
