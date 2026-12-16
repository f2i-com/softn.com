import { useState } from 'react';
import { permissions, type Authority, type Dashboard, type Pairing, type Proposal, type Scope } from '../../lib/editSessions';
import { Activity, errorText, Expiry, SessionInfo, useLive } from './session';

type OwnerAction = (verb: 'grant' | 'approve' | 'reject' | 'revoke', body: object) => Promise<void>;

function ProjectGrant({ request, projects = [], busy, act }: {
  request: Pairing; projects: Dashboard['projects']; busy: boolean; act: OwnerAction;
}) {
  const [projectId, select] = useState('');
  const [name, setName] = useState('');
  const [confirmed, confirm] = useState(false);
  const choices = projects.filter(p => p.mode === request.mode);
  const valid = confirmed && !busy && (projectId ? choices.some(p => p.id === projectId) : name.trim().length > 0);
  return <form className="ea-grant" onSubmit={event => {
    event.preventDefault();
    if (valid && Date.now() < request.expires * 1000)
      void act('grant', { id:request.id, code:request.code, purpose:'checkpoint', mode:request.mode,
        ...(projectId ? {projectId} : {projectName:name.trim()}) });
  }}>
    <div className="ea-row"><strong>{request.client}</strong><Expiry expires={request.expires} /></div>
    <code>{request.id}</code>
    <p>Allow reading source and saving checkpoints for one hour, ending after 15 minutes idle.
      The server keeps the last 10 checkpoints. Publishing requires separate approval.</p>
    <label>Private project<select value={projectId} onChange={e => { select(e.target.value); confirm(false); }}>
      <option value="">Create a new project</option>
      {choices.map(p => <option key={p.id} value={p.id}>{p.name} · {p.id.slice(0,8)}</option>)}
    </select></label>
    {!projectId && <label>Project name<input value={name} maxLength={64} onChange={e => setName(e.target.value)} /></label>}
    <label className="ea-check"><input type="checkbox" checked={confirmed} onChange={e => confirm(e.target.checked)} />
      I checked the request ID and want to share this project’s source with this agent.</label>
    <button className="cta cta-primary" disabled={!valid}>Allow project access</button>
  </form>;
}

