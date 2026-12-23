import { Quaternion, Vector3, type Object3D } from 'three';
import { AnchorPair, clamp, type Body } from './physics-body';
import type { PhysicsRayHit } from './physics-query';
import type { GameNode, Vec3 } from './project';

export interface VehicleWheel {
  /** Mount point in chassis axes from the center of mass. Local -Z is forward. */
  mount: Vec3;
  radius: number;
  /** Fully extended suspension length from mount to axle. */
  travel: number;
  drive?: boolean;
  steer?: boolean;
  /** Multiplies the vehicle's grip, 1 by default. Less at the back lets the tail slide. */
  grip?: number;
  /** An optional scenery node. Its initial rotation aligns its mesh to the X axle. */
  visual?: string;
}

export interface VehicleSettings {
  wheels: VehicleWheel[];
  /** Spring and damper rates per wheel in N/m and N·s/m. */
  stiffness?: number;
  damping?: number;
  /** Total drive/brake force in newtons. */
  engineForce?: number;
  brakeForce?: number;
  /** Forward speed at which the motor stops adding power. */
  maxSpeed?: number;
  /** Tire friction multiplier. */
  grip?: number;
  /** Maximum steering angle in degrees and rate in degrees/s. */
  steeringAngle?: number;
  steeringRate?: number;
}

export interface VehicleWheelState {
  position: Vec3;
  /** Axle frame in world space, XYZW. Includes steering and roll. */
  rotation: [number, number, number, number];
  /** Compression as a fraction of suspension travel. */
  compression: number;
  /** Normal force in newtons. */
  load: number;
  /** Contacted body or terrain, null for floor, undefined in air. */
  support?: string | null;
}

export interface VehicleState {
  speed: number;
  steering: number;
  wheels: VehicleWheelState[];
}

const bounded = (n: number, min: number, max: number) => Number.isFinite(n) && n >= min && n <= max;

export function validateVehicle(v: VehicleSettings) {
  if (!v || !Array.isArray(v.wheels) || v.wheels.length < 1 || v.wheels.length > 8 ||
      Array.from(v.wheels).some(w => !w || !Array.isArray(w.mount) || w.mount.length !== 3 ||
        !Array.from(w.mount).every(x => bounded(x,-1000,1000)) ||
        !bounded(w.radius,.01,100) || !bounded(w.travel,.01,100) ||
        (w.drive !== undefined && typeof w.drive !== 'boolean') ||
        (w.steer !== undefined && typeof w.steer !== 'boolean') ||
        (w.grip !== undefined && !bounded(w.grip,0,10)) ||
        (w.visual !== undefined && (typeof w.visual !== 'string' || !/^[\w-]{1,80}$/.test(w.visual)))) ||
      [v.stiffness,v.damping,v.engineForce,v.brakeForce].some(n => n !== undefined && !bounded(n,0,1e7)) ||
      (v.grip !== undefined && !bounded(v.grip,0,10)) ||
      (v.maxSpeed !== undefined && !bounded(v.maxSpeed,.1,150)) ||
      (v.steeringAngle !== undefined && !bounded(v.steeringAngle,0,85)) ||
      (v.steeringRate !== undefined && !bounded(v.steeringRate,0,1000))) {
    throw new Error('Check the suspension, drive and wheel settings. Use one to eight wheels.');
  }
}

export function validateWheelLinks(nodes: readonly GameNode[]) {
  const used = new Set<string>();
  for (const n of nodes) {
    const settings = n.body?.vehicle;
    if (!settings) continue;
    if (n.role === 'player' || n.body?.sensor) throw new Error('The vehicle chassis needs a solid, non-player body.');
    for (const { visual } of settings.wheels) {
      if (!visual) continue;
      const wheel = nodes.find(item => item.id === visual);
      if (!wheel || wheel.body || wheel.terrain || wheel.role !== 'scenery' || used.has(visual)) {
        throw new Error('Each wheel visual needs its own scenery object without a physics body.');
      }
      used.add(visual);
    }
  }
}

