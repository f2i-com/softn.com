import { Box3, BufferGeometry, Float32BufferAttribute, Vector3 } from 'three';
import type { PolygonMesh, Vec3 } from './project';

import {maxVertices,maxFaces,maxSides,normal,triangles,layout,checkPoint,checkFace} from './mesh-faces';

function tuple({ x, y, z }: Vector3): Vec3 {
  return [x, y, z];
}

/** Unit primitives with shared corners and no UV seams or duplicate poles. */
export function primitiveMesh(kind: 'box' | 'sphere' | 'cone' | 'cylinder'): PolygonMesh {
  const vertices: Vec3[] = [];
  const faces: number[][] = [];
  const sides = kind === 'box' ? 4 : 12;
  const layers = kind === 'sphere' ? 8 : 1;
  let previous: number[] = [];
  for (let layer = 0; layer <= layers; layer++) {
    const latitude = Math.PI * (layer / layers - 0.5);
    const y = kind === 'sphere' ? Math.sin(latitude) * 0.5 : layer - 0.5;
    const pole = (kind === 'sphere' && (layer === 0 || layer === layers)) || (kind === 'cone' && layer === 1);
    const ring: number[] = [];
    if (pole) {
      ring.push(vertices.push([0, y, 0]) - 1);
    } else if (kind === 'box') {
      for (const [x, z] of [[-0.5, 0.5], [0.5, 0.5], [0.5, -0.5], [-0.5, -0.5]]) {
        ring.push(vertices.push([x, y, z]) - 1);
      }
    } else {
      const radius = kind === 'sphere' ? Math.cos(latitude) * 0.5 : 0.5;
      for (let i = 0; i < sides; i++) {
        const angle = i * Math.PI * 2 / sides;
        ring.push(vertices.push([radius * Math.sin(angle), y, radius * Math.cos(angle)]) - 1);
      }
    }
    if (layer > 0) {
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        const lower = previous.length === 1 ? previous : [previous[i], previous[j]];
        const upper = pole ? ring : [ring[j], ring[i]];
        faces.push([...lower, ...upper]);
      }
    }
    if (!pole && layer === 0) faces.unshift([...ring].reverse());
    if (!pole && layer === layers) faces.unshift(ring);
    previous = ring;
  }
  return { vertices, faces };
}

export function triangulate(vertices: Vec3[], face: number[]): number[][] {
  return triangles(vertices,face);
}

/** Check both file limits and renderability before accepting a load or edit. */
export function validateMesh(value: unknown): PolygonMesh {
  const {vertices,faces}=layout(value);
  for(const v of vertices)checkPoint(v);
  let corners=0;
  for(const face of faces) {
    corners=checkFace(vertices,face,corners);
    triangulate(vertices,face);
  }
  return {vertices,faces};
}

function faceAt(mesh: PolygonMesh, index: number): number[] {
  if (!Number.isInteger(index) || !mesh.faces[index]) throw new Error('Select a face first.');
  return mesh.faces[index];
}

/** A non-indexed render mesh gives each triangle a hard normal. Supply a face for an overlay. */
/** Soft surfaces can share a dynamic vertex across corners on the same
 * projection. The ordinary editable geometry keeps per-face normals. */
/** One normal for each corner, blended over the faces that meet there at less
 * than an angle. Large faces count for more, as on a bevelled edge. */
function roundNormals({ vertices, faces }: PolygonMesh, corners: number[], polygons: number[], angle: number) {
  const around: number[][] = vertices.map(() => []);
  const flat = faces.map((face, i) => {
    for (const v of face) around[v].push(i);
    let x = 0, y = 0, z = 0, [a, b, c] = vertices[face[face.length - 1]];
    for (const v of face) {
      const [p, q, r] = vertices[v];
      x += b * r - c * q; y += c * p - a * r; z += a * q - b * p;
      [a, b, c] = [p, q, r];
    }
    return [x, y, z, Math.hypot(x, y, z) || 1];
  });
  const limit = Math.cos(Math.min(180, angle) * Math.PI / 180) - 1e-6, normals = new Float32Array(corners.length * 3);
  const kept = new Map<number, number>();
  corners.forEach((v, corner) => {
    const face = polygons[Math.floor(corner / 3)], key = face * vertices.length + v, before = kept.get(key);
    if (before !== undefined) return normals.copyWithin(corner * 3, before, before + 3);
    kept.set(key, corner * 3);
    const [nx, ny, nz, size] = flat[face];
    let x = 0, y = 0, z = 0;
    for (const other of around[v]) {
      const [a, b, c, length] = flat[other];
      if ((nx * a + ny * b + nz * c) / (size * length) < limit) continue;
      x += a; y += b; z += c;
    }
    const length = Math.hypot(x, y, z) || 1;
    normals.set([x / length, y / length, z / length], corner * 3);
  });
  return normals;
}

