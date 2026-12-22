import { BoxGeometry, Mesh, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { createShader, shaderMaterial, shaderSamplers, validateShader, type GameProject, type ShaderProgram } from '@softn/game';
import { MeshStandardMaterial } from 'three';

// Each texture is resized and embedded. No external URLs survive conversion.
export async function readTexture(file: Blob, flip = true) {
  if (file.size > 16 * 1024 * 1024) throw new Error('Texture exceeds 16 MB.');
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 512 / Math.max(image.width, image.height));
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const canvas = typeof OffscreenCanvas === 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(width, height);
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d')!;
    if (flip) {
      context.translate(0, height);
      context.scale(1, -1);
    }
    context.drawImage(image, 0, 0, width, height);
    const bytes = context.getImageData(0, 0, width, height).data;
    let data = '';
    for (let i = 0; i < bytes.length; i += 8192) data += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return { width, height, rgba: btoa(data) };
  } finally { image.close(); }
}

export function programShader(program: ShaderProgram) {
  const shader = { ...createShader('Program'), program };
  validateShader(shader);
  return shader;
}

export { materialLighting as lighting } from '@softn/game';

// Check the actual Three shader prefix and link both stages before the scene
// reaches the editor. A bad program should never make a whole import unusable.
export function checkPrograms({ project, warnings }: { project: GameProject; warnings: string[] }) {
  const nodes = project.nodes.filter(n => n.shader?.program);
  if (!nodes.length) return;
  const canvas = typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(2, 2);
  let renderer: WebGLRenderer | undefined;
  try { if (canvas && canvas.getContext('webgl2')) renderer = new WebGLRenderer({ canvas }); }
  catch { /* The browser can still refuse the renderer its context. */ }
  if (!renderer) {
    warnings.push('Shader compilation could not be checked in this browser’s import worker.');
    return;
  }
  const camera = new PerspectiveCamera();
  const scene = new Scene();
  const mesh = new BoxGeometry();
  const base = new MeshStandardMaterial();
  camera.position.z = 2;
  try {
    for (const node of nodes) {
      let reason = '';
      renderer.debug.onShaderError = (gl, program, vs, fs) => {
        reason = gl.getShaderInfoLog(vs) || gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(program) || 'Link failed';
      };
      const material = shaderMaterial(node.shader!, base);
      const trial = new Mesh(mesh, material);
      scene.add(trial);
      try { renderer.render(scene, camera); }
      catch (error) { reason = String(error); }
      finally {
        scene.remove(trial);
        for (const name of shaderSamplers) material.uniforms[name]?.value.dispose();
        material.dispose();
      }
      if (reason) {
        delete node.shader;
        if (warnings.length < 40) warnings.push(node.name + ' uses a plain material. Shader error ' + reason.slice(0, 150));
      }
    }
  } finally {
    mesh.dispose();
    base.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
}
