import { Matrix4, Quaternion, Vector3 } from 'three';
import { triangulate } from './modeling';
import type { MeshModifier, ModifierGeometry, normalizeWeights } from './modifiers';
import type { Vec3 } from './project';

type Settings<K extends MeshModifier['kind']> = Extract<MeshModifier, {kind: K}>;

/** Rotate each unique edge of the original profile. Polygon profiles stay
 * editable. A Blender wire profile supplies explicit edges on its first pass. */
export function screw(mesh: ModifierGeometry, mod: Settings<'screw'>, reference?: Matrix4,
  profile?: [number,number][]) {
  const matrix = reference ?? (mod.reference && new Matrix4().fromArray(mod.reference.matrix));
  const direction = new Vector3().setComponent(mod.axis,1);
  const origin = new Vector3();
  if (matrix) {
    direction.transformDirection(matrix);
    origin.setFromMatrixPosition(matrix);
  }
  const total = mod.iterations * mod.steps;
  const height = (matrix && mod.useObjectOffset ? direction.dot(origin) : mod.offset) * mod.iterations;
  const angle = mod.angle * mod.iterations * Math.PI / 180;
  const closed = Math.abs(Math.abs(angle) - Math.PI * 2) < 1e-5 && Math.abs(height) < 1e-6 && total > 2;
  const rings = closed ? total : total + 1;
  if (rings * mesh.vertices.length > 100000) throw new Error('Reduce screw steps or iterations.');
  const edges = new Map<number,[number,number,number]>();
  const add = (a: number,b: number,slot: number) => {
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0 ||
      a >= mesh.vertices.length || b >= mesh.vertices.length) throw new Error('Invalid screw profile edge.');
    const key = Math.min(a,b) * 100001 + Math.max(a,b);
    if (!edges.has(key) && a !== b) edges.set(key,[a,b,slot]);
  };
  if (profile) for (const [a,b] of profile) add(a,b,0);
  else mesh.faces.forEach((face,i) =>
    face.forEach((v,j) => add(v,face[(j + 1) % face.length],mesh.slots[i])));
  if (total * edges.size * 4 > 100000) throw new Error('Screw exceeds the scene corner limit.');
  const result: ModifierGeometry = { vertices: [], faces: [], slots: [], weights: mesh.weights && [] };
  const fixed = new Set<number>();
  const points = mesh.vertices.map(v => new Vector3(...v).sub(origin));
  if (Math.abs(height) < 1e-6) {
    // Weld true poles even when Merge is off, so no quad has a zero-length edge.
    const radius = mod.merge ? Math.max(1e-8,mod.tolerance) : 1e-8;
    points.forEach((v,i) => {
      const projection = direction.clone().multiplyScalar(direction.dot(v));
      if (projection.distanceToSquared(v) <= radius * radius) {
        v.copy(projection);
        fixed.add(i);
      }
    });
  }
  const rotation = new Quaternion(), advance = new Vector3(), position = new Vector3();
  const indices: number[][] = [];
  for (let step = 0; step < rings; step++) {
    rotation.setFromAxisAngle(direction,angle * step / total);
    advance.copy(origin).addScaledVector(direction,height * step / total);
    indices.push(points.map((v,i) => {
      if (step && fixed.has(i)) return i;
      const p = position.copy(v).applyQuaternion(rotation).add(advance);
      result.weights?.push(mesh.weights![i]);
      return result.vertices.push(p.toArray()) - 1;
    }));
  }
  let corners = 0;
  function emit(face: number[], slot: number) {
    // A profile edge crossing the axis can sweep out a twisted quad. Its
    // projected outline may overlap even though both triangles are sound.
    try {
      triangulate(result.vertices, face);
    } catch {
      if (face.length === 4) {
        emit([face[0],face[1],face[2]],slot);
        emit([face[0],face[2],face[3]],slot);
      }
      return;
    }
    corners += face.length;
    if (corners > 100000) throw new Error('Screw exceeds the scene corner limit.');
    result.faces.push(mod.flip ? face.reverse() : face);
    result.slots.push(slot);
  }
  for (const [a,b,slot] of edges.values()) {
    for (let j = 0; j < total; j++) {
      const current = indices[j], next = indices[(j + 1) % rings];
      const face = [...new Set([current[a],current[b],next[b],next[a]])];
      if (face.length >= 3) emit(face, slot);
    }
  }
  if (!result.faces.length) throw new Error('Screw needs a profile away from the axis.');
  return result;
}

