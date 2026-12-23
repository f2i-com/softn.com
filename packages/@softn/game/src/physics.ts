import { Vector3, type Object3D } from 'three';
import { AnchorPair, Body, clamp } from './physics-body';
import type { Collider, ColliderSettings } from './physics-collider';
import { Joint } from './physics-joint';
import { RaycastVehicle, validateVehicle, validateWheelLinks, type VehicleSettings } from './physics-vehicle';
import { capsuleContact } from './physics-capsule';
import { bodyRay, clearOf, included, overlaps, terrainRay, landscapeRay, type PhysicsQuery, type PhysicsRayHit } from './physics-query';
import { landscapeField, type LandscapeField } from './terrain-field';
import { separatedBoxes, sweepBodies } from './physics-sweep';
import { boxContacts, ContactPatch } from './physics-manifold';
import { RestingBodies } from './physics-rest';
import { FluidWorld, type FluidSettings } from './physics-fluid';
import { SoftBody } from './physics-soft-solver';
import { SpatialTree, spatialCounters, spatialTreeThreshold, type SpatialStats } from './physics-spatial';
export { spatialTreeThreshold, type SpatialStats } from './physics-spatial';
export { createCloth, createRope, createSoftSurface, closedSoftMesh, softParticleCount, maxSoftParticles,
  type SoftBodySettings, type SoftBodyState, type SoftBodyReaction, type SoftPin } from './physics-soft';
export type { FluidState, FluidSettings } from './physics-fluid';
import type { GameNode, GameProject, Vec3 } from './project';
import { sampleTerrainHeight } from './terrain';

export { colliderCenter, type ColliderSettings } from './physics-collider';
export type { PhysicsQuery, PhysicsRayHit } from './physics-query';
export { createVehicleSettings, type VehicleSettings, type VehicleWheel, type VehicleWheelState, type VehicleState } from './physics-vehicle';
export { createRagdoll } from './physics-ragdoll';
export { validateRagdolls, type RagdollBinding, type RagdollLink } from './physics-skin';
export { createSkinnedRagdoll, refitSkinnedRagdoll, type RagdollFit, type RagdollFitOptions, type RagdollFitReport } from './physics-fit';
export { readRagdollSkin, type RagdollSkin } from './physics-fit-geometry';

export interface JointSettings {
  type: 'pivot' | 'rope' | 'distance' | 'spring' | 'hinge' | 'slider' | 'cone';
  /** Omit to attach directly to the world. */
  target?: string;
  /** Offset from this body's center, in its local axes, measured in world units. */
  anchor?: Vec3;
  /** Target body offset, or a world position when target is omitted. */
  targetAnchor?: Vec3;
  /** Rest distance (rope maximum). Defaults to the initial separation. */
  length?: number;
  /** Spring stiffness in N/m, default 40. */
  stiffness?: number;
  /** Spring damping in N·s/m, default 5. */
  damping?: number;
  /** Hinge, slider or cone axis in the body's local rest frame. Defaults to [0, 1, 0]. */
  axis?: Vec3;
  /** Hinge or cone twist stops in degrees from rest, or slider travel from the target anchor. */
  limits?: [min: number, max: number];
  /** Half-angle of a cone joint, from the starting pose, in degrees. Defaults to 45. */
  swingLimit?: number;
  /** Release at this reaction force in newtons, or torque in N·m. */
  breakForce?: number;
  breakTorque?: number;
  /** Hinge rad/s or slider world units/s. Omit for free motion. */
  motorSpeed?: number;
  /** Maximum motor torque in N·m. Defaults to 20. */
  maxTorque?: number;
  /** Slider motor force in newtons. Defaults to 100. */
  maxForce?: number;
  /** Allow the two attached bodies to collide. Off by default. */
  collide?: boolean;
}

export interface BodySettings {
  type: 'static' | 'dynamic' | 'kinematic';
  shape?: 'box' | 'sphere' | 'capsule';
  /** Round the Y-axis collider ends with this world-space radius. */
  capsuleRadius?: number;
  /** Up to eight shapes in local axes, replacing the automatic visual bounds. */
  colliders?: ColliderSettings[];
  /** Gravity multiplier, defaults to 1. Negative values reverse gravity. */
  gravityScale?: number;
  mass?: number;
  restitution?: number;
  friction?: number;
  velocity?: Vec3;
  /** World-space angular velocity in radians per second. */
  angularVelocity?: Vec3;
  lockRotation?: boolean;
  /** A true entry removes that world X, Y or Z degree of freedom. */
  lockLinearAxes?: [boolean, boolean, boolean];
  lockAngularAxes?: [boolean, boolean, boolean];
  /** World-space contact motion of a static collider, without moving its mesh. */
  surfaceVelocity?: Vec3;
  /** World-space turntable spin in radians/s around the static collider center. */
  surfaceAngularVelocity?: Vec3;
  /** Automatically rest a quiet set of contacting dynamic bodies. Default true. */
  canSleep?: boolean;
  /** Per-second drag coefficients. Defaults to 0 linear, 0.25 angular. */
  linearDamping?: number;
  angularDamping?: number;
  /** Additional drag per world axis, in inverse seconds. */
  linearDampingAxes?: Vec3;
  angularDampingAxes?: Vec3;
  /** Detect contacts without applying collision forces. */
  sensor?: boolean;
  /** Finite, non-solid water volume. Requires a static or kinematic box sensor. */
  fluid?:FluidSettings;
  /** Collision layer 1–8. The low bit of mask includes layer 1. */
  layer?: number;
  mask?: number;
  /** Check fast movement between ticks. Enabled by default. */
  continuous?: boolean;
  joint?: JointSettings;
  vehicle?: VehicleSettings;
}

export interface PhysicsSettings {
  /** Fixed simulation ticks per second. Defaults to 120 for existing projects. */
  tickRate?: 60 | 120;
  /** Automatic uses a spatial tree for 64 or more registered rigid bodies. */
  broadPhase?: 'auto' | 'tree' | 'sweep';
  /** Downward acceleration in world units per second squared. */
  gravity?: number;
  /** Default ground height outside terrain. Set to null for open space. */
  floor?: number | null;
  /** Box contact impulse iterations per step. Default 12, range 3–24. */
  solverIterations?: number;
  /** Constraint passes per step. Use more for long chains. Default 3. */
  jointIterations?: number;
}

export interface PhysicsContact {
  phase: 'begin' | 'end';
  a: string;
  /** The other node ID, or null for the ground plane. */
  b: string | null;
  /** World-space normal from b toward a. */
  normal: Vec3;
  /** Representative world-space contact point on the first touching part. */
  point?: Vec3;
  /** Total normal impulse delivered across the pair during this tick, in N·s. */
  normalImpulse?: number;
  /** Number of points in the first touching contact patch. */
  pointCount?: number;
  /** First touching parts on custom collider bodies, indexed from zero. */
  colliderA?: number;
  colliderB?: number;
  sensor?: boolean;
}

const range = (v: number, min: number, max: number) => Number.isFinite(v) && v >= min && v <= max;
const locks = (v: unknown) => Array.isArray(v) && v.length === 3 && Array.from(v).every(x => typeof x === 'boolean');
const vector = (v: Vec3, limit: number) => Array.isArray(v) && v.length === 3 &&
  range(v[0], -limit, limit) && range(v[1], -limit, limit) && range(v[2], -limit, limit);

