import { Euler, MathUtils, Quaternion } from 'three';
import type { GameNode, MotionClip, PoseKey, Vec3 } from '@softn/game';
import { sample,type Curve } from './animationCurve';
import type { Entry } from './text';

export type BoneTracks=Map<GameNode, Map<number,Curve[]>>;

/** glTF instances keep their internal skeleton under one GameNode. Resolve
 * only unambiguous names on that model or MeshInstance children of a rig. */
export function boneTarget(path:string,bone:string,visuals:Map<Entry,GameNode[]>,entries:Map<string,Entry>) {
  if (path.length>512 || bone.length>256) return;
  const matches:{node:GameNode;index:number}[]=[];
  let ancestor=path;
  while (ancestor && !entries.has(ancestor)) ancestor=ancestor.slice(0,Math.max(0,ancestor.lastIndexOf('/')));
  if (path && !ancestor && entries.get('')?.type!=='Model') return;
  for (const [key,entry] of entries) {
    if (key!==ancestor && !key.startsWith(ancestor+'/')) continue;
    for (const node of visuals.get(entry) ?? []) {
      const model=node.model, index=model?.bones.indexOf(bone) ?? -1;
      if (model?.joints?.[index] && model.bones.lastIndexOf(bone)===index) matches.push({node,index});
    }
  }
  return matches.length===1 ? matches[0] : undefined;
}

/** Godot 4 local-space keys are absolute. Studio stores bind-relative pose
 * offsets. Preserve key times; subdivide only easing and cubic segments. */
export function bakeBones(clip:MotionClip,tracks:BoneTracks,budget:{keys:number;work:number},reverse:boolean) {
  for (const [node,bones] of tracks) {
    let track=clip.tracks.find(t=>t.node===node.id);
    if (!track) {
      if (clip.tracks.length>=128) throw new Error('too many animated objects');
      track={node:node.id,keys:[]};
      clip.tracks.push(track);
    }
    const pose:PoseKey[]=track.pose=[];
    for (const [bone,curves] of bones) {
      const rest=node.model!.joints![bone];
      const times=new Set([0,clip.duration]);
      for (const c of curves) for (let i=0;i<c.times.length;i++) {
        if (--budget.work<0) throw new Error('bone animation sample budget exceeded');
        const time=c.times[i];
        if (time>=0 && time<=clip.duration) times.add(time);
        if (!i || time<0) continue;
        const a=Math.max(0,c.times[i-1]), b=Math.min(clip.duration,time);
        if (b<=a) continue;
        if (c.step || c.transitions[i-1]===0) times.add(b-Math.min(1e-6,(b-a)/2));
        else if (c.cubic || c.transitions[i-1]!==1) {
          const n=MathUtils.clamp(Math.ceil((b-a)*30),8,96);
          for (let j=1;j<n;j++) times.add(MathUtils.lerp(a,b,j/n));
        }
        if (times.size>budget.keys) throw new Error('bone animation key limit exceeded');
      }
      if ((budget.keys-=times.size*(reverse?2:1))<0 || (budget.work-=times.size*curves.length)<0) {
        throw new Error('bone animation key limit exceeded');
      }
      for (const time of [...times].sort((a,b)=>a-b)) {
        const key:PoseKey={bone,time,rotation:[0,0,0]};
        for (const c of curves) {
          const values=sample(c,time);
          if (c.field==='position') key.translation=values.map((v,i)=>v-rest.offset[i]) as Vec3;
          if (c.field==='scale') key.scale=values.map((v,i)=>v/(rest.scale?.[i] || 1)) as Vec3;
          if (c.field==='quaternion') {
            const q=rest.rotation ? new Quaternion(...rest.rotation).invert() : new Quaternion();
            const e=new Euler().setFromQuaternion(q.multiply(new Quaternion(...values)).normalize());
            key.rotation=[e.x,e.y,e.z].map(MathUtils.radToDeg) as Vec3;
          }
        }
        if ([...key.rotation,...key.translation ?? [],...key.scale ?? []].some(x=>!Number.isFinite(x)||Math.abs(x)>1e6)) {
          throw new Error('out-of-range bone pose');
        }
        pose.push(key);
        if (reverse && time<clip.duration) pose.push({...key,time:2*clip.duration-time});
      }
    }
    pose.sort((a,b)=>a.time-b.time || a.bone-b.bone);
  }
}
