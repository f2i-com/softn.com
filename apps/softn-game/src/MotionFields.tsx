import { useLayoutEffect,useState } from 'react';
import { ChevronDown, Diamond, Film, Pause, Play, Plus, Trash2 } from 'lucide-react';
import { motionInputs, type GameNode,type GameProject,type MotionClip,type MotionGraph,type MotionState,
  type MotionTrack,type MotionTransition } from '@softn/game';
import { NumberField, Slider, Vector } from './Fields';
import { BlendPlane } from './BlendPlane';
import { MotionMixer } from './MotionMixer';
import { EventFields, LayerFields } from './MotionLayers';
import { motionPreview,previewShot,previewInput,type MotionPreview } from './motionPreview';
import { MotionSelectorFields } from './MotionSelectorFields';

interface Props {
  project: GameProject;
  selected?: GameNode;
  change: (fields: Partial<GameProject>, group?: string) => boolean;
}

function Name({ label,value,save }: { label:string; value:string; save:(name:string)=>void }) {
  return <label className="field"><span>{label}</span><input key={value} aria-label={label}
    style={{width:'65%',borderRadius:5,padding:'5px 8px',background:'var(--field)',color:'inherit',border:'none'}}
    maxLength={128} defaultValue={value} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
    onBlur={e => {
      const next = e.target.value.trim();
      if (next && next !== value) save(next);
      e.target.value = value;
    }}/></label>;
}

