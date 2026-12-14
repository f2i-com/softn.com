import { Euler, Matrix4, Quaternion, Vector3, type EulerOrder, type Object3D } from 'three';
import type { ModelAsset } from './model';
import type { Vec3 } from './project';
import { axialTurn, jointControl, solveChain, stretchLinks } from './ik';

/** Compact rest skeleton, in playback order. Tip is relative to the head in joint space. */
export interface JointBind {
  parent: number;
  offset: Vec3;
  tip: Vec3;
  rotation?: [number,number,number,number];
  scale?: Vec3;
  prefix?: number[];
  /** Original Blender bone axes and scale, for local space constraints. */
  frame?: number[];
  connected?: boolean;
}
export const constraintTypes = ['ik','track','lockedTrack','copyLocation','copyRotation','copyScale','copyTransforms',
  'limitLocation','limitRotation','limitScale'] as const;
export type ConstraintType = typeof constraintTypes[number];
/** Bone index, object ID, rig-space point, or saved world transform. */
export type PoseTarget = number | string | Vec3 | { matrix: number[] };
export type PoseSpace = 'local' | 'rig' | 'world';
/** IK controls are keyed by bone index. Axis masks use X=1, Y=2, Z=4.
 * Locks preserve input rotations. Limits are bind-relative degrees. */
export interface IKJoint {
  bone: number;
  stretch?: number;
  lock?: number;
  limits?: number;
  min?: Vec3;
  max?: Vec3;
}
export interface PoseConstraint {
  type: ConstraintType;
  bone: number;
  enabled?: boolean;
  influence?: number;
  /** Animated multiplier. Sorted by time in seconds. */
  weights?: [number,number][];
  target?: PoseTarget;
  pole?: PoseTarget;
  poleAngle?: number;
  chain?: number;
  iterations?: number;
  /** Per-link stretch ceiling as a multiple of its starting length. Defaults to 1 (rigid). */
  maxStretch?: number;
  ikJoints?: IKJoint[];
  /** Local direction for tracking. The bone's tip is the default. */
  axis?: Vec3;
  /** Rotation axis in joint space for Locked Track. Defaults to Z. */
  lockAxis?: Vec3;
  space?: PoseSpace;
  targetSpace?: PoseSpace;
  /** Axis masks X=1, Y=2, Z=4. Limits use XYZ degrees for rotation. */
  axes?: number;
  invert?: number;
  min?: Vec3;
  max?: Vec3;
  order?: EulerOrder;
  mix?: 'replace'|'add'|'before'|'after'|'multiply';
  power?: number;
  headTail?: number;
  /** Apply the source armature frames on Blender imports. */
  blender?: boolean;
}

const rad = Math.PI/180;
const unit = new Vector3(1,1,1);
const yUp = new Matrix4().makeRotationX(-Math.PI/2);
const axes = ['x','y','z'] as const;
const valid = (n: number, limit = 10000) => Number.isFinite(n) && Math.abs(n) <= limit;
const vector = (v: Vec3) => Array.isArray(v) && v.length === 3 && v.every(n => valid(n,1e6));
const matrix = (m: number[]) => Array.isArray(m) && m.length === 16 && m.every(n => valid(n,1e8)) &&
  Math.abs(new Matrix4().fromArray(m).determinant()) > 1e-16;
const spaces = ['rig','local','world'];
const optional = (n: number | undefined, a: number, b: number) => n === undefined ||
  (Number.isInteger(n) && n >= a && n <= b);

