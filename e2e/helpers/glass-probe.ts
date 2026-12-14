import * as THREE from 'three';
import { materialNode, type MaterialNode } from '../../packages/@softn/game/src/materialGraph';
import { materialShader } from '../../packages/@softn/game/src/materialProgram';
import { shaderMaterial } from '../../packages/@softn/game/src/shader';
import { SceneColorPass } from '../../packages/@softn/container/src/scene-color';

interface Options {
  background?: 'white' | 'ramp' | 'stripes' | 'clear';
  tilt?: number;
  reflectance?: boolean;
  perspective?: boolean;
  principled?: boolean;
}

/** Exercise the real opaque pass and generated shader in an isolated browser
 * canvas. Linear output makes the expected attenuation independent of gamma. */
export function glassPixels() {
  const canvas = document.querySelector('canvas')!;
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.setSize(128, 128, false);
  const gl = renderer.getContext();
  const scene = new THREE.Scene();
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 10);
  const perspective = new THREE.PerspectiveCamera(60, 1, .1, 10);
  ortho.position.z = perspective.position.z = 2;
  const plane = new THREE.PlaneGeometry(2,2);
  const base = new THREE.MeshStandardMaterial();
  const bytes = new Uint8Array(128 * 128 * 4);
  const wall = new THREE.DataTexture(bytes, 128, 128);
  let enabled = true;
  const pass = new SceneColorPass(THREE, () => enabled);

  function sample(values: MaterialNode['values'], options: Options = {}) {
    const { background = 'white', tilt = 0, reflectance, principled } = options;
    enabled = background !== 'clear';
    scene.background = enabled ? wall : null;
    for (let i = 0; i < 128 * 128; i++) {
      const x = i % 128;
      const v = background === 'ramp' ? x * 2 : background === 'stripes' ? (x % 2) * 255 : 255;
      bytes.set([v,v,v,255], 4 * i);
    }
    wall.needsUpdate = true;
    // A sloped normal on a flat pane isolates refraction from coverage.
    const normals = plane.attributes.normal;
    for (let i = 0; i < normals.count; i++) normals.setXYZ(i, tilt, 0, Math.sqrt(1 - tilt * tilt));
    normals.needsUpdate = true;
    const pane = materialNode(principled ? 'Principled' : 'Glass', 'pane');
    Object.assign(pane.values, values);
    const surface = materialNode('Surface', 'out');
    if (reflectance) {
      surface.values['Base color'] = [0,0,0];
      surface.values.Metallic = 1;
      surface.links.Emission = { node: pane.id, port: 'Reflectance' };
    } else surface.links.Shader = { node: pane.id, port: 'Shader' };
    const shader = shaderMaterial(materialShader({ nodes: [pane, surface] }), base);
    const mesh = new THREE.Mesh(plane, shader);
    scene.add(mesh);
    try {
      pass.render(renderer, scene, options.perspective ? perspective : ortho);
      const pixel = new Uint8Array(4);
      gl.readPixels(64,64,1,1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      if (gl.getError() !== gl.NO_ERROR) throw new Error('WebGL failed to read the glass sample.');
      return Array.from(pixel);
    } finally {
      scene.remove(mesh);
      shader.dispose();
    }
  }

  try {
    return {
      ordinary: sample({ IOR: 1 }),
      tint: sample({ IOR: 1, Color: [.25,.5,1], Thickness: 1 }),
      double: sample({ IOR: 1, Color: [.25,.5,1], Thickness: 2 }),
      reflection: sample({ IOR: 1.5 }, { reflectance: true }),
      grazing: sample({ IOR: 1.5 }, { reflectance: true, tilt: .995 }),
      incident: sample({ IOR: 1, Thickness: 1 }, { background: 'ramp', tilt: .6 }),
      bent: sample({ IOR: 1.5, Thickness: 1, Fresnel: 0 }, { background: 'ramp', tilt: .6 }),
      perspective: sample({ IOR: 1.5, Thickness: 1, Fresnel: 0 }, { background: 'ramp', tilt: .6, perspective: true }),
      sharp: sample({ Fresnel: 0, Thickness: 1 }, { background: 'stripes' }),
      frosted: sample({ Fresnel: 0, Thickness: 1, Roughness: 1 }, { background: 'stripes' }),
      transmission: sample({ Transmission: 1, 'Base color': [.25,.5,1], IOR: 1, Thickness: 1 }, { principled: true }),
      fallback: sample({ IOR: 1.5 }, { background: 'clear' }),
    };
  } finally {
    pass.dispose();
    wall.dispose();
    plane.dispose();
    base.dispose();
    renderer.dispose();
  }
}
