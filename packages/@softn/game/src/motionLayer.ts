import { Euler, Quaternion } from 'three';
import type { GameNode, Vec3 } from './project';
import type { MotionKey, MotionClip } from './motion';

export type MotionChannel = 'position'|'rotation'|'scale'|'visible';
export interface MotionMask {
  node:string;
  /** Omit to include every transform channel. An empty list is bone-only. */
  channels?:MotionChannel[];
  /** Omit to include all authored bones. Indices refer to the model's joint list. */
  bones?:number[];
}
export interface MotionLayer {
  mode?:'override'|'additive';
  weight?:number;
  /** An allow-list. Omit the entire mask to include all targets. */
  mask?:MotionMask[];
}

export interface MotionMarker {
  name:string;
  time:number;
  target?:string;
  args?:(number|boolean|string)[];
}
export interface MotionEvent extends MotionMarker {
  clip:string;
  layer:string;
  weight:number;
}
export type MotionFrame = MotionKey & { pose?:number[][] };

const channels:MotionChannel[]=['position','rotation','scale','visible'];
export function validateLayer(layer:MotionLayer|undefined, nodes:Map<string,GameNode>) {
  if (layer === undefined) return;
  const bad = () => { throw new Error('Invalid motion layer or track mask.'); };
  if (!layer || (layer.mode!==undefined && layer.mode!=='override' && layer.mode!=='additive') ||
      (layer.weight!==undefined && (!Number.isFinite(layer.weight) || layer.weight<0 || layer.weight>1)) ||
      (layer.mask!==undefined && (!Array.isArray(layer.mask) || layer.mask.length>128))) bad();
  const seen=new Set<string>();
  for (const m of layer.mask ?? []) {
    if (!m || !nodes.has(m.node) || seen.has(m.node)) bad();
    seen.add(m.node);
    const count=nodes.get(m.node)?.model?.joints?.length ?? 0;
    if (m.channels!==undefined && (!Array.isArray(m.channels) || m.channels.length>4 ||
        m.channels.some(c=>!channels.includes(c)) || new Set(m.channels).size!==m.channels.length)) bad();
    if (m.bones!==undefined && (!Array.isArray(m.bones) || m.bones.length>count ||
        m.bones.some(i=>!Number.isInteger(i) || i<0 || i>=count) || new Set(m.bones).size!==m.bones.length)) bad();
  }
}

export function validateEvents(clip:MotionClip) {
  if (clip.events===undefined) return;
  const valid=Array.isArray(clip.events) && clip.events.length<=256 && clip.events.every((e,i) =>
    e && typeof e.name==='string' && e.name.trim() && e.name.length<=128 &&
    Number.isFinite(e.time) && e.time>=0 && e.time<=clip.duration && (!i || clip.events![i-1].time<=e.time) &&
    (e.target===undefined || typeof e.target==='string' && e.target.length<=512) &&
    (e.args===undefined || Array.isArray(e.args) && e.args.length<=8 && e.args.every(v=>
      typeof v==='number' && Number.isFinite(v) || typeof v==='boolean' || typeof v==='string' && v.length<=256)));
  if (!valid) throw new Error('Invalid motion events. Use up to 256 markers in time order.');
}

export function allows(layer:MotionLayer|undefined,id:string,key:MotionChannel|number) {
  if (!layer?.mask) return true;
  const item=layer.mask.find(m=>m.node===id);
  return !!item && (typeof key==='number' ? !item.bones || item.bones.includes(key) : !item.channels || item.channels.includes(key));
}

const rad=Math.PI/180;
const quat=(v:Vec3)=>new Quaternion().setFromEuler(new Euler(v[0]*rad,v[1]*rad,v[2]*rad));
const scaleBy=(base:number,rest:number,value:number,weight:number)=>
  Math.abs(rest)>1e-8 ? base*(1+weight*(value/rest-1)) : base+weight*(value-rest);

/** Compose sparse channels without feeding last frame's output back into the stack.
 * Object deltas are relative to the node transform, pose deltas to bind pose. */
export function layerFrame(base:MotionFrame|undefined, input:MotionFrame|undefined, node:GameNode,
                           layer:MotionLayer|undefined, weight:number, rest?:MotionFrame):MotionFrame|undefined {
  if (!input || weight<=0) return base;
  const additive=layer?.mode==='additive';
  if (!base && weight===1 && !additive && !layer?.mask) return input;
  let output=base;
  const edit=()=>output===base ? (output={ ...base,time:input.time }) : output!;
  for (const c of channels) {
    if (input[c]===undefined || !allows(layer,node.id,c)) continue;
    if (c==='visible') { if (weight>=.5) edit().visible=input.visible; continue; }
    const a=base?.[c] ?? node[c], b=input[c]!;
    if (c==='rotation') {
      const q=quat(a), delta=quat(b);
      if (additive) delta.premultiply(quat(rest?.rotation ?? node.rotation).invert()).premultiply(q);
      const e=new Euler().setFromQuaternion(q.slerp(delta,weight));
      edit().rotation=[e.x/rad,e.y/rad,e.z/rad];
    } else edit()[c]=a.map((v,i) => !additive ? v+(b[i]-v)*weight : c==='scale' ?
      scaleBy(v,rest?.scale?.[i] ?? node.scale[i],b[i],weight) :
      v+(b[i]-(rest?.position?.[i] ?? node.position[i]))*weight) as Vec3;
  }
  if (input.pose) {
    const bones=new Map(base?.pose?.map(row=>[row[0],row]));
    const bind=new Map(rest?.pose?.map(row=>[row[0],row]));
    let changed=false;
    for (const row of input.pose) {
      if (!allows(layer,node.id,row[0])) continue;
      const lower=bones.get(row[0]);
      const reference=bind.get(row[0]);
      const q=lower ? new Quaternion().fromArray(lower,1) : new Quaternion();
      const dest=new Quaternion().fromArray(row,1);
      if (additive) {
        if (reference) dest.premultiply(new Quaternion().fromArray(reference,1).invert());
        dest.premultiply(q);
      }
      const next=[row[0],...q.slerp(dest,weight).toArray()];
      for (let i=5;i<11;i++) {
        const a=lower?.[i] ?? (i<8?0:1), b=row[i] ?? (i<8?0:1);
        next.push(!additive ? a+(b-a)*weight : i<8 ? a+(b-(reference?.[i] ?? 0))*weight :
          scaleBy(a,reference?.[i] ?? 1,b,weight));
      }
      bones.set(row[0],next);
      changed=true;
    }
    if (changed) edit().pose=[...bones.values()];
  }
  return output;
}
