/**
 * CodeEditor - the Builder's code editor: the one it shares with Agent
 * (@softn/editor-shared/CodeEditor), which is loaded when a code panel opens.
 *
 * What is the Builder's own here is the name each panel gives the field, the
 * language a page's source is read as, and the panel's focus ring
 * (`.bl-code-editor` in builder.css).
 */

import { lazy, Suspense } from 'react';
import type { CodeEditorProps } from '@softn/editor-shared/CodeEditor';

const SharedCodeEditor = lazy(() => import('@softn/editor-shared/CodeEditor').then((m) => ({ default: m.CodeEditor })));

interface Props {
  value: string;
  onChange?: (value: string) => void;
  /** `xml`/`html` for a page's source; `javascript` or `python` for logic. */
  language?: string;
  readOnly?: boolean;
  path?: string;
  height?: string | number;
}

/** The highlighter's name for an editor language. A page's markup is read as HTML. */
export function highlightLanguage(language: string | undefined): NonNullable<CodeEditorProps['language']> {
  switch (language) {
    case 'xml':
    case 'html':
    case 'softn':
    case 'formlogic':
      return 'html';
    case 'javascript':
    case 'typescript':
    case 'python':
    case 'php':
    case 'rust':
    case 'shell':
    case 'sql':
    case 'markdown':
    case 'json':
    case 'css':
      return language;
    default:
      return 'plain';
  }
}

export function CodeEditor({ value, onChange, language = 'javascript', readOnly = false, path, height = '100%' }: Props) {
  const size = typeof height === 'number' ? `${height}px` : height;
  return (
    <Suspense fallback={<div className="bl-code-editor" role="status" aria-label="Opening the editor" style={{ height: size }} />}>
      <SharedCodeEditor
        className="bl-code-editor"
        value={value}
        onChange={onChange}
        language={highlightLanguage(language)}
        readOnly={readOnly}
        label={path ? `${readOnly ? '' : 'Edit '}${path}` : language === 'xml' || language === 'html' ? 'Page source' : 'Logic'}
        style={{ height: size }}
      />
    </Suspense>
  );
}
