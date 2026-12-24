/**
 * What the native Three.js path hands across, held against Three.js itself: the hits of a
 * raycast, the maps of a material as they are set and cleared, and the pictures inside a .glb.
 * The guest's renderer runs in a context of its own on real Three.js objects, and the Worker's
 * side draws with the real library (but for its WebGLRenderer, which needs a GPU).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import vm from 'node:vm';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ThreeWorkerHost } from '../src/three-worker-host';
import { GUEST_THREE_NATIVE_SOURCE } from '../src/guest-three-native';

class NoGpuRenderer {
  capabilities = { isWebGL2: true, maxTextureSize: 4096, getMaxAnisotropy: () => 16, maxVertexUniforms: 1024, precision: 'highp' };
  shadowMap = { enabled: false, type: 1 };
  setSize() {}
  setPixelRatio() {}
  setClearColor() {}
  render() {}
  dispose() {}
  getContext() {
    return { getContextAttributes: () => ({}) };
  }
}

interface Entry {
  objects: Map<number, THREE.Object3D>;
  materials: Map<number, THREE.MeshStandardMaterial>;
}

/** An app's side and the Worker's, joined: `render` draws a scene of the app's. */
function joined() {
  const host = new ThreeWorkerHost();
  (host as unknown as { THREE: unknown }).THREE = { ...THREE, WebGLRenderer: NoGpuRenderer };
  const guest = vm.createContext({
    console,
    btoa: (s: string) => globalThis.btoa(s),
    // The engine has one realm: Three.js's arrays are the guest's own kind.
    ArrayBuffer, Uint8Array, Uint16Array, Uint32Array, Float32Array,
    host: {
      callSync(kind: string, sub: string, ...args: string[]) {
        if (kind !== 'three') return null;
        if (sub === 'init') return host.init(Number(args[0]), Number(args[1]), Number(args[2]), JSON.parse(args[3] || '{}'));
        if (sub === 'frame') return host.frame(Number(args[0]), JSON.parse(args[1] || '[]'), args[2] || '');
        if (sub === 'raycast') {
          const [origin, direction, near, far, ids, recursive, camera] = JSON.parse(args[1]);
          // As the bridge hands it over: by copy.
          return JSON.parse(JSON.stringify(host.raycast(Number(args[0]), origin, direction, near, far, ids, recursive, camera)));
        }
        return null;
      },
    },
  });
  vm.runInContext(GUEST_THREE_NATIVE_SOURCE, guest);
  const renderer = vm.runInContext('__softnTryNativeWebGLRenderer({ canvas: { __softnNode: 9, width: 8, height: 8, style: {} } })', guest) as THREE.WebGLRenderer;
  const entry = (host as unknown as { renderers: Map<number, Entry> }).renderers.get(1)!;
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  /** The app's Raycaster class, answered by the Worker once patched. */
  class Raycaster extends THREE.Raycaster {}
  Raycaster.prototype.intersectObjects = THREE.Raycaster.prototype.intersectObjects;
  Raycaster.prototype.setFromCamera = THREE.Raycaster.prototype.setFromCamera;
  (guest as { __softnPatchBundledRaycaster(...ctors: unknown[]): void }).__softnPatchBundledRaycaster(Raycaster, THREE.Vector3, THREE.Vector2);
  return { host, entry, render: (scene: THREE.Scene) => renderer.render(scene, camera), Raycaster };
}

