import { Matrix4, Vector3 } from 'three';
import type { ModifierGeometry, PolygonMesh, Weights } from '@softn/game';
import type { BlendRecord } from './dna';

interface Layer {
  block: BlendRecord;
  single: boolean;
}

// Mesh positions and corner indices moved out of MVert/MLoop into named
// CustomData layers, then into the generic AttributeStorage in Blender 5.
export function attributes(mesh: BlendRecord) {
  const layers = new Map<string, Layer>();
  for (const key of ['vdata', 'edata', 'ldata', 'pdata']) {
    const source = mesh.embedded(key)?.ref('layers');
    if (!source) continue;
    if (source.count > 4096) throw new Error('Too many mesh layers.');
    for (let i = 0; i < source.count; i++) {
      const layer = source.at(i);
      const block = layer.ref('data');
      if (!block) continue;
      const key = ['MVert', 'MEdge', 'MLoop', 'MPoly', 'MDeformVert'].includes(block.type) ? block.type : layer.string('name');
      layers.set(key, { block, single: false });
    }
  }
  const source = mesh.embedded('attribute_storage')?.ref('dna_attributes');
  if (source) {
    if (source.count > 4096) throw new Error('Too many mesh attributes.');
    for (let i = 0; i < source.count; i++) {
      const layer = source.at(i);
      const key = layer.ref('name')?.string();
      const storage = layer.ref('data');
      const block = storage?.ref('data');
      if (key && block) layers.set(key, { block, single: storage?.type === 'AttributeSingle' });
    }
  }
  return layers;
}

export type ControlMesh = ModifierGeometry & { profile?: [number,number][] };

export interface MeshPart extends PolygonMesh {
  slot: number;
  weights?: Weights[];
}

/** Read indexed geometry in Blender object space before applying modifiers.
 * Keeping the original vertex order is essential for the deform weight table. */
export function readMesh(mesh: BlendRecord, generator=false): ControlMesh {
  const vertices = mesh.int('totvert');
  const corners = mesh.int('totloop');
  const faces = mesh.int('totpoly');
  const edges = mesh.int('totedge');
  const profile = faces === 0 && corners === 0 && edges > 0 && edges <= 100000 && vertices >= 2;
  if (generator && vertices===0 && faces===0 && corners===0) return {vertices:[],faces:[],slots:[]};
  if (!profile && (vertices < 3 || faces < 1 || corners < 3)) throw new Error('No polygon faces.');
  if (vertices > 100000 || corners > 100000 || faces * 3 > corners) throw new Error('Mesh exceeds the editable scene budget.');
  const layers = attributes(mesh);
  const position = layers.get('position')?.block;
  const corner = layers.get('.corner_vert')?.block;
  const material = layers.get('material_index');
  const offsets = mesh.ref('poly_offset_indices');
  const mvert = mesh.ref('mvert') ?? layers.get('MVert')?.block;
  const mloop = mesh.ref('mloop') ?? layers.get('MLoop')?.block;
  const mpoly = mesh.ref('mpoly') ?? layers.get('MPoly')?.block;
  if (!(position || mvert) || (!profile && (!(corner || mloop) || !(offsets || mpoly)))) {
    throw new Error('Mesh data is external or uses an unsupported layout.');
  }
  const little = mesh.little;
  const result: ControlMesh = { vertices: [], faces: [], slots: [] };
  for (let index = 0; index < vertices; index++) {
    const p = index * 12;
    const co = position ? [
      position.data.getFloat32(p, little), position.data.getFloat32(p + 4, little), position.data.getFloat32(p + 8, little),
    ] : mvert!.at(index).floats('co', 3);
    if (!co?.every(Number.isFinite)) throw new Error('Missing vertex coordinates.');
    result.vertices.push([co[0], co[1], co[2]]);
  }
  if (profile) {
    const edge = layers.get('.edge_verts')?.block;
    const old = mesh.ref('medge') ?? layers.get('MEdge')?.block;
    if (!edge && !old) throw new Error('Missing profile edges.');
    result.profile = [];
    for (let i = 0; i < edges; i++) {
      const a = edge ? edge.data.getInt32(i * 8,little) : old!.at(i).int('v1',-1);
      const b = edge ? edge.data.getInt32(i * 8 + 4,little) : old!.at(i).int('v2',-1);
      if (a === b || a < 0 || b < 0 || a >= vertices || b >= vertices) throw new Error('Invalid profile edge.');
      result.profile.push([a,b]);
    }
  }
  let expected = 0;
  for (let i = 0; i < faces; i++) {
    const poly = offsets ? undefined : mpoly!.at(i);
    const start = offsets ? offsets.data.getInt32(i * 4, little) : poly!.int('loopstart');
    const end = offsets ? offsets.data.getInt32((i + 1) * 4, little) : start + poly!.int('totloop');
    if (start !== expected || end > corners || end - start < 3) throw new Error('Invalid face offsets.');
    if (end - start > 64) throw new Error('A face has over 64 corners. Triangulate large faces before importing.');
    expected = end;
    const slot = material ? material.block.data.getInt32(material.single ? 0 : i * 4, little) : poly?.int('mat_nr') ?? 0;
    const face = [];
    for (let j = start; j < end; j++) {
      const index = corner ? corner.data.getInt32(j * 4, little) : mloop!.at(j).int('v', -1);
      if (index < 0 || index >= vertices) throw new Error('Invalid vertex index.');
      face.push(index);
    }
    result.slots.push(slot);
    result.faces.push(face);
  }
  if (expected !== corners) throw new Error('Mesh corner count does not match its faces.');
  return result;
}

/** Split after evaluating the entire stack, so faces on either side of a
 * material boundary share their subdivision points, normals and seam vertices. */
export function splitMesh(mesh: ControlMesh, transform: Matrix4, mirror: boolean): MeshPart[] {
  const parts: MeshPart[] = [];
  const active = new Map<number, { part: MeshPart; indices: Map<number, number>; corners: number }>();
  const v = new Vector3();
  mesh.faces.forEach((source, i) => {
    const slot = mesh.slots[i];
    let batch = active.get(slot);
    if (!batch || batch.part.faces.length >= 8192 || batch.corners + source.length > 32768 ||
        batch.indices.size + source.length > 8192) {
      if (parts.length >= 128) throw new Error('Too many separate material groups.');
      const part: MeshPart = { vertices: [], faces: [], slot, weights: mesh.weights ? [] : undefined };
      parts.push(part);
      batch = { part, indices: new Map(), corners: 0 };
      active.set(slot, batch);
    }
    const face = [];
    for (const index of source) {
      let key = batch.indices.get(index);
      if (key === undefined) {
        key = batch.part.vertices.push(v.fromArray(mesh.vertices[index]).applyMatrix4(transform).toArray()) - 1;
        if (mesh.weights) batch.part.weights!.push(mesh.weights[index]);
        batch.indices.set(index, key);
      }
      face.push(key);
    }
    batch.part.faces.push(mirror ? face.reverse() : face);
    batch.corners += face.length;
  });
  return parts;
}
