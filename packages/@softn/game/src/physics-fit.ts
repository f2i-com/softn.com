import { Euler, Quaternion, Vector3 } from 'three';
import { authored, editableSkin, restFrames, segment, skinClouds, type RagdollSkin, type Segment } from './physics-fit-geometry';
import { colliderCenter } from './physics-collider';
import type { GameNode, Vec3 } from './project';
import type { JointSettings } from './physics';
import type { RagdollBinding, RagdollLink } from './physics-skin';

export interface RagdollFitOptions {
  /** Defaults to the editable rig. Use readRagdollSkin for imported glTF. */
  skin?: RagdollSkin;
  /** Skip weighted points and fit the bone segments only. */
  source?: 'skin' | 'bones';
  /** Multiplier for the fitted envelope. Default 1. */
  size?: number;
  /** Target combined mass in kg. Defaults to the original mass on refit. */
  totalMass?: number;
  /** Anatomical mode recognizes limb names and uses the joint plane. */
  joints?: 'anatomical' | 'cone';
  /** Refits keep manual tuning by default. */
  preserveEdits?: boolean;
}

interface History {
  bone:number;
  geometry?:string;
  joint?:string;
  mass?:number;
  damping?:number;
}

export interface RagdollFit {
  source: 'skin' | 'bones';
  size: number;
  joints: 'anatomical' | 'cone';
  /** Distinguish moving the skin alone from manually moving a collider. */
  origin?: Vec3;
  /** Only fields written by the fitter are eligible for future updates. */
  history: History[];
}

export interface RagdollFitReport {
  weighted: number;
  fallback: number;
  skipped: number[];
  preserved: number[];
  totalMass: number;
}

const range = (x: number, min:number,max:number) => Number.isFinite(x) && x >= min && x <= max;

export function validateFit(fit: RagdollFit,count: number) {
  const seen = new Set<number>();
  if (!fit || !['skin','bones'].includes(fit.source) || !['anatomical','cone'].includes(fit.joints) ||
    !range(fit.size,.5,1.5) || !Array.isArray(fit.history) || fit.history.length > count ||
    (fit.origin !== undefined && (!Array.isArray(fit.origin) || fit.origin.length !== 3 ||
       !Array.from(fit.origin).every(n => range(n,-10000,10000))))) {
    throw new Error('Invalid ragdoll fit settings.');
  }
  for (const h of fit.history) {
    if (!h || !Number.isInteger(h.bone) || !range(h.bone,0,count-1) || seen.has(h.bone) ||
      (h.geometry !== undefined && (typeof h.geometry !== 'string' || h.geometry.length > 1024)) ||
      (h.joint !== undefined && (typeof h.joint !== 'string' || h.joint.length > 1024)) ||
      (h.mass !== undefined && !range(h.mass,.01,10000)) ||
      (h.damping !== undefined && !range(h.damping,0,100))) throw new Error('Invalid ragdoll fit history.');
    seen.add(h.bone);
  }
}

function volume({ shape,scale:[x,y,z] }:Segment) {
  if (shape === 'box') return x*y*z;
  const r = x/2;
  return Math.PI*r*r * (shape === 'sphere' ? 4*r/3 : y - 2*r/3);
}

function localRotation(node: GameNode) {
  const [x,y,z] = node.rotation.map(n => n*Math.PI/180);
  return new Quaternion().setFromEuler(new Euler(x,y,z));
}

function center(node: GameNode) {
  const p = new Vector3(...node.position);
  if (node.body?.colliders) p.add(new Vector3(...colliderCenter(node.body.colliders)).applyQuaternion(localRotation(node)));
  if (node.model?.center && !node.body?.colliders) {
    p.add(new Vector3(...node.model.center).multiply(new Vector3(...node.scale)).applyQuaternion(localRotation(node)));
  }
  return p;
}

function localPoint(node: GameNode, point: Vector3) {
  return point.clone().sub(center(node)).applyQuaternion(localRotation(node).invert()).toArray();
}

