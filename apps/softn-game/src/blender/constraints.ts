import { Matrix4, Vector3, type EulerOrder } from 'three';
import type { ConstraintType, IKJoint, PoseConstraint, PoseSpace, PoseTarget, Vec3 } from '@softn/game';
import type { BlendRecord } from './dna';

// Blender stores Euler order as an extrinsic rotation sequence.
export const orders: EulerOrder[] = ['XYZ', 'ZYX', 'YZX', 'ZXY', 'XZY', 'YXZ', 'XYZ'];

const types = new Map<string,ConstraintType>([
  ['bLocateLikeConstraint','copyLocation'], ['bRotateLikeConstraint','copyRotation'],
  ['bSizeLikeConstraint','copyScale'], ['bTransLikeConstraint','copyTransforms'],
  ['bLocLimitConstraint','limitLocation'], ['bRotLimitConstraint','limitRotation'],
  ['bSizeLimitConstraint','limitScale'], ['bDampTrackConstraint','track'], ['bKinematicConstraint','ik'],
  ['bLockTrackConstraint','lockedTrack'],
]);
const spaces: PoseSpace[] = ['world','local','rig'];
type Rule = { name: string; constraint: PoseConstraint };

export function readConstraints(rig: BlendRecord, bones: BlendRecord[], channels: Map<string,BlendRecord>,
  world: (object: BlendRecord) => Matrix4, warnings: Set<string>, references: Map<object,DataView>, intoMesh: Matrix4) {
  const names = new Map(bones.map((b,i) => [b.string('name'),i]));
  const parents = bones.map(b => names.get(b.ref('parent')?.string('name') ?? '') ?? -1);
  const rules = new Map<number,Rule[]>();
  function resolve(target: BlendRecord | undefined, sub: string, owner: number): PoseTarget {
    if (!target) throw new Error('missing target');
    const joint = names.get(sub);
    if (target.data === rig.data && joint !== undefined && joint !== owner) return joint;
    if (sub) throw new Error('use a different bone in the same armature');
    const m = world(target);
    if (!(Math.abs(m.determinant()) > 1e-16)) throw new Error('invalid target transform');
    const out = { matrix: m.toArray() };
    references.set(out,target.data);
    return out;
  }

  let remaining = 64;
  for (const [name,channel] of channels) {
    const i = names.get(name);
    if (i === undefined) continue;
    for (const c of channel.list('constraints')) {
      if (c.int('flag') & (512 | 4)) continue;
      if (--remaining < 0) {
        warnings.add('Only the first 64 armature constraints are considered.');
        break;
      }
      try {
        const d = c.ref('data');
        const type = d && types.get(d.type);
        if (!type || !d) throw new Error('unsupported type');
        const flag = d.int('flag');
        const bone = type === 'ik' && !(flag & 1) ? parents[i] : i;
        if (bone < 0) throw new Error('IK requires a movable joint');
        const space = spaces[c.int('ownspace')], targetSpace = spaces[c.int('tarspace')];
        if (!space || !targetSpace) throw new Error('unsupported transform space');
        const rule: PoseConstraint = { type, bone, blender: true, space, targetSpace,
          influence: Math.max(0,Math.min(1,c.floats('enforce',1)?.[0] ?? 1)),
          order: orders[d.int('euler_order') || channel.int('rotmode')] ?? 'ZYX' };
        if (!type.startsWith('limit')) {
          rule.target = resolve(d.ref('tar'),d.string('subtarget'),bone);
          rule.headTail = c.floats('headtail',1)?.[0] ?? 0;
        }
        if (type === 'ik') {
          if (d.int('type') || !(flag & 32)) throw new Error('only positional IK is supported');
          rule.chain = Math.min(32,Math.max(1,d.int('rootbone') || 32));
          rule.iterations = Math.min(32,Math.max(1,d.int('iterations',16)));
          const pole = d.ref('poletar');
          if (pole) rule.pole = resolve(pole,d.string('polesubtarget'),bone);
          rule.poleAngle = (d.floats('poleangle',1)?.[0] ?? 0)*180/Math.PI;
          const controls: IKJoint[] = [];
          let joint = bone;
          for (let k=0; joint >= 0 && k<rule.chain; k++, joint=parents[joint]) {
            const source = channels.get(bones[joint].string('name'));
            const bits = source?.int('ikflag') ?? 0;
            const control: IKJoint = { bone:joint,lock:bits & 7,limits:(bits >> 3) & 7 };
            if (control.limits) {
              const angles = (key: string) => source!.floats(key,3)?.map(n =>
                Math.max(-180,Math.min(180,n*180/Math.PI))) as Vec3 | undefined;
              control.min = angles('limitmin');
              control.max = angles('limitmax');
              if (control.min?.some((n,i) => n > (control.max?.[i] ?? 180))) throw new Error('inverted joint limits');
            }
            if (flag & 16) control.stretch = Math.max(0,Math.min(1,source?.floats('ikstretch',1)?.[0] ?? 0));
            controls.push(control);
          }
          if (controls.some(j => j.stretch)) {
            rule.maxStretch = 10;
            warnings.add('IK stretches beyond the original reach, up to 10× per link. Adjust Max length in Live constraints.');
          }
          if (rule.maxStretch || controls.some(j => j.lock || j.limits)) rule.ikJoints = controls;
          warnings.add('Live IK uses a positional solver. Joint stiffness, orientation goals, coupled limits and pole roll may differ.');
        } else if (type === 'track' || type === 'lockedTrack') {
          const axis = d.int('trackflag',1);
          const rest = new Matrix4().fromArray(bones[i].floats('arm_mat',16)!);
          const transform = intoMesh.clone().multiply(rest);
          rule.axis = new Vector3().setComponent(axis%3,axis < 3 ? 1 : -1).transformDirection(transform).toArray();
          if (type === 'lockedTrack') {
            const lock = d.int('lockflag',2);
            if (lock === axis%3) throw new Error('tracking and locked axes overlap');
            rule.lockAxis = new Vector3().setComponent(lock,1).transformDirection(transform).toArray();
          }
        } else if (type.startsWith('limit')) {
          const rotation = type === 'limitRotation';
          rule.axes = 0;
          const range = (upper: boolean) => ['x','y','z'].map((k,j) => {
            const bit = rotation ? 1 << j : (upper ? 2 : 1) << (2*j);
            if (!(flag & bit)) return upper ? 10000 : -10000;
            rule.axes! |= 1 << j;
            return (d.floats(k+(upper?'max':'min'),1)?.[0] ?? 0)*(rotation ? 180/Math.PI : 1);
          }) as Vec3;
          rule.min = range(false);
          rule.max = range(true);
        } else if (type === 'copyTransforms') {
          if (d.int('mix_mode')) throw new Error('only Replace is supported');
        } else {
          rule.axes = flag & 7;
          if (type === 'copyScale') {
            rule.power = d.floats('power',1)?.[0] ?? 1;
            rule.mix = flag & 8 ? (flag & 16 ? 'multiply' : 'add') : 'replace';
          } else {
            rule.invert = (flag >> 4) & 7;
            rule.mix = type === 'copyLocation' ? (flag & 128 ? 'add' : 'replace') :
              (['replace','add','add','before','after'] as const)[d.int('mix_mode')];
          }
        }
        const list = rules.get(i) ?? [];
        list.push({ name: c.string('name'),constraint: rule });
        rules.set(i,list);
      } catch (error) {
        warnings.add('Bone constraint ' + c.string('name') + ' skipped (' +
          (error instanceof Error ? error.message : 'invalid settings') + ').');
      }
    }
  }
  if (!rules.size) return;

  // Sort the live stack independently of skin order. A later control bone
  // can drive an earlier one. Drop back edges instead of iterating forever.
  const state = new Uint8Array(bones.length);
  const order: number[] = [];
  function visit(i: number): boolean {
    if (state[i]) return state[i] === 2;
    state[i] = 1;
    if (parents[i] >= 0 && !visit(parents[i])) { state[i] = 0; return false; }
    const list = rules.get(i);
    if (list) rules.set(i,list.filter(({ constraint: c }) => {
      if ([c.target,c.pole].every(t => typeof t !== 'number' || visit(t))) return true;
      warnings.add('Skipped a dependency loop in bone constraints.');
      return false;
    }));
    state[i] = 2;
    order.push(i);
    return true;
  }
  bones.forEach((_,i) => { if (!visit(i)) throw new Error('Invalid parent link in bone constraints.'); });
  const ordered = order.flatMap(i => (rules.get(i) ?? []).map(rule => ({ ...rule,owner:i })));
  if (!ordered.length) return;
  warnings.add('Bone constraints are live. Original channels and influences are sampled as editable keys.');
  return ordered;
}
