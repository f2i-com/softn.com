import * as THREE from 'three';
import { setModelDetail } from './model';
import type { GameNode } from './project';

export interface AnimationRates {
  /** Pose refreshes per second at medium distance. */
  medium:number;
  /** Pose refreshes per second for small characters. */
  far:number;
  /** Zero freezes the last off-camera pose until it becomes visible again. */
  offscreen:number;
}
export const defaultAnimationRates:Readonly<AnimationRates>=Object.freeze({medium:24,far:10,offscreen:3});
export function validAnimationRates(value:unknown):value is AnimationRates {
  if(!value || typeof value!=='object')return false;
  const {medium,far,offscreen}=value as AnimationRates;
  return Number.isInteger(medium) && medium>=1 && medium<=60 &&
    Number.isInteger(far) && far>=1 && far<=medium &&
    Number.isInteger(offscreen) && offscreen>=0 && offscreen<=far;
}

export interface AnimationStats {
  full:number; medium:number; far:number; offscreen:number;
  /** Number of visual pose samples requested and deferred at the last step. */
  sampled:number; skipped:number;
}

type Level=0|1|2|3;
interface Member {
  phase:number;
  level?:Level;
  bucket:number;
  last?:THREE.Object3D;
}

// Offset the time buckets so a crowd does not update in lockstep.
function phase(id:string) {
  let seed=2166136261;
  for(let i=0;i<id.length;i++)seed=Math.imul(16777619,seed^id.charCodeAt(i));
  return ((seed^(seed>>>16))&65535)/65536;
}

/** Manages visual skin detail independently of clip clocks, gameplay poses,
 * markers, animation trees, physics, and root motion. Re-entering the
 * frustum or switching bands always forces a sample of the current time. */
export class AnimationLOD {
  readonly stats:AnimationStats={full:0,medium:0,far:0,offscreen:0,sampled:0,skipped:0};
  private members=new Map<string,Member>();
  private rates:Readonly<AnimationRates>=defaultAnimationRates;
  private bias=1;
  private time=0;
  private camera?:THREE.Camera;
  private sphere=new THREE.Sphere();
  private clip=new THREE.Matrix4();
  private frustum=new THREE.Frustum();

  sync(nodes:GameNode[],enabled:boolean,rates:Readonly<AnimationRates>=defaultAnimationRates,bias=1) {
    if(!validAnimationRates(rates))throw new Error('Check character animation rates.');
    for(const m of this.members.values())if(m.last)setModelDetail(m.last,0);
    this.members.clear();
    this.rates=rates;
    this.bias=bias;
    if(enabled)for(const n of nodes) {
      if(!n.model || n.fixedDetail || n.ragdoll || n.role==='player' || !n.model.bones.length)continue;
      this.members.set(n.id,{phase:phase(n.id),bucket:0});
    }
  }

  reset() {
    for(const m of this.members.values())m.level=undefined;
    this.time=0;
  }

  begin(camera:THREE.Camera,seconds:number) {
    const stats=this.stats;
    stats.full=stats.medium=stats.far=stats.offscreen=stats.sampled=stats.skipped=0;
    if(!this.members.size)return;
    if(seconds<this.time)this.reset();
    this.time=seconds;
    camera.updateWorldMatrix(true,false);
    this.camera=camera;
    this.clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.clip);
  }

  private band(node:GameNode,object:THREE.Object3D,previous?:Level):Level {
    if(!object.visible)return 3;
    const model=node.model!,camera=this.camera!;
    const {center}=this.sphere;
    if(model.center)center.fromArray(model.center).multiply(object.scale).applyQuaternion(object.quaternion).add(object.position);
    else center.copy(object.position);
    const size=model.size,scale=object.scale;
    const span=Math.hypot(size[0]*scale.x,size[1]*scale.y,size[2]*scale.z);
    // The authored bounds describe a bind pose. Leave room for moving limbs.
    if(!span)return 0;
    this.sphere.radius=.75*span;
    if(!this.frustum.intersectsSphere(this.sphere))return 3;
    const perspective=camera.projectionMatrix.elements[15]===0;
    const depth=perspective ? -center.applyMatrix4(camera.matrixWorldInverse).z : 1;
    if(perspective && depth<=this.sphere.radius)return 0;
    const coverage=.5*span*this.bias*Math.abs(camera.projectionMatrix.elements[5])/depth;
    // Separate enter / leave thresholds avoid rapidly switching meshes at a boundary.
    if(coverage>=(previous===0 ? .19 : .22))return 0;
    return coverage>=(previous===1 ? .065 : .08) ? 1 : 2;
  }

  sample(node:GameNode,object:THREE.Object3D) {
    const m=this.members.get(node.id);
    const stats=this.stats;
    if(!m) {
      if(node.model?.bones.length){stats.full++;stats.sampled++;}
      return true;
    }
    const band=this.band(node,object,m.level);
    if(band===0)stats.full++;
    else if(band===1)stats.medium++;
    else if(band===2)stats.far++;
    else stats.offscreen++;
    const changed=band!==m.level || object!==m.last;
    if(changed) {
      setModelDetail(object,band===0?0:band===1?1:2);
      m.level=band;
      m.last=object;
    }
    const rate=band===1 ? this.rates.medium : band===2 ? this.rates.far : this.rates.offscreen;
    const bucket=Math.floor(this.time*rate+m.phase);
    if(!changed && band!==0 && bucket===m.bucket) {
      stats.skipped++;
      return false;
    }
    m.bucket=bucket;
    stats.sampled++;
    return true;
  }
}
