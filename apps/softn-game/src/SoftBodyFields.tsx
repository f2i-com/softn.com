import { useState } from 'react';
import { ChevronDown, Spline } from 'lucide-react';
import {
  createCloth, createRope, createSoftSurface, closedSoftMesh, maxNodes, maxSoftParticles, softParticleCount,
  type GameNode, type GameProject, type SoftBodySettings, type SoftPin,
} from '@softn/game';
import { NumberField, Slider, Vector } from './Fields';

interface Props {
  project: GameProject;
  node: GameNode;
  patch: (fields: Partial<GameNode>, group?: string) => void;
}

export function NewSoftBody({project,change}: Pick<Props,'project'> & {change: (fields: Partial<GameProject>) => void}) {
  const [mode,setMode] = useState<SoftBodySettings['mode']>('cloth');
  const [cols,setCols] = useState(10), [rows,setRows] = useState(7);
  const [segments,setSegments] = useState(16);
  const add = () => {
    let n = 1;
    while (project.nodes.some(node => node.id === mode+'-'+n)) n++;
    const id = mode+'-'+n;
    const next = mode === 'cloth' ? createCloth(id,cols,rows) :
      mode === 'rope' ? createRope(id,segments) : createSoftSurface(id);
    next.name += ' '+n;
    change({nodes:[...project.nodes,next]});
  };
  return <details>
    <summary><Spline/>New soft body<ChevronDown/></summary>
    <div className="fields" style={{paddingInline:0}}>
      <label className="field"><span>Preset</span>
        <select value={mode} onChange={e=>setMode(e.target.value as SoftBodySettings['mode'])}>
          <option value="cloth">Cloth</option><option value="rope">Rope</option>
          <option value="surface">Soft ball</option>
        </select>
      </label>
      {mode === 'cloth' && <>
        <Slider label="Columns" min={2} max={32} step={1} value={cols} change={n=>setCols(Math.round(n))}/>
        <Slider label="Rows" min={2} max={32} step={1} value={rows} change={n=>setRows(Math.round(n))}/>
      </>}
      {mode === 'rope' && <Slider label="Segments" min={1} max={128} step={1} value={segments}
        change={n=>setSegments(Math.round(n))}/>}
      <button disabled={project.nodes.length >= maxNodes} onClick={add}>
        Add {mode === 'surface' ? 'soft ball' : mode}
      </button>
      <p>Select the new mesh to edit pins and wind. Press Play to simulate.</p>
    </div>
  </details>;
}

