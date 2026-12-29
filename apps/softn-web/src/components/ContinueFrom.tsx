import React, { useEffect, useRef, useState } from 'react';

/** An earlier version of an app that kept data, and what to do with the answer. */
export interface ContinueRequest {
  /** The earlier version, as its manifest calls it. */
  version: string;
  /** The person went back to that version from this one, and this one is at the address still: which of the two, and nothing is copied. */
  wentBack?: boolean;
  /** What would come along, and what this version does to it, in sentences. */
  preview?: () => Promise<string[]>;
  /** Bring its data (true) or start afresh. Answers with what went wrong, where something did. */
  answer: (bring: boolean, signal?: AbortSignal) => Promise<string | undefined>;
}

const STYLES = `
  .softn-continue {
    display: flex;
    align-items: safe center;
    justify-content: center;
    position: absolute;
    inset: 0;
    overflow: auto;
    padding: 1.25rem;
    background: var(--ink);
    color: var(--paper);
    font-family: var(--body);
    outline: none;
  }
  .softn-continue > div { width: min(27rem, 100%); }
  .softn-continue h2 { margin: 0; font: 700 1.5rem/1.2 var(--display, var(--body)); letter-spacing: -.02em; text-wrap: balance; }
  .softn-continue p { margin: .75rem 0 0; color: var(--dim); font-size: .95rem; line-height: 1.55; }
  .softn-continue ul { margin: .75rem 0 0; padding-left: 1.1rem; color: var(--dim); font-size: .95rem; line-height: 1.55; }
  .softn-continue p[role=alert] { color: var(--paper); }
  .softn-continue-choices { display: flex; flex-wrap: wrap; gap: .625rem; margin-top: 1.25rem; }
  .softn-continue button {
    min-height: 2.75rem;
    padding: 0 1.125rem;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: transparent;
    color: var(--paper);
    font: inherit;
    font-size: .95rem;
    font-weight: 600;
    cursor: pointer;
  }
  .softn-continue button:hover { border-color: var(--dimmer); background: var(--ink-3); }
  .softn-continue button:first-child { border-color: var(--paper); background: var(--paper); color: var(--ink); }
  .softn-continue button:first-child:hover { background: var(--invert-hover); }
  .softn-continue button:focus-visible { outline: 2px solid var(--focus, var(--paper)); outline-offset: 2px; }
  .softn-continue button:disabled { opacity: .6; cursor: default; }
`;

/**
 * Asked once, in an update's own tab and before it starts: whether to go on with what the version
 * before it saved. The app is not running yet, so nothing is replaced under it.
 */
export function ContinueFrom({
  tabId,
  appName,
  version,
  active,
  request,
}: {
  tabId: string;
  appName: string;
  /** The version being opened. */
  version?: string;
  active: boolean;
  request: ContinueRequest;
}): React.ReactElement {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [coming, setComing] = useState<string[]>([]);
  const bringing = useRef<AbortController | null>(null);
  const first = useRef<HTMLButtonElement>(null);
  const { preview, wentBack } = request;
  useEffect(() => {
    let left = false;
    // Not read: it is said when they ask for it, and it is read again.
    preview?.().then((said) => { if (!left) setComing(said); }, () => {});
    return () => { left = true; };
  }, [preview]);
  // Its tab was closed meanwhile. What had come goes again.
  useEffect(() => () => bringing.current?.abort(), []);
  useEffect(() => {
    if (active) first.current?.focus();
  }, [active]);
  const answer = (bring: boolean): void => {
    setBusy(true);
    setProblem(undefined);
    const call = (bringing.current = new AbortController());
    void request.answer(bring, call.signal).then((failed) => {
      if (bringing.current === call) bringing.current = null;
      setProblem(failed);
      setBusy(false);
    });
  };
  // Two builds may bear one number. "Version 1.0.0" of both would say nothing.
  const earlier = version && version !== request.version ? `Version ${request.version}` : 'An earlier version';
  return (
    <section
      className="softn-continue"
      data-softn-tab={tabId}
      tabIndex={-1}
      aria-labelledby={`softn-continue-${tabId}`}
      style={active ? undefined : { display: 'none' }}
    >
      <style dangerouslySetInnerHTML={{ __html: STYLES }} />
      <div>
        <h2 id={`softn-continue-${tabId}`}>{wentBack ? `You went back to version ${request.version}` : `${appName} has been updated`}</h2>
        {wentBack ? (
          <p>
            This address has the newer {version ? `version ${version}` : 'version'}. Each of the two has its own saved data on this device.
          </p>
        ) : (
          <p>
            {earlier} saved data on this device. Continue with it, or start fresh? The earlier data stays in Home either way, and you can go back to it.
          </p>
        )}
        {coming.length > 0 && <ul>{coming.map((said) => <li key={said}>{said}</li>)}</ul>}
        {problem && <p role="alert">{problem}</p>}
        <div className="softn-continue-choices">
          <button ref={first} type="button" disabled={busy} onClick={() => answer(true)}>
            {busy ? 'One moment…' : wentBack ? `Open version ${request.version}` : 'Continue with my data'}
          </button>
          {busy && !wentBack ? (
            <button type="button" onClick={() => bringing.current?.abort()}>Cancel</button>
          ) : (
            <button type="button" disabled={busy} onClick={() => answer(false)}>
              {wentBack ? `Use version ${version ?? 'this one'}` : 'Start fresh'}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
