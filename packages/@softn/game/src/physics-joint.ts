import { Matrix3, Quaternion, Vector3 } from 'three';
import { AnchorPair, clamp, type Body } from './physics-body';
import type { JointSettings } from './physics';

// Only numeric operations run inside a constraint. Separate pivot and drive
// workspaces keep their responses live simultaneously without per-pass garbage.
class Workspace {
  readonly x = new Vector3();
  readonly y = new Vector3();
  readonly z = new Vector3();
  readonly v = new Vector3();
  readonly w = new Vector3();
  readonly mass = new Matrix3();
}
const pivotWork = new Workspace(), driveWork = new Workspace();
const ex = new Vector3(1,0,0), ey = new Vector3(0,1,0), ez = new Vector3(0,0,1);

function inverseResponse(response: (axis: Vector3,out:Vector3) => Vector3, work = driveWork) {
  const x = response(ex,work.x);
  const y = response(ey,work.y);
  const z = response(ez,work.z);
  return inverseSymmetric(work.mass,x.x,y.y,z.z,x.y,x.z,y.z);
}

// A constraint response is symmetric. Compute its cofactors once and use
// the same values for both the rank test and the scaled adjugate.
function inverseSymmetric(matrix:Matrix3,a:number,b:number,c:number,h:number,i:number,j:number) {
  const trace = a+b+c;
  if (trace <= 1e-12) return matrix.set(0,0,0,0,0,0,0,0,0);
  const aa=b*c-j*j, ab=i*j-h*c, ac=h*j-b*i;
  const bb=a*c-i*i, bc=h*i-a*j, cc=a*b-h*h;
  const det = a*aa+h*ab+i*ac;
  if (det > 1e-12*trace*trace*trace) {
    const inv = 1/det;
    return matrix.set(aa*inv,ab*inv,ac*inv, ab*inv,bb*inv,bc*inv, ac*inv,bc*inv,cc*inv);
  }
  matrix.set(a,h,i, h,b,j, i,j,c);
  // A locked axis can make the positive-semidefinite response singular.
  // Invert only the available directions using the two nonzero eigenvalues'
  // sum and product, or their rank-one limit.
  const product = aa+bb+cc;
  if (product < 1e-10 * trace ** 2) return matrix.multiplyScalar(1 / (trace * trace));
  const squared = matrix.clone().multiply(matrix);
  for (let i = 0; i < 9; i++) {
    const entry = matrix.elements[i];
    const projected = (trace * entry - squared.elements[i]) / product;
    matrix.elements[i] = (trace * projected - entry) / product;
  }
  return matrix;
}

// K = inverse linear mass + cross(r) * inverse inertia * cross(r)^T.
// Accumulate its six independent terms for each end of the joint.
function anchorResponse(body: Body, arm: Vector3, out: number[]) {
  const t = body.worldInverse.elements;
  const x = arm.x, y = arm.y, z = arm.z;
  const xx=x*x, yy=y*y, zz=z*z, xy=x*y, xz=x*z, yz=y*z;
  const m=body.inverseMass, f=body.linearFactor;
  out[0] += m*f.x + zz*t[4] + yy*t[8] - 2*yz*t[5];
  out[1] += m*f.y + zz*t[0] + xx*t[8] - 2*xz*t[2];
  out[2] += m*f.z + yy*t[0] + xx*t[4] - 2*xy*t[1];
  out[3] += xz*t[5]+yz*t[2]-zz*t[1]-xy*t[8];
  out[4] += yz*t[1]+xy*t[5]-xz*t[4]-yy*t[2];
  out[5] += xz*t[1]+xy*t[2]-yz*t[0]-xx*t[5];
}

// A pivot removes translation at a point while leaving all rotations free.
// Solve the three coupled directions together. This also works for a pivot
// far from the center (e.g. a pendulum suspended from one end).
function pivot(pair: AnchorPair, error: Vector3) {
  const { a, b, ra, rb } = pair;
  const k = pivotWork.mass.elements;
  k[0]=k[1]=k[2]=k[3]=k[4]=k[5]=0;
  anchorResponse(a,ra,k);
  if (b?.inverseMass && rb) anchorResponse(b,rb,k);
  const mass = inverseSymmetric(pivotWork.mass,k[0],k[1],k[2],k[3],k[4],k[5]);
  pair.push(pair.relativeVelocity().applyMatrix3(mass), -1);
  const correction = error.applyMatrix3(mass);
  a.correct(correction, -0.9, ra);
  if (b?.inverseMass && rb) b.correct(correction, 0.9, rb);
  return mass;
}