function validPart(c: ColliderSettings) {
  if (!c || (c.offset !== undefined && !vector(c.offset, 10000)) ||
      (c.rotation !== undefined && !vector(c.rotation, 10000))) return false;
  if (c.shape === 'box') return vector(c.size, 10000) && Math.min(...c.size) >= .01;
  return (c.shape === 'sphere' || c.shape === 'capsule') && range(c.radius, .005, 5000) &&
    (c.shape !== 'capsule' || range(c.height, c.radius * 2, 10000));
}

export function validateBody(value: unknown): asserts value is BodySettings {
  const b = value as BodySettings;
  if (!b || !['static', 'dynamic', 'kinematic'].includes(b.type) ||
      (b.shape !== undefined && !['box', 'sphere', 'capsule'].includes(b.shape)) ||
      (b.capsuleRadius !== undefined && !range(b.capsuleRadius, .005, 10000)) ||
      (b.colliders !== undefined && (!Array.isArray(b.colliders) || !range(b.colliders.length, 1, 8) ||
        !Array.from(b.colliders).every(validPart))) ||
      (b.gravityScale !== undefined && !range(b.gravityScale, -100, 100)) ||
      (b.mass !== undefined && !range(b.mass, 0.01, 10000)) ||
      (b.friction !== undefined && !range(b.friction, 0, 1)) ||
      (b.restitution !== undefined && !range(b.restitution, 0, 1)) ||
      (b.velocity !== undefined && !vector(b.velocity, 100)) ||
      (b.angularVelocity !== undefined && !vector(b.angularVelocity, 50)) ||
      (b.lockRotation !== undefined && typeof b.lockRotation !== 'boolean') ||
      (b.lockLinearAxes !== undefined && !locks(b.lockLinearAxes)) ||
      (b.lockAngularAxes !== undefined && !locks(b.lockAngularAxes)) ||
      (b.surfaceVelocity !== undefined && !vector(b.surfaceVelocity, 100)) ||
      (b.surfaceAngularVelocity !== undefined && !vector(b.surfaceAngularVelocity, 50)) ||
      (b.canSleep !== undefined && typeof b.canSleep !== 'boolean') ||
      (b.linearDamping !== undefined && !range(b.linearDamping, 0, 100)) ||
      (b.angularDamping !== undefined && !range(b.angularDamping, 0, 100)) ||
      (b.linearDampingAxes !== undefined && (!vector(b.linearDampingAxes, 100) || Math.min(...b.linearDampingAxes) < 0)) ||
      (b.angularDampingAxes !== undefined && (!vector(b.angularDampingAxes, 100) || Math.min(...b.angularDampingAxes) < 0)) ||
      (b.layer !== undefined && (!Number.isInteger(b.layer) || !range(b.layer, 1, 8))) ||
      (b.mask !== undefined && (!Number.isInteger(b.mask) || !range(b.mask, 0, 255))) ||
      (b.sensor !== undefined && typeof b.sensor !== 'boolean') ||
      (b.continuous !== undefined && typeof b.continuous !== 'boolean')) {
    throw new Error('Invalid rigid body settings.');
  }
  const fluid=b.fluid;
  if (fluid!==undefined && (!fluid || typeof fluid!=='object' || Array.isArray(fluid) || !b.sensor ||
    b.type==='dynamic' || b.shape!=='box' || b.colliders ||
    (fluid.density!==undefined && !range(fluid.density,0,10000)) ||
    (fluid.drag!==undefined && !range(fluid.drag,0,100)) ||
    (fluid.angularDrag!==undefined && !range(fluid.angularDrag,0,100)) ||
    (fluid.current!==undefined && !vector(fluid.current,100)))) {
    throw new Error('Use a static or kinematic box sensor for water. Check its density, drag and current.');
  }
  if (b.vehicle !== undefined) {
    if (b.type !== 'dynamic' || b.sensor) throw new Error('A vehicle requires a solid dynamic body.');
    validateVehicle(b.vehicle);
  }
  const j = b.joint;
  const travel = j?.type === 'slider' ? 10000 : 180;
  if (j !== undefined && (!j || b.type !== 'dynamic' || !['pivot', 'rope', 'distance', 'spring', 'hinge', 'slider', 'cone'].includes(j.type) ||
      (j.target !== undefined && (typeof j.target !== 'string' || !/^[\w-]{1,80}$/.test(j.target))) ||
      (j.anchor !== undefined && !vector(j.anchor, 10000)) ||
      (j.targetAnchor !== undefined && !vector(j.targetAnchor, 10000)) ||
      (j.length !== undefined && !range(j.length, 0, 10000)) ||
      (j.stiffness !== undefined && !range(j.stiffness, 0, 10000)) ||
      (j.damping !== undefined && !range(j.damping, 0, 1000)) ||
      (j.axis !== undefined && (!vector(j.axis, 10000) || Math.hypot(...j.axis) < 1e-6)) ||
      (j.limits !== undefined && (!Array.isArray(j.limits) || j.limits.length !== 2 ||
        !range(j.limits[0], -travel, travel) || !range(j.limits[1], j.limits[0], travel))) ||
      (j.motorSpeed !== undefined && !range(j.motorSpeed, -50, 50)) ||
      (j.maxTorque !== undefined && !range(j.maxTorque, 0, 10000)) ||
      (j.maxForce !== undefined && !range(j.maxForce, 0, 10000)) ||
      (j.swingLimit !== undefined && !range(j.swingLimit, 0, 180)) ||
      (j.breakForce !== undefined && !range(j.breakForce, .001, 1e9)) ||
      (j.breakTorque !== undefined && !range(j.breakTorque, .001, 1e9)) ||
      (j.collide !== undefined && typeof j.collide !== 'boolean'))) {
    throw new Error('Invalid joint. Attach it to a dynamic body and check its settings.');
  }
}

/** Call after validating individual nodes so forward references are valid. */
export function validateJoints(nodes: readonly GameNode[]) {
  validateWheelLinks(nodes);
  if (nodes.some(n=>n.role==='player' && n.body?.fluid)) throw new Error('Water volumes cannot be players.');
  const ids = new Set(nodes.filter(n => n.body || n.role === 'player' || n.role === 'solid').map(n => n.id));
  for (const n of nodes) {
    if (n.body?.joint?.type === 'hinge' && (n.role === 'player' || n.body.lockRotation)) {
      throw new Error('A hinge joint needs free rotation. Remove the hinge or unlock ' + n.name + '.');
    }
    if (n.role === 'player' && (n.body?.type === 'kinematic' || n.body?.joint?.type === 'slider')) {
      throw new Error('The player needs a dynamic body that can move freely.');
    }
    const target = n.body?.joint?.target;
    if (n.body?.joint?.type === 'cone' && (n.role === 'player' || n.body.lockRotation)) {
      throw new Error('A cone joint needs free rotation on ' + n.name + '.');
    }
    if (target !== undefined && (target === n.id || !ids.has(target))) {
      throw new Error('Select a different physics body or the world for the joint on ' + n.name + '.');
    }
  }
}

