import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Network, Plus, X } from 'lucide-react';
import {
  createCurveGraph, createGeometryGraph, createScatterGraph, geometryInputs, geometryMath, geometryOperations, geometryOutput, geometryVectorMath,
  type GameNode, type GeometryGraph, type GeometryGroup, type GeometryNode, type GeometryOperation,
  type GeometryParameter, type GeometrySocket, type GeometryValue,
} from '@softn/game';
import { NumberField, Vector } from './Fields';
import { CurvePathFields } from './CurvePathFields';
import { undoKey } from './undoKeys';
import './geometryNodes.css';

interface Props {
  node:GameNode;
  nodes:GameNode[];
  graph:GeometryGraph;
  change:(graph:GeometryGraph,key?:string)=>void;
}

function Value({label,value,set,integer}:{label:string;value:GeometryValue;set:(v:GeometryValue)=>void;integer?:boolean}) {
  return Array.isArray(value) ? <Vector title={label} value={value} onChange={set}/> :
    <label className="field"><span>{label}</span>
      <NumberField label={label} value={value} step={integer ? 1 : .05}
        onChange={v=>set(integer ? Math.round(v) : v)}/></label>;
}
function fresh(items:{id:string}[],prefix:string) {
  let i=1;
  while(items.some(p=>p.id===prefix+i)) i++;
  return prefix+i;
}
function link(socket?:GeometrySocket) {
  if (!socket || typeof socket!=='object' || Array.isArray(socket)) return '';
  return 'node' in socket ? socket.node : '@'+socket.parameter;
}
function title(n:GeometryNode) {
  return n.name ?? geometryOperations[n.op];
}

type Point=[number,number];
function Diagram({group,selected,select,move}:{group:GeometryGroup;selected:string;select:(id:string)=>void;
  move:(n:GeometryNode,p:Point)=>void}) {
  const [drag,setDrag]=useState<{id:string;dx:number;dy:number;point?:Point}>();
  const edges=group.nodes.flatMap(n=>Object.entries(n.inputs).filter(([,v])=>link(v)).map(([label,v])=>
    ({to:n.id,from:link(v),label})));
  const depth=new Map<string,number>(),rows=new Map<number,number>(),coords=new Map<string,Point>();
  function column(id:string):number {
    if (!depth.has(id)) depth.set(id,Math.max(0,...edges.filter(e=>e.to===id).map(e=>column(e.from)+1)));
    return depth.get(id)!;
  }
  const boxes=[
    ...group.parameters.map(p=>({id:'@'+p.id,name:p.name,kind:'Input · '+p.type,location:undefined})),
    ...group.nodes.map(n=>({id:n.id,name:title(n),kind:n.id===group.output ? 'Group output' :
      (n.operation ?? geometryOutput(n.op))+' · '+n.id,location:n.location})),
  ];
  for(const box of boxes) {
    const col=column(box.id);
    const row=rows.get(col) ?? 0;
    rows.set(col,row+1);
    coords.set(box.id,(drag?.id===box.id && drag.point) || box.location || [20+col*198,20+row*86]);
  }
  return <div className="gn-scroll">
    <div className="gn-canvas" style={{width:Math.max(...[...coords.values()].map(p=>p[0]+175)),
      height:Math.max(...[...coords.values()].map(p=>p[1]+90))}}>
      <svg width="100%" height="100%" aria-hidden>
        {edges.map(({from,to,label})=>{
          const [x,y]=coords.get(from)!,[u,v]=coords.get(to)!;
          return <path key={to+'-'+label} d={`M${x+150} ${y+28} C ${x+213} ${y+28},${u-63} ${v+28},${u} ${v+28}`}
            stroke={selected===from || selected===to ? 'var(--accent)' : 'var(--faint)'} strokeWidth="2" fill="none"/>;
        })}
      </svg>
      {boxes.map(box=>{
        const [left,top]=coords.get(box.id)!;
        return <button key={box.id} aria-pressed={selected===box.id} className="gn-node"
          style={{left,top}} data-input={box.id.startsWith('@')} data-output={group.output===box.id}
          onClick={()=>select(box.id)} onPointerDown={e=>{
            select(box.id);
            if (box.id.startsWith('@')) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setDrag({id:box.id,dx:e.clientX-left,dy:e.clientY-top});
          }} onPointerMove={e=>{
            if (drag?.id===box.id) setDrag({...drag,point:[Math.max(0,e.clientX-drag.dx),Math.max(0,e.clientY-drag.dy)]});
          }} onPointerCancel={()=>setDrag(undefined)} onPointerUp={()=>{
            if (drag?.id===box.id && drag.point!==undefined) {
              const n=group.nodes.find(n=>n.id===box.id)!;
              if (n.location?.[0]!==left || n.location?.[1]!==top) move(n,drag.point);
            }
            setDrag(undefined);
          }}>
          <strong>{box.name}</strong><small>{box.kind}</small>
        </button>;
      })}
    </div>
  </div>;
}

