import * as THREE from 'three';
import type { Vec3 } from '@softn/game';

/** The world axes nearest to right and up on the screen. Seen from above, up is
 * away from the viewer along the ground. Only a level view moves things up. */
export function screenAxes(camera: THREE.Camera): { right: Vec3; up: Vec3 } {
  const right = new THREE.Vector3(), up = new THREE.Vector3(), back = new THREE.Vector3();
  camera.updateWorldMatrix(true, false);
  camera.matrixWorld.extractBasis(right, up, back);
  const sideways = Math.abs(right.x) >= Math.abs(right.z);
  const across: Vec3 = sideways ? [Math.sign(right.x) || 1, 0, 0] : [0, 0, Math.sign(right.z)];
  if (Math.abs(back.y) < .2) return { right: across, up: [0, 1, 0] };
  const away = Math.hypot(back.x, back.z) > .1 ? back.negate() : up;
  return { right: across, up: sideways ? [0, 0, Math.sign(away.z) || -1] : [Math.sign(away.x) || 1, 0, 0] };
}

/** The visible objects whose middle is inside a rectangle of the picture, from -1 to 1. */
export function objectsInBox(camera: THREE.Camera, objects: Map<string, THREE.Object3D>,
  { left, right, top, bottom }: { left: number; right: number; top: number; bottom: number }) {
  const inside = new Set<string>(), box = new THREE.Box3(), at = new THREE.Vector3();
  camera.updateWorldMatrix(true, false);
  for (const [id, object] of objects) {
    if (!object.visible || box.setFromObject(object).isEmpty()) continue;
    box.getCenter(at).project(camera);
    if (Math.abs(at.z) <= 1 && at.x >= left && at.x <= right && at.y >= bottom && at.y <= top) inside.add(id);
  }
  return inside;
}
