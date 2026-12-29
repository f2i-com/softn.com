/** Asks whether an app may use another one's module, and shows and takes back what was allowed. */
import React, { useEffect, useId, useRef, useState } from 'react';
import { ASK_GUARD_MS } from '@softn/bundle-format/capabilities';
import { whenOf } from '@softn/runtime-shell/DatabaseNotice';
import { CONSENT_BAR_STYLES } from '@softn/runtime-shell/consentStyles';
import { CONSENT_DIALOG_STYLES } from '@softn/runtime-shell/consentDialogStyles';
import type { CachedApp } from '../lib/appCache';
import type { AskedConnection } from './broker';
import * as store from './store';

const STYLES = `${CONSENT_BAR_STYLES}${CONSENT_DIALOG_STYLES}
  .softn-connect h2 { margin: 0; font: 700 1.125rem/1.3 "Bricolage Grotesque Variable", "Bricolage Grotesque", system-ui, sans-serif; letter-spacing: -.02em; outline: none; overflow-wrap: anywhere; }
  .softn-connect p { margin: .5rem 0 0; color: var(--softn-consent-dim); font-size: .8125rem; line-height: 1.5; overflow-wrap: anywhere; }
  .softn-connect fieldset { margin: 1rem 0; padding: 0; border: 0; display: grid; gap: .5rem; }
  .softn-connect legend { padding: 0; margin-bottom: .5rem; font-size: .875rem; font-weight: 600; }
  .softn-connect label.softn-consent-row { cursor: pointer; align-items: baseline; }
  .softn-connect label.softn-consent-row:has(:disabled) { cursor: default; color: var(--softn-consent-dim); }
  .softn-connect label.softn-consent-row:focus-within { outline: 2px solid currentColor; outline-offset: 2px; }
  .softn-connect blockquote { margin: .375rem 0 0; padding: .125rem 0 .125rem .75rem; border-left: 2px solid var(--softn-consent-line); font-size: .8125rem; line-height: 1.5; overflow-wrap: anywhere; }
  .softn-connect .softn-consent-list { margin-top: 1rem; }
  .softn-connect .softn-consent-row-text { overflow-wrap: anywhere; }
`;

const words = (fields: readonly string[]): string => fields.map((field) => field.replace(/_/g, ' ')).join(', ');

/** An app's own words, which cannot run into SoftN's or turn them round. */
const Said = ({ children }: { children: string }): React.ReactElement => <bdi>{children}</bdi>;

/** `asking`: a question, which a game that holds the mouse lets go of it for. */
function Dialog({ title, asking, onClose, children }: { title: React.ReactNode; asking?: boolean; onClose(): void; children: React.ReactNode }): React.ReactElement {
  const id = useId();
  const card = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    heading.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      // A tab that is not shown stays mounted: a key there is for the app on screen.
      if (!card.current?.checkVisibility()) return;
      if (event.key === 'Escape') { event.preventDefault(); close.current(); return; }
      if (event.key !== 'Tab') return;
      const all = [...card.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)')];
      const [first, last] = [all[0], all.at(-1)];
      if (event.shiftKey ? document.activeElement === first || document.activeElement === heading.current : document.activeElement === last) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      if (opener?.isConnected) opener.focus();
    };
  }, []);
  return (
    <div className="softn-consent-overlay softn-connect" data-softn-consent={asking ? 'asking' : ''}>
      <style dangerouslySetInnerHTML={{ __html: STYLES }} />
      <div ref={card} className="softn-consent-dialog" role="dialog" aria-modal="true" aria-labelledby={id}>
        <h2 id={id} ref={heading} tabIndex={-1}>{title}</h2>
        {children}
      </div>
    </div>
  );
}

/** What tells an app from another with its name. The name is the app's to choose, and this is not. */
function whichIs({ version, directorySlug, linked, lastOpened }: CachedApp): string {
  const from = directorySlug ? `from the directory (${directorySlug})` : linked ? 'opened from a link' : 'opened from a file';
  return `Version ${version}, ${from}. Last opened ${whenOf(lastOpened)}.`;
}