export function validatePhysics(value: unknown): asserts value is PhysicsSettings {
  const p = value as PhysicsSettings;
  if (p?.tickRate !== undefined && p.tickRate !== 60 && p.tickRate !== 120) {
    throw new Error('Choose a physics tick rate of 60 or 120 Hz.');
  }
  if (p?.broadPhase !== undefined && !['auto','tree','sweep'].includes(p.broadPhase)) {
    throw new Error('Invalid physics broad phase. Choose auto, sweep or tree.');
  }
  if (!p || typeof p !== 'object' || Array.isArray(p) ||
      (p.gravity !== undefined && !range(p.gravity, 0, 100)) ||
      (p.solverIterations !== undefined && (!Number.isInteger(p.solverIterations) || !range(p.solverIterations, 3, 24))) ||
      (p.jointIterations !== undefined && (!Number.isInteger(p.jointIterations) || !range(p.jointIterations, 3, 24))) ||
      (p.floor !== undefined && p.floor !== null && !range(p.floor, -10000, 10000))) {
    throw new Error('Invalid world gravity or ground height.');
  }
}

const skin = 0.001;
const up = new Vector3(0, 1, 0);
const tuple = (v: Vector3): Vec3 => [v.x, v.y, v.z];

interface Hit { normal: Vector3; depth: number; point: Vector3 }

function sphereHit(a: Collider, b: Collider): Hit | undefined {
  const delta = a.center.clone().sub(b.center);
  let normal = delta.clone();
  let depth: number;
  if (b.radius) {
    depth = a.radius + b.radius - delta.length();
    if (depth < -skin) return;
    if (normal.lengthSq() === 0) normal.copy(up);
    normal.normalize();
  } else {
    let nearest = Infinity;
    const exit = new Vector3();
    for (let i = 0; i < 3; i++) {
      const axis = b.axes[i], half = b.half.getComponent(i), d = delta.dot(axis);
      normal.addScaledVector(axis, -clamp(d, half));
      if (half - Math.abs(d) < nearest) {
        nearest = half - Math.abs(d);
        exit.copy(axis).multiplyScalar(d < 0 ? -1 : 1);
      }
    }
    // A sphere spawned inside a box exits through the closest face.
    if (nearest >= 0) {
      depth = a.radius + nearest;
      normal = exit;
    } else {
      depth = a.radius - normal.length();
      if (depth < -skin) return;
      normal.normalize();
    }
  }
  return { normal, depth, point: a.center.clone().addScaledVector(normal, -a.radius) };
}

function collide(a: Collider, b: Collider): Hit | undefined {
  const ac = a.center, bc = b.center;
  if (Math.abs(ac.x - bc.x) > a.extent.x + b.extent.x + skin ||
      Math.abs(ac.y - bc.y) > a.extent.y + b.extent.y + skin ||
      Math.abs(ac.z - bc.z) > a.extent.z + b.extent.z + skin) return;
  if (a.capsule || b.capsule) {
    const hit = capsuleContact(a, b, ac.clone().sub(bc));
    return hit.depth >= -skin ? hit : undefined;
  }
  if (a.radius) return sphereHit(a, b);
  if (b.radius) {
    const hit = sphereHit(b, a);
    hit?.normal.negate();
    return hit;
  }
  // Separating axes for oriented boxes: six face normals and nine edge pairs.
  const delta = ac.clone().sub(bc);
  const normal = new Vector3();
  let depth = Infinity;
  function separated(n: Vector3, edge: boolean) {
    const signed = delta.dot(n);
    const overlap = a.span(n) + b.span(n) - Math.abs(signed);
    if (overlap < -skin) return true;
    // Faces are visited before edge axes. Preserve their contact patch when
    // two axes tie within the skin, otherwise tiny changes in tilt can flip
    // a resting stack to a single edge contact on alternate ticks.
    if (overlap < depth - (edge ? skin * .5 : 1e-7)) {
      depth = overlap;
      normal.copy(n).multiplyScalar(signed < 0 ? -1 : 1);
    }
    return false;
  }
  // For a box over a level platform, if even the shortest escape through
  // the top or bottom leaves the entire footprint inside the platform's
  // sides, no edge axis can separate sooner. Keep the original face order
  // for nearly parallel ties so the resting manifold stays identical.
  const vertical = a.extent.y + b.extent.y - Math.abs(delta.y);
  if (b.unrotated && b.extent.x - Math.abs(delta.x) - a.extent.x > vertical + skin &&
      b.extent.z - Math.abs(delta.z) - a.extent.z > vertical + skin) {
    for (const axis of a.axes) if (separated(axis, false)) return;
    if (separated(up, false)) return;
  } else if (separatedBoxes(a, b, separated)) return;
  const min = ac.clone().sub(a.extent).max(bc.clone().sub(b.extent));
  const max = ac.clone().add(a.extent).min(bc.clone().add(b.extent));
  const anchor = min.lerp(max, 0.5);
  const point = a.support(normal.clone().negate(), anchor).lerp(b.support(normal, anchor), 0.5);
  return { normal, depth, point };
}

// Separate positional correction from the iterative velocity solve.
function separate(a: Body, b: Body | undefined, { normal, depth, point }: Hit, other: string | null,
  pair = new AnchorPair(a,b,new Vector3(),b && new Vector3(),true)) {
  pair.ra.subVectors(point,a.center);
  if (b) pair.rb!.subVectors(point,b.center);
  const inverseMass = a.linearMass(normal) + (b?.linearMass(normal) ?? 0);
  if (inverseMass > 1e-10) {
    // A nearly locked normal could require kilometres of lateral travel
    // to undo a millimetre of overlap. Cap this split position correction
    // and allow subsequent passes to resolve the remainder.
    const free = a.inverseMass + (b?.inverseMass ?? 0);
    const shift = Math.max(0, depth - skin * 0.2) * 0.95 / Math.max(inverseMass, free * .25);
    a.translate(a.center, normal, shift);
    if (b) b.translate(b.center, normal, -shift);
  }
  const closing = -pair.relativeVelocity().dot(normal);
  const restitution = closing > 0.75 ? Math.max(a.bounce, b?.bounce ?? 0) : 0;
  if (!restitution && closing >= -0.05) {
    if (normal.y > 0.55) a.supportId = other;
    if (b?.inverseMass && normal.y < -0.55) b.supportId = a.node.id;
  }
  return { pair, closing, restitution };
}

// Round shapes, players and swept impacts retain a single contact.
function resolve(a: Body, b: Body | undefined, { normal }: Hit, { pair, closing, restitution }: ReturnType<typeof separate>) {
  if (closing <= 0) return 0;
  const k = pair.inverseMass(normal);
  if (k < 1e-10) return 0;
  const j = closing * (1 + restitution) / k;
  pair.push(normal, j);
  // Pressing against the side of a platform must not cancel a player's jump.
  if (Math.abs(normal.y) < 0.55 && (a.player || b?.player)) return j;
  const tangent = pair.relativeVelocity();
  tangent.addScaledVector(normal, -tangent.dot(normal));
  const slide = tangent.length();
  const friction = Math.sqrt(a.friction * (b?.friction ?? a.friction));
  if (slide > 1e-7 && friction) {
    tangent.normalize();
    const amount = pair.inverseMass(tangent);
    if (amount > 1e-10) pair.push(tangent, -Math.min(slide / amount, j * friction));
  }
  return j;
}