/** Build a disjoint set of connected or spatially nearby vertices. Use one
 * pass over edges or the 27 neighboring grid cells per vertex, never a full
 * all-pairs comparison. Group centroids and influences are averaged together. */
export function weld(mesh: ModifierGeometry, mod: Settings<'weld'>, warnings: Set<string>, normalize: typeof normalizeWeights) {
  const source = mesh.vertices;
  const parents = source.map((_,i) => i);
  const root = (i: number): number => {
    while (i !== parents[i]) {
      parents[i] = parents[parents[i]];
      i = parents[i];
    }
    return i;
  };
  let comparisons = 0, unions = 0;
  const distance2 = mod.distance * mod.distance;
  function join(i: number, j: number) {
    if (++comparisons > 1000000) throw new Error('Too many close vertices. Reduce the weld distance.');
    const a = source[i], b = source[j];
    if ((a[0]-b[0])**2 + (a[1]-b[1])**2 + (a[2]-b[2])**2 > distance2) return;
    const p = root(i), q = root(j);
    if (p === q) return;
    parents[Math.max(p,q)] = Math.min(p,q);
    unions++;
  }
  if (mod.connected) {
    for (const face of mesh.faces) face.forEach((v,j) => join(v,face[(j+1)%face.length]));
  } else {
    const cells = new Map<string, number[]>();
    const step = Math.max(1e-10,mod.distance);
    source.forEach((p,i) => {
      const [x,y,z] = p.map(n => Math.floor(n / step));
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        const nearby = cells.get([x+dx,y+dy,z+dz].join(','));
        if (nearby) for (const j of nearby) join(i,j);
      }
      const key = [x,y,z].join(',');
      const own = cells.get(key);
      if (own) own.push(i);
      else cells.set(key, [i]);
    });
  }
  if (!unions) return mesh;
  const groups = new Map<number, number[]>();
  const result: ModifierGeometry = { vertices: [], faces: [], slots: [], weights: mesh.weights && [] };
  source.forEach((_,i) => {
    const target = root(i);
    if (!groups.has(target)) groups.set(target, []);
    groups.get(target)!.push(i);
  });
  const indices = new Array<number>(source.length);
  for (const group of groups.values()) {
    const p: Vec3 = [0,0,0];
    const weights = new Map<number,number>();
    for (const i of group) {
      indices[i] = result.vertices.length;
      for (let j = 0; j < 3; j++) p[j] += source[i][j] / group.length;
      if (mesh.weights) for (const [bone, weight] of mesh.weights[i]) weights.set(bone, (weights.get(bone) ?? 0) + weight);
    }
    result.vertices.push(p);
    result.weights?.push(normalize(weights, warnings));
  }
  const seen = new Set<string>();
  function append(face: number[], slot: number) {
    if (face.length < 3) return;
    // A repeated non-adjacent index pinches the polygon into two loops.
    for (let j = 1; j < face.length; j++) {
      const first = face.indexOf(face[j]);
      if (j === first) continue;
      append(face.slice(first,j),slot);
      append([...face.slice(0,first), ...face.slice(j)],slot);
      return;
    }
    const key = [...face].sort((a,b) => a-b).join(',');
    if (seen.has(key)) return;
    seen.add(key);
    result.faces.push(face);
    result.slots.push(slot);
  }
  mesh.faces.forEach((face,i) => append(face.map(v => indices[v]), mesh.slots[i]));
  if (!result.faces.length) throw new Error('Weld collapsed all faces. Reduce the weld distance.');
  return result;
}