const scope = globalThis as { OffscreenCanvas?: unknown };
const hadCanvas = scope.OffscreenCanvas;
beforeEach(() => {
  scope.OffscreenCanvas = class {
    constructor(public width: number, public height: number) {}
  };
});
afterEach(() => {
  scope.OffscreenCanvas = hadCanvas;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a raycast answered by the Worker', () => {
  it('goes where the ray points, a level one too, and says which face was hit', () => {
    const { render, Raycaster } = joined();
    const scene = new THREE.Scene();
    const box = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), [0, 1, 2, 3, 4, 5].map(() => new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })));
    box.rotation.y = 0.2;
    scene.add(box);
    render(scene);
    scene.updateMatrixWorld();
    const rays: Array<[number[], number[]]> = [
      [[-5, 0, 0], [1, 0, 0]],
      [[0.3, 5, 0.1], [0, -1, 0]],
      [[0.1, 0.2, 5], [0, 0, -1]],
      [[0.1, 0.2, -5], [0, 0, 1]],
      [[-5, 0.5, -5], [1, 0, 1]],
    ];
    for (const [origin, direction] of rays) {
      const answers = [Raycaster, THREE.Raycaster].map((Ctor) => {
        const caster = new Ctor(new THREE.Vector3(...origin), new THREE.Vector3(...direction).normalize());
        return caster.intersectObject(box).map((hit) => ({
          object: hit.object === box,
          faceIndex: hit.faceIndex,
          at: [hit.distance, ...hit.point.toArray()].map((n) => Math.round(n * 1e4) / 1e4 + 0),
          corners: [hit.face!.a, hit.face!.b, hit.face!.c],
          normal: hit.face!.normal.toArray().map((n) => n + 0),
          isVector: hit.face!.normal instanceof THREE.Vector3,
          material: hit.face!.materialIndex,
        }));
      });
      expect(answers[1]).toHaveLength(2);
      expect(answers[0]).toEqual(answers[1]);
    }
  });

  it("gives the normal of a loaded model's face in the space of the object the app holds", () => {
    const { host, entry, render } = joined();
    const scene = new THREE.Scene();
    const holder = new THREE.Group();
    holder.rotation.z = 0.5;
    scene.add(holder);
    render(scene);
    const inWorker = entry.objects.get((holder as unknown as { _snThreeId: number })._snThreeId)!;
    const inner = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    inner.rotation.set(0.4, 0.3, 0);
    inWorker.add(inner);
    const [hit] = host.raycast(1, [0, 0, 5], [0, 0, -1], 0, Infinity, [Number(inWorker.userData.__snId)], true);
    const asTheAppDoes = new THREE.Vector3(...(hit.f!.slice(3, 6) as [number, number, number])).transformDirection(inWorker.matrixWorld);
    const facing = new THREE.Vector3(0, 0, 1).transformDirection(inner.matrixWorld);
    expect(asTheAppDoes.distanceTo(facing)).toBeLessThan(1e-6);
  });
});

describe('the maps of a material', () => {
  it('are set and taken off in the Worker as the app does', () => {
    const { entry, render } = joined();
    const texture = (shade: number) => {
      const t = new THREE.DataTexture(new Uint8Array([shade, shade, shade, 255]), 1, 1);
      t.needsUpdate = true;
      return t;
    };
    const maps = ['map', 'alphaMap', 'emissiveMap', 'normalMap', 'roughnessMap', 'metalnessMap'] as const;
    const material = new THREE.MeshStandardMaterial();
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material));
    render(scene);
    const drawn = [...entry.materials.values()][0];
    const set = () => maps.filter((name) => drawn[name] !== null);
    expect(set()).toEqual([]);

    // One at a time: each is a change by itself.
    maps.forEach((name, i) => {
      material[name] = texture(40 * i);
      render(scene);
      expect(set()).toEqual(maps.slice(0, i + 1));
      expect((drawn[name]!.image as { data: Uint8Array }).data[0]).toBe(40 * i);
    });
    material.normalScale.set(0.25, -0.5);
    material.alphaTest = 0.5;
    render(scene);
    expect(drawn.normalScale.toArray()).toEqual([0.25, -0.5]);
    expect(drawn.alphaTest).toBe(0.5);

    maps.forEach((name, i) => {
      material[name] = null;
      render(scene);
      expect(set()).toEqual(maps.slice(i + 1));
    });
    material.alphaTest = 0;
    render(scene);
    expect(drawn.alphaTest).toBe(0);
  });
});

