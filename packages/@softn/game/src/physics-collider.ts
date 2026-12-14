import { Euler, Matrix3, Quaternion, Vector3 } from 'three';
import type { Vec3 } from './project';

/** Custom parts replace the visual bounds. Offsets are from the node origin,
 * expressed in local axes, in world units. Heights include both rounded caps. */
export type ColliderSettings = {
  offset?: Vec3;
  /** XYZ Euler angles relative to the body, in degrees. */
  rotation?: Vec3;
} & (
  | { shape: 'box'; size: Vec3 }
  | { shape: 'sphere'; radius: number }
  | { shape: 'capsule'; radius: number; height: number }
);

export const clamp = (x: number, size: number) => Math.max(-size, Math.min(size, x));
const rad = Math.PI / 180;

/** Equal material density for each part. Overlapping volumes count twice. */
function volume(c: ColliderSettings) {
  if (c.shape === 'box') return c.size[0] * c.size[1] * c.size[2];
  return Math.PI * c.radius ** 2 * (4 * c.radius / 3 + (c.shape === 'capsule' ? c.height - 2 * c.radius : 0));
}

/** Center of mass offset in local axes for a dynamic compound body. */
export function colliderCenter(parts: readonly ColliderSettings[]): Vec3 {
  const center = new Vector3();
  let total = 0;
  for (const part of parts) {
    const v = volume(part);
    total += v;
    if (part.offset) center.addScaledVector(new Vector3(...part.offset), v);
  }
  return center.divideScalar(total || 1).toArray();
}

export class Collider {
  readonly axes = [new Vector3(), new Vector3(), new Vector3()];
  /** Identity basis, including during an interpolated sweep. */
  unrotated = true;
  readonly extent = new Vector3();
  readonly half: Vector3;
  readonly radius: number;
  readonly capsule: number;
  readonly offset: Vector3;
  readonly worldOffset = new Vector3();
  readonly reach: number;
  readonly volume: number;
  private readonly rotation?: Quaternion;
  private readonly orientation = new Quaternion();
  private readonly origin = new Vector3();

  constructor(private readonly parent: Vector3, centroid: Vector3, part: ColliderSettings, readonly index?: number) {
    this.radius = part.shape === 'box' ? 0 : part.radius;
    this.capsule = part.shape === 'capsule' ? Math.max(0, part.height / 2 - part.radius) : 0;
    this.half = part.shape === 'box' ? new Vector3(...part.size).multiplyScalar(.5) :
      new Vector3(this.radius, this.capsule + this.radius, this.radius);
    this.volume = volume(part);
    this.offset = new Vector3(...(part.offset ?? [0,0,0])).sub(centroid);
    this.reach = this.offset.length() + (this.radius ? this.capsule : this.half.length());
    if (part.rotation) {
      const [x,y,z] = part.rotation;
      this.rotation = new Quaternion().setFromEuler(new Euler(x * rad, y * rad, z * rad));
    }
    this.orient(new Quaternion());
  }

  // Position correction moves the parent repeatedly during a solve.
  get center() { return this.origin.copy(this.parent).add(this.worldOffset); }

  orient(rotation: Quaternion, basis?: Vector3[]) {
    if (this.offset.x || this.offset.y || this.offset.z) this.worldOffset.copy(this.offset).applyQuaternion(rotation);
    const q = this.rotation ? this.orientation.copy(rotation).multiply(this.rotation) : rotation;
    this.unrotated = q.x === 0 && q.y === 0 && q.z === 0;
    if (basis && !this.rotation) {
      this.axes[0].copy(basis[0]);
      this.axes[1].copy(basis[1]);
      this.axes[2].copy(basis[2]);
    } else {
      this.axes[0].set(1,0,0).applyQuaternion(q);
      this.axes[1].set(0,1,0).applyQuaternion(q);
      this.axes[2].set(0,0,1).applyQuaternion(q);
    }
    if (this.capsule) {
      const { x, y, z } = this.axes[1];
      this.extent.set(Math.abs(x), Math.abs(y), Math.abs(z)).multiplyScalar(this.capsule).addScalar(this.radius);
    } else if (this.radius) this.extent.setScalar(this.radius);
    else this.extent.set(this.projection('x'), this.projection('y'), this.projection('z'));
  }

  private projection(axis: 'x' | 'y' | 'z') {
    return Math.abs(this.axes[0][axis]) * this.half.x + Math.abs(this.axes[1][axis]) * this.half.y +
      Math.abs(this.axes[2][axis]) * this.half.z;
  }

  span(n: Vector3) {
    if (this.radius) return this.radius + this.capsule * Math.abs(this.axes[1].dot(n));
    if (this.unrotated) return Math.abs(n.x) * this.half.x + Math.abs(n.y) * this.half.y + Math.abs(n.z) * this.half.z;
    return Math.abs(this.axes[0].dot(n)) * this.half.x +
      Math.abs(this.axes[1].dot(n)) * this.half.y + Math.abs(this.axes[2].dot(n)) * this.half.z;
  }

  // For a whole face touching the other object, place the impulse near the
  // center of the overlapping patch instead of picking an arbitrary corner.
  support(n: Vector3, reference: Vector3) {
    const point = this.center.clone();
    if (this.capsule) {
      const axis = this.axes[1], d = axis.dot(n);
      const t = Math.abs(d) < 1e-5 ? clamp(reference.clone().sub(this.center).dot(axis), this.capsule) : Math.sign(d) * this.capsule;
      return point.addScaledVector(axis, t).addScaledVector(n, this.radius);
    }
    if (this.radius) return point.addScaledVector(n, this.radius);
    const offset = reference.clone().sub(this.center);
    for (let i = 0; i < 3; i++) {
      const axis = this.axes[i], half = this.half.getComponent(i), d = n.dot(axis);
      point.addScaledVector(axis, Math.abs(d) < 0.02 ? clamp(offset.dot(axis), half) : Math.sign(d) * half);
    }
    return point;
  }


  /** Principal moments divided by mass, in the part's own axes. */
  moments() {
    const { x, y, z } = this.half;
    if (!this.radius) return new Vector3(y*y + z*z, x*x + z*z, x*x + y*y).divideScalar(3);
    const h = this.capsule, r = this.radius, fraction = h / (h + 2 * r / 3);
    const axial = (fraction * .5 + (1 - fraction) * .4) * r * r;
    const lateral = fraction * (.25 * r * r + h * h / 3) +
      (1 - fraction) * (.4 * r * r + h * h + .75 * h * r);
    return new Vector3(lateral, axial, lateral);
  }
}

/** Sum the rotated inertia tensors about the common center of mass using
 * the parallel axis theorem. Called before applying the body's rotation. */
export function compoundInertia(parts: Collider[], inverseMass: number) {
  const total = parts.reduce((sum, c) => sum + c.volume, 0);
  const tensor = new Matrix3().set(0,0,0, 0,0,0, 0,0,0);
  for (const part of parts) {
    const moments = part.moments(), d = part.offset;
    for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) {
      let element = (row === col ? d.lengthSq() : 0) - d.getComponent(row) * d.getComponent(col);
      part.axes.forEach((axis, i) => {
        element += moments.getComponent(i) * axis.getComponent(row) * axis.getComponent(col);
      });
      tensor.elements[col * 3 + row] += element * (part.volume / total);
    }
  }
  return tensor.invert().multiplyScalar(inverseMass);
}
