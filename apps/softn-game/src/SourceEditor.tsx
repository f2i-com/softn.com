import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { tokenize, type CodeLanguage } from '@softn/components/highlight';
import { maxScriptText } from '@softn/game';

/** The text by its lines, each as its coloured parts. */
function colored(text: string, language: CodeLanguage) {
  const lines: { kind: string; text: string }[][] = [[]];
  for (const { kind, text: part } of tokenize(text, language)) part.split('\n').forEach((piece, i) => {
    if (i) lines.push([]);
    if (piece) lines[lines.length - 1].push({ kind, text: piece });
  });
  return lines;
}
/** So many lines are drawn at a time: a script of some thousand lines would be tens of thousands of elements. */
const step = 40;

export function SourceEditor({ label, value, language, onChange, maxLength = maxScriptText, readOnly, mark }: {
  label: string; value: string; language: 'js' | 'ts' | CodeLanguage; onChange: (text: string) => void; maxLength?: number; readOnly?: boolean;
  /** Show this line, counted from 1. */
  mark?: number;
}) {
  const numbers = useRef<HTMLPreElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const highlight = useRef<HTMLPreElement>(null);
  const [seen, see] = useState(0);
  const marked = useRef<HTMLDivElement>(null);
  // A very large import stays without colours: they are found anew with every letter typed.
  const lines = useMemo(() => value.length > 300000 ? null : colored(value, language === 'js' ? 'javascript' : language === 'ts' ? 'typescript' : language), [value, language]);
  const first = Math.max(0, Math.min(seen, Math.floor((lines?.length ?? 0) / step)) - 1) * step;
  const source = useMemo(() => lines?.slice(first, first + step * 6).map((parts, index) => <div key={index}>
    {parts.map(({ kind, text }, i) => kind === 'plain' ? text : <span key={i} className={'syntax-' + kind}>{text}</span>)}{'\n'}</div>), [lines, first]);
  function sync() {
    const field = input.current!;
    numbers.current!.scrollTop = field.scrollTop;
    if (highlight.current) {
      const height = parseFloat(getComputedStyle(field).lineHeight);
      highlight.current.style.transform = `translate(${-field.scrollLeft}px, ${first * height - field.scrollTop}px)`;
      see(Math.floor(field.scrollTop / height / step));
    }
    if (marked.current) {
      const { lineHeight, paddingTop } = getComputedStyle(field);
      marked.current.style.transform = `translateY(${parseFloat(paddingTop) + (mark! - 1) * parseFloat(lineHeight) - field.scrollTop}px)`;
    }
  }
  const known = useRef(value);
  useLayoutEffect(() => {
    const field = input.current!, before = known.current;
    known.current = value;
    // Typing has told already. An undo has not, and the caret would go to the end of the text.
    if (before === value || document.activeElement !== field) return;
    let same = 0;
    while (same < before.length && same < value.length && before[before.length - 1 - same] === value[value.length - 1 - same]) same++;
    const caret = value.length - same;
    field.setSelectionRange(caret, caret);
    const { lineHeight, paddingTop } = getComputedStyle(field), height = parseFloat(lineHeight);
    const top = (parseFloat(paddingTop) || 0) + (value.slice(0, caret).split('\n').length - 1) * height;
    if (top < field.scrollTop || top + height > field.scrollTop + field.clientHeight) field.scrollTop = Math.max(0, top - field.clientHeight / 3);
  }, [value]);
  useLayoutEffect(() => {
    if (mark === undefined) return;
    const field = input.current!, lines = field.value.split('\n');
    const start = lines.slice(0, mark - 1).reduce((sum, line) => sum + line.length + 1, 0);
    field.focus({ preventScroll: true });
    field.setSelectionRange(start, start);
    field.scrollLeft = 0;
    field.scrollTop = Math.max(0, (mark - 1) * parseFloat(getComputedStyle(field).lineHeight) - field.clientHeight / 3);
  }, [mark]);
  // After the line above has been scrolled to.
  useLayoutEffect(sync, [source, first, value, mark]);
  return <div className="editor">
    <pre ref={numbers} aria-hidden="true">{value.split('\n').map((_, i) => i + 1).join('\n')}</pre>
    <div className="source-field">
      {mark !== undefined && <div className="marked-line" ref={marked}/>}
      {source && <pre className="source-colors" ref={highlight} aria-hidden="true">{source}</pre>}
      <textarea spellCheck={false} autoCapitalize="off" autoCorrect="off" aria-label={label} value={value}
        ref={input} maxLength={maxLength} readOnly={readOnly} wrap="off" onScroll={sync} onChange={e => { known.current = e.currentTarget.value; onChange(e.currentTarget.value); }}/>
    </div>
  </div>;
}
