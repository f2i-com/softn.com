import { useState, type PointerEvent } from 'react';
import type { CurveKnot, Vec3 } from '@softn/game';
import { NumberField, Vector } from './Fields';

type Handle='position'|'left'|'right';
interface Drag { index:number; handle:Handle; origin:Vec3; x:number; y:number; scale:number }
const midpoint=(a:Vec3,b:Vec3):Vec3=>[(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2];

function adjust(knot:CurveKnot,key:Handle,value:Vec3):CurveKnot {
  if(key!=='position') return {...knot,[key]:value};
  const move=(v?:Vec3)=>v && v.map((a,i)=>a+value[i]-knot.position[i]) as Vec3;
  return {...knot,position:value,left:move(knot.left),right:move(knot.right)};
}

export function CurvePathFields({knots,zUp,cyclic,change}:{
  knots:CurveKnot[];zUp:boolean;cyclic:boolean;change:(next:CurveKnot[],key?:string)=>void;
}) {
  const [point,setPoint]=useState(0);
  const [plane,setPlane]=useState(zUp?'XZ':'XY');
  const [drag,setDrag]=useState<Drag>();
  const [draft,setDraft]=useState<CurveKnot[]>();
  const points=draft ?? knots;
  const index=Math.min(point,points.length-1),knot=points[index];
  const h='XYZ'.indexOf(plane[0]),v='XYZ'.indexOf(plane[1]);
  const bounds=knots.flatMap(k=>[k.position,k.left ?? k.position,k.right ?? k.position]);
  const extremes=(i:number)=>{
    const coords=bounds.map(p=>p[i]);return [Math.min(...coords),Math.max(...coords)];
  };
  const [left,right]=extremes(h),[bottom,top]=extremes(v);
  const scale=Math.min(223/Math.max(.001,right-left),96/Math.max(.001,top-bottom));
  const x=(p:Vec3)=>128+(p[h]-(left+right)/2)*scale,y=(p:Vec3)=>62-(p[v]-(top+bottom)/2)*scale;
  const coord=(p:Vec3)=>x(p)+' '+y(p);
  const start=(e:PointerEvent<SVGCircleElement>,i:number,handle:Handle)=>{
    e.currentTarget.setPointerCapture(e.pointerId);
    setPoint(i);
    setDrag({index:i,handle,origin:points[i][handle]!,x:e.clientX,y:e.clientY,scale:scale*(e.currentTarget.getScreenCTM()?.a ?? 1)});
  };
  const path=points.slice(cyclic?0:1).map((b,j)=>{
    const a=points[(j+points.length-(cyclic?1:0))%points.length];
    return 'M'+coord(a.position)+' C'+coord(a.right ?? a.position)+' '+coord(b.left ?? b.position)+' '+coord(b.position);
  }).join('');
  const update=(item:CurveKnot,key?:string)=>change(knots.map((p,i)=>index===i ? item : p),key && index+key);
  const split=()=>{
    // De Casteljau subdivision preserves the curve and both tangent directions.
    const i=cyclic ? index : Math.min(index,knots.length-2),j=(i+1)%knots.length;
    const a=knots[i],b=knots[j],next=[...knots];
    const middle:CurveKnot={position:midpoint(a.position,b.position),radius:((a.radius ?? 1)+(b.radius ?? 1))/2,
      tilt:((a.tilt ?? 0)+(b.tilt ?? 0))/2};
    if(a.right || b.left) {
      const p=a.right ?? a.position,q=b.left ?? b.position;
      const first=midpoint(a.position,p),last=midpoint(q,b.position),center=midpoint(p,q);
      next[i]={...a,right:first};next[j]={...b,left:last};
      middle.left=midpoint(first,center);middle.right=midpoint(center,last);
      middle.position=midpoint(middle.left,middle.right);
    }
    next.splice(i+1,0,middle);
    change(next);setPoint(i+1);
  };
  const toggleHandles=()=>{
    if(knot.left || knot.right) return update({...knot,left:undefined,right:undefined});
    const previous=points[index-1] ?? (cyclic ? points.at(-1)! : knot);
    const next=points[index+1] ?? (cyclic ? points[0] : knot);
    const handle=(f:number)=>knot.position.map((x,i)=>x+(next.position[i]-previous.position[i])*f/5) as Vec3;
    update({...knot,left:handle(-1),right:handle(1)});
  };
  return <>
    <div className="gn-row">
      <select aria-label="Spline point" value={index} onChange={e=>setPoint(Number(e.target.value))}>
        {points.map((_,i)=><option key={i} value={i}>Point {i+1}</option>)}
      </select>
      <select aria-label="Spline view" value={plane} onChange={e=>setPlane(e.target.value)}>
        {['XY','XZ','YZ'].map(p=><option key={p}>{p}</option>)}
      </select>
    </div>
    <svg className="gn-spline" viewBox="0 0 256 124" aria-label="Drag spline points or handles"
      onPointerMove={e=>{
        if(!drag) return;
        const p:Vec3=[...drag.origin];
        p[h]+=(e.clientX-drag.x)/drag.scale;p[v]-=(e.clientY-drag.y)/drag.scale;
        setDraft(knots.map((k,i)=>i===drag.index ? adjust(k,drag.handle,p) : k));
      }} onPointerUp={()=>{
        if(draft) change(draft);
        setDrag(undefined);setDraft(undefined);
      }} onPointerCancel={()=>{setDrag(undefined);setDraft(undefined);}}>
      <path d={path} fill="none" stroke="var(--accent)" strokeWidth="2"/>
      {(['left','right'] as const).map(key=>{
        const p=knot[key];
        return p && <g key={key}>
          <path d={'M'+coord(p)+' L'+coord(knot.position)} stroke="var(--orange)" fill="none" strokeDasharray="3 2"/>
          <circle cx={x(p)} cy={y(p)} r="4" fill="var(--orange)" onPointerDown={e=>start(e,index,key)}/>
        </g>;
      })}
      {points.map((p,i)=><circle key={i} cx={x(p.position)} cy={y(p.position)} r={index===i?5:4}
        fill={index===i?'var(--accent)':'var(--bright)'} stroke="var(--well)" onPointerDown={e=>start(e,i,'position')}/>)}
    </svg>
    <div className="gn-row">
      <button onClick={split}>Split segment</button>
      <button onClick={()=>change(knots.filter((_,i)=>i!==index))} disabled={knots.length<=(cyclic ? 3:2)}>Delete point</button>
    </div>
    <Vector title="Point" value={knot.position} onChange={v=>update(adjust(knot,'position',v),'position')}/>
    <button onClick={toggleHandles}>{knot.left || knot.right ? 'Remove handles' : 'Add Bézier handles'}</button>
    {knot.left && <Vector title="Left handle" value={knot.left} onChange={left=>update({...knot,left},'left')}/>}
    {knot.right && <Vector title="Right handle" value={knot.right} onChange={right=>update({...knot,right},'right')}/>}
    <label className="field"><span>Radius</span><NumberField label="Point radius" min={.001} step={.05}
      value={knot.radius ?? 1} onChange={radius=>update({...knot,radius},'radius')}/></label>
    <label className="field"><span>Tilt</span><NumberField label="Point tilt" step={.05}
      value={knot.tilt ?? 0} onChange={tilt=>update({...knot,tilt},'tilt')}/></label>
  </>;
}
