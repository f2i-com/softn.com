import { Euler, Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import type { AnimationSettings, PoseKey } from '@softn/game';
import type { BlendRecord } from './dna';
import { readConstraints, orders } from './constraints';

import { valueAt,type Key } from './curves';
import { readChannels } from './nla';
type Curves = Map<number, Key[]>;
interface Track {
  bone: number;
  axes: Matrix4;
  linear: Matrix3;
  translationAxes: Matrix3;
  channel?: BlendRecord;
  mode: number;
  rotation: Curves;
  location: Curves;
  scale: Curves;
}
interface Sample {
  q: Quaternion;
  translation?: Vector3;
  scale?: Vector3;
}

function localPose(track: Track, frame: number) {
  const { channel, mode } = track;
  const quat = mode === 0;
  const axis = mode === -1;
  const values = quat ? channel?.floats('quat', 4) ?? [1,0,0,0] : axis ?
    [channel?.floats('rotAngle',1)?.[0] ?? 0, ...(channel?.floats('rotAxis',3) ?? [0,1,0])] :
    channel?.floats('eul', 3) ?? [0,0,0];
  for (const [i, keys] of track.rotation) values[i] = valueAt(keys, frame);
  const [a,b,c,d] = values;
  const q = new Quaternion();
  if (quat) q.set(b,c,d,a).normalize();
  else if (axis) q.setFromAxisAngle(new Vector3(b,c,d).normalize(), a).normalize();
  else q.setFromEuler(new Euler(a,b,c,orders[mode] ?? 'ZYX'));
  const translation = new Vector3().fromArray(channel?.floats('loc',3) ?? [0,0,0]);
  const scale = new Vector3().fromArray(channel?.floats('size',3) ?? [1,1,1]);
  for (const [i, keys] of track.location) translation.setComponent(i,valueAt(keys,frame));
  for (const [i, keys] of track.scale) scale.setComponent(i,valueAt(keys,frame));
  return { q, translation, scale };
}

function meshPose(track: Track, pose: ReturnType<typeof localPose>, constrained: boolean, warnings: Set<string>): Sample {
  const { axes } = track;
  // SoftN's rest joints are translations. Conjugating by Blender's arm_mat
  // converts local pose rotations, including the bone's rest roll, to the
  // axes of the skinned mesh. Parent rotations are then applied by the skin.
  const local = new Matrix4().makeRotationFromQuaternion(pose.q);
  const matrix = axes.clone().multiply(local).multiply(axes.clone().invert());
  const sample: Sample = { q: new Quaternion().setFromRotationMatrix(matrix).normalize() };
  if (track.location.size || constrained) sample.translation = pose.translation.clone().applyMatrix3(track.translationAxes);
  // Strip the converted rotation from A R S A^-1. Its diagonal is the
  // signed scale in mesh axes. Off-diagonal terms require shear, which
  // cannot be represented by a scale vector on a translated glTF joint.
  if (track.scale.size || track.rotation.size || constrained) {
    const scale = track.scale.size || constrained ? pose.scale : new Vector3(1,1,1);
    const converted = new Matrix3().setFromMatrix4(matrix).transpose().multiply(track.linear)
      .multiply(new Matrix3().setFromMatrix4(local.scale(scale))).multiply(track.linear.clone().invert()).elements;
    if (converted.some((v,i) => i % 4 !== 0 && Math.abs(v) > 1e-5)) {
      warnings.add('Non-uniform transforms on rotated bone axes cause shear. Pose keys approximate this with rotation and per-axis scale.');
    }
    if (track.scale.size || constrained) sample.scale = new Vector3(converted[0],converted[4],converted[8]);
  }
  return sample;
}

function sample(track: Track, start: number, end: number, fps: number, limit: number, warnings: Set<string>,
  poseAt: (frame: number) => Sample, dependencies?: Key[][]) {
  const frames = new Set<number>();
  const curves = dependencies ?? [...track.rotation.values(), ...track.location.values(), ...track.scale.values()];
  if (dependencies) { frames.add(start); frames.add(end); }
  for (const curve of curves) curve.forEach((key,i) => {
    if (key.frame < start || key.frame > end) return;
    frames.add(key.frame);
    if (i && curve[i-1].mode === 0) frames.add(Math.max(start, key.frame - .001 * fps));
  });
  if (curves.some(c => c.at(-1)!.frame > end)) frames.add(end);
  let times = Array.from(frames).sort((a,b) => a - b);
  if (times.length > limit) {
    warnings.add('Dense actions were resampled to fit the 1,024-key timeline.');
    times = Array.from({ length: limit }, (_,i) => start + i * (end-start) / (limit-1));
  }
  // Preserve original frames and add a small number of samples where
  // spherical interpolation differs noticeably from the source curves.
  const samples = new Map(times.map(t => [t,poseAt(t)]));
  for (let pass = 0; pass < 4 && samples.size < limit; pass++) {
    const sorted = [...samples.keys()].sort((a,b) => a-b);
    const count = samples.size;
    for (let i = 1; i < sorted.length && samples.size < limit; i++) {
      const a = sorted[i-1], b = sorted[i];
      if (b - a <= .25) continue;
      for (const f of [.5,.25,.75]) {
        const t = a + (b-a)*f;
        const first = samples.get(a)!, last = samples.get(b)!, actual = poseAt(t);
        const moved = (key: 'translation' | 'scale') => actual[key] &&
          first[key]!.clone().lerp(last[key]!,f).distanceTo(actual[key]!) > .003;
        if (first.q.clone().slerp(last.q,f).angleTo(actual.q) > .006 || moved('translation') || moved('scale')) {
          samples.set((a+b)/2, f === .5 ? actual : poseAt((a+b)/2));
          break;
        }
      }
    }
    if (samples.size === count) break;
  }
  return [...samples].map(([frame,{q,translation,scale}]): PoseKey => {
    const e = new Euler().setFromQuaternion(q);
    const deg = 180/Math.PI;
    const key: PoseKey = { bone: track.bone, time: Math.min(300,(frame-start)/fps), rotation: [e.x*deg,e.y*deg,e.z*deg] };
    if (translation) key.translation = translation.toArray();
    if (scale) key.scale = scale.toArray();
    return key;
  });
}

export function readAnimation(object: BlendRecord, bones: BlendRecord[], intoMesh: Matrix4, scene: BlendRecord | undefined,
  warnings: Set<string>, world: (object: BlendRecord) => Matrix4, references: Map<object,DataView>): AnimationSettings | undefined {
  const animation = object.ref('adt');
  const action = animation?.ref('action');
  const channels = new Map(Array.from(object.ref('pose')?.list('chanbase') ?? [], c => [c.string('name'), c]));
  const solver = readConstraints(object,bones,channels,world,warnings,references,intoMesh);
  if (!action && !solver && !animation?.embedded('nla_tracks')?.ref('first')) return;
  const influences = new Map<string,Key[]>();
  const tracks = new Map<number, Track>();
  const render = scene?.embedded('r');
  const rate = (render?.int('frs_sec',24) ?? 24) / (render?.floats('frs_sec_base',1)?.[0] ?? 1);
  const fps = rate > 0 && rate <= 1000 ? rate : 24;
  let start = Infinity, end = -Infinity;
  const curvesIn = animation ? readChannels(animation,true,fps,warnings,{keys:100000,samples:100000},render) : [];
  for (const {path,index,points} of curvesIn) {
    const influence = path?.match(/^pose\.bones\[("(?:[^"\\]|\\.)*")\]\.constraints\[("(?:[^"\\]|\\.)*")\]\.influence$/);
    if (influence && solver) {
      const bone = bones.findIndex(b => b.string('name') === JSON.parse(influence[1]));
      const name = JSON.parse(influence[2]) as string;
      if (!solver.some(r => r.owner === bone && r.name === name)) continue;
      influences.set(bone + ':' + name,points);
      start = Math.min(start,points[0].frame);
      end = Math.max(end,points.at(-1)!.frame);
      continue;
    }
    const match = path?.match(/^pose\.bones\[("(?:[^"\\]|\\.)*")\]\.(rotation_euler|rotation_quaternion|rotation_axis_angle|location|scale)$/);
    if (!match || index < 0 || index >= (/^rotation_(quaternion|axis_angle)$/.test(match[2]) ? 4 : 3)) {
      warnings.add('Armature actions retain bone rotation, translation and scale. Other channels are omitted.');
      continue;
    }
    const name = JSON.parse(match[1]) as string;
    const bone = bones.findIndex(b => b.string('name') === name);
    if (bone < 0) continue;
    const channel = channels.get(name);
    const property = match[2];
    const mode = channel?.int('rotmode') ?? (property === 'rotation_quaternion' ? 0 : property === 'rotation_axis_angle' ? -1 : 1);
    if (property.startsWith('rotation_') && property !== (mode === 0 ? 'rotation_quaternion' : mode === -1 ? 'rotation_axis_angle' : 'rotation_euler')) continue;
    // Connected joints use their parent's tail. Blender disregards their location keys.
    const flag = bones[bone].int('flag');
    if (property === 'location' && (flag & 16)) continue;
    const track = trackFor(bone,mode);
    const curves = property === 'location' ? track.location : property === 'scale' ? track.scale : track.rotation;
    curves.set(index,points);
    start = Math.min(start,points[0].frame);
    end = Math.max(end,points.at(-1)!.frame);
  }
  function trackFor(bone: number, rotationMode?: number) {
    let track = tracks.get(bone);
    if (!track) {
      const channel = channels.get(bones[bone].string('name'));
      const mode = rotationMode ?? channel?.int('rotmode') ?? 0;
      const flag = bones[bone].int('flag');
      const matrix = bones[bone].floats('arm_mat',16);
      if (!matrix) throw new Error('Missing rest bone transformation.');
      const rest = new Matrix4().fromArray(matrix);
      const axes = new Matrix4().extractRotation(intoMesh).multiply(new Matrix4().extractRotation(rest));
      if (!(Math.abs(axes.determinant()) > .99)) throw new Error('Invalid bone axes.');
      const linear = new Matrix3().setFromMatrix4(intoMesh.clone().multiply(rest));
      let translationAxes = linear;
      if (flag & (1 << 22)) {
        // With Local Location disabled, Blender uses the parent frame.
        const parent = bones[bone].ref('parent')?.floats('arm_mat',16);
        const space = parent ? intoMesh.clone().multiply(new Matrix4().fromArray(parent)) : intoMesh;
        translationAxes = new Matrix3().setFromMatrix4(space);
      }
      if ((flag & 512) || bones[bone].int('inherit_scale_mode')) {
        warnings.add('Bone playback uses standard parent rotation and scale inheritance.');
      }
      track = { bone, channel, mode, axes, linear, translationAxes, rotation: new Map(), location: new Map(), scale: new Map() };
      tracks.set(bone,track);
    }
    return track;
  }
  if (solver) {
    bones.forEach((_,i) => trackFor(i));
    if (!Number.isFinite(start)) start = end = 0;
  }
  if (!tracks.size) {
    warnings.add('The active armature action has no supported bone transform keys.');
    return;
  }
  if (end - start > fps * 300) {
    warnings.add('The armature action is limited to five minutes.');
    end = start + fps * 300;
  }
  const animated = [...tracks.values()];
  const limit = Math.floor(1024 / animated.length);
  const pose = animated.flatMap(track => sample(track,start,end,fps,limit,warnings,
    time => meshPose(track,localPose(track,time),!!solver,warnings),
    solver ? [...track.rotation.values(),...track.location.values(),...track.scale.values()] : undefined));
  // Keep raw pose channels and independently sampled influence curves. Solving
  // on playback makes target transforms and constraint order editable.
  const constraints = solver?.map(({ owner,name,constraint }) => {
    const curve = influences.get(owner + ':' + name);
    if (!curve) return constraint;
    const count = Math.min(Math.ceil(end-start)+1,Math.floor(2048/influences.size));
    const weights: [number,number][] = Array.from({ length:count },(_,i) => {
      const t = i * (end-start) / Math.max(1,count-1);
      return [t/fps,Math.max(0,Math.min(1,valueAt(curve,start+t)))];
    });
    return { ...constraint,influence:1,weights };
  });
  const invalid = (n: number) => !Number.isFinite(n) || Math.abs(n) > 10000;
  if (pose.some(k => !Number.isFinite(k.time) || k.rotation.some(invalid) || k.translation?.some(invalid) || k.scale?.some(invalid))) {
    throw new Error('Invalid pose data.');
  }
  pose.sort((a,b) => a.time-b.time || a.bone-b.bone);
  if (action) warnings.add('The active armature action uses editable pose keys with sampled curve interpolation.');
  return { clip: -1, duration: Math.min(300,Math.max(.1,(end-start)/fps)), time: 0, speed: 1,
    playing: end > start, loop: true, keys: pose, constraints };
}
