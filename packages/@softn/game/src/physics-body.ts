import { Matrix3, Mesh, Quaternion, Vector3, type Object3D } from 'three';
import type { GameNode } from './project';
import type { SpatialNode } from './physics-spatial';
import { Collider, clamp, colliderCenter, compoundInertia, type ColliderSettings } from './physics-collider';
export { clamp } from './physics-collider';

const identity = new Quaternion();

function damp(v: Vector3, rates: [number, number, number] | undefined, dt: number) {
  if (!rates) return;
  v.x *= Math.exp(-rates[0] * dt);
  v.y *= Math.exp(-rates[1] * dt);
  v.z *= Math.exp(-rates[2] * dt);
}

export class Body {
  spatialLeaf?: SpatialNode;
  spatialOrder=0;
  spatialRank=0;
  readonly axes = [new Vector3(), new Vector3(), new Vector3()];
  readonly parts: Collider[];
  readonly force = new Vector3();
  readonly torque = new Vector3();
  forcePoint?: Vector3;
  private readonly reach: number;
  private readonly tensor?: Matrix3;
  readonly center = new Vector3();
  readonly previous = new Vector3();
  readonly previousRotation = new Quaternion();
  // A scene quaternion notifies Three's Euler angles on every mutation.
  // Work in a plain quaternion during sub-iterations and publish once per tick.
  readonly rotation = new Quaternion();
  private shapeDirty = true;
  private readonly lever = new Vector3();
  readonly velocity = new Vector3();
  readonly spin = new Vector3();
  readonly surfaceVelocity?: Vector3;
  readonly surfaceSpin?: Vector3;
  readonly linearFactor = new Vector3(1,1,1);
  readonly angularFactor = new Vector3(1,1,1);
  private readonly localMoment?: Matrix3;
  private readonly constrainedInertia = new Matrix3();
  readonly extent = new Vector3();
  readonly offset = new Vector3();
  readonly inverseInertia = new Vector3();
  /** Symmetric inverse inertia in world coordinates, cached at each rotation.
   * Columns are multiplied many times while solving a single joint or patch. */
  readonly worldInverse = new Matrix3().multiplyScalar(0);
  readonly inverseMass: number;
  readonly kinematic: boolean;
  readonly friction: number;
  readonly bounce: number;
  readonly player: boolean;
  readonly sensor: boolean;
  readonly layerBit: number;
  readonly mask: number;
  readonly sweepThreshold: number;
  readonly boundRadius: number;
  /** Upper bound on how far a rotating box corner travels in this sweep. */
  sweepArc = 0;
  ignore?: string;
  activeJoints = 0;
  readonly ride = new Vector3();
  supportId?: string | null;
  get grounded() { return this.supportId !== undefined; }
  get moving() { return this.kinematic || this.inverseMass > 0; }
  get contactVelocity() { return this.surfaceVelocity ?? this.velocity; }
  get contactSpin() { return this.surfaceSpin ?? this.spin; }