export function AskConnection({ appName, online, asked: { use, apps }, onAnswer }: {
  appName: string;
  /** It may use the internet: what it reads can leave the device. */
  online: boolean;
  asked: AskedConnection;
  onAnswer(app: CachedApp | null): void;
}): React.ReactElement {
  const usable = apps.filter(({ problem }) => !problem);
  // Of several, none is chosen for the person.
  const [chosen, setChosen] = useState(apps.length === 1 ? usable[0]?.app.origin : undefined);
  const group = useId();
  const provider = usable.find(({ app }) => app.origin === chosen)?.app;
  // It comes up where the app is: a press on its way to that may put the question away, and may not answer yes to it.
  const [guarded, setGuarded] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setGuarded(false), ASK_GUARD_MS);
    return () => clearTimeout(timer);
  }, []);
  const [only] = apps;
  return (
    <Dialog asking title={apps.length > 1 ? <>Let <Said>{appName}</Said> use another app?</> : <>Let <Said>{appName}</Said> use <Said>{only.app.name}</Said>?</>} onClose={() => onAnswer(null)}>
      {use.why && <><p>Its reason, in its own words:</p><blockquote><Said>{use.why}</Said></blockquote></>}
      {apps.length > 1 ? <fieldset>
        <legend>Which app has your {use.module.replace(/-/g, ' ')}?</legend>
        {apps.map(({ app, problem }) => (
          <label key={app.origin} className="softn-consent-row">
            <input type="radio" name={group} checked={app.origin === chosen} disabled={Boolean(problem)} onChange={() => setChosen(app.origin)} />
            <span className="softn-consent-row-text">
              <span className="softn-consent-row-label"><Said>{app.name}</Said></span>
              <span className="softn-consent-row-desc" style={{ display: 'block' }}>{whichIs(app)}{problem && ` It cannot be used. ${problem}`}</span>
            </span>
          </label>
        ))}
      </fieldset> : <p><Said>{only.app.name}</Said>: {whichIs(only.app)}{only.problem && ` It cannot be used. ${only.problem}`}</p>}
      <ul className="softn-consent-list">
        {use.read.length > 0 && <li className="softn-consent-row"><div className="softn-consent-row-text"><div className="softn-consent-row-label">It reads these fields of all {use.module.replace(/-/g, ' ')}</div><div className="softn-consent-row-desc">{words(use.read)}</div></div></li>}
        {use.send.length > 0 && <li className="softn-consent-row"><div className="softn-consent-row-text"><div className="softn-consent-row-label">It sends these to {provider ? <Said>{provider.name}</Said> : 'that app'}</div><div className="softn-consent-row-desc">{words(use.send)}</div></div></li>}
      </ul>
      <p>It gets these fields only. The other app’s other data and its databases stay its own.{online ? ' It can use the internet, so what it reads can leave this device.' : ''} You can take this back under “Connections” in the app’s menu.</p>
      <div className="softn-consent-dialog-actions" style={{ marginTop: '1.25rem' }}>
        <button type="button" className="softn-consent-btn softn-consent-later" onClick={() => onAnswer(null)}>Not now</button>
        <button type="button" className="softn-consent-btn softn-consent-allow" disabled={guarded || !provider} onClick={() => { if (provider) onAnswer(provider); }}>Allow</button>
      </div>
    </Dialog>
  );
}

export function ConnectionList({ app, appName, onClose }: { app: string; appName: string; onClose(): void }): React.ReactElement {
  // One line for an app that uses another, whatever versions of it were allowed to.
  const [grants, setGrants] = useState<(store.Grant & { waiting: number })[]>();
  const [problem, setProblem] = useState('');
  const read = async () => {
    try {
      const lines = new Map((await store.grantsOf(app)).sort((a, b) => a.at - b.at).map((grant) => [`${grant.sender}|${grant.module}|${grant.provider}`, grant]));
      setGrants(await Promise.all([...lines.values()].map(async (grant) => ({ ...grant, waiting: await store.waitingOf(grant) }))));
    } catch { setProblem('What was allowed could not be read from this browser’s storage.'); }
  };
  useEffect(() => { void read(); }, [app]); // eslint-disable-line react-hooks/exhaustive-deps -- `read` is of this app
  const takeBack = async (grant: store.Grant) => {
    try { await store.revoke(grant); await read(); } catch { setProblem('It could not be taken back. Try again.'); }
  };
  return (
    <Dialog title={<>Connections of <Said>{appName}</Said></>} onClose={onClose}>
      {grants?.length === 0 && <p>It uses no other app, and no other app uses it.</p>}
      <ul className="softn-consent-list">
        {grants?.map((grant) => (
          <li key={grant.key} className="softn-consent-row">
            <div className="softn-consent-row-text">
              <div className="softn-consent-row-label"><Said>{grant.consumerName}</Said> uses <Said>{grant.providerName}</Said></div>
              {grant.read.length > 0 && <div className="softn-consent-row-desc">Reads {words(grant.read)}</div>}
              {grant.send.length > 0 && <div className="softn-consent-row-desc">Sends {words(grant.send)}</div>}
              {grant.waiting > 0 && <div className="softn-consent-row-desc">{grant.waiting === 1 ? 'One thing it sent has' : `${grant.waiting} things it sent have`} not arrived. Taking this back drops {grant.waiting === 1 ? 'it' : 'them'}.</div>}
            </div>
            <button type="button" className="softn-consent-btn softn-consent-later" aria-label={`Take back what ${grant.consumerName} may do with ${grant.providerName}`} onClick={() => { void takeBack(grant); }}>Take back</button>
          </li>
        ))}
      </ul>
      {problem && <p role="alert">{problem}</p>}
      <div className="softn-consent-dialog-actions"><button type="button" className="softn-consent-btn softn-consent-later" onClick={onClose}>Close</button></div>
    </Dialog>
  );
}
