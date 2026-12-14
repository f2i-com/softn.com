import { Vector3 } from 'three';
import { AnchorPair, type Body } from './physics-body';
import type { Collider } from './physics-collider';

interface Hit { normal: Vector3; depth: number; point: Vector3 }

function dominantFace(part: Collider, normal: Vector3) {
  let best = 0;
  for (let i = 1; i < 3; i++) {
    if (Math.abs(part.axes[i].dot(normal)) > Math.abs(part.axes[best].dot(normal))) best = i;
  }
  return best;
}

// Pick the box face opposing the outward normal of the reference plane.
function incidentFace(part: Collider, outward: Vector3) {
  const i = dominantFace(part, outward), j = (i + 1) % 3, k = (i + 2) % 3;
  const n = part.axes[i];
  const center = part.center.clone().addScaledVector(n, -Math.sign(outward.dot(n)) * part.half.getComponent(i));
  const x = part.axes[j].clone().multiplyScalar(part.half.getComponent(j));
  const y = part.axes[k].clone().multiplyScalar(part.half.getComponent(k));
  return [center.clone().add(x).add(y), center.clone().sub(x).add(y),
    center.clone().sub(x).sub(y), center.add(x).sub(y)];
}

// Clip the polygon against a side plane of the reference face.
function clip(polygon: Vector3[], axis: Vector3, limit: number, sign: number) {
  if (!polygon.length) return polygon;
  const output: Vector3[] = [];
  let previous = polygon[polygon.length - 1], d = (previous.dot(axis) - limit) * sign;
  for (const next of polygon) {
    const distance = (next.dot(axis) - limit) * sign;
    if ((d > 0) !== (distance > 0)) output.push(previous.clone().lerp(next, d / (d - distance)));
    if (distance <= 0) output.push(next);
    d = distance;
    previous = next;
  }
  return output;
}

/** A single center impulse cannot support a loaded ledge or a stack of
 * offset boxes. Retain the overlap polygon (at most eight vertices).
 * Edge-edge collisions still use the closest support point. */
export function boxContacts(a: Collider, b: Collider | undefined, hit: Hit, skin: number) {
  const { normal } = hit;
  let plane = normal.dot(a.center) - a.span(normal) + hit.depth;
  let outward = normal;
  let incident = a;
  let points: Vector3[];
  if (b) {
    const ia = dominantFace(a, normal), ib = dominantFace(b, normal);
    const sa = Math.abs(normal.dot(a.axes[ia])), sb = Math.abs(normal.dot(b.axes[ib]));
    if (Math.max(sa, sb) < 1 - 1e-7) return [hit.point];
    const reference = sa > sb ? a : b;
    const face = reference === a ? ia : ib;
    if (reference === a) {
      outward = normal.clone().negate();
      incident = b;
    }
    const center = reference.center;
    plane = center.dot(outward) + reference.half.getComponent(face);
    points = incidentFace(incident, outward);
    for (let i = 0; i < 3; i++) {
      if (face === i) continue;
      const axis = reference.axes[i], r = reference.half.getComponent(i), c = center.dot(axis);
      points = clip(clip(points, axis, c - r, -1), axis, c + r, 1);
    }
  } else points = incidentFace(a, normal);
  const kept: Vector3[] = [];
  for (const point of points) {
    const d = plane - point.dot(outward);
    if (d < -skin) continue;
    point.addScaledVector(outward, .5 * d);
    if (!kept.some(q => q.distanceToSquared(point) < 1e-12)) kept.push(point);
  }
  return kept.length ? kept : [hit.point];
}

// A unit impulse has the same linear effect at all points in this patch.
// Store its direction after applying mass and locks once per patch axis.
class Direction {
  readonly linearA = new Vector3();
  readonly linearB?: Vector3;
  readonly inverseMass: number;
  readonly velocityB?: Vector3;
  readonly rotationB?: Vector3;
  constructor(readonly a:Body, readonly b:Body|undefined, readonly axis:Vector3) {
    a.translate(this.linearA,axis,1);
    this.inverseMass = a.linearMass(axis);
    if (b) {
      this.velocityB = b.contactVelocity;
      this.rotationB = b.contactSpin;
      if (b.inverseMass) {
        this.linearB = new Vector3();
        b.translate(this.linearB,axis,-1);
        this.inverseMass += b.linearMass(axis);
      }
    }
  }
}

class Axis {
  private readonly spinA: Vector3;
  private readonly spinB?: Vector3;
  private readonly leverA: Vector3;
  private readonly leverB?: Vector3;
  readonly mass: number;
  impulse = 0;
  seed = 0;

  get axis() { return this.direction.axis; }

