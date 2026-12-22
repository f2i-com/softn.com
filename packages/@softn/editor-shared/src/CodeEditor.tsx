/**
 * The code editor of Agent and Builder: a real `<textarea>` whose own glyphs
 * are transparent, laid over the same text drawn in colour, with line numbers
 * beside it. The browser keeps doing what a text field does (the caret, the
 * selection, input methods, Undo, screen readers), and the colours are paint.
 *
 * It is the editor apps have (@softn/components' CodeEditor), made for long
 * files. That one draws every line of the text and lays them all out again on
 * each key, which in a file of 3,000 lines was some 40 ms a key. This one draws
 * the lines that are on the screen and a few above and below, and on a key
 * colours only the lines the key changed (codeColours.ts).
 *
 * The two layers must agree to the pixel, or the caret drifts from the words:
 * both have the same text style, no line wraps, the text field is as large as
 * its text and never scrolls by itself, and the drawn lines are placed by the
 * height a line really came out at, which at some zoom levels is not the one
 * the style asks for.
 *
 * Where colouring would still be felt, on a slow machine or in a very large
 * file, the text field is shown alone, as an ordinary box: `onPlain` says so.
 */

import React, { useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CodeLanguage, Token } from '@softn/components/highlight';
import { canColour, CodeColours, sameTokens } from './codeColours';
import './codeEditor.css';

export interface CodeEditorHandle {
  focus(): void;
}

export interface CodeEditorProps {
  value: string;
  onChange?: (value: string) => void;
  language?: CodeLanguage;
  readOnly?: boolean;
  /** The text field's accessible name. */
  label: string;
  /** Elements that describe the field, beside its own note on Tab. */
  describedBy?: string;
  className?: string;
  style?: React.CSSProperties;
  /** Told when the text is shown without colours or line numbers, and when it is not. */
  onPlain?: (plain: boolean) => void;
}

/** Lines drawn past each edge of what is on the screen, so that scrolling does not reach the end of them. */
const AROUND = 40;
/** The drawn lines move in steps of this many, so that most scrolling draws nothing. */
const STEP = 20;
/** Lines drawn where the screen's height is not known (before the first layout, and in tests). */
const UNMEASURED = 200;
/** A pause in typing this long (ms) is when the whole text is read again. */
const PAUSE = 80;
/** Colouring that takes more than this (ms) on a key is felt as slow typing. */
const KEY_LIMIT = 8;
/** Keys the time is judged over: one slow key is the browser doing something else. */
const KEYS_JUDGED = 7;
const INDENT = '  ';

const now = (): number => performance.now();

const Line = React.memo(
  function Line({ tokens }: { tokens: readonly Token[] }) {
    return (
      <div className="softn-editor-line">
        {tokens.length === 0 ? '\n' : tokens.map((token, index) => (token.kind === 'plain'
          ? <React.Fragment key={index}>{token.text}</React.Fragment>
          : <span key={index} className={`softn-code-${token.kind}`}>{token.text}</span>))}
      </div>
    );
  },
  (before, after) => sameTokens(before.tokens, after.tokens),
);

interface Edit {
  /** What is replaced, in the text as it is. */
  from: number;
  to: number;
  insert: string;
  /** The selection afterwards. */
  start: number;
  end: number;
}

/** Indent every line the selection touches, or take an indent from them. */
function indentLines(text: string, start: number, end: number, outdent: boolean): Edit | null {
  const from = text.lastIndexOf('\n', start - 1) + 1;
  // A selection that ends at the start of a line does not include that line.
  const last = end > start && text[end - 1] === '\n' ? end - 1 : end;
  const stop = text.indexOf('\n', last);
  const to = stop < 0 ? text.length : stop;
  let first = 0;
  let total = 0;
  const lines = text.slice(from, to).split('\n').map((line, index) => {
    const remove = !outdent ? 0 : line.startsWith('\t') ? 1 : Math.min(INDENT.length, /^ */.exec(line)![0].length);
    const by = outdent ? -remove : INDENT.length;
    if (index === 0) first = by;
    total += by;
    return outdent ? line.slice(remove) : INDENT + line;
  });
  if (total === 0) return null;
  return { from, to, insert: lines.join('\n'), start: Math.max(from, start + first), end: Math.max(from, end + total) };
}

