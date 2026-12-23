import * as THREE from 'three';
import { createGameCamera, createModel, disposeModel, disposeObject, frameCamera, GameScene, makeNode, openingCamera, parseModel, renderGameFrame } from '@softn/game';
import { butterflySource } from '../src/butterfly';
import { assets, type Asset } from '../src/library';
import { starters } from '../src/starters';

/** Draw every asset of the library with the models the game uses. Runs in the page
 * that draw-asset-pictures.mjs opens, never in the editor. */
export async function assetPictures(width: number, height: number) {
  const pictures: Partial<Record<Asset, string>> = {};
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setSize(width, height);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(26, width / height, 0.01, 200);
  const sun = new THREE.DirectionalLight(0xfff0df, 2.6);
  sun.position.set(-2, 5, 4);
  scene.add(sun, new THREE.HemisphereLight(0xffffff, 0xd4d2ff, 1.9));
  for (const kind of assets) {
    const model = kind === 'gltf' ? (await parseModel(butterflySource())).scene : createModel(makeNode(kind, kind));
    if (kind === 'gltf') model.rotation.x = 0.8;
    scene.add(model);
    const bounds = new THREE.Box3().setFromObject(model);
    const center = bounds.getCenter(new THREE.Vector3()), size = bounds.getSize(new THREE.Vector3());
    const extent = Math.max(size.x * 0.92, size.y + size.z * 0.24);
    camera.position.set(kind === 'gate' || kind === 'gltf' ? 0.18 : 0.57,
      kind === 'island' || kind === 'terrain' ? 0.85 : 0.4, 1).setLength(extent * 2.62).add(center);
    camera.lookAt(center);
    renderer.render(scene, camera);
    pictures[kind] = renderer.domElement.toDataURL('image/webp', 0.9);
    scene.remove(model);
    if (kind === 'gltf') disposeModel(model);
    else disposeObject(model);
  }
  renderer.dispose();
  return pictures;
}

/** Draw each 3D starter of New scene as Play opens on it. An empty scene has no picture,
 * and those of 2D games were taken while they were played. */
export function starterPictures(width: number, height: number) {
  const pictures: Record<string, string> = {};
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setSize(width, height);
  for (const { id, flat, create } of starters) {
    if (flat) continue;
    const project = create();
    if (!project.nodes.length) continue;
    const world = new GameScene(project), pose = openingCamera(project), camera = createGameCamera(pose);
    frameCamera(camera, width / height, pose);
    world.updateEffects(0, camera);
    renderGameFrame(renderer, world.scene, camera);
    pictures[id] = renderer.domElement.toDataURL('image/webp', 0.86);
    world.dispose();
  }
  renderer.dispose();
  return pictures;
}