/** Small fixed-step world shared by the browser SDK and ZIPP guest. */
export class PhysicsWorld {
  readonly active: boolean;
  /** Hold the current simulation pose without accumulating missed ticks.
   * Scene scripts, input and rendering keep running. Reset resumes physics. */
  paused = false;
  private tree?: SpatialTree;
  private spatial = spatialCounters('sweep',0);
  private readonly bodies = new Map<string, Body>();
  private readonly joints: Joint[] = [];
  private readonly springs: Joint[] = [];
  private readonly constraints = new Map<string, Joint>();
  private readonly vehicles = new Map<string, RaycastVehicle>();
  private readonly terrain: GameNode[];
  private readonly landscape?:LandscapeField;
  private player?: Body;
  private contacts = new Map<string, PhysicsContact>();
  private patches = new Map<string, ContactPatch>();
  private readonly rest: RestingBodies;
  private readonly tanks:Body[]=[];
  private readonly fluids=new FluidWorld(this.tanks);
  private readonly softBodies = new Map<string,SoftBody>();
  private computeCloth=false;
  private clothCount=0;
  private unchanged?: (visible: number) => boolean;
  private elapsed = 0;
  private readonly deferred:boolean;
  private work?:Generator<void>;
  // A synchronous reset can both start and finish inside a contact hook.
  private revision=0;
  private completed=1;
  private disposed=false;

  constructor(private readonly project: GameProject, private readonly objects: Map<string, Object3D>,
    private readonly onContact?: (event: PhysicsContact) => void, defer=false) {
    this.terrain = project.nodes.filter(n => n.terrain);
    if(project.landscape) this.landscape=landscapeField(project.landscape);
    this.active = !!project.physics || !!this.landscape || project.nodes.some(n => !n.hidden && (n.body || n.terrain || n.softBody));
    this.rest = new RestingBodies(this.bodies, objects);
    const nodes=this.active ? project.nodes.filter(n=>n.softBody ||
      (!n.terrain && (n.body || n.role==='player' || n.role==='solid'))) : [];
    this.deferred=defer && (nodes.length>=12 || nodes.some(n=>n.softBody));
    if(this.active)this.schedule(nodes);
  }

  /** Fixed ticks and game start hooks wait for the complete world. */
  get preparing() { return !!this.work; }
  /** Approximate readiness across bodies, broad phase, deformables and joints. */
  get progress() { return this.completed; }
  // Mounted SDK callers can hold this object during setup. Do not expose
  // half-built collision layers, particles or joints to a query or mutation.
  private get ready():PhysicsWorld|undefined { return this.work || this.disposed ? undefined : this; }

  /** Continue setup without advancing simulation time. Mounted games call
   * this once per slice. An explicit Infinity completes it synchronously. */
  prepare(budgetMs=2):boolean {
    if(!this.work)return !this.disposed;
    const drain=budgetMs===Infinity;
    const end=drain ? Infinity : performance.now()+budgetMs;
    let units=0;
    try {
      do {
        if(this.work.next().done) {
          if(this.computeCloth || this.clothCount)this.configureCloth();
          this.work=undefined;
          this.completed=1;
          return true;
        }
        // Even a coarse or frozen host clock must eventually yield.
      } while(drain || (++units<16 && performance.now()<end));
    } catch(error) {
      this.dispose();
      throw error;
    }
    return false;
  }

  private schedule(nodes?:GameNode[]) {
    this.revision++;
    this.completed=0;
    this.work=this.initialize(nodes);
    if(!this.deferred)this.prepare(Infinity);
  }

  /** Defer a large mounted restart, retaining the existing collider shapes. */
  beginReset() {
    if(!this.disposed && !this.work)this.schedule();
  }

  /** Manually driven SDK sessions have no display loop to finish setup. */
  reset() {
    if(this.disposed)return;
    if(this.work)this.prepare(Infinity);
    this.beginReset();
    if(this.work)this.prepare(Infinity);
  }

  private *initialize(nodes?:GameNode[]) {
    this.paused=false;
    this.elapsed=0;
    this.unchanged=undefined;
    this.contacts.clear();
    this.patches.clear();
    this.rest.clear();
    this.tree=undefined;
    let done=0;
    if(nodes) {
      for(const node of nodes) {
        const object=this.objects.get(node.id)!;
        if(node.softBody)this.softBodies.set(node.id,new SoftBody(this.project,this.objects,object,node));
        else {
          const body=new Body(node,object);
          body.reset();
          this.bodies.set(node.id,body);
          if(body.player)this.player=body;
          if(node.body?.fluid)this.tanks.push(body);
        }
        this.completed=.4*(++done/nodes.length);
        yield;
      }
    } else {
      for(const body of this.bodies.values()) {
        body.spatialLeaf=undefined;
        body.reset();
        this.completed=.4*(++done/this.bodies.size);
        yield;
      }
    }
    const requested=this.project.physics?.broadPhase ?? 'auto';
    const indexed=requested==='tree' || (requested==='auto' && this.bodies.size>=spatialTreeThreshold);
    this.spatial=spatialCounters(indexed ? 'tree' : 'sweep',this.bodies.size);
    // Soft-body reactions need the complete sorted list at the end of
    // each solve, even for colliders far away from other rigid bodies.
    if(indexed)this.tree=yield* SpatialTree.prepare(this.bodies.values(),this.spatial,!this.softBodies.size);
    this.fluids.reset();
    this.completed=.55;
    done=0;
    for (const soft of this.softBodies.values()) {
      yield* soft.reset();
      this.completed=.55+.3*(++done/this.softBodies.size);
      yield;
    }
    // Resolve forward references only after all targets have their reset pose.
    if(nodes) {
      for(const a of this.bodies.values()) {
        const vehicle=a.node.body?.vehicle;
        const joint=a.node.body?.joint;
        if(vehicle)this.vehicles.set(a.node.id,new RaycastVehicle(a,vehicle,this.objects));
        if(joint) {
          const target=joint.target===undefined ? undefined : this.bodies.get(joint.target);
          const constraint=new Joint(joint,a,target);
          (joint.type==='spring' ? this.springs : this.joints).push(constraint);
          this.constraints.set(a.node.id,constraint);
        }
        if(vehicle || joint)yield;
      }
    } else {
      for(const joint of this.constraints.values()){joint.reset();yield;}
      for(const vehicle of this.vehicles.values()){vehicle.reset();yield;}
    }
    this.completed=.95;
    if (this.player && !this.player.sensor) {
      const player = this.player;
      let checked=0;
      for(const b of this.bodies.values()) {
        if(b!==player && b.object.visible && !b.sensor && player.canContact(b) &&
          player.parts.some(p=>b.parts.some(q=>(collide(p,q)?.normal.y ?? 0)>.55))) {
          player.supportId=b.node.id;
          return;
        }
        if(++checked%16===0)yield;
      }
      for (const part of player.parts) {
        const { height, surface } = this.ground(part);
        if (part.center.y - part.extent.y <= height + skin) {
          player.supportId = surface?.id ?? null;
          break;
        }
      }
    }
  }

  dispose() {
    this.revision++;
    this.disposed=true;
    this.work=undefined;
    this.player=undefined;
    this.unchanged = undefined;
    this.contacts.clear();
    this.patches.clear();
    this.rest.clear();
    this.bodies.clear();
    this.tree=undefined;
    this.spatial=spatialCounters('sweep',0);
    this.fluids.dispose();
    this.computeCloth=false;
    for(const soft of this.softBodies.values())soft.releaseGPU();
    this.clothCount=0;
    this.softBodies.clear();
    this.constraints.clear();
    this.vehicles.clear();
    this.joints.length = this.springs.length = 0;
    this.elapsed = 0;
  }

  /** Snapshot of the broad phase. Work counters restart with each fixed tick. */
  spatialStats(): SpatialStats { return this.work ? spatialCounters('sweep',0) : {...this.spatial}; }

