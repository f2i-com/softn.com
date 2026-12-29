import * as THREE from 'three';
import type { softwarePreview as SoftwarePreview } from './softwarePreview';

/** Where to stand to see all of a box from this side. */
export function standBack(camera: THREE.PerspectiveCamera, box: THREE.Box3, side: THREE.Vector3) {
  const center = box.getCenter(new THREE.Vector3()), up = Math.tan(camera.fov * Math.PI / 360), across = up * camera.aspect;
  camera.position.copy(center).add(side);
  camera.lookAt(center);
  const turn = camera.quaternion.clone().invert(), corner = new THREE.Vector3();
  let far = 0;
  for (let i = 0; i < 8; i++) {
    corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(center).applyQuaternion(turn);
    far = Math.max(far, corner.z + Math.max(Math.abs(corner.x) / across, Math.abs(corner.y) / up));
  }
  far = Math.max(1e-4, far) * 1.07;
  const reach = box.getSize(corner).length();
  camera.position.copy(center).addScaledVector(side.clone().normalize(), far);
  camera.near = Math.max(far / 1000, (far - reach) * .5);
  camera.far = far + reach * 2;
  camera.updateProjectionMatrix();
}

/** What was drawn over nothing, bottom row first and mixed with black at its edges, as the pixels of a picture. */
export function uprightPixels(drawn: Uint8Array, width: number, height: number) {
  const pixels = new Uint8ClampedArray(drawn.length), row = width * 4;
  for (let y = 0; y < height; y++) for (let x = 0; x < row; x += 4) {
    const from = (height - 1 - y) * row + x, to = y * row + x, alpha = drawn[from + 3];
    if (!alpha) continue;
    for (let i = 0; i < 3; i++) pixels[to + i] = drawn[from + i] * 255 / alpha;
    pixels[to + 3] = alpha;
  }
  return pixels;
}

const empty = new THREE.Color(1, 0, 1);
/**
 * Small pictures of single objects, drawn from the models that the scene has already read.
 * The objects stay where they are. Neither the scene nor the picture on the screen changes.
 */
export function portraits(renderer?: THREE.WebGLRenderer, samples = 4) {
  const studio = new THREE.Scene(), sun = new THREE.DirectionalLight(0xfff0df, 2.6), sky = new THREE.HemisphereLight(0xffffff, 0xd4d2ff, 1.9);
  const camera = new THREE.PerspectiveCamera(26);
  let target: THREE.WebGLRenderTarget | undefined, gone = false;

  function drawWith(gl: THREE.WebGLRenderer, width: number, height: number) {
    if (target?.width !== width || target.height !== height) {
      target?.dispose();
      target = new THREE.WebGLRenderTarget(width, height, { samples, colorSpace: THREE.SRGBColorSpace });
    }
    const before = gl.getRenderTarget(), color = gl.getClearColor(new THREE.Color()), alpha = gl.getClearAlpha();
    try {
      gl.setRenderTarget(target);
      gl.setClearColor(0, 0);
      gl.clear();
      gl.render(studio, camera);
    } finally {
      gl.setRenderTarget(before);
      gl.setClearColor(color, alpha);
    }
    const drawn = new Uint8Array(width * height * 4);
    return gl.readRenderTargetPixelsAsync(target, 0, 0, width, height, drawn).then(() => uprightPixels(drawn, width, height));
  }
  /** Without a graphics card, on a canvas of its own. What still has the colour of its background is left out. */
  function drawSlowly(softwarePreview: typeof SoftwarePreview, width: number, height: number) {
    const canvas = document.createElement('canvas'), slow = softwarePreview(canvas);
    slow.setSize(width, height);
    slow.render(studio, camera);
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, width, height);
    slow.dispose();
    for (let i = 0; i < data.length; i += 4) if (data[i] === 255 && !data[i + 1] && data[i + 2] === 255) data[i + 3] = 0;
    return data;
  }

  return {
    /** An empty text says that there is nothing to see. Undefined when the view has gone away meanwhile. */
    async draw(objects: THREE.Object3D[], width: number, height: number, environment: THREE.Texture | null = null) {
      const slow = renderer ? undefined : (await import('./softwarePreview')).softwarePreview;
      const box = new THREE.Box3();
      for (const object of objects) box.union(new THREE.Box3().setFromObject(object));
      if (gone) return;
      if (box.isEmpty() || !Number.isFinite(box.getSize(new THREE.Vector3()).length())) return '';
      // Its front, a little from the right and from above, however it is turned in the scene.
      const front = new THREE.Vector3(0, 0, 1).applyQuaternion(objects[0].quaternion);
      const yaw = Math.abs(front.y) < .7 ? Math.atan2(front.x, front.z) : 0, upright = new THREE.Vector3(0, 1, 0);
      const { x, y, z } = box.getSize(new THREE.Vector3());
      camera.aspect = width / height;
      standBack(camera, box, new THREE.Vector3(.57, y < Math.max(x, z) * .2 ? .85 : .4, 1).applyAxisAngle(upright, yaw));
      sun.position.set(-2, 5, 4).applyAxisAngle(upright, yaw);
      sun.updateMatrixWorld();
      studio.environment = environment;
      studio.background = renderer ? null : empty;
      const hidden = objects.filter(object => !object.visible);
      let pixels: Uint8ClampedArray | Promise<Uint8ClampedArray>;
      try {
        for (const object of hidden) object.visible = true;
        // Drawn from here as well for a moment. They keep their parent, and with it their place.
        studio.children = [sun, sky, ...objects];
        pixels = slow ? drawSlowly(slow, width, height) : drawWith(renderer!, width, height);
      } finally {
        studio.children = [];
        for (const object of hidden) object.visible = false;
      }
      const seen = await pixels as Uint8ClampedArray<ArrayBuffer>;
      // A graphics card that was lost on the way gives back nothing at all.
      if (gone) return;
      if (!seen.some((value, i) => i % 4 === 3 && value)) return '';
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d')!.putImageData(new ImageData(seen, width, height), 0, 0);
      return canvas.toDataURL('image/webp', .9);
    },
    dispose() {
      gone = true;
      target?.dispose();
    },
  };
}

interface Turn { task: () => Promise<boolean>; tries: number; over?: boolean }
const waiting: Turn[] = [];
let busy = false;
const pause = (time: number) => new Promise(resolve => setTimeout(resolve, time));
async function takeTurns() {
  if (busy) return;
  busy = true;
  let idle = 0;
  while (waiting.length) {
    const turn = waiting.shift()!;
    if (turn.over) continue;
    // What cannot be drawn keeps the sign it has.
    const done = await turn.task().catch(() => true);
    idle = done ? 0 : idle + 1;
    if (!done && !turn.over && ++turn.tries < 240) waiting.push(turn);
    // Nobody is ready: the models of a scene that has just been opened are still being read.
    await pause(idle && idle >= waiting.length ? 250 : 0);
    if (idle >= waiting.length) idle = 0;
  }
  busy = false;
}
/** Do these one after another, with room for the page in between. One that answers no is asked again later. */
export function inTurn(task: () => Promise<boolean>) {
  const turn: Turn = { task, tries: 0 };
  waiting.push(turn);
  void takeTurns();
  return () => { turn.over = true; };
}
