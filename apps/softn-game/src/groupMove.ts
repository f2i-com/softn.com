import * as THREE from 'three';
import type { GameNode } from '@softn/game';
import { gizmoPatch } from './gizmo';

export interface Pose { position: THREE.Vector3; quaternion: THREE.Quaternion; scale: THREE.Vector3 }
export const poseOf = ({ position, quaternion, scale }: Pose): Pose =>
  ({ position: position.clone(), quaternion: quaternion.clone(), scale: scale.clone() });

const axes = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];

/**
 * Carry one object along with a gizmo that several share. `from` and `to` are the
 * gizmo before and after. Uneven scaling of a turned object would shear it, which
 * a project cannot store, so each of its axes takes the stretch along itself.
 */
export function carry(part: Pose, from: Pose, to: Pose): Pose {
  const back = from.quaternion.clone().invert();
  const stretch = to.scale.clone().divide(from.scale);
  const position = part.position.clone().sub(from.position).applyQuaternion(back).multiply(stretch)
    .applyQuaternion(to.quaternion).add(to.position);
  const inside = back.clone().multiply(part.quaternion);
  const scale = part.scale.clone();
  axes.forEach((unit, i) => scale.setComponent(i,
    scale.getComponent(i) * unit.clone().applyQuaternion(inside).multiply(stretch).length()));
  return { position, quaternion: to.quaternion.clone().multiply(inside), scale };
}

/** What a shared drag changed on one object. Turning and scaling also move it. */
export function carriedPatch(mode: 'translate' | 'rotate' | 'scale', object: THREE.Object3D, node: GameNode): Partial<GameNode> {
  return { ...gizmoPatch('translate', object, node), ...gizmoPatch(mode, object, node) };
}
