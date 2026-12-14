import { Euler, Quaternion, Vector3 } from 'three';
import type { IKJoint } from './pose';

const epsilon = 1e-8;

/** Blender apportions extra length by the cube of the stretch control.
 * Saturated links drop out so the remaining links can use their capacity. */
export function stretchLinks(points: Vector3[], target: Vector3, maximum: number, weights: number[]) {
  const lengths = points.slice(1).map((p,i) => p.distanceTo(points[i]));
  const scales = lengths.map(() => 1);
  let extra = points[0].distanceTo(target) - lengths.reduce((a,b) => a+b,0);
  if (extra <= epsilon || maximum <= 1) return scales;
  const active = weights.map((w,i) => lengths[i] > epsilon ? w**3 : 0);
  for (let pass=0; pass<lengths.length && extra>epsilon; pass++) {
    const sum = active.reduce((a,b) => a+b,0);
    if (!sum) break;
    const remaining = extra;
    for (let i=0; i<active.length; i++) {
      if (!active[i]) continue;
      const add = Math.min(remaining*(active[i]/sum), (maximum-scales[i])*lengths[i]);
      scales[i] += add/lengths[i];
      extra -= add;
      if (scales[i] >= maximum-epsilon) active[i] = 0;
    }
  }
  return scales;
}

/** Shortest rotation about an axis. A target on the axis has no azimuth. */
export function axialTurn(from: Vector3, to: Vector3, axis: Vector3) {
  const a = from.clone().projectOnPlane(axis), b = to.clone().projectOnPlane(axis);
  if (Math.min(a.lengthSq(),b.lengthSq(),axis.lengthSq()) < epsilon*epsilon) return new Quaternion();
  const angle = Math.atan2(axis.dot(a.clone().cross(b)),a.dot(b));
  return new Quaternion().setFromAxisAngle(axis,angle);
}

/** Work in bind-relative joint axes. Locked channels keep the authored pose.
 * A one-axis hinge uses projected motion, avoiding spurious roll when the
 * target leaves the hinge plane. */
export function jointControl(settings: IKJoint | undefined, rest: Quaternion, initial: Quaternion,
  frame?: Quaternion) {
  if (!settings?.lock && !settings?.limits) return;
  const basis = frame ?? new Quaternion();
  const start = rest.clone().multiply(basis), inverse = start.clone().invert();
  const end = basis.clone().invert();
  const order = frame ? 'ZYX' : 'XYZ';
  const angles = (q: Quaternion) => new Euler().setFromQuaternion(
    inverse.clone().multiply(q).multiply(basis),order);
  const source = angles(initial);
  const lock = settings.lock ?? 0, limits = settings.limits ?? 0;
  const { min, max } = settings;
  const axes = ['x','y','z'] as const;
  const free = axes.filter((_,i) => !(lock & (1<<i)));
  let hinge: Vector3 | undefined;
  if (free.length === 1) {
    const index = axes.indexOf(free[0]);
    const preceding = source.clone();
    for (const name of axes) if (order.indexOf(name.toUpperCase()) >= order.indexOf(free[0].toUpperCase())) {
      preceding[name] = 0;
    }
    hinge = new Vector3().setComponent(index,1).applyEuler(preceding).applyQuaternion(start);
  }
  const toRange = (i: number, radians: number) => (limits & (1<<i)) ?
    Math.max(min?.[i] ?? -180,Math.min(max?.[i] ?? 180,radians*180/Math.PI))*Math.PI/180 : radians;
  function clamp(q: Quaternion) {
    if (hinge) {
      // A full Euler decomposition folds its middle axis at 90 degrees.
      // Measure the signed hinge twist directly to retain the full range.
      const diff = q.clone().multiply(initial.clone().invert());
      const sin = diff.x*hinge.x + diff.y*hinge.y + diff.z*hinge.z;
      const start = source[free[0]];
      const angle = start + 2*Math.atan2(sin,diff.w);
      const limited = toRange(axes.indexOf(free[0]),Math.atan2(Math.sin(angle),Math.cos(angle)));
      return new Quaternion().setFromAxisAngle(hinge,limited-start).multiply(initial).normalize();
    }
    const e = angles(q);
    for (const [i,axis] of axes.entries()) {
      if (lock & (1<<i)) e[axis] = source[axis];
      else e[axis] = toRange(i,e[axis]);
    }
    return new Quaternion().setFromEuler(e).premultiply(start).multiply(end).normalize();
  }
  return { hinge, clamp };
}
const perpendicular = (axis: Vector3) => {
  const ref = Math.abs(axis.y) < .9 ? new Vector3(0,1,0) : new Vector3(0,0,1);
  return ref.addScaledVector(axis, -ref.dot(axis)).normalize();
};

function radial(origin: Vector3, axis: Vector3, p: Vector3) {
  const v = p.clone().sub(origin);
  return v.addScaledVector(axis, -v.dot(axis));
}

/** Solve joint positions without stretching. The endpoints of each link are
 * joint heads, except the last point which is the selected bone's tail. */
export function solveChain(points: Vector3[], goal: Vector3, pole?: Vector3, twist = 0, iterations = 16) {
  const end = points.length - 1;
  if (end < 1) return;
  const start = points[0].clone();
  const lengths = points.slice(1).map((p,i) => p.distanceTo(points[i]));
  const reach = lengths.reduce((sum,n) => sum+n,0);
  if (!reach || lengths.some(n => n < epsilon)) return;
  const direction = goal.clone().sub(start);
  const distance = direction.length();
  if (distance < epsilon) direction.copy(points[end]).sub(start);
  if (direction.lengthSq() < epsilon*epsilon) direction.copy(points[1]).sub(start);
  direction.normalize();
  if (distance >= reach || end === 1) {
    for (let i=1; i<=end; i++) points[i].copy(points[i-1]).addScaledVector(direction, lengths[i-1]);
    return;
  }

  const side = radial(start, direction, pole ?? points[1]);
  if (side.lengthSq() < epsilon*epsilon) side.copy(perpendicular(direction));
  side.normalize().applyAxisAngle(direction, twist);
  const [a,b] = lengths;
  if (end === 2) {
    const d = Math.max(distance, Math.abs(a-b));
    const along = d < epsilon ? 0 : (a*a - b*b + d*d) / (2*d);
    points[1].copy(start).addScaledVector(direction, along).addScaledVector(side, Math.sqrt(Math.max(0, a*a - along*along)));
    points[2].copy(start).addScaledVector(direction, d);
    return;
  }

  // A straight, folded-back or collinear initial chain has no bend plane.
  // Seed an arc so the forward and backward passes can leave that singularity.
  const arc = reach * .22 * Math.sqrt(1 - distance / reach);
  for (let i=1; i<end; i++) {
    if (pole || radial(start,direction,points[i]).lengthSq() < epsilon*epsilon) {
      points[i].lerpVectors(start,goal,i/end).addScaledVector(side, arc * Math.sin(Math.PI*i/end));
    }
  }
  const v = new Vector3();
  function place(i: number, from: number, length: number) {
    v.subVectors(points[i], points[from]);
    if (v.lengthSq() < epsilon*epsilon) v.copy(side);
    points[i].copy(points[from]).addScaledVector(v.normalize(),length);
  }
  for (let pass=0; pass<iterations; pass++) {
    points[end].copy(goal);
    for (let i=end-1; i>=0; i--) place(i,i+1,lengths[i]);
    points[0].copy(start);
    for (let i=1; i<=end; i++) place(i,i-1,lengths[i-1]);
    if (points[end].distanceToSquared(goal) < epsilon * reach * reach) break;
  }
}
