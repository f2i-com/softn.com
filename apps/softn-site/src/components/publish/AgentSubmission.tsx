import { useLayoutEffect, useRef, useState } from 'react';
import { registerHostTools } from '@softn/runtime-shell/webmcp';
import { createSubmission, type SubmissionView } from '../../lib/agentSubmission';
import type { Category } from '../../lib/api';
import { formatBytes } from '../../lib/format';
import { copyText } from '../../lib/share';
import { KeyBackupDownload, KeyKeptNotice, PushWithGit } from './keys';
import { PrepublishReport } from './shared';
import './agentSubmission.css';

interface Props {
  selected?: File;
  picture?: Blob;
  categories: Category[];
  onExit(): void;
}

function useObjectUrl(blob?: Blob | null) {
  const [link, setLink] = useState<string>();
  useLayoutEffect(() => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    setLink(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return link;
}

// Capture the approved selection once. A new drop into the regular form
// cannot change the content of a submission under review.
export default function AgentSubmission(props: Props) {
  const [grant] = useState(props);
  const [view, setView] = useState<SubmissionView>({phase:'waiting'});
  const [provider, setProvider] = useState('Connecting…');
  const [stopped, setStopped] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const owner = useRef<AbortController>();
  const session = useRef<ReturnType<typeof createSubmission>>();
  const heading = useRef<HTMLHeadingElement>(null);
  const {phase,review,result,kept} = view;
  const picture = useObjectUrl(review?.fields.thumbnail);
  const archive = useObjectUrl(review?.fields.bundle);
  const preview = picture ?? review?.inspection.thumbnailDataUrl ?? review?.inspection.iconDataUrl;
  const stop = () => {
    owner.current?.abort();
    setStopped(true);
  };

  useLayoutEffect(() => {
    const lifetime = new AbortController();
    owner.current = lifetime;
    const {signal} = lifetime;
    const api = createSubmission({
      selected:grant.selected, picture:grant.picture, signal, changed:setView,
      categories:grant.categories.map(c => ({id:c.id,subcategories:c.subcategories?.map(s => s.slug) ?? []})),
    });
    session.current = api;
    const hide = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', hide, {signal});
    window.addEventListener('pagehide', stop, {signal});
    const timeout = window.setTimeout(stop, 15 * 60 * 1000);
    signal.addEventListener('abort', () => clearTimeout(timeout), {once:true});
    if (document.hidden || window.top !== window) stop();
    else void registerHostTools(api.tools, signal).then(notice => {
      if (signal.aborted) return;
      if (notice !== 'WebMCP connected') {
        setView({phase:'waiting',message:'WebMCP could not connect. Return to the form to publish manually.'});
        stop();
      } else setProvider(notice);
    });
    return () => lifetime.abort();
  }, [grant]);

  useLayoutEffect(() => { heading.current?.focus(); }, [phase]);
  return <main id="main" className="publish">
    <section className="wrap wrap-narrow submission" aria-label="Agent submission">
      <div className="submission-bar">
        <span role="status" aria-live="polite">{stopped ? 'Agent access ended' : provider}</span>
        {!stopped && <button type="button" className="cta" onClick={stop}>Stop agent</button>}
        {phase !== 'publishing' && <button type="button" className="link-btn" onClick={() => {stop(); grant.onExit();}}>Return to form</button>}
      </div>
      <h1 className="page-title" ref={heading} tabIndex={-1}>
        {result ? 'Your app is published' : phase === 'publishing' ? 'Publishing your app…' :
          stopped ? 'Submission closed' : phase === 'checking' ? 'Checking the files…' :
          phase === 'waiting' ? 'Waiting for your agent' : 'Review the submission'}
      </h1>
      {view.message && <p className="form-error" role="alert">{view.message}</p>}
      {!stopped && phase === 'waiting' && <>
        <p>Ask your agent to check <code>softn_submission_status</code> and use <code>softn_submit_app</code> to propose one new listing.</p>
        <p>{grant.selected ? 'The selected bundle is fixed for this review.' : 'Your agent can supply a .softn bundle or a single HTML app.'}
          {grant.picture && ' The selected picture is included.'}</p>
        <p className="muted">Only you can approve publication. Leaving this page or switching tabs ends access. Access expires after 15 minutes.</p>
      </>}
      {phase === 'publishing' && <p>Keep this page open for the edit key. Stopping the agent cannot undo an upload you approved.</p>}
      {stopped && !result && phase !== 'publishing' && <p>The agent can no longer submit or check this listing.</p>}
      {!stopped && review && phase === 'pending_approval' && <>
        <p>Everything in this archive will be public on <strong>{location.host}</strong>. This creates a new listing with browser hosting.</p>
        <div className="submission-card">
          {preview && <img src={preview} alt="Proposed directory thumbnail" />}
          <h2>{review.fields.name}</h2>
          <p>{review.fields.description || 'No description supplied'}</p>
          <p>{review.fields.author || 'No author supplied'} · {review.fields.category}{review.fields.subcategory && ' / ' + review.fields.subcategory}</p>
          {review.fields.tags && <p>Tags · {review.fields.tags}</p>}
          {review.fields.notes && <p>Release notes · {review.fields.notes}</p>}
          <p>{review.inspection.files} files · {formatBytes(review.fields.bundle.size)} · {review.inspection.main}</p>
          <p>Requested permissions · {review.inspection.capabilities.join(', ') || 'None declared'}</p>
          {review.inspection.backendRuntime && <p>Embedded backend · {review.inspection.backendRuntime}</p>}
          <p className="muted">Bundle SHA-256 · <code>{review.sha256}</code></p>
          {review.thumbnailSha256 && <p className="muted">Thumbnail SHA-256 · <code>{review.thumbnailSha256}</code></p>}
          <a className="link-btn" href={archive} download="submission.softn">Download the exact bundle for inspection</a>
        </div>
        <PrepublishReport info={review.inspection}/>
        <label className="check">
          <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.currentTarget.checked)} />
          I have reviewed the public files, checked for private data and have permission to publish them.
        </label>
        <div className="app-actions">
          <button type="button" className="cta cta-primary" disabled={!confirmed}
            onClick={e => { if (confirmed && e.isTrusted) void session.current?.approve(); }}>Approve and publish</button>
          <button type="button" className="cta" onClick={() => {stop(); grant.onExit();}}>Discard submission</button>
        </div>
      </>}
      {result && kept && <>
        <a href={result.app.urls.page}>{result.app.name} · View the public listing</a>
        {result.warning && <p className="form-error" role="alert">{result.warning}</p>}
        <p>Save the edit key privately to publish updates. The agent receives only the public receipt.</p>
        <KeyKeptNotice kept={kept}/>
        <button type="button" className="cta" onClick={async e => {
          if (!e.isTrusted) return;
          stop();
          setCopied(await copyText(result.editKey ?? ''));
        }}>{copied ? 'Copied' : 'End access and copy edit key'}</button>
        {stopped && <>
          {!copied && <details><summary>Reveal edit key privately</summary><code>{result.editKey}</code></details>}
          {kept === 'stored' && <KeyBackupDownload/>}
        </>}
        <PushWithGit slug={result.app.slug}/>
      </>}
    </section>
  </main>;
}
