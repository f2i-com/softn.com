import type { GameNode, MotionChannel, MotionMarker, MotionMask } from '@softn/game';
import type { Entry, Props, Warn } from './text';
import { boneTarget } from './animationBones';

/** Timeline markers have no script receiver. */
export function timelineMarkers(raw:Props[string],duration:number):MotionMarker[] {
  if (typeof raw!=='string' || raw.length>512000) throw new Error('Invalid timeline markers');
  const data=JSON.parse(raw.replace(/&?"(?:[^"\\]|\\.)*"|Color\s*\([-0-9eE+.,\s]*\)/g,
    token=>token.startsWith('Color') ? 'null' : token.replace(/^&/,'')));
  if (!Array.isArray(data) || data.length>256) throw new Error('Invalid timeline markers');
  return data.map(m=>{
    if (!Number.isFinite(m?.time) || m.time<0 || m.time>duration+.00001 ||
        typeof m.name!=='string' || !m.name.trim() || m.name.length>128) throw new Error('Invalid marker');
    return {name:m.name,time:Math.min(duration,m.time)};
  });
}

// The only accepted constructors are numeric packed arrays in the time
// dictionary. Preserve ampersands and constructor-like text in quoted strings.
export function methodKeys(raw:Props[string],target:string,duration:number):MotionMarker[] {
  if (typeof raw!=='string' || raw.length>512000 || target.length>512) throw new Error('Invalid method track');
  const data=JSON.parse(raw.replace(/&?"(?:[^"\\]|\\.)*"|(?:PackedFloat32|PoolReal)Array\s*\(([-0-9eE+.,\s]*)\)/g,
    (token,values)=>values===undefined ? token.replace(/^&/,'') : '['+values+']'));
  if (!Array.isArray(data?.times) || !Array.isArray(data.values) || data.times.length>256 ||
      data.times.length!==data.values.length) throw new Error('Malformed method track');
  return data.times.map((time:number,i:number)=>{
    const value=data.values[i];
    if (typeof value?.method!=='string' || !/^[A-Za-z_]\w{0,127}$/.test(value.method) ||
        !Number.isFinite(time) || time<0 || time>duration+.00001 ||
        !Array.isArray(value.args) || value.args.length>8 || value.args.some((arg:unknown)=>
          !Number.isFinite(arg) && typeof arg!=='boolean' && !(typeof arg==='string' && arg.length<=256))) {
      throw new Error('Use named methods with up to eight literal scalar arguments');
    }
    return {time:Math.min(time,duration),name:value.method,target,args:value.args};
  });
}

const channelMap = new Map<string,MotionChannel>([
  ['position','position'],['translation','position'],['rotation','rotation'],['rotation_degrees','rotation'],
  ['quaternion','rotation'],['scale','scale'],['visible','visible'],
]);

/** A transform on a Godot parent also animates its baked descendants. */
export function trackFilter(raw:Props[string],resolve:(path:string)=>string|undefined,
  visuals:Map<Entry,GameNode[]>,entries:Map<string,Entry>,warn:Warn,eventTargets?:string[]):MotionMask[] {
  if (raw===undefined) return [];
  if (typeof raw!=='string' || raw.length>64000) throw new Error('Invalid track filters.');
  const paths:unknown=JSON.parse(raw.replace(/^PackedStringArray\((.*)\)$/s,'[$1]'));
  if (!Array.isArray(paths) || paths.length>128 || paths.some(p=>typeof p!=='string'||p.length>512)) {
    throw new Error('Expected up to 128 track filters.');
  }
  const mask=new Map<string,MotionMask>();
  for (const item of paths) {
    const [object,property]=item.split(':');
    const target=resolve(object);
    if (!property && target!==undefined && eventTargets) {
      const receiver=entries.get(target);
      if (receiver) {
        eventTargets.push(target);
        // A script-only parent (especially ".") can be selected for
        // method tracks without unmasking every visual below it.
        if (receiver.props.script && !visuals.has(receiver)) continue;
      }
    }
    if (target!==undefined && property && !channelMap.has(property)) {
      const hit=boneTarget(target,property,visuals,entries);
      if (hit) {
        const m=mask.get(hit.node.id) ?? {node:hit.node.id,channels:[],bones:[]};
        if (m.bones && !m.bones.includes(hit.index)) m.bones.push(hit.index);
        mask.set(hit.node.id,m);
      } else warn('Animation filter has no unique bone: '+item);
      continue;
    }
    let found=false;
    if (target!==undefined) for (const [path,entry] of entries) {
      if (target && path!==target && !path.startsWith(target+'/')) continue;
      for (const n of visuals.get(entry) ?? []) {
        const channels=channelMap.get(property);
        const m=mask.get(n.id) ?? {node:n.id,channels:[],bones:[]};
        if (!property) { m.channels=undefined; m.bones=undefined; }
        else if (channels) {
          if (m.channels && !m.channels.includes(channels)) m.channels.push(channels);
        } else continue;
        found=true;
        mask.set(n.id,m);
        if (mask.size>128) throw new Error('More than 128 animated filter targets.');
      }
    }
    if (!found) warn('Animation filter has no matching object, channel or bone: '+item);
  }
  return [...mask.values()];
}
