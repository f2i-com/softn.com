import { useEffect, useRef, useState } from 'react';
import type { AgentInput, AgentResult } from '@softn/bundle-format/agent';
import { hostedContainerOptions } from '@softn/runtime-shell/containerHost';
import { gameRuntimeBuild, gameStateHash, type GameObservation, type GameProject, type GameReplay } from '@softn/game';
import { agentBlocker, gameAgent, replayWarning } from './agentProject';
import { bundleGame } from './bundle';
import { download } from './projectState';
import { StudioDialog } from './StudioDialog';
import './agentPreview.css';

type Session = Awaited<ReturnType<typeof import('@softn/container/agent').mountAgent>>;
type Play =
  | { op: 'advance'; ticks: number; inputs: AgentInput[] }
  | { op: 'perform'; action: 'game.interact'; args: { target: string } };
type Command = Play | { op: 'reset'; seed: number } | { op: 'observe' };
type Entry = GameReplay['commands'][number];

/** Local authoring only. Nothing is published to a browser tool provider. */
export default function AgentPreview({ project, change, cancel }: {
  project: GameProject;
  change: (patch: Partial<GameProject>) => void;
  cancel: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const controller = useRef<AbortController>();
  const sequence = useRef(0);
  const [session, setSession] = useState<Session>();
  const [receipt, setReceipt] = useState<AgentResult>();
  const [progress, setProgress] = useState('');
  const [issue, setIssue] = useState('');
  const [busy, setBusy] = useState(false);
  const [ticks, setTicks] = useState('60');
  const [inputs, setInputs] = useState<AgentInput[]>(['forward']);
  const [history, setHistory] = useState<string[]>([]);
  const [record, setRecord] = useState<Entry[]>([]);
  const [digest, setDigest] = useState('');
  const blocker = agentBlocker(project);
  const warning = replayWarning(project.code);

  function stop() {
    controller.current?.abort();
    controller.current = undefined;
    setSession(undefined);
    setReceipt(undefined);
    setBusy(false);
    setProgress('');
    setHistory([]);
    setRecord([]);
    setDigest('');
  }
  useEffect(() => {
    const hidden = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', stop);
    return () => {
      controller.current?.abort();
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', stop);
    };
  }, []);

  async function start() {
    if (!host.current || controller.current || blocker || !project.agent) return;
    const { signal } = controller.current = new AbortController();
    setProgress('Preparing isolated simulation…');
    setIssue('');
    setBusy(true);
    try {
      const { mountAgent } = await import('@softn/container/agent');
      if (signal.aborted) return;
      const active = await mountAgent(host.current, bundleGame(project), {
        ...hostedContainerOptions(), granted: gameAgent.scopes, signal,
        onStop: () => {
          if (signal.aborted) return;
          stop();
          setIssue('Simulation stopped. Check the game script before starting a new session.');
        },
      });
      if (signal.aborted) return;
      const details = await active.dispatch('describe', {}, signal);
      if (signal.aborted) return;
      setDigest(details.digest ?? '');
      setSession(active);
      await dispatch(active, signal, { op: 'observe' });
    } catch {
      if (!signal.aborted) {
        stop();
        setIssue('Simulation setup failed. Check project scripts and local assets.');
      }
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  async function dispatch(active: Session, signal: AbortSignal, command: Command) {
    const { op, ...payload } = command;
    const result = await active.dispatch(op, op === 'observe' ? {} : {
      mount: active.mount, expectedRevision: active.revision, requestId: 'studio-' + ++sequence.current, ...payload,
    }, signal);
    signal.throwIfAborted();
    const summary = op + ' · ' + (result.code ?? result.status ?? 'done') +
      (result.ticksApplied === undefined ? '' : ' · ' + result.ticksApplied + ' ticks');
    setHistory(rows => [summary, ...rows.slice(0, 99)]);
    setProgress(summary);
    if (result.state) setReceipt(result);
    if (!result.ok || !result.state || !Number.isSafeInteger(result.tick)) throw new Error(result.code ?? 'No state returned.');
    // The game exporter fixes the wire format. Never execute or interpolate
    // the returned fields. Only hash the public JSON and inspect tick data.
    return result.state as unknown as GameObservation;
  }

  async function run(command: Command | 'replay') {
    const signal = controller.current?.signal;
    if (!signal || !session || busy) return;
    setBusy(true);
    setIssue('');
    try {
      if (command === 'replay') {
        await dispatch(session, signal, { op: 'reset', seed: 42 });
        for (const [i, step] of record.entries()) {
          // Leave room for an observation or a manual Stop.
          await new Promise(resolve => setTimeout(resolve, 125));
          signal.throwIfAborted();
          const state = await dispatch(session, signal, 'target' in step ?
            { op:'perform', action:'game.interact', args:{target:step.target} } :
            { op:'advance', ticks:step.ticks, inputs:step.inputs });
          if (state.tick !== step.tick || gameStateHash(state) !== step.hash)
            throw new Error('Public state diverged at command ' + (i + 1) + ', tick ' + state.tick + '.');
        }
        if (!signal.aborted) setProgress('Replay matched all ' + record.length + ' commands.');
      } else {
        const state = await dispatch(session, signal, command);
        if (command.op === 'reset') setRecord([]);
        else if (command.op !== 'observe' && state.replayable) {
          const input = command.op === 'advance' ? {ticks:command.ticks, inputs:command.inputs} : {target:command.args.target};
          const entry: Entry = { ...input, tick:state.tick, hash:gameStateHash(state) };
          if (!signal.aborted) setRecord(rows => [...rows, entry]);
        }
      }
    } catch (error) {
      if (!signal.aborted) setIssue(error instanceof Error ? error.message : 'Simulation command failed.');
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  function saveReplay() {
    const replay: GameReplay = { version:1, projectDigest:digest, runtimeBuild:gameRuntimeBuild,
      seed:42, tickRate:60, replayable:true, commands:record };
    download(project.name + '.replay.json', JSON.stringify(replay, null, 2));
  }

  const nearby = receipt?.state?.nearby;
  const targets: string[] = Array.isArray(nearby) ? nearby.flatMap(item =>
    item?.available === true && typeof item.id === 'string' ? [item.id] : []) : [];
  return <StudioDialog title="Agent simulation" cancel={cancel} className="agent-preview"
    actions={controller.current && <button className="stop" onClick={stop}>Stop simulation</button>}>
    <div hidden><div ref={host}/></div>
    <div className="simulation-body">
      <section>
        <h2>{project.name}</h2>
        <label><input type="checkbox" checked={!!project.agent} disabled={!!controller.current || (!!blocker && !project.agent)}
          onChange={e => change({ agent: e.target.checked || undefined })}/>Enable agent simulation in exports</label>
        <p>The player still asks for permission. This local preview can read public state, interact, advance and reset.
          It runs without graphics or saved data. Closing it discards the session.</p>
        {project.backend && <p>Agent sessions run the game backend with a fresh temporary database.
          Regular play keeps its own saves. Replay comparison is unavailable with a backend.</p>}
        {blocker && <p className="issue">{blocker}</p>}
        {warning && <p>{warning}</p>}
        {!project.backend && project.levels?.length ? <p>Replay comparison is unavailable for linked levels.</p> : null}
        {!controller.current && <button className="play" disabled={!!blocker || !project.agent}
          onClick={start}>Start isolated simulation</button>}
        <p role="status">{progress}</p>
        {issue && <p role="alert" className="issue">{issue}</p>}
        {session && <>
          <h3>Hold inputs</h3>
          <div className="actions">{(['forward','backward','left','right','jump'] as const).map(input =>
            <button key={input} aria-pressed={inputs.includes(input)} onClick={() => setInputs(current =>
              current.includes(input) ? current.filter(i => i !== input) : [...current,input])}>{input}</button>)}</div>
          <div className="actions">
            <label>Ticks<input type="number" min="1" max="600" value={ticks} onChange={e => setTicks(e.target.value)}/></label>
            <button className="play" disabled={busy} onClick={()=>run({ op:'advance', ticks:Number(ticks), inputs })}>Advance</button>
            <button disabled={busy} onClick={()=>run({ op:'observe' })}>Observe</button>
          </div>
          <div className="actions">
            <button disabled={busy} onClick={()=>run({ op:'reset', seed:42 })}>Reset to seed 42</button>
            <button disabled={busy || !record.length} onClick={()=>run('replay')}>Replay {record.length}</button>
            <button disabled={busy || !record.length || !digest} onClick={saveReplay}>Save replay</button>
          </div>
          <h3>Available actions</h3>
          {session.actions.map(action => <p key={action.id}>{action.id} · {action.enabled ? action.label : action.disabledReason}</p>)}
          {targets.map(target=><button key={target} disabled={busy} onClick={()=>run({
            op:'perform', action:'game.interact', args:{target},
          })}>Interact with {target}</button>)}
          <h3>Recent commands</h3>
          <ol>{history.map((row, i) => <li key={history.length - i}>{row}</li>)}</ol>
        </>}
      </section>
      <section>
        <h2>Observation</h2>
        {receipt?.state ? <pre>{JSON.stringify(receipt.state, null, 2)}</pre> :
          <p>Start the preview to see public fields. Time stays still between commands.</p>}
      </section>
    </div>
  </StudioDialog>;
}
