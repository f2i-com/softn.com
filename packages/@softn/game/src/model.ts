import * as THREE from 'three';
import type { Turn } from './turn';
import { SkinDetail, type SkinLevel } from '../../container/src/skin-detail';
import { extractSkinChannels, sampleSkinClip, validateSkinChannels, type SkinChannel } from './clip-skin';
import { solveConstraints, validateConstraints, type JointBind, type PoseConstraint, type PoseOverlay } from './pose';
import type { GameNode, Vec3 } from './project';

export interface ModelAsset {
  /** Self-contained glTF 2 JSON, moved into the archive's models/ folder for play. */
  source: string;
  /** An identical model already stored under this node ID in the game archive. */
  archiveId?:string;
  clips: { name: string; duration: number; channels?: SkinChannel[] }[];
  bones: string[];
  joints?: JointBind[];
  armature?: number[];
  size: Vec3;
  center?: Vec3;
}
export interface PoseKey {
  bone: number;
  time: number;
  rotation: Vec3;
  /** Offset from bind position in the parent's coordinates. Defaults to zero. */
  translation?: Vec3;
  /** Per-axis multiplier of the bind scale. Defaults to one. */
  scale?: Vec3;
}
export interface AnimationSettings {
  /** -1 uses the authored bone tracks instead of a bundled clip. */
  clip: number;
  duration: number;
  time: number;
  speed: number;
  loop: boolean;
  playing: boolean;
  keys: PoseKey[];
  constraints?: PoseConstraint[];
}

export function createAnimation(model: ModelAsset): AnimationSettings {
  return { clip: model.clips.length ? 0 : -1, duration: 2, time: 0,
    speed: 1, loop: true, playing: !!model.clips.length, keys: [] };
}

export function clipLength(model: ModelAsset, animation: AnimationSettings) {
  return model.clips[animation.clip]?.duration ?? animation.duration;
}

const finite = (n: number, min: number, max: number) => Number.isFinite(n) && n >= min && n <= max;
const label = (name: string) => typeof name === 'string' && name.length <= 128;
const tuple = (v: Vec3, min: number, max: number) =>
  Array.isArray(v) && v.length === 3 && v.every(n => finite(n, min, max));

export function validateModel(model?: ModelAsset, animation?: AnimationSettings) {
  if (!model || typeof model.source !== 'string' || model.source.length > 16 * 1024 * 1024 ||
      (model.archiveId!==undefined && (typeof model.archiveId!=='string' || !/^[\w-]{1,80}$/.test(model.archiveId))) ||
      !Array.isArray(model.clips) || model.clips.length > 256 ||
      model.clips.some(c => !c || !label(c.name) || !finite(c.duration, 0, 86400)) ||
      !Array.isArray(model.bones) || model.bones.length > 256 || !model.bones.every(label) ||
      !tuple(model.size, 0, 100000) || (model.center !== undefined && !tuple(model.center, -100000, 100000))) {
    throw new Error('Invalid or oversized glTF model.');
  }
  const a = animation;
  if (a !== undefined && (!a || !Number.isInteger(a.clip) || a.clip < -1 || a.clip >= model.clips.length ||
      !finite(a.time, 0, 86400) || !finite(a.duration, 0.1, 300) || !finite(a.speed, 0, 8) ||
      typeof a.playing !== 'boolean' || typeof a.loop !== 'boolean' || !Array.isArray(a.keys) || a.keys.length > 1024 ||
      a.keys.some(k => !k || !Number.isInteger(k.bone) || k.bone < 0 || k.bone >= model.bones.length ||
        !finite(k.time, 0, a.duration) || !tuple(k.rotation, -3600, 3600) ||
        (k.translation !== undefined && !tuple(k.translation, -10000, 10000)) ||
        (k.scale !== undefined && !tuple(k.scale, -10000, 10000))))) {
    throw new Error('Invalid animation or bone keyframe.');
  }
  validateConstraints(model,a?.constraints,a?.duration);
  if (!validateSkinChannels(model.clips,model.joints?.length ?? 0)) throw new Error('Invalid glTF bone animation channels.');
}

export function animationTime(model: ModelAsset, settings: AnimationSettings, seconds: number) {
  const duration = clipLength(model, settings);
  if (!duration) return 0;
  if (!settings.playing) return Math.min(settings.time, duration);
  const t = settings.time + seconds * settings.speed;
  return settings.loop ? t % duration : Math.min(t, duration);
}

// Only the numeric pose packet escapes the sampler. Reuse the interpolation
// temporaries across bones, including when a crowd shares one authored rig.
const angles = new THREE.Euler();
const between = new THREE.Quaternion();

