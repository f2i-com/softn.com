import { Vector3 } from 'three';
import { clamp, type Collider } from './physics-collider';

// A capsule is the set of points within radius of its finite center segment.
// Project an offset from the collider center onto that segment.
export function capsuleOffset(body: Collider, offset: Vector3) {
  const axis = body.axes[1];
  return offset.addScaledVector(axis, -clamp(offset.dot(axis), body.capsule));
}

function segments(a: Collider, b: Collider, d: Vector3) {
  const u = a.axes[1], v = b.axes[1], c = u.dot(v), x = d.dot(u), y = d.dot(v);
  // Solve the closest points on the two lines, then clip to both segments.
  let s = clamp(1 - c * c > 1e-10 ? (c * y - x) / (1 - c * c) : -x / 2, a.capsule);
  const t = clamp(y + c * s, b.capsule);
  s = clamp(c * t - x, a.capsule);
  const normal = d.clone().addScaledVector(u, s).addScaledVector(v, -t);
  const depth = a.radius + b.radius - normal.length();
  if (normal.lengthSq() < 1e-16) {
    normal.crossVectors(u, v);
    if (normal.lengthSq() < 1e-16) normal.crossVectors(u, Math.abs(u.x) < .9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0));
  }
  normal.normalize();
  const point = a.center.clone().addScaledVector(u, s).addScaledVector(normal, -a.radius);
  return { normal, depth, point };
}

// Distance squared from a point on the segment to the box is piecewise
// quadratic. Its active faces change only at the six box planes.
function segmentBox(a: Collider, b: Collider, d: Vector3) {
  const u = a.axes[1], h = a.capsule;
  // When the whole segment projects inside a horizontal face and stays
  // outside the solid, only its nearest endpoint can touch. A parallel
  // segment uses its midpoint, just like the general distance solve.
  if (b.unrotated && Math.abs(d.y) - h * Math.abs(u.y) > b.half.y + 1e-8 &&
      Math.abs(d.x) + h * Math.abs(u.x) <= b.half.x && Math.abs(d.z) + h * Math.abs(u.z) <= b.half.z) {
    const side = Math.sign(d.y);
    const s = -side * Math.sign(u.y) * h;
    const normal = new Vector3(0, d.y + u.y * s - side * b.half.y, 0);
    const depth = a.radius - normal.length();
    normal.normalize();
    return { normal, depth, point: a.center.clone().addScaledVector(u, s).addScaledVector(normal, -a.radius) };
  }
  const cuts = [-h, h];
  const axes = b.axes.map((n, i) => {
    const p = d.dot(n), v = u.dot(n), r = b.half.getComponent(i);
    if (Math.abs(v) > 1e-10) for (const k of [-r, r]) {
      const t = (k - p) / v;
      if (t > -h && t < h) cuts.push(t);
    }
    return { p, v, r };
  });
  cuts.sort((x, y) => x - y);
  let best = Infinity, s = 0;
  for (let i = 1; i < cuts.length; i++) {
    const lo = cuts[i - 1], hi = cuts[i], mid = (lo + hi) / 2;
    let linear = 0, square = 0;
    for (const { p, v, r } of axes) {
      const x = p + mid * v;
      if (Math.abs(x) > r) {
        linear += v * (p - Math.sign(x) * r);
        square += v * v;
      }
    }
    const t = Math.max(lo, Math.min(hi, square ? -linear / square : 0));
    let d2 = 0;
    for (const { p, v, r } of axes) d2 += Math.max(0, Math.abs(p + t * v) - r) ** 2;
    if (d2 < best - 1e-12 || (Math.abs(d2 - best) <= 1e-12 && Math.abs(t) < Math.abs(s))) {
      best = d2;
      s = t;
    }
  }
  const normal = d.clone().addScaledVector(u, s);
  axes.forEach(({ p, v, r }, i) => normal.addScaledVector(b.axes[i], -clamp(p + v * s, r)));
  if (normal.lengthSq() > 1e-16) {
    const depth = a.radius - normal.length();
    normal.normalize();
    return { normal, depth, point: a.center.clone().addScaledVector(u, s).addScaledVector(normal, -a.radius) };
  }
  // The center line intersects the solid. Find the smallest separating
  // translation over the box faces and the segment/edge cross products.
  let depth = Infinity;
  function check(n: Vector3) {
    const x = d.dot(n), overlap = a.span(n) + b.span(n) - Math.abs(x);
    if (overlap < depth) {
      depth = overlap;
      normal.copy(n).multiplyScalar(x < 0 ? -1 : 1);
    }
  }
  for (const n of b.axes) {
    check(n);
    const side = u.clone().cross(n);
    if (side.lengthSq() > 1e-10) check(side.normalize());
  }
  return { normal, depth, point: a.support(normal.clone().negate(), b.center) };
}

/** Shared closest features for both discrete contacts and conservative sweeps. */
export function capsuleContact(a: Collider, b: Collider, offset: Vector3) {
  if (a.capsule) return b.radius ? segments(a, b, offset) : segmentBox(a, b, offset);
  const delta = offset.clone().negate();
  const hit = a.radius ? segments(b, a, delta) : segmentBox(b, a, delta);
  hit.normal.negate();
  return hit;
}

/** Intersect the finite cylinder and both outward-facing hemispheres. */
export function capsuleRay(body: Collider, offset: Vector3, direction: Vector3) {
  const axis = body.axes[1], y = axis.dot(offset), vy = axis.dot(direction);
  const h = body.capsule, r = body.radius, dot = direction.dot(offset);
  let distance = Infinity;
  function roots(a: number, b: number, c: number, end: number) {
    const discriminant = b * b - a * c;
    if (a < 1e-12 || discriminant < 0) return;
    const d = Math.sqrt(discriminant);
    for (const t of [(-b - d) / a, (-b + d) / a]) {
      const height = y + t * vy;
      if (t >= 0 && t < distance && (end ? end * height >= h : Math.abs(height) <= h)) distance = t;
    }
  }
  const c = offset.lengthSq() - r * r;
  roots(1 - vy * vy, dot - vy * y, c - y * y, 0);
  for (const side of [-1, 1]) roots(1, dot - side * h * vy, c + h * h - 2 * side * h * y, side);
  if (distance < Infinity) return { distance, normal: capsuleOffset(body, offset.addScaledVector(direction, distance)).normalize() };
}