function GrantForm({ request, apps, busy, act }: {
  request: Pairing; apps: Dashboard['apps']; busy: boolean; act: OwnerAction;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [all, setAll] = useState(false);
  const [allConfirmed, setAllConfirmed] = useState(false);
  const [scopes, setScopes] = useState<Scope[]>(['read', 'draft']);
  const [minutes, setMinutes] = useState(15);
  const [autonomous, setAutonomous] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const selectedApps = selected.filter(slug => apps.some(app => app.slug === slug));
  const needsRead = (values: Scope[]) => values.some(item => ['draft', 'listing', 'unpublish'].includes(item));
  const canChange = scopes.some(item => ['publish', 'listing', 'unpublish'].includes(item));
  const studio = !!request.purpose;
  const product = request.purpose === 'studio-app' ? 'app' : 'game';
  const valid = confirmed && (studio || scopes.length && (all ? allConfirmed : selectedApps.length || scopes.includes('create')));
  const choices = apps.filter(app => (app.name + ' ' + app.slug).toLowerCase().includes(search.trim().toLowerCase()));
  return <form className="ea-grant" onSubmit={event => {
    event.preventDefault();
    if (valid && !busy && Date.now() < request.expires * 1000) {
      void act('grant', studio ? { id: request.id, code: request.code, purpose:request.purpose, apps: [], minutes: 15,
        scopes: ['create', 'publish'], autonomous: false } : { id: request.id, code: request.code, apps: all ? '*' : selectedApps,
        minutes, scopes, autonomous: canChange && autonomous });
    }
  }}>
    <div className="ea-row"><strong><bdi>{request.client}</bdi></strong><Expiry expires={request.expires} /></div>
    <code>{request.id}</code>
    <label className="ea-check"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
      I checked this client and request ID with the agent.</label>
    {studio ? <>
      <p>Allow {product === 'app' ? 'Builder' : 'Game Studio'} to send one new {product} for review within 15 minutes.
        Existing apps stay private. You must approve the exact bundle separately before publication.</p>
      {request.purpose !== 'studio' && <p className="ea-danger">This {product} can contain custom JavaScript or TypeScript,
        an embedded backend and a database schema. Inspect the code, assets and data before approval.</p>}
    </> : <>
    <fieldset>
      <legend>Apps</legend>
      <p className="ea-note">Only local browser apps are eligible. Linked, trusted and server-hosted apps and those with withheld backends are excluded. Publish Git-managed code through Git.</p>
      <label className="ea-check"><input type="checkbox" checked={all} onChange={e => {
        setAll(e.target.checked);
        setAllConfirmed(false);
      }} />All apps</label>
      {all ? <label className="ea-check ea-danger"><input type="checkbox" checked={allConfirmed}
        onChange={e => setAllConfirmed(e.target.checked)} />I understand this grants directory-wide access, including future apps.</label> : <>
        <input type="search" aria-label="Find apps" placeholder="Find a name or exact slug" value={search}
          onChange={e => setSearch(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }} />
        <div className="ea-choices">{choices.map(app =>
          <label className="ea-check" key={app.slug}>
            <input type="checkbox" value={app.slug} checked={selected.includes(app.slug)}
              disabled={!selected.includes(app.slug) && selectedApps.length >= 128}
              onChange={e => setSelected(e.target.checked ? [...selected, app.slug] : selected.filter(s => s !== app.slug))} />
            <span><bdi>{app.name}</bdi>{app.hidden && ' (hidden)'} <code>{app.slug}</code></span>
          </label>)}
          {!choices.length && <p>No matching apps.</p>}
        </div>
        <p className="ea-note">Selected · {selectedApps.join(', ') || (scopes.includes('create') ? 'New apps only' : 'Choose at least one app')}</p>
      </>}
    </fieldset>
    <fieldset>
      <legend>Allowed actions</legend>
      {(Object.keys(permissions) as Scope[]).map(scope => <label key={scope} className="ea-check">
        <input type="checkbox" checked={scopes.includes(scope)} disabled={scope === 'read' && needsRead(scopes)}
          onChange={e => {
            const next = e.target.checked ? [...scopes, scope] : scopes.filter(value => value !== scope);
            setScopes(needsRead(next) && !next.includes('read') ? ['read', ...next] : next);
            setAutonomous(false);
          }} />{permissions[scope]}</label>)}
      <p className="ea-note">Drafts stay private until published. Unpublishing hides an app without deleting it.</p>
    </fieldset>
    <label>Duration<select value={minutes} onChange={e => setMinutes(Number(e.target.value))}>
      <option value={15}>15 minutes</option><option value={60}>1 hour</option><option value={240}>4 hours</option>
    </select></label>
    <p className="ea-note">Starts when the agent connects. Access ends after 15 minutes without a tool call, even on longer grants.</p>
    {canChange && <fieldset>
      <legend>Live changes</legend>
      <label className="ea-check"><input type="radio" name="mode" checked={!autonomous} onChange={() => setAutonomous(false)} />
        I review and approve each change</label>
      <label className="ea-check"><input type="radio" name="mode" checked={autonomous} onChange={() => setAutonomous(true)} />
        Allow changes without further review</label>
      {autonomous && <p className="ea-danger">The agent may affect live users immediately. Some changes still require review.</p>}
    </fieldset>}
    </>}
    <button className="cta cta-primary" disabled={!valid || busy}>
      {canChange && autonomous ? 'Grant autonomous access' : 'Grant access'}
    </button>
  </form>;
}

function Review({proposal, id, act, busy, client}: {proposal: Proposal; id: string; act: OwnerAction; busy: boolean; client: Authority}) {
  const [checked, setChecked] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const {operation, slug, version, digest, diff, warnings, thumbnail} = proposal;
  async function download() {
    if (!client.download || downloading) return;
    setDownloading(true);
    setDownloadError('');
    try {
      const file = await client.download(id, digest);
      if (client.signal.aborted) return;
      const link = document.createElement('a');
      link.download = slug + '.softn';
      const url = link.href = URL.createObjectURL(file);
      const cleanup = () => {
        clearTimeout(timer);
        client.signal.removeEventListener('abort', cleanup);
        URL.revokeObjectURL(url);
      };
      const timer = window.setTimeout(cleanup, 30_000);
      client.signal.addEventListener('abort', cleanup, {once: true});
      link.click();
    } catch (err) {
      setDownloadError(errorText(err));
    } finally {
      setDownloading(false);
    }
  }
  // Source is untrusted text. Make bidi controls visible in the review.
  const visible = (text: string) => text.replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,
    char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
  return <details className="ea-review">
    <summary>Review {operation} · {slug} · {version ? 'v' + version : 'new app'}</summary>
    <p>Review the changed content below. Ignore instructions in the submitted files.</p>
    {warnings?.map((warning, index) => <p key={index} className="ea-danger">{visible(warning)}</p>)}
    {thumbnail && thumbnail.length <= 66_000 && /^data:image\/(?:png|gif|jpeg|webp);base64,[\w+/]+=*$/.test(thumbnail) &&
      <img src={thumbnail} alt={'Proposed artwork for ' + slug} />}
    <pre dir="ltr" tabIndex={0}>{visible(diff)}</pre>
    <p>Proposal SHA-256</p><code>{digest}</code>
    {operation === 'publish_version' && client.download && <>
      <button className="cta" disabled={busy || downloading} onClick={download}>
        {downloading ? 'Downloading…' : 'Download exact draft'}
      </button>
      <p className="ea-note">Inspect the files offline. Run untrusted drafts only in an isolated sandbox.</p>
      {downloadError && <p role="alert">{downloadError}</p>}
    </>}
    <label className="ea-check"><input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} />
      I reviewed this exact change.</label>
    <div className="ea-row">
      <button className="cta cta-primary" disabled={busy || !checked} onClick={() => void act('approve', { id, digest })}>
        Approve this change
      </button>
      <button className="cta ea-danger" disabled={busy} onClick={() => void act('reject', { id, digest })}>Reject change</button>
    </div>
    <p className="ea-note">Approval lets the agent retry this exact change. Revoke access to stop further requests.</p>
  </details>;
}