function rotation(v: Vec3, out: THREE.Quaternion) {
  const rad = Math.PI / 180;
  return out.setFromEuler(angles.set(v[0] * rad, v[1] * rad, v[2] * rad));
}

/** Each key's rotation as it was last worked out, with the angles it came from: an edit in place is seen. */
const turned = new WeakMap<Vec3, [x: number, y: number, z: number, turn: THREE.Quaternion]>();
function keyRotation(v: Vec3) {
  let kept = turned.get(v);
  if (!kept) turned.set(v, kept = [NaN, NaN, NaN, new THREE.Quaternion()]);
  if (kept[0] !== v[0] || kept[1] !== v[1] || kept[2] !== v[2]) {
    rotation(v, kept[3]);
    kept[0] = v[0]; kept[1] = v[1]; kept[2] = v[2];
  }
  return kept[3];
}

interface PoseRange { bone: number; before?: PoseKey; after?: PoseKey }

/** Rotation-only tracks keep the original [index,qx,qy,qz,qw] packet.
 * Extended samples append the XYZ translation and scale relative to bind. */
export function samplePose(keys: PoseKey[], time: number): number[][] {
  // Bone indices are bounded by the rig. Preserve first-seen track order and
  // read the live keys each time so in-place timeline edits take effect.
  const byBone: PoseRange[] = [], tracks: PoseRange[] = [];
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    let track = byBone[key.bone];
    if (!track) {
      track = byBone[key.bone] = { bone: key.bone };
      tracks.push(track);
    }
    if (key.time <= time) {
      if (!track.before || track.before.time <= key.time) track.before = key;
    } else if (!track.after || track.after.time > key.time) track.after = key;
  }
  const pose: number[][] = [];
  for (const { bone, before, after } of tracks) {
    const a = (before ?? after)!, b = after ?? a;
    const t = b.time === a.time ? 0 : (time - a.time) / (b.time - a.time);
    const from = keyRotation(a.rotation);
    const q = (t ? between.copy(from).slerp(keyRotation(b.rotation), t) : from) as Turn;
    const sample = [bone, q._x, q._y, q._z, q._w];
    if (a.translation || b.translation || a.scale || b.scale) {
      for (const channel of ['translation', 'scale'] as const) {
        const fallback = channel === 'scale' ? 1 : 0;
        for (let i = 0; i < 3; i++) {
          const start = a[channel]?.[i] ?? fallback;
          sample.push(start + ((b[channel]?.[i] ?? fallback) - start) * t);
        }
      }
    }
    pose.push(sample);
  }
  return pose;
}

// Game Studio compiles just the guest branch into sdk.js. GLTFLoader stays in
// the renderer, with no add-on dependency to resolve in the virtual filesystem.
declare const __SOFTN_GAME_GUEST__: boolean;

export async function parseModel(source: string) {
  const { GLTFLoader } = typeof __SOFTN_GAME_GUEST__ !== 'undefined' && __SOFTN_GAME_GUEST__
    ? { GLTFLoader: null }
    : await import('three/examples/jsm/loaders/GLTFLoader.js');
  if (!GLTFLoader) throw new Error('Parse models in the editor before exporting.');
  const manager = new THREE.LoadingManager();
  manager.setURLModifier(url => {
    if (!/^data:(application\/(octet-stream|gltf-buffer)|image\/(png|jpeg|webp));base64,/i.test(url)) {
      throw new Error('A model referenced a file outside the project.');
    }
    return url;
  });
  return new GLTFLoader(manager).parseAsync(source, '');
}

export function disposeModel(root: THREE.Object3D) {
  root.traverse(part => {
    if (part instanceof THREE.SkinnedMesh) part.skeleton.dispose();
    if (!(part instanceof THREE.Mesh || part instanceof THREE.Points || part instanceof THREE.Line)) return;
    part.geometry.dispose();
    for (const material of Array.isArray(part.material) ? part.material : [part.material]) {
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) {
          value.dispose();
          value.image?.close?.();
        }
      }
      material.dispose();
    }
  });
}