// Probe the hinge with unit torques along X, Y and Z. The spin due to
// each probe is already a column of the inverse inertia. Solve the pivot
// reaction first, then keep just the lower triangle of the angular response.
function hingeMass(pair: AnchorPair, pivotMass: Matrix3) {
  const { a, b, ra, rb } = pair;
  const u = a.worldInverse.elements, v = b?.inverseMass && rb ? b.worldInverse.elements : undefined;
  const p = pivotMass.elements, k = driveWork.mass.elements;
  for (let col = 0; col < 9; col += 3) {
    let x = u[col+1]*ra.z - u[col+2]*ra.y;
    let y = u[col+2]*ra.x - u[col]*ra.z;
    let z = u[col]*ra.y - u[col+1]*ra.x;
    if (v && rb) {
      x += v[col+1]*rb.z - v[col+2]*rb.y;
      y += v[col+2]*rb.x - v[col]*rb.z;
      z += v[col]*rb.y - v[col+1]*rb.x;
    }
    const jx = -(p[0]*x + p[3]*y + p[6]*z);
    const jy = -(p[1]*x + p[4]*y + p[7]*z);
    const jz = -(p[2]*x + p[5]*y + p[8]*z);
    const tx = col===0 ? 1 : 0, ty = col===3 ? 1 : 0, tz = col===6 ? 1 : 0;
    x = ra.y*jz - ra.z*jy + tx;
    y = ra.z*jx - ra.x*jz + ty;
    z = ra.x*jy - ra.y*jx + tz;
    if (!col) k[0] = u[0]*x + u[3]*y + u[6]*z;
    if (col < 6) k[col+1] = u[1]*x + u[4]*y + u[7]*z;
    k[col+2] = u[2]*x + u[5]*y + u[8]*z;
    if (v && rb) {
      x = rb.y*jz - rb.z*jy + tx;
      y = rb.z*jx - rb.x*jz + ty;
      z = rb.x*jy - rb.y*jx + tz;
      if (!col) k[0] += v[0]*x + v[3]*y + v[6]*z;
      if (col < 6) k[col+1] += v[1]*x + v[4]*y + v[7]*z;
      k[col+2] += v[2]*x + v[5]*y + v[8]*z;
    }
  }
  return inverseSymmetric(driveWork.mass,k[0],k[4],k[8],k[1],k[2],k[5]);
}

const rad = Math.PI / 180;

/** Limit motor effort across all iterations, independently of the hard stops. */
class Drive {
  speed?: number;
  effort = 0;
  impulse = 0;
  protected previous = 0;

  constructor(protected readonly settings: JointSettings) { this.reset(); }

  reset() {
    this.previous = this.impulse = 0;
    this.speed = this.settings.motorSpeed;
    this.effort = this.settings.type === 'slider' ? this.settings.maxForce ?? 100 : this.settings.maxTorque ?? 20;
  }

  protected adjust(stop: number, mass: number, dt: number, lower: boolean, upper: boolean) {
    let drive = 0;
    if (this.speed !== undefined) {
      const next = clamp(this.impulse + stop + mass * this.speed, this.effort * dt);
      drive = next - this.impulse;
      this.impulse = next;
    }
    if (lower) drive = Math.max(drive, stop);
    if (upper) drive = Math.min(drive, stop);
    return (drive - stop) / mass;
  }
}

/** Lock the two rotations perpendicular to a pivot's axle. Store the axle
 * and a reference spoke in both rest frames so a moving target carries them. */