export function validateConstraints(model: ModelAsset, list?: PoseConstraint[], duration = 300) {
  const joints = model.joints;
  if (joints !== undefined && (!Array.isArray(joints) || joints.length !== model.bones.length ||
    joints.some((j,i) => !j || !Number.isInteger(j.parent) || j.parent < -1 || j.parent >= i ||
      !vector(j.offset) || !vector(j.tip) || (j.scale !== undefined && !vector(j.scale)) ||
      (j.rotation !== undefined && (!Array.isArray(j.rotation) || j.rotation.length !== 4 ||
        !j.rotation.every(n => valid(n,1)) || Math.abs(Math.hypot(...j.rotation)-1) > .001)) ||
      (j.prefix !== undefined && !matrix(j.prefix)) || (j.frame !== undefined && !matrix(j.frame)) ||
      (j.connected !== undefined && typeof j.connected !== 'boolean')))) throw new Error('Invalid rest skeleton.');
  if (model.armature !== undefined && !matrix(model.armature)) throw new Error('Invalid armature frame.');
  if (list === undefined) return;
  if (!Array.isArray(list) || list.length > 64 || (list.length && !joints)) throw new Error('Use up to 64 constraints on a bound skeleton.');
  const joint = (n: number) => Number.isInteger(n) && n >= 0 && n < model.bones.length;
  function target(t: PoseTarget | undefined, bone: number): boolean {
    if (typeof t === 'number') return joint(t) && t !== bone;
    if (typeof t === 'string') return /^[\w-]{1,80}$/.test(t);
    return Array.isArray(t) ? vector(t) : !!t && matrix(t.matrix);
  }
  let keys = 0;
  for (const c of list) {
    if (!c || !constraintTypes.includes(c.type) || !joint(c.bone) ||
        (c.enabled !== undefined && typeof c.enabled !== 'boolean') ||
        (c.blender !== undefined && typeof c.blender !== 'boolean') ||
        (c.influence !== undefined && (!valid(c.influence,1) || c.influence < 0)) ||
        ((!c.type.startsWith('limit') || c.target !== undefined) && !target(c.target,c.bone)) ||
        (c.pole !== undefined && !target(c.pole,c.bone)) ||
        (c.poleAngle !== undefined && !valid(c.poleAngle)) ||
        (c.power !== undefined && !valid(c.power,100)) ||
        (c.headTail !== undefined && (!valid(c.headTail,1) || c.headTail < 0)) ||
        !optional(c.chain,1,32) || !optional(c.iterations,1,32) || !optional(c.axes,0,7) || !optional(c.invert,0,7) ||
        (c.min !== undefined && !vector(c.min)) || (c.max !== undefined && !vector(c.max)) ||
        (c.axis !== undefined && (!vector(c.axis) || Math.hypot(...c.axis) < 1e-8)) ||
        (c.lockAxis !== undefined && (!vector(c.lockAxis) || Math.hypot(...c.lockAxis) < 1e-8)) ||
        (c.maxStretch !== undefined && (!valid(c.maxStretch,10) || c.maxStretch < 1)) ||
        (c.space !== undefined && !spaces.includes(c.space)) || (c.targetSpace !== undefined && !spaces.includes(c.targetSpace)) ||
        (c.order !== undefined && !['XYZ','XZY','YZX','YXZ','ZXY','ZYX'].includes(c.order)) ||
        (c.mix !== undefined && !['replace','add','multiply','before','after'].includes(c.mix))) {
      throw new Error('Check the constraint, target and bone settings.');
    }
    if (c.ikJoints !== undefined) {
      const used = new Set<number>();
      if (!Array.isArray(c.ikJoints) || c.ikJoints.length > 32) throw new Error('Use up to 32 IK joint controls.');
      for (const j of c.ikJoints) {
        if (!j || !joint(j.bone) || used.has(j.bone) || !optional(j.lock,0,7) || !optional(j.limits,0,7) ||
          (j.stretch !== undefined && (!valid(j.stretch,1) || j.stretch < 0)) ||
          (j.min !== undefined && !vector(j.min)) || (j.max !== undefined && !vector(j.max)) ||
          [0,1,2].some(i => (j.min?.[i] ?? -180) < -180 || (j.max?.[i] ?? 180) > 180 ||
            (j.min?.[i] ?? -180) > (j.max?.[i] ?? 180))) throw new Error('Check IK constraint joint settings.');
        used.add(j.bone);
      }
    }
    if (c.weights !== undefined && (!Array.isArray(c.weights) || (keys += c.weights.length) > 2048 ||
        c.weights.some((p,i) => !Array.isArray(p) || p.length !== 2 || !valid(p[0], duration) ||
          p[0] < 0 || !valid(p[1],1) || p[1] < 0 || (i && p[0] <= c.weights![i-1][0])))) {
      throw new Error('Invalid constraint influence keys.');
    }
  }
}

