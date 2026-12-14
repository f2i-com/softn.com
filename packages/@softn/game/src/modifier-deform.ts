import { Matrix4, Vector3 } from 'three';
import type { MeshModifier, ModifierGeometry, ModifierReference } from './modifiers';
import type { Vec3 } from './project';

type Settings<K extends MeshModifier['kind']> = Extract<MeshModifier, {kind: K}>;
const radians = Math.PI / 180;

function frame(reference?: ModifierReference, override?: Matrix4) {
  return override ?? (reference ? new Matrix4().fromArray(reference.matrix) : new Matrix4());
}

/** The amount spans the selected part of the bounding box. Its phase is
 * anchored at the origin, so moving an external pivot also moves the bend.
 * Extend rigidly beyond the clipping planes instead of collapsing end caps. */
export function deform(mesh: ModifierGeometry, mod: Settings<'deform'>, pivot?: Matrix4, up = 1) {
  const { axis, method, lock, limits } = mod;
  const world = frame(mod.reference, pivot);
  const local = world.clone().invert();
  const bend = method === 'bend';
  const length = bend ? (axis === up ? 0 : up) : axis;
  const points = mesh.vertices.map(v => new Vector3(...v).applyMatrix4(local).toArray());
  let min = Infinity, max = -Infinity;
  for (const p of points) {
    min = Math.min(min, p[length]);
    max = Math.max(max, p[length]);
  }
  const start = min + (max - min) * limits[0], end = min + (max - min) * limits[1];
  const amount = bend || method === 'twist' ? mod.angle * radians : mod.factor;
  if (end - start < 1e-7 || Math.abs(amount) < 1e-8) return mesh;
  const k = amount / (end - start);
  const a = (axis + 1) % 3, b = (axis + 2) % 3;
  const vertices = points.map(p => {
    const h = Math.max(start, Math.min(end, p[length]));
    if (bend) {
      const radial = 3 - length - axis;
      const x = p[radial], d = p[length] - h;
      const s = Math.sin(k * h), c = Math.cos(k * h);
      p[radial] = x * c + (1 - c) / k + d * s;
      p[length] = (1 / k - x) * s + d * c;
    } else if (method === 'twist') {
      // Locking an axis removes that coordinate from the rotation and
      // restores its original offset afterwards.
      const x = lock & (1 << a) ? 0 : p[a], y = lock & (1 << b) ? 0 : p[b];
      const s = Math.sin(k * h), c = Math.cos(k * h);
      p[a] += (c - 1) * x - s * y;
      p[b] += s * x + (c - 1) * y;
    } else {
      const scale = 1 + k * (method === 'stretch' ? h * h - 1 : h);
      if (!(lock & (1 << a))) p[a] *= scale;
      if (!(lock & (1 << b))) p[b] *= scale;
      if (method === 'stretch') p[axis] += k * h;
    }
    return new Vector3(...p).applyMatrix4(world).toArray();
  });
  return { ...mesh, vertices };
}

export function cast(mesh: ModifierGeometry, mod: Settings<'cast'>, pivot?: Matrix4, up = 1) {
  if (mod.factor === 0 || !mod.axes) return mesh;
  const target = frame(mod.reference, pivot);
  const world = mod.transform ? target : new Matrix4().copyPosition(target);
  const inverse = world.clone().invert();
  const points = mesh.vertices.map(v => new Vector3(...v).applyMatrix4(inverse));
  const size = mod.useRadius ? mod.radius : mod.size;
  const bounds = new Vector3();
  let distance = 0;
  if (!size) {
    // Automatic dimensions are measured from the pivot in mesh space,
    // even when the controller rotates or scales the projection itself.
    const center = new Vector3().setFromMatrixPosition(target), p = new Vector3();
    for (const vertex of mesh.vertices) {
      p.fromArray(vertex).sub(center);
      bounds.x = Math.max(bounds.x, Math.abs(p.x));
      bounds.y = Math.max(bounds.y, Math.abs(p.y));
      bounds.z = Math.max(bounds.z, Math.abs(p.z));
      distance += p.length();
    }
  }
  const extents = size ? [size,size,size] : bounds.toArray();
  const radius = size || distance / points.length;
  const vertices = points.map((p,i) => {
    let ratio: number;
    if (mod.shape === 'cuboid') {
      let max = 0;
      for (let j = 0; j < 3; j++) {
        const value = Math.abs(p.getComponent(j));
        if (mod.radius && value > mod.radius) return mesh.vertices[i];
        if (extents[j]) max = Math.max(max, value / extents[j]);
      }
      if (!max) return mesh.vertices[i];
      ratio = 1 / max;
    } else {
      const q = p.clone();
      if (mod.shape === 'cylinder') q.setComponent(up,0);
      const length = q.length();
      if (length < 1e-10 || (mod.radius && length > mod.radius)) return mesh.vertices[i];
      ratio = radius / length;
    }
    for (let j = 0; j < 3; j++) {
      if (mod.shape === 'cylinder' && j === up) continue;
      if (mod.axes & (1 << j)) p.setComponent(j,p.getComponent(j) * (1 + (ratio - 1) * mod.factor));
    }
    return p.applyMatrix4(world).toArray();
  });
  return { ...mesh, vertices };
}

/** A texture-free Displace uses a constant sample of 1. Compute angle-weighted
 * normals over the control cage, before the renderer duplicates triangle corners. */
export function displace(mesh: ModifierGeometry, mod: Settings<'displace'>) {
  const displacement = mod.strength * (1 - mod.midLevel);
  if (!displacement) return mesh;
  if (mod.direction !== 'normal') {
    const index = 'xyz'.indexOf(mod.direction);
    const vertices = mesh.vertices.map(p => {
      const copy: Vec3 = [...p];
      copy[index] += displacement;
      return copy;
    });
    return { ...mesh, vertices };
  }
  const points = mesh.vertices.map(v => new Vector3(...v));
  const normals = points.map(() => new Vector3());
  const left = new Vector3(), right = new Vector3(), normal = new Vector3();
  for (const face of mesh.faces) {
    normal.set(0,0,0);
    face.forEach((v,j) => normal.add(left.crossVectors(points[v],points[face[(j + 1) % face.length]])));
    normal.normalize();
    face.forEach((v,j) => {
      left.subVectors(points[face[(j + face.length - 1) % face.length]], points[v]);
      right.subVectors(points[face[(j + 1) % face.length]], points[v]);
      normals[v].addScaledVector(normal, left.angleTo(right));
    });
  }
  const vertices = points.map((p,i) => p.addScaledVector(normals[i].normalize(), displacement).toArray());
  return { ...mesh, vertices };
}