class Hinge extends Drive {
  private readonly axis: Vector3;
  private readonly spoke: Vector3;
  private readonly targetAxis: Vector3;
  private readonly targetSpoke: Vector3;
  private readonly worldAxis = new Vector3();
  private readonly from = new Vector3();
  private readonly to = new Vector3();
  constructor(settings: JointSettings, private readonly a: Body, private readonly b?: Body) {
    super(settings);
    this.axis = new Vector3(...(settings.axis ?? [0, 1, 0])).normalize();
    this.spoke = (Math.abs(this.axis.x) < .9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0))
      .cross(this.axis).normalize();
    const rest = a.rotation.clone();
    if (b) rest.premultiply(b.rotation.clone().invert());
    this.targetAxis = this.axis.clone().applyQuaternion(rest);
    this.targetSpoke = this.spoke.clone().applyQuaternion(rest);
  }

  private world(local: Vector3, out: Vector3) {
    out.copy(local);
    return this.b ? out.applyQuaternion(this.b.rotation) : out;
  }

  degrees(axis?:Vector3) {
    if (!axis) {
      this.a.readPose();
      this.b?.readPose();
      axis = this.world(this.targetAxis,this.worldAxis);
    }
    const from = this.world(this.targetSpoke,this.from);
    const to = this.to.copy(this.spoke).applyQuaternion(this.a.rotation);
    const cosine = from.dot(to);
    return Math.atan2(axis.dot(from.cross(to)), cosine) / rad;
  }

  solve(pair: AnchorPair, pivotMass: Matrix3, dt: number) {
    const { a, b, ra, rb } = pair;
    if (!a.inverseInertia.x && !b?.inverseInertia.x) return;
    // A torque about an off-center hinge needs a simultaneous linear impulse
    // at the pivot to keep the anchor points together.
    const {v,w} = driveWork;
    function reaction(t: Vector3) {
      a.inertia(t,v).cross(ra);
      if (b?.inverseMass && rb) v.add(b.inertia(t,w).cross(rb));
      return v.applyMatrix3(pivotMass).negate();
    }
    const mass = hingeMass(pair,pivotMass);
    const axis = this.world(this.targetAxis,this.worldAxis);
    const axial = driveWork.x.copy(axis).applyMatrix3(mass);
    const moment = axis.dot(axial);
    const limits = this.settings.limits;
    let angle = limits ? this.degrees(axis) : 0;
    // Keep the same stop when a fast step crosses the ±180° branch cut.
    if (angle - this.previous > 180) angle -= 360;
    if (angle - this.previous < -180) angle += 360;
    const atMin = limits && angle <= limits[0];
    const atMax = limits && angle >= limits[1];
    this.previous = atMin ? limits[0] : atMax ? limits[1] : angle;

    const t = driveWork.y.copy(a.spin).negate();
    if (b) t.add(b.spin);
    t.applyMatrix3(mass);
    const stop = t.dot(axis);
    if (moment > 1e-10) t.addScaledVector(axial, this.adjust(stop, moment, dt, !!atMin, !!atMax));
    pair.push(reaction(t), 1);
    pair.torque?.add(t);
    a.spin.add(a.inertia(t,w));
    if (b?.inverseMass) b.spin.sub(b.inertia(t,w));

    const actual = driveWork.z.copy(this.axis).applyQuaternion(a.rotation);
    const cosine = actual.dot(axis);
    const turn = actual.cross(axis);
    const sine = turn.length();
    if (sine < 1e-10 && cosine > 0 && this.previous === angle) return;
    if (sine < 1e-10) this.world(this.targetSpoke,turn);
    turn.setLength(Math.atan2(sine, cosine)).applyMatrix3(mass);
    // The free degree of freedom has zero axial torque until a stop engages.
    if (moment > 1e-10) turn.addScaledVector(axial, atMin || atMax ? (this.previous - angle) * rad : -turn.dot(axis) / moment);
    const correction = reaction(turn);
    a.correct(correction, 1, ra, turn);
    if (b?.inverseMass && rb) b.correct(correction, -1, rb, turn);
  }
}

/** A prismatic joint locks relative rotation and allows motion on one rail.
 * The rail is fixed to the target, including when that body turns. */
class Slider extends Drive {
  private readonly rest: Quaternion;
  private readonly direction: Vector3;