/** Resolve an imported model once to obtain actual skin, clip and bounding-box metadata. */
export async function inspectModel(source: string): Promise<ModelAsset> {
  const gltf = await parseModel(source);
  try {
    const bones: string[] = [];
    const joints: JointBind[] = [];
    const ids = new Map<THREE.Object3D,number>();
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse(obj => {
      if (!(obj instanceof THREE.Bone)) return;
      ids.set(obj,bones.length);
      bones.push((obj.name || 'Joint ' + (bones.length + 1)).slice(0, 128));
      let ancestor = obj.parent;
      const prefix = new THREE.Matrix4();
      while (ancestor && !ids.has(ancestor)) {
        prefix.premultiply(ancestor.matrix);
        ancestor = ancestor.parent;
      }
      const parent = ancestor ? ids.get(ancestor)! : -1;
      const child = obj.children.find(o => o instanceof THREE.Bone && o.position.length() > .0001);
      const length = obj.position.length() || .1;
      joints.push({ parent, offset: obj.position.toArray(), rotation: obj.quaternion.toArray(),
        scale: obj.scale.toArray(), tip: child ? child.position.toArray() : [0,length,0],
        ...(ancestor !== obj.parent && { prefix: prefix.toArray() }) });
    });
    const box = new THREE.Box3().setFromObject(gltf.scene);
    if (box.isEmpty()) throw new Error('No renderable geometry in this glTF scene.');
    const usable = joints.every(j => j.scale!.every(n => Math.abs(n) > 1e-8) && (!j.prefix ||
      Math.abs(new THREE.Matrix4().fromArray(j.prefix).determinant()) > 1e-16));
    const channels = usable ? extractSkinChannels(gltf.animations,ids) : [];
    const clips = gltf.animations.map((clip, i) => ({
      name: (clip.name || 'Clip ' + (i + 1)).slice(0, 128), duration: clip.duration,
      ...(channels[i] && { channels:channels[i] }),
    }));
    const model = { source, bones, clips, ...(usable && joints.length && { joints }), size: box.getSize(new THREE.Vector3()).toArray(),
      center: box.getCenter(new THREE.Vector3()).toArray() };
    validateModel(model);
    return model;
  } finally { disposeModel(gltf.scene); }
}

interface Playback {
  sample(clip: number, time: number, pose: number[][]): void;
  detail(level:SkinLevel):void;
  dispose(): void;
}

const controllers = new WeakMap<THREE.Object3D, Playback>();

export function setModelDetail(object:THREE.Object3D,level:SkinLevel) {
  controllers.get(object)?.detail(level);
}

// This method belongs to SoftN's guest module. Standard Three.js only
// provides the browser branch below, so avoid a static import of loadGLTF.
function archiveLoader(api: typeof THREE & { loadGLTF?: (path: string) => THREE.Group }) {
  if (!api.loadGLTF) throw new Error('This model needs the SoftN Three.js worker renderer.');
  return api.loadGLTF;
}

export function modelObject(node: GameNode, onChange?: () => void) {
  const root = new THREE.Group();
  const source = node.model!.source;
  if (!source) {
    // SoftN's native loader reads only the game's own archive.
    const load = archiveLoader(THREE);
    const holder = load('models/' + (node.model!.archiveId ?? node.id) + '.gltf');
    holder.castShadow = holder.receiveShadow = true;
    root.add(holder);
    controllers.set(root, {
      sample(clip, time, pose) { holder.userData.playback = { clip, time, pose }; },
      detail(level) { holder.userData.skinDetail=level; },
      dispose() {
        // Clearing the group removes the native holder before the usual
        // disposal traversal can visit it. Cancel its worker load as well.
        if(holder.userData.softnStreamed)
          (holder as unknown as THREE.EventDispatcher<{dispose:object}>).dispatchEvent({type:'dispose'});
        root.clear();
      },
    });
    return root;
  }
  let cancelled = false;
  let cleanup: (() => void) | undefined;
  let latest: [number, number, number[][]] = [-1, 0, []];
  let detail:SkinDetail|undefined,level:SkinLevel=0;
  const controller: Playback = {
    sample(...args) { latest = args; },
    detail(value) { level=value; detail?.set(value); },
    dispose() { cancelled = true; cleanup?.(); },
  };
  controllers.set(root, controller);
  void parseModel(source).then(({ scene, animations }) => {
    if (cancelled) return disposeModel(scene);
    const bones: { bone: THREE.Bone; rest: THREE.Quaternion; position: THREE.Vector3; scale: THREE.Vector3 }[] = [];
    const skins: THREE.SkinnedMesh[] = [];
    scene.traverse(part => {
      if (part instanceof THREE.Bone) bones.push({ bone: part, rest: part.quaternion.clone(),
        position: part.position.clone(), scale: part.scale.clone() });
      if (part instanceof THREE.Mesh) part.castShadow = part.receiveShadow = true;
      if (part instanceof THREE.SkinnedMesh && part.frustumCulled) skins.push(part);
    });
    root.add(scene);
    detail=new SkinDetail(THREE,scene);
    if(level)detail.set(level);
    const mixer = new THREE.AnimationMixer(scene);
    let action: THREE.AnimationAction | undefined;
    controller.sample = (clip, time, pose) => {
      const translated = pose.some(q => q.length === 11 && (q[5] || q[6] || q[7]));
      for (const skin of skins) skin.frustumCulled = !translated;
      if (action && action.getClip() !== animations[clip]) {
        action.stop();
        action = undefined;
      }
      if (!action) for (const { bone, rest, position, scale } of bones) {
        bone.quaternion.copy(rest);
        bone.position.copy(position);
        bone.scale.copy(scale);
      }
      if (animations[clip]) {
        action ??= mixer.clipAction(animations[clip]).play();
        action.time = time;
        mixer.update(0);
      } else {
        for (const q of pose) {
          const joint = bones[q[0]];
          if (!joint) continue;
          joint.bone.quaternion.fromArray(q, 1).normalize().premultiply(joint.rest);
          if (q.length === 11) {
            joint.bone.position.fromArray(q, 5).add(joint.position);
            joint.bone.scale.fromArray(q, 8).multiply(joint.scale);
          }
        }
      }
    };
    controller.sample(...latest);
    cleanup = () => {
      mixer.stopAllAction();
      mixer.uncacheRoot(scene);
      detail?.set(0);
      root.clear();
      disposeModel(scene);
    };
    onChange?.();
  }).catch(error => {
    if (!cancelled) console.error('Could not load ' + node.name, error);
  });
  return root;
}

