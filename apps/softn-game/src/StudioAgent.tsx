import { useLayoutEffect, useRef, useState } from 'react';
import { randomUUID } from '@softn/bundle-format/crypto';
import type { GameProject } from '@softn/game';
import type { HostTool } from '@softn/runtime-shell/webmcp';
import { download } from './projectState';
import { StudioDialog } from './StudioDialog';
import { createStudioTools, type StudioView } from './studioTools';
import './studioAgent.css';

const phaseNames: Record<string, string> = {
  empty:'Waiting for a design', designed:'Ready to playtest', playing:'Playtest in progress',
  won:'Playtest completed', pairing:'Waiting for the owner', paired:'Ready to submit',
  staged:'Draft uploaded', pending_approval:'Waiting for approval', published:'Game published', expired:'Review ended',
  approved:'Approved for publication', rejected:'Owner declined this game',
};

function example(tool: HostTool, view: StudioView) {
  const defaults: Record<string, unknown> = {
    requestId: 'manual-' + randomUUID(), mount:view.simulation?.mount,
    expectedRevision:tool.name.startsWith('softn_studio_') ? view.revision : view.simulation?.revision,
    design:view.draft?.design ?? {name:'Ember Path', pickups:[{id:'ember', x:0, z:-3}]},
    action:'game.interact', args:{target:''}, ticks:60, inputs:['forward'],
    author:'', description:'', slug:'', digest:view.review.digest,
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

export default function StudioAgent({cancel, open}: {cancel: () => void; open: (draft: GameProject) => void}) {
  const host = useRef<HTMLDivElement>(null);
  const session = useRef<AbortController>();
  const [expires, setExpires] = useState(0);
  const [review, setReview] = useState(false);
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
    <div hidden><div ref={host}/></div>
    {!view ? <section className="sa-consent">
      <span className="sa-tag">WebMCP · Private workspace</span>
      <h2>Create and playtest a new game</h2>
      <p>Let a browser agent design a level, run it without graphics and fix problems.
        Your open project and saved games stay separate.</p>
      <label><input type="checkbox" checked={review} onChange={e => setReview(e.target.checked)}/>
        Allow requests for owner review</label>
      {review && <p>After a successful playthrough, the agent can ask to send one game to SoftN.
        Pair and approve the exact game separately at <b>/agent</b> on your own device.</p>}
      <button className="play" onClick={event => {
        if (!event.isTrusted || !host.current || session.current || document.hidden || window.top !== window) return;
        const owner = session.current = new AbortController();
        const duration = 30 * 60 * 1000;
        const end = Date.now() + duration;
        const timer = window.setTimeout(stop, duration);
        owner.signal.addEventListener('abort', () => clearTimeout(timer), {once:true});
        setExpires(end);
        createStudioTools(host.current, owner.signal, end, review, show);
      }}>Enable Studio agent</button>
      <p>Access ends in 30 minutes, when this tab is hidden or when you close this dialog.
        You can download your draft before closing.</p>
    </section> : <div className="sa-grid">
      <section>
        <p role="status" className="sa-tag">{active ? view.provider : 'Agent access ended'}</p>
        <h2>{phaseNames[view.phase]}</h2>
        {active && <p>Active until {new Date(expires).toLocaleTimeString()} · {review ? 'Owner review enabled' : 'Local testing only'}</p>}
        {active && view.phase === 'empty' && <p>Ask your agent to call <code>softn_studio_status</code>,
          design a game and play it through. You can also run the same tools below.</p>}
        {active && view.phase === 'won' && <p>{review
          ? 'Ask your agent to request pairing. Open /agent on your own device to grant access.'
          : 'This session is local. Save the playable game or open it in the editor.'}</p>}
        {active && reviewState?.pairing && <div className="sa-pair">
          <p>Enter this code in the owner console on a separate device. Check the request ID.</p>
          <strong>{reviewState.pairing.code}</strong>
          <code>{reviewState.pairing.id}</code>
        </div>}
        {reviewState?.message && <p role="alert">{reviewState.message}</p>}
        {reviewState?.listing && <p>Games / {reviewState.listing.slug} · {reviewState.listing.author}<br/>{reviewState.listing.description}</p>}
        {active && view.phase === 'pending_approval' && <p>Review the exact draft in your owner console.
          After approval, ask the agent to finish with <code>softn_studio_confirm</code>.</p>}
        {active && view.phase === 'approved' && <p>Use <code>softn_studio_confirm</code> to publish the approved file.</p>}
        {reviewState?.digest && <p>Proposal SHA-256<br/><code>{reviewState.digest}</code></p>}
        {reviewState?.url && <a href={reviewState.url}>Play the published game</a>}
        {active && <ManualTools view={view}/>}
        <h3>Recent activity</h3>
        <ol>{view.activity.map((event, i) => <li key={i}>{event}</li>)}</ol>
      </section>
      <section>
        {!draft ? <p>The game cover, design and live simulation results will appear here.</p> : <>
          {draft.cover && <img src={draft.cover} alt={'Cover for ' + draft.project.name}/>}
          <h2>{draft.project.name}</h2>
          <p>Design {view.revision} · {draft.project.nodes.length} objects
            {view.simulation && ' · Tick ' + view.simulation.tick + ' · Score ' + String(view.simulation.state?.score)}</p>
          <div className="actions">
            <button className="play" onClick={() => download(draft.project.name + '.softn', draft.bytes)}>Download game</button>
            <button onClick={() => download(draft.project.name + '.game.json', JSON.stringify(draft.project, null, 2))}>Save project</button>
          </div>
          {!active && <button onClick={event => { if (event.isTrusted) open(draft.project); }}>Replace editor scene with draft</button>}
          <details><summary>Design and bundle SHA-256</summary>
            <code>{draft.sha256}</code>
            <pre>{JSON.stringify(draft.design, null, 2)}</pre>
          </details>
          {view.simulation?.state && <details open><summary>Last observation</summary>
            <pre>{JSON.stringify(view.simulation.state, null, 2)}</pre>
          </details>}
        </>}
      </section>
    </div>}
  </StudioDialog>;
}