  /** Activated only by a host with a compatible device. A lost device
   * restarts visual cloth at its rest pose without changing other bodies. */
  setGPUCloth(enabled:boolean) {
    if(enabled===this.computeCloth)return;
    this.computeCloth=enabled;
    if(!this.work)this.configureCloth();
  }
  get gpuClothCount() { return this.work ? 0 : this.clothCount; }
  private configureCloth() {
    this.clothCount=0;
    for(const soft of this.softBodies.values()) {
      if(soft.compute(this.computeCloth && this.clothCount<8,this.bodies.values()))this.clothCount++;
    }
  }
  /** Snapshot of a CPU body's center, mean velocity, pins and contacts. */
  softState(id: string) { return this.ready?.softBodies.get(id)?.state(); }

  /** World position of a CPU mesh vertex or a rope centerline sample. */
  softPoint(id: string, index: number) { return this.ready?.softBodies.get(id)?.point(index); }

  /** Override an attachment with a world pin, or release it with null. Reset restores authored pins. */
  setSoftPin(id: string, index: number, position: Vec3 | null) {
    return (position === null || vector(position,100000)) && (this.ready?.softBodies.get(id)?.setPin(index,position) ?? false);
  }

  /** Set world wind acceleration in units per second squared. */
  setSoftWind(id: string, wind: Vec3) {
    return vector(wind,100) && (this.ready?.softBodies.get(id)?.setWind(wind) ?? false);
  }

  /** Change target volume as a ratio of the closed surface's initial volume. */
  setSoftPressure(id: string, ratio: number) {
    return range(ratio,.1,3) && (this.ready?.softBodies.get(id)?.setPressure(ratio) ?? false);
  }

  /** Apply a velocity change to one free particle or all unpinned particles. */
  softImpulse(id: string, delta: Vec3, index?: number) {
    return vector(delta,100) && (this.ready?.softBodies.get(id)?.impulse(delta,index) ?? false);
  }

  /** Displaced volume, fraction and center at the most recent fixed tick. */
  fluidState(id:string) { return this.ready?.fluids.state(id); }

  setFluidCurrent(id:string,current:Vec3) {
    return !!this.ready && vector(current,100) && this.fluids.setCurrent(id,current);
  }

  velocity(id: string): Vec3 | undefined {
    const b = this.ready?.bodies.get(id);
    return b && tuple(b.velocity);
  }

  setVelocity(id: string, velocity: Vec3) {
    const b = this.ready?.bodies.get(id);
    if (!b?.moving || !vector(velocity, 10000)) return false;
    this.rest.wake(b);
    b.velocity.fromArray(velocity).multiply(b.linearFactor);
    return true;
  }

  /** World-space rotational velocity, in radians per second. */
  angularVelocity(id: string): Vec3 | undefined {
    const b = this.ready?.bodies.get(id);
    return b && tuple(b.spin);
  }

  setAngularVelocity(id: string, velocity: Vec3) {
    const b = this.ready?.bodies.get(id);
    if ((!b?.inverseInertia.x && !b?.kinematic) || !vector(velocity, 50)) return false;
    this.rest.wake(b);
    b.spin.fromArray(velocity).multiply(b.angularFactor);
    return true;
  }

  /** Set a static conveyor speed, optionally updating turntable spin too. */
  setSurfaceVelocity(id: string, velocity: Vec3, angularVelocity?: Vec3) {
    const b = this.ready?.bodies.get(id);
    if (!b?.surfaceVelocity || !vector(velocity, 100) ||
      (angularVelocity !== undefined && !vector(angularVelocity, 50))) return false;
    b.surfaceVelocity.fromArray(velocity);
    if (angularVelocity) b.surfaceSpin!.fromArray(angularVelocity);
    return true;
  }

  setSurfaceAngularVelocity(id: string, angularVelocity: Vec3) {
    const b = this.ready?.bodies.get(id);
    if (!b?.surfaceSpin || !vector(angularVelocity, 50)) return false;
    b.surfaceSpin.fromArray(angularVelocity);
    return true;
  }

  /** Contact velocity at a world-space point, including rotation. Defaults to the center. */
  surfaceVelocity(id: string, point?: Vec3): Vec3 | undefined {
    const b = this.ready?.bodies.get(id);
    if (!b || (point !== undefined && !vector(point, 1e9))) return;
    if (!point) return tuple(b.contactVelocity);
    b.readPose();
    return tuple(b.contactSpin.clone().cross(new Vector3(...point).sub(b.center)).add(b.contactVelocity));
  }

  surfaceAngularVelocity(id: string): Vec3 | undefined {
    const body = this.ready?.bodies.get(id);
    return body && tuple(body.contactSpin);
  }

  /** Negative throttle reverses. Positive steering turns right. Brake ranges from 0 to 1. The
   * handbrake, from 0 to 1, locks the wheels that do not steer so that the tail comes around. */
  setVehicleInput(id: string, throttle: number, steering = 0, brake = 0, handbrake = 0) {
    return this.ready?.vehicles.get(id)?.input(throttle, steering, brake, handbrake) ?? false;
  }

  /** Scale a vehicle's grip for the ground it is on, until restart. 1 is the grip of its settings. */
  setVehicleGrip(id: string, share: number) { return this.ready?.vehicles.get(id)?.grip(share) ?? false; }

  vehicleState(id: string) { return this.ready?.vehicles.get(id)?.state(); }

  /** Last fixed tick's reaction force and torque, retained when the joint breaks. */
  jointState(id: string) { return this.ready?.constraints.get(id)?.state(); }

  /** Detach a joint until restart. Returns true only on the first release. */
  breakJoint(id: string) { return this.ready?.constraints.get(id)?.release() ?? false; }

  /** Signed rotation from the starting pose, in degrees. */
  hingeAngle(id: string) { return this.ready?.constraints.get(id)?.hinge?.degrees(); }

  /** Signed displacement of the body anchor along its slider axis. */
  sliderPosition(id: string) { return this.ready?.constraints.get(id)?.sliderPosition(); }

  /** Drive a hinge (rad/s, N·m) or slider (units/s, N). Omit speed for free travel. */
  setMotor(id: string, speed?: number, maxEffort?: number) {
    const joint = this.ready?.constraints.get(id);
    const drive = !joint?.broken && joint?.drive;
    if (!drive || (speed !== undefined && !range(speed, -50, 50)) ||
        (maxEffort !== undefined && !range(maxEffort, 0, 10000))) return false;
    drive.speed = speed;
    if (maxEffort !== undefined) drive.effort = maxEffort;
    return true;
  }

  /** Visible body colliders intersecting a world-space sphere. */
  overlapSphere(center: Vec3, radius: number, query: PhysicsQuery = {}): string[] {
    if (!this.ready || !vector(center, 1e9) || !range(radius, 0, 1e9)) return [];
    const point = new Vector3(...center);
    const ids: string[] = [];
    this.tree?.syncObjects();
    const {x,y,z}=point;
    const near=this.tree?.region(x-radius,x+radius,y-radius,y+radius,z-radius,z+radius);
    this.spatial.queryChecks+=near?.length ?? this.bodies.size;
    for (const body of near ?? this.bodies.values()) {
      if (!included(body, query)) continue;
      if (!near) body.readPose();
      if (body.parts.some(c => overlaps(c, point, radius))) ids.push(body.node.id);
    }
    return ids;
  }

