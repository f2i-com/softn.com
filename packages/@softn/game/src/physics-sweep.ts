import { Quaternion, Vector3 } from 'three';
import type { Body } from './physics-body';
import type { SpatialStats, SpatialTree } from './physics-spatial';
import { clamp, type Collider } from './physics-collider';
import { capsuleContact } from './physics-capsule';

/** The six face normals and nine edge pairs are the separating axes for
 * oriented boxes, both at rest and during a linear sweep. */
export function separatedBoxes(a: Collider, b: Collider, separated: (axis: Vector3, edge: boolean) => boolean) {
  for (const axis of a.axes) if (separated(axis, false)) return true;
  for (const axis of b.axes) if (separated(axis, false)) return true;
  const axis = new Vector3();
  for (const x of a.axes) for (const y of b.axes) {
    axis.crossVectors(x, y);
    if (axis.lengthSq() > 1e-10 && separated(axis.normalize(), true)) return true;
  }
  return false;
}

// Intersect the time intervals where the projections overlap on each axis.
function boxTime(a: Collider, b: Collider, start: Vector3, travel: Vector3) {
  let enter = -Infinity, exit = 1;
  const miss = separatedBoxes(a, b, axis => {
    const r = a.span(axis) + b.span(axis);
    const x = start.dot(axis), v = travel.dot(axis);
    if (Math.abs(v) < 1e-10) return Math.abs(x) > r;
    const left = (-r - x) / v, right = (r - x) / v;
    enter = Math.max(enter, Math.min(left, right));
    exit = Math.min(exit, Math.max(left, right));
    return enter > exit;
  });
  return miss || enter < -1e-8 ? Infinity : Math.max(0, enter);
}

// Advance a sphere by the conservative travel time to the current separating
// plane. Recomputing the closest point handles rounded edges and corner misses.
function sphereTime(a: Collider, b: Collider, start: Vector3, travel: Vector3) {
  const offset = new Vector3(), normal = new Vector3();
  let time = 0;
  for (let step = 0; step < 10 && time <= 1; step++) {
    offset.copy(start).addScaledVector(travel, time);
    normal.copy(offset);
    if (!b.radius) {
      for (let i = 0; i < 3; i++) {
        const axis = b.axes[i];
        normal.addScaledVector(axis, -clamp(offset.dot(axis), b.half.getComponent(i)));
      }
    }
    const gap = normal.length() - a.radius - b.radius;
    const approach = -normal.normalize().dot(travel);
    if (approach <= 0 || gap < -0.001) return Infinity;
    if (gap <= 1e-6) return time;
    time += gap / approach;
  }
  return Infinity;
}

// Conservative advancement for rotating boxes. A current separating plane
// cannot close faster than projected linear travel plus both corner arcs.
function rotationTime(a: Collider, b: Collider, start: Vector3, travel: Vector3, left: Body, right: Body) {
  const offset = new Vector3(), normal = new Vector3(), q = new Quaternion();
  const arc = left.sweepArc + right.sweepArc;
  function gapAt(time: number) {
    if (left.sweepArc) a.orient(q.slerpQuaternions(left.previousRotation, left.rotation, time));
    if (right.sweepArc) b.orient(q.slerpQuaternions(right.previousRotation, right.rotation, time));
    offset.copy(start).addScaledVector(travel, time).add(a.worldOffset).sub(b.worldOffset);
    if (a.capsule || b.capsule) {
      const hit = capsuleContact(a, b, offset);
      normal.copy(hit.normal);
      return -hit.depth;
    }
    if (a.radius) {
      normal.copy(offset);
      if (b.radius) {
        normal.normalize();
        return offset.length() - a.radius - b.radius;
      }
      for (let i = 0; i < 3; i++) {
        const axis = b.axes[i];
        normal.addScaledVector(axis, -clamp(offset.dot(axis), b.half.getComponent(i)));
      }
      const gap = normal.length() - a.radius;
      normal.normalize();
      return gap;
    }
    let largest = -Infinity;
    separatedBoxes(a, b, axis => {
      const x = offset.dot(axis);
      const gap = Math.abs(x) - a.span(axis) - b.span(axis);
      if (gap > largest) {
        largest = gap;
        normal.copy(axis).multiplyScalar(x < 0 ? -1 : 1);
      }
      return false;
    });
    return largest;
  }
  let time = 0;
  try {
    for (let i = 0; i < 24 && time <= 1; i++) {
      const gap = gapAt(time);
      if (gap < -0.001) break;
      if (gap <= 1e-5) {
        if (time === 0 && gapAt(1e-4) >= gap - 1e-7) break;
        return time;
      }
      const approach = arc - normal.dot(travel);
      if (approach <= 0) break;
      time += gap / approach;
    }
    return Infinity;
  } finally {
    if (left.sweepArc) a.orient(left.rotation);
    if (right.sweepArc) b.orient(right.rotation);
  }
}

const fast = (b: Body) => b.center.distanceToSquared(b.previous) + b.sweepArc ** 2 >= b.sweepThreshold;

type Impact = { a: Body; time: number; sensor: boolean } & (
  | { b: Body }
  | { b: undefined; surface: () => void }
);

type GroundSweep = (a: Body, record: (time: number, surface: () => void) => void) => void;