export const CodeEditor = React.forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor(
  { value, onChange, language = 'plain', readOnly = false, label, describedBy, className, style, onPlain },
  ref,
) {
  const started = now();
  // A text field hands its text back with \n alone. Given \r\n, React would find the field
  // different on every redraw and write it again, which takes the browser's Undo away.
  const text = useMemo(() => (value.includes('\r') ? value.replace(/\r\n?/g, '\n') : value), [value]);
  const lines = useMemo(() => text.split('\n'), [text]);
  const longest = useMemo(() => lines.reduce((most, line) => Math.max(most, line.length), 0), [lines]);

  const [slow, setSlow] = useState(false);
  const plain = useMemo(() => !canColour(lines, text.length), [lines, text]) || slow;
  const colouring = useRef<CodeColours | null>(null);
  colouring.current ??= new CodeColours();
  // Counts whole readings made in a pause, which change the colours of a text that did not change.
  const [reading, setReading] = useState(0);
  const colours = useMemo(
    () => (plain ? null : colouring.current!.of(lines, language)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `reading` is what a pause changes
    [plain, lines, language, reading],
  );

  const field = useRef<HTMLTextAreaElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const hint = useId();
  /** The height a line came out at, and how wide the text was found to be when its longest line had so many letters. */
  const [lineHeight, setLineHeight] = useState(20);
  const [wide, setWide] = useState({ letters: 0, pixels: 0 });
  const [view, setView] = useState({ from: 0, to: UNMEASURED });

  useImperativeHandle(ref, () => ({ focus: () => field.current?.focus({ preventScroll: true }) }), []);

  // ── What is on the screen ───────────────────────────────────────────────

  const look = useCallback(() => {
    const box = scroller.current;
    if (!box) return;
    const top = Math.floor(box.scrollTop / lineHeight);
    const shown = box.clientHeight > 0 ? Math.ceil(box.clientHeight / lineHeight) : UNMEASURED;
    const from = Math.max(0, Math.floor((top - AROUND) / STEP) * STEP);
    const to = Math.ceil((top + shown + AROUND) / STEP) * STEP;
    setView((was) => (was.from === from && was.to === to ? was : { from, to }));
  }, [lineHeight]);

  const measure = useCallback(() => {
    const drawn = layer.current;
    const area = field.current;
    if (!drawn || !area) return;
    const height = drawn.getBoundingClientRect().height / Math.max(1, drawn.childElementCount);
    if (height > 0) setLineHeight((was) => (Math.abs(was - height) < 0.001 ? was : height));
    // The width is reckoned from the longest line's letters. Tabs, and letters wider than one
    // place, make it wider than that: the field says so by having more text than room.
    if (area.scrollWidth > area.clientWidth + 1) setWide({ letters: longest, pixels: area.scrollWidth });
  }, [longest]);

  useLayoutEffect(look, [look, plain]);

  useEffect(() => {
    if (plain || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      measure();
      look();
    });
    if (scroller.current) observer.observe(scroller.current);
    if (layer.current) observer.observe(layer.current);
    return () => observer.disconnect();
  }, [look, measure, plain]);

  // ── Whether colouring keeps up ──────────────────────────────────────────

  const typed = useRef(false);
  const costs = useRef<number[]>([]);
  useLayoutEffect(() => {
    // Counted from the start of this draw to here: the reading and the drawing of the colours,
    // without the layout, which a plain field has too.
    const cost = now() - started;
    if (typed.current && !plain) {
      typed.current = false;
      costs.current = [...costs.current.slice(1 - KEYS_JUDGED), cost];
      const middle = [...costs.current].sort((a, b) => a - b)[KEYS_JUDGED >> 1];
      if (costs.current.length === KEYS_JUDGED && middle > KEY_LIMIT) setSlow(true);
    }
    if (!plain) measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each text
  }, [text, plain]);

  useEffect(() => {
    if (plain || !colouring.current!.behind) return;
    const timer = setTimeout(() => {
      colouring.current!.settle();
      if (colouring.current!.tooSlow) setSlow(true);
      else setReading((count) => count + 1);
    }, PAUSE);
    return () => clearTimeout(timer);
  }, [lines, plain]);

  // Going over to the plain field, which scrolls by itself, keeps the place.
  const top = useRef(0);
  const wasPlain = useRef(plain);
  useLayoutEffect(() => {
    if (wasPlain.current !== plain) {
      const box = plain ? field.current : scroller.current;
      if (box) box.scrollTop = top.current;
      wasPlain.current = plain;
    }
    onPlain?.(plain);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- told when it changes, not when the listener does
  }, [plain]);

  // ── Keys ────────────────────────────────────────────────────────────────

  /** Escape hands Tab back to the browser, so that the field can be left from the keyboard. */
  const released = useRef(false);
  /** The field was reached with Tab, which is known until it is left: whoever did that is told how to leave, until they type. */
  const [byTab, setByTab] = useState<false | 'new' | 'typing'>(false);
  const pressed = useRef(false);
  /** Where the caret goes once an edit the browser could not make itself has been drawn. */
  const pending = useRef<{ text: string; start: number; end: number } | null>(null);
  useLayoutEffect(() => {
    const at = pending.current;
    if (!at || field.current?.value !== at.text) return;
    field.current.setSelectionRange(at.start, at.end);
    pending.current = null;
  });

  const change = (next: string) => {
    typed.current = true;
    setByTab((was) => was && 'typing');
    onChange?.(next);
  };

  /** An edit made by a key, through the browser's own editing where it can be, so that Undo takes it back. */
  const apply = (area: HTMLTextAreaElement, edit: Edit) => {
    const next = area.value.slice(0, edit.from) + edit.insert + area.value.slice(edit.to);
    area.setSelectionRange(edit.from, edit.to);
    if (typeof document.execCommand === 'function' && document.execCommand('insertText', false, edit.insert) && area.value === next) {
      area.setSelectionRange(edit.start, edit.end);
      return;
    }
    pending.current = { text: next, start: edit.start, end: edit.end };
    change(next);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    pressed.current = true;
    // A key an input method is using is not the editor's.
    const composing = event.nativeEvent.isComposing || event.keyCode === 229;
    if (event.key === 'Escape' && !composing) {
      // The first Escape is the editor's, a second goes on to a dialog around it.
      if (!released.current) event.preventDefault();
      released.current = true;
      return;
    }
    if (event.key === 'Shift') return;
    const leaving = released.current;
    released.current = false;
    if (readOnly || composing || event.ctrlKey || event.altKey || event.metaKey) return;
    const area = event.currentTarget;
    const { selectionStart: start, selectionEnd: end, value: current } = area;
    if (event.key === 'Tab' && !leaving) {
      event.preventDefault();
      if (event.shiftKey || current.slice(start, end).includes('\n')) {
        const edit = indentLines(current, start, end, event.shiftKey);
        if (edit) apply(area, edit);
      } else {
        apply(area, { from: start, to: end, insert: INDENT, start: start + INDENT.length, end: start + INDENT.length });
      }
    } else if (event.key === 'Enter' && !event.shiftKey) {
      // The next line starts where this one does.
      const leading = /^[ \t]*/.exec(current.slice(current.lastIndexOf('\n', start - 1) + 1, start))![0];
      if (!leading) return;
      event.preventDefault();
      const caret = start + 1 + leading.length;
      apply(area, { from: start, to: end, insert: `\n${leading}`, start: caret, end: caret });
    }
  };

  const from = Math.min(view.from, Math.max(0, lines.length - 1));
  const drawn = colours?.slice(from, view.to) ?? [];
  const digits = Math.max(2, String(lines.length).length);

  return (
    <div
      className={className ? `softn-editor ${className}` : 'softn-editor'}
      data-plain={plain || undefined}
      data-by-tab={byTab !== false || undefined}
      style={{ ...style, '--softn-editor-digits': digits } as React.CSSProperties}
    >
      <div ref={scroller} className="softn-editor-scroller" data-softn-code-scroller="" onScroll={(event) => {
        if (plain) return;
        top.current = event.currentTarget.scrollTop;
        look();
      }}>
        <div className="softn-editor-row">
          {!plain && (
            <div className="softn-editor-gutter" aria-hidden="true" data-softn-code-gutter="">
              <div className="softn-editor-numbers" style={{ top: from * lineHeight }}>
                {drawn.map((_, index) => from + index + 1).join('\n')}
              </div>
            </div>
          )}
          <div
            className="softn-editor-code"
            // One line more than there is, so that the field has room for a new last line before it is drawn.
            style={plain ? undefined : { height: `calc(${(lines.length + 1) * lineHeight}px + 2 * var(--softn-editor-pad))`, minWidth: longest >= wide.letters ? wide.pixels : 0, width: `calc(${longest + 8}ch + 2 * var(--softn-editor-pad))` }}
          >
            {!plain && (
              <div ref={layer} className="softn-editor-layer" aria-hidden="true" data-softn-code-highlight="" style={{ top: from * lineHeight }}>
                {drawn.map((tokens, index) => <Line key={from + index} tokens={tokens} />)}
              </div>
            )}
            <textarea
              ref={field}
              className="softn-editor-field"
              value={text}
              readOnly={readOnly}
              onChange={(event) => change(event.target.value)}
              onKeyDown={onKeyDown}
              // The key that brought the keyboard here went down somewhere else, and comes up here.
              onKeyUp={(event) => { if (event.key === 'Tab' && !pressed.current && !readOnly) setByTab('new'); }}
              onBlur={() => {
                released.current = false;
                pressed.current = false;
                setByTab(false);
              }}
              onScroll={(event) => { if (plain) top.current = event.currentTarget.scrollTop; }}
              aria-label={label}
              aria-describedby={[describedBy, readOnly ? null : hint].filter(Boolean).join(' ') || undefined}
              wrap="off"
              spellCheck={false}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              data-gramm="false"
            />
          </div>
        </div>
      </div>
      {!readOnly && (
        <span id={hint} className="softn-editor-hint" hidden={byTab !== 'new'}>Tab indents here. Press Escape, then Tab, to leave the editor.</span>
      )}
    </div>
  );
});