  /** Nearest surface along a world-space ray. Inside a collider, reports the exit. */
  raycast(origin: Vec3, direction: Vec3, maxDistance = Infinity, query: PhysicsQuery = {}): PhysicsRayHit | undefined {
    if (!this.ready || !this.active || !vector(origin, 1e9) || !vector(direction, 1e9) || !(maxDistance >= 0)) return;
    const start = new Vector3(...origin), axis = new Vector3(...direction).normalize();
    if (!axis.lengthSq()) return;
    return this.cast(start, axis, maxDistance, query);
  }

  private cast(start: Vector3, axis: Vector3, maxDistance: number, query: PhysicsQuery, source?: Body) {
    let result: PhysicsRayHit | undefined;
    function record(id: string | null, hit?: { distance: number; normal: Vector3 }, sensor = false, collider?: number) {
      if (!hit || hit.distance > maxDistance || (result && hit.distance >= result.distance)) return;
      maxDistance = hit.distance;
      result = { id, distance: hit.distance, normal: tuple(hit.normal), sensor,
        point: tuple(start.clone().addScaledVector(axis, hit.distance)) };
      if (collider !== undefined) result.collider = collider;
    }
    if (!source) this.tree?.syncObjects();
    const near=this.tree?.ray(start,axis,maxDistance);
    this.spatial.queryChecks+=near?.length ?? this.bodies.size;
    for (const body of near ?? this.bodies.values()) {
      if (!included(body, query) || (source && !source.canContact(body))) continue;
      if (!source && !near) body.readPose();
      if (clearOf(body.center, body.boundRadius, start, axis, maxDistance)) continue;
      for (const part of body.parts) record(body.node.id, bodyRay(part, start, axis), body.sensor, part.index);
    }
    if (query.ground !== false) {
      for (const terrain of this.terrain) {
        if (terrain.id !== query.ignore && this.objects.get(terrain.id)?.visible) {
          record(terrain.id, terrainRay(terrain, start, axis, maxDistance));
        }
      }
      const floor = this.project.physics?.floor;
      if(this.landscape) record(null,landscapeRay(this.landscape,start,axis,maxDistance));
      else if (floor !== null && axis.y) {
        const distance = ((floor ?? 0) - start.y) / axis.y;
        if (distance >= 0 && distance <= maxDistance) {
          const { x, z } = start.clone().addScaledVector(axis, distance);
          if (!this.terrain.some(t => this.objects.get(t.id)?.visible && sampleTerrainHeight(t, x, z) !== undefined)) {
            record(null, { distance, normal: up });
          }
        }
      }
    }
    return result;
  }

  /** Apply a world-space impulse at the center of mass or an optional world point. */
  impulse(id: string, impulse: Vec3, worldPoint?: Vec3) {
    const b = this.ready?.bodies.get(id);
    if (!b?.inverseMass || !vector(impulse, 10000) || (worldPoint && !vector(worldPoint, 10000))) return false;
    this.rest.wake(b);
    if (worldPoint) b.readPose();
    b.impulse(new Vector3(...impulse), worldPoint && new Vector3(...worldPoint).sub(b.center));
    return true;
  }

  /** Persistent force in newtons. A world point also applies its moment
   * about the moving center of mass. Set zero to clear. Restart clears it. */
  setForce(id: string, force: Vec3, worldPoint?: Vec3) {
    const b = this.ready?.bodies.get(id);
    if (!b?.inverseMass || !vector(force, 10000) || (worldPoint !== undefined && !vector(worldPoint, 10000))) return false;
    this.rest.wake(b);
    b.force.fromArray(force);
    b.forcePoint = worldPoint && new Vector3(...worldPoint);
    return true;
  }

  /** Persistent world torque in N·m. Set zero to clear. Restart clears it. */
  setTorque(id: string, torque: Vec3) {
    const b = this.ready?.bodies.get(id);
    if (!b?.inverseInertia.x || !vector(torque, 10000)) return false;
    this.rest.wake(b);
    b.torque.fromArray(torque);
    return true;
  }

  grounded(id: string) {
    return this.ready?.bodies.get(id)?.grounded ?? false;
  }

  /** Resting sets wake together on an impulse, manual pose edit or moving support. */
  sleeping(id: string) {
    const b = this.ready?.bodies.get(id);
    return !!b && this.rest.sleeping(b);
  }

  wake(id: string) {
    const b = this.ready?.bodies.get(id);
    if (!b?.inverseMass) return false;
    this.rest.wake(b);
    return true;
  }

  /** Last fixed tick's contacts, with the original event ordering and normal. */
  contactsFor(id: string): PhysicsContact[] {
    if(!this.ready)return [];
    return Array.from(this.contacts.values()).filter(c => c.a === id || c.b === id).map(c => ({
      ...c, normal: [...c.normal], point: c.point && [...c.point],
    }));
  }

  /** Supporting node ID, null for the plane or undefined while airborne. */
  support(id: string) { return this.ready?.bodies.get(id)?.supportId; }

  jump() {
    if (!this.ready || !this.player?.grounded || !this.player.linearFactor.y) return;
    this.player.velocity.y = 5.5;
    this.player.supportId = undefined;
  }

  private ground(body: Collider,normal?:Vector3) {
    const { x, z } = body.center;
    let surface: GameNode | undefined;
    let height = this.landscape?.height(x,z,normal) ?? -Infinity;
    for (const node of this.terrain) {
      const h = sampleTerrainHeight(node, x, z);
      if (h !== undefined && h > height && this.objects.get(node.id)?.visible) { height = h; surface = node; }
    }
    const floor = this.project.physics?.floor;
    if (!surface && !this.landscape && floor !== null) height = floor ?? 0;
    return { height, surface };
  }