  constructor(settings: JointSettings, a: Body, private readonly b?: Body) {
    super(settings);
    this.rest = a.rotation.clone();
    if (b) this.rest.premultiply(b.rotation.clone().invert());
    this.direction = new Vector3(...(settings.axis ?? [0, 1, 0])).normalize().applyQuaternion(this.rest);
  }

  axis() {
    return this.b ? this.direction.clone().applyQuaternion(this.b.rotation) : this.direction;
  }

  solve(pair: AnchorPair, delta: Vector3, dt: number) {
    const { a, b, ra, rb } = pair;
    const axis = this.axis(), distance = axis.dot(delta);
    // Measure velocity at the carriage on the rail rather than at the origin.
    rb?.addScaledVector(axis, distance);
    const angularMass = inverseResponse(t => {
      const v = a.inertia(t);
      if (b?.inverseMass) v.add(b.inertia(t));
      return v;
    },pivotWork);
    function applyTorque(t: Vector3) {
      pair.torque?.add(t);
      a.spin.add(a.inertia(t));
      if (b?.inverseMass) b.spin.sub(b.inertia(t));
    }
    const relative = a.spin.clone().negate();
    if (b) relative.add(b.spin);
    applyTorque(relative.applyMatrix3(angularMass));

    // A transverse impulse must leave the relative angular velocity unchanged.
    function reaction(j: Vector3) {
      const v = a.inertia(ra.clone().cross(j));
      if (b?.inverseMass && rb) v.add(b.inertia(rb.clone().cross(j)));
      return v.applyMatrix3(angularMass).negate();
    }
    const mass = inverseResponse(j => {
      const t = reaction(j);
      const v = a.inertia(ra.clone().cross(j).add(t)).cross(ra);
      if (b?.inverseMass && rb) v.add(b.inertia(rb.clone().cross(j).add(t)).cross(rb));
      a.translate(v, j, 1);
      b?.translate(v, j, 1);
      return v;
    });
    const axial = axis.clone().applyMatrix3(mass);
    const moment = axial.dot(axis);
    const [min, max] = this.settings.limits ?? [-Infinity, Infinity];
    const j = pair.relativeVelocity().negate().applyMatrix3(mass);
    if (moment > 1e-10) j.addScaledVector(axial, this.adjust(j.dot(axis), moment, dt, distance <= min, distance >= max));
    pair.push(j, 1);
    applyTorque(reaction(j));

    const shift = delta.negate().applyMatrix3(mass);
    if (moment > 1e-10) shift.addScaledVector(axial, distance < min ? min : distance > max ? max : -shift.dot(axis) / moment);
    const torque = reaction(shift);
    a.correct(shift, .95, ra, torque);
    if (b?.inverseMass && rb) b.correct(shift, -.95, rb, torque);
    const q = this.rest.clone();
    if (b) q.premultiply(b.rotation);
    q.multiply(a.rotation.clone().invert());
    const turn = new Vector3(q.x, q.y, q.z);
    const angle = 2 * Math.atan2(turn.length(), Math.abs(q.w));
    if (angle > 1e-9) {
      turn.setLength(q.w < 0 ? -angle : angle).applyMatrix3(angularMass);
      a.turn(a.inertia(turn), 1);
      if (b?.inverseMass) b.turn(b.inertia(turn), -1);
    }
  }
}

/** A ball socket with independent swing cone and twist stops. The neutral
 * frame follows the target. A stop cancels only outward angular speed. */
class Cone {
  private readonly axis: Vector3;
  private readonly rest: Quaternion;
  private readonly neutral = new Quaternion();
  private readonly wanted = new Vector3();
  private readonly actual = new Vector3();
  private readonly swingCos: number;

  constructor(private readonly settings: JointSettings, a: Body, b?: Body) {
    this.axis = new Vector3(...(settings.axis ?? [0, 1, 0])).normalize();
    this.swingCos = Math.cos((settings.swingLimit ?? 45)*rad);
    this.rest = a.rotation.clone();
    if (b) this.rest.premultiply(b.rotation.clone().invert());
  }

