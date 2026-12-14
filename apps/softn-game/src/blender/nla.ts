import { Quaternion } from 'three';
import type { BlendRecord } from './dna';
import { actionCurves,keys,valueAt,type Curve } from './curves';
import { modifiedValue,readModifiers,type ModifierStack } from './curveModifiers';

interface Channel { path:string; index:number; points:Curve }
interface Strip {
  channels:Channel[];
  start:number;
  end:number;
  first:number;
  last:number;
  scale:number;
  mode:number;
  extend:number;
  influence:number;
  fadeIn:number;
  fadeOut:number;
  reverse?:boolean;
  weights?:Curve;
  clock?:Curve;
  fixedTime?:number;
  cyclic?:boolean;
  controlsWeight?:boolean;
  children?:Strip[];
  transition?:[Strip,Strip];
  modifiers?:ModifierStack;
  active?:boolean;
}
interface Budget { keys:number; samples:number }
const scalar = (record:BlendRecord,name:string,fallback=0) => record.floats(name,1)?.[0] ?? fallback;
const clamp = (v:number,min:number,max:number) => Math.min(max,Math.max(min,v));
const flag = { influence:32, time:64, cyclic:128, reverse:2048, mute:4096 };
const channelId = (path:string,index:number) => path+'#'+index;
const quaternion = (path:string) => path.endsWith('rotation_quaternion');
function rest(path:string,index:number) {
  return path.endsWith('scale') || path.endsWith('.influence') || (quaternion(path) && index===0) ? 1 : 0;
}

function choose(track:Strip[],frame:number) {
  let selected:Strip|undefined;
  for (const s of track) {
    if (frame<s.start) break;
    selected=s;
  }
  if (!selected) return track[0]?.extend===0 ? track[0] : undefined;
  return frame>selected.end && selected.extend===2 ? undefined : selected;
}

function actionTime(s:Strip,frame:number) {
  if (s.active) return frame;
  const length = s.last-s.first;
  if (length<=0) return s.first;
  const t = clamp(frame,s.start,s.end);
  if (s.fixedTime!==undefined) {
    const current = s.clock ? valueAt(s.clock,t) : s.fixedTime;
    // Blender's cyclic user time is relative to the clip's first frame,
    // including a signed remainder before that frame.
    return s.cyclic ? (current-s.first)%length : current;
  }
  const local = (t-s.start)/s.scale;
  let phase = local%length;
  // The final endpoint uses the last pose. Internal seams restart at frame zero.
  if (t===s.end && local>0 && phase<1e-6) phase=length;
  return s.reverse ? s.last-phase : s.first+phase;
}

function apply(strip:Strip,sceneTime:number,result:Map<string,number>,parents:ModifierStack=[]) {
  const stack = strip.modifiers?.length ? [...strip.modifiers,...parents] : parents;
  if (strip.children) {
    // Blender stores nested child intervals in timeline frames. A meta
    // reverses the interval as a whole, including any transitions inside.
    const t = clamp(sceneTime,strip.start,strip.end);
    const inner = strip.reverse ? strip.start+strip.end-t : t;
    const child = choose(strip.children,inner);
    if (child) apply(child,inner,result,stack);
    return;
  }
  if (strip.transition) {
    const [from,to]=strip.transition;
    const a=new Map(result),b=new Map(result);
    apply(from,from.end,a,stack);
    apply(to,to.start,b,stack);
    const t=clamp((sceneTime-strip.start)/(strip.end-strip.start),0,1);
    // Interpolate between independently blended endpoint snapshots.
    // An absent channel inherits the layers below, or its RNA default.
    for (const id of new Set([...a.keys(),...b.keys()])) {
      const split=id.lastIndexOf('#');
      const fallback=rest(id.slice(0,split),Number(id.slice(split+1)));
      const first=a.get(id) ?? fallback, last=b.get(id) ?? fallback;
      result.set(id,first+(last-first)*t);
    }
    return;
  }
  const frame = actionTime(strip,sceneTime);
  const t = clamp(sceneTime,strip.start,strip.end);
  const amount = strip.weights ? valueAt(strip.weights,t) : strip.influence;
  const weight = clamp(amount,0,1)*(strip.controlsWeight ? 1 : clamp(Math.min(
    strip.fadeIn ? (t-strip.start)/strip.fadeIn : 1,
    strip.fadeOut ? (strip.end-t)/strip.fadeOut : 1),0,1));
  if (!weight) return;
  const rotations = new Map<string,number[]>();
  for (const {path,index,points} of strip.channels) {
    const key = channelId(path,index);
    const a = result.get(key) ?? rest(path,index);
    const b = stack.length ? modifiedValue(stack,frame,points,time=>valueAt(points,time)) : valueAt(points,frame);
    if (strip.mode===4 && quaternion(path)) {
      const target = rotations.get(path) ?? [1,0,0,0];
      target[index] = b;
      rotations.set(path,target);
      continue;
    }
    let value:number;
    switch (strip.mode) {
      case 1: value=a+b*weight; break;
      case 2: value=a-b*weight; break;
      case 3: value=a*(1-weight+b*weight); break;
      case 4: value=path.endsWith('scale') ? a*Math.pow(Math.max(0,b),weight) : a+(b-rest(path,index))*weight; break;
      default: value=a+(b-a)*weight;
    }
    result.set(key,value);
  }
  for (const [path,[w,x,y,z]] of rotations) {
    const at = (i:number)=>result.get(channelId(path,i)) ?? rest(path,i);
    const delta = new Quaternion().slerp(new Quaternion(x,y,z,w).normalize(),weight);
    const q = new Quaternion(at(1),at(2),at(3),at(0)).normalize().multiply(delta);
    [q.w,q.x,q.y,q.z].forEach((v,i)=>result.set(channelId(path,i),v));
  }
}

