import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createRoot, type Root } from 'react-dom/client';
import { Scene3D, type Scene3DObject, type Scene3DLight } from '../src/threed/Scene3D';
const environmentProbe = vi.hoisted(() => ({ created: 0, disposed: 0 }));

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();

  class TestWebGLRenderer {
    domElement = document.createElement('canvas');
    shadowMap = { enabled: false, type: 0 };
    toneMapping = 0;
    toneMappingExposure = 1;
    outputColorSpace = '';
    getContext() {
      return null;
    }
    setSize() {}
    setPixelRatio() {}
    // The effects composer asks the renderer how big it is before it decides
    // whether there is anything to build.
    getSize(target: { set(x: number, y: number): unknown }) {
      target.set(300, 150);
      return target;
    }
    render() {}
    dispose() {}
    forceContextLoss() {}
  }

  class TestPMREMGenerator {
    fromScene() {
      environmentProbe.created++;
      const target = new actual.WebGLRenderTarget(16, 16);
      const dispose = target.dispose.bind(target);
      target.dispose = () => { environmentProbe.disposed++; dispose(); };
      return target;
    }
    dispose() {}
  }
  return { ...actual, WebGLRenderer: TestWebGLRenderer, PMREMGenerator: TestPMREMGenerator };
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

/** Wait for a demand-loaded chunk (the studio room) to arrive and take effect. */
async function waitFor(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !ready(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  expect(ready()).toBe(true);
}

describe('Scene3D enhanced features', () => {
  // The room is fetched on demand, so the environment appears a tick after
  // mount rather than during it.
  it('owns studio environment resources and updates intensity without regenerating', async () => {
    const before = environmentProbe.created, disposed = environmentProbe.disposed;
    act(() => root.render(<Scene3D environment="studio" environmentIntensity={.5} />));
    const canvas = container.querySelector('canvas') as HTMLCanvasElement & { __softnScene: THREE.Scene };
    await act(() => waitFor(() => canvas.__softnScene.environment !== null));
    const texture = canvas.__softnScene.environment;
    expect(texture).not.toBeNull();
    act(() => root.render(<Scene3D environment="studio" environmentIntensity={2} />));
    expect(canvas.__softnScene.environment).toBe(texture);
    expect(canvas.__softnScene.environmentIntensity).toBe(2);
    expect(environmentProbe.created).toBe(before+1);
    act(() => root.render(<Scene3D environment="none" />));
    expect(canvas.__softnScene.environment).toBeNull();
    expect(environmentProbe.disposed).toBe(disposed+1);
  });
  it('updates AgX tone mapping and clamps exposure', () => {
    act(() => root.render(<Scene3D toneMapping="aces" />));
    const canvas = container.querySelector('canvas') as HTMLCanvasElement & { __softnRenderer: THREE.WebGLRenderer };
    act(() => root.render(<Scene3D toneMapping="agx" toneMappingExposure={100} />));
    expect(canvas.__softnRenderer.toneMapping).toBe(THREE.AgXToneMapping);
    expect(canvas.__softnRenderer.toneMappingExposure).toBe(8);
  });
  it('preserves a non-origin initial camera target with orbit controls', () => {
    const position = { x: 0.12, y: 1.38, z: 3.32 };
    const lookAt = { x: 0, y: 1.06, z: 0 };
    act(() => root.render(<Scene3D camera={{ position, lookAt }} orbitControls />));
    const canvas = container.querySelector('canvas') as HTMLCanvasElement & { __softnCamera: THREE.Camera };
    const direction = canvas.__softnCamera.getWorldDirection(new THREE.Vector3());
    const expected = new THREE.Vector3(lookAt.x-position.x, lookAt.y-position.y, lookAt.z-position.z).normalize();
    expect(direction.distanceTo(expected)).toBeLessThan(0.00001);
  });
  it('renders capsule and prism shapes without error', () => {
    const objects: Scene3DObject[] = [
      { id: 'boiler', type: 'capsule', radius: 0.5, height: 2, color: '#333333' },
      { id: 'roof', type: 'prism', width: 2, height: 1, depth: 3, color: '#882222', flatShading: true },
    ];
    act(() => root.render(<Scene3D objects={objects} />));
    const canvas = container.querySelector('canvas') as (HTMLCanvasElement & { __softnScene?: THREE.Scene }) | null;
    expect(canvas).not.toBeNull();
    const scene = canvas?.__softnScene;
    expect(scene).toBeDefined();

    let foundCapsule = false;
    let foundPrism = false;
    scene?.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        if (mesh.geometry instanceof THREE.CapsuleGeometry) foundCapsule = true;
        if (mesh.geometry instanceof THREE.BufferGeometry && (mesh.material as THREE.MeshStandardMaterial)?.flatShading) {
          foundPrism = true;
        }
      }
    });
    expect(foundCapsule).toBe(true);
    expect(foundPrism).toBe(true);
  });

  it('renders hierarchical groups and transforms children relative to group', () => {
    const groupObject: Scene3DObject = {
      id: 'train-loco',
      type: 'group',
      position: { x: 5, y: 1, z: 2 },
      children: [
        { id: 'loco-cab', type: 'box', width: 1, height: 1, depth: 1, position: { x: 0, y: 0.5, z: 0 }, color: '#224488' },
        { id: 'loco-stack', type: 'cylinder', radius: 0.2, height: 0.6, position: { x: 0, y: 1.2, z: 0.5 }, color: '#111111' },
      ],
    };
    act(() => root.render(<Scene3D objects={[groupObject]} />));
    const canvas = container.querySelector('canvas') as (HTMLCanvasElement & { __softnScene?: THREE.Scene }) | null;
    const scene = canvas?.__softnScene;
    expect(scene).toBeDefined();

    let foundGroup = false;
    let childCount = 0;
    scene?.traverse((child) => {
      if (child.userData?.__softnId === 'train-loco') {
        foundGroup = true;
        expect(child.position.x).toBe(5);
        expect(child.position.y).toBe(1);
        expect(child.position.z).toBe(2);
      }
      if (child.userData?.__softnId === 'loco-cab' || child.userData?.__softnId === 'loco-stack') {
        childCount++;
      }
    });
    expect(foundGroup).toBe(true);
    expect(childCount).toBe(2);
  });

  it('renders particle systems using THREE.Points', () => {
    const particleObj: Scene3DObject = {
      id: 'smoke',
      type: 'particles',
      particlePositions: [0, 1, 0, 0, 1.5, 0.2, 0, 2, 0.4],
      particleSize: 0.4,
      color: '#cccccc',
      opacity: 0.6,
    };
    act(() => root.render(<Scene3D objects={[particleObj]} />));
    const canvas = container.querySelector('canvas') as (HTMLCanvasElement & { __softnScene?: THREE.Scene }) | null;
    const scene = canvas?.__softnScene;

    let foundPoints = false;
    scene?.traverse((child) => {
      if ((child as THREE.Points).isPoints) {
        foundPoints = true;
        const pts = child as THREE.Points;
        expect(pts.geometry.getAttribute('position').count).toBe(3);
      }
    });
    expect(foundPoints).toBe(true);
  });

  // A count that changes rebuilt the buffers, and the old ones waited on the
  // GPU for the collector: three frees an instanced mesh's instance buffers
  // only in its own dispose, and a geometry's replaced attribute never.
  it('frees the buffers it replaces when an instance or particle count changes', () => {
    const instanced = (instances: number[]): Scene3DObject => ({ id: 'crowd', type: 'instanced', shape: 'box', color: '#888888', instances });
    const particles = (positions: number[]): Scene3DObject => ({ id: 'smoke', type: 'particles', particlePositions: positions });
    const instancedDispose = vi.spyOn(THREE.InstancedMesh.prototype, 'dispose');
    act(() => root.render(<Scene3D objects={[instanced([0, 0, 0, 1, 0, 0]), particles([0, 1, 0, 0, 2, 0])]} />));
    const canvas = container.querySelector('canvas') as HTMLCanvasElement & { __softnScene: THREE.Scene };
    const points = () => {
      let found: THREE.Points | null = null;
      canvas.__softnScene.traverse((child) => {
        if ((child as THREE.Points).isPoints) found = child as THREE.Points;
      });
      return found! as THREE.Points;
    };
    const firstGeometry = points().geometry;
    const geometryDispose = vi.spyOn(firstGeometry, 'dispose');

    act(() => root.render(<Scene3D objects={[instanced([0, 0, 0, 1, 0, 0, 2, 0, 0]), particles([0, 1, 0, 0, 2, 0, 0, 3, 0])]} />));
    expect(instancedDispose).toHaveBeenCalledTimes(1);
    expect(geometryDispose).toHaveBeenCalledTimes(1);
    expect(points().geometry).not.toBe(firstGeometry);
    expect(points().geometry.getAttribute('position').count).toBe(3);
    instancedDispose.mockRestore();
  });

  it('configures directional light shadows with shadowCameraSize and shadowBias', () => {
    const lights: Scene3DLight[] = [
      {
        id: 'sun',
        type: 'directional',
        color: '#fffaed',
        intensity: 1.5,
        castShadow: true,
        shadowCameraSize: 25,
        shadowBias: -0.0003,
      },
    ];
    act(() => root.render(<Scene3D lights={lights} shadows />));
    const canvas = container.querySelector('canvas') as (HTMLCanvasElement & { __softnScene?: THREE.Scene }) | null;
    const scene = canvas?.__softnScene;

    let foundDirLight = false;
    scene?.traverse((child) => {
      if (child instanceof THREE.DirectionalLight && child.castShadow) {
        foundDirLight = true;
        expect(child.shadow.camera.left).toBe(-25);
        expect(child.shadow.camera.right).toBe(25);
        expect(child.shadow.bias).toBe(-0.0003);
      }
    });
    expect(foundDirLight).toBe(true);
  });

  it('applies procedural textures to materials', () => {
    const objects: Scene3DObject[] = [
      { id: 'stonewall', type: 'box', width: 2, height: 2, depth: 0.5, color: '#555555', texture: 'stone', textureRepeat: { x: 2, y: 2 } },
      { id: 'woodfloor', type: 'plane', width: 10, height: 10, color: '#885522', texture: 'wood' },
    ];
    act(() => root.render(<Scene3D objects={objects} />));
    const canvas = container.querySelector('canvas') as (HTMLCanvasElement & { __softnScene?: THREE.Scene }) | null;
    const scene = canvas?.__softnScene;

    let stoneMesh: THREE.Mesh | undefined;
    scene?.traverse((child) => {
      if ((child as THREE.Mesh).isMesh && child.userData.__softnId === 'stonewall') {
        stoneMesh = child as THREE.Mesh;
      }
    });
    expect(stoneMesh).toBeDefined();
    const mat = stoneMesh?.material as THREE.MeshStandardMaterial;
    expect(mat).toBeDefined();
    expect(mat.roughness).toBeGreaterThan(0.3);
  });

  it('supports atmospheric sky and helper grid', () => {
    act(() => root.render(<Scene3D sky="sunset" grid={{ size: 40, divisions: 20 }} />));
    const canvas = container.querySelector('canvas') as (HTMLCanvasElement & { __softnScene?: THREE.Scene }) | null;
    const scene = canvas?.__softnScene;
    expect(scene).toBeDefined();

    let foundGrid = false;
    scene?.traverse((child) => {
      if (child instanceof THREE.GridHelper) foundGrid = true;
    });
    expect(foundGrid).toBe(true);
  });

  it('initializes gameControls window.__softnKeys', () => {
    act(() => root.render(<Scene3D gameControls={true} />));
    const win = window as unknown as { __softnKeys?: Record<string, boolean> };
    expect(win.__softnKeys).toBeDefined();
    expect(typeof win.__softnKeys?.w).toBe('boolean');
  });

  // The keys are shared with the next scene through the window, and a key
  // held as the window lost focus or the scene went never saw its keyup:
  // the next scene's player walked on by itself.
  it('lets go of the game keys when the window loses focus and when the scene goes', () => {
    act(() => root.render(<Scene3D gameControls={true} />));
    const keys = (window as unknown as { __softnKeys: Record<string, boolean> }).__softnKeys;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w' }));
    expect(keys.w).toBe(true);
    window.dispatchEvent(new Event('blur'));
    expect(keys.w).toBe(false);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    expect(keys.left).toBe(true);
    act(() => root.render(<div />));
    expect(keys.left).toBe(false);
  });

  // Read once with the scene: a game that turned them on after the first render heard no keys.
  it('hears the game keys once gameControls is turned on after mount', () => {
    act(() => root.render(<Scene3D />));
    act(() => root.render(<Scene3D gameControls={true} />));
    const keys = (window as unknown as { __softnKeys: Record<string, boolean> }).__softnKeys;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's' }));
    expect(keys.s).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 's' }));
    act(() => root.render(<Scene3D gameControls={false} />));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's' }));
    expect(keys.s).toBe(false);
  });

  // The key map is shared: one scene going let go of the key the other scene's player held.
  it('keeps a key held for a scene still listening when another scene goes', () => {
    const second = document.createElement('div');
    document.body.appendChild(second);
    const other = createRoot(second);
    try {
      act(() => root.render(<Scene3D gameControls={true} />));
      act(() => other.render(<Scene3D gameControls={true} />));
      const keys = (window as unknown as { __softnKeys: Record<string, boolean> }).__softnKeys;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w' }));
      act(() => other.render(<div />));
      expect(keys.w).toBe(true);
      act(() => root.render(<div />));
      expect(keys.w).toBe(false);
    } finally {
      act(() => other.unmount());
      second.remove();
    }
  });

  // A host keeps a hidden app's scene mounted (SoftN Web's tabs): a key
  // pressed in the app on screen moved the hidden game.
  it('hears no game key go down while it is not on screen, and still lets one go', () => {
    act(() => root.render(<Scene3D gameControls={true} />));
    const keys = (window as unknown as { __softnKeys: Record<string, boolean> }).__softnKeys;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'd' }));
    expect(keys.d).toBe(true);
    container.style.display = 'none';
    try {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space' }));
      expect(keys.space).toBe(false);
      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'd' }));
      expect(keys.d).toBe(false);
    } finally {
      container.style.display = '';
    }
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space' }));
    expect(keys.space).toBe(true);
  });

  it('goes fullscreen only when its own wrapper does', () => {
    const second = document.createElement('div');
    document.body.appendChild(second);
    const secondRoot = createRoot(second);
    act(() => root.render(<Scene3D expandable />));
    act(() => secondRoot.render(<Scene3D expandable />));
    const descriptor = Object.getOwnPropertyDescriptor(document, 'fullscreenElement');
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => container.firstElementChild });
    try {
      act(() => document.dispatchEvent(new Event('fullscreenchange')));
      expect(container.querySelector('button')?.title).toBe('Exit fullscreen');
      expect(second.querySelector('button')?.title).toBe('Fullscreen');
    } finally {
      if (descriptor) Object.defineProperty(document, 'fullscreenElement', descriptor);
      else delete (document as unknown as { fullscreenElement?: unknown }).fullscreenElement;
      act(() => secondRoot.unmount());
      second.remove();
    }
  });

  it('keeps its sky as the background, and lets the old one go when it changes', () => {
    const context = { createLinearGradient: () => ({ addColorStop: () => undefined }), fillRect: () => undefined, fillStyle: '' };
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(((kind: string) => (kind === '2d' ? context : null)) as unknown as HTMLCanvasElement['getContext']);
    try {
      act(() => root.render(<Scene3D sky="sunset" />));
      const canvas = container.querySelector('canvas') as HTMLCanvasElement & { __softnScene: THREE.Scene };
      const sky = canvas.__softnScene.background as THREE.Texture;
      expect(sky).toBeInstanceOf(THREE.CanvasTexture);
      const dispose = vi.spyOn(sky, 'dispose');
      act(() => root.render(<Scene3D sky="sunset" />));
      expect(canvas.__softnScene.background).toBe(sky);
      act(() => root.render(<Scene3D sky="night" />));
      expect(canvas.__softnScene.background).toBeInstanceOf(THREE.CanvasTexture);
      expect(canvas.__softnScene.background).not.toBe(sky);
      expect(dispose).toHaveBeenCalledTimes(1);
    } finally {
      getContext.mockRestore();
    }
  });
});
