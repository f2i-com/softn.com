import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessError, permissions, type Authority, type EditSession } from '../../lib/editSessions';

export const errorText = (error: unknown) => error instanceof AccessError ? error.message :
  'The directory did not respond. Check the current state before trying again.';

export function useLive<T>(client: Authority, verb: 'manage' | 'status', end: (reason: string) => void) {
  const [snapshot, setSnapshot] = useState<T>();
  const [error, setError] = useState('');
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    if (client.signal.aborted) return;
    const id = ++sequence.current;
    try {
      const next = await client.post<T>(verb);
      if (client.signal.aborted || sequence.current !== id) return;
      setSnapshot(next);
      setError('');
    } catch (err) {
      if (client.signal.aborted || sequence.current !== id) return;
      if (err instanceof AccessError && [401,403,404,410].includes(err.status)) end('Access ended. The session expired or was revoked.');
      else setError(errorText(err));
    }
  }, [client, verb, end]);
  useEffect(() => {
    let done = false, timer: number;
    const poll = async () => {
      if (!document.hidden) await refresh();
      if (!done) timer = window.setTimeout(poll, 4000);
    };
    void poll();
    const visible = () => { if (!document.hidden) void refresh(); };
    document.addEventListener('visibilitychange', visible);
    return () => {
      done = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [refresh]);
  return { snapshot, refresh, error };
}

export function Expiry({ expires }: {expires: number}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil(expires - now / 1000));
  return <time className="ea-time" title={new Date(expires * 1000).toLocaleString()}>
    {seconds ? Math.floor(seconds / 60) + 'm ' + String(seconds % 60).padStart(2, '0') + 's left' : 'Expired'}
  </time>;
}

export function Activity({items}: {items: EditSession['activity']}) {
  if (!items?.length) return <p className="ea-note">No activity recorded.</p>;
  return <ol className="ea-log">{items.slice().reverse().map(({time, name, slug, version, status}, index) =>
    <li key={index}><time>{new Date(time * 1000).toLocaleTimeString()}</time> <code>{name}</code> {slug}
      {version === 0 ? ' (new app)' : version !== undefined && (
        name === 'publish_version' && status !== 'completed' ? ' from v' + version : ' v' + version
      )} · {status}</li>)}
  </ol>;
}

export function SessionInfo({session}: {session: EditSession}) {
  return <>
    <div className="ea-row">
      <strong><bdi>{session.client}</bdi></strong>
      <span className="ea-chip">{session.transport === 'mcp' ? 'Remote MCP' : 'WebMCP'}</span>
      <Expiry expires={session.expires} />
    </div>
    <dl className="ea-table">
      <dt>Session</dt><dd><code>{session.id}</code></dd>
      {session.oauthClientId && <><dt>OAuth client</dt><dd><code>{session.oauthClientId}</code></dd></>}
      {session.idleExpires < session.expires && <>
        <dt>Idle cutoff</dt><dd>{new Date(session.idleExpires * 1000).toLocaleTimeString()}</dd>
      </>}
      {session.project ? <><dt>Project</dt><dd><bdi>{session.project.name}</bdi> · {session.project.id.slice(0,8)}</dd></> :
        <><dt>Apps</dt><dd>{session.apps === '*' ? 'All apps' : session.apps.join(', ') || 'New apps only'}</dd></>}
      <dt>Access</dt><dd>{session.purpose === 'checkpoint' ? 'Read source and save checkpoints' :
        session.purpose === 'studio-app' ? 'Submit one new app with custom code' :
        session.purpose === 'studio-game' ? 'Submit one new scripted game' :
        session.purpose === 'studio' ? 'Submit one new game' : session.scopes.map(scope => permissions[scope]).join(' · ')}</dd>
      <dt>Live changes</dt><dd className={session.autonomous ? 'ea-danger' : ''}>
        {!session.scopes.some(s => ['publish', 'listing', 'unpublish'].includes(s)) ? 'None permitted' :
          session.autonomous ? 'Delegated to the agent' : 'Owner approval required'}</dd>
    </dl>
    {(session.activity?.length ?? 0) > 0 && <details>
      <summary>Recent activity ({session.activity.length})</summary>
      <Activity items={session.activity} />
    </details>}
  </>;
}