describe('how a material mixes with what lies behind it', () => {
  const fields = ['blending', 'blendSrc', 'blendDst', 'blendEquation', 'blendSrcAlpha', 'blendDstAlpha', 'blendEquationAlpha',
    'premultipliedAlpha', 'colorWrite', 'depthFunc'] as const;
  const told = (m: THREE.Material) => fields.map((name) => m[name]);

  it('reaches the Worker with every change, and goes back to what it was', () => {
    const { entry, render } = joined();
    const material = new THREE.MeshBasicMaterial({ transparent: true });
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material));
    render(scene);
    const drawn = [...entry.materials.values()][0];
    expect(told(drawn)).toEqual(told(material));
    const changes: Partial<THREE.Material>[] = [
      // A flame that covers what it burns in front of.
      { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor },
      { blendEquation: THREE.MaxEquation },
      { blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, blendEquationAlpha: THREE.AddEquation },
      { blending: THREE.NormalBlending, premultipliedAlpha: true },
      // Something that hides without being seen.
      { colorWrite: false },
      { depthFunc: THREE.EqualDepth },
    ];
    for (const change of changes) {
      Object.assign(material, change);
      render(scene);
      expect(told(drawn), JSON.stringify(change)).toEqual(told(material));
    }
    Object.assign(material, { premultipliedAlpha: false, colorWrite: true, depthFunc: THREE.LessEqualDepth });
    render(scene);
    expect(told(drawn)).toEqual(told(material));
  });

  it('is not sent again while nothing changes', () => {
    const { host, render } = joined();
    const material = new THREE.MeshBasicMaterial({ blending: THREE.CustomBlending, blendDst: THREE.OneFactor });
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material));
    render(scene);
    const sent = vi.spyOn(host as unknown as { applyMaterialOp: () => void }, 'applyMaterialOp');
    render(scene);
    expect(sent).not.toHaveBeenCalled();
  });
});

describe('the pictures of a model', () => {
  /** A .glb of one triangle whose material has the picture `image` names. */
  function glb(image: Record<string, unknown>): Uint8Array {
    const bin = new Uint8Array(40);
    new Float32Array(bin.buffer, 0, 9).set([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const json = {
      asset: { version: '2.0' },
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
      materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
      textures: [{ source: 0 }],
      images: [image],
      bufferViews: [{ buffer: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 4 }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
      buffers: [{ byteLength: 40 }],
    };
    const text = new TextEncoder().encode(JSON.stringify(json));
    const head = new Uint8Array(Math.ceil(text.length / 4) * 4).fill(0x20);
    head.set(text);
    const out = new Uint8Array(12 + 8 + head.length + 8 + bin.length);
    const view = new DataView(out.buffer);
    [0x46546c67, 2, out.length, head.length, 0x4e4f534a].forEach((n, i) => view.setUint32(i * 4, n, true));
    out.set(head, 20);
    view.setUint32(20 + head.length, bin.length, true);
    view.setUint32(24 + head.length, 0x004e4942, true);
    out.set(bin, 28 + head.length);
    return out;
  }

  const OWN = '11111111-2222-4333-8444-555555555555';
  const OTHER = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

  async function load(image: Record<string, unknown>) {
    const fetched: string[] = [];
    vi.stubGlobal('fetch', async (request: Request | string) => {
      fetched.push(typeof request === 'string' ? request : request.url);
      return new Response(new Uint8Array([1]));
    });
    vi.stubGlobal('createImageBitmap', async () => ({ width: 3, height: 3, close() {} }));
    vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: () => `blob:${globalThis.origin}/${OWN}`, revokeObjectURL: () => undefined }));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const host = new ThreeWorkerHost();
    Object.assign(host, { gltfModulePromise: Promise.resolve({ GLTFLoader }) });
    const model = glb(image);
    const scene = await (
      host as unknown as {
        gltfTemplate(three: unknown, src: string, resolvers: unknown): Promise<THREE.Object3D | null>;
      }
    ).gltfTemplate(THREE, 'm/a.glb', { getArchiveBytes: (path: string) => (path === 'm/a.glb' ? model : undefined) });
    let map: THREE.Texture | null = null;
    scene?.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) map = ((o as THREE.Mesh).material as THREE.MeshStandardMaterial).map;
    });
    return { fetched, picture: (map as THREE.Texture | null)?.image as { width: number } | undefined };
  }

  it('are there when they are inside the .glb', async () => {
    const { fetched, picture } = await load({ bufferView: 1, mimeType: 'image/png' });
    expect(fetched).toEqual([`blob:${globalThis.origin}/${OWN}`]);
    expect(picture?.width).toBe(3);
  });

  it.each([`blob:${globalThis.origin}/${OTHER}`, `  blob:${globalThis.origin}/${OTHER}`, `https://example.com/${OTHER}`])(
    'are not read from an address the model names (%s)',
    async (uri) => {
      const { fetched } = await load({ uri });
      expect(fetched.filter((url) => !url.startsWith('data:'))).toEqual([]);
    }
  );
});
