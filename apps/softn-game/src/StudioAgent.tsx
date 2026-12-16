import { useLayoutEffect, useRef, useState } from 'react';
import { randomUUID } from '@softn/bundle-format/crypto';
import type { GameProject } from '@softn/game';
import type { HostTool } from '@softn/runtime-shell/webmcp';
import type { StudioPurpose } from '@softn/runtime-shell/agentAccess';
import { sourceArchive, type Sources } from './studioFiles';
import { download } from './projectState';
import { StudioDialog } from './StudioDialog';
import { createStudioTools, type StudioView } from './studioTools';
import './studioAgent.css';

const phaseNames: Record<string, string> = {
  empty:'Waiting for a design', designed:'Ready to playtest', playing:'Playtest in progress',
  won:'Playtest completed', pairing:'Waiting for the owner', paired:'Ready to submit',
  staged:'Draft uploaded', pending_approval:'Waiting for approval', published:'Published', expired:'Review ended',
  approved:'Approved for publication', rejected:'Owner declined this submission',
  editing:'Editing source', built:'Ready to test', testing:'App test in progress', tested:'App state verified',
};

function example(tool: HostTool, view: StudioView) {
  const defaults: Record<string, unknown> = {
    requestId: 'manual-' + randomUUID(), mount:view.simulation?.mount,
    expectedRevision:tool.name.startsWith('softn_studio_') ? view.revision : view.simulation?.revision,
    design:view.draft?.design ?? {name:'Ember Path', pickups:[{id:'ember', x:0, z:-3}]},
    action:'game.interact', args:{target:''}, ticks:60, inputs:['forward'],
    author:'', description:'', slug:'', digest:view.review.digest,
    category:view.review.categories?.[0], template:'starter', name:'New project',
    path:view.sources?.keys().next().value, offset:0, changes:[{path:'', mode:'write', text:''}],
    expected:{}, gameRevision:view.simulation?.revision, id:view.storage?.latest, base:view.storage?.latest ?? '', label:'Working draft',
  };
  const required = tool.inputSchema.required as string[];
  const fields = tool.name === 'softn_advance' ? [...required, 'inputs'] : required;
  return JSON.stringify(Object.fromEntries(fields.map(key => [key, defaults[key] ?? ''])), null, 2);
}

function ManualTools({view}: {view: StudioView}) {
  const [name, select] = useState('');
  const [input, setInput] = useState<string>();
  const [result, setResult] = useState('');
  const tool = view.tools.find(t => t.name === name) ?? view.tools[0];
  const value = input ?? example(tool, view);
  return <details className="sa-manual">
    <summary>Run tools manually</summary>
    <label>Tool<select value={tool.name} onChange={e => {
      select(e.target.value);
      setInput(undefined);
      setResult('');
    }}>{view.tools.map(t => <option key={t.name}>{t.name}</option>)}</select></label>
    <p>{tool.description}</p>
    <details><summary>Input schema</summary><pre>{JSON.stringify(tool.inputSchema, null, 2)}</pre></details>
    <label>Tool arguments (JSON)
      <textarea rows={8} maxLength={32768} spellCheck={false} value={value} onChange={e => setInput(e.target.value)}/>
    </label>
    <div className="actions">
      <button className="play" disabled={view.busy} onClick={async () => {
        let args: unknown;
        try { args = JSON.parse(value); }
        catch { setResult('Use valid JSON.'); return; }
        const reply = await tool.execute(args);
        setResult(JSON.stringify(reply, null, 2));
        if (!reply.code) setInput(undefined);
      }}>Run tool</button>
      <button onClick={() => setInput(undefined)}>Refresh arguments</button>
    </div>
    {result && <pre aria-live="polite">{result}</pre>}
  </details>;
}

function SourcesPanel({files}: {files:Sources}) {
  const [path, select] = useState('');
  const file = files.has(path) ? path : files.keys().next().value;
  if (!file) return <p>Empty workspace</p>;
  return <details className="sa-manual">
    <summary>Source files ({files.size})</summary>
    <select aria-label="Inspect source" value={file} onChange={event => select(event.target.value)}>
      {Array.from(files.keys(), name => <option key={name}>{name}</option>)}
    </select>
    <pre>{files.get(file)?.slice(0,65536)}</pre>
    {(files.get(file)?.length ?? 0) > 65536 && <p>Preview limited to 64K characters.</p>}
    <button onClick={() => download('project-source.zip', sourceArchive(files))}>Download sources</button>
  </details>;
}

