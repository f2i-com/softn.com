import { useRef,useState,type PointerEvent } from 'react';
import { Plus,Trash2 } from 'lucide-react';
import { blendTriangles2D,blendWeights2D,type BlendTree2D,type BlendPoint2D } from '@softn/game';
import { NumberField } from './Fields';
import './blendPlane.css';

interface Props {
  tree: BlendTree2D;
  clips: string[];
  values: Record<string,number>;
  change: (tree:BlendTree2D,group?:string)=>void;
  preview: (x:number,y:number)=>void;
}

const extent = (points:BlendPoint2D[],axis:'x'|'y') => Math.max(1,...points.map(p=>Math.abs(p[axis])));
const limit = (value:number,size:number) => Math.max(-size,Math.min(size,value));
const size = 244, center = size/2, radius = 99;
const round = (n:number) => Math.round(n*1000)/1000;
const parameter = (values:Props['values'],name:string) => Object.hasOwn(values,name) ? values[name] : 0;

export function BlendPlane({tree,clips,values,change,preview}:Props) {
  const {points} = tree;
  const [index,select] = useState(0);
  const [moving,edit] = useState(false);
  const drag = useRef<number>();
  const selected = Math.min(index,points.length-1);
  const point = points[selected];
  const x = parameter(values,tree.x), y = parameter(values,tree.y);
  const width = extent(points,'x'), height = extent(points,'y');
  const at = (px:number,py:number) => [center+radius*limit(px/width,1),center-radius*limit(py/height,1)];
  const [cx,cy] = at(x,y);
  const weights = blendWeights2D(points,x,y);
  const triangles = blendTriangles2D(points);
  const available = (x:number,y:number) => !points.some(p => p.x===x && p.y===y);
  function update(i:number,patch:Partial<BlendPoint2D>) {
    const next = {...points[i],...patch};
    if (points.some((p,j)=>j!==i && p.x===next.x && p.y===next.y)) return;
    change({...tree,points:points.map((p,j)=>j===i ? next : p)},'blend-point-'+i);
  }
  function place(e:PointerEvent<SVGSVGElement>) {
    if (drag.current===undefined) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = round(limit(((e.clientX-rect.left)*size/rect.width-center)/radius,1)*width);
    const py = round(limit((center-(e.clientY-rect.top)*size/rect.height)/radius,1)*height);
    if (drag.current===-1) preview(px,py);
    else update(drag.current,{x:px,y:py});
  }
  function add() {
    let px = x,py = y;
    // Start at the preview cursor when free, then try a regular lattice.
    for (let j=0;j<81 && !available(px,py);j++) {
      px = round(((j%9)-4)/4*width);
      py = round((4-Math.floor(j/9))/4*height);
    }
    change({...tree,points:[...points,{x:px,y:py,clip:clips.find(name=>!points.some(p=>p.clip===name)) ?? clips[0]}]});
    select(points.length);
    edit(true);
  }
  return <>
    <div className="actions">
      <button aria-pressed={!moving} onClick={()=>edit(false)}>Test blend</button>
      <button aria-pressed={moving} onClick={()=>edit(true)}>Move points</button>
    </div>
    <svg className="blend-plane" viewBox={'0 0 '+size+' '+size} aria-label="2D blend plane" role="group"
      onPointerDown={e=>{
        if (e.button!==0) return;
        const id = (e.target as Element).closest('[data-point]')?.getAttribute('data-point');
        if (moving && !id) return;
        drag.current = moving ? Number(id) : -1;
        e.currentTarget.setPointerCapture(e.pointerId);
        if (moving) select(Number(id));
        else place(e);
      }}
      onPointerMove={place} onLostPointerCapture={()=>{drag.current=undefined;}}>
      {[0,1,2,3,4,5,6,7,8].map(i=>{
        const p = center+radius*(i-4)/4;
        return <path key={i} d={'M23 '+p+'H221 M'+p+' 23V221'} stroke={i===4 ? 'var(--faint)' : 'var(--border)'}/>;
      })}
      {triangles.map((t,i)=><polygon key={i} points={t.map(j=>at(points[j].x,points[j].y).join(',')).join(' ')}
        stroke="var(--muted)" fill={t.some(j=>weights[j]>0) && t.reduce((s,j)=>s+weights[j],0)>.99999 ? 'var(--accent)':'none'} fillOpacity=".15"/>)}
      {!triangles.length && <polyline fill="none" stroke="var(--muted)"
        points={[...points].sort((a,b)=>a.x-b.x||a.y-b.y).map(p=>at(p.x,p.y).join(',')).join(' ')}/>}
      {[[-width,0],[width,0],[0,height],[0,-height]].map(([x,y],i)=>{
        const [px,py] = at(x,y);
        return <text key={i} x={px+(i<2 ? 0 : 19)} y={py+(i<2 ? -18 : 0)}>{x||y}</text>;
      })}
      {points.map((p,i)=>{
        const [px,py] = at(p.x,p.y);
        return <g key={i} data-point={i} style={{cursor:moving?'grab':'crosshair'}}>
          <title>{p.clip} · {p.x}, {p.y}</title>
          <circle cx={px} cy={py} r="10" stroke={moving && i===selected ? 'var(--caution)' : 'var(--accent)'}
            strokeWidth={moving && i===selected ? 2.5 : 1} fill="var(--well)"/>
          <circle cx={px} cy={py} r="9.5" fill="var(--accent)" fillOpacity={weights[i]*.4}/>
          <text x={px} y={py}>{i+1}</text>
        </g>;
      })}
      <g pointerEvents="none" stroke="var(--caution)" strokeWidth="2" fill="none">
        <circle cx={cx} cy={cy} r="6"/>
        <path d={'M'+(cx-10)+' '+cy+'h20 M'+cx+' '+(cy-10)+'v20'}/>
      </g>
    </svg>
    <div className="blend-values" aria-label="Blend weights">
      {points.map((p,i)=>weights[i]>1e-6 && <button key={i} onClick={()=>select(i)}>
        <span>{i+1} · {p.clip}</span><meter value={weights[i]}/><b>{Math.round(100*weights[i])}%</b>
      </button>)}
    </div>
    <div className="actions">
      <select aria-label="Blend point" value={selected} onChange={e=>select(+e.target.value)}>
        {points.map((p,i)=><option key={i} value={i}>{i+1} · {p.clip}</option>)}
      </select>
      <button disabled={points.length>=32} aria-label="Add blend point" onClick={add}><Plus size={14}/></button>
      <button disabled={points.length<=2} aria-label="Remove blend point"
        onClick={()=>change({...tree,points:points.filter((_,i)=>i!==selected)})}><Trash2 size={14}/></button>
    </div>
    <div className="field"><span>Point {selected+1}</span>
      {(['x','y'] as const).map(axis=><label key={axis}>{axis.toUpperCase()} <NumberField
        label={'Point '+axis.toUpperCase()} value={point[axis]} onChange={v=>update(selected,{[axis]:v})}/></label>)}
    </div>
    <label className="field"><span>Clip</span>
      <select aria-label="Point clip" value={point.clip} onChange={e=>update(selected,{clip:e.target.value})}>
        {clips.map(name=><option key={name}>{name}</option>)}
      </select>
    </label>
  </>;
}