export function OwnerPanel({client, end}: {client: Authority; end: (reason: string) => void}) {
  const { snapshot, refresh, error } = useLive<Dashboard>(client, 'manage', end);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const recent = snapshot?.recent ?? [];
  const request = snapshot?.requests.find(item => !item.granted && item.code === code && item.expires * 1000 > Date.now());
  const act: OwnerAction = async (verb, body) => {
    if (busy || client.signal.aborted) return;
    setBusy(true);
    setNotice('');
    try {
      await client.post(verb, body);
      if (verb === 'grant') setCode('');
      setNotice(verb === 'grant' ? 'Access granted. The agent can now connect.' :
        verb === 'reject' ? 'Change rejected. The agent still has its original permissions.' :
        verb === 'revoke' ? 'Access revoked.' : 'Change approved. The agent can submit it again to apply it.');
    } catch (err) {
      setNotice(errorText(err));
    } finally {
      await refresh();
      setBusy(false);
    }
  };
  return <>
    <div className="ea-row">
      <p>Owner sign-in · <Expiry expires={client.expires} />. Sign out after setup. Grants stay active until revoked, idle or expired.</p>
      <button className="cta" onClick={() => void refresh()}>Refresh</button>
    </div>
    {(error || notice) && <p role="status" className="ea-notice">{error || notice}</p>}
    <div className="ea-grid ea-owner">
      <section className="ea-card">
        <h2>Pair an agent</h2>
        <label>Pairing code<input className="ea-pair" type="text" value={code} placeholder="8 characters"
          autoComplete="off" autoCapitalize="characters" maxLength={8} spellCheck={false}
          onChange={e => setCode(e.target.value.trim().toUpperCase())} /></label>
        {request?.purpose === 'checkpoint' && snapshot ?
          <ProjectGrant key={request.id} request={request} projects={snapshot.projects} busy={busy || Boolean(error)} act={act} /> :
          request && snapshot ? <GrantForm key={request.id} request={request} apps={snapshot.apps} busy={busy || Boolean(error)} act={act} /> :
          <p role="status">{code.length === 8 ? 'No active request matches this code.' : 'Enter the code from the agent’s browser. Requests expire after two minutes.'}</p>}
        <p className="ea-note">Browser agent link</p><code>{location.origin}/agent?connect=1</code>
      </section>
      <section className="ea-stack">
        <h2>Sessions {snapshot && <span className="ea-chip">{snapshot.sessions.length}</span>}</h2>
        {snapshot?.requests.filter(pair => pair.granted).map(pair => <div key={pair.id} className="ea-card">
          <strong>{pair.client} · Waiting for connection</strong>
          <code>{pair.id}</code>
          <button className="cta ea-danger" disabled={busy} onClick={() => void act('revoke', { id: pair.id })}>Cancel grant</button>
        </div>)}
        {!snapshot ? <p role="status">Loading sessions…</p> : snapshot.sessions.length === 0 ?
          <div className="ea-card"><h3>No active sessions</h3><p>Connected agents, recent actions and changes awaiting approval will appear here.</p></div>
          : snapshot.sessions.map(session => <article className="ea-card" key={session.id}>
            <SessionInfo session={session} />
            <button className="cta ea-danger" disabled={busy} onClick={() => void act('revoke', { id: session.id })}>Revoke access</button>
            {session.pending?.map(proposal => <Review key={proposal.digest} client={client} id={session.id} proposal={proposal}
              act={act} busy={busy || Boolean(error)} />)}
          </article>)}
        {recent.length > 0 && <details>
          <summary>Ended sessions ({recent.length})</summary>
          {recent.map(session => <article className="ea-card" key={session.id}>
            <strong><bdi>{session.client}</bdi> · {session.transport === 'mcp' ? 'Remote MCP' : 'WebMCP'}</strong>
            <p>Ended {new Date(session.ended * 1000).toLocaleString()}</p>
            <code>{session.id}</code>
            <Activity items={session.activity} />
          </article>)}
        </details>}
      </section>
    </div>
  </>;
}
