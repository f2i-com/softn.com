import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { CodeEditor, type CodeEditorHandle } from '@softn/editor-shared/CodeEditor';
import { LANGUAGE_LABEL, languageForPath } from '@softn/components/highlight';
import { Icon } from '../common/Icon';
import { useAIStore } from '../../stores/aiStore';
import { asTyped, useEditStore } from '../../stores/editStore';
import { useVFSStore } from '../../stores/vfsStore';
import { conflictWords, discardHandEdit, draftConflict, handEditRefusal, putBackHandEdit, saveHandEdit, typeInFile } from '../../lib/handEdit';
import '../../styles/code.css';

/**
 * A project file as text: its source in colour with line numbers, ready to be
 * typed in. What is typed is a draft until it is saved (stores/editStore.ts),
 * so another file, the preview or a run takes nothing away; the file has a dot
 * in the Files panel meanwhile. Save, or Ctrl+S, writes it to the project, and
 * the preview follows the project.
 *
 * A file that cannot be edited by hand is shown the same way, read only, with
 * the reason. A file that was changed or taken away under a draft says so at
 * once, and nothing is written over (lib/handEdit.ts).
 */
export function FileEditor({ path }: { path: string }): React.ReactElement {
  // Each file has an editor of its own, so that Undo in one never brings back another's text.
  return <OneFile key={path} path={path} />;
}

function OneFile({ path }: { path: string }): React.ReactElement {
  const file = useVFSStore((s) => s.files.get(path));
  const draft = useEditStore((s) => s.drafts.get(path));
  const running = useAIStore((s) => s.agentState === 'building');
  const source = typeof file?.content === 'string' ? file.content : '';
  const text = asTyped(draft?.text ?? source);
  const refusal = draft ? null : handEditRefusal(path, file);
  const conflict = draft ? draftConflict(draft, file) : null;

  const [notJson, setNotJson] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [plain, setPlain] = useState(false);
  const editor = useRef<CodeEditorHandle>(null);
  const box = useRef<HTMLDivElement>(null);
  const whyId = useId();
  const name = path.split('/').pop() ?? path;

  const save = useCallback((options?: { evenIfNotJson?: boolean }) => {
    const outcome = saveHandEdit(path, options);
    setNotJson(!outcome.ok && outcome.kind === 'not-json' ? outcome.message : null);
    if (outcome.ok && outcome.changed) setSaved(true);
  }, [path]);

  // Ctrl+S (or ⌘S) saves wherever the keyboard is while the file is on the canvas: anywhere
  // but in the text the browser offered to save Studio's page as a file. A key typed into
  // another field (the AI's message box) is that field's.
  useEffect(() => {
    if (refusal) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 's') return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      const typing = !!target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
      if (typing && !box.current?.contains(target)) return;
      // Not on the page at all: a phone shows another panel, or the Data view has the canvas.
      if (box.current?.checkVisibility?.() === false) return;
      event.preventDefault();
      save();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [refusal, save]);

  const discard = () => {
    discardHandEdit(path);
    setNotJson(null);
    editor.current?.focus();
  };

  const lang = languageForPath(path);
  const langLabel = lang === 'softn' && /\.html?$/i.test(path) ? 'HTML' : LANGUAGE_LABEL[lang];
  const lines = text.split('\n').length;
  const state = draft ? 'Not saved' : saved ? 'Saved' : '';

  return (
    <div ref={box} className="st-codeview" data-language={lang}>
      <div className="st-codeview-bar">
        <span className="st-codeview-lang">{langLabel}</span>
        <span className="st-codeview-meta">
          {lines.toLocaleString()} line{lines === 1 ? '' : 's'}{plain ? ', too large to colour' : ''}
          {refusal && <span> · {refusal}</span>}
          <span role="status">
            {state && ` · ${state}`}
            {draft && running && <span id={whyId}> · The AI is working. Save when it stops; what you type is kept.</span>}
          </span>
        </span>
        <span className="st-codeview-tools">
        {draft && !conflict && (
          <button type="button" className="st-btn st-btn-sm st-btn-ghost" onClick={discard} aria-label="Discard changes" title="Discard changes: go back to the file as it was saved">
            Discard
          </button>
        )}
        <CopyButton text={text} name={name} />
        {!refusal && (
          <button
            type="button"
            className="st-btn st-btn-sm st-btn-primary"
            onClick={() => {
              save();
              // The button has nothing left to do, and would drop the keyboard with it.
              editor.current?.focus();
            }}
            disabled={!draft || running || conflict !== null}
            aria-describedby={draft && running ? whyId : undefined}
            title="Save (Ctrl+S)"
          >
            Save
          </button>
        )}
        </span>
      </div>
      {conflict && (
        <div className="st-fileedit-refused" role="alert">
          <p>{conflictWords(path, conflict)}</p>
          <div className="st-fileedit-choices">
            {conflict === 'gone' && (
              <button type="button" className="st-btn st-btn-sm st-btn-primary" disabled={running} onClick={() => putBackHandEdit(path)}>
                Put the file back
              </button>
            )}
            <button type="button" className="st-btn st-btn-sm" onClick={discard}>
              {conflict === 'gone' ? 'Discard it' : 'Load the file as it is now'}
            </button>
          </div>
        </div>
      )}
      {notJson && draft && (
        <div className="st-fileedit-refused" role="alert">
          <p>{notJson}</p>
          <div className="st-fileedit-choices">
            <button type="button" className="st-btn st-btn-sm" onClick={() => { setNotJson(null); editor.current?.focus(); }}>
              Keep editing
            </button>
            <button type="button" className="st-btn st-btn-sm" onClick={() => save({ evenIfNotJson: true })}>
              Save it as it is
            </button>
          </div>
        </div>
      )}
      <CodeEditor
        ref={editor}
        className="st-codeview-editor"
        value={text}
        onChange={(typed) => {
          setSaved(false);
          typeInFile(path, typed);
        }}
        language={lang}
        readOnly={refusal !== null}
        label={refusal ? `Source of ${path}` : `Edit ${path}`}
        onPlain={setPlain}
      />
    </div>
  );
}

function CopyButton({ text, name }: { text: string; name: string }): React.ReactElement {
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => setCopied('idle'), [text]);
  useEffect(() => {
    if (copied === 'idle') return;
    const timer = setTimeout(() => setCopied('idle'), 1800);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied('copied');
    } catch {
      setCopied('failed');
    }
  };

  return (
    <button type="button" className="st-btn st-btn-sm st-btn-ghost" onClick={() => void copy()} aria-label={`Copy the source of ${name}`} title="Copy">
      <Icon name={copied === 'copied' ? 'check' : 'copy'} size={14} />
      <span className="st-codeview-word" aria-live="polite">{copied === 'copied' ? 'Copied' : copied === 'failed' ? 'Copy failed' : 'Copy'}</span>
    </button>
  );
}
