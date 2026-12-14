import { Matrix4, Quaternion, Vector3, type Object3D } from 'three';
import type { PoseOverlay } from './pose';
import { authored, restFrames } from './physics-fit-geometry';
import { validateFit, type RagdollFit } from './physics-fit';
import { colliderCenter } from './physics-collider';
import type { GameNode, Vec3 } from './project';
import type { PhysicsWorld } from './physics';

export interface RagdollLink {
  /** Playback-order bone index (the index into model.bones). */
  bone: number;
  /** Dynamic body ID. Its authored transform preserves the local bind offset. */
  body: string;
  /** Per-bone multiplier for the overall simulation weight. Default 1. */
  weight?: number;
}

export interface RagdollBinding {
  links: RagdollLink[];
  /** Initial physics influence. Zero keeps the simulation asleep until takeover. */
  weight?: number;
  /** Exclude colliders from rendering while keeping their simulation. Default true. */
  hideBodies?: boolean;
  /** Fraction of animated linear and angular velocity carried into physics. */
  inheritVelocity?: number;
  /** Authoring history used to preserve hand-edited fields on refit. */
  fit?: RagdollFit;
}

const fraction = (x: number) => Number.isFinite(x) && x >= 0 && x <= 1;
const unit = new Vector3(1,1,1);

export function validateRagdolls(nodes: readonly GameNode[]) {
  const used = new Set<string>();
  const ids = new Map(nodes.map(n => [n.id,n]));
  for (const owner of nodes) {
    const r = owner.ragdoll;
    if (r === undefined) continue;
    const joints = owner.model?.joints;
    if (!r || !joints?.length || !Array.isArray(r.links) || !r.links.length || r.links.length > joints.length ||
      (r.weight !== undefined && !fraction(r.weight)) || (r.hideBodies !== undefined && typeof r.hideBodies !== 'boolean')) {
      throw new Error('A skinned ragdoll needs a rest skeleton, one or more body links and a valid weight.');
    }
    if (r.inheritVelocity !== undefined && !fraction(r.inheritVelocity)) throw new Error('Choose velocity inheritance from zero to one.');
    if (r.fit !== undefined) validateFit(r.fit,joints.length);
    const mapped = new Set<number>();
    for (const link of r.links) {
      if (!link || !Number.isInteger(link.bone) || !joints[link.bone] || mapped.has(link.bone) ||
          (link.weight !== undefined && !fraction(link.weight))) {
        throw new Error('Choose each ragdoll bone once and use weights from zero to one.');
      }
      const target = ids.get(link.body);
      if (!target || target === owner || target.role === 'player' || target.body?.type !== 'dynamic' ||
          target.body.sensor || target.body.vehicle || target.ragdoll || used.has(link.body)) {
        throw new Error('Each ragdoll link needs its own solid dynamic body. Check ' + owner.name + '.');
      }
      used.add(link.body);
      mapped.add(link.bone);
    }
  }
}

function bindLinks(owner: GameNode, definitions: ReadonlyMap<string,GameNode>, objects: ReadonlyMap<string,Object3D>) {
  const { frames } = restFrames(owner);
  return owner.ragdoll!.links.map(link => {
    const definition = definitions.get(link.body)!;
    const object = objects.get(link.body)!;
    const offset = authored(definition).invert().multiply(frames[link.bone]);
    const com = definition.body?.colliders ? new Vector3(...colliderCenter(definition.body.colliders)) :
      new Vector3(...(definition.model?.center ?? [0,0,0] as Vec3)).multiply(new Vector3(...definition.scale));
    return { ...link, hidden:!!definition.hidden, object, offset, com, inverse:offset.clone().invert() };
  });
}

/** Keeps the render mesh separate from the physical center of mass. All
 * offsets are measured in the saved bind pose, never in a prior frame. */
export class SkinDriver {
  private readonly links: ReturnType<typeof bindLinks>;
  private readonly inherit: number;
  private prior?: { time:number; frames:Matrix4[] };
  private latest?: { time:number; frames:Matrix4[] };
  private readonly masks = new Map<Object3D,number>();
  private readonly initial: number;
  private from = 0;
  private to = 0;
  private start = 0;
  private duration = 0;
  weight = 0;

  constructor(owner: GameNode, definitions: ReadonlyMap<string,GameNode>, objects: ReadonlyMap<string,Object3D>) {
    this.initial = owner.ragdoll!.weight ?? 1;
    this.inherit = owner.ragdoll!.inheritVelocity ?? 0;
    this.links = bindLinks(owner,definitions,objects);
    if (owner.ragdoll!.hideBodies !== false) for (const { object } of this.links) {
      object.traverse(part => {
        this.masks.set(part,part.layers.mask);
        part.layers.mask = 0;
      });
    }
  }

