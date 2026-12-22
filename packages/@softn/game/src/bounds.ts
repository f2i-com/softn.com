import * as THREE from 'three';
import type { GameNode } from './project';

/** The space an object takes around its own origin, before its scale. A glTF model
 * is drawn by the host, so its size comes from the project and not from its triangles. */
export function objectBounds(node:GameNode,object:THREE.Object3D) {
  const box=new THREE.Box3();
  if(node.model)return box.setFromCenterAndSize(new THREE.Vector3(...node.model.center ?? [0,0,0]),new THREE.Vector3(...node.model.size));
  object.traverse(part=>{
    const points=part instanceof THREE.Mesh && part.geometry.attributes.position;
    if(points)box.union(new THREE.Box3().setFromBufferAttribute(points));
  });
  return box.isEmpty() ? box.setFromCenterAndSize(new THREE.Vector3(),new THREE.Vector3()) : box;
}
