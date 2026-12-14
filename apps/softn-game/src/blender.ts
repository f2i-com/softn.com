import { Euler, Matrix4, Quaternion, Vector3, type EulerOrder } from 'three';
import {
  bindRig, createProject, makeNode, maxNodes, shaderTextureBytes, validateMesh, validateProject,
  type GameNode, type GameProject, type ModifierReference, type RigBone, type Vec3,
} from '@softn/game';
import { readArmature } from './blender/armature';
import { readAnimation } from './blender/animation';
import { readObjectMotion,type ObjectTarget,type SampleChannels } from './blender/objectMotion';
import { decompressBlend } from './blender/compression';
import { BlendFile, type BlendRecord } from './blender/dna';
import { activeScene, readLighting } from './blender/lighting';
import { surface } from './blender/material';
import { readMesh, splitMesh } from './blender/mesh';
import { curveObject } from './blender/curveObjects';
import { applyModifiers, dependencyOrder, editableStack, enabledModifier, type ImportedStack } from './blender/modifiers';

// Blender is right-handed Z-up, SoftN is right-handed Y-up.
const basis = new Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);
const inverse = basis.clone().invert();
const orders: EulerOrder[] = ['XYZ', 'ZYX', 'YZX', 'ZXY', 'XZY', 'YXZ', 'XYZ'];

function rotation(obj: BlendRecord, prefix: '' | 'd', read: (field:string,base:number[]) => number[]) {
  const mode = obj.int('rotmode', 1);
  const q = new Quaternion();
  if (mode === 0) {
    const [w, x, y, z] = read(prefix+'quat',[1,0,0,0]);
    return q.set(x, y, z, w).normalize();
  }
  if (mode === -1) {
    const axis = new Vector3().fromArray(read(prefix+'rotAxis',[0,1,0])).normalize();
    return q.setFromAxisAngle(axis, read(prefix+'rotAngle',[0])[0]).normalize();
  }
  const [x, y, z] = read(prefix+'rot',[0,0,0]);
  return q.setFromEuler(new Euler(x, y, z, orders[mode] ?? 'ZYX'));
}

// Modern .blend files omit evaluated world matrices. Reconstruct the
// ordinary parent chain from local channels and each parent inverse.
function worldMatrix(object: BlendRecord,sample?:SampleChannels) {
  const matrix = new Matrix4();
  const seen = new Set<DataView>();
  let obj: BlendRecord | undefined = object;
  while (obj) {
    if (seen.size >= 64 || seen.has(obj.data)) throw new Error('Invalid or overly deep object hierarchy.');
    seen.add(obj.data);
    const item:BlendRecord = obj;
    const read = (field:string,fallback:number[]) => {
      const base = item.floats(field,fallback.length) ?? fallback;
      return sample ? sample(item,field,base) : base;
    };
    const position = new Vector3().fromArray(read('loc',[0,0,0])).add(new Vector3().fromArray(read('dloc',[0,0,0])));
    const scale = new Vector3().fromArray(read('size',item.floats('scale',3) ?? [1,1,1]))
      .multiply(new Vector3().fromArray(read('dscale',[1,1,1])));
    const q = rotation(obj, 'd',read).multiply(rotation(obj, '',read));
    matrix.premultiply(new Matrix4().compose(position, q, scale));
    const parent: BlendRecord | undefined = obj.ref('parent');
    if (parent) {
      const bind = obj.floats('parentinv', 16);
      if (bind) matrix.premultiply(new Matrix4().fromArray(bind));
    }
    obj = parent;
  }
  return matrix.premultiply(basis);
}

function placement(world: Matrix4) {
  const position = new Vector3(), scale = new Vector3(), q = new Quaternion();
  const converted = world.clone().multiply(inverse);
  converted.decompose(position, q, scale);
  // Keep ordinary transforms editable. Bake shear, reflections and scales
  // outside the editor's range into the vertices, preserving the origin.
  const composed = new Matrix4().compose(position, q, scale);
  if (scale.toArray().some(n => !Number.isFinite(n) || Math.abs(n) < .01 || Math.abs(n) > 100) ||
    composed.elements.some((n, i) => Math.abs(n - converted.elements[i]) > .00001)) {
    q.identity();
    scale.setScalar(1);
  }
  scale.x = Math.abs(scale.x);
  const transform = new Matrix4().compose(position, q, scale).invert().multiply(world);
  const e = new Euler().setFromQuaternion(q);
  const degrees = (angle: number) => angle * 180 / Math.PI;
  const rotation: Vec3 = [degrees(e.x), degrees(e.y), degrees(e.z)];
  return { transform, position: position.toArray(), rotation, scale: scale.toArray() };
}