  solve(pair: AnchorPair, pivotMass: Matrix3) {
    const { a, b, ra, rb } = pair;
    function stop(axis: Vector3, error: number) {
      // Keep the direct spins live until the impulse is applied. A cone
      // and a hinge never share a solve, so these work vectors are free.
      const { x, y, z: reaction, v: response, w } = driveWork;
      const i = a.inertia(axis,x), j = b?.inertia(axis,y);
      // A stop at an off-center socket needs a reaction at the anchor,
      // or the torque tears the pivot apart until the next solver pass.
      reaction.crossVectors(i,ra);
      if (j && rb) reaction.add(w.crossVectors(j,rb));
      reaction.applyMatrix3(pivotMass).negate();
      a.inertia(response.crossVectors(ra,reaction).add(axis),response);
      if (b?.inverseMass && rb) response.add(b.inertia(w.crossVectors(rb,reaction).add(axis),w));
      const k = response.dot(axis);
      if (k < 1e-10) return;
      const speed = a.spin.dot(axis) - (b?.spin.dot(axis) ?? 0);
      if (speed > 0) {
        const impulse = -speed / k;
        pair.push(reaction,impulse);
        a.spin.addScaledVector(i, impulse);
        if (b && j) b.spin.addScaledVector(j, -impulse);
        pair.torque?.addScaledVector(axis, impulse);
      }
      a.correct(reaction, -.65 * error / k, ra, axis);
      if (b?.inverseMass && rb) b.correct(reaction, .65 * error / k, rb, axis);
    }

    const neutral = this.neutral.copy(this.rest);
    if (b) neutral.premultiply(b.rotation);
    const wanted = this.wanted.copy(this.axis).applyQuaternion(neutral);
    const actual = this.actual.copy(this.axis).applyQuaternion(a.rotation);
    if (wanted.dot(actual) < this.swingCos) {
      const swing = wanted.angleTo(actual);
      const limit = (this.settings.swingLimit ?? 45) * rad;
      const axis = actual.crossVectors(wanted,actual);
      if (axis.lengthSq() < 1e-16) {
        axis.set(0,1,0);
        if (Math.abs(wanted.y) > .9) axis.set(1,0,0);
        axis.cross(wanted);
      }
      stop(axis.normalize(), swing - limit);
    }
    if (!this.settings.limits) return;
    const [min, max] = this.settings.limits;
    const relative = neutral.invert().multiply(a.rotation);
    const along = this.axis.x*relative.x + this.axis.y*relative.y + this.axis.z*relative.z;
    const twist = 2 * Math.atan2(relative.w < 0 ? -along : along, Math.abs(relative.w));
    if (twist > max * rad) stop(actual.copy(this.axis).applyQuaternion(a.rotation), twist - max * rad);
    else if (twist < min * rad) stop(actual.copy(this.axis).applyQuaternion(a.rotation).negate(), min * rad - twist);
  }
}

/** Save only breakable links so that an overload leaves the two bodies
 * moving freely instead of stopping them just before detachment. */
function checkpoint(body: Body) {
  const center = body.center.clone(), rotation = body.rotation.clone();
  const velocity = body.velocity.clone(), spin = body.spin.clone();
  return () => {
    body.center.copy(center);
    body.rotation.copy(rotation);
    body.velocity.copy(velocity);
    body.spin.copy(spin);
    body.orient();
  };
}

export class Joint {
  private readonly pair: AnchorPair;
  private readonly delta = new Vector3();
  private readonly local = new Vector3();
  private readonly target = new Vector3();
  private readonly length: number;
  readonly hinge?: Hinge;
  private readonly slider?: Slider;
  private readonly cone?: Cone;
  private readonly linear = new Vector3();
  private readonly angular = new Vector3();
  private rate = 0;
  broken = true;
  get drive() { return this.hinge ?? this.slider; }

  constructor(readonly settings: JointSettings, private readonly a: Body, private readonly b?: Body) {
    this.pair = new AnchorPair(a,b,new Vector3(),b ? new Vector3() : undefined);
    if (settings.anchor) this.local.fromArray(settings.anchor);
    if (settings.targetAnchor) this.target.fromArray(settings.targetAnchor);
    else if (settings.type === 'slider' && !b) {
      this.target.copy(this.local).applyQuaternion(a.rotation).add(a.center);
    }
    this.length = settings.length ?? this.measure().delta.length();
    if (settings.type === 'hinge') this.hinge = new Hinge(settings, a, b);
    if (settings.type === 'slider') this.slider = new Slider(settings, a, b);
    if (settings.type === 'cone') this.cone = new Cone(settings, a, b);
    this.reset();
  }