function geometryKey(node: GameNode, origin: Vec3) {
  // Translation of a whole prefab should not mark all its parts as edited.
  const offset = node.position.map((n,i) => Math.round((n-origin[i])*1e7));
  return JSON.stringify([node.kind,offset,node.rotation,node.scale,node.body?.shape,node.body?.capsuleRadius]);
}

function jointKey(j?: JointSettings) {
  return j ? JSON.stringify([j.type,j.anchor,j.targetAnchor,j.axis,j.limits,j.swingLimit]) : '-';
}

function anatomicalJoint(part: Segment,parent: Segment, forward: Vector3, node: GameNode, style:RagdollFit['joints']): JointSettings {
  const inverse = localRotation(node).invert();
  const cone = (swingLimit: number, twist: number): JointSettings => ({
    type:'cone',axis:part.direction.clone().applyQuaternion(inverse).toArray(),swingLimit,limits:[-twist,twist],
  });
  if (style === 'cone') return cone(65,40);
  switch (part.region) {
    case 'elbow':
    case 'knee': {
      // Preserve a bent rest pose. For straight limbs use the model's
      // forward direction as the bend plane and reverse it at the knee.
      const bend = parent.direction.clone().cross(part.direction);
      let angle = Math.acos(Math.max(-1,Math.min(1,parent.direction.dot(part.direction)))) * 180/Math.PI;
      if (bend.length() < .08 || angle > 145) {
        bend.copy(part.direction).cross(forward);
        if (part.region === 'knee') bend.negate();
        angle = 0;
      }
      if (bend.lengthSq() < .001) return cone(75,15);
      return { type:'hinge',axis:bend.normalize().applyQuaternion(inverse).toArray(),
        limits:[-5-angle,Math.max(0,140-angle)] };
    }
    case 'head': return cone(38,52);
    case 'torso': return cone(29,31);
    case 'arm': return cone(126,73);
    case 'extremity': return cone(47,32);
    case 'tip': return cone(32,23);
    default: return cone(65,40);
  }
}

function bodyGeometry(p: Segment) {
  const rotation = new Euler().setFromQuaternion(p.rotation);
  const angles: Vec3 = [rotation.x*180/Math.PI,rotation.y*180/Math.PI,rotation.z*180/Math.PI];
  const kind: GameNode['kind'] = p.shape === 'capsule' ? 'cylinder' : p.shape;
  return { kind,position:p.center.toArray(),rotation:angles,scale:p.scale };
}

