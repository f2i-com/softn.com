/**
 * MarkdownEditor Component
 *
 * A markdown editor with live preview.
 */

import React, { useState, useCallback, useEffect, useMemo } from 'react';
import { isSafeUrl, markupUrlJudge, sanitizeRichText, useEgressConfig } from '@softn/core';

export interface MarkdownEditorProps {
  /** Current value */
  value?: string;
  /** Default value */
  defaultValue?: string;
  /** Placeholder text */
  placeholder?: string;
  /** Whether the editor is disabled */
  disabled?: boolean;
  /** Whether the editor is read-only */
  readOnly?: boolean;
  /** View mode: edit, preview, or split */
  viewMode?: 'edit' | 'preview' | 'split';
  /** Called when the user switches view mode */
  onViewModeChange?: (mode: 'edit' | 'preview' | 'split') => void;
  /** Accessible name for the text area (default "Markdown") */
  ariaLabel?: string;
  /** Show toolbar */
  showToolbar?: boolean;
  /** Minimum height */
  minHeight?: string;
  /** Maximum height */
  maxHeight?: string;
  /** Change handler */
  onChange?: (value: string) => void;
  /** Additional CSS class */
  className?: string;
  /** Inline styles */
  style?: React.CSSProperties;
}

/**
 * Make a markdown link target safe to sit inside a double-quoted attribute.
 *
 * The up-front HTML escape below handles `&`, `<` and `>` but not `"`, and the
 * link target is interpolated straight into `href="…"`. So a target of
 * `" onmouseover="…` closed the attribute and opened an event handler — the
 * rendered output goes through `dangerouslySetInnerHTML`, and preview content
 * routinely arrives from XDB or sync rather than from the person reading it.
 *
 * The scheme check is the same one the renderer applies to `.ui` markup:
 * relative targets are fine, `javascript:` is not.
 */
function safeLinkTarget(target: string): string {
  if (!isSafeUrl(target)) return '';
  return target.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * The text an editor is given. `value={note.body}` is null until the note
 * has loaded and for a note with no body, and `null.replace` threw in the
 * preview; a number is its digits. Nothing is the empty document.
 */
function asText(given: unknown): string {
  return typeof given === 'string' ? given : given === null || given === undefined ? '' : String(given);
}

/**
 * Make `next` of the field's `current` text with the browser's own editing:
 * the one stretch that differs is selected and typed over, so the change is
 * on the field's undo stack and raises `input` as typing does. False where
 * the browser will not (a hidden field, no `execCommand`).
 */
function typeOver(field: HTMLTextAreaElement, current: string, next: string): boolean {
  let from = 0;
  while (from < current.length && from < next.length && current[from] === next[from]) from++;
  let tail = 0;
  while (
    tail < current.length - from &&
    tail < next.length - from &&
    current[current.length - 1 - tail] === next[next.length - 1 - tail]
  ) {
    tail++;
  }
  field.focus();
  // `insertText` types where the focus is. A field that cannot take it (not
  // drawn in preview mode, inert) left it on another field, or a selection in
  // another editor, and the toolbar's text was typed in there.
  if ((field.getRootNode() as Document | ShadowRoot).activeElement !== field) return false;
  field.setSelectionRange(from, current.length - tail);
  try {
    return (
      typeof document.execCommand === 'function' &&
      document.execCommand('insertText', false, next.slice(from, next.length - tail)) &&
      field.value === next
    );
  } catch {
    return false;
  }
}

/** Bold, italic and struck-out text. An underscore inside a word is the word's: `my_file_name`. */
function emphasized(text: string): string {
  return text
    .replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/(^|[^\p{L}\p{N}_])___([^_]+)___(?![\p{L}\p{N}_])/gu, '$1<strong><em>$2</em></strong>')
    .replace(/(^|[^\p{L}\p{N}_])__([^_]+)__(?![\p{L}\p{N}_])/gu, '$1<strong>$2</strong>')
    .replace(/(^|[^\p{L}\p{N}_])_([^_]+)_(?![\p{L}\p{N}_])/gu, '$1<em>$2</em>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>');
}

