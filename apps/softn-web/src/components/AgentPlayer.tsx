import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { inspectAgent, type AgentAction, type AgentOperation, type AgentResult, type AgentScope } from '@softn/bundle-format/agent';
import { randomUUID } from '@softn/bundle-format/crypto';
import type { AgentSession } from '@softn/container/agent';
import { hostedContainerOptions } from '@softn/runtime-shell/containerHost';
import { registerWebMCP } from '@softn/runtime-shell/webmcp';
import type { OpenTab } from '../lib/openBundle';
import './AgentPlayer.css';

const scopes = {
  observe: 'Read public state and available actions',
  act: 'Run listed actions on this copy',
  simulate: 'Advance the game clock and move the player',
  reset: 'Discard progress and restart this copy',
};
const names = {describe:'Describe', observe:'Observe', listActions:'List actions'} as const;

interface Props {
  name: string;
  digest: string;
  version?: string;
  offer: NonNullable<OpenTab['agentOffer']>;
  active: boolean;
  bytes: Uint8Array;
  normal: ReactElement;
  /** Why the game cannot be drawn here. */
  graphicsFailure?: string;
  clearFailure: () => void;
}

function ActionForm({action, run, paused}: {action: AgentAction; run: (args: Record<string, unknown>) => void; paused: boolean}) {
  const {properties, required} = action.inputSchema;
  return <form autoComplete="off" onSubmit={event => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const args: Record<string, unknown> = {};
    for (const [index, [key, prop]] of Object.entries(properties).entries()) {
      const value = values.get('arg.' + index);
      if (!required?.includes(key) && !value) continue;
      args[key] = prop.type === 'string' ? String(value) : prop.type === 'boolean' ? value === 'true' : Number(value);
    }
    run(args);
  }}>
    <button disabled={paused || !action.enabled} title={action.id}>{action.label}</button><code>{action.id}</code>
    {Object.entries(properties).map(([key, prop], index) =>
      <label key={key}>{key}
        {prop.type === 'boolean' || (prop.type === 'string' && prop.enum)
          ? <select name={'arg.' + index} required={required?.includes(key)}>
              <option value="">Choose…</option>
              {(prop.type === 'boolean' ? ['true','false'] : prop.enum!).map(v => <option key={v}>{v}</option>)}
            </select>
          : prop.type === 'string'
            ? <input name={'arg.' + index} required={required?.includes(key)} minLength={prop.minLength} maxLength={prop.maxLength}/>
            : <input type="number" name={'arg.' + index} required={required?.includes(key)} min={prop.minimum} max={prop.maximum} step={prop.type === 'integer' ? 1 : 'any'}/>}
      </label>)}
    {!action.enabled && <span>{action.disabledReason}</span>}
  </form>;
}

