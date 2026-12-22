import type * as THREE from 'three';

const signature = (light: THREE.Light) => {
  const { shadow, target } = light as THREE.DirectionalLight;
  const { right, far } = shadow.camera as THREE.OrthographicCamera;
  return [light.id, shadow.mapSize.width, right, far, ...light.matrixWorld.elements.slice(12, 15),
    ...target?.matrixWorld.elements.slice(12, 15) ?? []].join();
};

/**
 * Three.js draws every shadow map again for each picture. In the editor nothing
 * casts a different shadow while only the view turns, so keep the maps from the
 * last picture. A light that moved by itself, as the box that follows the
 * camera does, still draws its map.
 */
export function shadowRefresh(renderer: THREE.WebGLRenderer) {
  const maps = renderer.shadowMap, draw = maps.render;
  let changed = true, drawn = '';
  maps.render = (lights, scene, camera) => {
    // Bloom and the lens draw scenes of their own, without lights.
    if (!lights.length) return;
    const now = lights.map(light => light.shadow ? signature(light) : '').join('|');
    if (!changed && now === drawn) return;
    drawn = now;
    draw.call(maps, lights, scene, camera);
  };
  return {
    /** Whether something other than the view changed since the last picture. */
    set changed(value: boolean) { changed = value; },
    dispose() { maps.render = draw; },
  };
}