  constructor(readonly node: GameNode, readonly object: Object3D) {
    const b = node.body;
    this.player = node.role === 'player';
    this.kinematic = b?.type === 'kinematic';
    this.inverseMass = (this.player || b?.type === 'dynamic') ? 1 / (b?.mass ?? 1) : 0;
    if (this.inverseMass) {
      if (b?.lockLinearAxes) this.linearFactor.fromArray(b.lockLinearAxes.map(locked => locked ? 0 : 1));
      if (b?.lockAngularAxes) this.angularFactor.fromArray(b.lockAngularAxes.map(locked => locked ? 0 : 1));
    } else if (!this.kinematic) {
      this.surfaceVelocity = new Vector3();
      this.surfaceSpin = new Vector3();
    }
    this.friction = b?.friction ?? 0.5;
    this.bounce = b?.restitution ?? 0;
    this.sensor = b?.sensor ?? false;
    this.layerBit = 1 << ((b?.layer ?? 1) - 1);
    this.mask = b?.mask ?? 255;
    if (!b?.joint?.collide) this.ignore = b?.joint?.target;
    if (b?.colliders) {
      // Kinematic bodies rotate around their scripted origin. Dynamic
      // compounds rotate around their common center of mass.
      if (this.inverseMass) this.offset.fromArray(colliderCenter(b.colliders));
      this.parts = b.colliders.map((part, index) => new Collider(this.center, this.offset, part, index));
    } else {
      const half = new Vector3(.5,.5,.5);
      if (node.model) {
        // Imported models can load asynchronously. Use bind-pose bounds.
        half.fromArray(node.model.size).multiplyScalar(.5);
        if (node.model.center) this.offset.fromArray(node.model.center);
      } else if (object instanceof Mesh) {
        const geometry = object.geometry;
        if (!geometry.boundingBox) geometry.computeBoundingBox();
        geometry.boundingBox.getSize(half).multiplyScalar(.5);
        geometry.boundingBox.getCenter(this.offset);
      }
      // Preserve the starter's walkable paths beneath tree canopies.
      if (!b && node.role === 'solid' && node.kind === 'maple') {
        half.x = half.z = 0.4;
        this.offset.set(0, this.offset.y, 0);
      }
      if (!b && this.player && node.kind === 'fox') half.x = half.z = 0.28;
      half.multiply(object.scale).clampScalar(0.005, 1000000);
      this.offset.multiply(object.scale);
      if (this.player) this.offset.set(0, this.offset.y, 0);
      const sphere = b?.shape ? b.shape === 'sphere' : node.kind === 'sphere';
      const { x, y, z } = half;
      const shape: ColliderSettings = b?.shape === 'capsule'
        ? { shape: 'capsule', height: y * 2, radius: b.capsuleRadius ?? Math.min(x,y,z) }
        : sphere ? { shape: 'sphere', radius: Math.max(x,y,z) }
          : { shape: 'box', size: half.multiplyScalar(2).toArray() };
      this.parts = [new Collider(this.center, new Vector3(), shape)];
    }
    this.reach = Math.max(...this.parts.map(p => p.reach));
    this.boundRadius = Math.max(...this.parts.map(p=>p.reach+p.radius));
    this.sweepThreshold = !this.moving || b?.continuous === false ? Infinity :
      Math.min(...this.parts.map(p => p.radius || Math.min(p.half.x, p.half.y, p.half.z))) ** 2;
    if (this.inverseMass && !b?.lockRotation && !this.player && this.angularFactor.lengthSq()) {
      if (b?.colliders) {
        this.tensor = compoundInertia(this.parts, this.inverseMass);
        const e = this.tensor.elements;
        this.inverseInertia.set(e[0], e[4], e[8]);
      } else this.inverseInertia.setScalar(this.inverseMass).divide(this.parts[0].moments());
      if (this.angularFactor.lengthSq() < 3) {
        const { x, y, z } = this.inverseInertia;
        this.localMoment = (this.tensor?.clone() ?? new Matrix3().set(x,0,0, 0,y,0, 0,0,z)).invert();
      }
    }
  }

  reset() {
    this.supportId = undefined;
    this.ride.set(0, 0, 0);
    this.velocity.set(0, 0, 0);
    this.spin.set(0, 0, 0);
    this.force.set(0, 0, 0);
    this.torque.set(0, 0, 0);
    this.forcePoint = undefined;
    if (this.moving && this.node.body?.velocity) this.velocity.fromArray(this.node.body.velocity).multiply(this.linearFactor);
    if ((this.inverseInertia.x || this.kinematic) && this.node.body?.angularVelocity) {
      this.spin.fromArray(this.node.body.angularVelocity).multiply(this.angularFactor);
    }
    this.surfaceVelocity?.fromArray(this.node.body?.surfaceVelocity ?? [0,0,0]);
    this.surfaceSpin?.fromArray(this.node.body?.surfaceAngularVelocity ?? [0,0,0]);
    this.readPose();
  }

  readPose() {
    this.center.copy(this.offset).applyQuaternion(this.player ? identity : this.object.quaternion).add(this.object.position);
    this.previous.copy(this.center);
    this.previousRotation.copy(this.object.quaternion);
    this.sweepArc = 0;
    if (!this.shapeDirty && this.rotation.equals(this.object.quaternion)) return;
    this.rotation.copy(this.object.quaternion);
    this.orient();
  }

  canContact(b: Body) {
    if (!this.inverseMass && !b.inverseMass && !((this.kinematic || b.kinematic) && (this.sensor || b.sensor))) return false;
    return (this.mask & b.layerBit) !== 0 && (b.mask & this.layerBit) !== 0 &&
      this.ignore !== b.node.id && b.ignore !== this.node.id &&
      (this.sensor || b.sensor || !((this.player && b.node.role === 'pickup') || (b.player && this.node.role === 'pickup')));
  }

  orient(rotation = this.rotation, deferShape = false) {
    const q = this.player ? identity : rotation;
    this.orientComponents(q.x,q.y,q.z,q.w,rotation,deferShape);
  }