export default function StudioAgent({cancel, open, appOnly = false}: {
  cancel: () => void; open?: (draft: GameProject) => void; appOnly?:boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const session = useRef<AbortController>();
  const [expires, setExpires] = useState(0);
  const [review, setReview] = useState(false);
  const [mode, setMode] = useState<StudioPurpose>(() => appOnly ? 'studio-app' :
    new URLSearchParams(location.search).get('mode') === 'campaign' ? 'studio-game' : 'studio');
  const [scripts, setScripts] = useState(false);
  const [checkpoints, setCheckpoints] = useState(false);
  const custom = mode !== 'studio';
  const [view, show] = useState<StudioView>();
  const draft = view?.draft;
  const reviewState = view?.review;
  const active = !!expires;

  function stop() {
    session.current?.abort();
    session.current = undefined;
    setExpires(0);
  }

  useLayoutEffect(() => {
    const hide = () => { if (document.hidden) stop(); };
    window.addEventListener('pagehide', stop);
    document.addEventListener('visibilitychange', hide);
    return () => {
      session.current?.abort();
      window.removeEventListener('pagehide', stop);
      document.removeEventListener('visibilitychange', hide);
    };
  }, []);

  return <StudioDialog title="Studio agent" className="studio-agent" cancel={() => { stop(); cancel(); }}
    actions={active && <button className="stop" onClick={stop}>Stop agent</button>}>
    <div className="sa-preview" hidden={!appOnly || !view?.simulation || !active}>
      <span>Sandbox preview · Sample data only</span>
      <div ref={host}/>
    </div>
    {!view ? <section className="sa-consent">
      <span className="sa-tag">WebMCP · Private workspace</span>
      <h2>{appOnly ? 'Build and test a new app' : 'Create and playtest a new game'}</h2>
      {!appOnly && <label>Project type<select value={mode} onChange={event => {
        setMode(event.target.value as StudioPurpose); setScripts(false);
      }}>
        <option value="studio">Single level · no code</option>
        <option value="studio-game">Campaign · levels and scripts</option>
      </select></label>}
      <p>{appOnly ? 'Create an app from scratch or start with a work orders tracker.' :
        custom ? 'Build connected levels and play through them without graphics.' :
        'Let a browser agent design a level, run it without graphics and fix problems.'}
        {' '}Your existing projects stay separate.</p>
      {custom && <>
        <label><input type="checkbox" checked={scripts} onChange={e => setScripts(e.target.checked)}/>
          Allow custom JavaScript, TypeScript and a temporary backend</label>
        <p>Agent code runs in the SoftN sandbox with fresh test data. Exports include the code and seed data.
          Use fictional data and keep credentials out of source files.</p>
      </>}
      <label><input type="checkbox" checked={checkpoints} onChange={e => setCheckpoints(e.target.checked)}/>
        Allow private project checkpoints</label>
      {checkpoints && <p>Pair at <b>/agent</b> to save and restore source across chats. The owner selects one server project.
        Ask the agent to save before closing or switching tabs.</p>}
      <label><input type="checkbox" checked={review} onChange={e => setReview(e.target.checked)}/>
        Allow requests for owner review</label>
      {review && <p>After testing, the agent can request one new listing.
        Pair and approve the exact export separately at <b>/agent</b> on your own device.</p>}
      <button className="play" disabled={custom && !scripts} onClick={event => {
        if (!event.isTrusted || !host.current || session.current || document.hidden || window.top !== window) return;
        const owner = session.current = new AbortController();
        const duration = 30 * 60 * 1000;
        const end = Date.now() + duration;
        const timer = window.setTimeout(stop, duration);
        owner.signal.addEventListener('abort', () => clearTimeout(timer), {once:true});
        setExpires(end);
        createStudioTools(host.current, owner.signal, end, review, show, mode, checkpoints);
      }}>Enable Studio agent</button>
      <p>Access ends in 30 minutes, when this tab is hidden or when you close this dialog.
        You can download your draft before closing.</p>
    </section> : <div className="sa-grid">
      <section>
        <p role="status" className="sa-tag">{active ? view.provider : 'Agent access ended'}</p>
        <h2>{phaseNames[view.phase]}</h2>
        {active && <p>Active until {new Date(expires).toLocaleTimeString()} · {review ? 'Owner review enabled' : 'Local testing only'}</p>}
        {active && view.phase === 'empty' && <p>Ask your agent to call <code>softn_studio_status</code> and
          {checkpoints ? ' connect to a private project or' : ''} create a draft. You can also run the same tools below.</p>}
        {active && (view.phase === 'won' || view.phase === 'tested') && <p>{review
          ? 'Ask your agent to request pairing. Open /agent on your own device to grant access.'
          : 'You can download the tested export.'}</p>}
        {view.storage && <>
          <h3>Private checkpoints</h3>
          {active && view.storage.pairing && <div className="sa-pair">
            <p>Choose a project at /agent on your own device. Check the request ID.</p>
            <strong>{view.storage.pairing.code}</strong><code>{view.storage.pairing.id}</code>
          </div>}
          <p>{view.storage.project?.name ?? view.storage.message ?? 'Use softn_studio_connect to pair.'}
            {view.dirty && ' · Unsaved changes'}</p>
          {!!view.storage.checkpoints?.length && <details><summary>Saved versions</summary>
            {view.storage.checkpoints.map(item => <p key={item.id}>{item.label} · {new Date(item.time*1000).toLocaleString()}
              <br/><code>{item.id}</code></p>)}
          </details>}
        </>}
        {active && reviewState?.pairing && <div className="sa-pair">
          <p>Enter this code in the owner console on a separate device. Check the request ID.</p>
          <strong>{reviewState.pairing.code}</strong>
          <code>{reviewState.pairing.id}</code>
        </div>}
        {reviewState?.message && <p role="alert">{reviewState.message}</p>}
        {reviewState?.listing && <p>{reviewState.listing.category ?? 'Games'} / {reviewState.listing.slug} · {reviewState.listing.author}<br/>{reviewState.listing.description}</p>}
        {active && view.phase === 'pending_approval' && <p>Review the exact draft in your owner console.
          After approval, ask the agent to finish with <code>softn_studio_confirm</code>.</p>}
        {active && view.phase === 'approved' && <p>Use <code>softn_studio_confirm</code> to publish the approved file.</p>}
        {reviewState?.digest && <p>Proposal SHA-256<br/><code>{reviewState.digest}</code></p>}
        {reviewState?.url && <a href={reviewState.url}>Open published listing</a>}
        {active && <ManualTools view={view}/>}
        <h3>Recent activity</h3>
        <ol>{view.activity.map((event, i) => <li key={i}>{event}</li>)}</ol>
      </section>
      <section>
        {custom && view.sources && <SourcesPanel files={view.sources}/>}
        {!draft ? <p>Build the project to inspect its export and start testing.</p> : <>
          {draft.cover && <img src={draft.cover} alt={'Cover for ' + draft.name}/>}
          <h2>{draft.name}</h2>
          <p>Revision {view.revision}{draft.project && ' · ' + draft.project.nodes.length + ' objects'}
            {draft.project && view.simulation && ' · Tick ' + view.simulation.tick + ' · Score ' + String(view.simulation.state?.score)}</p>
          <div className="actions">
            <button className="play" onClick={() => download(draft.name + '.softn', draft.bytes)}>Download {appOnly ? 'app' : 'game'}</button>
            {draft.project && <button onClick={() => download(draft.name + '.game.json', JSON.stringify(draft.project, null, 2))}>Save project</button>}
          </div>
          {!active && open && draft.project && <button onClick={event => { if (event.isTrusted && draft.project) open(draft.project); }}>Replace editor scene with draft</button>}
          <details><summary>{custom ? 'Bundle SHA-256' : 'Design and bundle SHA-256'}</summary>
            <code>{draft.sha256}</code>
            {!custom && <pre>{JSON.stringify(draft.design, null, 2)}</pre>}
          </details>
          {view.simulation?.state && <details open><summary>Last observation</summary>
            <pre>{JSON.stringify(view.simulation.state, null, 2)}</pre>
          </details>}
        </>}
      </section>
    </div>}
  </StudioDialog>;
}
