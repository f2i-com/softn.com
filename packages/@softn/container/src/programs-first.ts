import type { Camera, Material, Object3D, Scene, WebGLRenderer } from 'three';

type Drawn = Object3D & { isMesh?: boolean; isPoints?: boolean; isLine?: boolean; isSprite?: boolean; material?: Material | Material[] };

/**
 * Starts the programs of all new materials before a scene is drawn. The browser prepares them
 * side by side then. three starts each when its object is drawn and waits for it there, one
 * after the other: in Chrome on Windows, where a large one takes seconds, a game with three of
 * them stayed black for 10 s at its first start instead of 4.
 */
export function programsFirst(renderer: WebGLRenderer): void {
  const draw = renderer.render.bind(renderer);
  // Colours for the screen are worked out by the programs, those for a texture are not: two sorts.
  const started = [new WeakSet<Material>(), new WeakSet<Material>()];
  const start = (scene: Scene, camera: Camera) => {
    const known = started[renderer.getRenderTarget() ? 1 : 0], fresh: Drawn[] = [];
    scene.traverseVisible((object: Drawn) => {
      const material = object.material;
      if (!material || !(object.isMesh || object.isPoints || object.isLine || object.isSprite)) return;
      if (Array.isArray(material)) {
        let one = false;
        for (const m of material) if (!known.has(m)) { known.add(m); one = true; }
        if (one) fresh.push(object);
      } else if (!known.has(material)) { known.add(material); fresh.push(object); }
    });
    // A single one gains nothing by it.
    if (fresh.length < 2) return;
    // Only these, with the lights of the whole scene.
    const those = { traverse: (visit: (object: Object3D) => void) => fresh.forEach(visit), traverseVisible() {} };
    renderer.compile(those as unknown as Scene, camera, scene);
  };
  renderer.render = (scene: Object3D, camera: Camera) => {
    if ((scene as Scene).isScene && !(scene as Scene).overrideMaterial) {
      try { start(scene as Scene, camera); } catch { /* Drawing goes on without, and says what is wrong. */ }
    }
    draw(scene, camera);
  };
}
