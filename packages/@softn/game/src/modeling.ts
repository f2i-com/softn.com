import { Box3, BufferGeometry, Float32BufferAttribute, ShapeUtils, Vector2, Vector3 } from 'three';
import type { PolygonMesh, Vec3 } from './project';

const maxVertices = 8192;
const maxFaces = 8192;
const maxCorners = 32768;
const maxSides = 64;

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

// Sum oriented edge areas so a concave corner or three collinear points at
// the beginning of an n-gon cannot flip the extrusion direction.
function normal(vertices: Vec3[], face: number[]): Vector3 {
  const n = new Vector3();
  let [a, b, c] = vertices[face[face.length - 1]];
  for (const index of face) {
    const [x, y, z] = vertices[index];
    n.x += b * z - c * y;
    n.y += c * x - a * z;
    n.z += a * y - b * x;
    [a, b, c] = [x, y, z];
  }
  if (n.lengthSq() < 1e-20) throw new Error('A face has collapsed to zero area.');
  return n.normalize();
}

export function triangulate(vertices: Vec3[], face: number[]): number[][] {
  const n = tuple(normal(vertices, face));
  if (face.length === 3) return [face];
  // Project along the dominant axis, preserving winding when earcut
  // returns counterclockwise triangles. This also handles concave OBJ faces.
  const axis = n.map(Math.abs).indexOf(Math.max(...n.map(Math.abs)));
  const points = face.map(i => new Vector2(
    vertices[i][(axis + 1) % 3],
    vertices[i][(axis + 2) % 3] * Math.sign(n[axis]),
  ));
  const triangles = ShapeUtils.triangulateShape(points, []);
  if (triangles.length !== face.length - 2) throw new Error('A face overlaps itself or has collapsed.');
  return triangles.map(t => t.map(i => face[i]));
}

/** Check both file limits and renderability before accepting a load or edit. */
export function validateMesh(value: unknown): PolygonMesh {
  const { vertices, faces } = (value ?? {}) as Partial<PolygonMesh>;
  if (!Array.isArray(vertices) || vertices.length < 3 || vertices.length > maxVertices) {
    throw new Error(`A mesh needs 3 to ${maxVertices} vertices.`);
  }
  if (!Array.isArray(faces) || !faces.length || faces.length > maxFaces) {
    throw new Error(`A mesh needs 1 to ${maxFaces} faces.`);
  }
  for (const v of vertices) {
    if (!Array.isArray(v) || v.length !== 3 || !v.every(x => Number.isFinite(x) && Math.abs(x) <= 10000)) {
      throw new Error('Expected XYZ coordinates between −10,000 and 10,000.');
    }
  }
  let corners = 0;
  for (const face of faces) {
    if (!Array.isArray(face) || face.length < 3 || face.length > maxSides) {
      throw new Error(`Each face needs 3 to ${maxSides} corners.`);
    }
    corners += face.length;
    if (corners > maxCorners) throw new Error(`A mesh may have up to ${maxCorners} face corners.`);
    if (new Set(face).size !== face.length || face.some(i => !Number.isInteger(i) || i < 0 || i >= vertices.length)) {
      throw new Error('A face refers to a missing or repeated vertex.');
    }
    triangulate(vertices, face);
  }
  return { vertices, faces };
}

function faceAt(mesh: PolygonMesh, index: number): number[] {
  if (!Number.isInteger(index) || !mesh.faces[index]) throw new Error('Select a face first.');
  return mesh.faces[index];
}

/** A non-indexed render mesh gives each triangle a hard normal. Supply a face for an overlay. */
/** Soft surfaces can share a dynamic vertex across corners on the same
 * projection. The ordinary editable geometry keeps per-face normals. */
export function meshGeometry(mesh: PolygonMesh, faceIndex?: number, indexed = false): BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const slots = indexed ? new Map<number,number>() : undefined;
  const indices: number[] = [], vertices: number[] = [];
  const bounds = new Box3().setFromPoints(mesh.vertices.map(v => new Vector3(...v)));
  const min = bounds.min.toArray();
  const size = bounds.getSize(new Vector3()).toArray();
  const polygons: number[] = [];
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
  geometry.computeVertexNormals();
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