/** Four driven wheels, front steering. Sizes are world units in chassis axes. */
export function createVehicleSettings(size: Vec3 = [1.8,.6,3], mass = 1): VehicleSettings {
  const [x,y,z] = size;
  const radius = Math.max(.05, Math.min(x * .2, z * .155));
  const stiffness = Math.min(1e7, mass * 12 / radius);
  const wheels: VehicleWheel[] = [];
  for (const end of [-1,1]) for (const side of [-1,1]) {
    wheels.push({ mount: [side * x * .48, -y * .2, end * z * .35], radius, travel: radius,
      steer: end < 0, drive: true });
  }
  return { wheels, stiffness, damping: .85 * Math.sqrt(stiffness * mass), engineForce: 9 * mass,
    brakeForce: 16 * mass, maxSpeed: 20, grip: 1.3, steeringAngle: 30, steeringRate: 110 };
}

const up = new Vector3(0,1,0), axle = new Vector3(1,0,0);
const radians = Math.PI / 180;
type Cast = (origin: Vector3, direction: Vector3, distance: number, source: Body) => PhysicsRayHit | undefined;

export class RaycastVehicle {
  private throttle = 0;
  private steering = 0;
  private target = 0;
  private brake = 0;
  private handbrake = 0;
  private hold = 1;
  private readonly wheels;
  private readonly driven: number;
  constructor(private readonly a: Body, private readonly settings: VehicleSettings, objects: Map<string,Object3D>) {
    this.driven = settings.wheels.filter(w => w.drive !== false).length;
    this.wheels = settings.wheels.map(w => {
      const visual = w.visual && objects.get(w.visual) || undefined;
      return { w, visual, bind: visual?.quaternion.clone(), visible: visual?.visible,
        mount: new Vector3(...w.mount), roll: 0, spin: 0, compression: 0, load: 0, support: undefined as string | null | undefined,
        position: new Vector3(), rotation: new Quaternion() };
    });
    this.reset();
  }

  reset() {
    this.throttle = this.steering = this.target = this.brake = this.handbrake = 0;
    this.hold = 1;
    for (const w of this.wheels) {
      w.spin = w.roll = w.compression = w.load = 0;
      w.support = undefined;
    }
    this.sync();
  }

  input(throttle: number, steering: number, brake: number, handbrake = 0) {
    if (!bounded(throttle,-1,1) || !bounded(steering,-1,1) || !bounded(brake,0,1) || !bounded(handbrake,0,1)) return false;
    this.throttle = throttle;
    this.target = steering;
    this.brake = brake;
    this.handbrake = handbrake;
    return true;
  }

  /** What the ground gives: 1 is the grip of the settings, and less is sand or ice. */
  grip(share: number) {
    if (!bounded(share,0,10)) return false;
    this.hold = share;
    return true;
  }

  state(): VehicleState {
    return { speed: -this.a.velocity.dot(this.a.axes[2]), steering: this.steering,
      wheels: this.wheels.map(({ position, rotation, compression, load, support }) => ({
        position: position.toArray(), rotation: rotation.toArray(), compression, load, support,
      })) };
  }

  sync() {
    const { a } = this;
    const q = a.object.quaternion;
    const turn = new Quaternion();
    let supportLoad = 0;
    for (const wheel of this.wheels) {
      const { w, visual, position, rotation } = wheel;
      if (wheel.load > supportLoad && a.object.visible) {
        supportLoad = wheel.load;
        a.supportId = wheel.support;
      }
      position.copy(wheel.mount);
      position.y -= w.travel * (1 - wheel.compression);
      position.applyQuaternion(q).add(a.center);
      rotation.copy(q);
      if (w.steer) rotation.multiply(turn.setFromAxisAngle(up, -this.steering * radians));
      rotation.multiply(turn.setFromAxisAngle(axle, wheel.roll));
      if (visual) {
        visual.visible = a.object.visible && !!wheel.visible;
        visual.position.copy(position);
        visual.quaternion.copy(rotation).multiply(wheel.bind!);
      }
    }
  }

