/**
 * "Propose a fix", from a request in the developer panel that went wrong: what is sent and to
 * whom, the change the model proposes and how its test went on a copy, and Apply. Closed at any
 * point before Apply, it leaves the app as it was.
 */
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { RequestTrace, RunningVersions } from '@softn/container';
import { useModalFocus } from '@softn/editor-shared/useModalFocus';
import type { AppLog } from '@softn/runtime-shell/appLog';
import '@softn/editor-shared/backendEditor.css';
import { resolveModel } from '../../lib/aiProvider';
import { applyFix, doubtOf, evidenceOf, proposeFix, sourceToSend, type Evidence, type TriedFix } from '../../lib/fixProposal';
import { useAIStore } from '../../stores/aiStore';
import { useVFSStore } from '../../stores/vfsStore';
import '../../styles/database.css';
import { DiffView } from './RunTimeline';

const STEPS = { asking: 'Asking for a fix', trying: 'Trying it on a copy of the app', 'asking-again': 'That did not do. Asking once more' } as const;

export default function FixDialog({ request, log, versions, onClose }: {
  request: RequestTrace;
  log: AppLog;
  versions?: RunningVersions;
  onClose(): void;
}): React.ReactElement {
  const id = useId();
  const ref = useModalFocus(true, onClose, 'input');
  // What was seen when it was opened: the app runs on under the dialog.
  const [files] = useState(() => new Map(useVFSStore.getState().files));
  const [evidence] = useState(() => evidenceOf(request, log.entries(), versions));
  const source = useMemo(() => sourceToSend(files), [files]);
  const provider = useAIStore((s) => s.providers.find((one) => one.id === s.activeProviderId));
  const [chosen, setChosen] = useState<ReadonlySet<Evidence['id']>>(() => new Set(['request']));
  const [step, setStep] = useState<keyof typeof STEPS | null>(null);
  const [tried, setTried] = useState<TriedFix | null>(null);
  const [error, setError] = useState('');
  const work = useRef<AbortController | null>(null);
  useEffect(() => () => work.current?.abort(), []);

  const ask = async () => {
    if (!provider) return;
    const mine = new AbortController();
    work.current = mine;
    setError('');
    try {
      const made = await proposeFix(provider, files, evidence.filter((one) => chosen.has(one.id)), { signal: mine.signal, onStep: (now) => { if (!mine.signal.aborted) setStep(now); } });
      if (!mine.signal.aborted) setTried(made);
    } catch (problem) {
      if (!mine.signal.aborted) setError(problem instanceof Error ? problem.message : String(problem));
    } finally {
      if (!mine.signal.aborted) setStep(null);
    }
  };
  const apply = () => {
    try {
      applyFix(tried!);
      onClose();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    }
  };
  const doubt = tried && doubtOf(tried);

  return createPortal(
    <div className="sn-backdrop">
      <div className="sn-backend st-db-dialog st-fix" role="dialog" aria-modal="true" aria-labelledby={id} ref={ref}>
        <header><h2 id={id}>{tried ? 'A proposed fix' : 'Propose a fix'}</h2><button type="button" onClick={onClose} aria-label="Close">×</button></header>
        <div className="st-db-body">
          {tried ? (
            <>
              <p>{tried.proposal.diagnosis}</p>
              <h3>Its test, on a copy of the app</h3>
              <p className={doubt ? 'st-fix-doubt' : undefined} role="status">
                {doubt ?? `“${tried.proposal.test.name}” fails in the app as it is and passes with the change.`}
              </p>
              {tried.diff.map((one) => <DiffView key={one.path} diff={one} />)}
            </>
          ) : (
            <>
              <p>
                {provider ? `This goes to ${provider.name}${resolveModel(provider) ? ` (${resolveModel(provider)})` : ''}.` : 'Connect an AI first.'} What it proposes is tried on a copy, and nothing in your app changes until you apply it.
              </p>
              {evidence.map((one) => (
                <div key={one.id} className="st-fix-part">
                  <label>
                    <input type="checkbox" checked={chosen.has(one.id)} disabled={step !== null} onChange={({ target }) => setChosen((now) => { const next = new Set(now); if (target.checked) next.add(one.id); else next.delete(one.id); return next; })} />
                    {one.title}
                  </label>
                  <pre>{one.text}</pre>
                </div>
              ))}
              <details className="st-fix-part">
                <summary>The app’s source: {source.sent.length === 1 ? '1 file' : `${source.sent.length} files`}{source.left.length > 0 && `, without ${source.left.length} that ${source.left.length === 1 ? 'is' : 'are'} too long`}</summary>
                <pre>{source.sent.join('\n')}</pre>
              </details>
            </>
          )}
        </div>
        <footer>
          {error && <p role="alert">{error}</p>}
          {step && <p role="status">{STEPS[step]}…</p>}
          <button type="button" onClick={onClose}>{tried ? 'Discard it' : 'Cancel'}</button>
          {tried
            ? <button type="button" className="sn-primary" disabled={!tried.after.ok} onClick={apply}>Apply this change</button>
            : <button type="button" className="sn-primary" disabled={!provider || step !== null || chosen.size === 0} onClick={() => { void ask(); }}>Ask for a fix</button>}
        </footer>
      </div>
    </div>,
    document.getElementById('root') ?? document.body
  );
}