function fitBodies(owner:GameNode, links:RagdollLink[], options:RagdollFitOptions, existing?:readonly GameNode[]) {
  const { heads,tails } = restFrames(owner);
  const model = owner.model!, joints = model.joints!;
  const previous = existing ? owner.ragdoll?.fit : undefined;
  const settings: RagdollFit = { size:options.size ?? previous?.size ?? 1, source:options.source ?? previous?.source ?? 'skin',
    joints:options.joints ?? previous?.joints ?? 'anatomical', origin:[...owner.position], history:[] };
  validateFit(settings,joints.length);
  if ((options.preserveEdits !== undefined && typeof options.preserveEdits !== 'boolean') ||
      (options.totalMass !== undefined && !range(options.totalMass,.01,10000))) throw new Error('Check the requested ragdoll mass or edit settings.');
  const clouds = skinClouds(owner,settings.source === 'skin' ? options.skin ?? editableSkin(owner) : undefined);
  const report: RagdollFitReport = { weighted:0, fallback:0, skipped:[], preserved:[], totalMass:0 };
  const ownerX = new Vector3(1,0,0).transformDirection(authored(owner));
  const forward = new Vector3(0,0,1).transformDirection(authored(owner));
  const bodies: GameNode[] = [], byId = new Map(existing?.map(n => [n.id,n]));
  const fitted = new Map<number,{ node: GameNode; part:Segment; tendency:number }>();
  const adjustable: { node:GameNode; tendency:number; stamp:History }[] = [];
  let fixedMass = 0, original = 0;
  for (const link of [...links].sort((a,b) => a.bone-b.bone)) {
    const { bone:i,body:id } = link;
    const old = byId.get(id);
    const prior = previous?.history.find(h => h.bone === i);
    if (!joints[i] || (existing && (!old || old.body?.type !== 'dynamic'))) throw new Error('Check the ragdoll driver on bone ' + i + '.');
    const p = segment(i,model.bones[i],heads[i],tails[i],clouds[i],settings.size,ownerX);
    if (!p) {
      report.skipped.push(i);
      if (old) {
        fixedMass += old.body!.mass ?? 1;
        original += old.body!.mass ?? 1;
      }
      continue;
    }
    const keep = !!old && options.preserveEdits !== false;
    const locked = !!old && (!!old.body!.colliders || !['box','sphere','cylinder'].includes(old.kind));
    const keepShape = locked || (keep && prior?.geometry !== geometryKey(old!,owner.position) &&
      (!previous?.origin || prior?.geometry !== geometryKey(old!,previous.origin)));
    const keepMass = keep && (!prior?.mass || prior.mass !== old!.body!.mass);
    const keepDamping = keep && (!prior?.damping || prior.damping !== old!.body!.angularDamping);
    const node: GameNode = old ? { ...old,body:{ ...old.body! } } : {
      id, name: ('Body · ' + (model.bones[i] || 'Bone ' + (i+1))).slice(0,80),
      color:'#49cdb6',role:'scenery',roughness:.6,metalness:0,...bodyGeometry(p),
      body:{ type:'dynamic',layer:2,mask:253,friction:.6 },
    };
    const body = node.body!;
    const stamp: History = { bone:i };
    if (!keepShape) {
      Object.assign(node,bodyGeometry(p));
      body.shape = p.shape;
      delete body.capsuleRadius;
      stamp.geometry = geometryKey(node,owner.position);
    }
    let parent = joints[i].parent;
    while (parent >= 0 && !fitted.has(parent)) parent = joints[parent].parent;
    const attached = fitted.get(parent);
    // A terminal paw or boot can stand in for the entire lower limb in
    // stylized rigs. A separately named hand or foot keeps its own socket.
    if (settings.joints === 'anatomical' && attached) {
      if (/paw/i.test(model.bones[i]) && attached.part.region === 'arm') p.region = 'elbow';
      if (/boot/i.test(model.bones[i]) && /leg|thigh/i.test(model.bones[parent])) p.region = 'knee';
    }
    const previousJoint = old?.body?.joint;
    const keepJoint = !!old && ((keep && prior?.joint !== jointKey(previousJoint)) ||
      (!!previousJoint && previousJoint.target !== attached?.node.id) || !!body.lockRotation);
    if (attached && !keepJoint) {
      const limits = anatomicalJoint(p,attached.part,forward,node,settings.joints);
      body.joint = { ...previousJoint, swingLimit:undefined, ...limits,
        target:attached.node.id, anchor:localPoint(node,heads[i]),targetAnchor:localPoint(attached.node,heads[i]) };
    } else if (old && previousJoint) {
      // Preserve hand-authored world anchors and axes if the fitted body
      // changed origin or orientation, including a refit of its parent.
      const restore = (was: GameNode,now: GameNode,offset:Vec3 | undefined) =>
        localPoint(now,new Vector3(...(offset ?? [0,0,0] as Vec3)).applyQuaternion(localRotation(was)).add(center(was)));
      body.joint = { ...previousJoint };
      if (!keepShape) {
        body.joint.anchor = restore(old,node,previousJoint.anchor);
        if (previousJoint.axis || ['cone','hinge','slider'].includes(previousJoint.type)) {
          body.joint.axis = new Vector3(...(previousJoint.axis ?? [0,1,0] as Vec3)).applyQuaternion(localRotation(old))
            .applyQuaternion(localRotation(node).invert()).toArray();
        }
      }
      if (attached && previousJoint.target === attached.node.id) {
        const target = byId.get(attached.node.id)!;
        if (target.position !== attached.node.position || target.rotation !== attached.node.rotation) {
          body.joint.targetAnchor = restore(target,attached.node,previousJoint.targetAnchor);
        }
      }
    }
    if (!keepJoint) stamp.joint = jointKey(body.joint);

    // Volume estimates dominate, with a bounded adjacent mass ratio so
    // tiny fingers or sensors do not destabilize the iterative solver.
    const distribution = { head:.52, torso:1.38, arm:1, knee:.88, elbow:.82, extremity:.7, tip:.45, limb:1 };
    let tendency = Math.pow(volume(p),.75) * (settings.joints === 'anatomical' ? distribution[p.region] : 1);
    if (attached) tendency = Math.max(attached.tendency/5,Math.min(attached.tendency*5,tendency));
    if (keepMass) fixedMass += body.mass ?? 1;
    else adjustable.push({ node,tendency,stamp });
    if (!keepDamping) {
      const slender = p.scale[1] / Math.max(p.scale[0],p.scale[2]);
      stamp.damping = body.angularDamping = Math.min(2.1,.72 + .115*slender + (p.region === 'tip' ? .52 : 0));
    }
    if (keepShape || keepMass || keepJoint || keepDamping) report.preserved.push(i);
    if (!keepShape) {
      if (p.samples) report.weighted++;
      else report.fallback++;
    }
    settings.history.push(stamp);
    fitted.set(i,{ node,part:p,tendency });
    bodies.push(node);
    original += old ? old.body!.mass ?? 1 : Math.max(.3,Math.min(8,p.length*2.5));
  }
  if (!bodies.length) throw new Error('Select a rest segment between 0.01 and 100 world units long.');
  const available = (options.totalMass ?? original) - fixedMass;
  const reserve = adjustable.length * .01;
  if (available < reserve - 1e-9 || (!adjustable.length && Math.abs(available) > 1e-8)) {
    throw new Error('The total mass must leave at least 0.01 kg per adjustable body after manual masses.');
  }
  const sum = adjustable.reduce((s,item) => s + item.tendency,0);
  for (const { node,tendency,stamp } of adjustable) {
    stamp.mass = node.body!.mass = .01 + Math.max(0,available - reserve) * tendency/sum;
  }
  report.totalMass = fixedMass + Math.max(0,available);
  const ragdoll: RagdollBinding = {
    ...(existing ? owner.ragdoll : { weight:1,hideBodies:true,inheritVelocity:1 }),
    links:existing ? links : links.filter(link => fitted.has(link.bone)),fit:settings,
  };
  return { bodies,ragdoll,report };
}