  private solve(bodies: Body[],movers:Body[],stepTime:number) {
    const current = new Map<string, PhysicsContact>();
    const patches = new Map<string, ContactPatch>();
    const iterations = this.project.physics?.solverIterations ?? 12;
    const { rest, contacts, patches: previousPatches, tree, spatial } = this;
    const impulses: { event: PhysicsContact; patch: ContactPatch }[] = [];
    let blocking = false;
    function contact(a: Body, b: Body | undefined, hit: Hit, id: string | null, part: Collider, other?: Collider, swept = false) {
      const key = a.node.id + ':' + (id ?? '');
      const sensor = a.sensor || b?.sensor;
      let event = current.get(key);
      if (!event) {
        event = { phase: 'begin', a: a.node.id, b: id, normal: tuple(hit.normal),
          point: tuple(hit.point), normalImpulse: 0, pointCount: 1 };
        if (part.index !== undefined) event.colliderA = part.index;
        if (other?.index !== undefined) event.colliderB = other.index;
        if (sensor) event.sensor = true;
        current.set(key, event);
      }
      if (sensor) return event;
      blocking = true;
      if (!contacts.has(key)) {
        if (rest.sleeping(a)) rest.wake(a);
        if (b && rest.sleeping(b)) rest.wake(b);
      }
      if (!rest.respond(a,b)) {
        event.pointCount = contacts.get(key)?.pointCount ?? 1;
        return event;
      }
      if (swept || part.radius || other?.radius || a.player || b?.player || (!a.inverseInertia.x && !b?.inverseInertia.x)) {
        event.normalImpulse! += resolve(a, b, hit, separate(a, b, hit, id));
        return event;
      }
      const pair = key + ':' + (part.index ?? 0) + ':' + (other?.index ?? 0);
      let patch = patches.get(pair);
      if (!patch) {
        // After intersection is confirmed, keep nearby face vertices through
        // small tilts so a resting patch doesn't keep losing its support.
        const points = boxContacts(part, other, hit, skin * 4);
        patch = new ContactPatch(a, b, points, hit.normal, previousPatches.get(pair));
        patches.set(pair, patch);
        if (part.index === event.colliderA && other?.index === event.colliderB) event.pointCount = patch.count;
        impulses.push({ event, patch });
      }
      separate(a, b, hit, id,patch.anchor);
      return event;
    }
    function touch(a: Body, b: Body, swept = false) {
      // Stable contact identities even when two bodies exchange X order.
      const flip = !!a.inverseMass === !!b.inverseMass ? a.node.id > b.node.id : !a.inverseMass;
      const first = flip ? b : a, second = flip ? a : b;
      for (const p of first.parts) for (const q of second.parts) {
        const hit = collide(p, q);
        if (!hit) continue;
        const event = contact(first, second, hit, second.node.id, p, q, swept);
        if (swept && !a.sensor && !b.sensor) {
          // A corner impact can transfer speed into spin. Keep both centers
          // on their side of the plane during the remaining sweep.
          const closing = second.velocity.clone().sub(first.velocity).dot(hit.normal);
          const k = first.linearMass(hit.normal) + second.linearMass(hit.normal);
          if (closing > 0 && k > 1e-10) {
            const j = closing / k;
            event.normalImpulse! += j;
            first.translate(first.velocity, hit.normal, j);
            second.translate(second.velocity, hit.normal, -j);
          }
        }
      }
    }
    const floor = this.project.physics?.floor;
    const terrain = this.terrain.filter(t => this.objects.get(t.id)?.visible);
    const heightField=terrain.length>0 || !!this.landscape;
    sweepBodies(movers, stepTime, (a, b) => touch(a, b, true), (a, record) => {
      // Cast the bottom of each translating part. A turning box has no
      // single linear foot path and still uses the discrete support solve.
      if (a.sweepArc || (!heightField && floor === null)) return;
      const travel = a.center.clone().sub(a.previous);
      for (const part of a.parts) {
        const start = a.previous.clone().add(part.worldOffset);
        start.y -= part.extent.y;
        let time = Infinity;
        let normal = up;
        let surface: string | null = null;
        if(this.landscape) {
          const hit=landscapeRay(this.landscape,start,travel,1,true);
          if(hit && travel.dot(hit.normal)<-1e-9) {
            time=hit.distance;
            normal=hit.normal;
          }
        } else if (floor !== null && travel.y < -1e-10) {
          const t = ((floor ?? 0) - start.y) / travel.y;
          if (t >= 0 && t <= 1) {
            const { x, z } = start.clone().addScaledVector(travel, t);
            if (!terrain.some(node => sampleTerrainHeight(node, x, z) !== undefined)) time = t;
          }
        }
        for (const node of terrain) {
          // An unnormalized direction makes the ray parameter a tick fraction.
          const hit = terrainRay(node, start, travel, Math.min(1, time), true);
          if (hit && travel.dot(hit.normal) < -1e-9) {
            time = hit.distance;
            normal = hit.normal;
            surface = node.id;
          }
        }
        if (time <= 1) record(time, () => {
          const point = part.support(normal.clone().negate(), part.center);
          const event = contact(a, undefined, { normal, depth: 0, point }, surface, part, undefined, true);
          // A spinning corner can rebound while the center is still closing.
          const closing = -a.velocity.dot(normal);
          const k = a.linearMass(normal);
          if (!a.sensor && closing > 0 && k > 1e-10) {
            event.normalImpulse! += closing / k;
            a.translate(a.velocity, normal, closing / k);
          }
        });
      }
    },spatial,tree);
    const jointIterations = this.project.physics?.jointIterations ?? 3;
    // A suspended rig can exclude all of its own collision layers. Test its
    // conservative lower bound after each joint pass before sorting bodies
    // or rebuilding rotated shapes for a distant stage.
    let separatedRig = this.joints.length>0 && !heightField;
    let stageTop = floor === null ? -Infinity : floor ?? 0;
    if (separatedRig) {
      let layers=0, masks=0;
      for (const b of bodies) {
        if (b.kinematic) { separatedRig=false; break; }
        if (b.inverseMass) { layers|=b.layerBit; masks|=b.mask; }
        else stageTop = Math.max(stageTop,b.center.y+b.extent.y);
      }
      if (layers & masks) separatedRig=false;
    }
    // A separated rig can skip the initial pass. The first actual sort
    // always breaks equal X bounds by registration order.
    let ordered=false;
    for (let pass = 0; pass < 3; pass++) {
      const first = impulses.length;
      for (let i = pass; i < jointIterations; i += 3) for (const joint of this.joints) joint.solve(stepTime);
      if (separatedRig && !blocking) {
        let clear = true;
        for (const b of movers) if (b.inverseMass && b.center.y-b.boundRadius <= stageTop+skin) {
          clear=false;
          break;
        }
        if (clear) {
          if (pass===2) for (const b of movers) b.refreshShape();
          continue;
        }
      }
      if (this.joints.length) for (const b of movers) b.refreshShape();
      let orderedBodies=bodies;
      if (tree) {
        orderedBodies=tree.order(bodies,movers,!ordered,skin);
        ordered=true;
      }
      else bodies.sort((a, b) => (a.center.x - a.extent.x) - (b.center.x - b.extent.x));
      let displacedThrough=-1;
      for (let i = 0; i < orderedBodies.length; i++) {
        const a = orderedBodies[i];
        if (a.inverseMass && (floor !== null || heightField)) for (const part of a.parts) {
          if (!terrain.length && part.center.y - part.extent.y > (this.landscape?.max ?? floor ?? 0)+skin) continue;
          const normal = up.clone();
          const { height, surface } = this.ground(part,a.player ? undefined : normal);
          if (surface && !a.player) {
            const { x, z } = part.center;
            const h = (dx: number, dz: number) => sampleTerrainHeight(surface, x + dx, z + dz) ?? height;
            normal.set(h(-0.05, 0) - h(0.05, 0), 0.1, h(0, -0.05) - h(0, 0.05)).normalize();
          }
          const span = part.span(normal);
          const depth = span - (part.center.y - height) * normal.y;
          if (depth >= -skin && (!a.sensor || depth <= 2 * span + skin)) {
            const point = part.support(normal.clone().negate(), part.center);
            contact(a, undefined, { normal, depth, point }, surface?.id ?? null, part);
          }
        }
        if (tree && a.inverseMass && (floor!==null || heightField)) tree.refit(a);
        const near = tree ? tree.contacts(a,a.spatialRank,skin) : bodies;
        for (let j = tree ? 0 : i+1; j < near.length; j++) {
          const b = near[j];
          spatial.pairChecks++;
          if (b.center.x - b.extent.x > a.center.x + a.extent.x + skin) {
            // An earlier correction may have pushed this body to the right
            // of its neighbor, or a later one to the left. Only the suffix
            // after the last displaced rank is still sorted by left edge.
            if (displacedThrough<0 || (tree ? b.spatialRank : j)>displacedThrough) break;
            continue;
          }
          if (Math.abs(a.center.y - b.center.y) > a.extent.y + b.extent.y + skin ||
              Math.abs(a.center.z - b.center.z) > a.extent.z + b.extent.z + skin ||
              !a.canContact(b)) continue;
          spatial.pairs++;
          const previousX=b.center.x;
          touch(a,b);
          if (previousX!==b.center.x) displacedThrough=Math.max(displacedThrough,tree ? b.spatialRank : j);
          if (tree) {
            if (b.inverseMass && tree.refit(b) && orderedBodies!==bodies) {
              orderedBodies=tree.fullOrder(bodies);
              i=orderedBodies.indexOf(a);
            }
            // A penetration correction can push a into another partition.
            // Continue from the previous rank, never solving a pair twice.
            if (a.inverseMass && tree.refit(a)) {
              tree.contacts(a,b.spatialRank,skin);
              j=-1;
            }
          }
        }
      }
      // Sensors do not move either body. Without active constraints or a
      // blocking collision the later broad phases would see identical poses.
      if (!blocking && !this.joints.length) break;
      const steps = Math.floor(iterations / 3) + (pass < iterations % 3 ? 1 : 0);
      for (let i = first; i < impulses.length; i++) impulses[i].patch.warm();
      for (let i = 0; i < steps; i++) for (const { patch } of impulses) patch.solve();
    }
    this.patches = patches;
    for (const { event, patch } of impulses) event.normalImpulse! += patch.impulse;
    for (const b of movers) if (b.moving && !rest.sleeping(b)) b.writePose();
    for (const vehicle of this.vehicles.values()) vehicle.sync();
    rest.update(movers, current.values(), stepTime);
    const revision=this.revision;
    const previous = this.contacts;
    this.contacts = current;
    for (const [key, hit] of current) if (!previous.has(key)) {
      this.onContact?.(hit);
      if(revision!==this.revision)return;
    }
    for (const [key, hit] of previous) if (!current.has(key)) {
      this.onContact?.({ ...hit, phase: 'end' });
      if(revision!==this.revision)return;
    }
  }