/** Evaluate data only. No driver expressions, external references or scripts. */
export function readChannels(animation:BlendRecord,pose:boolean,fps:number,warnings:Set<string>,budget:Budget,
  render?:BlendRecord):Channel[] {
  const action = animation.ref('action');
  const enabled = !(animation.int('flag')&2);
  const tracks:Strip[][] = [];
  const raw = enabled ? [...animation.list('nla_tracks')] : [];
  const solo = raw.some(t=>(t.int('flag')&8)!==0);
  if (animation.embedded('drivers')?.ref('first')) warnings.add('Animation drivers are omitted.');
  function read(curve:BlendRecord) {
    if ((budget.keys-=Math.max(1,curve.int('totvert')))<0) throw new Error('Too many animation samples.');
    return keys(curve,warnings);
  }
  function channels(action:BlendRecord,owner:BlendRecord) {
    const result:Channel[] = [];
    for (const curve of actionCurves(action,owner,warnings)) {
      if ((!curve.int('totvert') && !curve.embedded('modifiers')?.ref('first')) ||
        curve.ref('driver') || (curve.int('flag')&16)) continue;
      const path = curve.ref('rna_path')?.string() ?? '', index = curve.int('array_index',-1);
      if (pose!==path.startsWith('pose.bones[')) continue;
      const points=read(curve);
      if (points.length || points.modifiers?.length) result.push({path,index,points});
    }
    return result;
  }
  const active = action && !solo ? channels(action,animation) : [];
  let strips=0;
  const seen = new Set<DataView>();
  const all:Strip[]=[];
  function layerFor(track:BlendRecord,depth=0):Strip[] {
    if (depth>16) throw new Error('NLA meta strips are nested too deeply.');
    const layer:Strip[] = [];
    const transitions=new Set<Strip>();
    for (const s of track.list('strips')) {
      if (++strips>256 || seen.has(s.data)) throw new Error('Invalid or oversized NLA strip hierarchy.');
      seen.add(s.data);
      const flags = s.int('flag'), source = s.ref('act'), type = s.int('type');
      if (flags&flag.mute) continue;
      if (type<0 || type>2 || (!type && !source)) {
        warnings.add('NLA sound strips and missing actions are omitted.');
        continue;
      }
      const children=type===2 ? layerFor(s,depth+1) : undefined;
      const curves = type===0 && source ? channels(source,s) : [];
      if (type===2 && !children?.length) continue;
      const strip:Strip = {
        channels:curves,start:scalar(s,'start'),end:scalar(s,'end'),first:scalar(s,'actstart'),last:scalar(s,'actend'),
        scale:scalar(s,'scale',1),mode:s.int('blendmode'),extend:s.int('extendmode'),
        influence:flags&flag.influence ? scalar(s,'influence',1) : 1,
        children,controlsWeight:!!(flags&flag.influence),modifiers:readModifiers(s,warnings),
        fadeIn:Math.abs(scalar(s,'blendin')),fadeOut:Math.abs(scalar(s,'blendout')),reverse:!!(flags&flag.reverse),
        fixedTime:flags&flag.time ? scalar(s,'strip_time') : undefined,cyclic:!!(flags&flag.cyclic)
      };
      if (strip.end<=strip.start || strip.last<strip.first || strip.scale<.00001 ||
        Math.max(Math.abs(strip.start),Math.abs(strip.end))>1e8) throw new Error('Invalid NLA strip timing.');
      for (const curve of s.list('fcurves')) {
        if (!curve.int('totvert') || curve.ref('driver') || (curve.int('flag')&16)) continue;
        const path = curve.ref('rna_path')?.string();
        if (path==='influence' && (flags&flag.influence)) strip.weights=read(curve);
        if (path==='strip_time' && (flags&flag.time)) strip.clock=read(curve);
      }
      if (type===1) transitions.add(strip);
      if (children) warnings.add('Nested NLA meta strips are flattened into their sampled animation.');
      layer.push(strip);
      all.push(strip);
    }
    layer.sort((a,b)=>a.start-b.start);
    layer.forEach((strip,i)=>{
      if (!transitions.has(strip)) return;
      const a=layer[i-1],b=layer[i+1];
      if (!a || !b || transitions.has(a) || transitions.has(b)) {
        warnings.add('An NLA transition without adjacent actions was skipped.');
        return;
      }
      strip.transition=[a,b];
      warnings.add('NLA transitions use sampled action endpoints.');
    });
    return layer;
  }
  for (const track of raw) {
    if ((track.int('flag')&4) || (solo && !(track.int('flag')&8))) continue;
    const layer=layerFor(track);
    if (layer.length) tracks.push(layer);
  }
  const hasNLA=all.some(s=>s.channels.length);
  if (!hasNLA && !active.some(c=>c.points.modifiers || c.points.linear)) return active;
  if (active.length) {
    const start = Math.min(...active.map(c=>c.points[0]?.frame ?? render?.int('sfra',1) ?? 1));
    const end = Math.max(...active.map(c=>c.points.at(-1)?.frame ?? render?.int('efra',250) ?? 250));
    const live:Strip={channels:active,start,end,first:start,last:end,scale:1,mode:animation.int('act_blendmode'),
      active:true,extend:hasNLA ? animation.int('act_extendmode') : 0,
      influence:hasNLA ? scalar(animation,'act_influence',1) : 1,fadeIn:0,fadeOut:0};
    tracks.push([live]);
    all.push(live);
  }
  const first = Math.min(...all.map(s=>s.start)),last = Math.max(...all.map(s=>s.end));
  // Include gaps before and after the stack. A strip with extrapolation set
  // to Nothing contributes no pose outside its own interval.
  const start = Math.min(first,render?.int('sfra',first) ?? first);
  const finish = Math.max(last,render?.int('efra',last) ?? last);
  const end = Math.min(finish,start+fps*300);
  if (finish>end) warnings.add('NLA playback is limited to five minutes.');
  const output = new Map<string,Channel>();
  const grid = new Set([start,end]);
  // One point beyond the hard sample limit is enough to select the
  // uniform fallback. Dense repeating modifiers must not allocate unbounded
  // intermediate grids before the per-channel sample budget is applied.
  const add = (f:number) => { if (grid.size<=3000 && f>=start && f<=end) grid.add(f); };
  const addChanges = (curve:Curve,first:number,last:number,insert:(frame:number)=>void) => {
    if (grid.size>3000) return;
    for (const m of curve.modifiers ?? []) m.jumps?.(first,last,curve,insert);
    curve.forEach((key,i)=>{
      if (key.frame<first || key.frame>last) return;
      if (i && curve[i-1].mode===0) insert(key.frame-.0001);
      insert(key.frame);
    });
  };
  for (const s of all) {
    for (const {path,index,points} of s.channels) {
      output.set(channelId(path,index),{path,index,points:[]});
      if (s.active) addChanges(points,start,end,add);
      else if (s.fixedTime===undefined && (points.modifiers || s.modifiers?.length)) {
        const insert=(f:number)=>{
          const frame=s.start+(s.reverse ? s.last-f : f-s.first)*s.scale;
          if (frame>=s.start && frame<=s.end) add(frame);
        };
        addChanges(points,s.first,s.last,insert);
        for (const m of s.modifiers ?? []) m.jumps?.(s.first,s.last,points,insert);
      }
    }
    add(s.start); add(s.start+s.fadeIn); add(s.end-s.fadeOut); add(s.end);
    if (s.start>start) add(s.start-.0001);
    if (s.end<end && s.extend===2) add(s.end+.0001);
    for (const control of [s.clock,s.weights]) if (control) addChanges(control,s.start,s.end,add);
    const length = (s.last-s.first)*s.scale;
    if (length>0 && s.fixedTime===undefined) {
      for (let i=1;i<1024 && s.start+i*length<Math.min(s.end,end);i++) {
        const seam = s.start+i*length;
        add(seam-.0001);
        add(seam);
      }
    }
  }
  const limit = Math.min(3000,Math.floor(budget.samples/output.size),
    Math.floor(250000/all.reduce((n,s)=>n+s.channels.length,0)));
  if (limit<2) throw new Error('Too many NLA channels.');
  const steps = Math.ceil((end-start)/fps*Math.min(fps,30));
  if (grid.size+steps-1>limit) {
    warnings.add('Dense NLA tracks were resampled to fit the timeline.');
    if (grid.size>limit) {grid.clear();grid.add(start);grid.add(end);}
  }
  const count = Math.min(steps,limit-grid.size+1);
  for (let i=1;i<count;i++) add(start+(end-start)*i/count);
  budget.samples-=output.size*grid.size;
  for (const frame of [...grid].sort((a,b)=>a-b)) {
    const result = new Map<string,number>();
    for (const track of tracks) {
      const strip = choose(track,frame);
      if (strip) apply(strip,frame,result);
    }
    for (const [id,c] of output) c.points.push({frame,value:result.get(id) ?? rest(c.path,c.index),left:[],right:[],mode:1});
  }
  if (hasNLA) warnings.add('NLA action strips are sampled into editable '+(pose ? 'bone keys.' : 'object motion keys.'));
  return [...output.values()];
}
