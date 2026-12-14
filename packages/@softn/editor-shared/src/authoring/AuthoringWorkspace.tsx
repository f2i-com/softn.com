import { useEffect, useRef, useState } from 'react';
import { randomUUID } from '@softn/bundle-format/crypto';
import { stageBundleHandoff, handoffUrl } from '@softn/bundle-format/handoff';
import { connectFrame, editors, installedEditors, languageLabels, packageBuild, type EditorId, type EditorProject } from './index';
import { saveDraft, deleteDraft, listDrafts, loadDraft, type DraftSummary } from './drafts';
import './workspace.css';

export type EditorLaunch = { project: EditorProject; draftId?: string; retained?: Map<string, Uint8Array> };
export function DesignerChoices({ start, name, refresh }: { start: (launch: EditorLaunch) => void; name?: string; refresh?: number }) {
  const [available, setAvailable] = useState<EditorId[]>([]);
  const [stored, setDrafts] = useState<DraftSummary[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    void installedEditors().then(setAvailable).catch(() => {});
  }, []);
  useEffect(() => {
    let active = true;
    void listDrafts().then(list => { if (active) setDrafts(list); }).catch(() => {});
    return () => { active = false; };
  }, [refresh]);
  if (!available.length) return null;
  const drafts = stored.filter(d => available.includes(d.project.editor));
  return <section className="sn-designers" aria-label="Visual designers">
    <strong>Visual designers</strong>
    {error && <span role="alert">{error}</span>}
    <div className="sn-design-grid">{available.map(editor =>
      <div key={editor}><b>{editors[editor].label}</b>
        <small>{editor === 'flash' ? 'Animate a scene and script its timeline.' : 'Design forms and write .NET event handlers.'}</small>
        <div>{editors[editor].languages.map(language =>
          <button key={language} type="button" onClick={() => start({ project: {editor, language,
            source: null, name: name?.trim().slice(0, 64) || (editor === 'flash' ? 'My animation' : 'My counter')} })}
            aria-label={'New ' + editors[editor].label + ' ' + languageLabels[language]}>{languageLabels[language]}</button>)}</div>
      </div>)}</div>
    {drafts.length > 0 && <details><summary>Designer drafts ({drafts.length})</summary>
      {drafts.map(d => <div className="sn-draft" key={d.id}>
        <button type="button" onClick={async () => {
          try {
            setError('');
            const draft = await loadDraft(d.id);
            start({ project: draft.project, draftId: d.id, retained: draft.retained });
          } catch { setError('This draft is unavailable. It may have been removed in another tab.'); }
        }}>
          {d.project.name} · {languageLabels[d.project.language]} · {new Date(d.updated).toLocaleString()}</button>
        <button type="button" aria-label={'Delete draft ' + d.project.name} onClick={async () => {
          if (!confirm('Delete the local draft “' + d.project.name + '”?')) return;
          try { await deleteDraft(d.id); setDrafts(await listDrafts()); setError(''); }
          catch { setError('Could not delete the draft. Check browser storage.'); }
        }}>Delete</button></div>)}</details>}
  </section>;
}

