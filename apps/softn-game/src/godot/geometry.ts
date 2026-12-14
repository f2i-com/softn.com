import { BufferGeometry, CapsuleGeometry, CylinderGeometry, Euler, MathUtils, Matrix4, Quaternion, TorusGeometry, Vector3 } from 'three';
import { makeNode, validateMesh, type GameNode, type Vec3 } from '@softn/game';
import { numeric, tuple, type Entry, type Props, type Warn } from './text';

export function color(value: Props[string]) {
  const channels = tuple(value, 4) ?? tuple(value, 3);
  return channels && '#' + channels.slice(0, 3).map(n =>
    Math.round(MathUtils.clamp(n, 0, 1) * 255).toString(16).padStart(2, '0')).join('');
}

export function transform(props: Props) {
  // Both engines use right-handed Y-up coordinates. Godot serializes the
  // basis row by row, followed by the origin in parent coordinates.
  const t = tuple(props.transform, 12);
  if (t) return new Matrix4().set(
    t[0], t[1], t[2], t[9], t[3], t[4], t[5], t[10], t[6], t[7], t[8], t[11], 0, 0, 0, 1,
  );
  const position = tuple(props.position ?? props.translation, 3) ?? [0, 0, 0];
  const scale = tuple(props.scale, 3) ?? [1, 1, 1];
  const rotation = tuple(props.rotation, 3) ?? tuple(props.rotation_degrees, 3)?.map(MathUtils.degToRad) ?? [0, 0, 0];
  const order = (['XYZ', 'XZY', 'YXZ', 'YZX', 'ZXY', 'ZYX'] as const)[numeric(props.rotation_order, 2)] ?? 'YXZ';
  const q = tuple(props.quaternion, 4);
  const quaternion = q ? new Quaternion(...q).normalize() :
    new Quaternion().setFromEuler(new Euler(rotation[0], rotation[1], rotation[2], order));
  return new Matrix4().compose(new Vector3(...position), quaternion, new Vector3(...scale));
}

export function applyWorld(node: GameNode, matrix: Matrix4, warn: Warn, source: Entry) {
  const p = new Vector3(), s = new Vector3(), q = new Quaternion();
  const world = matrix.clone();
  // Godot 3 capsules point along local Z. Rotate the object, keeping the
  // geometry and the Studio collider in the same local Y frame.
  if (source.old && /^Capsule/.test(source.type)) world.multiply(new Matrix4().makeRotationX(Math.PI / 2));
  world.scale(new Vector3(...node.scale)).decompose(p, q, s);
  if (!Number.isFinite(q.lengthSq()) || p.toArray().some(v => !Number.isFinite(v) || Math.abs(v) > 10000)) {
    throw new Error('Invalid or out-of-range transform.');
  }
  const e = new Euler().setFromQuaternion(q.normalize());
  node.position = p.toArray();
  node.rotation = [e.x, e.y, e.z].map(MathUtils.radToDeg) as Vec3;
  node.scale = s.toArray().map(v => {
    if (v < 0.01 || v > 100) warn('Mirrored or extreme scales were adjusted to fit the editor.');
    return MathUtils.clamp(Math.abs(v), 0.01, 100);
  }) as Vec3;
}

export function capsuleDimensions({ props, old }: Entry) {
  const radius = numeric(props.radius, old ? 1 : .5);
  // Godot 3's mid_height (mesh) and height (shape) exclude the two caps.
  const length = old ? numeric(props.mid_height ?? props.height, 1) : numeric(props.height, 2) - 2 * radius;
  return { radius, length: Math.max(0, length) };
}

// Preserve non-native primitive shapes as editable polygons.
function polygon(id: string, geometry: BufferGeometry) {
  const vertices: Vec3[] = [], faces: number[][] = [];
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) vertices.push([position.getX(i), position.getY(i), position.getZ(i)]);
  const indices = geometry.index!;
  for (let i = 0; i < indices.count; i += 3) {
    const face = [indices.getX(i), indices.getX(i + 1), indices.getX(i + 2)];
    const [a, b, c] = face.map(index => new Vector3(...vertices[index]));
    if (b.sub(a).cross(c.sub(a)).lengthSq() > 1e-20) faces.push(face);
  }
  geometry.dispose();
  return makeNode('mesh', id, { mesh: validateMesh({ vertices, faces }) });
}

export function primitive(entry: Entry, id: string, warn: Warn) {
  const { props: p, old } = entry;
  const type = entry.type.replace(/^CSG/, '').replace(/(?:Mesh|Shape)?(?:3D)?$/, '');
  const unit = old ? 2 : 1;
  const radius = numeric(p.radius, unit / 2);
  if (type === 'Box' || type === 'Cube') {
    const scale = tuple(p.size, 3) ?? tuple(p.extents, 3)?.map(n => n * 2) ??
      [numeric(p.width, unit), numeric(p.height, unit), numeric(p.depth, unit)];
    return makeNode('box', id, { scale: scale as Vec3 });
  }
  if (type === 'Sphere') {
    if (p.is_hemisphere === 'true') warn('Hemispheres were approximated with spheres.');
    const height = entry.type === 'SphereMesh' ? numeric(p.height, unit) : 2 * radius;
    return makeNode('sphere', id, { scale: [2 * radius, height, 2 * radius] });
  }
  if (type === 'Cylinder') {
    const h = numeric(p.height, 2);
    const top = numeric(p.top_radius, p.cone === 'true' ? 0 : radius);
    const bottom = numeric(p.bottom_radius, radius);
    if (bottom && (top === bottom || !top)) {
      return makeNode(top ? 'cylinder' : 'cone', id, { scale: [2 * bottom, h, 2 * bottom] });
    }
    return polygon(id, new CylinderGeometry(top, bottom, h, 20));
  }
  if (type === 'Capsule') {
    return polygon(id, new CapsuleGeometry(radius, capsuleDimensions(entry).length, 4, 16));
  }
  if (type === 'Torus') {
    const inner = numeric(p.inner_radius, 0.5), outer = numeric(p.outer_radius, 1);
    return polygon(id, new TorusGeometry((inner + outer) / 2, (outer - inner) / 2, 8, 20).rotateX(-Math.PI / 2));
  }
  if (type === 'Plane' || type === 'Quad') {
    const [w, h] = tuple(p.size, 2) ?? (type === 'Plane' ? [2, 2] : [1, 1]);
    const axis = numeric(p.orientation, type === 'Plane' ? 1 : 2);
    const offset = new Vector3(...(tuple(p.center_offset, 3) ?? [0, 0, 0]));
    const vertices = [[-w, -h], [w, -h], [w, h], [-w, h]].map(([u, v]) => {
      const point = axis === 0 ? new Vector3(0, v, -u) : axis === 1 ? new Vector3(u, 0, -v) : new Vector3(u, v, 0);
      return point.multiplyScalar(0.5).add(offset).toArray();
    });
    return makeNode('mesh', id, { mesh: validateMesh({ vertices, faces: [[0, 1, 2, 3]] }) });
  }
  throw new Error('Unsupported geometry ' + entry.type);
}