export default function AgentPlayer({name, digest, version, active, offer, bytes, normal, graphicsFailure, clearFailure}: Props) {
  const {agent, reason} = useMemo(() => offer.hosted
    ? {agent: undefined, reason:'Agent access is unavailable for a hosted backend.'}
    : inspectAgent(offer.declaration), [offer]);
  const game = agent?.mode === 'headless';
  const [open, setOpen] = useState(offer.requested);
  const [play, setPlay] = useState(!offer.requested);
  const [preparingNormal, setPreparingNormal] = useState(false);
  const [grant, setGrant] = useState<AgentScope[]>();
  const [session, setSession] = useState<AgentSession>();
  const [notice, setNotice] = useState('');
  const [activity, setActivity] = useState('');
  const [receipt, setReceipt] = useState<AgentResult>();
  const [paused, setPaused] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const owner = useRef<AbortController>();
  const lastSeen = useRef(0);
  const stop = useCallback(() => {
    owner.current?.abort();
    owner.current = undefined;
    setGrant(undefined);
    setSession(undefined);
    setReceipt(undefined);
    setActivity('');
    setNotice('Stopped. Temporary data discarded.');
    setPaused(false);
    setOpen(true);
  }, []);
  useLayoutEffect(() => {
    if (graphicsFailure && game && !grant) {
      setPlay(false);
      setOpen(true);
      setNotice(graphicsFailure);
    }
  }, [graphicsFailure, game, grant]);
  useLayoutEffect(() => {
    if (!active && owner.current) stop();
    const hide = () => { if (owner.current) stop(); };
    const change = () => { if (document.hidden) hide(); };
    window.addEventListener('pagehide', hide);
    document.addEventListener('visibilitychange', change);
    return () => {
      window.removeEventListener('pagehide', hide);
      document.removeEventListener('visibilitychange', change);
      owner.current?.abort();
    };
  }, [active, stop]);

  const dispatch = useCallback(async (op: AgentOperation, input: unknown, signal?: AbortSignal) => {
    const result = await session!.dispatch(op, input, signal);
    if (session!.status !== 'disposed') {
      if (result.ok && (result.state || op === 'listActions')) lastSeen.current = result.revision;
      setReceipt(result);
      setActivity(op + ' · ' + (result.code ?? result.status ?? 'OK'));
    }
    return result;
  }, [session]);
  useEffect(() => {
    if (!session || !owner.current) return;
    const signal = owner.current.signal;
    void registerWebMCP(session, dispatch, signal).then(text => {
      if (!signal.aborted) setNotice(text);
    });
  }, [session, dispatch]);

  useLayoutEffect(() => {
    if (!grant || !active || !host.current) return;
    const mount = host.current;
    const controller = new AbortController();
    owner.current = controller;
    const {signal} = controller;
    let ready = false;
    setNotice('Preparing isolated session…');
    void import('@softn/container/agent').then(async ({mountAgent}) => {
      const live = await mountAgent(mount, bytes, {
        ...hostedContainerOptions(), granted:grant, signal, digest,
        onStop: () => {
          if (!signal.aborted && ready) {
            stop();
            setNotice('Session ended. Check the last action before starting a new copy.');
          }
        },
      });
      if (signal.aborted) return live.dispose();
      ready = true;
      lastSeen.current = live.revision;
      setSession(live);
      setNotice('Ready');
    }).catch(error => {
      if (signal.aborted) return;
      stop();
      setNotice(error?.message === 'DENIED' ? 'Access denied. This bundle cannot run in local isolation.' :
        error?.message === 'UNSUPPORTED_FEATURE' ? 'Unsupported simulation feature' + (error.feature ? ' · ' + error.feature : '') :
        'Setup failed. The isolated app did not publish a valid ready state.');
    });
    return () => controller.abort();
  }, [grant, bytes, digest, active, stop]);

  if (!agent) return play ? normal : <section className="agent-panel" aria-label="Agent access">
    <span role="status">{notice || reason || 'This version has not enabled agent access. Ask the publisher to enable it in the regular app or game export.'}</span>
    <button disabled={preparingNormal} onClick={playNormally}>Normal play</button>
  </section>;
  async function playNormally() {
    setPreparingNormal(true);
    try {
      await offer.prepareNormal?.();
      clearFailure();
      setNotice('');
      setPlay(true);
      setOpen(false);
    } catch {
      setNotice('Could not prepare application data for normal play.');
    } finally { setPreparingNormal(false); }
  }
  function mutate(op: AgentOperation, command: object) {
    void dispatch(op, {mount:session!.mount, expectedRevision:lastSeen.current, requestId:randomUUID(), ...command});
  }
  return <>
    <section className="agent-panel" aria-label="Agent access">
      <div className="agent-bar">
        <button aria-expanded={open} onClick={() => setOpen(!open)}>{grant ? 'Agent active' : 'Agent access'}</button>
        <strong>{name} {version}</strong>
        {grant && <span>{game ? 'Headless' : 'Local copy'} · {session?.scopes.join(', ') ?? 'Starting'}</span>}
        <span role="status" aria-live="polite">{activity || notice}</span>
        {session && <button onClick={() => {
          if (paused) session.resume(); else session.pause();
          setPaused(!paused);
          setActivity(paused ? 'Resumed' : 'Paused');
        }}>{paused ? 'Resume' : 'Pause'}</button>}
        {grant && <button className="agent-stop" onClick={stop}>Stop</button>}
        {!play && !grant && <button disabled={preparingNormal} onClick={playNormally}>Normal play</button>}
      </div>
      {open && !grant && <form onSubmit={event => {
        event.preventDefault();
        if (!active || document.hidden || preparingNormal) return;
        const data = new FormData(event.currentTarget);
        clearFailure();
        setPlay(false);
        setGrant(agent.scopes.filter(scope => scope === 'observe' || data.has(scope)));
      }}>
        <div>
          <p>{offer.publisher && <b>{offer.publisher} · </b>}A fresh copy with temporary storage. No accounts or external writes. Stop discards progress.
            {agent.backend && ' The bundled API runs locally with a new database. Your saves stay separate.'}</p>
          <p>Public fields · {agent.fields?.join(', ') ?? 'Initial public snapshot'} &nbsp; Actions · {agent.actions.join(', ') || 'None'}</p>
          {agent.scopes.map(scope => <label key={scope}>
            <input type="checkbox" name={scope} defaultChecked={scope==='observe'} disabled={scope==='observe'}/>{scopes[scope]}
          </label>)}
        </div>
        <button type="submit" disabled={!active || preparingNormal}>{game ? 'Start isolated simulation' : 'Enable agent'}</button>
      </form>}
      {open && session && <div className="agent-tools">
        <div>
        <div className="agent-bar">
          {activity && <span>{notice}</span>}
          {(Object.keys(names) as (keyof typeof names)[]).map(op => <button key={op} onClick={() => void dispatch(op,{})}>{names[op]}</button>)}
        </div>
        {session.actions.map(action => <ActionForm key={action.id} action={action} paused={paused} run={args => mutate('perform',{action:action.id,args})}/>)}
        {session.operations.includes('advance') && <form onSubmit={e => {
          e.preventDefault();
          const values = new FormData(e.currentTarget);
          mutate('advance',{ticks:Number(values.get('ticks')),inputs:values.getAll('inputs')});
        }}>
          <label>Ticks<input name="ticks" type="number" min={1} max={600} defaultValue={60} required/></label>
          {['forward','backward','left','right','jump'].map(key => <label key={key}><input type="checkbox" name="inputs" value={key}/>{key}</label>)}
          <button disabled={paused}>Advance</button>
        </form>}
        {session.operations.includes('reset') && <form onSubmit={e => {
          e.preventDefault();
          const seed = new FormData(e.currentTarget).get('seed');
          mutate('reset', seed ? {seed:Number(seed)} : {});
        }}>
          <label>Seed<input name="seed" type="number" min={0} max={4294967295}/></label><button disabled={paused}>Reset</button>
        </form>}
        <details>
          <summary>Activity history</summary>
          <button onClick={() => {
            const url = URL.createObjectURL(new Blob([JSON.stringify(session.diagnostics(),null,2)],{type:'application/json'}));
            const link = document.createElement('a');
            link.href = url;
            link.download = 'softn-operations.json';
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}>Save diagnostics</button>
          <pre>{JSON.stringify(session.diagnostics(), null, 2)}</pre>
        </details>
        </div>
        {receipt && <pre aria-label="Agent result" tabIndex={0}>{JSON.stringify(receipt, null, 2)}</pre>}
      </div>}
    </section>
    {play && normal}
    {grant && <div hidden={game} className="agent-copy"><div ref={host}/></div>}
  </>;
}