export function meshGeometry(mesh: PolygonMesh, faceIndex?: number, indexed = false, smooth = 0): BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const slots = indexed ? new Map<number,number>() : undefined;
  const indices: number[] = [], vertices: number[] = [];
  const bounds = new Box3().setFromPoints(mesh.vertices.map(v => new Vector3(...v)));
  const min = bounds.min.toArray();
  const size = bounds.getSize(new Vector3()).toArray();
  const polygons: number[] = [], corners: number[] = [];
  const append = (face: number[], index: number) => {
    // Box projection gives authored and converted meshes usable texture
    // coordinates even when their source format supplied no UV set.
    const n = normal(mesh.vertices, face).toArray().map(Math.abs);
    const side = n.indexOf(Math.max(...n));
    const u = side === 0 ? 2 : 0, v = side === 1 ? 2 : 1;
    for (const triangle of triangulate(mesh.vertices, face)) {
      for (const i of triangle) {
        if (slots) {
          // The source index alone is insufficient at a UV projection seam.
          const key = i*3+side;
          const previous = slots.get(key);
          if (previous !== undefined) { indices.push(previous); continue; }
          slots.set(key,vertices.length);
          indices.push(vertices.length);
          vertices.push(i);
        }
        const point = mesh.vertices[i];
        if (smooth) corners.push(i);
        positions.push(...point);
        uvs.push((point[u] - min[u]) / (size[u] || 1), (point[v] - min[v]) / (size[v] || 1));
      }
      polygons.push(index);
    }
  };
  if (faceIndex === undefined) mesh.faces.forEach(append);
  else append(faceAt(mesh, faceIndex), faceIndex);
  const geometry = new BufferGeometry();
  if (slots) {
    geometry.setIndex(indices);
    geometry.userData.softVertices = vertices;
  }
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  if (smooth && !slots) geometry.setAttribute('normal', new Float32BufferAttribute(roundNormals(mesh, corners, polygons, smooth), 3));
  else geometry.computeVertexNormals();
  geometry.userData.polygons = polygons;
  return geometry;
}

/** Translates a Three.js raycast's triangle faceIndex to the editable polygon. */
export function polygonAt(geometry: BufferGeometry, faceIndex: number): number {
  return geometry.userData.polygons?.[faceIndex] ?? -1;
}

// Keep the new cap at the selected index and append its bridge faces.
function bridge(mesh: PolygonMesh, faceIndex: number, transform: (p: Vector3) => Vector3): PolygonMesh {
  const face = faceAt(mesh, faceIndex);
  const vertices = mesh.vertices.slice();
  const faces = mesh.faces.slice();
  const cap = face.map(i => vertices.push(tuple(transform(new Vector3(...vertices[i])))) - 1);
  faces[faceIndex] = cap;
  face.forEach((a, i) => {
    const j = (i + 1) % face.length;
    faces.push([a, face[j], cap[j], cap[i]]);
  });
  return validateMesh({ vertices, faces });
}

/** Extrude by a signed distance along the polygon's local normal. */
export function extrudeFace(mesh: PolygonMesh, faceIndex: number, distance: number): PolygonMesh {
  const direction = normal(mesh.vertices, faceAt(mesh, faceIndex));
  return bridge(mesh, faceIndex, p => p.addScaledVector(direction, distance));
}

/** Move each cap vertex a fraction of the way toward the vertex centroid. */
export function insetFace(mesh: PolygonMesh, faceIndex: number, fraction: number): PolygonMesh {
  if (!(fraction > 0 && fraction < 1)) throw new Error('Inset fraction must be between 0 and 1.');
  const face = faceAt(mesh, faceIndex);
  const center = new Vector3();
  for (const i of face) center.add(new Vector3(...mesh.vertices[i]));
  center.divideScalar(face.length);
  return bridge(mesh, faceIndex, p => p.lerp(center, fraction));
}

function translate(mesh: PolygonMesh, indices: number[], offset: Vec3): PolygonMesh {
  const vertices = mesh.vertices.slice();
  const delta = new Vector3(...offset);
  for (const i of indices) vertices[i] = tuple(new Vector3(...vertices[i]).add(delta));
  return validateMesh({ vertices, faces: mesh.faces });
}

export function moveVertex(mesh: PolygonMesh, index: number, offset: Vec3): PolygonMesh {
  if (!Number.isInteger(index) || !mesh.vertices[index]) throw new Error('Select a vertex first.');
  return translate(mesh, [index], offset);
}

export function moveFace(mesh: PolygonMesh, index: number, offset: Vec3): PolygonMesh {
  return translate(mesh, faceAt(mesh, index), offset);
}

/** Read local polygon data only. No material libraries, textures or other files are opened. */
export function parseOBJ(text: string, fit = true): PolygonMesh {
  if (text.length > 2 * 1024 * 1024) throw new Error('Choose a smaller OBJ file (up to 2 MB).');
  const vertices: Vec3[] = [];
  const faces: number[][] = [];
  const bounds = new Box3();
  for (const line of text.split(/[\r\n]+/)) {
    const [type, ...fields] = line.split('#', 1)[0].trim().split(/\s+/);
    if (type === 'v') {
      if (vertices.length >= maxVertices) throw new Error('Too many OBJ vertices.');
      const v = fields.slice(0, 3).map(Number);
      if (v.length !== 3 || !v.every(Number.isFinite)) throw new Error('Invalid OBJ vertex.');
      const point = new Vector3(...v);
      bounds.expandByPoint(point);
      vertices.push(tuple(point));
    } else if (type === 'f') {
      if (faces.length >= maxFaces || fields.length > maxSides) throw new Error('OBJ exceeds polygon limits.');
      faces.push(fields.map(field => {
        const position = field.split('/', 1)[0];
        if (!/^[+-]?\d+$/.test(position)) throw new Error('Invalid OBJ face index.');
        const i = Number(position);
        return i < 0 ? vertices.length + i : i - 1;
      }));
    }
  }
  if (fit && vertices.length) {
    const center = bounds.getCenter(new Vector3());
    const size = Math.max(...bounds.getSize(new Vector3()).toArray());
    if (!size || !Number.isFinite(size)) throw new Error('Invalid OBJ bounds.');
    for (const v of vertices) new Vector3(...v).sub(center).divideScalar(size).toArray(v);
  }
  return validateMesh({ vertices, faces });
}

export function exportOBJ(mesh: PolygonMesh): string {
  validateMesh(mesh);
  return [
    ...mesh.vertices.map(v => 'v ' + v.join(' ')),
    ...mesh.faces.map(f => 'f ' + f.map(i => i + 1).join(' ')),
  ].join('\n') + '\n';
}
