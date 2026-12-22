import { useLayoutEffect, useRef, useState, type PointerEvent as PointEvent } from 'react';
import {
  ArrowRight, ArrowUpFromLine, BadgeCheck, Bolt, ChevronRight, CircleDollarSign, Eye,
  Film, Flag, Focus, Gauge, GitBranch, Keyboard, Link2Off, Minus, Move3d, MousePointer2,
  Plus, RefreshCw, Rotate3d, ScanEye, Sparkles, Trophy, Unplug, Workflow, X, Zap,
  Bug, Circle, Pause, Play, RotateCcw, StepForward, Square,
} from 'lucide-react';
import {
  graphConditions, graphEvents, maxGraphNodes, validateGraph,
  type GameProject, type GraphKind, type GraphNode, type LogicSnapshot, type LogicTrace,
} from '@softn/game';
import { NumberField } from './Fields';
import { Player, type LogicPreview } from './Player';
import { BlockFields, blockHeight, blockHints, blockKinds, blockTargets, menuGroups, newBlock } from './LogicBlocks';
import './graph.css';

type Point = { x: number; y: number };
type Port = 'next' | 'otherwise';
type Output = { id: string; port: Port };
type View = Point & { zoom: number };
type Drag = { start: Point; origin: Point; id?: string };
type Props = { project: GameProject; change: (data: Partial<GameProject>, group?: string) => void };