  private orientComponents(x:number, y:number, z:number, w:number, rotation:Quaternion, deferShape:boolean) {
    const xx = 2*x*x, yy = 2*y*y, zz = 2*z*z;
    const xy = 2*x*y, xz = 2*x*z, yz = 2*y*z;
    const wx = 2*w*x, wy = 2*w*y, wz = 2*w*z;
    this.axes[0].set(1-yy-zz,xy+wz,xz-wy);
    this.axes[1].set(xy-wz,1-zz-xx,yz+wx);
    this.axes[2].set(xz+wy,yz-wx,1-xx-yy);
    if (this.localMoment) {
      // Restrict the world inertia tensor to free axes BEFORE inverting.
      // Zeroing angular velocity alone loses the correct response on a
      // rotated, asymmetric box or compound collider.
      const [x,y,z] = this.axes;
      const basis = new Matrix3().set(x.x,y.x,z.x, x.y,y.y,z.y, x.z,y.z,z.z);
      const moment = this.constrainedInertia.multiplyMatrices(basis, this.localMoment).multiply(basis.transpose());
      const free = this.angularFactor;
      for (let i = 0; i < 9; i++) {
        if (!free.getComponent(i % 3) || !free.getComponent(Math.floor(i / 3))) moment.elements[i] = i % 4 ? 0 : 1;
      }
      moment.invert();
      this.worldInverse.copy(moment);
      if (!free.x) this.worldInverse.elements[0] = 0;
      if (!free.y) this.worldInverse.elements[4] = 0;
      if (!free.z) this.worldInverse.elements[8] = 0;
    } else if (this.tensor) {
      const [u,v,t] = this.axes;
      const basis = this.constrainedInertia.set(u.x,v.x,t.x,u.y,v.y,t.y,u.z,v.z,t.z);
      this.worldInverse.multiplyMatrices(basis,this.tensor).multiply(basis.transpose());
    } else if (this.inverseInertia.x) {
      // Axisymmetric bodies (spheres, capsules, square prisms) need only
      // a scaled identity and a single outer product with the symmetry axis.
      const d = this.inverseInertia;
      const v = this.axes[1];
      let a: number, b: number, c: number, h: number, i: number, j: number;
      if (d.x===d.z) {
        const k = d.y-d.x;
        a = d.x + k*v.x*v.x; b = d.x + k*v.y*v.y; c = d.x + k*v.z*v.z;
        h = k*v.x*v.y; i = k*v.x*v.z; j = k*v.y*v.z;
      } else {
        const u = this.axes[0], t = this.axes[2];
        a = d.x*u.x*u.x + d.y*v.x*v.x + d.z*t.x*t.x;
        b = d.x*u.y*u.y + d.y*v.y*v.y + d.z*t.y*t.y;
        c = d.x*u.z*u.z + d.y*v.z*v.z + d.z*t.z*t.z;
        h = d.x*u.x*u.y + d.y*v.x*v.y + d.z*t.x*t.y;
        i = d.x*u.x*u.z + d.y*v.x*v.z + d.z*t.x*t.z;
        j = d.x*u.y*u.z + d.y*v.y*v.z + d.z*t.y*t.z;
      }
      this.worldInverse.set(a,h,i, h,b,j, i,j,c);
    }
    this.shapeDirty = true;
    if (!deferShape) this.refreshShape(rotation);
  }

  /** Joints operate on inertia and anchors only. Refresh collider extents
   * once between the joint iterations and each broad phase. */
  refreshShape(rotation = this.rotation) {
    if (!this.shapeDirty) return;
    this.shapeDirty = false;
    this.extent.set(0,0,0);
    for (const part of this.parts) {
      part.orient(this.player ? identity : rotation,this.axes);
      const e = part.extent, d = part.worldOffset;
      this.extent.x = Math.max(this.extent.x, Math.abs(d.x) + e.x);
      this.extent.y = Math.max(this.extent.y, Math.abs(d.y) + e.y);
      this.extent.z = Math.max(this.extent.z, Math.abs(d.z) + e.z);
    }
  }

  inertia(torque: Vector3, out = new Vector3()) {
    // The solver usually supplies a scratch vector, often torque itself.
    // Read once before writing so either case costs a single matrix product.
    const x = torque.x, y = torque.y, z = torque.z, e = this.worldInverse.elements;
    out.x = e[0]*x + e[3]*y + e[6]*z;
    out.y = e[1]*x + e[4]*y + e[7]*z;
    out.z = e[2]*x + e[5]*y + e[8]*z;
    return out;
  }

  /** Directional inverse mass for a unit vector in world space. */
  linearMass(axis: Vector3) {
    const f = this.linearFactor;
    return this.inverseMass * (f.x * axis.x ** 2 + f.y * axis.y ** 2 + f.z * axis.z ** 2);
  }

  translate(out: Vector3, j: Vector3, scale: number) {
    const f = this.linearFactor;
    scale *= this.inverseMass;
    out.x += f.x * j.x * scale;
    out.y += f.y * j.y * scale;
    out.z += f.z * j.z * scale;
  }

  impulse(j: Vector3, arm?: Vector3) {
    this.translate(this.velocity, j, 1);
    if (arm && this.inverseInertia.x) this.spin.add(this.inertia(this.lever.crossVectors(arm,j),this.lever));
  }

