import { useLayoutEffect, useMemo, useRef } from 'react';
import { tokenize } from '@softn/components/highlight';

export function SourceEditor({ label, value, language, onChange, maxLength = 100000 }: {
  label: string; value: string; language: 'js' | 'ts' | 'sql'; onChange: (text: string) => void; maxLength?: number;
}) {
  const numbers = useRef<HTMLPreElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const highlight = useRef<HTMLPreElement>(null);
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
  }
  useLayoutEffect(sync, [source, value]);
  return <div className="editor">
    <pre ref={numbers} aria-hidden="true">{value.split('\n').map((_, i) => i + 1).join('\n')}</pre>
    <div className="source-field">
      {source && <pre className="source-colors" ref={highlight} aria-hidden="true">{source}{'\n'}</pre>}
      <textarea spellCheck={false} autoCapitalize="off" autoCorrect="off" aria-label={label} value={value}
        ref={input} maxLength={maxLength} wrap="off" onScroll={sync} onChange={e => onChange(e.currentTarget.value)}/>
    </div>
  </div>;
}