const kinds = {
  start: ['On start', Flag], update: ['Every frame', RefreshCw], key: ['Key pressed', Keyboard],
  collect: ['On pickup', CircleDollarSign], contact: ['On contact', Bolt], win: ['On win', Trophy],
  held: ['Key held?', GitBranch], score: ['Score reached?', BadgeCheck], visible: ['Is visible?', ScanEye],
  speed: ['Set speed', Gauge], move: ['Move', Move3d], spin: ['Rotate', Rotate3d],
  jump: ['Jump', ArrowUpFromLine], visibility: ['Visibility', Eye], impulse: ['Apply impulse', Zap],
  animation: ['Animation', Film], motion: ['Scene motion', Play], ...blockKinds,
} as const;
const keys = ['shift', ' ', 'enter', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', ...'abcdefghijklmnopqrstuvwxyz0123456789'];
const descriptions = {
  start: 'At launch and restart', update: 'Once each frame', collect: 'For each pickup',
  win: 'All pickups collected', jump: 'Jump with the player',
};
const event = (kind: GraphKind) => graphEvents.some(k => k === kind);
const branch = (kind: GraphKind) => graphConditions.some(k => k === kind);
const group = (kind: GraphKind) => event(kind) ? 'trigger' : branch(kind) ? 'condition' : 'action';
const width = 180;
const height = (n: GraphNode) => blockHeight(n) ?? (branch(n.kind) ? 135 : n.kind === 'motion' && n.action === 'play' ? 160 :
  'axis' in n || n.kind === 'visibility' || n.kind === 'animation' || n.kind === 'motion' ? 124 : 83);
const ports = (n: GraphNode): Port[] => branch(n.kind) ? ['next', 'otherwise'] : ['next'];
const outlet = (n: GraphNode, port: Port) => ({
  x: n.x + width, y: n.y + (branch(n.kind) ? height(n) - (port === 'next' ? 41 : 16) : 18),
});
function curve(a: Point, b: Point) {
  const reach = Math.max(42, Math.min(180, Math.abs(a.x - b.x) * .55));
  return 'M' + a.x + ' ' + a.y + ' C' + (a.x + reach) + ' ' + a.y + ', ' + (b.x - reach) + ' ' + b.y + ', ' + b.x + ' ' + b.y;
}

function newNode(kind: GraphKind, id: string, pos: Point, project: GameProject, after?: string): GraphNode {
  const base = { id, ...pos };
  const target = project.nodes.find(n => !n.hidden && n.role === 'player') ? '$player' : project.nodes[0]?.id ?? '$player';
  switch (kind) {
    case 'key': case 'held': return { ...base, kind, key: kind === 'key' ? 'e' : 'shift' };
    case 'score': case 'speed': return { ...base, kind, value: kind === 'score' ? 1 : 6 };
    case 'move': case 'spin': case 'impulse':
      return { ...base, kind, target, axis: kind === 'move' ? 'x' : 'y', value: kind === 'move' ? 1 : kind === 'spin' ? 90 : 5 };
    case 'visible': case 'contact': return { ...base, kind, target };
    case 'visibility': return { ...base, kind, target, mode: 'toggle' };
    case 'animation': return { ...base, kind, target: project.nodes.find(n => n.model)?.id ?? target, clip: 'pause' };
    case 'motion': {
      const clip = project.motion?.current ?? project.motion?.clips[0]?.name;
      return { ...base, kind, action:clip ? 'play' : 'resume', clip, fade:0 };
    }
    case 'start': case 'update': case 'collect': case 'win': case 'jump': return { ...base, kind };
    default: return newBlock(kind, base, project, after)!;
  }
}

function Parameters({ node, project, edit }: {
  node: GraphNode; project: GameProject; edit: (patch: Partial<GraphNode>) => void;
}) {
  const special = blockTargets(node.kind, project);
  const targets = special ?? project.nodes;
  const missing = 'target' in node && (node.target === '$player' && !special
    ? !project.nodes.some(n => n.role === 'player' && !n.hidden)
    : !targets.some(n => n.id === node.target));
  // An older project can wait for the player to arrive at itself. Say so instead of calling it missing.
  const itself = node.kind === 'enter' && project.nodes.find(n => n.role === 'player' && (n.id === node.target || node.target === '$player'));
  const low = node.kind === 'speed' || node.kind === 'score' ? 0 : -3600;
  const high = node.kind === 'speed' ? 30 : node.kind === 'score' ? 1000000 : 3600;
  const model = node.kind === 'animation' ? project.nodes.find(n =>
    node.target === '$player' ? n.role === 'player' : n.id === node.target)?.model : undefined;
  const graphFor = (id?:string) => id ? project.motionLayers?.find(l => l.id === id)?.graph : project.motion;
  const graph = node.kind === 'motion' && graphFor(node.layer);
  const motion = graph ? [...new Set([
    ...graph.clips.map(c => c.name), ...(graph.states ?? []).map(s => s.name),
  ])] : [];
  return <div className="logic-params">
    {node.kind in descriptions && <span>{descriptions[node.kind as keyof typeof descriptions]}</span>}
    {'key' in node && <label>Key
      <select value={node.key.toLowerCase()} onChange={e => edit({ key: e.target.value })}>
        {!keys.includes(node.key.toLowerCase()) && <option>{node.key.toLowerCase()}</option>}
        {keys.map(k => <option key={k} value={k}>{k === ' ' ? 'Space' : k.length === 1 ? k.toUpperCase() : k[0].toUpperCase() + k.slice(1)}</option>)}
      </select>
    </label>}
    {'target' in node && <select aria-label="Target object" className={missing ? 'missing' : ''} value={node.target}
      onChange={e => edit(node.kind === 'animation' ? { target: e.target.value, clip: 'pause' } : { target: e.target.value })}>
      {!special && <option value="$player">{missing && node.target === '$player' ? 'Missing player' : 'Player'}</option>}
      {missing && (special || node.target !== '$player') && <option value={node.target}>{itself ? itself.name : special && !special.length
        ? 'No such object yet' : 'Missing · ' + node.target}</option>}
      {targets.map(n => <option key={n.id} value={n.id}>{n.name}</option>)}
    </select>}
    {node.kind === 'animation' && <select aria-label="Animation action" disabled={!model} value={model ? node.clip : 'missing'}
      onChange={e => {
        const value = e.target.value;
        edit({ clip: value === 'pause' || value === 'resume' ? value : Number(value) });
      }}>
      {!model && <option value="missing">Select a glTF model</option>}
      <option value="pause">Pause</option><option value="resume">Resume</option>
      {model?.clips.map((clip, i) => <option key={i} value={i}>{clip.name}</option>)}
      {!!model?.bones.length && <option value="-1">Custom pose</option>}
    </select>}
    {node.kind === 'motion' && <>
      <select aria-label="Scene motion layer" value={node.layer ?? ''} disabled={!project.motionLayers?.length && !node.layer}
        onChange={e => {
          const layer = e.target.value || undefined;
          const g = graphFor(layer);
          const clip = g?.current ?? g?.clips[0]?.name;
          edit({ layer,clip,action:clip ? node.action : 'resume' });
        }}>
        <option value="">Main layer</option>
        {node.layer && !graph && <option value={node.layer}>Missing · {node.layer}</option>}
        {project.motionLayers?.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
      </select>
      <select aria-label="Scene motion action" disabled={!motion.length}
        value={!motion.length ? 'none' : node.action === 'play' ? 'play:' + node.clip : node.action}
        onChange={e => {
          const value = e.target.value;
          if (value === 'pause' || value === 'resume' || value === 'stop') edit({ action:value });
          else edit({ action:'play', clip:value.slice(5) });
        }}>
        {!motion.length && <option value="none">No scene clips</option>}
        <option value="pause">Pause</option><option value="resume">Resume</option><option value="stop">Stop</option>
        {node.action === 'play' && node.clip && !motion.includes(node.clip) &&
          <option value={'play:' + node.clip}>Missing · {node.clip}</option>}
        {motion.map(name => <option key={name} value={'play:' + name}>Play · {name}</option>)}
      </select>
      {node.action === 'play' && <label>Fade (s)
        <NumberField label="Motion fade" value={node.fade ?? 0} min={0} max={60} step={.05} onChange={fade => edit({ fade })}/>
      </label>}
    </>}
    {node.kind === 'visibility' && <label>Mode
      <select value={node.mode} onChange={e => edit({ mode: e.target.value as typeof node.mode })}>
        <option value="toggle">Toggle</option><option value="show">Show</option><option value="hide">Hide</option>
      </select>
    </label>}
    <BlockFields node={node} project={project} edit={edit}/>
    {'value' in node && node.kind !== 'number' && node.kind !== 'set' && <label>
      {'axis' in node && <select aria-label="Axis" value={node.axis} onChange={e => edit({ axis: e.target.value as typeof node.axis })}>
        <option value="x">X</option><option value="y">Y</option><option value="z">Z</option>
      </select>}
      {node.kind === 'speed' ? 'Units/s' : node.kind === 'score' ? 'Score ≥' : node.kind === 'spin' ? 'Deg' : node.kind === 'move' ? 'Units' : 'N·s'}
      <NumberField label={kinds[node.kind][0] + ' value'} step={node.kind === 'score' ? 1 : .1}
        min={low} max={high} value={node.value}
        onChange={n => { if (node.kind !== 'score' || Number.isInteger(n)) edit({ value: n }); }}/>
    </label>}
  </div>;
}

function fitView(board: HTMLElement, nodes: GraphNode[]): View {
  if (!nodes.length) return { x: 0, y: 0, zoom: 1 };
  const l = Math.min(...nodes.map(n => n.x));
  const t = Math.min(...nodes.map(n => n.y));
  const w = Math.max(...nodes.map(n => n.x + width)) - l;
  const h = Math.max(...nodes.map(n => n.y + height(n))) - t;
  const margin = Math.min(48, board.clientHeight * .16);
  const zoom = Math.max(.1, Math.min(1, (board.clientWidth - 48) / w, (board.clientHeight - margin) / h));
  return { x: (board.clientWidth - w * zoom) / 2 - l * zoom, y: (board.clientHeight - h * zoom) / 2 - t * zoom, zoom };
}

export function GraphEditor({ project, change }: Props) {
  const nodes = project.graph?.nodes ?? [];
  const board = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ zoom: 1, x: 0, y: 0 });
  const [menu, setMenu] = useState(false);
  const [drag, setDrag] = useState<Drag>();
  const [pointer, setPointer] = useState<Point>();
  const [wire, setWire] = useState<Output>();
  const [warning, warn] = useState('');
  const [selected, select] = useState('');
  const [breakpoints, setBreakpoints] = useState<string[]>([]);
  const [debug, setDebug] = useState<LogicPreview>();
  const [snapshot, update] = useState<LogicSnapshot>();
  const [pinned, pin] = useState<LogicTrace>();
  const trace = pinned ?? snapshot?.pending ?? snapshot?.history[0];
  const last = snapshot?.history[0];
  const labelFor = (id: string) => {
    const n = nodes.find(n => n.id === id);
    return n ? kinds[n.kind][0] : id;
  };
  const format = (v: unknown) => typeof v === 'number' ? String(+v.toFixed(3)) : String(v);
  function send(command: string) {
    pin(undefined);
    debug?.send?.(command);
  }
  function toggleDebug() {
    cancel();
    pin(undefined);
    update(undefined);
    setDebug(debug ? undefined : { breakpoints, update });
  }
  function toggleBreakpoint(id: string) {
    setBreakpoints(list => list.includes(id) ? list.filter(n => n !== id) : [...list,id]);
    send('break-' + id);
  }
  const from = nodes.find(n => n.id === wire?.id);
  const selectedKind = nodes.find(n => n.id === selected)?.kind;
  const liveNodes = useRef(nodes);
  liveNodes.current = nodes;
  // A history change can remove the entire graph while the debugger is open.
  // A running guest and its traces always belong to the snapshot it started on.
  useLayoutEffect(() => {
    setDebug(undefined);
    update(undefined);
    pin(undefined);
    setBreakpoints(ids => ids.every(id => liveNodes.current.some(n => n.id === id))
      ? ids : ids.filter(id => liveNodes.current.some(n => n.id === id)));
  }, [project]);
  useLayoutEffect(() => {
    const canvas = board.current!;
    const fitGraph = () => setView(fitView(canvas, liveNodes.current));
    fitGraph();
    // Reframe on rotation or a resized panel, not while the status line wraps.
    const observer = new ResizeObserver(fitGraph);
    observer.observe(canvas.parentElement!);
    return () => observer.disconnect();
  }, [debug]);

  function commit(next: GraphNode[], group?: string) {
    if (debug) return false;
    const graph = { nodes: next };
    try { validateGraph(graph); }
    catch (error) { warn((error as Error).message); return false; }
    change({ graph }, group);
    warn('');
    return true;
  }
  function cancel() {
    setWire(undefined);
    setDrag(undefined);
    setMenu(false);
    warn('');
  }
  function fit(list: GraphNode[] = nodes) {
    if (board.current) setView(fitView(board.current, list));
  }
  function zoom(factor: number, cx = board.current!.clientWidth / 2, cy = board.current!.clientHeight / 2) {
    const scale = Math.max(.1, Math.min(2, view.zoom * factor));
    const k = scale / view.zoom;
    setView({ zoom: scale, x: cx - k * (cx - view.x), y: cy - k * (cy - view.y) });
  }
  function example() {
    cancel();
    const speed = project.speed;
    const graph: GraphNode[] = [
      { id: 'tick', kind: 'update', x: 0, y: 66, next: 'shift' },
      { id: 'shift', kind: 'held', x: 244, y: 66, key: 'shift', next: 'sprint', otherwise: 'walk' },
      { id: 'sprint', kind: 'speed', x: 500, y: 0, value: Math.min(30, Math.max(7, speed * 2)) },
      { id: 'walk', kind: 'speed', x: 500, y: 150, value: speed },
    ];
    commit(graph);
    fit(graph);
  }
  function remove(id: string) {
    if (debug) return;
    setBreakpoints(list => list.filter(n => n !== id));
    cancel();
    select('');
    commit(nodes.filter(n => n.id !== id).map(n => ({
      ...n, next: n.next === id ? undefined : n.next, otherwise: n.otherwise === id ? undefined : n.otherwise,
    })));
  }
  function linked(list: GraphNode[], to?: string) {
    if (!wire || !from) return list;
    return list.map(n => n === from ? { ...n, [wire.port]: to } : n);
  }
  function connect(to?: string) {
    if (wire && from && commit(linked(nodes, to))) cancel();
  }
  function add(kind: GraphKind) {
    let i = 1;
    while (nodes.some(n => n.id === 'rule' + i)) i++;
    const id = 'rule' + i;
    const attach = wire && from && !event(kind);
    const column = event(kind) ? 0 : branch(kind) || !nodes.some(n => branch(n.kind)) ? 1 : 2;
    const x = attach ? from.x + width + 64 : (32 - view.x) / view.zoom + column * (width + 64);
    let y = attach ? from.y + (wire.port === 'otherwise' ? 152 : 0) : (36 - view.y) / view.zoom;
    // Place beside the source or in a free slot in this type's column.
    const space = kind === 'motion' || kind === 'number' ? 190 : 155;
    while (nodes.some(n => Math.abs(n.x - x) < width + 28 && n.y + height(n) + 18 > y && n.y < y + space)) y += space;
    const next = [...(attach ? linked(nodes, id) : nodes), newNode(kind, id, { x: Math.round(x), y: Math.round(y) }, project, attach ? from.id : selected)];
    if (commit(next)) {
      cancel();
      select(id);
      const b = board.current!;
      if (view.x + (x + width + 12) * view.zoom > b.clientWidth || view.y + (y + 150) * view.zoom > b.clientHeight) fit(next);
    }
  }
  function world(e: PointEvent): Point {
    const rect = board.current!.getBoundingClientRect();
    return { x: (e.clientX - rect.left - view.x) / view.zoom, y: (e.clientY - rect.top - view.y) / view.zoom };
  }
  function startDrag(e: PointEvent, node?: GraphNode) {
    if (debug && node) return;
    if (e.button !== 0 || !nodes.length) return;
    cancel();
    select(node?.id ?? '');
    board.current!.setPointerCapture(e.pointerId);
    setDrag({ id: node?.id, origin: node ? { x: node.x, y: node.y } : view, start: { x: e.clientX, y: e.clientY } });
  }
  function position(d: Drag, p: Point) {
    const unit = d.id ? view.zoom : 1;
    const limit = (v: number) => Math.min(10000, Math.max(-10000, Math.round(v)));
    return { x: limit(d.origin.x + (p.x - d.start.x) / unit), y: limit(d.origin.y + (p.y - d.start.y) / unit) };
  }
  function startWire(source: GraphNode, port: Port) {
    const same = wire?.id === source.id && wire.port === port;
    cancel();
    setPointer(undefined);
    if (!same) setWire({ id: source.id, port });
  }
  function drop(e: PointEvent) {
    if (drag?.id) {
      const pos = position(drag, { x: e.clientX, y: e.clientY });
      if (pos.x !== drag.origin.x || pos.y !== drag.origin.y) commit(nodes.map(n => n.id === drag.id ? { ...n, ...pos } : n));
    } else if (wire) {
      const input = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-logic-input]');
      if (input?.dataset.logicInput) connect(input.dataset.logicInput);
    }
    setDrag(undefined);
  }

  const display = nodes.map(n => drag?.id === n.id && pointer ? { ...n, ...position(drag, pointer) } : n);
  const byId = new Map(display.map(n => [n.id, n]));
  const incoming = new Set(nodes.flatMap(n => [n.next, n.otherwise]));
  return <div className={'logic' + (debug ? ' debugging' : '')} onKeyDown={e => {
    if (e.key === 'Escape') { e.stopPropagation(); if (debug) toggleDebug(); else cancel(); }
    if (e.key === 'Delete' && selected && e.target === board.current) { e.stopPropagation(); remove(selected); }
  }}>
    <div className="bar">
      <h2><Workflow/>{debug ? 'Logic debugger' : 'Game logic'}</h2>
      {debug && <div className="logic-controls">
        <span className={snapshot?.paused ? 'paused' : ''}>{!snapshot ? 'Connecting' : snapshot.paused ? 'Paused' : 'Running'}</span>
        <button disabled={!snapshot} onClick={() => send(snapshot?.paused ? 'resume' : 'pause')}>
          {snapshot?.paused ? <><Play/>Resume</> : <><Pause/>Pause</>}
        </button>
        <button disabled={!snapshot} onClick={() => send('step')} title="Execute one logic node"><StepForward/>Step</button>
        <button disabled={!snapshot} title="Restart debugger" onClick={() => send('reset')}><RotateCcw/></button>
      </div>}
      <div className="tools">
        <button className="icon" title="Zoom out" onClick={() => zoom(1 / 1.2)}><Minus/></button>
        <button className="logic-zoom" title="Reset zoom" onClick={() => zoom(1 / view.zoom)}>{Math.round(view.zoom * 100)}%</button>
        <button className="icon" title="Zoom in" onClick={() => zoom(1.2)}><Plus/></button>
        <button className="icon logic-fit" title="Frame all nodes" onClick={() => fit()}><Focus/></button>
        {!!nodes.length && <button className={'logic-debug' + (debug ? ' stop' : '')} onClick={toggleDebug}>
          {debug ? <><Square/>End debug</> : <><Bug/>Debug</>}
        </button>}
        {!debug && <button className="logic-add" disabled={nodes.length >= maxGraphNodes} aria-expanded={menu}
          onClick={() => setMenu(!menu)}><Plus/>Add node</button>}
      </div>
    </div>
    {menu && <div className="logic-menu">
      {menuGroups.map(column => <div key={column[0].title} className={group(column[0].kinds[0])}>
        {column.map(({ title, kinds: list }) => <div key={title} role="group" aria-label={title}>
          <b>{title}</b>
          {list.map(kind => {
            const [label, Icon] = kinds[kind];
            return <button key={kind} onClick={() => add(kind)}><Icon/>{label}</button>;
          })}
        </div>)}
      </div>)}
    </div>}
    <div className="logic-board" tabIndex={0} ref={board}
      aria-label="Logic graph" style={{ backgroundPosition: view.x + 'px ' + view.y + 'px', backgroundSize: 22 * view.zoom + 'px ' + 22 * view.zoom + 'px' }}
      onWheel={e => {
        if (!nodes.length) return;
        const rect = e.currentTarget.getBoundingClientRect();
        zoom(e.deltaY > 0 ? .9 : 1 / .9, e.clientX - rect.left, e.clientY - rect.top);
      }}
      onPointerDown={e => { if (e.target === e.currentTarget) { setMenu(false); startDrag(e); } }}
      onPointerCancel={cancel}
      onPointerMove={e => {
        if (drag) {
          const p = { x: e.clientX, y: e.clientY };
          if (drag.id) setPointer(p);
          else setView({ ...view, ...position(drag, p) });
        } else if (wire) setPointer(world(e));
      }}
      onPointerUp={drop}>
      {!nodes.length && <div className="logic-empty" onPointerDown={() => setMenu(false)}>
        <div aria-hidden="true"><span className="trigger"><Zap/></span><ArrowRight/><span className="condition"><GitBranch/></span>
          <ArrowRight/><span className="action"><Gauge/></span></div>
        <h3>Build a game rule</h3>
        <p>Start with an event, then connect its output to an action. Add a condition to choose between two actions.</p>
        <button className="logic-add" onClick={example}><Sparkles/>Try a sprint example</button>
        <p>{project.nodes.some(n => n.role === 'player' && !n.hidden)
          ? 'Hold Shift to run faster in Play mode.' : 'Assign the Player role to an object to try sprinting.'}</p>
        <button onClick={() => add('start')}>Start with an event <ChevronRight/></button>
      </div>}
      <div className="logic-world" style={{ transform: 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.zoom + ')' }}>
        <svg className="logic-wires" aria-hidden="true">
          {display.flatMap(n => ports(n).map(port => {
            const target = byId.get(n[port] ?? '');
            if (!target) return null;
            const d = curve(outlet(n, port), { x: target.x, y: target.y + 18 });
            const active = debug && snapshot?.history.slice(0,5).some(item => item.id === n.id && item.next === target.id);
            return <g key={n.id + port} className={(port === 'otherwise' ? 'negative' : group(n.kind)) + (active ? ' traversed' : '')}>
              <path d={d} className="wire"/>
              <path d={d} className="wire-hit" onClick={() => {
                commit(nodes.map(o => o.id === n.id ? { ...o, [port]: undefined } : o));
                cancel();
              }}><title>Disconnect</title></path>
            </g>;
          }))}
          {wire && from && pointer && <path className="wire loose" d={curve(outlet(from, wire.port), pointer)}/>}
        </svg>
        {display.map(n => {
          const [label, Icon] = kinds[n.kind];
          return <article key={n.id} aria-label={label} className={'logic-node ' + group(n.kind) + (n.id === selected ? ' active' : '') +
            (debug && trace?.id === n.id ? ' executing' : '') + (breakpoints.includes(n.id) ? ' marked' : '')}
            style={{ left: n.x, top: n.y, width, height: height(n) }}>
            <div className="logic-title" onPointerDown={e => {
              board.current?.focus({ preventScroll: true });
              setPointer({ x: e.clientX, y: e.clientY });
              startDrag(e, n);
            }}>
              <Icon/>{label}
              <button className="logic-break" title={'Breakpoint · ' + label} aria-pressed={breakpoints.includes(n.id)}
                disabled={!!debug && !snapshot} onPointerDown={e => e.stopPropagation()} onClick={() => toggleBreakpoint(n.id)}><Circle/></button>
              {!debug && <button title={'Remove ' + label} onPointerDown={e => e.stopPropagation()} onClick={() => remove(n.id)}><X/></button>}
            </div>
            <fieldset className="logic-fields" disabled={!!debug}><Parameters project={project} node={n} edit={patch =>
              commit(nodes.map(o => o.id === n.id ? { ...o, ...patch } as GraphNode : o), 'logic-' + n.id)}/></fieldset>
            {!event(n.kind) && <button disabled={!!debug} data-logic-input={n.id} className={'socket input' + (incoming.has(n.id) ? ' wired' : '')}
              title={'Input · ' + label} onClick={e => { if (!e.detail) connect(n.id); }}/>}
            {ports(n).map(port => {
              const active = wire?.id === n.id && wire.port === port;
              const name = branch(n.kind) ? port === 'next' ? 'True' : 'False' : 'Output';
              return <button key={port} disabled={!!debug} style={{ top: outlet(n, port).y - n.y }} title={name + ' · ' + label}
                className={'socket output ' + (port === 'otherwise' ? 'negative' : '') + (n[port] || active ? ' wired' : '')}
                aria-pressed={active} onPointerDown={e => {
                  if (e.button !== 0) return;
                  board.current!.setPointerCapture(e.pointerId);
                  startWire(n, port);
                }} onClick={e => { if (!e.detail) startWire(n, port); }}>
                {branch(n.kind) && <span>{name}</span>}
              </button>;
            })}
          </article>;
        })}
      </div>
    </div>
    {debug && <div className="logic-lab">
      <div className="logic-live"><Player project={project} debug={debug}/></div>
      <div className="logic-inspect" aria-label="Pin values">
        <h3>{pinned ? 'Recorded' : snapshot?.pending ? 'Up next' : 'Last node'}</h3>
        <strong>{trace ? labelFor(trace.id) : 'Waiting for an event'}</strong>
        <dl>
          {trace && Object.entries(trace.pins).map(([k,v]) => <div key={k}><dt>{k}</dt><dd>{format(v)}</dd></div>)}
          {trace?.branch !== undefined && <div><dt>Branch</dt><dd>{String(trace.branch)}</dd></div>}
          {trace?.next && <div><dt>Next</dt><dd>{labelFor(trace.next)}</dd></div>}
        </dl>
        {snapshot && <><h3>Live values</h3><dl>
          <div><dt>Speed</dt><dd>{format(snapshot.speed)}</dd></div>
          <div><dt>Score</dt><dd>{snapshot.score}</dd></div>
          <div><dt>Time</dt><dd>{snapshot.time.toFixed(2)} s</dd></div>
          {Object.entries(snapshot.numbers ?? {}).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{format(value)}</dd></div>)}
        </dl></>}
      </div>
      <div className="logic-trace">
        <h3>Execution trace <span>{snapshot?.count ?? 0}</span>
          {pinned && <button onClick={() => pin(undefined)}>Follow live</button>}
        </h3>
        <div className="logic-history">
          {snapshot?.history.map((item,i) => <button key={snapshot.count-i} aria-pressed={item === (pinned ?? last)}
            onClick={() => pin(item === pinned ? undefined : item)}>
            <time>{item.time.toFixed(2)}</time>{labelFor(item.id)}
            {item.branch !== undefined && <b className={item.branch ? '' : 'negative'}>{String(item.branch)}</b>}
          </button>)}
        </div>
      </div>
    </div>}
    {debug ? <div className="logic-status"><Bug/>ZIPP preview · {breakpoints.length} breakpoint{breakpoints.length === 1 ? '' : 's'}
      <span>Click a node circle to pause before execution.</span>
      {!!snapshot?.dropped && <span className="missing">{snapshot.dropped} events dropped</span>}
    </div> : <div className="logic-status" role="status">
      {warning ? <span className="missing">{warning}</span> : wire && from
        ? <><Unplug/>Choose an input or add a node</>
        : selectedKind === 'impulse' ? <><Zap/>Apply an impulse to a dynamic body in a physics scene.</>
        : selectedKind === 'motion' ? <><Play/>Play starts a clip from the beginning. Use a key press or another one-time event.</>
        : selectedKind === 'contact' ? <><Bolt/>Fires when the selected body starts touching another body or the ground.</>
        : selectedKind === 'spin' || selectedKind === 'move'
        ? <><Move3d/>Every frame uses a rate per second. Other events apply a single step.</>
        : selectedKind && blockHints[selectedKind] ? <><MousePointer2/>{blockHints[selectedKind]}</>
        : <><MousePointer2/>Drag between ports to connect. Click a wire to remove it.</>}
      {wire && from && <>
        {from[wire.port] && <button onClick={() => connect()}><Link2Off/>Unlink</button>}
        <button onClick={cancel} title="Cancel connection"><X/></button>
      </>}
    </div>}
  </div>;
}