function PinFields({node,project,change}: Pick<Props,'node'|'project'> & {
  change: (pins: SoftPin[], group?: string) => void;
}) {
  const s = node.softBody!, mesh = node.mesh!;
  const count = softParticleCount(mesh,s.mode), rope = s.mode === 'rope';
  const [selected,select] = useState(0);
  const index = Math.min(selected,count-1);
  const pins = s.pins ?? [], pinned = new Set(pins.map(p=>p.index));
  const current = pins.find(p=>p.index === index);
  const edit = (p: SoftPin, group?: string) =>
    change(current ? pins.map(pin=>pin.index===index ? p : pin) : [...pins,p],group);
  const toggle = (i: number) => {
    select(i);
    change(pinned.has(i) ? pins.filter(p=>p.index!==i) : [...pins,{index:i}]);
  };
  const vertices = rope ? Array.from({length:count},(_,i)=>[i,0,0]) : mesh.vertices;
  const axes = [0,1,2].map(axis => {
    const values = vertices.map(v=>v[axis]), min = Math.min(...values);
    return {axis,min,span:Math.max(...values)-min};
  });
  const [x,y] = [...axes].sort((a,b)=>b.span-a.span).slice(0,2).sort((a,b)=>a.axis-b.axis);
  const height = rope ? 30 : 138;
  const mapped = vertices.map(v=>[
    x.span ? 12+(v[x.axis]-x.min)*216/x.span : 120,
    y.span ? height-12-(v[y.axis]-y.min)*(height-24)/y.span : height/2,
  ]);
  const top = vertices.flatMap((v,i)=>v[1] >= axes[1].min+axes[1].span-.00001 ? [{index:i}] : []);
  return <>
    <p>{count} {rope ? 'centerline points' : 'vertices'} · {pins.length} pinned.
      Click a point to pin or release it. Use its index to edit the attachment.</p>
    <svg viewBox={'0 0 240 '+height} role="group" aria-label="Soft body pins"
      style={{background:'var(--track)',borderRadius:6,width:'100%'}}>
      {rope ? <line stroke="currentColor" opacity={.35} x1={12} y1={15} x2={228} y2={15}/> :
        mesh.faces.map((f,i)=><polygon key={i} points={f.map(k=>mapped[k].join(',')).join(' ')}
          fill="none" stroke="currentColor" strokeOpacity={.14} strokeWidth={.7}/>)}
      {mapped.map(([cx,cy],i)=><circle key={i} cx={cx} cy={cy} style={{cursor:'pointer'}}
        r={Math.max(2,Math.min(5,rope ? 90/count : 48/Math.sqrt(count)))}
        stroke={index===i ? 'currentColor' : 'none'} strokeWidth={2}
        fill={pinned.has(i) ? 'var(--accent)' : 'currentColor'} fillOpacity={pinned.has(i) ? 1 : .42}
        onClick={()=>toggle(i)}><title>{(pinned.has(i)?'Release ':'Pin ')+i}</title></circle>)}
    </svg>
    <div className="actions">
      <button onClick={()=>change(rope ? [{index:0},{index:count-1}] : top)}>{rope ? 'Pin ends' : 'Pin top'}</button>
      <button onClick={()=>change([])} disabled={!pins.length}>Clear pins</button>
    </div>
    <div className="field"><span>Point</span>
      <NumberField label="Soft point index" min={0} max={count-1} step={1} value={index} onChange={n=>select(Math.round(n))}/>
      <button onClick={()=>toggle(index)}>{current ? 'Release' : 'Pin'}</button>
    </div>
    {current && <>
      <label className="field"><span>Follow</span>
        <select value={current.target ?? ''} onChange={e=>edit({index,target:e.target.value || undefined})}>
          <option value="">This mesh</option>
          {project.nodes.filter(n=>n.id!==node.id).map(n=><option key={n.id} value={n.id}>{n.name}</option>)}
        </select>
      </label>
      <label className="field"><input type="checkbox" checked={!!current.offset}
        onChange={e=>edit({...current,offset:e.target.checked ? [0,0,0] : undefined})}/>Custom local position</label>
      {current.offset && <Vector title="Pin offset" value={current.offset}
        onChange={offset=>edit({...current,offset},'pin-offset')}/>}
    </>}
  </>;
}