  dispose() {
    for (const [part,mask] of this.masks) part.layers.mask = mask;
    this.masks.clear();
  }

  reset() {
    this.latest = this.prior = undefined;
    this.duration = 0;
    this.from = this.to = this.weight = this.initial;
    this.enabled(this.initial > 0);
  }

  private enabled(active: boolean) {
    for (const { object,hidden } of this.links) object.visible = active && !hidden;
  }

  get tracking() { return this.inherit > 0 && !this.weight && !this.to; }

  record(time:number,frames:Matrix4[]) {
    if (this.latest?.time !== time) this.prior = this.latest;
    this.latest = { time,frames };
  }

  update(time: number) {
    if (!this.duration) return;
    const alpha = Math.min(1,Math.max(0,(time - this.start) / this.duration));
    this.weight = this.from + (this.to - this.from) * alpha;
    if (alpha === 1) {
      this.duration = 0;
      this.weight = this.to;
      if (!this.weight) this.enabled(false);
    }
  }

  set(physics: PhysicsWorld, time: number, weight: number, fade: number, capture: () => Matrix4[],
      impulse?: Vec3, bone?: number) {
    if (!fraction(weight) || !Number.isFinite(fade) || fade < 0 || fade > 300 ||
        (impulse !== undefined && (!Array.isArray(impulse) || impulse.length !== 3 ||
          !Array.from(impulse).every(n => Number.isFinite(n) && Math.abs(n) <= 10000)))) return false;
    const hit = bone === undefined ? this.links[0] : this.links.find(link => link.bone === bone);
    if (!hit || (impulse && hit.hidden)) return false;
    if (!this.weight && !this.to && weight > 0) {
      // Preserve the current animation pose at handoff, including IK.
      const frames = capture();
      for (const { object, bone, inverse, body, com } of this.links) {
        const transform = frames[bone].clone().multiply(inverse);
        const velocity = new Vector3(), spin = new Vector3();
        if (Math.abs(transform.determinant()) > 1e-12) {
          transform.decompose(object.position,object.quaternion,new Vector3());
          object.quaternion.normalize();
          // A hook can release between two renders. Use the last pair of
          // distinct visual samples unless the hook has moved a target.
          const useCurrent = this.latest && time > this.latest.time && !this.latest.frames[bone].equals(frames[bone]);
          const before = useCurrent ? this.latest : this.prior;
          const dt = (useCurrent ? time : this.latest?.time ?? time) - (before?.time ?? time);
          if (before && dt > 1e-5 && dt <= .101) {
            const prev = before.frames[bone].clone().multiply(inverse);
            const start = new Vector3(), q = new Quaternion();
            if (Math.abs(prev.determinant()) > 1e-12) {
              prev.decompose(start,q,new Vector3());
              q.normalize();
              start.add(com.clone().applyQuaternion(q));
              velocity.copy(com).applyQuaternion(object.quaternion).add(object.position).sub(start);
              // Timeline seeks and teleports do not represent motion.
              if (velocity.length() > 150 * dt) velocity.setScalar(0);
              velocity.multiplyScalar(this.inherit / dt);
              const delta = object.quaternion.clone().multiply(q.invert()).normalize();
              spin.set(delta.x,delta.y,delta.z);
              const angle = 2*Math.atan2(spin.length(),Math.abs(delta.w));
              spin.setLength(Math.sign(delta.w || 1) * Math.min(50,angle/dt) * this.inherit);
            }
          }
        }
        physics.setVelocity(body,velocity.toArray());
        physics.setAngularVelocity(body,spin.toArray());
      }
      this.latest = this.prior = undefined;
      this.enabled(true);
    }
    this.start = time;
    this.from = this.weight;
    this.to = weight;
    this.duration = fade;
    if (!fade || weight === this.weight) {
      this.duration = 0;
      this.weight = weight;
      this.enabled(weight > 0);
    }
    if (impulse) physics.impulse(hit.body,impulse);
    return true;
  }

  overlay(): PoseOverlay | undefined {
    if (!this.weight) return;
    const targets = new Map<number,{ world:Matrix4; weight:number }>();
    for (const { object,offset,bone,weight } of this.links) {
      if (!object.visible) continue;
      const world = new Matrix4().compose(object.position,object.quaternion,unit).multiply(offset);
      targets.set(bone,{ world, weight:this.weight * (weight ?? 1) });
    }
    return targets.size ? { targets } : undefined;
  }
}
