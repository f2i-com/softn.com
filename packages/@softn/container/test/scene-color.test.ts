import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { SceneColorPass } from '../src/scene-color';

const glass = () => new THREE.ShaderMaterial({ defines: { SOFTN_SCENE_COLOR: 1 } });
const mesh = (material: THREE.Material | THREE.Material[]) => new THREE.Mesh(new THREE.BufferGeometry(), material);

// Only the renderer is a stand-in. Traversal, layers, material sharing,
// resizing and disposal use Three's actual objects and events.
function setup(allow: (bytes: number) => boolean = () => true) {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const size = new THREE.Vector2(640, 480);
  const reserve = vi.fn(allow);
  const pass = new SceneColorPass(THREE, reserve);
  const renderer = {
    autoClear: false,
    target: null as THREE.WebGLRenderTarget | null,
    getDrawingBufferSize: vi.fn((out: THREE.Vector2) => out.copy(size)),
    getRenderTarget: () => renderer.target,
    setRenderTarget: vi.fn((target: THREE.WebGLRenderTarget | null) => { renderer.target = target; }),
    render: vi.fn<(scene: THREE.Scene, camera: THREE.Camera) => void>(),
  };
  const draw = () => pass.render(renderer as unknown as THREE.WebGLRenderer, scene, camera);
  return { scene, camera, size, renderer, reserve, pass, draw };
}

describe('SceneColorPass', () => {
  it('renders once without allocating for ordinary, hidden or off-layer materials', () => {
    const { scene, camera, renderer, reserve, draw } = setup();
    const hidden = new THREE.Group();
    hidden.visible = false;
    hidden.add(mesh(glass()));
    const disabled = glass();
    disabled.visible = false;
    const otherLayer = mesh(glass());
    otherLayer.layers.set(2);
    const transparent = new THREE.MeshBasicMaterial({ transparent: true });
    scene.add(mesh(new THREE.MeshStandardMaterial()), mesh(transparent), hidden, mesh(disabled), otherLayer);
    draw();
    expect(renderer.render).toHaveBeenCalledExactlyOnceWith(scene, camera);
    expect(renderer.getDrawingBufferSize).not.toHaveBeenCalled();
    expect(renderer.setRenderTarget).not.toHaveBeenCalled();
    expect(reserve).not.toHaveBeenCalled();
    expect(disabled.visible).toBe(false);
    expect(transparent.visible).toBe(true);
  });

  it('shares one opaque capture while preserving solid groups, children and existing visibility', () => {
    const { scene, renderer, reserve, draw } = setup();
    const a = glass(), b = glass();
    a.uniforms = { softnSceneColor: { value: 'guest' }, softnViewport: { value: -1 }, softnSceneReady: { value: 0 } };
    const solid = new THREE.MeshStandardMaterial();
    const smoke = new THREE.MeshBasicMaterial({ transparent: true });
    const hidden = new THREE.MeshBasicMaterial({ visible: false });
    const child = mesh(new THREE.MeshStandardMaterial());
    const pane = mesh(a);
    pane.add(child);
    scene.add(pane, mesh([a, b, smoke, solid, hidden]));
    const states: boolean[][] = [];
    renderer.render.mockImplementation(() => {
      states.push([renderer.autoClear, a.visible, b.visible, smoke.visible, solid.visible, hidden.visible,
        pane.visible, child.visible]);
    });
    draw();
    expect(states).toEqual([
      [true, false, false, false, true, false, true, true],
      [false, true, true, true, true, false, true, true],
    ]);
    const target = renderer.setRenderTarget.mock.calls[0][0]!;
    expect(renderer.setRenderTarget).toHaveBeenLastCalledWith(null);
    expect(reserve).toHaveBeenCalledExactlyOnceWith(640 * 480 * 12);
    expect(target.texture.generateMipmaps).toBe(true);
    expect(target.texture.minFilter).toBe(THREE.LinearMipmapLinearFilter);
    for (const shader of [a,b]) {
      expect(shader.uniforms.softnSceneColor.value).toBe(target.texture);
      expect(shader.uniforms.softnViewport.value.toArray()).toEqual([640,480]);
      expect(shader.uniforms.softnSceneReady.value).toBe(1);
      expect(shader.uniformsNeedUpdate).toBe(true);
    }
  });

  it('restores the previous target, clear mode and materials when capture throws and forgets failed receivers', () => {
    const { scene, renderer, reserve, draw } = setup();
    const prior = new THREE.WebGLRenderTarget(8,8);
    renderer.target = prior;
    const pane = glass(), fog = new THREE.MeshBasicMaterial({ transparent: true });
    scene.add(mesh(pane), mesh(fog));
    renderer.render.mockImplementationOnce(() => { throw new Error('capture failed'); });
    expect(draw).toThrow('capture failed');
    expect(renderer.target).toBe(prior);
    expect(renderer.autoClear).toBe(false);
    expect(pane.visible && fog.visible).toBe(true);
    scene.clear();
    draw();
    expect(renderer.render).toHaveBeenCalledTimes(2);
    expect(reserve).toHaveBeenLastCalledWith(0);
  });

  it('caps area and longest side, keeps viewport coordinates and releases the shared target on disposal', () => {
    const { scene, size, renderer, reserve, pass, draw } = setup();
    const pane = glass();
    scene.add(mesh(pane));
    size.set(4096,4096);
    draw();
    const target = renderer.setRenderTarget.mock.calls[0][0]!;
    expect([target.width, target.height]).toEqual([1024,1024]);
    expect(reserve).toHaveBeenLastCalledWith(1024 * 1024 * 12);
    size.set(8192,512);
    draw();
    expect(renderer.setRenderTarget.mock.calls[2][0]).toBe(target);
    expect([target.width, target.height]).toEqual([2048,128]);
    expect(pane.uniforms.softnViewport.value.toArray()).toEqual([8192,512]);
    expect(reserve).toHaveBeenLastCalledWith(2048 * 128 * 12);
    const disposed = vi.fn();
    target.addEventListener('dispose', disposed);
    pass.dispose();
    pass.dispose();
    expect(disposed).toHaveBeenCalledTimes(1);
    expect(reserve).toHaveBeenLastCalledWith(0);
  });

  it('drops stale samples on quota denial or a zero-sized viewport, then resumes capture', () => {
    const { scene, size, renderer, reserve, draw } = setup(bytes => bytes <= 640 * 480 * 12);
    const pane = glass();
    scene.add(mesh(pane));
    draw();
    const first = renderer.setRenderTarget.mock.calls[0][0]!;
    const disposed = vi.fn();
    first.addEventListener('dispose', disposed);
    for (const width of [800,0]) {
      size.set(width,480);
      renderer.render.mockClear();
      draw();
      expect(renderer.render).toHaveBeenCalledTimes(1);
      expect(pane.uniforms.softnSceneReady.value).toBe(0);
      expect(pane.uniforms.softnSceneColor.value).toBeNull();
      expect(reserve).toHaveBeenLastCalledWith(0);
    }
    expect(disposed).toHaveBeenCalledTimes(1);
    size.set(320,240);
    draw();
    expect(pane.uniforms.softnSceneReady.value).toBe(1);
    expect(pane.uniforms.softnSceneColor.value).not.toBe(first.texture);
    scene.clear();
    draw();
    expect(reserve).toHaveBeenLastCalledWith(0);
  });
});