  turn(axis: Vector3, factor: number, deferShape = true) {
    const speed = axis.length();
    if (speed < 1e-9) return;
    const angle = clamp(speed * factor, 0.5) * .5, s = Math.sin(angle), inv = 1 / speed;
    // Premultiply and normalize in locals. Publish a single quaternion
    // change, passing the same components directly to the inertia update.
    const dx = axis.x*inv*s, dy = axis.y*inv*s, dz = axis.z*inv*s, dw = Math.cos(angle);
    const q = this.rotation, a = q.x, b = q.y, c = q.z, d = q.w;
    let x = dx*d + dw*a + dy*c - dz*b;
    let y = dy*d + dw*b + dz*a - dx*c;
    let z = dz*d + dw*c + dx*b - dy*a;
    let w = dw*d - dx*a - dy*b - dz*c;
    const length = Math.sqrt(x*x + y*y + z*z + w*w);
    if (length === 0) {
      x = y = z = 0; w = 1;
    } else {
      const scale = 1/length;
      x *= scale; y *= scale; z *= scale; w *= scale;
    }
    q.set(x,y,z,w);
    if (this.player) this.orient(q,deferShape);
    else this.orientComponents(x,y,z,w,q,deferShape);
  }

  correct(axis: Vector3, scale: number, arm: Vector3, torque?: Vector3) {
    this.translate(this.center, axis, scale);
    if (this.inverseInertia.x) {
      const t = this.lever.crossVectors(arm,axis);
      if (torque) t.add(torque);
      this.turn(this.inertia(t,t), scale);
    }
  }

  advance(dt: number) {
    this.center.addScaledVector(this.velocity, dt);
    if (this.spin.lengthSq() > 1e-8) {
      this.turn(this.spin, dt, false);
      if (this.reach && this.sweepThreshold < Infinity) {
        this.sweepArc = this.reach * Math.min(.5, this.spin.length() * dt);
      }
    }
  }

  integrate(dt: number) {
    if (this.kinematic) {
      this.velocity.clampLength(0, 150);
      this.advance(dt);
      return;
    }
    this.velocity.multiply(this.linearFactor).clampLength(0, 150).multiplyScalar(Math.exp(-(this.node.body?.linearDamping ?? 0) * dt));
    damp(this.velocity, this.node.body?.linearDampingAxes, dt);
    this.advance(dt);
    this.spin.clampLength(0, 60).multiplyScalar(Math.exp(-(this.node.body?.angularDamping ?? 0.25) * dt));
    damp(this.spin, this.node.body?.angularDampingAxes, dt);
    this.supportId = undefined;
  }

  writePose() {
    if (!this.object.quaternion.equals(this.rotation)) this.object.quaternion.copy(this.rotation);
    this.object.position.copy(this.offset).applyQuaternion(this.player ? identity : this.rotation).negate().add(this.center);
  }
}

/** Two contact points on bodies (or a point fixed to the world). Arms are
 * measured in world axes from the respective centers of mass. */
export class AnchorPair {
  private readonly velocity = new Vector3();
  private readonly scratch = new Vector3();
  reaction?: Vector3;
  torque?: Vector3;
  constructor(readonly a: Body, readonly b: Body | undefined, readonly ra: Vector3, readonly rb?: Vector3,
    private readonly contact = false) {}

  relativeVelocity() {
    const { a, b, ra, rb } = this;
    const v = this.velocity.crossVectors(a.spin,ra).add(a.velocity);
    if (b && rb) v.sub(this.scratch.crossVectors(this.contact ? b.contactSpin : b.spin,rb))
      .sub(this.contact ? b.contactVelocity : b.velocity);
    return v;
  }

  inverseMass(axis: Vector3) {
    const { a, b, ra, rb } = this;
    let k = this.project(a,ra,axis);
    if (b?.inverseMass && rb) k += this.project(b,rb,axis);
    return k;
  }

  private project(body: Body, arm: Vector3, axis: Vector3) {
    // The tangent may be this.velocity. Use only the impulse scratch
    // vector to project the angular mass and preserve the caller's axis.
    const t = this.scratch.crossVectors(arm,axis);
    const x = t.x, y = t.y, z = t.z;
    body.inertia(t,t);
    return body.linearMass(axis) + (x*t.x + y*t.y + z*t.z);
  }

  push(axis: Vector3, magnitude: number) {
    const j = this.scratch.set(axis.x*magnitude,axis.y*magnitude,axis.z*magnitude);
    this.reaction?.add(j);
    this.a.impulse(j, this.ra);
    if (this.b?.inverseMass) this.b.impulse(j.negate(), this.rb);
  }
}