export function SoftBodyFields({node,project,patch}: Props) {
  const s = node.softBody, mesh = node.mesh!;
  if (!s) return <div className="fields">
    {mesh.vertices.length > maxSoftParticles ? <p>Reduce the mesh to 1,024 vertices to add a soft body.</p> :
      <button onClick={()=>patch({softBody:{mode:'surface'}})}>Make deformable</button>}
  </div>;
  const edit = (partial: Partial<SoftBodySettings>,group?:string)=>patch({softBody:{...s,...partial}},group);
  return <div className="fields">
    <div className="field"><span>Soft body</span><strong>{s.mode === 'surface' ? 'Surface' : s.mode === 'cloth' ? 'Cloth' : 'Rope'}</strong></div>
    {s.mode==='cloth' && <>
      <label className="field"><input type="checkbox" checked={!!s.gpu}
        onChange={e=>edit({gpu:e.target.checked})}/>Use WebGPU for cloth</label>
      {s.gpu && <p>{s.twoWay || s.softCollision || s.selfCollision
        ? 'This cloth uses the CPU while two-way, self or soft-body collisions are enabled.'
        : 'For decorative cloth only. Vertex and state queries are unavailable on the GPU. F3 shows how many meshes use WebGPU.'}</p>}
    </>}
    <PinFields node={node} project={project} change={(pins,group)=>edit({pins},group)}/>
    <Slider label="Stretch resistance" value={s.stiffness ?? .93} change={stiffness=>edit({stiffness},'soft-stretch')}/>
    <Slider label="Bend resistance" value={s.bend ?? .08} change={bend=>edit({bend},'soft-bend')}/>
    {s.mode === 'surface' && (closedSoftMesh(mesh) ? <>
      <Slider label="Keep volume" value={s.volume ?? .7} change={volume=>edit({volume},'soft-volume')}/>
      <Slider label="Pressure" value={s.pressure ?? 1} min={.1} max={3} change={pressure=>edit({pressure},'soft-pressure')}/>
    </> : <p>Only a closed mesh with consistent winding can hold pressure.</p>)}
    <Vector title="Wind acceleration" value={s.wind ?? [0,0,0]} min={-100} max={100}
      onChange={wind=>edit({wind},'soft-wind')}/>
    <div className="field"><span>Gravity</span>
      <NumberField label="Soft gravity scale" min={-100} max={100} value={s.gravityScale ?? 1}
        onChange={gravityScale=>edit({gravityScale},'soft-gravity')}/>× world
    </div>
    <div className="field"><span>Drag</span>
      <NumberField label="Soft damping" min={0} max={100} value={s.damping ?? 1}
        onChange={damping=>edit({damping},'soft-damping')}/>per second
    </div>
    <div className="field"><span>Collision radius</span>
      <NumberField label="Soft collision radius" min={.001} max={10} step={.005} value={s.radius ?? .035}
        onChange={radius=>edit({radius},'soft-radius')}/>
    </div>
    <Slider label="Friction" value={s.friction ?? .5} change={friction=>edit({friction},'soft-friction')}/>
    <label className="field"><input type="checkbox" checked={!!s.twoWay}
      onChange={e=>edit({twoWay:e.target.checked})}/>Push rigid bodies</label>
    {(s.twoWay || s.softCollision) && <div className="field"><span>Total mass</span>
      <NumberField label="Soft mass" value={s.mass ?? 1} min={.01} max={10000}
        onChange={mass=>edit({mass},'soft-mass')}/>kg
    </div>}
    {s.twoWay && <>
      <label className="field"><span>Soft body layer</span>
        <select value={s.layer ?? 1} onChange={e=>edit({layer:Number(e.target.value)})}>
          {Array.from({length:8},(_,i)=><option key={i} value={i+1}>Layer {i+1}</option>)}
        </select>
      </label>
      <p>Both collision masks must include the other layer. Free points share the impact.
        Pinned points act as moving supports.</p>
    </>}
    <label className="field"><input type="checkbox" checked={!!s.selfCollision}
      onChange={e=>edit({selfCollision:e.target.checked})}/>Self collision</label>
    <label className="field"><input type="checkbox" checked={!!s.softCollision}
      onChange={e=>edit({softCollision:e.target.checked})}/>Collide with soft bodies</label>
    {s.softCollision && <p>Enable this on both meshes. Set the collision radius near half the point spacing.</p>}
    <Slider label="Passes" min={1} max={12} step={1} value={s.iterations ?? 5}
      change={iterations=>edit({iterations:Math.round(iterations)},'soft-passes')}/>
    <div role="group" aria-label="Soft collision layers"
      style={{display:'grid',gridTemplateColumns:'repeat(8,1fr)',gap:3}}>
      {Array.from({length:8},(_,i)=>{
        const mask = s.mask ?? 255, bit = 1<<i, on = !!(mask & bit);
        return <button key={i} className={on?'selected':''} aria-pressed={on} aria-label={'Collide with layer '+(i+1)}
          style={{padding:0,height:27}} onClick={()=>edit({mask:mask^bit})}>{i+1}</button>;
      })}
    </div>
    <p>Points collide with the ground and bodies on the selected layers. Use closer points for thin obstacles.</p>
    <button onClick={()=>patch({softBody:undefined})}>Remove soft body</button>
  </div>;
}
