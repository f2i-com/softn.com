import {ShapeUtils,Vector2,Vector3} from 'three';
import type {PolygonMesh,Vec3} from './project';

export const maxVertices = 8192;
export const maxFaces = 8192;
const maxCorners = 32768;
export const maxSides = 64;

// Sum oriented edge areas so a concave corner or three collinear points at
// the beginning of an n-gon cannot flip the extrusion direction.
export function normal(vertices: Vec3[], face: number[]): Vector3 {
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

export function triangles(vertices: Vec3[],face:number[],n=normal(vertices,face).toArray()):number[][] {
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

export function layout(value:unknown):PolygonMesh {
  const { vertices, faces } = (value ?? {}) as Partial<PolygonMesh>;
  if (!Array.isArray(vertices) || vertices.length < 3 || vertices.length > maxVertices) {
    throw new Error(`A mesh needs 3 to ${maxVertices} vertices.`);
  }
  if (!Array.isArray(faces) || !faces.length || faces.length > maxFaces) {
    throw new Error(`A mesh needs 1 to ${maxFaces} faces.`);
  }
  return {vertices,faces};
}

export function checkPoint(v:Vec3) {
  if (!Array.isArray(v) || v.length !== 3 || !v.every(x => Number.isFinite(x) && Math.abs(x) <= 10000)) {
    throw new Error('Expected XYZ coordinates between −10,000 and 10,000.');
  }
}

export function checkFace(vertices:Vec3[],face:number[],corners:number) {
  if (!Array.isArray(face) || face.length < 3 || face.length > maxSides) {
    throw new Error(`Each face needs 3 to ${maxSides} corners.`);
  }
  corners += face.length;
  if (corners > maxCorners) throw new Error(`A mesh may have up to ${maxCorners} face corners.`);
  if (new Set(face).size !== face.length || face.some(i => !Number.isInteger(i) || i < 0 || i >= vertices.length)) {
    throw new Error('A face refers to a missing or repeated vertex.');
  }
  return corners;
}