export function MotionFields(props: Props) {
  const layers = props.project.motionLayers ?? [];
  const [id,select] = useState('');
  const layer = layers.find(item => item.id === id);
  const layerIndex = layers.findIndex(item => item.id === id);
  function reorder(offset:number) {
    const next=layers.slice();
    if (!layer || !layers[layerIndex+offset]) return;
    next.splice(layerIndex,1);
    next.splice(layerIndex+offset,0,layer);
    props.change({motionLayers:next});
  }
  const graph = layer?.graph ?? props.project.motion;
  const [open,setOpen] = useState(false);
  const create = (): MotionGraph => ({ clips:[{name:'Clip 1',duration:2,tracks:[]}],playing:false });
  const change: Props['change'] = (patch,group) => {
    if (!layer) return props.change(patch,group);
    const next = patch.motion;
    const result = props.change({ motionLayers:next ? layers.map(item =>
      item === layer ? { ...item,graph:next } : item) : layers.filter(item => item !== layer) },
      group && layer.id + '-' + group);
    if (result && !next) select('');
    return result;
  };
  function add() {
    let i = layers.length + 1;
    while (layers.some(l => l.id === 'layer-' + i || l.name === 'Layer ' + i)) i++;
    const item = { id:'layer-' + i, name:'Layer ' + i, graph:create() };
    if (props.change({ motionLayers:[...layers,item] })) select(item.id);
  }
  return <details className="constraints" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary><Film size={15}/>Motion<ChevronDown size={14}/></summary>
    <div className="fields">
      {open && !!layers.length && <label className="field"><span>Layer</span>
        <select aria-label="Motion layer" value={layer?.id ?? ''} onChange={e => select(e.target.value)}>
          <option value="">Main</option>
          {layers.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </label>}
      {open && layer && <>
        <Name label="Layer name" value={layer.name} save={name => props.change({
          motionLayers:layers.map(l => l === layer ? { ...l,name } : l)
        })}/>
        <small>Layer ID · <code>{layer.id}</code></small>
        {layers.length>1 && <div className="actions">
          <button disabled={!layerIndex} onClick={()=>reorder(-1)} title="Apply this layer earlier in the stack">↑ Earlier</button>
          <button disabled={layerIndex===layers.length-1} onClick={()=>reorder(1)} title="Apply this layer later in the stack">↓ Later</button>
        </div>}
      </>}
      {open && (graph ? <MotionEditor key={layer?.id ?? ''} {...props} change={change} graph={graph}/> :
        <div className="actions"><button onClick={() => props.change({ motion:create() })}>
          <Plus size={14}/>Create motion clip</button></div>)}
      {open && graph && layers.length < 15 && <div className="actions">
        <button onClick={add}><Plus size={14}/>Add motion layer</button>
      </div>}
    </div>
  </details>;
}

function MotionEditor({ graph:g,selected:n,change,project }: Props & { graph: MotionGraph }) {
  const [confirm,ask] = useState(false);
  const [cursor,display] = useState<MotionPreview>();
  useLayoutEffect(() => {
    display(undefined);
    if (g.playing === false) return;
    const tick = window.setInterval(() => display(motionPreview.get(g)),66);
    return () => window.clearInterval(tick);
  },[g]);
  const edit = (patch: Partial<MotionGraph>,group?: string) => change({ motion:{...g,...patch} },group && 'motion-'+group);
  const { states=[],transitions=[],clips,root } = g;
  const current = g.current ?? clips[0].name;
  const state = states.find(s => s.name === current);
  const clip = clips.find(c => c.name === (state?.clip ?? current))!;
  const time = Math.min(g.time ?? 0,clip.duration);
  const choices = [...states,...clips].map(s => s.name);
  const options = (items:string[]) => items.map(s => <option key={s}>{s}</option>);
  const clipOptions = options(clips.map(c => c.name));
  const inputs = motionInputs(g,current);
  const setState = (patch: Partial<MotionState>,group?:string) => edit({states:states.map(s => s === state ? {...s,...patch} : s)},group);
  const setClip = (patch: Partial<MotionClip>) => edit({ clips:clips.map(c => c === clip ? {...clip,...patch} : c),playing:false });
  const track = clip.tracks.find(t => t.node === n?.id);
  const keys = track?.keys ?? [];
  const key = keys.find(k => k.time===time) ?? keys.find(k => Math.abs(k.time-time) < .000001);
  // A held Blender channel may have two samples just a fraction of a frame
  // apart. Keep ordinary timestamps compact without hiding that distinction.
  function keyLabel(value:number,index:number) {
    const neighbours=[keys[index-1],keys[index+1]];
    for(const digits of [4,7,10]) {
      const label=value.toFixed(digits);
      if(!neighbours.some(other=>other?.time.toFixed(digits)===label)) return Number(label);
    }
    return value;
  }
  function updateTrack(patch:Partial<MotionTrack>) {
    const next:MotionTrack = {node:n!.id,keys,...track,...patch};
    const duration = Math.max(clip.duration,...(next.pose ?? []).map(k => k.time));
    const tracks = clip.tracks.filter(t => t !== track);
    if (next.keys.length || next.pose?.length) tracks.push(next);
    setClip({tracks,duration});
  }
  function add(asState:boolean) {
    let i=1, name;
    do { name=(asState ? 'State ' : 'Clip ')+i++; } while (choices.includes(name));
    edit({current:name,time:0,playing:false,...(asState
      ? { states:[...states,{name,clip:clip.name}] }
      : { clips:[...clips,{name,duration:2,tracks:[]}] })});
  }
  function rename(name:string) {
    if (choices.includes(name)) return;
    const ref = (s:string) => s === current ? name : s;
    edit({current:name,reference:g.reference && ref(g.reference),clips:clips.map(c => ({...c,name:ref(c.name)})),
      states:states.map(s => ({...s,name:ref(s.name),clip:ref(s.clip),
        oneShot:s.oneShot && {...s.oneShot,input:ref(s.oneShot.input),clip:ref(s.oneShot.clip)},
        selector:s.selector && {...s.selector,inputs:s.selector.inputs.map(i=>({...i,clip:ref(i.clip)}))},
        blend2D:s.blend2D && {...s.blend2D,
        points:s.blend2D.points.map(p=>({...p,clip:ref(p.clip)}))},blend:s.blend && {...s.blend,
        points:s.blend.points.map(p => ({...p,clip:ref(p.clip)}))}})),
      transitions:transitions.map(t => ({...t,from:ref(t.from),to:ref(t.to)}))});
  }
  function remove() {
    const remaining = clips.filter(c => c.name !== current);
    if (!remaining.length) return change({motion:undefined});
    edit({current:remaining[0].name,time:0,playing:false,clips:remaining,
      states:states.filter(s => s !== state),transitions:transitions.filter(t => t.from !== current && t.to !== current)});
    ask(false);
  }
  const referenced = g.reference===current || states.some(s => s.clip === current ||
    s.selector?.inputs.some(i=>i.clip===current) ||
    s.oneShot?.input===current || s.oneShot?.clip===current || s.blend?.points.some(p => p.clip === current) ||
    s.blend2D?.points.some(p=>p.clip===current));
  const blend = state?.blend;
  const plane = state?.blend2D;
  const shot=state?.oneShot;
  const live=cursor?.shots[current];
  const linked=states.flatMap(s=>[s.timeScale,s.oneShot?.timeScale]);
  const params = new Set([...Object.keys(g.parameters ?? {}),...states.flatMap(s => [s.blend?.parameter,s.blend2D?.x,s.blend2D?.y]),
    ...transitions.map(t => t.parameter),...linked]);
  function changeSpace(space:string) {
    const second = clips.find(c => c !== clip)?.name ?? clip.name;
    if (space==='selector') {
      setState({discrete:undefined,layer:undefined,oneShot:undefined,blend:undefined,blend2D:undefined,
        selector:{fade:.25,inputs:[{name:'Input 1',clip:clip.name},{name:'Input 2',clip:second}]}});
    } else if (space==='shot') {
      setState({selector:undefined,discrete:undefined,blend:undefined,blend2D:undefined,layer:{mode:'override'},
        oneShot:{input:clip.name,clip:second,fadeIn:.08,fadeOut:.1}});
    } else if (space==='2d') {
      const x = blend?.parameter ?? 'moveX', y = x==='moveY' ? 'moveZ' : 'moveY';
      const points = blend?.points.map(p => ({x:p.at,y:0,clip:p.clip})) ??
        [{x:0,y:0,clip:clip.name},{x:1,y:0,clip:second}];
      if (points.length<32) points.push({x:0,y:1,clip:clips.find(c=>!points.some(p=>p.clip===c.name))?.name ?? clip.name});
      setState({selector:undefined,layer:undefined,oneShot:undefined,blend:undefined,blend2D:{x,y,points}});
    } else if (space==='1d') {
      const line = plane?.points.filter(p=>p.y===0).sort((a,b)=>a.x-b.x).map(p=>({at:p.x,clip:p.clip}));
      setState({selector:undefined,layer:undefined,oneShot:undefined,blend2D:undefined,blend:{parameter:plane?.x ?? 'speed',
        points:line && line.length>=2 ? line : [{at:0,clip:clip.name},{at:1,clip:second}]}});
    } else setState({selector:undefined,discrete:undefined,layer:undefined,oneShot:undefined,blend:undefined,blend2D:undefined});
  }
  const actor = project.nodes.find(node => node.id === root?.node);
  const seek = (time:number) => edit({time,playing:false},'time');
  return <>
    <label className="field"><span>Start in</span>
      <select aria-label="Motion playback" value={current} onChange={e => { ask(false);edit({current:e.target.value,time:0}); }}>
        {!!states.length && <optgroup label="States">{options(states.map(s => s.name))}</optgroup>}
        <optgroup label="Clips">{clipOptions}</optgroup>
      </select>
    </label>
    <div className="actions">
      <button onClick={() => {
        const live = motionPreview.get(g);
        if (g.playing !== false) edit({playing:false,time:live?.time ?? time,current:live?.current ?? current});
        else edit({playing:true,time:time >= clip.duration ? 0 : time});
      }}>{g.playing === false ?
        <><Play size={13}/>Preview</> : <><Pause size={13}/>Pause</>}</button>
      <button onClick={() => add(false)} disabled={clips.length>=128}><Plus size={13}/>Clip</button>
      <button onClick={() => add(true)} disabled={states.length>=128}><Plus size={13}/>State</button>
    </div>
    {cursor && <small>{cursor.current} · {cursor.time.toFixed(2)} / {cursor.duration.toFixed(2)} s
      {cursor.transition ? ' · '+Math.round(100*cursor.transition.weight)+'% blend' : ''}</small>}
    <Slider label="Seek (s)" max={clip.duration} value={cursor?.current === current ? cursor.time : time} change={seek}/>
    <LayerFields nodes={project.nodes} selected={n} layer={g.layer} change={(layer,group)=>edit({layer},group)}/>
    {(g.reference || g.layer?.mode==='additive' || states.some(s=>s.layer?.mode==='additive')) &&
      <label className="field"><span>Reference</span>
        <select aria-label="Additive reference" value={g.reference ?? ''} onChange={e=>edit({reference:e.target.value || undefined})}>
          <option value="">Scene and bind pose</option>{clipOptions}
        </select>
      </label>}
    <Name label={state ? 'State name' : 'Clip name'} value={current} save={rename}/>
    {state ? <>
      <label className="field"><span>Cycle clip</span>
        <select value={clip.name} onChange={e => setState({clip:e.target.value})}>{clipOptions}</select>
      </label>
      <Slider label="Rate" min={0} max={4} value={state.speed ?? 1} change={speed => setState({speed})}/>
      <label className="field"><span>Link rate to parameter</span>
        <input type="checkbox" checked={!!state.timeScale} onChange={e=>setState({timeScale:e.target.checked?'rate':undefined})}/>
      </label>
      {state.timeScale && <Name label="Rate input" value={state.timeScale} save={timeScale=>setState({timeScale})}/>}
      <label className="field"><span>Independent seek</span><input type="checkbox" checked={!!state.seekable}
        onChange={e=>setState({seekable:e.target.checked,seekTime:undefined})}/></label>
      {state.seekable && <>
        <Slider label="Start (s)" max={clip.duration} value={state.seekTime ?? 0}
          change={seekTime=>setState({seekTime},'seek-input')}/>
        <div className="actions">
          <button disabled={g.playing===false} onClick={()=>previewInput(g,current,0)}>Replay input</button>
          <button disabled={g.playing===false} onClick={()=>previewInput(g,current,state.seekTime ?? 0)}>Seek to start</button>
        </div>
      </>}
      <label className="field"><span>Blending</span>
        <select aria-label="Blend space" value={state.selector ? 'selector' : shot ? 'shot' : plane ? '2d' : blend ? '1d' : 'off'} onChange={e=>changeSpace(e.target.value)}>
          <option value="off">Single clip</option>
          <option value="1d">1D · thresholds</option>
          <option value="2d">2D · blend plane</option>
          <option value="shot">One-shot</option>
          <option value="selector">Transition inputs</option>
        </select>
      </label>
      {state.selector && <MotionSelectorFields graph={g} selector={state.selector} state={current}
        options={inputs} cursor={cursor} change={(selector,group)=>setState({selector},group)}/>}
      {(blend || plane) && !state.layer && <label className="field"><span>Sampling</span>
        <select aria-label="Blend sampling" value={state.discrete ?? ''} onChange={e=>
          setState({discrete:e.target.value as MotionState['discrete'] || undefined})}>
          <option value="">Interpolated</option>
          <option value="reset">Discrete · reset</option>
          <option value="carry">Discrete · carry</option>
        </select>
      </label>}
      {shot && <>
        <label className="field"><span>Base input</span>
          <select aria-label="One-shot base" value={shot.input} onChange={e=>setState({oneShot:{...shot,input:e.target.value}})}>
            {options(inputs)}</select></label>
        <label className="field"><span>Action</span>
          <select aria-label="One-shot clip" value={shot.clip} onChange={e=>setState({oneShot:{...shot,clip:e.target.value}})}>
            {clipOptions}</select></label>
        <div className="actions">
          {(['fire','fadeOut','abort'] as const).map((action,i)=><button key={action}
            disabled={g.playing===false || (i!==0 && !live?.active)} onClick={()=>previewShot(g,current,action)}>
            {['Fire','Fade out','Abort'][i]}</button>)}
        </div>
        <small role="status" aria-label="One-shot status">{g.playing===false ? 'Start Preview to fire the action.' :
          live?.active ? 'Active · '+live.time.toFixed(2)+' s · '+Math.round(100*live.weight)+'%' : 'Ready'}</small>
        {(['fadeIn','fadeOut'] as const).map((field,i)=><Slider key={field} label={i ? 'Out (s)' : 'In (s)'}
          max={Math.max(2,shot[field] ?? 0)} value={shot[field] ?? 0} change={seconds=>setState({oneShot:{...shot,[field]:seconds}},field)}/>)}
        <label className="field"><span>Fire on entry</span><input type="checkbox" checked={!!shot.start}
          onChange={e=>setState({oneShot:{...shot,start:e.target.checked}})}/></label>
        <label className="field"><span>Repeat after a delay</span><input type="checkbox" checked={shot.restart!==undefined}
          onChange={e=>setState({oneShot:{...shot,restart:e.target.checked?1:undefined}})}/></label>
        {shot.restart!==undefined && <Slider label="Delay (s)" max={Math.max(10,shot.restart)} value={shot.restart}
          change={restart=>setState({oneShot:{...shot,restart}},'restart')}/>}
        <label className="field"><span>Link action rate</span><input type="checkbox" checked={!!shot.timeScale}
          onChange={e=>setState({oneShot:{...shot,timeScale:e.target.checked?'actionRate':undefined}})}/></label>
        {shot.timeScale && <Name label="Action rate" value={shot.timeScale} save={timeScale=>setState({oneShot:{...shot,timeScale}})}/>}
        <LayerFields state shot nodes={project.nodes} selected={n} layer={state.layer}
          change={(layer,group)=>setState({layer},group)}/>
      </>}
      {plane && <>
        {(['x','y'] as const).map(axis=><Name key={axis} label={axis.toUpperCase()+' input'} value={plane[axis]}
          save={v=>{ if (v!==plane[axis==='x'?'y':'x']) setState({blend2D:{...plane,[axis]:v}}); }}/>)}
        <BlendPlane tree={plane} clips={inputs} values={g.parameters ?? {}}
          change={(blend2D,group)=>setState({blend2D},group)}
          preview={(x,y)=>edit({parameters:{...g.parameters,[plane.x]:x,[plane.y]:y}},'point-preview')}/>
      </>}
      {blend && <>
        <Name label="Blend on" value={blend.parameter} save={parameter => setState({blend:{...blend,parameter}})}/>
        {blend.points.map((point,i) => {
          function update(patch?:Partial<typeof point>) {
            const points = blend!.points.flatMap(p => p !== point ? [p] : patch ? [{...p,...patch}] : []);
            setState({blend:{...blend!,points}});
          }
          return <div key={i} className="field motion-threshold">
            <NumberField label={'Threshold '+(i+1)} value={point.at}
              min={i ? blend.points[i-1].at+.001 : -10000} max={(blend.points[i+1]?.at ?? 10001)-.001}
              onChange={at => update({at})}/>
            <select aria-label={'Blend clip '+(i+1)} title={point.clip} value={point.clip} onChange={e => update({clip:e.target.value})}>{options(inputs)}</select>
            <button aria-label="Remove threshold" disabled={blend.points.length<=2} onClick={() => update()}><Trash2 size={13}/></button>
          </div>;
        })}
        <div className="actions"><button disabled={blend.points.length>=(state.layer ? 3 : 32)} onClick={() =>
          setState({blend:{...blend,points:[...blend.points,{at:blend.points.at(-1)!.at+1,clip:clip.name}]}})}>Add threshold</button></div>
        {!state.discrete && blend.points.length<=3 && <LayerFields state center={blend.points.length===3} nodes={project.nodes} selected={n} layer={state.layer}
          change={(layer,group)=>setState({layer},group)}/>}
      </>}
      <MotionMixer graph={g} state={state} edit={edit} open={name => {
        ask(false);
        edit({current:name,playing:false,time:0});
      }}/>
    </> : <>
      <div className="field"><span>Length (s)</span><NumberField label="Clip length" value={clip.duration}
        min={Math.max(.01,clip.events?.at(-1)?.time ?? 0,...clip.tracks.flatMap(t => [t.keys.at(-1)?.time ?? 0,...(t.pose ?? []).map(k=>k.time)]))}
        onChange={duration => setClip({duration})}/>
        <label><input type="checkbox" checked={clip.loop ?? g.loop ?? true} onChange={e => setClip({ loop:e.target.checked })}/> Loop</label>
      </div>
      <EventFields key={clip.name} markers={clip.events ?? []} duration={clip.duration}
        time={cursor?.current===current ? cursor.time : time} seek={seek} save={events=>setClip({events})}/>
      {n ? <>
        <strong>{n.name} · {keys.length} keys</strong>
        {!!keys.length && <label className="field"><span>Jump to</span>
          <select aria-label="Transform keys" value={key?.time ?? ''} onChange={e => seek(+e.target.value)}>
            <option disabled value="">Select key</option>{keys.map((k,i) =>
              <option key={k.time} value={k.time}>{keyLabel(k.time,i)} s</option>)}
          </select></label>}
        <div className="actions">
          <button onClick={() => updateTrack({keys:[...keys.filter(k => k !== key),{time,position:n.position,rotation:n.rotation,scale:n.scale,visible:!n.hidden}]
            .sort((a,b)=>a.time-b.time)})}><Diamond size={13}/>{key ? 'Overwrite from object' : 'Key object transform'}</button>
          {key && <button aria-label="Remove motion key" onClick={() => updateTrack({keys:keys.filter(k => k!==key)})}><Trash2 size={13}/></button>}
        </div>
        {key && <>
          {(['position','rotation','scale'] as const).map(k => key[k] &&
            <Vector key={k} title={'Key '+k} value={key[k]} onChange={v =>
              updateTrack({keys:keys.map(item => item === key ? {...key,[k]:v} : item)})}/>)}
          {(['visible','step'] as const).map(k => <label key={k} className="field"><span>{k === 'step' ? 'Hold until next key' : 'Visible'}</span>
            <input type="checkbox" checked={key[k] ?? (k==='visible' && !n.hidden)}
              onChange={e => updateTrack({keys:keys.map(item => item === key ? {...key,[k]:e.target.checked} : item)})}/></label>)}
        </>}
        {(!!n.animation?.keys.length || !!track?.pose) && <div className="actions">
          {!!n.animation?.keys.length && <button onClick={() => updateTrack({pose:n.animation!.keys})}>Copy bone keys</button>}
          {track?.pose && <button onClick={() => updateTrack({pose:undefined})}>Clear {track.pose.length} bone keys</button>}
        </div>}
      </> : <small>Select an object to record a key.</small>}
    </>}
    {[...params].map(p => p && <div className="field" key={p}>
      <span style={{width:'58%',overflow:'hidden'}}>{p}</span>
      <NumberField label={'Parameter '+p} value={Object.hasOwn(g.parameters ?? {},p) ? g.parameters![p] : linked.includes(p) ? 1 : 0}
        onChange={v => edit({parameters:{...g.parameters,[p]:v}},'parameter-'+p)}/></div>)}
    <strong>Transitions</strong>
    {transitions.filter(t => t.from === current).map((t,i) => {
      const update = (patch:Partial<MotionTransition>) => edit({transitions:transitions.map(r => r === t ? {...r,...patch} : r)});
      return <div className="fields" style={{padding:0}} key={i}>
        <div className="actions"><select aria-label="Destination" value={t.to} onChange={e => update({to:e.target.value})}>
          {options(choices.filter(c => c !== current))}</select>
          <button aria-label="Remove transition" onClick={() => edit({transitions:transitions.filter(r => r !== t)})}><Trash2 size={13}/></button>
        </div>
        <label className="field"><span>Travel only</span><input type="checkbox" checked={!!t.manual}
          onChange={e => update({manual:e.target.checked})}/></label>
        <label className="field"><span>Sync phase</span><input type="checkbox" checked={!!t.sync}
          onChange={e => update({sync:e.target.checked})}/></label>
        <div className="field"><span>Priority</span><NumberField label="Transition priority" min={0} max={1000000}
          value={t.priority ?? 1} onChange={value => update({priority:Math.round(value)})}/></div>
        {!t.manual && <label className="field"><span>Require parameter</span><input type="checkbox" checked={!!t.parameter}
          onChange={() => update({parameter:t.parameter ? undefined : 'speed'})}/></label>}
        {!t.manual && t.parameter && <>
          <Name label="Parameter" value={t.parameter} save={parameter => update({parameter})}/>
          <div className="field"><span>Condition</span>
            <select aria-label="Comparison" value={t.op ?? '>'} onChange={e => update({op:e.target.value as MotionTransition['op']})}>
              {options(['>','>=','<','<=','==','!='])}
            </select>
            <NumberField label="Transition threshold" value={t.value ?? 0} onChange={value => update({value})}/>
          </div>
        </>}
        <Slider label="Min phase" value={t.exitTime ?? (t.parameter ? 0 : 1)} change={exitTime => update({exitTime})}/>
        <Slider label="Fade (s)" max={2} value={t.fade ?? .2} change={fade => update({fade})}/>
      </div>;
    })}
    <div className="actions"><button disabled={choices.length<2 || transitions.length>=256} onClick={() =>
      edit({transitions:[...transitions,{from:current,to:choices.find(c => c !== current)!}]})}><Plus size={13}/>Transition</button></div>
    <label className="field"><span>Root motion</span><select aria-label="Root motion" value={root?.node ?? ''}
      onChange={e => edit({root:e.target.value ? {node:e.target.value} : undefined})}>
      <option value="">Off</option>{project.nodes.map(node => <option key={node.id} value={node.id}>{node.name}</option>)}
    </select></label>
    {root && <>
      {actor?.model?.joints && <label className="field"><span>Extract</span>
        <select value={root.bone ?? ''} onChange={e => edit({root:{...root,bone:e.target.value ? +e.target.value : undefined}})}>
          <option value="">Object</option>{actor.model.bones.map((b,i) => <option value={i} key={i}>{b}</option>)}
        </select></label>}
      <div className="field"><span>Axes</span>{['X','Y','Z'].map((a,i) => <button key={a}
        aria-pressed={!!((root.axes ?? 7)&(1<<i))} onClick={() => edit({root:{...root,axes:(root.axes ?? 7)^(1<<i)}})}>{a}</button>)}</div>
      <label className="field"><span>Move in actor space</span>
        <input type="checkbox" checked={root.local ?? root.bone !== undefined} onChange={e => edit({root:{...root,local:e.target.checked}})}/>
      </label>
    </>}
    <div className="actions">
      <button disabled={referenced} title={referenced ? 'Used by a state' : undefined} onClick={() => confirm ? remove() : ask(true)}>
        <Trash2 size={14}/>{confirm ? 'Confirm removal' : state ? 'Remove state' : 'Remove clip'}</button>
      {confirm && <button onClick={() => ask(false)}>Cancel</button>}
    </div>
  </>;
}
