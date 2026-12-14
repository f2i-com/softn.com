import { Box3, Color, Line3, Matrix4, Vector3 } from 'three';
import type { JointBind } from './pose';
import { validateMesh, triangulate } from './modeling';
import { createAnimation, type ModelAsset } from './model';
import type { GameNode, PolygonMesh, Vec3 } from './project';

export interface RigBone {
  id: number;
  name: string;
  /** Index of an earlier bone, or -1 for a root. Endpoints are in mesh space. */
  parent: number;
  head: Vec3;
  tail: Vec3;
}
export type Weights = [bone: number, weight: number][];
export interface Rig {
  /** Optional sRGB color per bind vertex, retained through weight painting. */
  colors?: string[];
  mesh: PolygonMesh;
  bones: RigBone[];
  weights: Weights[];
  nextId: number;
}

export function validateRig(rig: Rig) {
  if (!rig || !Array.isArray(rig.bones) || !rig.bones.length || rig.bones.length > 128 ||
      !Number.isSafeInteger(rig.nextId) || rig.nextId < 1) throw new Error('Use 1 to 128 bones.');
  validateMesh(rig.mesh);
  if (rig.colors !== undefined && (!Array.isArray(rig.colors) || rig.colors.length !== rig.mesh.vertices.length ||
      Array.from(rig.colors).some(c => typeof c !== 'string' || !/^#[0-9a-f]{6}$/i.test(c)))) {
    throw new Error('Supply one hex color per skinned vertex.');
  }
  const ids = new Set<number>();
  const point = (v: Vec3) => Array.isArray(v) && v.length === 3 && v.every(n => Number.isFinite(n) && Math.abs(n) <= 10000);
  rig.bones.forEach((b, i) => {
    if (!b || !Number.isInteger(b.id) || b.id < 0 || b.id >= rig.nextId || ids.has(b.id) ||
        typeof b.name !== 'string' || !b.name.trim() || b.name.length > 64 ||
        !Number.isInteger(b.parent) || b.parent < -1 || b.parent >= i || !point(b.head) || !point(b.tail) ||
        new Vector3(...b.head).distanceToSquared(new Vector3(...b.tail)) < 1e-12) {
      throw new Error('Check the name, parent and endpoints of bone ' + (i + 1) + '.');
    }
    ids.add(b.id);
  });
  if (!Array.isArray(rig.weights) || rig.weights.length !== rig.mesh.vertices.length) throw new Error('Missing vertex weights.');
  for (const row of rig.weights) {
    if (!Array.isArray(row) || !row.length || row.length > 4 ||
        row.some(pair => !Array.isArray(pair) || pair.length !== 2 || !Number.isInteger(pair[0]) ||
          !rig.bones[pair[0]] || !Number.isFinite(pair[1]) || pair[1] < 0 || pair[1] > 1) ||
        new Set(row.map(p => p[0])).size !== row.length ||
        Math.abs(row.reduce((sum, p) => sum + p[1], 0) - 1) > 1e-5) {
      throw new Error('Each vertex needs one to four joint weights adding up to 1.');
    }
  }
}

export function rigBounds(mesh: PolygonMesh) {
  const box = new Box3().setFromPoints(mesh.vertices.map(v => new Vector3(...v)));
  const size = box.getSize(new Vector3()).toArray();
  const center = box.getCenter(new Vector3()).toArray();
  return { size, center, span: Math.max(...size), box };
}

/** Start with a chain along the longest axis, or specify an axis explicitly. */
export function createRig(mesh: PolygonMesh, count = 2, axis?: 0 | 1 | 2): Rig {
  validateMesh(mesh);
  if (!Number.isInteger(count) || count < 1 || count > 128) throw new Error('Use 1 to 128 bones.');
  const { size, center, span } = rigBounds(mesh);
  const dim = axis ?? (size[1] === span ? 1 : size[0] === span ? 0 : 2);
  const at = (i: number) => {
    const v: Vec3 = [...center];
    v[dim] += (size[dim] || span) * (i / count - .5);
    return v;
  };
  const bones = Array.from({ length: count }, (_, i) => ({
    id: i, name: i === 0 ? 'Root' : 'Bone_' + i, head: at(i), tail: at(i + 1), parent: i - 1,
  }));
  return { mesh, nextId: count, bones, weights: autoWeights(mesh, bones) };
}

export function autoWeights(mesh: PolygonMesh, bones: RigBone[]): Weights[] {
  const segments = bones.map(b => new Line3(new Vector3(...b.head), new Vector3(...b.tail)));
  const softness = Math.pow(rigBounds(mesh).span * .045, 2);
  const v = new Vector3(), nearest = new Vector3();
  return mesh.vertices.map(point => {
    v.fromArray(point);
    const influences: Weights = segments.map((line, i) => {
      const d = v.distanceToSquared(line.closestPointToPoint(v, true, nearest));
      return [i, 1 / Math.pow(softness + d, 2)];
    });
    const row = influences.sort((a,b) => b[1] - a[1]).slice(0, 4);
    const sum = row.reduce((s, pair) => s + pair[1], 0);
    return row.map(([i,w]) => [i, w / sum]);
  });
}

/** Preserve the relative contributions of other bones while painting. */
export function setWeight(row: Weights, bone: number, weight: number, fallback: number): Weights {
  const value = Math.max(0, Math.min(1, weight));
  const others = row.filter(([i,w]) => i !== bone && w > 0).sort((a,b) => b[1] - a[1]).slice(0, 3);
  if (!others.length && fallback !== bone) others.push([fallback, 1]);
  if (!others.length || value >= 1) return [[bone, 1]];
  const total = others.reduce((sum, pair) => sum + pair[1], 0);
  const result: Weights = others.map(([i,w]) => [i, (1 - value) * w / total]);
  if (value > 0) result.push([bone, value]);
  return result;
}

export function removeBone(rig: Rig, index: number): Rig {
  if (!rig.bones[index] || rig.bones.length === 1) throw new Error('Keep at least one bone.');
  const parent = rig.bones[index].parent;
  const shift = (i: number) => i > index ? i - 1 : i;
  const bones = rig.bones.filter((_,i) => i !== index).map(b =>
    ({ ...b, parent: shift(b.parent === index ? parent : b.parent) }));
  const weights = rig.weights.map(row => {
    const next: Weights = row.filter(([i]) => i !== index).map(([i,w]) => [shift(i), w]);
    const sum = next.reduce((s, [,w]) => s + w, 0);
    if (!sum) return [[Math.max(0, shift(parent)), 1]] as Weights;
    return next.map(([i,w]) => [i, w / sum] as [number, number]);
  });
  return { ...rig, bones, weights };
}

// Both the editor and native worker enumerate the joints in depth-first order.
export function rigOrder(rig: Rig) {
  const order: number[] = [];
  function visit(parent: number) {
    rig.bones.forEach((bone,i) => { if (bone.parent === parent) { order.push(i); visit(i); } });
  }
  visit(-1);
  return order;
}

function base64(bytes: Uint8Array) {
  let value = '';
  for (let i = 0; i < bytes.length; i += 8192) value += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(value);
}

export function rigJoints(rig: Rig): JointBind[] {
  const order = rigOrder(rig);
  return order.map(index => {
    const b = rig.bones[index];
    const parent = order.indexOf(b.parent);
    const offset = new Vector3(...b.head);
    if (parent >= 0) offset.sub(new Vector3(...rig.bones[b.parent].head));
    return { parent, offset: offset.toArray(), tip: new Vector3(...b.tail).sub(new Vector3(...b.head)).toArray() };
  });
}

/** Bake a real glTF skin with indexed triangles and mesh-space inverse bind matrices. */
export function rigModel(rig: Rig, material: Pick<GameNode, 'color' | 'metalness' | 'roughness'>): ModelAsset {
  validateRig(rig);
  const { mesh, bones, weights } = rig;
  const { size, center, box } = rigBounds(mesh);
  const blocks: Uint8Array[] = [];
  const accessors: object[] = [], bufferViews: object[] = [];
  let offset = 0;
  function attribute(data: Float32Array | Uint16Array, type: string, count: number, bounds = {}) {
    const bufferView = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: data.byteLength });
    blocks.push(new Uint8Array(data.buffer));
    offset += Math.ceil(data.byteLength / 4) * 4;
    return accessors.push({ bufferView, count, type, componentType: data instanceof Float32Array ? 5126 : 5123, ...bounds }) - 1;
  }
  const n = mesh.vertices.length;
  const indices = new Uint16Array(mesh.faces.flatMap(face => triangulate(mesh.vertices, face).flat()));
  const joints = new Uint16Array(n * 4);
  const values = new Float32Array(n * 4);
  weights.forEach((row,i) => row.forEach(([bone,w], j) => { joints[4*i+j] = bone; values[4*i+j] = w; }));
  const inverse = bones.flatMap(({ head: [x,y,z] }) => new Matrix4().makeTranslation(-x,-y,-z).toArray());
  const attributes = {
    POSITION: attribute(new Float32Array(mesh.vertices.flat()), 'VEC3', n, { min: box.min.toArray(), max: box.max.toArray() }),
    JOINTS_0: attribute(joints, 'VEC4', n),
    WEIGHTS_0: attribute(values, 'VEC4', n),
    ...(rig.colors && { COLOR_0:attribute(new Float32Array(rig.colors.flatMap(c => new Color(c).toArray())), 'VEC3', n) }),
  };
  const inverseBindMatrices = attribute(new Float32Array(inverse), 'MAT4', bones.length);
  const elements = attribute(indices, 'SCALAR', indices.length);
  const buffer = new Uint8Array(offset);
  let cursor = 0;
  for (const block of blocks) { buffer.set(block, cursor); cursor += Math.ceil(block.length / 4) * 4; }
  const children = (parent: number) => bones.flatMap((b, i) => b.parent === parent ? [i] : []);
  const nodes = bones.map(({ name, head, parent }, i) => ({
    name, translation: head.map((x,k) => x - (bones[parent]?.head[k] ?? 0)),
    ...(children(i).length ? { children: children(i) } : {}),
  }));
  const order = rigOrder(rig);
  const source = JSON.stringify({
    asset: { version: '2.0', generator: 'SoftN Game Studio' }, scene: 0,
    scenes: [{ nodes: [bones.length, bones.length + 1] }],
    nodes: [...nodes, { name: 'Armature', children: children(-1) }, { mesh: 0, skin: 0 }],
    skins: [{ joints: bones.map((_, i) => i), inverseBindMatrices }],
    meshes: [{ primitives: [{ attributes, indices: elements, material: 0 }] }],
    materials: [{ doubleSided: true, pbrMetallicRoughness: {
      baseColorFactor: [...new Color(material.color).toArray(), 1],
      metallicFactor: material.metalness, roughnessFactor: material.roughness,
    } }],
    accessors, bufferViews, buffers: [{ byteLength: offset, uri: 'data:application/octet-stream;base64,' + base64(buffer) }],
  });
  return { source, size, center, bones: order.map(i => bones[i].name), joints: rigJoints(rig), clips: [] };
}