/** Load geometry, skinning and materials. No Blender executable, network or scripting runtime. */
export async function importBlender(name: string, bytes: Uint8Array): Promise<{ project: GameProject; warnings: string[] }> {
  const file = new BlendFile(decompressBlend(bytes));
  const project = createProject(name.replace(/\.blend$/i, '').slice(0, 80) || 'Blender scene');
  const warnings = new Set<string>();
  const objects = file.roots('OB');
  const scenes = file.roots('SC');
  if (objects.length > 10000) throw new Error('This Blender file has too many objects to inspect.');
  if (scenes.length > 1) warnings.add('Meshes from all scenes are combined in a single scene.');
  if (file.roots('TX').length) warnings.add('Embedded text and scripts were ignored.');
  if (file.roots('LI').length) warnings.add('Linked libraries are not loaded.');
  const scene = activeScene(file,scenes);
  readLighting(scene,objects,worldMatrix,project,warnings);
  let corners = 0;
  let embedded = 0;
  let skipped = 0;
  let inspected = 0;
  const targets = new Map<DataView, GameNode>();
  const motionTargets:ObjectTarget[] = [];
  const constraintTargets = new Map<object,DataView>();
  const references = new Map<ModifierReference, DataView>();
  for (const object of dependencyOrder(objects, warnings)) {
    const type = object.int('type');
    if (type !== 1 && type !== 2) {
      if (type === 25) warnings.add('Armatures are bound in rest pose. Control handles are omitted.');
      else if (type !== 10 && type !== 11 && type !== 0) warnings.add('Other non-mesh objects were skipped.');
      continue;
    }
    const label = object.embedded('id')?.string('name').slice(2, 82) || 'Mesh';
    if (project.nodes.length >= maxNodes || inspected >= 256) {
      warnings.add('The scene reached the object limit. Further meshes were skipped.');
      break;
    }
    inspected++;
    const mesh = object.ref('data');
    if (object.embedded('constraints')?.ref('first') || mesh?.ref('key')) {
      warnings.add('Object constraints and shape keys are omitted.');
    }
    try {
      if (mesh?.type !== (type===2 ? 'Curve' : 'Mesh')) throw new Error('Missing local geometry data.');
      const world = worldMatrix(object);
      const { transform, ...pose } = placement(world);
      const relative = (target: BlendRecord) => world.clone().invert().multiply(worldMatrix(target));
      const modifiers = Array.from(object.list('modifiers'));
      if (modifiers.length > 32) {
        warnings.add('Only the first 32 modifiers per mesh are considered.');
        modifiers.length = 32;
      }
      const stack: ImportedStack = { items: [], targets, references };
      const source = type===2 ? curveObject(mesh,modifiers,stack,warnings) :
        readMesh(mesh,modifiers.some(m=>m.type==='NodesModifierData' && enabledModifier(m)));
      let bones: RigBone[] = [];
      let animation: GameNode['animation'];
      let frames: {armature:number[]; joints:{frame:number[];connected:boolean}[]} | undefined;
      const skins = modifiers.filter(m => m.type === 'ArmatureModifierData' && enabledModifier(m));
      if (skins.length) {
        if (skins.length > 1) warnings.add('Only the first Armature modifier per mesh is supported.');
        try {
          const target = skins[0].ref('object');
          if (!target) throw new Error('Missing armature object.');
          const intoMesh = transform.clone().multiply(relative(target));
          const skin = readArmature(object, mesh, skins[0], intoMesh, warnings);
          bones = skin.bones;
          source.weights = skin.weights;
          try {
            animation = readAnimation(target, skin.sourceBones, intoMesh, scene, warnings,
              obj => worldMatrix(obj).multiply(inverse), constraintTargets);
            if (animation?.constraints?.length) {
              frames = { armature: intoMesh.toArray(), joints: skin.sourceBones.map(b => ({
                frame: intoMesh.clone().multiply(new Matrix4().fromArray(b.floats('arm_mat',16)!))
                  .setPosition(0,0,0).toArray(), connected: (b.int('flag') & 16) !== 0,
              })) };
            }
          } catch (error) {
            warnings.add('Armature animation skipped. ' + (error instanceof Error ? error.message : 'Invalid action.'));
          }
          if (modifiers.at(-1) !== skins[0]) warnings.add('Geometry modifiers following the armature are applied to the rest pose.');
        } catch (error) {
          warnings.add('Armature skipped. ' + (error instanceof Error ? error.message : 'Invalid skin.'));
        }
      }
      const evaluated = applyModifiers(source, modifiers, relative, bones, warnings, stack);
      const count = evaluated.faces.reduce((sum, f) => sum + f.length, 0);
      const parts = splitMesh(evaluated, transform, world.determinant() < 0);
      if (project.nodes.length + parts.length > maxNodes || corners + count > 100000) {
        throw new Error('Exceeds the scene object or face corner limit.');
      }
      if (parts.length > 1) warnings.add('Material groups and large meshes are split into editable parts.');
      const editable = editableStack(source, stack, transform, basis, parts.length, warnings);
      const nodes: GameNode[] = [];
      let bytes = 0;
      for (const [i, { vertices, faces, slot, weights }] of parts.entries()) {
        const suffix = parts.length > 1 ? ' ' + (i + 1) : '';
        const polygons = validateMesh({ vertices, faces });
        let node = makeNode('mesh', 'mesh' + (project.nodes.length + i + 1), {
          ...pose, ...await surface(object, mesh, slot, warnings, vertices),
          name: label.slice(0, 80 - suffix.length) + suffix,
          mesh: polygons,
          ...editable,
          hidden: !!(object.int('restrictflag') & 1),
        });
        if (weights && bones.length) {
          try {
            const rigged = bindRig(node, { mesh: polygons, weights, bones, nextId: bones.length });
            if (animation) rigged.animation = animation;
            if (frames) {
              rigged.model!.armature = frames.armature;
              frames.joints.forEach((joint,i) => Object.assign(rigged.model!.joints![i],joint));
            }
            if (node.shader) warnings.add('Skinned meshes use the base color, metalness and roughness without a shader program.');
            node = rigged;
          } catch {
            warnings.add('Invalid armature data. Imported the affected mesh without its rig.');
          }
        }
        bytes += (node.model?.source.length ?? 0) + shaderTextureBytes(node.shader?.program);
        if (embedded + bytes > 24 * 1024 * 1024) throw new Error('Embedded models and textures exceed 24 MB.');
        nodes.push(node);
      }
      validateProject({ ...project, nodes: stack.items.some(m => m.kind === 'array' && (m.startCap || m.endCap))
        ? [...project.nodes, ...nodes] : nodes });
      project.nodes.push(...nodes);
      motionTargets.push({object,nodes});
      if (nodes.length === 1 && transform.elements.every((n,i) => Math.abs(n - basis.elements[i]) < 1e-6)) {
        targets.set(object.data, nodes[0]);
      }
      corners += count;
      embedded += bytes;
    } catch (error) {
      skipped++;
      if (skipped <= 5) warnings.add(label + ' was skipped. ' + (error instanceof Error ? error.message : 'Invalid mesh.'));
    }
  }
  if (skipped > 5) warnings.add((skipped - 5) + ' additional meshes could not be imported.');
  for (const node of project.nodes) {
    for (const constraint of node.animation?.constraints ?? []) {
      for (const field of ['target','pole'] as const) {
        const ref = constraint[field];
        if (!ref || typeof ref !== 'object' || Array.isArray(ref)) continue;
        const target = targets.get(constraintTargets.get(ref)!);
        if (target && target !== node) constraint[field] = target.id;
        else warnings.add('Empty or unavailable targets use their saved transforms. Assign an object in Live constraints to retarget.');
      }
    }
    for (const m of node.modifiers?.items ?? []) {
      if (!('reference' in m) || !m.reference) continue;
      const target = targets.get(references.get(m.reference)!);
      if (target && target !== node) m.reference.target = target.id;
      else warnings.add('References to empties and unavailable objects use editable local transforms.');
    }
  }
  if (!project.nodes.length) throw new Error('No editable polygon meshes found. ' + [...warnings].join(' '));
  const motion = readObjectMotion(motionTargets,scene,warnings,(obj,sample) => placement(worldMatrix(obj,sample)));
  if (motion) project.motion = motion;
  return { project: validateProject(project), warnings: [...warnings] };
}