export function GeometryNodeFields({graph,change,node,nodes}:Props) {
  const [open,setOpen]=useState(false);
  const [active,setActive]=useState(''),[selected,setSelected]=useState('');
  const [op,setOp]=useState<GeometryOperation>('transform');
  const [kind,setKind]=useState<GeometryParameter['type']>('value');
  const root=graph.groups[0],g=graph.groups.find(s=>s.id===active) ?? root;
  const p=g.parameters.find(p=>'@'+p.id===selected);
  const n=g.nodes.find(n=>n.id===selected) ?? g.nodes.find(n=>n.id===g.output)!;
  const update=(target:GeometryGroup,patch:Partial<GeometryGroup>,key?:string)=>
    change({...graph,groups:graph.groups.map(s=>s===target ? {...s,...patch} : s)},key && target.id+key);
  const edit=(target:GeometryNode,patch:Partial<GeometryNode>,key?:string)=>
    update(g,{nodes:g.nodes.map(q=>q===target ? {...q,...patch} : q)},key && target.id+key);
  const param=(s:GeometryGroup,target:GeometryParameter,patch:Partial<GeometryParameter>)=>
    update(s,{parameters:s.parameters.map(a=>a===target ? {...a,...patch} : a)},target.id);
  const choices=graph.groups.slice(1).filter(s=>s!==g);
  function add() {
    const id=fresh(g.nodes,'n');
    const next:GeometryNode={id,op,inputs:{}};
    if (op==='group') next.group=choices[0].id;
    if (op==='align') next.axis=graph.up==='Z' ? 2 : 1;
    if (op==='curvePath') next.knots=[{position:[-1,0,0],right:[-.5,1,0]},{position:[1,0,0],left:[.5,1,0]}];
    if (op==='storeNamed' || op==='named' || op==='exists') next.attribute='value';
    update(g,{nodes:[...g.nodes,next]});setSelected(id);
  }
  function newGroup() {
    const id=fresh(graph.groups,'g');
    const def:GeometryGroup={id,name:'Group '+id,output:'move',parameters:[
      {id:'mesh',name:'Geometry',type:'geometry'},{id:'offset',name:'Offset',type:'vector',value:[0,0,0]}],
    nodes:[{id:'move',op:'transform',inputs:{geometry:{parameter:'mesh'},translation:{parameter:'offset'}}}]};
    change({...graph,groups:[...graph.groups,def]});setActive(id);setSelected('');
  }
  function addInput() {
    const id=fresh(g.parameters,'p');
    const input:GeometryParameter={id,name:'Input '+id,type:kind,
      value:kind==='geometry' ? undefined : kind==='vector' ? [0,0,0] : 1};
    update(g,{parameters:[...g.parameters,input]});setSelected('@'+id);
  }
  function remove() {
    const key=p ? '@'+p.id : n.id;
    change({...graph,groups:graph.groups.map(s=>({...s,
      parameters:s.parameters.filter(a=>a!==p),
      nodes:s.nodes.filter(q=>p || q!==n).map(q=>({...q,inputs:Object.fromEntries(Object.entries(q.inputs)
        .filter(([k,v])=>!(s===g && link(v)===key || p && q.group===g.id && k===p.id)))})),
    }))});
    setSelected('');
  }
  function socket(name:string,value?:GeometrySocket) {
    const inputs={...n.inputs};
    if (value===undefined) delete inputs[name];else inputs[name]=value;
    edit(n,{inputs},name);
  }
  const sources=nodes.filter(o=>o.id!==node.id).flatMap(o=>o.modifiers?.items.flatMap(m=>
    m.kind==='geometryNodes' ? [{name:o.name,graph:m.graph}] : []) ?? []);
  const child=graph.groups.find(s=>s.id===n.group);
  return <>
    {root.parameters.map(a=>a.value!==undefined && <Value key={a.id} label={a.name} value={a.value}
      integer={a.type==='integer'} set={value=>param(root,a,{value})}/>)}
    <button onClick={()=>setOpen(true)}><Network/>Edit geometry graph</button>
    <select value="" aria-label="Replace geometry graph" onChange={e=>{
      if(!e.target.value) return;
      change(e.target.value==='spiral' ? createCurveGraph() :
        e.target.value==='scatter' ? createScatterGraph() : createGeometryGraph());
      setSelected('');setActive('');
    }}>
      <option value="">Replace with preset…</option>
      <option value="radial">Radial copies</option>
      <option value="spiral">Spiral sweep</option>
      <option value="scatter">Surface scatter</option>
    </select>
    {!!sources.length && <select value="" aria-label="Copy geometry graph" onChange={e=>{
      if(e.target.value) change(structuredClone(sources[Number(e.target.value)].graph));
    }}>
      <option value="">Copy graph from…</option>
      {sources.map((s,i)=><option value={i} key={i}>{s.name} · {s.graph.groups[0].name}</option>)}
    </select>}
    {open && createPortal(<section className="gn-panel" role="dialog" aria-label="Geometry Nodes"
      onKeyDown={e=>{if(!undoKey(e))e.stopPropagation();if(e.key==='Escape')setOpen(false);}}>
      <div className="gn-bar">
        <Network size={16}/><strong>Geometry Nodes</strong>
        <select aria-label="Geometry group" value={g.id} onChange={e=>{setActive(e.target.value);setSelected('');}}>
          {graph.groups.map(s=><option key={s.id} value={s.id}>{s.name}{s===root?' (root)':''}</option>)}
        </select>
        <button onClick={newGroup} disabled={graph.groups.length>=16}><Plus/>New group</button>
        <select aria-label="Geometry operation" value={op} onChange={e=>setOp(e.target.value as GeometryOperation)}>
          {Object.entries(geometryOperations).map(([k,label])=><option key={k} value={k}>{label}</option>)}
        </select>
        <button disabled={op==='group' && !choices.length} onClick={add}><Plus/>Add node</button>
        <button onClick={()=>update(g,{nodes:g.nodes.map(q=>({...q,location:undefined}))})}>Arrange</button>
        <button onClick={()=>setOpen(false)}><X/>Done</button>
      </div>
      <Diagram group={g} selected={p ? '@'+p.id : n.id} select={setSelected}
        move={(q,location)=>edit(q,{location})}/>
      <div className="gn-fields" key={g.id+selected}>
        <label className="field"><span>Group</span><input aria-label="Group name" maxLength={80} value={g.name}
          onChange={e=>update(g,{name:e.target.value},'name')}/></label>
        <div className="gn-row"><select aria-label="New input type" value={kind} onChange={e=>setKind(e.target.value as typeof kind)}>
          {['value','integer','vector','geometry'].map(k=><option key={k}>{k}</option>)}</select>
          <button onClick={addInput}><Plus/>Add input</button></div>
        {p ? <>
          <strong>Group input · {p.type}</strong>
          <label className="field"><span>Name</span><input aria-label="Input name" maxLength={80} value={p.name}
            onChange={e=>param(g,p,{name:e.target.value})}/></label>
          {p.value!==undefined && <Value label="Default" value={p.value} integer={p.type==='integer'} set={value=>param(g,p,{value})}/>}
          <button onClick={remove}>Remove input</button>
        </> : <>
          <strong>{geometryOperations[n.op]} · {n.id}</strong>
          <label className="field"><span>Label</span><input aria-label="Node label" maxLength={80} value={n.name ?? ''}
            onChange={e=>edit(n,{name:e.target.value || undefined},'label')}/></label>
          {n.knots && <CurvePathFields knots={n.knots} zUp={graph.up==='Z'} cyclic={!!n.inputs.cyclic}
            change={(knots,key)=>edit(n,{knots},key)}/>}
          {(n.op==='storeNamed' || n.op==='named' || n.op==='exists') &&
            <label className="field"><span>Attribute</span><input aria-label="Attribute name" value={n.attribute ?? 'value'}
              maxLength={80} onChange={e=>edit(n,{attribute:e.target.value || undefined},'attribute')}/></label>}
          {child && <select aria-label="Group definition" value={child.id} onChange={e=>edit(n,{group:e.target.value,inputs:{}})}>
            {choices.map(a=><option value={a.id} key={a.id}>{a.name}</option>)}</select>}
          {(n.op==='math' || n.op==='vectorMath') && <select aria-label="Math operation" value={n.operation ?? 'add'}
            onChange={e=>edit(n,{operation:e.target.value as GeometryNode['operation']})}>
            {(n.op==='math'?geometryMath:geometryVectorMath).map(o=><option key={o}>{o}</option>)}</select>}
          {(n.op==='separate' || n.op==='align') && <label className="field"><span>Axis</span>
            <select aria-label="Axis" value={n.axis ?? (n.op==='align' ? graph.up==='Z' ? 2:1 : 0)}
              onChange={e=>edit(n,{axis:Number(e.target.value) as 0|1|2})}>
              {['X','Y','Z'].map((axis,i)=><option key={i} value={i}>{axis}</option>)}</select></label>}
          {n.op==='distribute' && <small>Density is points per square unit. Poisson enforces minimum spacing.</small>}
          {Object.entries(geometryInputs(graph,n)).map(([key,base])=>{
            const port=child?.parameters.find(a=>a.id===key);
            const label=port?.name ?? key;
            const v=n.inputs[key],source=link(v),geometry=base===null;
            const normal=n.op==='extrude' && key==='offset';
            const autoID=n.op.startsWith('random') && key==='id';
            const fill=!child && key==='fill';
            const endpoints=n.op==='line' && key==='endpoints';
            if(n.op==='distribute' && (key==='distance' || key==='factor') && !n.inputs.method) return null;
            if(n.op==='compare' && key==='epsilon' && Number(n.inputs.test ?? 2)<4) return null;
            if(n.op==='boolean' && key==='b' && n.inputs.logic===2) return null;
            const modes=fill ? ['None','N-gon','Triangle fan'] : endpoints ? ['Offset','End points'] :
              key==='mode' && n.op==='trimCurve' ? ['Factor','Length'] :
                key==='mode' ? ['Count','Length','Evaluated'] :
                key==='method' ? ['Random','Poisson'] :
                key==='pivot' ? ['Auto','X','Y','Z'] :
                key==='domain' ? n.op==='filter' ? ['Points','','Faces'] : ['Vertices','Edges','Faces','Corners'] :
                key==='logic' ? ['And','Or','Not','Nand','Nor','Xnor','Xor','Imply','Not imply'] :
                key==='test' ? ['Less than','Less or equal','Greater than','Greater or equal','Equal','Not equal'] :
                  !child && ['cyclic','reverse','caps','invert','center','useRadius','local'].includes(key) ? ['Off','On'] : undefined;
            return <div key={key} className="gn-port">
              <label className="field"><span>{label}</span>
                <select aria-label={'Connect '+label} value={source} onChange={e=>{
                  const id=e.target.value;
                  socket(key,!id ? undefined : id.startsWith('@') ? {parameter:id.slice(1)} : {node:id});
                }}>
                  <option value="">{geometry ? 'Original mesh' : key==='position' ? 'Current position' :
                    normal ? 'Face normal' : autoID ? 'Point ID or index' : 'Local value'}</option>
                  {g.parameters.filter(a=>(a.type==='geometry')===geometry).map(a=>
                    <option key={a.id} value={'@'+a.id}>Input · {a.name}</option>)}
                  {g.nodes.filter(q=>q!==n && (geometryOutput(q.op)==='geometry')===geometry).map(q=>
                    <option key={q.id} value={q.id}>{title(q)} · {q.id}</option>)}
                </select></label>
              {!source && base!==null && key!=='position' && !normal && !autoID && (
                modes ? <select aria-label={key==='mode' ? 'Sampling mode' : label+' mode'} value={Number(v ?? base)}
                  onChange={e=>socket(key,Number(e.target.value))}>
                  {modes.map((s,i)=>
                    s && <option key={s} value={i}>{s}</option>)}</select> :
                  <Value label={label} value={v as GeometryValue ?? base}
                    integer={port?.type==='integer' || n.op==='randomInt' ||
                      ['seed','id','count','resolution','points','segments','rings','rows','columns','sides','vertices'].includes(key)}
                    set={value=>socket(key,value)}/>)}
            </div>;
          })}
          <div className="gn-row">
            {geometryOutput(n.op)==='geometry' && <button disabled={g.output===n.id}
              onClick={()=>update(g,{output:n.id})}>{g.output===n.id ? 'Group output' : 'Set as output'}</button>}
            <button disabled={g.output===n.id} onClick={remove}>Remove node</button>
          </div>
        </>}
        <small>{graph.up ?? 'Y'} up · rotations in radians · {node.mesh?.vertices.length} vertices</small>
      </div>
    </section>,document.body)}
  </>;
}
