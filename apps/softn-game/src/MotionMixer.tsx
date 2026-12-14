import { ChevronRight, CornerDownRight, GitFork, Plus } from 'lucide-react';
import { canNestMotion, motionWeights, type MotionGraph, type MotionState } from '@softn/game';
import './motionMixer.css';

interface Props {
  graph: MotionGraph;
  state: MotionState;
  open: (name:string) => void;
  edit: (patch:Partial<MotionGraph>) => void;
}

const links = (state:MotionState) => state.oneShot ? [{clip:state.oneShot.input}] :
  state.selector?.inputs ?? state.blend?.points ?? state.blend2D?.points ?? [];

/** A navigator for shared submixes. Display each reachable state once,
 * even when several branches reuse it. The contribution meters show the
 * aggregate weight of each leaf across all paths from this state. */
export function MotionMixer({graph,state,open,edit}:Props) {
  const states = graph.states ?? [];
  const index = new Map(states.map(s => [s.name,s]));
  const parents = states.filter(s => links(s).some(p => p.clip === state.name));
  const seen = new Set<string>();
  const rows: { name:string;depth:number }[] = [];
  function walk(s:MotionState,depth:number) {
    if (seen.has(s.name)) return;
    seen.add(s.name);
    rows.push({name:s.name,depth});
    for (const p of links(s)) {
      const source = index.get(p.clip);
      if (source) walk(source,depth+1);
    }
  }
  walk(state,0);
  const weights = motionWeights(graph,state.name,new Map(Object.entries(graph.parameters ?? {})));
  const first = state.oneShot || state.selector ? undefined : links(state).find(p => !index.has(p.clip));
  function nest() {
    if (!first) return;
    let n=1;
    const occupied = (id:string) => index.has(id) || graph.clips.some(c => c.name === id);
    while (occupied('Mix ' + n) || Object.hasOwn(graph.parameters ?? {},'weight' + n)) n++;
    const name = 'Mix ' + n, parameter = 'weight' + n;
    const next:MotionState = { name,clip:first.clip,blend:{parameter,points:[
      {at:0,clip:first.clip},{at:1,clip:graph.clips.find(c => c.name !== first.clip)?.name ?? first.clip},
    ]} };
    const update = <T extends {clip:string}>(p:T) => Object.is(p,first) ? { ...p,clip:name } : p;
    const parent = { ...state,blend:state.blend && { ...state.blend,points:state.blend.points.map(update) },
      blend2D:state.blend2D && { ...state.blend2D,points:state.blend2D.points.map(update) } };
    edit({ states:[...states.map(s => s === state ? parent : s),next],playing:false });
  }
  if (!parents.length && !links(state).length) return null;
  return <div className="motion-mixer">
    <strong><GitFork size={13}/>Blend hierarchy</strong>
    {!!parents.length && <div className="motion-parents">{parents.map(s =>
      <button type="button" key={s.name} onClick={() => open(s.name)}>↑ {s.name}</button>)}</div>}
    <div className="motion-branches">{rows.map(({name,depth}) =>
      <button type="button" key={name} disabled={!depth} onClick={() => open(name)}
        aria-label={'Inspect mix ' + name} style={{paddingLeft:8 + Math.min(5,depth)*9}}>
        {depth>0 && <CornerDownRight size={12}/>}<span>{name}</span>
        <small>{index.get(name)?.selector ? 'Switch' : index.get(name)?.seekable ? 'Seek' :
          index.get(name)?.oneShot ? 'Shot' : index.get(name)?.layer?.mode==='additive' ? 'Add' : index.get(name)?.layer ? 'Mask' :
          index.get(name)?.blend2D ? '2D' : index.get(name)?.blend ? '1D' : 'Clip'}</small>
        {depth > 0 && <ChevronRight size={12}/>}
      </button>)}</div>
    <div className="motion-leaves">{weights.map(({clip,weight}) =>
      <div key={clip}><span title={clip}>{clip}</span><meter value={weight} max={1}/><b>{Math.round(weight*100)}%</b></div>)}</div>
    {first && canNestMotion(graph,state.name) && <button type="button" className="motion-nest" onClick={nest}
      title={'Replace ' + first.clip + ' with an editable 1D blend'}><Plus size={13}/>Nest blend</button>}
  </div>;
}
