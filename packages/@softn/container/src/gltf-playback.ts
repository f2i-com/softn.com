import type * as Three from 'three';
import { SkinDetail, type SkinLevel } from './skin-detail';

function validRow(q:unknown):q is number[] {
  if(!Array.isArray(q) || (q.length!==5 && q.length!==11) || !Number.isInteger(q[0]) ||
    q[0]<0 || q[0]>=256)return false;
  for(let i=1;i<q.length;i++)if(!Number.isFinite(q[i]) || Math.abs(q[i])>(i<5?1:10000))return false;
  return true;
}

/** Held by one loadGLTF group. A sample can arrive before the GLTFLoader finishes. */
export class GltfPlayback {
  private readonly skins: Three.SkinnedMesh[] = [];
  private root?: Three.Object3D;
  private mixer?: Three.AnimationMixer;
  private action?: Three.AnimationAction;
  private bones: { bone: Three.Bone; rest: Three.Quaternion; position: Three.Vector3; scale: Three.Vector3 }[] = [];
  private clip = -1;
  private time = 0;
  private pose: number[][] = [];
  private detail?:SkinDetail;
  private level:SkinLevel=0;

  instantiate(THREE: typeof Three, template: Three.Object3D) {
    // Object3D.clone() shares the skeleton's original bones. Rebind each skin to
    // this instance while continuing to share immutable meshes and textures.
    const root = template.clone(true);
    const copies = new Map<Three.Object3D, Three.Object3D>();
    function pair(source: Three.Object3D, clone: Three.Object3D) {
      copies.set(source, clone);
      source.children.forEach((child, i) => pair(child, clone.children[i]));
    }
    pair(template, root);
    for (const [source, clone] of copies) {
      if ((clone as Three.Bone).isBone) {
        this.bones.push({ bone: clone as Three.Bone, rest: clone.quaternion.clone(),
          position: clone.position.clone(), scale: clone.scale.clone() });
      }
      if (!(clone as Three.SkinnedMesh).isSkinnedMesh) continue;
      const original = source as Three.SkinnedMesh;
      const skin = original.skeleton.clone();
      skin.bones = original.skeleton.bones.map(bone => copies.get(bone) as Three.Bone);
      (clone as Three.SkinnedMesh).bind(skin, original.bindMatrix);
      if (clone.frustumCulled) this.skins.push(clone as Three.SkinnedMesh);
    }
    this.root = root;
    this.detail=new SkinDetail(THREE,root);
    if(this.level)this.detail.set(this.level);
    if (root.animations.length) this.mixer = new THREE.AnimationMixer(root);
    this.apply();
    return root;
  }

  sample(clip: unknown, time: unknown, pose: unknown) {
    if (typeof clip !== 'number' || !Number.isSafeInteger(clip) || clip < -1 ||
        typeof time !== 'number' || !Number.isFinite(time) || time < 0) return;
    if (pose != null && (!Array.isArray(pose) || pose.length > 256 || !pose.every(validRow))) return;
    this.clip = clip;
    this.time = time;
    this.pose = pose ? (pose as number[][]).slice() : [];
    this.apply();
  }

  setDetail(level:unknown) {
    if((level!==0 && level!==1 && level!==2) || this.level===level)return;
    this.level=level;
    this.detail?.set(level);
  }

  /** Delta rows are absolute local offsets with the same bone order as the
   * last full pose. Validate the entire update before touching any bone. */
  patch(time:unknown,updates:unknown) {
    if(this.clip!==-1 || typeof time!=='number' || !Number.isFinite(time) || time<0 ||
       !Array.isArray(updates) || updates.length>this.pose.length)return;
    let previous=-1;
    for(const change of updates) {
      if(!Array.isArray(change) || change.length!==2 || !Number.isInteger(change[0]) ||
        change[0]<=previous || !validRow(change[1]) || this.pose[change[0]]?.[0]!==change[1][0]) return;
      previous=change[0];
    }
    this.time=time;
    for(const [slot,row] of updates) {
      this.pose[slot]=row;
      if(this.root)this.writeBone(row);
    }
    if(this.root)this.culling();
  }

  private writeBone(q:number[]) {
    const joint=this.bones[q[0]];
    if(!joint)return;
    joint.bone.quaternion.fromArray(q,1).normalize().premultiply(joint.rest);
    if(q.length===11) {
      joint.bone.position.fromArray(q,5).add(joint.position);
      joint.bone.scale.fromArray(q,8).multiply(joint.scale);
    } else {
      joint.bone.position.copy(joint.position);
      joint.bone.scale.copy(joint.scale);
    }
  }

  private culling() {
    // Translations can move a skin outside the cached bind bounds.
    const translated=this.pose.some(q=>q.length===11 && (q[5] || q[6] || q[7]));
    for(const skin of this.skins)skin.frustumCulled=!translated;
  }

  private apply() {
    if (!this.root) return;
    this.culling();
    const clip = this.root.animations[this.clip];
    if (this.action && this.action.getClip() !== clip) {
      this.action.stop();
      this.action = undefined;
    }
    if (!this.action) {
      for (const { bone, rest, position, scale } of this.bones) {
        bone.quaternion.copy(rest);
        bone.position.copy(position);
        bone.scale.copy(scale);
      }
    }
    if (clip && this.mixer) {
      this.action ??= this.mixer.clipAction(clip).play();
      this.action.time = Math.min(this.time, clip.duration);
      this.mixer.update(0);
    } else {
      for (const q of this.pose)this.writeBone(q);
    }
  }
}