export function constraintInfluence(c: PoseConstraint, time: number) {
  if (c.enabled === false) return 0;
  const base = c.influence ?? 1;
  const keys = c.weights;
  if (!keys?.length) return base;
  let prior = keys[0];
  for (const next of keys) {
    if (next[0] >= time) {
      if (next === prior) return base * next[1];
      return base * (prior[1] + (next[1]-prior[1]) * (time-prior[0]) / (next[0]-prior[0]));
    }
    prior = next;
  }
  return base * prior[1];
}

/** Indices from the root of this chain to its effector. */
export function ikChain(joints: JointBind[], bone: number, count = 2) {
  const chain = [bone];
  while (chain.length < count && joints[chain[0]].parent >= 0) chain.unshift(joints[chain[0]].parent);
  return chain;
}

const point = (m: Matrix4) => new Vector3().setFromMatrixPosition(m);
const identity = new Matrix4();
function parts(m: Matrix4) {
  const p = new Vector3(), q = new Quaternion(), s = new Vector3();
  m.decompose(p,q,s);
  if (!Number.isFinite(q.lengthSq())) q.identity();
  return { p,q:q.normalize(),s };
}
type Transform = ReturnType<typeof parts>;
const compose = (t: Transform) => new Matrix4().compose(t.p,t.q,t.s);
const mix = (a: Transform,b: Transform,t: number) => ({
  p:a.p.lerp(b.p,t), q:a.q.slerp(b.q,t), s:a.s.lerp(b.s,t),
});

// Blend absolute lengths before compensating for inherited scale. Otherwise
// a child with zero stretch would change length under partial influence.
function relativeScale(ratios: number[] | undefined, k: number, influence: number) {
  if (!ratios) return 1;
  const own = 1 + (ratios[k]-1)*influence;
  const parent = 1 + ((ratios[k-1] ?? 1)-1)*influence;
  return own/parent;
}

function constrain(c: PoseConstraint, owner: Matrix4, target: Matrix4 | undefined, amount: number) {
  const a = parts(owner), b = parts(owner), src = target && parts(target);
  if (src && c.type === 'copyTransforms') return compose(mix(a,src,amount));
  const order = c.order ?? 'XYZ';
  const rotation = new Euler().setFromQuaternion(a.q,order);
  const other = src && new Euler().setFromQuaternion(src.q,order);
  const multiply = c.mix === 'before' || c.mix === 'after';
  for (const [i,axis] of axes.entries()) {
    if (!((c.axes ?? 7) & (1 << i))) {
      if (multiply) rotation[axis] = 0;
      continue;
    }
    const sign = (c.invert ?? 0) & (1 << i) ? -1 : 1;
    const clamp = (n: number) => Math.min(c.max?.[i] ?? Infinity,Math.max(c.min?.[i] ?? -Infinity,n));
    switch (c.type) {
      case 'copyLocation': b.p[axis] = src!.p[axis] * sign + (c.mix === 'add' ? a.p[axis] : 0); break;
      case 'copyRotation': rotation[axis] = other![axis]*sign + (c.mix === 'add' ? rotation[axis] : 0); break;
      case 'copyScale': {
        const scale = Math.pow(Math.abs(src!.s[axis]),c.power ?? 1);
        b.s[axis] = c.mix === 'add' ? a.s[axis] + scale - 1 : c.mix === 'multiply' ? a.s[axis]*scale : scale;
        break;
      }
      case 'limitLocation': b.p[axis] = clamp(a.p[axis]); break;
      case 'limitScale': b.s[axis] = clamp(a.s[axis]); break;
      case 'limitRotation': rotation[axis] = clamp(rotation[axis]/rad)*rad; break;
    }
  }
  if (c.type === 'copyRotation' || c.type === 'limitRotation') {
    b.q.setFromEuler(rotation);
    if (c.mix === 'before') b.q.multiply(a.q);
    if (c.mix === 'after') b.q.premultiply(a.q);
  }
  return compose(mix(a,b,amount));
}