  /** Once a whole world has run a quiet tick, retain its stationary contacts
   * until something changes. Watch even static objects outside the island:
   * they can be teleported into a stack or reveal a previously hidden sensor. */
  private watchRest(bodies: Body[]) {
    if (this.terrain.length || bodies.some(b => b.kinematic || b.node.body?.fluid ||
        (b.inverseMass ? !this.rest.sleeping(b) : b.contactVelocity.lengthSq() || b.contactSpin.lengthSq()))) {
      this.unchanged = undefined;
      return;
    }
    const watched = bodies.map(b=>({b,p:b.object.position.clone(),q:b.object.quaternion.clone()}));
    const floor = this.project.physics?.floor;
    this.unchanged = count => count === watched.length && floor === this.project.physics?.floor &&
      watched.every(({b,p,q})=>b.object.visible && p.equals(b.object.position) && q.equals(b.object.quaternion) &&
        (b.inverseMass ? this.rest.sleeping(b) : !b.contactVelocity.lengthSq() && !b.contactSpin.lengthSq()));
  }

  step(seconds: number, vx = 0, vz = 0, afterStep?: () => void) {
    if (!this.active || this.work || this.disposed) return;
    if (this.paused) {
      const stats = this.spatial;
      stats.pairChecks=stats.pairs=stats.sweepChecks=stats.queryChecks=stats.refits=0;
      return;
    }
    const revision=this.revision;
    const stepTime = this.project.physics?.tickRate === 60 ? 1/60 : 1/120;
    this.elapsed += Math.min(0.1, Math.max(0, seconds)) || 0;
    while (this.elapsed + 1e-10 >= stepTime) {
      // A gameplay callback may restart, dispose or pause during a long frame.
      if(revision!==this.revision)return;
      if (this.paused) { this.elapsed = 0; break; }
      this.elapsed -= stepTime;
      const bodies:Body[]=[];
      for (const b of this.bodies.values()) if (b.object.visible) bodies.push(b);
      const stats=this.spatial;
      stats.pairChecks=stats.pairs=stats.sweepChecks=stats.queryChecks=stats.refits=0;
      this.tree?.beginTick();
      if (this.unchanged?.(bodies.length)) {
        if (this.softBodies.size) SoftBody.step(this.softBodies.values(),stepTime,bodies,this.rest,stats,this.tree);
        afterStep?.();
        continue;
      }
      this.rest.checkPoses();
      const movers=this.tree?.sparse ? [] as Body[] : bodies;
      for (const b of bodies) {
        if (this.tree && !b.moving) {
          this.tree.syncStatic(b);
          continue;
        }
        if (movers!==bodies) movers.push(b);
        b.readPose();
        if (this.tree && this.vehicles.size) this.tree.refit(b);
      }
      if (movers!==bodies && movers.some(b=>b.kinematic || !this.rest.sleeping(b))) this.unchanged=undefined;
      else this.watchRest(bodies);
      for (const b of movers) {
        if (!b.inverseMass || this.rest.sleeping(b)) continue;
        if (b.player) {
          const acceleration = (b.grounded ? 60 : 20) * stepTime;
          const support = b.supportId && this.bodies.get(b.supportId);
          const ride = new Vector3();
          if (support && support.object.visible) {
            const foot = b.center.clone().sub(support.center);
            foot.y -= b.extent.y;
            ride.copy(support.contactSpin).cross(foot).add(support.contactVelocity);
            if (Math.abs(b.velocity.y - b.ride.y) < .2) b.velocity.y = ride.y;
            b.velocity.x += ride.x - b.ride.x;
            b.velocity.z += ride.z - b.ride.z;
          }
          b.ride.copy(ride);
          b.velocity.x += clamp(vx + ride.x - b.velocity.x, acceleration);
          b.velocity.z += clamp(vz + ride.z - b.velocity.z, acceleration);
        }
        b.velocity.y -= (this.project.physics?.gravity ?? 12) * (b.node.body?.gravityScale ?? 1) * stepTime;
        if (b.force.lengthSq()) b.impulse(b.force.clone().multiplyScalar(stepTime), b.forcePoint?.clone().sub(b.center));
        if (b.torque.lengthSq()) b.spin.addScaledVector(b.inertia(b.torque), stepTime);
      }
      this.fluids.step(movers,this.project.physics?.gravity ?? 12,stepTime,b=>this.rest.wake(b),stats,this.tree);
      for (const vehicle of this.vehicles.values()) {
        vehicle.step(stepTime, (start, axis, distance, a) =>
          this.cast(start, axis, distance, { ignore: a.node.id, mask: a.mask }, a),
        this.bodies, b => this.rest.wake(b));
      }
      for (const joint of this.constraints.values()) joint.beginStep(stepTime);
      for (const spring of this.springs) spring.solve(stepTime);
      for (const b of movers) {
        if (!b.moving || this.rest.sleeping(b)) continue;
        b.integrate(stepTime);
        if (b.player) {
          const ratio = Math.max(1, Math.hypot(b.center.x, b.center.z) / this.project.radius);
          b.center.x /= ratio;
          b.center.z /= ratio;
        }
      }
      this.solve(bodies,movers,stepTime);
      if(revision!==this.revision)return;
      if (this.softBodies.size) SoftBody.step(this.softBodies.values(),stepTime,bodies,this.rest,stats,this.tree);
      afterStep?.();
    }
    if(revision!==this.revision)return;
    for (const soft of this.softBodies.values()) soft.sync();
  }
}
