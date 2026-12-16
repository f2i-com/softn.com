import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createGrove, GameScene } from '@softn/game';
import { softwarePreview } from '../src/softwarePreview';

function surface() {
  let frame!: ImageData;
  const putImageData = vi.fn((image: ImageData) => { frame = image; });
  const createImageData = vi.fn((width: number, height: number) =>
    ({ width, height, data: new Uint8ClampedArray(width * height * 4) }));
  const canvas = {
    width: 0, height: 0,
    getContext: vi.fn((kind: string) => {
      if (kind !== '2d') throw new Error('Graphics API unavailable');
      return { putImageData, createImageData };
    }),
  };
  const preview = softwarePreview(canvas as unknown as HTMLCanvasElement);
  preview.setSize(64, 64);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 10);
  camera.position.z = 4;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x24365a);
  const pixel = (x: number, y: number) => {
    const start = (y * frame.width + x) * 4;
    return [...frame.data.subarray(start, start + 4)];
  };
  return { canvas, preview, scene, camera, putImageData, createImageData, pixel, colors: () => new Set(new Uint32Array(frame.data.buffer)) };
}

describe('software 3D preview', () => {
  it('renders the real Maple Shrine graph without a GPU, frame loop or script runtime', () => {
    const { preview, canvas, colors } = surface();
    const world = new GameScene(createGrove());
    try {
      preview.setSize(320, 320);
      preview.render(world.scene, world.camera);
      expect(canvas.getContext).toHaveBeenCalledExactlyOnceWith('2d', { alpha: false });
      expect(colors().size).toBeGreaterThan(500);
    } finally {
      world.dispose();
      preview.dispose();
    }
  });

  it('respects nested transforms, normalized vertex colors, z-order and visibility changes', () => {
    const { preview, scene, camera, pixel } = surface();
    const group = new THREE.Group();
    const geometry = new THREE.PlaneGeometry(.5, .5);
    geometry.setAttribute('color', new THREE.Uint8BufferAttribute([0,255,0, 0,255,0, 0,255,0, 0,255,0], 3, true));
    group.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true })));
    group.position.set(.5, 0, 1);
    scene.add(group);
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(1.8, 1.8), new THREE.MeshBasicMaterial({ color: 0xff0000 })));
    preview.render(scene, camera);
    expect(pixel(48, 32)).toEqual([0, 255, 0, 255]);
    expect(pixel(32, 32)).toEqual([255, 0, 0, 255]);
    expect(pixel(0, 0)).toEqual([36, 54, 90, 255]);
    group.visible = false;
    preview.render(scene, camera);
    expect(pixel(48, 32)).toEqual([255, 0, 0, 255]);
  });

  it('clips crossing triangles before projection and drops geometry behind the camera', () => {
    const { preview, scene, pixel, colors } = surface();
    const camera = new THREE.PerspectiveCamera(90, 1, .5, 8);
    const geometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-1,-1,-2), new THREE.Vector3(1,-1,-2), new THREE.Vector3(0,.5,.1),
    ]);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: 0xff0000 }));
    scene.add(mesh);
    preview.render(scene, camera);
    expect(pixel(32, 36)).toEqual([255, 0, 0, 255]);
    expect(pixel(32, 10)).toEqual([36, 54, 90, 255]);
    mesh.position.z = 3;
    preview.render(scene, camera);
    expect(colors().size).toBe(1);
  });

  it('uses per-instance transforms and tint and skips shader overlays', () => {
    const { preview, scene, camera, pixel } = surface();
    const stamps = new THREE.InstancedMesh(new THREE.PlaneGeometry(.4, .4), new THREE.MeshBasicMaterial(), 2);
    stamps.setMatrixAt(0, new THREE.Matrix4().makeTranslation(-.5, 0, 0));
    stamps.setMatrixAt(1, new THREE.Matrix4().makeTranslation(.5, 0, 0));
    stamps.setColorAt(0, new THREE.Color('red'));
    stamps.setColorAt(1, new THREE.Color('blue'));
    const overlay = new THREE.InstancedMesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial(), 5000);
    overlay.position.z = 1;
    scene.add(overlay, stamps);
    preview.render(scene, camera);
    expect(pixel(16, 32)).toEqual([255, 0, 0, 255]);
    expect(pixel(48, 32)).toEqual([0, 0, 255, 255]);
  });

  it('bounds the framebuffer, reuses its storage and stops drawing after disposal', () => {
    const { preview, canvas, createImageData, putImageData, scene, camera } = surface();
    preview.setSize(9000, 6000);
    expect(canvas.width * canvas.height).toBeLessThanOrEqual(320_000);
    expect(canvas.width / canvas.height).toBeCloseTo(1.5, 2);
    preview.setSize(9000, 6000);
    expect(createImageData).toHaveBeenCalledTimes(2);
    preview.dispose();
    preview.setSize(640, 480);
    preview.render(scene, camera);
    expect(putImageData).not.toHaveBeenCalled();
    expect(canvas.width).toBe(1);
  });
});