  step(dt: number, cast: Cast, bodies: Map<string,Body>, wake: (b: Body) => void) {
    const { a, settings: s, wheels } = this;
    if (!a.object.visible) return;
    const mass = 1 / a.inverseMass;
    const down = a.axes[1].clone().negate();
    const q = a.object.quaternion;
    this.steering += clamp(this.target * (s.steeringAngle ?? 30) - this.steering, dt * (s.steeringRate ?? 110));
    // Measure all tires at the same pose and velocity. Applying impulses in
    // a second pass keeps symmetric axles straight, independent of wheel order.
    const impulses: { pair: AnchorPair; impulse: Vector3 }[] = [];
    for (const wheel of wheels) {
      const { w } = wheel;
      const origin = wheel.mount.clone().applyQuaternion(q).add(a.center);
      const hit = cast(origin, down, w.travel + w.radius, a);
      wheel.support = undefined;
      wheel.compression = wheel.load = 0;
      if (!hit) {
        // A tire keeps rotating while airborne. Braking can stop the wheel
        // but has no effect on the body's flight.
        wheel.spin *= Math.exp(-dt * (.35 + this.brake * 15));
        wheel.roll = (wheel.roll + wheel.spin * dt) % (Math.PI * 2);
        continue;
      }
      const normal = new Vector3(...hit.normal);
      const slope = -normal.dot(down);
      if (slope < .2) continue;
      const b = hit.id === null ? undefined : bodies.get(hit.id);
      const point = new Vector3(...hit.point);
      const pair = new AnchorPair(a,b,point.clone().sub(a.center), b && point.clone().sub(b.center), true);
      const relative = pair.relativeVelocity();
      const compression = Math.min(w.travel, w.travel + w.radius - hit.distance);
      wheel.support = hit.id;
      wheel.compression = compression / w.travel;
      const k = s.stiffness ?? mass * 48 / (wheels.length * w.travel);
      const drag = (s.damping ?? 1.7 * Math.sqrt(k * mass / wheels.length)) + k * dt;
      const effective = pair.inverseMass(normal);
      const load = Math.max(0, (k * compression - drag * relative.dot(normal) / slope) /
        (1 + dt * drag * effective / slope));
      wheel.load = load;
      const angle = w.steer ? this.steering * radians : 0;
      const forward = new Vector3(Math.sin(angle),0,-Math.cos(angle)).applyQuaternion(q).projectOnPlane(normal).normalize();
      const side = forward.clone().cross(normal);
      const speed = relative.dot(forward);
      // The handbrake locks the wheels that do not steer. A locked wheel drags straight back
      // against its slide, so nothing is left to hold the tail.
      const locked = w.steer ? 0 : this.handbrake;
      const drive = w.drive === false ? 0 : this.throttle * (1 - locked) * (s.engineForce ?? 9 * mass) / this.driven;
      const headroom = 1 - Math.max(0, speed * Math.sign(drive) / (s.maxSpeed ?? 20));
      const stop = this.brake * (s.brakeForce ?? 16 * mass) / wheels.length + .018 * load;
      const forwardMass = 1 / Math.max(1e-6, pair.inverseMass(forward) * wheels.length);
      const sideMass = 1 / Math.max(1e-6, pair.inverseMass(side) * wheels.length);
      const thrust = drive * (1 - this.brake) * Math.max(0, headroom) * dt -
        clamp(speed * forwardMass, stop * dt + locked * Math.abs(speed) * forwardMass);
      const lateral = -relative.dot(side) * sideMass;
      // A shared friction circle prevents simultaneous full braking and cornering.
      const capacity = dt * load * (s.grip ?? 1.3) * (w.grip ?? 1) * this.hold * (1 - .2 * locked) * Math.sqrt(2 * (b?.friction ?? .5));
      const impulse = forward.multiplyScalar(thrust).addScaledVector(side,lateral).clampLength(0,capacity);
      impulse.addScaledVector(normal, load * dt);
      wheel.spin = -speed / w.radius;
      wheel.roll = (wheel.roll + wheel.spin * dt) % (Math.PI * 2);
      if (b?.inverseMass && load) wake(b);
      impulses.push({ pair, impulse });
    }
    for (const { pair, impulse } of impulses) pair.push(impulse,1);
  }
}