  reset() {
    if (this.broken) {
      this.a.activeJoints++;
      if (this.b) this.b.activeJoints++;
    }
    this.broken = false;
    this.a.ignore = this.settings.collide ? undefined : this.settings.target;
    this.drive?.reset();
    this.linear.setScalar(0);
    this.angular.setScalar(0);
  }

  beginStep(dt: number) {
    if (this.broken) return;
    if (this.drive) this.drive.impulse = 0;
    this.rate = 1 / dt;
    this.linear.setScalar(0);
    this.angular.setScalar(0);
  }

  state() {
    return { broken: this.broken, force: this.linear.length() * this.rate, torque: this.angular.length() * this.rate };
  }

  release() {
    if (this.broken) return false;
    this.broken = true;
    this.a.ignore = undefined;
    this.a.activeJoints--;
    if (this.b) this.b.activeJoints--;
    return true;
  }

  sliderPosition() {
    if (!this.slider) return;
    this.a.readPose();
    this.b?.readPose();
    return this.measure().delta.dot(this.slider.axis());
  }

  private measure() {
    const { a, b } = this;
    const {ra,rb} = this.pair;
    ra.copy(this.local).applyQuaternion(a.rotation);
    if (rb && b) rb.copy(this.target).applyQuaternion(b.rotation);
    const delta = this.delta.copy(a.center).add(ra);
    if (b && rb) delta.sub(b.center).sub(rb);
    else delta.sub(this.target);
    return this;
  }

  solve(dt: number) {
    if (this.broken || !this.a.object.visible || (this.b && !this.b.object.visible)) return;
    const { pair, delta } = this.measure();
    pair.reaction = this.linear;
    pair.torque = this.angular;
    const { breakForce, breakTorque } = this.settings;
    if (breakForce === undefined && breakTorque === undefined) return this.constrain(pair, delta, dt);
    const restoreA = checkpoint(this.a), restoreB = this.b?.inverseMass ? checkpoint(this.b) : undefined;
    this.constrain(pair, delta, dt);
    if ((breakForce !== undefined && this.linear.lengthSq() >= (breakForce * dt) ** 2) ||
        (breakTorque !== undefined && this.angular.lengthSq() >= (breakTorque * dt) ** 2)) {
      restoreA();
      restoreB?.();
      this.release();
    }
  }

  private constrain(pair: AnchorPair, delta: Vector3, dt: number) {
    const { type, stiffness = 40, damping = 5 } = this.settings;
    if (this.slider) return this.slider.solve(pair, delta, dt);
    if (this.hinge || this.cone || type === 'pivot' || (this.length === 0 && type !== 'spring')) {
      const mass = pivot(pair, delta);
      this.hinge?.solve(pair, mass, dt);
      this.cone?.solve(pair,mass);
      return;
    }
    const distance = delta.length();
    const error = distance - this.length;
    if (type === 'rope' && error < 0) return;
    const axis = distance > 1e-9 ? delta.divideScalar(distance) : new Vector3(1, 0, 0);
    const speed = pair.relativeVelocity().dot(axis);
    const k = pair.inverseMass(axis);
    if (k <= 1e-10) return;
    if (type === 'spring') {
      // Implicit spring/damper impulse, applied once per fixed tick. Using
      // end-of-step velocity avoids instability with light bodies and stiff springs.
      const drag = damping + dt * stiffness;
      pair.push(axis, -dt * (stiffness * error + drag * speed) / (1 + dt * k * drag));
      return;
    }
    // A taut rope can only pull. A distance joint also resists compression.
    if (type === 'distance' || speed > 0) pair.push(axis, -speed / k);
    const shift = 0.9 * error / k;
    pair.a.correct(axis, -shift, pair.ra);
    if (pair.b?.inverseMass && pair.rb) pair.b.correct(axis, shift, pair.rb);
  }
}
