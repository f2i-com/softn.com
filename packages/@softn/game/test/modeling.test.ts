import { describe, it, expect } from 'vitest';
import { Mesh, Raycaster, Vector3 } from 'three';
import {
  exportOBJ, extrudeFace, insetFace, meshGeometry, moveFace, moveVertex,
  parseOBJ, polygonAt, primitiveMesh, validateMesh,
} from '../src/modeling';
import type { PolygonMesh } from '../src/project';

// Each edge of a closed solid occurs twice, once in each direction.
function expectClosed(mesh: PolygonMesh) {
  const edges: string[] = [];
  const reversed: string[] = [];
  for (const face of mesh.faces) {
    face.forEach((a, i) => {
      const b = face[(i + 1) % face.length];
      edges.push(`${a}-${b}`);
      reversed.push(`${b}-${a}`);
    });
  }
  expect(new Set(edges).size).toBe(edges.length);
  expect(edges.sort()).toEqual(reversed.sort());
}

describe('polygon modeling', () => {
  it.each(['box', 'cone', 'cylinder', 'sphere'] as const)('creates a closed unit %s with outward hard normals', kind => {
    const mesh = primitiveMesh(kind);
    expectClosed(mesh);
    const geometry = meshGeometry(mesh);
    geometry.computeBoundingBox();
    expect(geometry.boundingBox!.getSize(new Vector3()).toArray()).toEqual([1, 1, 1]);
    expect(geometry.boundingBox!.getCenter(new Vector3()).length()).toBeCloseTo(0);
    const { position, normal } = geometry.attributes;
    expect(position.count).toBe(mesh.faces.reduce((n, face) => n + 3 * (face.length - 2), 0));
    for (let i = 0; i < position.count; i += 3) {
      const n = new Vector3().fromBufferAttribute(normal, i);
      expect(n.dot(new Vector3().fromBufferAttribute(position, i))).toBeGreaterThan(0);
      expect(n.equals(new Vector3().fromBufferAttribute(normal, i + 1))).toBe(true);
    }
  });

  it('maps raycast triangles to the same editable polygon and isolated overlay', () => {
    const box = primitiveMesh('box');
    const object = new Mesh(meshGeometry(box));
    const hits = [-0.4, 0.4].map(x => {
      const ray = new Raycaster(new Vector3(x, 2, 0.1), new Vector3(0, -1, 0));
      return ray.intersectObject(object)[0].faceIndex!;
    });
    expect(hits[0]).not.toBe(hits[1]);
    expect(hits.map(i => polygonAt(object.geometry, i))).toEqual([0, 0]);
    const overlay = meshGeometry(box, 3);
    expect(overlay.attributes.position.count).toBe(6);
    expect(polygonAt(overlay, 1)).toBe(3);
    expect(polygonAt(overlay, 2)).toBe(-1);
  });

  it('insets and extrudes the same cap in both directions, keeping undo snapshots intact', () => {
    const box = primitiveMesh('box');
    const ring = insetFace(box, 0, 0.5);
    const raised = extrudeFace(ring, 0, 0.25);
    const pocket = extrudeFace(ring, 0, -0.25);
    expect(box).toEqual(primitiveMesh('box'));
    expect(ring.faces).toHaveLength(10);
    expect(raised.faces).toHaveLength(14);
    expect(raised.vertices).toHaveLength(16);
    expect(raised.vertices[raised.faces[0][0]]).toEqual([-0.25, 0.75, 0.25]);
    expect(pocket.vertices[pocket.faces[0][0]]).toEqual([-0.25, 0.25, 0.25]);
    expectClosed(raised);
    expectClosed(pocket);
  });

  it('moves shared corners and selected polygons without unwelding adjacent faces', () => {
    const box = primitiveMesh('box');
    const taller = moveFace(box, 0, [0, 1, 0]);
    const corner = taller.faces[0][1];
    const slanted = moveVertex(taller, corner, [0.5, 0, 0]);
    expect(box.vertices[corner]).toEqual([0.5, 0.5, 0.5]);
    expect(taller.vertices[corner]).toEqual([0.5, 1.5, 0.5]);
    expect(slanted.vertices[corner]).toEqual([1, 1.5, 0.5]);
    expect(slanted.faces).toEqual(box.faces);
    expectClosed(slanted);
  });

  it('rejects collapsed faces, invalid selections, nonfinite transforms and excessive mesh sizes', () => {
    const box = primitiveMesh('box');
    expect(() => moveFace(box, 0, [0, -1, 0])).toThrow();
    expect(() => moveVertex(box, -1, [1, 0, 0])).toThrow();
    expect(() => insetFace(box, 0, 1)).toThrow();
    expect(() => extrudeFace(box, 0, NaN)).toThrow();
    expect(() => meshGeometry(box, 6)).toThrow();
    expect(() => validateMesh({ ...box, faces: [[0, 1, 8]] })).toThrow();
    expect(() => validateMesh({ ...box, vertices: Array(8193).fill([0, 0, 0]) })).toThrow();
  });
});

describe('local OBJ', () => {
  it('centers and fits a concave polygon, resolving slashed and relative indices', () => {
    const mesh = parseOBJ(`
      mtllib ignored.mtl
      v 8 0 1
      v 8 2 1
      v 10 2 1
      v 10 0 1
      v 9 1 1
      f 1/1/1 2//2 3 -2 -1 # clockwise
    `);
    expect(mesh.vertices[0]).toEqual([-0.5, -0.5, 0]);
    expect(mesh.faces).toEqual([[0, 1, 2, 3, 4]]);
    const geometry = meshGeometry(mesh);
    expect(geometry.attributes.position.count).toBe(9);
    for (let i = 0; i < 9; i++) expect(geometry.attributes.normal.getZ(i)).toBeCloseTo(-1);
  });

  it('round-trips local coordinates and topology with fitting disabled', () => {
    const mesh = extrudeFace(primitiveMesh('cylinder'), 0, 2);
    expect(parseOBJ(exportOBJ(mesh), false)).toEqual(mesh);
  });

  it.each(['', 'v 1 2 x', 'f 0 2 3', 'f 1 2 2', 'f 1 2 4', 'f 1 -4 3', 'f 1 2x 3'])('rejects invalid data %s', line => {
    expect(() => parseOBJ('v 0 0 0\nv 1 0 0\nv 0 1 0\n' + line)).toThrow();
  });
});
