import * as THREE from 'three';
import type { GameProject, SceneLight } from './project';

export type StageLight = THREE.DirectionalLight | THREE.SpotLight | THREE.PointLight;

function removeLight(light: StageLight) {
  if ('target' in light) light.target.removeFromParent();
  light.removeFromParent();
  light.shadow.dispose();
}

/** Keep editable lamp identity stable across unrelated scene changes. */
export function syncLights(scene: THREE.Scene, lamps: Map<string, StageLight>, project: GameProject) {
  const descriptors = project.lights ?? [];
  for (const [id, light] of lamps) {
    if (!descriptors.some(l => l.id === id && light.userData.lightType === l.type)) {
      removeLight(light);
      lamps.delete(id);
    }
  }
  let shadows = 0;
  for (const def of descriptors) {
    let light = lamps.get(def.id);
    if (!light) {
      light = makeLight(def);
      lamps.set(def.id,light);
      if ('target' in light) scene.add(light.target);
      scene.add(light);
    }
    light.name = def.name;
    light.visible = !def.hidden;
    light.color.set(def.color);
    light.intensity = def.intensity;
    light.position.set(...def.position);
    if ('distance' in light) light.distance = def.range ?? 0;
    if (light instanceof THREE.SpotLight) {
      light.angle = THREE.MathUtils.degToRad(def.angle ?? 35);
      light.penumbra = def.penumbra ?? 0.35;
    }
    if ('target' in light) {
      light.target.position.set(...def.target);
      light.castShadow = !!def.shadow && light.visible && shadows++ < 2;
      if (!light.castShadow && light.shadow.map) {
        light.shadow.dispose();
        light.shadow.map = null;
      }
    }
  }
}

function makeLight(def: SceneLight): StageLight {
  const light = def.type === 'spot' ? new THREE.SpotLight() :
    def.type === 'point' ? new THREE.PointLight() : new THREE.DirectionalLight();
  light.userData.lightType = def.type;
  light.shadow.mapSize.set(1024,1024);
  fixedLampBox(light);
  return light;
}

export function fixedLampBox(light: StageLight) {
  const { shadow } = light, camera = shadow.camera;
  shadow.bias = -0.00035;
  shadow.normalBias = 0.016*1024/shadow.mapSize.width;
  if (light instanceof THREE.DirectionalLight) {
    Object.assign(camera,{ left:-10,right:10,bottom:-10,top:10 });
  }
  camera.near = 0.05;
  camera.far = 500;
  camera.updateProjectionMatrix();
}