export function solvePose(model: ModelAsset, animation: AnimationSettings, time = animation.time,
  root = new THREE.Matrix4(), objects?: ReadonlyMap<string,THREE.Object3D>, pose?: number[][], overlay?: PoseOverlay,
  visualOnly=false) {
  const channels = model.clips[animation.clip]?.channels;
  if (!model.joints || (!pose && animation.clip !== -1 && !overlay && !channels)) return;
  // Imported clips run in the render worker. When no sampled motion track
  // is available, use the skeleton's rest pose for the physics takeover.
  const keys = pose ?? (channels ? sampleSkinClip(channels,model.joints,time) :
    animation.clip === -1 ? samplePose(animation.keys,time) : []);
  return solveConstraints(model,keys,animation.constraints ?? [],time,root,objects,overlay,visualOnly);
}

export function sampleModel(object: THREE.Object3D, node: GameNode, seconds: number, objects?: ReadonlyMap<string,THREE.Object3D>,
  motion?: { pose: number[][]; time: number }, overlay?: PoseOverlay) {
  const animation = node.animation;
  if (!node.model || !animation) return;
  const time = animationTime(node.model, animation, seconds);
  const controller = controllers.get(object);
  if (!controller) return;
  if (motion && !overlay && !animation.constraints?.length) {
    // Tracks already contain local offsets. No world-space solve is needed.
    controller.sample(-1,motion.time,motion.pose);
    lastSample.delete(controller);
    return;
  }
  if (motion || overlay) {
    object.updateWorldMatrix(true,false);
    const t = motion?.time ?? time;
    const result = solvePose(node.model,animation,t,object.matrixWorld,objects,motion?.pose,overlay,true);
    controller.sample(-1,t,result?.pose ?? motion?.pose ?? []);
    lastSample.delete(controller);
    return;
  }
  const last = lastSample.get(controller);
  if (animation.clip === -1 && animation.constraints?.length && node.model.joints) {
    // A paused timeline can still be driven by a moving target, its parent,
    // or a moving owner. Skip both solving and uploading unchanged skins.
    const frames = last?.animation === animation && last.frames ? last.frames : new Map<string,THREE.Matrix4>();
    let changed = !frames.size || last?.time !== time;
    const observe = (id: string, obj?: THREE.Object3D) => {
      if (!obj) {
        if (frames.delete(id)) changed = true;
        return;
      }
      obj.updateWorldMatrix(true,false);
      const saved = frames.get(id);
      if (saved?.equals(obj.matrixWorld)) return;
      frames.set(id,(saved ?? new THREE.Matrix4()).copy(obj.matrixWorld));
      changed = true;
    };
    observe('',object);
    for (const { target,pole } of animation.constraints) {
      if (typeof target === 'string') observe(target,objects?.get(target));
      if (typeof pole === 'string') observe(pole,objects?.get(pole));
    }
    if (!changed) return;
    const result = solvePose(node.model,animation,time,object.matrixWorld,objects,undefined,undefined,true)!;
    controller.sample(-1,time,result.pose);
    lastSample.set(controller,{ animation,time,frames });
    return;
  }
  if (last?.animation === animation && last.time === time) return;
  lastSample.set(controller, { animation, time });
  controller.sample(animation.clip, time, animation.clip === -1 ? samplePose(animation.keys, time) : []);
}

const lastSample = new WeakMap<Playback, {
  animation: AnimationSettings; time: number; frames?: Map<string,THREE.Matrix4>;
}>();

export function releaseModel(object: THREE.Object3D) {
  controllers.get(object)?.dispose();
  controllers.delete(object);
}