type Props = EditorLaunch & { close: () => void; apply?: (bytes: Uint8Array) => void | Promise<void>; app: 'builder' | 'studio' };
type Action = 'download' | 'runtime' | 'studio' | 'apply';
export function AuthoringWorkspace({project, draftId, retained, close, apply, app}: Props) {
  const [key] = useState(() => draftId || randomUUID());
  const modal = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const session = useRef<ReturnType<typeof connectFrame>>();
  const [error, setError] = useState('');
  const [name, setName] = useState(project.name);
  const [status, setStatus] = useState('Opening designer…');
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState(false);
  const [include, setInclude] = useState(true);
  const [link, setLink] = useState<{ url: string; title: string }>();
  const dirty = useRef(false);
  const working = useRef(false);
  const saving = useRef<Promise<void>>();
  const label = editors[project.editor].label;
  useEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    let timer: ReturnType<typeof setTimeout>;
    let active = true;
    function warn(event: BeforeUnloadEvent) { if (dirty.current) { event.preventDefault(); event.returnValue = true; } }
    window.addEventListener('beforeunload', warn);
    const editor = connectFrame(frame.current!, project, () => {
      dirty.current = true;
      setLink(undefined);
      setStatus('Saving draft…');
      schedule();
    });
    session.current = editor;
    // Files and Agent links can reach a Builder without the matching pack.
    if (retained) {
      void installedEditors().then(ids => {
        if (active && !ids.includes(project.editor)) editor.close(new Error('Install the ' + label + ' editor pack to edit this app. You can still open the file in the player.'));
      }).catch(() => {
        if (active) editor.close(new Error('Could not load the editor catalogue. Check your connection and reopen the file.'));
      });
    }
    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (working.current || saving.current) return schedule();
        const rev = editor.revision();
        saving.current = editor.snapshot().then(async snapshot => {
          if (!active) return;
          await saveDraft(key, snapshot, retained);
          if (!active || rev !== editor.revision()) return;
          dirty.current = false;
          setName(snapshot.name); setStatus('Draft saved');
        }).catch(() => { if (active) setStatus('Draft not saved. Export a copy.'); })
          .finally(() => { saving.current = undefined; });
      }, 450);
    }
    void editor.ready.then(snapshot => {
      if (!active) return;
      setName(snapshot.name); setStatus('Ready'); setReady(true);
      if (project.source === null) { dirty.current = true; schedule(); }
    }).catch(err => { if (active) { setError(String(err.message)); setStatus('Designer unavailable'); } });
    return () => {
      active = false; clearTimeout(timer);
      window.removeEventListener('beforeunload', warn);
      editor.close(); session.current = undefined; dialog.close();
    };
  }, [key, project, retained, label]);
  function dismiss() {
    if (applying) return;
    if (dirty.current && !confirm('Close before the draft is saved? Recent changes may be lost.')) return;
    close();
  }
  async function build(action: Action) {
    const editor = session.current;
    if (!editor || working.current) return;
    setBusy(true); working.current = true; setLink(undefined); setError('');
    try {
      await saving.current;
      const rev = editor.revision();
      const result = await editor.build();
      const bytes = await packageBuild(result, action !== 'download' || include, retained);
      const current = () => {
        if (session.current !== editor || rev !== editor.revision()) throw new Error('The project changed. Please build again.');
      };
      current();
      setName(result.snapshot.name);
      if (action === 'apply') {
        setApplying(true);
        try { await apply!(bytes); } finally { setApplying(false); }
      } else if (action === 'download') {
        const a = document.createElement('a');
        const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)]));
        a.href = url; a.download = result.snapshot.name.replace(/[<>:"/\\|?*]/g, '-') + '.softn';
        a.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
      } else {
        const record = await stageBundleHandoff(bytes, result.snapshot.name, app, action);
        current();
        if (!record) throw new Error('Local transfer unavailable. Export the bundle and open the file instead.');
        setLink({url: handoffUrl(action === 'studio' ? '/studio/' : '/web/', action, record.id),
          title: action === 'studio' ? 'Open in Agent' : 'Open in universal player'});
      }
    } catch (err) {
      if (session.current === editor) setError(err instanceof Error ? err.message : String(err));
    } finally { working.current = false; setBusy(false); }
  }
  return <dialog className="sn-authoring" ref={modal} aria-label={label} onCancel={e => {e.preventDefault(); dismiss();}}>
    <div className="sn-author-bar">
      <button type="button" onClick={dismiss} disabled={applying}>← {app === 'builder' ? 'Builder' : 'Agent'}</button>
      <strong title={name}>{name}</strong><small>{label}</small>
      <span role="status">{busy ? 'Compiling…' : status}</span>
      <label><input type="checkbox" checked={include} disabled={busy} onChange={e => setInclude(e.target.checked)} />Include source in export</label>
      <button disabled={!ready || busy} onClick={() => void build('download')}>Export .softn</button>
      <button disabled={!ready || busy} onClick={() => void build(app === 'builder' ? 'studio' : 'apply')}>{apply ? 'Apply changes' : 'Send to Agent'}</button>
      <button className="sn-run" aria-label="Run" disabled={!ready || busy} onClick={() => void build('runtime')}>▶ Run</button>
    </div>
    {error && <div role="alert" className="sn-author-msg">{error}</div>}
    {link && <div className="sn-author-msg" role="status"><a target="_blank" rel="noopener noreferrer" href={link.url}
      onClick={() => window.setTimeout(() => setLink(undefined), 0)}>{link.title} ↗</a> Opens a copy in a new tab.</div>}
    <iframe ref={frame} title={label + ' editor'} />
  </dialog>;
}