  constructor(private readonly direction: Direction, ra: Vector3, rb?: Vector3) {
    const {a,b,axis} = direction;
    this.leverA = ra.clone().cross(axis);
    this.spinA = a.inertia(this.leverA);
    let inv = direction.inverseMass + this.spinA.dot(this.leverA);
    if (b && rb) {
      this.leverB = rb.clone().cross(axis);
      if (b.inverseMass) {
        this.spinB = b.inertia(this.leverB);
        inv += this.spinB.dot(this.leverB);
      }
    }
    this.mass = inv > 1e-10 ? 1 / inv : 0;
  }

  speed() {
    const { a, velocityB, rotationB, axis } = this.direction;
    let v = a.velocity.dot(axis) + this.leverA.dot(a.spin);
    if (velocityB) v -= velocityB.dot(axis) + this.leverB!.dot(rotationB!);
    return v;
  }

  apply(total: number) {
    const delta = total - this.impulse;
    if (!delta) return;
    this.impulse = total;
    const { a, b, linearA, linearB } = this.direction;
    a.velocity.addScaledVector(linearA,delta);
    a.spin.addScaledVector(this.spinA, delta);
    if (linearB) {
      b!.velocity.addScaledVector(linearB,delta);
      b!.spin.addScaledVector(this.spinB!, -delta);
    }
  }
}

interface Point {
  position: Vector3;
  normal: Axis;
  u: Axis;
  v: Axis;
  bounce: number;
}

/** Persistent projected Gauss-Seidel impulses with a two-axis friction disk. */
export class ContactPatch {
  readonly anchor: AnchorPair;
  private readonly points: Point[];
  private readonly friction: number;

  constructor(a: Body, b: Body | undefined, positions: Vector3[], normal: Vector3, previous?: ContactPatch) {
    this.friction = Math.sqrt(a.friction * (b?.friction ?? a.friction));
    const u = new Vector3().crossVectors(normal, Math.abs(normal.x) < .8 ? xAxis : yAxis).normalize();
    const v = normal.clone().cross(u);
    const normalAxis = new Direction(a,b,normal), tangentU = new Direction(a,b,u), tangentV = new Direction(a,b,v);
    // The body pair is stable across passes. Reuse its temporary vectors
    // for positional correction and support checks, including on warm ticks.
    this.anchor = previous?.anchor ?? new AnchorPair(a,b,new Vector3(),b && new Vector3(),true);
    const {ra,rb} = this.anchor;
    this.points = positions.map(position => {
      ra.subVectors(position,a.center);
      if (b && rb) rb.subVectors(position,b.center);
      const n = new Axis(normalAxis,ra,rb);
      const closing = -n.speed();
      const bounce = closing > .75 ? closing * Math.max(a.bounce,b?.bounce ?? 0) : 0;
      return { position, normal: n, u: new Axis(tangentU,ra,rb), v: new Axis(tangentV,ra,rb), bounce };
    });
    // Match nearby contacts one-to-one. Never recycle a rebound impulse.
    if (!previous || normal.dot(previous.points[0].normal.axis) < .995) return;
    const available = previous.points.slice();
    for (const p of this.points) {
      let best = -1, distance = .04 ** 2;
      for (let i = 0; i < available.length; i++) {
        const d = p.position.distanceToSquared(available[i].position);
        if (d < distance) { distance = d; best = i; }
      }
      if (best < 0 || p.bounce) continue;
      const last = available.splice(best,1)[0];
      if (last.bounce) continue;
      p.normal.seed = last.normal.impulse;
      const tangent = ra.copy(last.u.axis).multiplyScalar(last.u.impulse).addScaledVector(last.v.axis,last.v.impulse);
      p.u.seed = tangent.dot(u);
      p.v.seed = tangent.dot(v);
    }
  }

  get impulse() { return this.points.reduce((s,p) => s + p.normal.impulse, 0); }
  get count() { return this.points.length; }

  // Seed all patches together after measuring their incoming velocities.
  warm() {
    // Leave a little headroom as weight shifts between stacked bodies.
    const decay = .95;
    for (const { normal, u, v } of this.points) {
      normal.apply(normal.seed * decay);
      u.apply(u.seed * decay);
      v.apply(v.seed * decay);
    }
  }

  solve() {
    for (const { normal, bounce } of this.points) {
      normal.apply(Math.max(0, normal.impulse + (bounce - normal.speed()) * normal.mass));
    }
    for (const { normal, u, v } of this.points) {
      const limit = normal.impulse * this.friction;
      const x = u.impulse - u.speed() * u.mass, y = v.impulse - v.speed() * v.mass;
      const magnitude = x * x + y * y;
      const ratio = magnitude > limit * limit ? limit / Math.sqrt(magnitude) : 1;
      u.apply(ratio * x);
      v.apply(ratio * y);
    }
  }
}

const xAxis = new Vector3(1,0,0), yAxis = new Vector3(0,1,0);
