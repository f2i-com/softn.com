import { useLayoutEffect, useMemo, useRef } from 'react';
import { tokenize } from '@softn/components/highlight';

export function SourceEditor({ label, value, language, onChange, maxLength = 100000, mark }: {
  label: string; value: string; language: 'js' | 'ts' | 'sql'; onChange: (text: string) => void; maxLength?: number;
  /** Show this line, counted from 1. */
  mark?: number;
}) {
  const numbers = useRef<HTMLPreElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const highlight = useRef<HTMLPreElement>(null);
  const marked = useRef<HTMLDivElement>(null);
  const source = useMemo(() => {
    // Very large imports remain editable without building a giant token tree.
    if (value.length > 40000) return null;
    const tokens = tokenize(value, language === 'js' ? 'javascript' : language === 'ts' ? 'typescript' : 'sql');
    if (tokens.length > 8000) return null;
    return tokens.map(({ kind, text }, index) =>
      kind === 'plain' ? text : <span key={index} className={'syntax-' + kind}>{text}</span>);
  }, [value, language]);
  function sync() {
    const field = input.current!;
    numbers.current!.scrollTop = field.scrollTop;
    if (highlight.current) {
      highlight.current.scrollTop = field.scrollTop;
      highlight.current.scrollLeft = field.scrollLeft;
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
  useLayoutEffect(sync, [source, value, mark]);
  return <div className="editor">
    <pre ref={numbers} aria-hidden="true">{value.split('\n').map((_, i) => i + 1).join('\n')}</pre>
    <div className="source-field">
      {mark !== undefined && <div className="marked-line" ref={marked}/>}
      {source && <pre className="source-colors" ref={highlight} aria-hidden="true">{source}{'\n'}</pre>}
      <textarea spellCheck={false} autoCapitalize="off" autoCorrect="off" aria-label={label} value={value}
        ref={input} maxLength={maxLength} wrap="off" onScroll={sync} onChange={e => { known.current = e.currentTarget.value; onChange(e.currentTarget.value); }}/>
    </div>
  </div>;
}