/** Generate a physical skeleton, using skin influences where available. */
export function createSkinnedRagdoll(owner:GameNode,prefix = owner.id.slice(0,60)+'-body',
    bones?:number[],options:RagdollFitOptions = {}) {
  const joints = owner.model?.joints;
  if (!joints?.length) throw new Error('Bind a skeleton before adding a skinned ragdoll.');
  const selected = new Set(bones ?? joints.map((_,i) => i));
  if (!/^[\w-]{1,75}$/.test(prefix) || [...selected].some(i => !Number.isInteger(i) || !joints[i])) {
    throw new Error('Check the ragdoll ID prefix and bone indices.');
  }
  const links = [...selected].sort((a,b) => a-b).map(bone => ({ bone, body:prefix+'-'+bone }));
  return fitBodies(owner,links,options);
}

/** Refit an existing binding atomically. An untracked body is considered
 * manually tuned. Reset preserveEdits explicitly to replace its settings. */
export function refitSkinnedRagdoll(owner:GameNode,nodes:readonly GameNode[],options:RagdollFitOptions = {}) {
  if (!owner.ragdoll || !nodes.some(n => n.id === owner.id)) throw new Error('Select a linked ragdoll in this scene.');
  const result = fitBodies(owner,owner.ragdoll.links,options,nodes);
  const fitted = new Map(result.bodies.map(n => [n.id,n]));
  const updated = nodes.map(n => n.id === owner.id ? { ...owner,ragdoll:result.ragdoll } : fitted.get(n.id) ?? n);
  return { ...result,nodes:updated };
}
