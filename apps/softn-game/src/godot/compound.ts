import { Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { validateBody, type ColliderSettings, type GameNode, type Vec3 } from '@softn/game';
import { capsuleDimensions, primitive } from './geometry';
import { type Entry, type Warn } from './text';

export interface Collider { shape: Entry; world: Matrix4 }

/** Convert each collision frame into the visual node's local axes. Studio
 * tracks absolute collider dimensions, so only invert pose, never scale. */
export function compound(node: GameNode, shapes: Collider[], warn: Warn) {
  if (!shapes.length || shapes.length > 8) return;
  const [rx, ry, rz] = node.rotation.map(MathUtils.degToRad);
  const q = new Quaternion().setFromEuler(new Euler(rx, ry, rz));
  const inverse = new Matrix4().compose(new Vector3(...node.position), q, new Vector3(1,1,1)).invert();
  const parts: ColliderSettings[] = [];
  for (const { shape, world } of shapes) {
    if (!/^(Box|Sphere|Capsule)Shape/.test(shape.type)) return;
    const local = inverse.clone().multiply(world);
    if (shape.old && /^Capsule/.test(shape.type)) local.multiply(new Matrix4().makeRotationX(Math.PI / 2));
    const position = new Vector3(), rotation = new Quaternion(), scale = new Vector3();
    local.decompose(position, rotation, scale);
    const rebuilt = new Matrix4().compose(position, rotation.normalize(), scale);
    if (rebuilt.elements.some((v,i) => Math.abs(v - local.elements[i]) > .001)) return;
    const offset = position.toArray(), e = new Euler().setFromQuaternion(rotation);
    const pose = { offset, rotation: [e.x,e.y,e.z].map(MathUtils.radToDeg) as Vec3 };
    scale.x = Math.abs(scale.x);
    if (/^Capsule/.test(shape.type)) {
      const dim = capsuleDimensions(shape);
      const radius = dim.radius * Math.min(scale.x, scale.z);
      const height = Math.max(2 * radius, (dim.length + 2 * dim.radius) * scale.y);
      if (Math.abs(scale.x - scale.z) > .001) warn('Capsule radii use the narrower horizontal axis.');
      parts.push({ ...pose, shape: 'capsule', radius, height });
    } else {
      const bounds = primitive(shape, 'bounds', warn);
      const size = new Vector3(...bounds.scale).multiply(scale);
      if (bounds.kind === 'box') parts.push({ ...pose, shape: 'box', size: size.toArray() });
      else {
        if (Math.max(...size.toArray()) - Math.min(...size.toArray()) > .001) {
          warn('Nonuniformly scaled spheres use the largest radius.');
        }
        parts.push({ offset, shape: 'sphere', radius: Math.max(...size.toArray()) / 2 });
      }
    }
  }
  try { validateBody({ type: 'static', colliders: parts }); }
  catch { return; }
  return parts;
}
