import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { login, pair, type Access, type Authority, type Pairing } from '../lib/editSessions';
import { copyText } from '../lib/share';
import { OwnerPanel } from '../components/agent/OwnerPanel';
import { AgentWorkspace } from '../components/agent/AgentWorkspace';
import { errorText, Expiry } from '../components/agent/session';
import './agent.css';

function CopyAddress({ path, label }: {path: string; label: string}) {
  const [copied, setCopied] = useState<boolean>();
  const url = location.origin + path;
  return <div className="ea-address">
    <code>{url}</code>
    <button className="cta" onClick={async () => setCopied(await copyText(url))}>
      {copied ? 'Copied' : label}
    </button>
    {copied === false && <span role="status">Select the address to copy it.</span>}
  </div>;
}

function Instructions({connect}: {connect: boolean}) {
  return <aside className="ea-card ea-guide">
    <h2>{connect ? 'Pair with the owner' : 'Invite a browser agent'}</h2>
    <ol>
      <li>{connect ? 'Request access here and share the pairing code and request ID with the directory owner.'
        : 'Give your agent the address below. Ask it to request access and share its code and request ID.'}</li>
      <li>The owner opens <code>{location.origin}/agent</code> on a separate trusted device or browser profile.</li>
      <li>Compare the request ID and client before granting access. Keep the owner password private.</li>
    </ol>
    {!connect && <CopyAddress path="/agent?connect=1" label="Copy agent link" />}
    <details>
      <summary>Connect through Remote MCP</summary>
      <p>Add this server in an MCP client with OAuth support. Start authorization in the client, then have the owner review the request in a trusted browser.</p>
      <CopyAddress path="/api/admin/mcp" label="Copy server URL" />
      <p>The client handles OAuth. Never paste a password or token into chat.</p>
    </details>
  </aside>;
}

export default function AgentPage() {
  const connect = new URLSearchParams(location.search).get('connect') === '1';
  const safe = window.top === window && window.isSecureContext && Boolean(crypto.subtle);
  const [current, setCurrent] = useState<{connection: Authority; access?: Access}>();
  const [pending, setPending] = useState<Pairing>();
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState('');
  const password = useRef<HTMLInputElement>(null);
  const owner = useRef<AbortController>();
  const end = useCallback((reason: string) => {
    owner.current?.abort();
    owner.current = undefined;
    setCurrent(undefined);
    setPending(undefined);
    setWorking(false);
    setMessage(reason);
  }, []);
  useLayoutEffect(() => {
    document.title = connect ? 'Connect an agent — SoftN' : 'Agent access — SoftN';
    document.head.querySelector('meta[name=robots]')?.setAttribute('content', 'noindex,nofollow');
    document.documentElement.removeAttribute('data-softn-booting');
    const exit = () => {
      if (password.current) password.current.value = '';
      end('Access ended when this page closed.');
    };
    window.addEventListener('pagehide', exit);
    return () => {
      window.removeEventListener('pagehide', exit);
      owner.current?.abort();
    };
  }, [connect, end]);
  useLayoutEffect(() => {
    if (!current) return;
    const ms = current.connection.expires * 1000 - Date.now();
    const timer = window.setTimeout(() => end('This session expired.'), Math.max(0, ms));
    return () => clearTimeout(timer);
  }, [current, end]);

  async function begin() {
    if (!safe || owner.current) return;
    const lifetime = owner.current = new AbortController();
    const { signal } = lifetime;
    setMessage('');
    setWorking(true);
    try {
      const result = connect
        ? pair(signal, request => { if (!signal.aborted) setPending(request); })
        : login(password.current!.value, signal).then(connection => ({ connection }));
      if (password.current) password.current.value = '';
      const opened = await result;
      if (!signal.aborted) {
        setPending(undefined);
        setCurrent(opened);
        setWorking(false);
      }
    } catch (err) {
      if (!signal.aborted) end(errorText(err));
    }
  }

  return <main className="ea" id="main">
    <header className="ea-head">
      <a href="/" aria-label="SoftN home"><img src="/favicon.svg" width="32" height="32" alt="" />SoftN</a>
      <span>{connect ? 'Browser agent' : 'Owner console'}</span>
      {current && <button className="cta" onClick={() => end(connect ? 'This session ended.' : 'Signed out. Active agents keep their grants until revoked or expired.')}>
        {connect ? 'End access' : 'Sign out'}</button>}
    </header>
    <div className="ea-body">
      <h1>{connect ? 'Agent workspace' : 'Agent access'}</h1>
      {!safe ? <p role="alert">Open this page directly in a secure browser tab using HTTPS.</p> :
        current ? current.access ? <AgentWorkspace client={current.connection} initial={current.access} end={end} />
          : <OwnerPanel client={current.connection} end={end} /> :
        <div className="ea-grid">
          <section className="ea-card">
            <h2>{pending ? 'Waiting for approval' : connect ? 'Request temporary access' : 'Owner sign in'}</h2>
            {message && <p role="status">{message}</p>}
            {pending ? <>
              <p>Pairing code</p>
              <strong className="ea-code" role="status">{pending.code}</strong>
              <Expiry expires={pending.expires} />
              <p>Compare this request ID with the owner.</p>
              <code>{pending.id}</code>
              <p>Keep this tab open. Access starts only after approval.</p>
              <button className="cta" onClick={() => end('Pairing cancelled.')}>Cancel pairing</button>
            </> : connect ? <>
              <p>This page starts with no app access. After approval, use WebMCP or run the same tools here. Closing this tab ends the browser session.</p>
              <button className="cta cta-primary" disabled={working} onClick={begin}>
                {working ? 'Requesting…' : 'Request access'}</button>
            </> : <>
              <p>Review requests, choose exactly what an agent can change and revoke access at any time.</p>
              <form onSubmit={event => { event.preventDefault(); void begin(); }} autoComplete="off">
                <label>Owner password<input ref={password} type="password" autoComplete="off" required maxLength={512} disabled={working} /></label>
                <button className="cta cta-primary" disabled={working}>{working ? 'Signing in…' : 'Sign in'}</button>
              </form>
              <p className="ea-note">Use a trusted browser the agent cannot control. Owner sign-in lasts 15 minutes. No agent tools run on this page.</p>
            </>}
          </section>
          <Instructions connect={connect} />
        </div>}
    </div>
  </main>;
}