export function bindRig(node: GameNode, rig: Rig): GameNode {
  const model = rigModel(rig, node);
  let ragdoll = node.ragdoll;
  let animation = createAnimation(model);
  if (node.rig) {
    const previous = node.animation ?? animation;
    const old = node.rig;
    const before = rigOrder(old).map(i => old.bones[i].id);
    const after = rigOrder(rig).map(i => rig.bones[i].id);
    const remap = (i: number) => after.indexOf(before[i]);
    if (ragdoll) {
      const links = ragdoll.links.map(l => ({ ...l, bone:remap(l.bone) })).filter(l => l.bone >= 0);
      const fit = ragdoll.fit && { ...ragdoll.fit,
        history:ragdoll.fit.history.map(h => ({ ...h,bone:remap(h.bone) })).filter(h => h.bone >= 0) };
      ragdoll = links.length ? { ...ragdoll, links, fit } : undefined;
    }
    const constraints = previous.constraints?.flatMap(c => {
      const bone = remap(c.bone);
      const target = typeof c.target === 'number' ? remap(c.target) : c.target;
      const pole = typeof c.pole === 'number' ? remap(c.pole) : c.pole;
      const ikJoints = c.ikJoints?.map(j => ({ ...j,bone:remap(j.bone) })).filter(j => j.bone >= 0);
      return bone < 0 || target === -1 || pole === -1 ? [] : [{ ...c,bone,target,pole,ikJoints }];
    });
    if (node.model?.armature) {
      model.armature = node.model.armature;
      model.joints!.forEach((j,i) => {
        const old = node.model!.joints?.[before.indexOf(after[i])];
        if (old) { j.frame = old.frame; j.connected = old.connected; }
      });
    }
    animation = { ...previous, clip: -1, keys: previous.keys.flatMap(k => {
      const bone = after.indexOf(before[k.bone]);
      return bone === -1 ? [] : [{ ...k, bone }];
    }), constraints };
  }
  return { ...node, kind: 'gltf', mesh: undefined, modifiers: undefined, softBody: undefined, shader: undefined, rig, model, animation, ragdoll };
}