function impacts(bodies: Body[], ground: GroundSweep, stats: SpatialStats, tree?: SpatialTree) {
  const hits: Impact[] = [];
  const start = new Vector3(), travel = new Vector3(), delta = new Vector3();
  // The remaining path changes after a blocking impact. Include the swept
  // bounds of slower partners too, even those below their own CCD threshold.
  if (tree) for (const b of bodies) if (b.moving) tree.refit(b,true);
  for (const a of bodies) {
    if (!fast(a)) continue;
    if (a.inverseMass) ground(a, (time, surface) => hits.push({ a, b: undefined, time, sensor: a.sensor, surface }));
    const near = tree ? tree.sweep(a) : bodies;
    stats.sweepChecks += tree ? near.length : near.length-1;
    for (const b of near) {
      if (a === b) continue;
      const arc = a.sweepArc + b.sweepArc;
      // Reject pairs whose relative start and end are both outside the same
      // slab. The angular reach keeps the bound safe for rotating compounds.
      const rx = a.extent.x+b.extent.x+arc, x = a.previous.x-b.previous.x, ex = a.center.x-b.center.x;
      if ((x>rx && ex>rx) || (x< -rx && ex< -rx)) continue;
      const ry = a.extent.y+b.extent.y+arc, y = a.previous.y-b.previous.y, ey = a.center.y-b.center.y;
      if ((y>ry && ey>ry) || (y< -ry && ey< -ry)) continue;
      const rz = a.extent.z+b.extent.z+arc, z = a.previous.z-b.previous.z, ez = a.center.z-b.center.z;
      if ((z>rz && ez>rz) || (z< -rz && ez< -rz)) continue;
      if (!a.canContact(b) || (fast(b) && a.node.id > b.node.id)) continue;
      start.set(x,y,z);
      travel.set(ex-x,ey-y,ez-z);
      // A hit on any part advances the entire rigid body. Off-center
      // parts follow an arc around the parent, not a straight chord.
      let time = Infinity;
      for (const p of a.parts) for (const q of b.parts) {
        delta.copy(start).add(p.worldOffset).sub(q.worldOffset);
        if ((a.parts.length > 1 || b.parts.length > 1) &&
            (Math.abs(delta.x) > p.extent.x + q.extent.x + Math.abs(travel.x) + 2 * arc ||
             Math.abs(delta.y) > p.extent.y + q.extent.y + Math.abs(travel.y) + 2 * arc ||
             Math.abs(delta.z) > p.extent.z + q.extent.z + Math.abs(travel.z) + 2 * arc)) continue;
        const flip = !p.radius && q.radius;
        const sweep = arc || p.capsule || q.capsule ? rotationTime : p.radius || q.radius ? sphereTime : boxTime;
        const origin = sweep === rotationTime ? start : delta;
        const hit = flip ? sweep(q, p, origin.clone().negate(), travel.clone().negate(), b, a)
          : sweep(p, q, origin, travel, a, b);
        time = Math.min(time, hit);
      }
      if (time <= 1) hits.push({ a, b, time, sensor: a.sensor || b.sensor });
    }
  }
  return hits.sort((x, y) => x.time - y.time);
}

/** Recompute the remaining path after every blocking impact. Resolve simultaneous
 * hits together and bound the number of passes in a tightly packed scene. */
export function sweepBodies(bodies: Body[], dt: number, touch: (a: Body, b: Body) => void, ground: GroundSweep,
  stats: SpatialStats, tree?: SpatialTree) {
  if (!bodies.some(fast)) return;
  const q = new Quaternion();
  function sample(b: Body, time: number) {
    const end = b.center.clone();
    b.center.lerpVectors(b.previous, end, time);
    if (b.sweepArc) b.orient(q.slerpQuaternions(b.previousRotation, b.rotation, time));
    return end;
  }
  for (let pass = 0; pass < 8; pass++) {
    const hits = impacts(bodies, ground, stats, tree);
    const time = hits.find(hit => !hit.sensor)?.time ?? Infinity;
    for (const hit of hits) {
      if (hit.time > time) break;
      if (!hit.sensor) continue;
      if (!hit.b) { hit.surface(); continue; }
      const { a, b } = hit;
      const endA = sample(a, hit.time), endB = sample(b, hit.time);
      touch(a, b);
      a.center.copy(endA);
      b.center.copy(endB);
      if (a.sweepArc) a.orient();
      if (b.sweepArc) b.orient();
    }
    if (time === Infinity) return;
    const changed = new Set<Body>();
    for (const hit of hits) {
      if (hit.time > time + 1e-9) break;
      if (!hit.sensor) {
        if (hit.a.moving) changed.add(hit.a);
        if (hit.b?.moving) changed.add(hit.b);
      }
    }
    dt *= 1 - time;
    for (const b of bodies) {
      if (!b.moving) continue;
      b.previous.lerp(b.center, time);
      if (b.sweepArc) {
        b.previousRotation.slerp(b.rotation, time);
        b.sweepArc *= 1 - time;
      }
      if (changed.has(b)) {
        b.center.copy(b.previous);
        if (b.sweepArc) {
          b.rotation.copy(b.previousRotation);
          b.orient();
        }
      }
    }
    for (const hit of hits) {
      if (hit.time > time + 1e-9) break;
      if (hit.sensor) continue;
      if (hit.b) touch(hit.a, hit.b);
      else hit.surface();
    }
    // At the budget limit leave impacted bodies at their last safe pose.
    if (!dt) return;
    for (const b of changed) {
      if (pass === 7 && !b.kinematic) continue;
      b.previous.copy(b.center);
      b.previousRotation.copy(b.rotation);
      b.sweepArc = 0;
      b.advance(dt);
    }
  }
}
