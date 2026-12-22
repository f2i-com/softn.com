/**
 * What the person types while the app is still answering the key before.
 *
 * In a browser a key waits until the page's script is done with the one before it. Here the
 * script runs beside the page: the next letter goes into the field as it is, and then the
 * answer to the first arrives, a field drawn again or a value set, made without that letter.
 * An app that takes 60 ms to draw itself lost one letter in ten of a person typing at an
 * ordinary pace. So what is typed is kept until the app has answered it, and typed again,
 * where the app left the caret, into the field the answer leaves the person in.
 *
 * Only plain typing at the caret (letters in, letters before it out) in a field with a caret
 * the page may move. Anything else is left as the answer has it, as before.
 */
type Field = HTMLInputElement | HTMLTextAreaElement;

/** One change: how much was taken away before the caret, and what was put in. `sent`: the event that told the app of it. */
interface Typed {
  gone: number;
  text: string;
  sent?: unknown;
}

interface Look {
  field: Field;
  value: string;
  start: number;
  end: number;
}

/** More than this unanswered is no person at a keyboard, or an app that listens to none of it. */
const MOST = 200;

function look(el: unknown): Look | null {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return null;
  const { value, selectionStart: start, selectionEnd: end } = el;
  return start === null || end === null ? null : { field: el, value, start, end };
}

/** What turned the one into the other, where it is plain typing. */
function change(before: Look, after: Look): Typed | null {
  const at = after.start;
  const kept = Math.min(at, before.start);
  if (after.end !== at || after.value.slice(at) !== before.value.slice(before.end) || after.value.slice(0, kept) !== before.value.slice(0, kept)) return null;
  if (at < before.start) return before.start === before.end ? { gone: before.start - at, text: '' } : null;
  // Typed over what was selected: the first letter takes it away, and is not typed again elsewhere.
  if (before.start !== before.end) return null;
  return { gone: 0, text: after.value.slice(before.start, at) };
}

export class TypedAhead {
  private field: Field | null = null;
  private typed: Typed[] = [];
  /** The field before the change the browser is about to make. */
  private before: Look | null = null;
  /** The field as an answer of the app's began to be drawn. */
  private drawnOver: Look | null = null;
  private readonly stop: () => void;

  /** `originOf`: the element of the app's an event happened on, inside whatever shadow tree. */
  constructor(root: HTMLElement, originOf: (e: Event) => Element | null) {
    const before = (e: Event): void => {
      this.before = look(originOf(e));
    };
    const after = (e: Event): void => {
      const was = this.before;
      this.before = null;
      const now = look(originOf(e));
      const typed = was && now && was.field === now.field && !(e as InputEvent).isComposing ? change(was, now) : null;
      if (!typed || this.typed.length >= MOST) return this.forget();
      if (now!.field !== this.field) this.forget();
      this.field = now!.field;
      this.typed.push(typed);
    };
    root.addEventListener('beforeinput', before, true);
    root.addEventListener('input', after, true);
    this.stop = () => {
      root.removeEventListener('beforeinput', before, true);
      root.removeEventListener('input', after, true);
      this.forget();
    };
  }

  /** Whether an event on this element tells the app of something typed it has not been told of. */
  untold(el: Element | null): boolean {
    return el === this.field && this.typed.some((typed) => typed.sent === undefined);
  }

  /** The app is told of all typed so far by the event `sent` stands for, and later has answered it. */
  told(sent: unknown): void {
    for (const typed of this.typed) typed.sent ??= sent;
  }
  answered(sent: unknown): void {
    this.typed = this.typed.filter((typed) => typed.sent !== sent);
  }

  /** An answer of the app's is about to be drawn, and is. */
  drawing(): void {
    this.drawnOver = this.typed.length > 0 ? look(this.field) : null;
  }
  /** `sent`: the event it answers, if any. `focused`: the element of the app's that has the focus now. */
  drawn(sent: unknown, focused: Element | null): void {
    const was = this.drawnOver;
    this.drawnOver = null;
    const ahead = was ? this.typed.filter((typed) => sent === undefined || typed.sent !== sent) : [];
    if (!was || ahead.length === 0) return;
    const same = was.field === focused;
    if (!same) {
      // Moved on while it is still there: whose the letters are is not known.
      if (was.field.isConnected) return;
      this.forget();
    }
    const now = look(focused);
    if (!now) return;
    if (same && now.value === was.value) {
      // As typed: only the caret was put where it was before the last letters.
      if (now.start === now.end && now.start !== was.start) now.field.setSelectionRange(was.start, was.end);
      return;
    }
    for (const { gone, text } of ahead) {
      const { selectionStart, selectionEnd, value, maxLength } = now.field;
      const start = Math.max(0, (selectionStart ?? 0) - gone);
      const end = selectionEnd ?? start;
      const room = maxLength < 0 ? text.length : Math.max(0, maxLength - value.length + end - start);
      now.field.setRangeText(text.slice(0, room), start, end, 'end');
    }
    // The events of the field that is gone went to nothing: the app is told by the new one's own.
    if (same || now.field.value === now.value) return;
    this.before = now;
    const data = ahead.map((typed) => typed.text).join('') || null;
    now.field.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, data, inputType: data === null ? 'deleteContentBackward' : 'insertText' }));
  }

  /** What was typed is as the app has it, or nobody knows: none of it is typed again. */
  forget(): void {
    this.field = null;
    this.typed = [];
  }

  dispose(): void {
    this.stop();
  }
}
