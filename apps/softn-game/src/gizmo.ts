import * as THREE from 'three';
import type { GameNode, Vec3 } from '@softn/game';

const rounded = (v: number) => Math.round(v * 1000) / 1000;
export const vec = (v: THREE.Vector3) => v.toArray().map(rounded) as Vec3;

/** What one gizmo drag changed. Its mode owns a single field, and an axis the
 * drag left alone keeps the exact number the project already has. */
export function gizmoPatch(mode: 'translate' | 'rotate' | 'scale', obj: THREE.Object3D, node: GameNode): Partial<GameNode> {
  const field = (next: THREE.Vector3, before: Vec3, round = rounded) =>
    next.toArray().map((v, i) => Math.abs(v - before[i]) < 1e-9 ? before[i] : round(v)) as Vec3;
  if (mode === 'translate') return { position: field(obj.position.clampScalar(-10000, 10000), node.position) };
  // Imported models are often scaled to a hundredth. Three decimals would
  // resize and distort them, so keep significant digits instead.
  if (mode === 'scale') return { scale: field(obj.scale.clampScalar(0.01, 100), node.scale, v => Number(v.toPrecision(5))) };
  if (node.terrain) return { rotation: [0, rounded(2 * Math.atan2(obj.quaternion.y, obj.quaternion.w) * 180 / Math.PI), 0] };
  return { rotation: field(new THREE.Vector3(obj.rotation.x, obj.rotation.y, obj.rotation.z).multiplyScalar(180 / Math.PI), node.rotation) };
}
