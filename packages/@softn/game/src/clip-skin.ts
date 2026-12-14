import { InterpolateDiscrete, Quaternion, Vector3, type AnimationClip, type Object3D } from 'three';
import type { JointBind } from './pose';

/** Sparse glTF bone channels. Keeping these in the scene lets the physics
 * guest inherit an animated frame even when the renderer owns the mixer. */
export interface SkinChannel {
  bone: number;
  property: 'position' | 'quaternion' | 'scale';
  times: number[];
  values: number[];
  mode: 'linear' | 'step' | 'cubic';
}

const maxKeys = 16384;
const maxChannels = 2048;
type ClipInfo = { duration: number; channels?: SkinChannel[] };

export function validateSkinChannels(clips: ClipInfo[], count: number) {
  let keys = 0, tracks = 0;
  for (const clip of clips) {
    if (clip.channels === undefined) continue;
    if (!Array.isArray(clip.channels) || (tracks += clip.channels.length) > maxChannels) return false;
    const seen = new Set<string>();
    for (const c of clip.channels) {
      if (!c || !Number.isInteger(c.bone) || c.bone < 0 || c.bone >= count ||
          !['position','quaternion','scale'].includes(c.property) || !['linear','cubic','step'].includes(c.mode) ||
          !Array.isArray(c.times) || !c.times.length || (keys += c.times.length) > maxKeys ||
          !Array.isArray(c.values) || c.values.length !== c.times.length *
            (c.property === 'quaternion' ? 4 : 3) * (c.mode === 'cubic' ? 3 : 1) ||
          Array.from(c.times).some((t,i) => !Number.isFinite(t) || t < 0 || t > clip.duration + .0001 ||
            (i > 0 && t <= c.times[i-1])) ||
          Array.from(c.values).some(v => !Number.isFinite(v) || Math.abs(v) > 1e8)) return false;
      const id = c.bone + c.property;
      if (seen.has(id)) return false;
      seen.add(id);
    }
  }
  return true;
}

export function extractSkinChannels(clips: AnimationClip[], ids: ReadonlyMap<Object3D,number>) {
  const names = new Map<string,number>();
  for (const [node,index] of ids) names.set(node.name || node.uuid,index);
  let remaining = maxKeys, capacity = maxChannels;
  return clips.map(clip => {
    const channels: SkinChannel[] = [];
    let total = 0;
    for (const track of clip.tracks) {
      const split = track.name.lastIndexOf('.');
      const bone = names.get(track.name.slice(0,split));
      const property = track.name.slice(split+1);
      if (bone === undefined || (property !== 'position' && property !== 'quaternion' && property !== 'scale')) continue;
      if ((total += track.times.length) > remaining || channels.length >= capacity) return;
      const cubic = track.getValueSize() === (property === 'quaternion' ? 12 : 9);
      channels.push({ bone, property, times:Array.from(track.times), values:Array.from(track.values),
        mode:cubic ? 'cubic' : track.getInterpolation() === InterpolateDiscrete ? 'step' : 'linear' });
    }
    if (!channels.length || !validateSkinChannels([{ duration:clip.duration, channels }],ids.size)) return;
    remaining -= total;
    capacity -= channels.length;
    return channels;
  });
}

function sample(track: SkinChannel,time: number) {
  const { times,values,mode,property } = track;
  const width = property === 'quaternion' ? 4 : 3;
  let lo = 0, hi = times.length;
  while (lo + 1 < hi) {
    const mid = (hi+lo) >> 1;
    if (times[mid] <= time) lo = mid;
    else hi = mid;
  }
  const cubic = mode === 'cubic', stride = width * (cubic ? 3 : 1);
  const index = lo * stride + (cubic ? width : 0);
  const from = values.slice(index,index+width);
  if (hi === times.length || time <= times[lo] || mode === 'step') return from;
  const next = index + stride;
  const dt = times[hi] - times[lo], t = (time-times[lo]) / dt;
  if (cubic) {
    // glTF stores [incoming tangent, value, outgoing tangent] per key.
    const t2 = t*t, t3 = t2*t;
    return from.map((start,i) => (2*t3 - 3*t2 + 1) * start + (3*t2 - 2*t3) * values[next+i] +
      dt * ((t3 - 2*t2 + t)*values[index+width+i] + (t3 - t2)*values[next-width+i]));
  }
  if (width === 4) return new Quaternion().fromArray(from).slerp(new Quaternion().fromArray(values,next),t).toArray();
  return from.map((start,i) => start + t*(values[next+i]-start));
}

export function sampleSkinClip(channels: SkinChannel[], joints: JointBind[], time: number) {
  const pose = new Map<number,number[]>();
  for (const track of channels) {
    const { bone,property } = track;
    const rest = joints[bone];
    const row = pose.get(bone) ?? [bone,0,0,0,1,0,0,0,1,1,1];
    const value = sample(track,time);
    if (property === 'quaternion') {
      const q = rest.rotation ? new Quaternion(...rest.rotation).invert() : new Quaternion();
      q.multiply(new Quaternion().fromArray(value)).normalize().toArray(row,1);
    } else if (property === 'position') {
      new Vector3().fromArray(value).sub(new Vector3(...rest.offset)).toArray(row,5);
    } else {
      for (let i=0; i<3; i++) row[8+i] = value[i] / (rest.scale?.[i] || 1);
    }
    pose.set(bone,row);
  }
  return [...pose.values()];
}