export interface SolvedPose {
  pose: number[][];
  heads: Vector3[];
  tails: Vector3[];
}

/** World frames supplied after authoring constraints. Capture also works
 * with no targets, which allows a rigid body to inherit a posed joint. */
export interface PoseOverlay {
  targets?: ReadonlyMap<number, { world: Matrix4; weight: number }>;
  capture?: Matrix4[];
}

/** Evaluate an ordered stack against a fresh pose. No previous frame state is
 * read, so scrubbing, restarting and dragging paused targets are deterministic. */
export function solveConstraints(model: ModelAsset, samples: number[][], rules: PoseConstraint[], time: number,
  root = new Matrix4(), objects?: ReadonlyMap<string,Object3D>, overlay?: PoseOverlay, visualOnly=false): SolvedPose {
  const joints = model.joints!;
  const keys = new Map(samples.map(p => [p[0], p]));
  const restQ = joints.map(j => j.rotation ? new Quaternion(...j.rotation) : new Quaternion());
  const restS = joints.map(j => j.scale ? new Vector3(...j.scale) : unit);
  const local = joints.map((j,i) => {
    const v = keys.get(i);
    const q = restQ[i].clone(), p = new Vector3(...j.offset), s = restS[i].clone();
    if (v) q.multiply(new Quaternion().fromArray(v,1));
    if (v?.length === 11) {
      p.add(new Vector3().fromArray(v,5));
      s.multiply(new Vector3().fromArray(v,8));
    }
    return { p,q,s };
  });
  const basis = joints.map(j => j.frame ? new Matrix4().fromArray(j.frame) : identity);
  const prefix = joints.map(j => j.prefix ? new Matrix4().fromArray(j.prefix) : identity);
  const fromArmature = model.armature ? new Matrix4().fromArray(model.armature) : identity;
  const inverse = root.clone().invert();
  const cache: (Matrix4 | undefined)[] = [];
  function parent(i: number): Matrix4 {
    const p = joints[i].parent;
    const m = p < 0 ? identity : world(p);
    return prefix[i] === identity ? m : m.clone().multiply(prefix[i]);
  }
  function world(i: number): Matrix4 {
    return cache[i] ??= parent(i).clone().multiply(compose(local[i]));
  }
  function tail(i: number) { return new Vector3(...joints[i].tip).applyMatrix4(world(i)); }
  function delta(i: number) {
    const t = local[i];
    return { p:t.p.clone().sub(new Vector3(...joints[i].offset)), q:restQ[i].clone().invert().multiply(t.q),
      s:t.s.clone().divide(restS[i]) };
  }
  function setLocal(i: number, t: Transform) {
    if (![...t.p.toArray(), ...t.s.toArray(), ...t.q.toArray()].every(n => valid(n,1e6))) return;
    local[i] = t;
    cache.length = 0;
  }
  function goal(t: PoseTarget, factor = 0) {
    if (typeof t === 'number') {
      const [x,y,z] = joints[t].tip;
      return world(t).clone().multiply(new Matrix4().makeTranslation(x*factor,y*factor,z*factor));
    }
    if (Array.isArray(t)) return new Matrix4().makeTranslation(...t);
    if (typeof t !== 'string') return inverse.clone().multiply(new Matrix4().fromArray(t.matrix));
    const obj = objects?.get(t);
    if (!obj) return;
    obj.updateWorldMatrix(true,false);
    return inverse.clone().multiply(obj.matrixWorld);
  }
  function turn(i: number, from: Vector3, to: Vector3, frame: Matrix4, control?: ReturnType<typeof jointControl>,
    axis?: Vector3) {
    // Solve in parent space. This also handles rotation of a scaled parent.
    const inv = frame.clone().invert();
    const t = local[i];
    const a = from.clone().applyMatrix4(inv).sub(t.p), b = to.clone().applyMatrix4(inv).sub(t.p);
    const fixed = axis ?? control?.hinge;
    const correction = fixed ? axialTurn(a,b,fixed) : new Quaternion().setFromUnitVectors(a.normalize(),b.normalize());
    const q = correction.multiply(t.q);
    return control ? control.clamp(q) : q;
  }
  function space(c: PoseConstraint, name: PoseSpace) {
    if (name === 'world') return c.blender ? yUp.clone().invert().multiply(root) : root;
    return c.blender ? fromArmature.clone().invert() : identity;
  }
  function read(i: number, c: PoseConstraint, name: PoseSpace) {
    const f = c.blender ? basis[i] : identity;
    return name === 'local' ? f.clone().invert().multiply(compose(delta(i))).multiply(f) :
      space(c,name).clone().multiply(world(i)).multiply(f);
  }
  for (const c of rules) {
    const i = c.bone;
    const amount = constraintInfluence(c,time);
    if (!amount) continue;
    const target = c.target === undefined ? undefined : goal(c.target,c.headTail);
    if (!target && !c.type.startsWith('limit')) continue;
    if (c.type === 'ik') {
      const chain = ikChain(joints,i,c.chain);
      const original = chain.map(j => local[j]);
      const goalPoint = point(target!);
      const settings = chain.map(j => c.ikJoints?.find(s => s.bone === j));
      const controls = chain.map((j,k) => jointControl(settings[k],restQ[j],local[j].q,
        c.blender && settings[k] ? parts(basis[j]).q : undefined));
      let ratios: number[] | undefined;
      if (c.maxStretch && c.maxStretch > 1) {
        const initial = [...chain.map(j => point(world(j))),tail(i)];
        ratios = stretchLinks(initial,goalPoint,c.maxStretch,settings.map(s => s?.stretch ?? 1));
        // Blender stretches each link uniformly. Compensate for the parent's
        // inherited scale so the ratios do not compound down the hierarchy.
        chain.forEach((j,k) => {
          const scale = relativeScale(ratios,k,1);
          if (scale !== 1) setLocal(j,{ ...local[j],s:local[j].s.clone().multiplyScalar(scale) });
        });
      }
      const points = [...chain.map(j => point(world(j))),tail(i)];
      const pole = c.pole !== undefined && goal(c.pole);
      let angle = (c.poleAngle ?? 0)*rad;
      if (c.blender && pole && chain.length > 1) {
        // Blender aligns the root bone's roll axis with the pole. Convert
        // that reference to the bend plane used by the position solver.
        const axis = points.at(-1)!.clone().sub(points[0]).normalize();
        const bend = points[1].clone().sub(points[0]).projectOnPlane(axis);
        const x = new Vector3(1,0,0).transformDirection(world(chain[0]).clone().multiply(basis[chain[0]])).projectOnPlane(axis);
        angle = Math.atan2(axis.dot(x.clone().cross(bend)),x.dot(bend)) - angle;
      }
      solveChain(points,goalPoint,pole ? point(pole) : undefined,angle,c.iterations);
      chain.forEach((j,k) => {
        const from = j === i ? tail(j) : point(world(chain[k+1]));
        setLocal(j,{ ...local[j], q:turn(j,from,points[k+1],parent(j),controls[k]) });
      });
      if (controls.some(Boolean) && chain.length > 1) {
        // Clamping can displace the end effector. Sweep from tip to root
        // so free joints can absorb the error. An upstream frame remains
        // unchanged until its turn, keeping each pass linear in chain length.
        for (let pass=0; pass<(c.iterations ?? 16); pass++) {
          const end = tail(i);
          const before = end.distanceToSquared(goalPoint);
          if (before < 1e-10) break;
          const frames = chain.map(parent);
          const previous = chain.map(j => local[j]);
          for (let k=chain.length-1; k>=0; k--) {
            const j = chain[k], frame = frames[k], t = local[j];
            const q = turn(j,end,goalPoint,frame,controls[k]);
            end.applyMatrix4(frame.clone().invert()).sub(t.p)
              .applyQuaternion(q.clone().multiply(t.q.clone().invert())).add(t.p).applyMatrix4(frame);
            setLocal(j,{ ...t,q });
          }
          const improvement = before-end.distanceToSquared(goalPoint);
          if (improvement < 0) chain.forEach((j,k) => setLocal(j,previous[k]));
          if (improvement < 1e-12) break;
        }
      }
      if (amount < 1) chain.forEach((j,k) => {
        const start = original[k], end = local[j];
        setLocal(j,{ p:start.p, q:start.q.clone().slerp(end.q,amount),
          s:start.s.clone().multiplyScalar(relativeScale(ratios,k,amount)) });
      });
      continue;
    }
    if (c.type === 'track' || c.type === 'lockedTrack') {
      const from = c.axis ? new Vector3(...c.axis).applyMatrix4(world(i)) : tail(i);
      const t = local[i];
      const axis = c.type === 'lockedTrack' ? new Vector3(...(c.lockAxis ?? [0,0,1] as Vec3))
        .multiply(t.s).applyQuaternion(t.q).normalize() : undefined;
      const q = turn(i,from,point(target!),parent(i),undefined,axis);
      setLocal(i,{ ...t,q:t.q.clone().slerp(q,amount) });
      continue;
    }
    const name = c.space ?? (c.type.startsWith('limit') ? 'local' : 'rig');
    const targetSpace = c.targetSpace ?? name;
    let other = target;
    if (typeof c.target === 'number') {
      other = read(c.target,c,targetSpace);
      if (c.headTail) {
        const tip = new Vector3(...joints[c.target].tip);
        if (c.blender) tip.applyMatrix4(basis[c.target].clone().invert());
        other.multiply(new Matrix4().makeTranslation(...tip.multiplyScalar(c.headTail).toArray()));
      }
    } else if (other) {
      other.premultiply(space(c,targetSpace));
      if (c.blender) other.multiply(yUp);
    }
    const result = constrain(c,read(i,c,name),other,amount);
    const f = c.blender ? basis[i] : identity;
    result.multiply(f.clone().invert());
    const t = name === 'local' ? parts(result.premultiply(f)) :
      parts(result.premultiply(space(c,name).clone().invert()).premultiply(parent(i).clone().invert()));
    if (name === 'local') {
      t.p.add(new Vector3(...joints[i].offset));
      t.q.premultiply(restQ[i]);
      t.s.multiply(restS[i]);
    }
    if (c.blender && joints[i].connected) t.p.fromArray(joints[i].offset);
    setLocal(i,t);
  }

  if (overlay?.targets?.size) {
    // Convert rigid body world frames to local joint channels using the
    // fully simulated parent. Interpolating the parent first would count
    // its motion again on every child and stretch a connected chain.
    const physical: Matrix4[] = [];
    for (let i = 0; i < joints.length; i++) {
      const j = joints[i];
      const frame = (j.parent < 0 ? root : physical[j.parent]).clone().multiply(prefix[i]);
      const target = overlay.targets.get(i);
      physical[i] = target?.world ?? frame.clone().multiply(compose(local[i]));
      if (!target || !target.weight || !frame.determinant()) continue;
      const rigid = parts(frame.invert().multiply(target.world));
      // A rigid transform cannot infer animation stretch or squash.
      rigid.s.copy(local[i].s);
      setLocal(i,mix(local[i],rigid,target.weight));
    }
  }
  if (overlay?.capture) {
    for (let i = 0; i < joints.length; i++) overlay.capture[i] = root.clone().multiply(world(i));
  }
  const pose = joints.map((_,i) => {
    const t = delta(i);
    const row = [i, ...t.q.normalize().toArray(), ...t.p.toArray(), ...t.s.toArray()];
    return row.every(n => valid(n)) ? row : [i,0,0,0,1];
  });
  // Pose uploads do not need world endpoints for the entire hierarchy.
  if(visualOnly)return {pose,heads:[],tails:[]};
  return { pose, heads: joints.map((_,i) => point(world(i)).applyMatrix4(root)),
    tails: joints.map((_,i) => tail(i).applyMatrix4(root)) };
}