// Simple markdown to HTML converter
function markdownToHtml(markdown: string): string {
  let html = markdown;

  // Escape HTML, and the two characters that mark a placeholder below: a
  // note that holds them says them, and names no placeholder.
  html = html
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\uE000/g, '&#xE000;')
    .replace(/\uE001/g, '&#xE001;');

  // The patterns below that start at a line keep to it: `[ \t]` where `\s`
  // would run on across line ends. A note is whoever wrote the record's to
  // write (a sync peer, a server's storage), and `^\s*` under the `m` flag
  // made one of blank lines, or a `[` that never closes repeated, cost the
  // square of its length, seconds of the page for a few hundred kilobytes;
  // `# ` above a blank line also took the line below into its heading.

  // Protect fenced code blocks, inline code, images, and links with placeholders
  // BEFORE running emphasis/heading/list regexes so underscores or asterisks inside
  // code or URLs (e.g. `foo_bar_baz` or `https://example.com/a_b_c`) are never mangled.
  // One may hold others (a link around an image or code), each made before it.
  const PLACEHOLDER = /\uE000MD(\d+)\uE001/g;
  const preserved: Array<{ rendered: string; written: string }> = [];
  /** `text` with what was set aside put back as it was written: for an attribute, which holds text and no elements. */
  const asWritten = (text: string): string => text.replace(PLACEHOLDER, (_m, i: string) => preserved[Number(i)].written);
  const restored = (text: string): string => text.replace(PLACEHOLDER, (_m, i: string) => restored(preserved[Number(i)].rendered));
  const stash = (written: string, rendered: string): string => {
    const idx = preserved.length;
    preserved.push({ rendered, written: asWritten(written) });
    return `\uE000MD${idx}\uE001`;
  };

  // Code blocks
  html = html.replace(/```(\w*)\n([\s\S]*?)```/g, (m, lang: string, body: string) =>
    stash(m, `<pre><code class="language-${lang}">${body}</code></pre>`)
  );

  // Inline code
  html = html.replace(/`([^`\n]+)`/g, (m, code: string) => stash(m, `<code>${asWritten(code)}</code>`));

  // Images — before links, since `![alt](url)` also matches the link pattern.
  // Running links first turned every image into `!<a href="url">alt</a>`, so
  // images never rendered at all.
  // A link's text and target are kept to a line and a length, so a `[` or a
  // `](` that never closes is looked past at once rather than read to the end.
  html = html.replace(
    /!\[([^\]\n]{0,256})\]\(([^)\n]{1,2048})\)/g,
    (m, alt: string, src: string) =>
      stash(
        m,
        `<img src="${safeLinkTarget(asWritten(src))}" alt="${asWritten(alt).replace(/"/g, '&quot;')}" style="max-width: 100%;" />`
      )
  );

  // Links: the target as written, the text read as the rest of the note is
  html = html.replace(
    /\[([^\]\n]{1,256})\]\(([^)\n]{1,2048})\)/g,
    (m, text: string, target: string) =>
      stash(m, `<a href="${safeLinkTarget(asWritten(target))}" target="_blank" rel="noopener noreferrer">${emphasized(text)}</a>`)
  );

  // Headers
  html = html.replace(/^######[ \t]+(.*)$/gm, '<h6>$1</h6>');
  html = html.replace(/^#####[ \t]+(.*)$/gm, '<h5>$1</h5>');
  html = html.replace(/^####[ \t]+(.*)$/gm, '<h4>$1</h4>');
  html = html.replace(/^###[ \t]+(.*)$/gm, '<h3>$1</h3>');
  html = html.replace(/^##[ \t]+(.*)$/gm, '<h2>$1</h2>');
  html = html.replace(/^#[ \t]+(.*)$/gm, '<h1>$1</h1>');

  // Bold, italic and strikethrough
  html = emphasized(html);

  // Blockquotes
  html = html.replace(/^>[ \t]+(.*)$/gm, '<blockquote>$1</blockquote>');

  // Unordered lists
  html = html.replace(/^[ \t]*[-*+][ \t]+(.*)$/gm, '<li>$1</li>');

  // Ordered lists
  html = html.replace(/^[ \t]*\d+\.[ \t]+(.*)$/gm, '<li>$1</li>');

  // Wrap consecutive li elements in ul/ol
  html = html.replace(/(<li>.*<\/li>\n?)+/g, '<ul>$&</ul>');

  // Horizontal rules
  html = html.replace(/^(-{3,}|\*{3,}|_{3,})$/gm, '<hr />');

  // Restore stashed HTML tokens (before paragraph wrapping so block <pre> isn't wrapped in <p>)
  html = restored(html);

  // Paragraphs (wrap remaining text)
  html = html.replace(/^(?!<[a-z])(.*[^\s].*)$/gm, '<p>$1</p>');

  // Clean up empty paragraphs
  html = html.replace(/<p>\s*<\/p>/g, '');

  return html;
}

interface ToolbarButton {
  label: string;
  icon: string;
  action: (
    text: string,
    selStart: number,
    selEnd: number
  ) => { text: string; selStart: number; selEnd: number };
}

const toolbarButtons: ToolbarButton[] = [
  {
    label: 'Bold',
    icon: 'B',
    action: (text, start, end) => {
      const selected = text.substring(start, end) || 'bold text';
      const newText = text.substring(0, start) + `**${selected}**` + text.substring(end);
      return { text: newText, selStart: start + 2, selEnd: start + 2 + selected.length };
    },
  },
  {
    label: 'Italic',
    icon: 'I',
    action: (text, start, end) => {
      const selected = text.substring(start, end) || 'italic text';
      const newText = text.substring(0, start) + `*${selected}*` + text.substring(end);
      return { text: newText, selStart: start + 1, selEnd: start + 1 + selected.length };
    },
  },
  {
    label: 'Heading',
    icon: 'H',
    action: (text, start, end) => {
      const lineStart = text.lastIndexOf('\n', start - 1) + 1;
      const newText = text.substring(0, lineStart) + '## ' + text.substring(lineStart);
      return { text: newText, selStart: start + 3, selEnd: end + 3 };
    },
  },
  {
    label: 'Link',
    icon: '🔗',
    action: (text, start, end) => {
      const selected = text.substring(start, end) || 'link text';
      const newText = text.substring(0, start) + `[${selected}](url)` + text.substring(end);
      return {
        text: newText,
        selStart: start + selected.length + 3,
        selEnd: start + selected.length + 6,
      };
    },
  },
  {
    label: 'Code',
    icon: '</>',
    action: (text, start, end) => {
      const selected = text.substring(start, end) || 'code';
      const newText = text.substring(0, start) + `\`${selected}\`` + text.substring(end);
      return { text: newText, selStart: start + 1, selEnd: start + 1 + selected.length };
    },
  },
  {
    label: 'List',
    icon: '•',
    action: (text, start, end) => {
      const lineStart = text.lastIndexOf('\n', start - 1) + 1;
      const newText = text.substring(0, lineStart) + '- ' + text.substring(lineStart);
      return { text: newText, selStart: start + 2, selEnd: end + 2 };
    },
  },
  {
    label: 'Quote',
    icon: '"',
    action: (text, start, end) => {
      const lineStart = text.lastIndexOf('\n', start - 1) + 1;
      const newText = text.substring(0, lineStart) + '> ' + text.substring(lineStart);
      return { text: newText, selStart: start + 2, selEnd: end + 2 };
    },
  },
];

export function MarkdownEditor({
  value,
  defaultValue = '',
  placeholder = 'Write your markdown here...',
  disabled = false,
  readOnly = false,
  viewMode: viewModeProp = 'split',
  onViewModeChange,
  ariaLabel = 'Markdown',
  showToolbar = true,
  minHeight = '300px',
  maxHeight = '600px',
  onChange,
  className,
  style,
}: MarkdownEditorProps): React.ReactElement {
  const [content, setContent] = useState(() => asText(value ?? defaultValue));
  // The view mode follows the prop when it changes, and the toolbar switches
  // it in between: it used to take the prop once, at mount.
  // Compared as Object.is compares, and kept as given: see CodeEditor.
  const [viewMode, setViewModeState] = useState(() => viewModeProp);
  const [seenViewMode, setSeenViewMode] = useState(() => viewModeProp);
  if (!Object.is(viewModeProp, seenViewMode)) {
    setSeenViewMode(viewModeProp);
    setViewModeState(viewModeProp);
  }
  const setViewMode = (mode: 'edit' | 'preview' | 'split') => {
    setViewModeState(mode);
    onViewModeChange?.(mode);
  };
  const [focused, setFocused] = useState(false);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (value !== undefined) {
      setContent(asText(value));
    }
  }, [value]);

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      const newValue = e.target.value;
      setContent(newValue);
      onChange?.(newValue);
    },
    [onChange]
  );

  const handleToolbarClick = useCallback(
    (button: ToolbarButton) => {
      if (!textareaRef.current) return;

      const textarea = textareaRef.current;
      const { text, selStart, selEnd } = button.action(
        content,
        textarea.selectionStart,
        textarea.selectionEnd
      );

      // A value set from here is not on the browser's undo stack, and setting
      // it emptied the stack besides: Ctrl+Z could not take back a toolbar
      // edit, or anything typed before it. Typed over, the change is the
      // browser's, and its `input` reaches `handleChange` like a keystroke.
      if (textarea.value === content && typeOver(textarea, content, text)) {
        textarea.setSelectionRange(selStart, selEnd);
        return;
      }

      setContent(text);
      onChange?.(text);

      // Restore focus and selection
      setTimeout(() => {
        textarea.focus();
        textarea.setSelectionRange(selStart, selEnd);
      }, 0);
    },
    [content, onChange]
  );

  // What the preview may fetch. `safeLinkTarget` polices the scheme, and
  // that is all it did: `![x](https://…)` reached the network on first paint
  // whether or not the bundle had `net`. The generated markup goes through the
  // same sanitizer RichTextEditor uses, with the same judge, so a remote image
  // waits on the bundle's permission exactly as an `<img src>` prop does.
  const egress = useEgressConfig();
  const judge = useMemo(() => markupUrlJudge(egress), [egress]);
  // Nothing for the preview edit mode hides: converting and sanitizing it was
  // most of what a keystroke cost, and its images were fetched unseen.
  const htmlPreview = useMemo(
    () => (viewMode === 'edit' ? '' : sanitizeRichText(markdownToHtml(content), judge)),
    [content, judge, viewMode]
  );

  const containerStyle: React.CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    // The textarea has no border or outline of its own; while it has focus the
    // container's border is the focus ring.
    border: focused
      ? '1px solid var(--color-primary-500, rgba(99, 102, 241, 0.9))'
      : '1px solid var(--color-border, rgba(255, 255, 255, 0.08))',
    boxShadow: focused ? '0 0 0 3px var(--color-primary-100, rgba(99, 102, 241, 0.25))' : undefined,
    borderRadius: '0.5rem',
    background: 'var(--color-surface, #16161a)',
    overflow: 'hidden',
    ...style,
  };

  const toolbarStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: '0.25rem',
    padding: '0.5rem',
    borderBottom: '1px solid var(--color-border, rgba(255, 255, 255, 0.08))',
    background: 'var(--color-surface-hover, rgba(255, 255, 255, 0.04))',
    flexWrap: 'wrap',
  };

  const toolbarButtonStyle: React.CSSProperties = {
    padding: '0.375rem 0.5rem',
    border: '1px solid var(--color-border, rgba(255, 255, 255, 0.08))',
    borderRadius: '0.25rem',
    background: 'var(--color-surface, #16161a)',
    color: 'var(--color-text, #ececf0)',
    cursor: 'pointer',
    fontSize: '0.875rem',
    fontWeight: 500,
    minWidth: '2rem',
    textAlign: 'center',
  };

  const viewModeButtonStyle = (active: boolean): React.CSSProperties => ({
    ...toolbarButtonStyle,
    background: active ? 'var(--color-primary-500, #6366f1)' : 'var(--color-surface, #16161a)',
    color: active ? 'var(--color-primary-text, #ffffff)' : 'var(--color-text, #ececf0)',
    borderColor: active ? 'var(--color-primary-500, #6366f1)' : 'var(--color-border, rgba(255, 255, 255, 0.08))',
  });

  const editorContainerStyle: React.CSSProperties = {
    display: 'flex',
    flex: 1,
    minHeight,
    maxHeight,
    overflow: 'hidden',
  };

  const textareaStyle: React.CSSProperties = {
    flex: 1,
    padding: '1rem',
    border: 'none',
    outline: 'none',
    resize: 'none',
    fontFamily: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace',
    fontSize: '0.875rem',
    lineHeight: '1.6',
    background: 'var(--color-surface, #16161a)',
    color: 'var(--color-text, #ececf0)',
    overflow: 'auto',
    display: viewMode === 'preview' ? 'none' : 'block',
  };

  const previewStyle: React.CSSProperties = {
    flex: 1,
    padding: '1rem',
    borderLeft: viewMode === 'split' ? '1px solid var(--color-border, rgba(255, 255, 255, 0.08))' : 'none',
    overflow: 'auto',
    background: 'var(--color-surface, #16161a)',
    display: viewMode === 'edit' ? 'none' : 'block',
  };

  const previewContentStyle: React.CSSProperties = {
    fontFamily:
      '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    fontSize: '0.9375rem',
    lineHeight: '1.7',
    color: 'var(--color-text, #e4e4e7)',
  };

  return (
    <div className={className} style={containerStyle}>
      {showToolbar && (
        <div style={toolbarStyle} role="toolbar" aria-label="Markdown formatting">
          {!disabled &&
            !readOnly &&
            toolbarButtons.map((button) => (
              <button
                key={button.label}
                type="button"
                title={button.label}
                aria-label={button.label}
                style={toolbarButtonStyle}
                onClick={() => handleToolbarClick(button)}
              >
                {button.icon}
              </button>
            ))}
          <div style={{ flex: 1 }} />
          <button
            type="button"
            style={viewModeButtonStyle(viewMode === 'edit')}
            aria-pressed={viewMode === 'edit'}
            onClick={() => setViewMode('edit')}
          >
            Edit
          </button>
          <button
            type="button"
            style={viewModeButtonStyle(viewMode === 'split')}
            aria-pressed={viewMode === 'split'}
            onClick={() => setViewMode('split')}
          >
            Split
          </button>
          <button
            type="button"
            style={viewModeButtonStyle(viewMode === 'preview')}
            aria-pressed={viewMode === 'preview'}
            onClick={() => setViewMode('preview')}
          >
            Preview
          </button>
        </div>
      )}
      <div style={editorContainerStyle}>
        <textarea
          ref={textareaRef}
          value={content}
          placeholder={placeholder}
          disabled={disabled}
          readOnly={readOnly}
          onChange={handleChange}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          aria-label={ariaLabel}
          style={textareaStyle}
          spellCheck={true}
        />
        <div style={previewStyle} role="region" aria-label="Preview">
          <div
            style={previewContentStyle}
            dangerouslySetInnerHTML={{
              __html: htmlPreview || '<p style="color: var(--color-text-muted, #a1a1aa);">Preview will appear here...</p>',
            }}
          />
        </div>
      </div>
    </div>
  );
}

export default MarkdownEditor;
