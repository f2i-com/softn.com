/**
 * ThreeWorkerHost, the Worker's side of the native Three.js path, driven by the scene ops the
 * guest's renderer sends, against a small mock of Three.js (this test's page has none); and
 * the guest's renderer itself (GUEST_THREE_NATIVE_SOURCE, run in a context of its own) with it.
 */
import { describe, expect, it } from 'vitest';
import vm from 'node:vm';
import * as Three from 'three';
import { Fog, FogExp2, InstancedMesh, InstancedBufferAttribute } from 'three';
import { ThreeWorkerHost } from '../src/three-worker-host';
import { GUEST_THREE_NATIVE_SOURCE } from '../src/guest-three-native';

const b64 = (bytes: ArrayLike<number>) => Buffer.from(Uint8Array.from(bytes)).toString('base64');

function mockThree() {
  class Vec2 { x = 0; y = 0; set(x: number, y: number) { this.x = x; this.y = y; return this; } }
  class Vec3 { x: number; y: number; z: number; constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } set(x: number, y: number, z: number) { this.x = x; this.y = y; this.z = z; return this; } normalize() { return this; } }
  class Quat { x = 0; y = 0; z = 0; w = 1; set(x: number, y: number, z: number, w: number) { this.x = x; this.y = y; this.z = z; this.w = w; return this; } }
  class Color { r = 1; g = 1; b = 1; isColor = true; setRGB(r: number, g: number, b: number) { this.r = r; this.g = g; this.b = b; return this; } }
  class Sphere { center: Vec3; radius: number; constructor(c = new Vec3(), r = 0) { this.center = c; this.radius = r; } }
  class Obj3D {
    position = new Vec3(); quaternion = new Quat(); scale = new Vec3(1, 1, 1);
    matrix = { elements: new Float32Array(16), fromArray() {} };
    matrixAutoUpdate = true; visible = true; castShadow = false; receiveShadow = false; frustumCulled = true; renderOrder = 0;
    layers = { mask: 1 }; children: Obj3D[] = []; parent: Obj3D | null = null; userData: Record<string, unknown> = {};
    add(c: Obj3D) { if (c.parent) c.parent.remove(c); c.parent = this; this.children.push(c); return this; }
    remove(c: Obj3D) { c.parent = null; this.children = this.children.filter((x) => x !== c); return this; }
    traverse(fn: (o: Obj3D) => void) { fn(this); for (const c of this.children) c.traverse(fn); }
    updateMatrixWorld() {}
  }
  class Scene extends Obj3D { isScene = true; background: unknown = null; fog: unknown = null; }
  class Group extends Obj3D { isGroup = true; }
  class Mesh extends Obj3D { isMesh = true; geometry: unknown; material: unknown; constructor(g: unknown, m: unknown) { super(); this.geometry = g; this.material = m; } }
  class Attr { array: unknown; itemSize: number; constructor(array: unknown, itemSize: number) { this.array = array; this.itemSize = itemSize; } }
  class Geo {
    attributes: Record<string, unknown> = {}; index: unknown = null; boundingSphere: Sphere | null = null; disposed = false;
    setAttribute(n: string, a: unknown) { this.attributes[n] = a; } getAttribute(n: string) { return this.attributes[n]; }
    setIndex(i: unknown) { this.index = i; } setDrawRange() {} clearGroups() {} addGroup() {}
    computeBoundingSphere() { this.boundingSphere = new Sphere(new Vec3(), 1); } dispose() { this.disposed = true; }
  }
  class Material {
    color = new Color(); map: unknown = null; alphaMap: unknown = null; emissiveMap: unknown = null; opacity = 1; transparent = false; side = 0;
    vertexColors = false; wireframe = false; depthWrite = true; depthTest = true; toneMapped = true; blending = 1; fog = true; visible = true; needsUpdate = false;
    dispose() {}
  }
  class ShaderMaterial extends Material {
    isShaderMaterial = true; uniforms: Record<string, { value: unknown }> = {}; vertexShader = ''; fragmentShader = ''; defines: Record<string, unknown> = {}; extensions: Record<string, unknown> = {};
  }
  class Texture {
    isTexture = true; image: unknown; version = 0; colorSpace = ''; wrapS = 0; wrapT = 0; repeat = new Vec2(); offset = new Vec2();
    minFilter = 0; magFilter = 0; generateMipmaps = true; flipY = true; anisotropy = 1; disposed = 0;
    constructor(image: unknown = null) { this.image = image; }
    set needsUpdate(value: boolean) { if (value) this.version++; }
    dispose() { this.disposed++; }
  }
  class CanvasTexture extends Texture {}
  class DataTexture extends Texture {
    isDataTexture = true; format: unknown; type: unknown;
    constructor(data: unknown, width: number, height: number, format: unknown, type: unknown) { super({ data, width, height }); this.format = format; this.type = type; }
  }
  class Raycaster {
    static hits: unknown[] = [];
    ray = { origin: new Vec3(), direction: new Vec3() };
    near = 0; far = Infinity; camera: unknown = null;
    intersectObjects() { return Raycaster.hits; }
  }
  class PerspectiveCamera extends Obj3D {
    isCamera = true; isPerspectiveCamera = true; fov: number; aspect: number; near: number; far: number; zoom = 1;
    constructor(fov: number, aspect: number, near: number, far: number) { super(); this.fov = fov; this.aspect = aspect; this.near = near; this.far = far; }
    updateProjectionMatrix() {}
  }
  class WebGLRenderer {
    static drawn: Array<{ children: number }> = [];
    capabilities = { isWebGL2: true, maxTextureSize: 4096, getMaxAnisotropy: () => 16, maxVertexUniforms: 1024, precision: 'highp' };
    shadowMap = { enabled: false, type: 1 };
    setSize() {} setPixelRatio() {} setClearColor() {}
    render(scene: Obj3D) { WebGLRenderer.drawn.push({ children: scene.children.length }); }
    dispose() {}
    getContext() { return { getContextAttributes: () => ({}) }; }
  }
  return {
    Vector2: Vec2, Vector3: Vec3, Color, Sphere, Object3D: Obj3D, Scene, Group, Mesh, PerspectiveCamera, WebGLRenderer,
    BufferGeometry: Geo, InstancedBufferGeometry: Geo, BufferAttribute: Attr, InstancedBufferAttribute: Attr,
    MeshBasicMaterial: Material, MeshStandardMaterial: Material, ShaderMaterial, Texture, CanvasTexture, DataTexture, Raycaster,
    RGBAFormat: 1023, UnsignedByteType: 1009,
  };
}

/**
 * The guest's native renderer (GUEST_THREE_NATIVE_SOURCE) in a context of its own, as the
 * engine runs it, its host calls answered by a real ThreeWorkerHost drawing with the mock.
 */
function guestWithHost() {
  const THREE = mockThree();
  const host = new ThreeWorkerHost();
  (host as unknown as { THREE: unknown }).THREE = THREE;
  /** The ops of each frame the guest sent. */
  const frames: unknown[][][] = [];
  const bridge = {
    callSync(kind: string, sub: string, ...args: string[]) {
      if (kind !== 'three') return null;
      if (sub === 'init') return host.init(Number(args[0]), Number(args[1]), Number(args[2]), JSON.parse(args[3] || '{}'));
      if (sub === 'frame') {
        const ops = JSON.parse(args[1] || '[]') as unknown[][];
        frames.push(ops);
        return host.frame(Number(args[0]), ops, args[2] || '');
      }
      if (sub === 'raycast') {
        const [origin,direction,near,far,ids,recursive,camera]=JSON.parse(args[1]);
        return host.raycast(Number(args[0]),origin,direction,near,far,ids,recursive,camera);
      }
      if (sub === 'dispose') { host.disposeRenderer(Number(args[0])); return true; }
      return null;
    },
  };
  const scope = globalThis as { OffscreenCanvas?: unknown };
  const had = scope.OffscreenCanvas;
  scope.OffscreenCanvas = class { width: number; height: number; constructor(w: number, h: number) { this.width = w; this.height = h; } };
  const guest = vm.createContext({ host: bridge, console, btoa: (s: string) => globalThis.btoa(s) });
  vm.runInContext(GUEST_THREE_NATIVE_SOURCE, guest);
  /** Plain objects shaped as Three.js's own, made in the guest's context. */
  vm.runInContext(`
    var object3d = function (extra) {
      var o = { position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, matrixAutoUpdate: true, visible: true,
        castShadow: false, receiveShadow: false, frustumCulled: true, renderOrder: 0, layers: { mask: 1 }, children: [] };
      for (var k in extra) o[k] = extra[k];
      return o;
    };
  `, guest);
  const restore = () => { scope.OffscreenCanvas = had; };
  return { host, THREE, frames, guest: guest as unknown as Record<string, unknown>, restore };
}

/** A host with one renderer (id 1) whose renderer only counts what it is asked to draw. */
function hostWithRenderer() {
  const THREE = mockThree();
  const host = new ThreeWorkerHost();
  (host as unknown as { THREE: unknown }).THREE = THREE;
  const entry = {
    rendererId: 1,
    canvasId: 42,
    canvas: { width: 8, height: 8 },
    renderer: { render: () => {}, setPixelRatio: () => {}, setSize: () => {}, setClearColor: () => {}, shadowMap: { enabled: false, type: 1 }, dispose: () => {}, getContext: () => ({}) },
    objects: new Map<number, unknown>(),
    geometries: new Map<number, unknown>(),
    materials: new Map<number, Record<string, unknown>>(),
    textures: new Map<number, Record<string, unknown>>(),
    resourceBytes: new Map<string, number>(),
    allocatedBytes: 0,
    dirty: false,
  };
  (host as unknown as { renderers: Map<number, unknown> }).renderers.set(1, entry);
  return { host, entry, THREE };
}

describe('ThreeWorkerHost frame delivery', () => {
  it('keeps the previous image until a fresh successful draw after loss, failure or resize', () => {
    const { host, entry } = hostWithRenderer();
    let lost = false;
    let transfers = 0;
    entry.renderer.getContext = () => ({ isContextLost: () => lost });
    Object.assign(entry.canvas, { transferToImageBitmap: () => ++transfers });
    entry.objects.set(1, {});
    entry.objects.set(2, {});
    const draw = () => host.frame(1, [['render', 1, 2]], '');
    expect(draw()).toBe(true);
    expect(host.takeDirtyFrames()).toHaveLength(1);
    expect(draw()).toBe(true);
    lost = true;
    expect(host.takeDirtyFrames()).toHaveLength(0);
    expect(draw()).toBe(false);
    lost = false;
    expect(host.takeDirtyFrames()).toHaveLength(0);
    expect(draw()).toBe(true);
    host.frame(1, [['rs', 24, 24, 1]], '');
    expect(host.takeDirtyFrames()).toHaveLength(0);
    entry.renderer.render = () => { throw Error('draw failed'); };
    expect(draw()).toBe(false);
    expect(host.takeDirtyFrames()).toHaveLength(0);
    entry.renderer.render = () => {};
    expect(draw()).toBe(true);
    expect(host.takeDirtyFrames()).toHaveLength(1);
    expect(transfers).toBe(2);
  });
});

describe('ThreeWorkerHost sky and sunlight', () => {
  const sky = { style: 'clouds', zenith: '#2468c2', horizon: '#c9dff0', cover: 0.5, drift: 1 };
  const environment = { preset: 'alpine', intensity: 1, rotation: 0, background: true, sky };

  it('checks a drawn sky and keeps the lighting when only the sky is wrong', () => {
    const { host, entry } = hostWithRenderer();
    host.frame(1, [['obj', 1, 'Scene', {}]], '');
    const { userData } = entry.objects.get(1) as { userData: Record<string, unknown> };
    host.frame(1, [['scene', 1, { sky: environment }], ['skyLook', 1, new Array(16).fill(0.5)]], '');
    expect(userData.softnEnvironment).toEqual(environment);
    expect(userData.softnSky).toHaveLength(16);
    const before = userData.softnSky;
    host.frame(1, [['skyLook', 1, new Array(16).fill('x')], ['skyLook', 1, [1]], ['skyLook', 99, new Array(16).fill(1)]], '');
    expect(userData.softnSky).toBe(before);
    host.frame(1, [['scene', 1, { sky: { ...environment, sky: { ...sky, fragment: 'discard;' } } }]], '');
    expect(userData.softnEnvironment).toMatchObject({ preset: 'alpine', sky: undefined });
  });

  it('sends moving clouds without the rest of the scene, and the choice of edges with the lens', () => {
    const { frames, guest, restore } = guestWithHost();
    try {
      const sent = (code: string) => {
        frames.length = 0;
        vm.runInContext(code + ';r.render(scene,cam);', guest);
        return frames.flat().filter(([name]) => name === 'scene' || name === 'skyLook').map(([name]) => name);
      };
      expect(sent(`
        var r = __softnTryNativeWebGLRenderer({ canvas: { __softnNode: 9, width: 8, height: 8, style: {} } });
        var look = new Float64Array(16);
        var scene = object3d({ isScene: true, background: null, fog: null, children: [],
          userData: { softnEnvironment: ${JSON.stringify(environment)}, softnSky: look, softnLens: { edges: 'fine' } } });
        var cam = object3d({ isPerspectiveCamera:true, fov:50, aspect:1, near:.1, far:100, zoom:1 });
      `)).toEqual(['scene', 'skyLook']);
      const [, , spec] = frames.flat().find(([name]) => name === 'scene')! as [string, number, Record<string, unknown>];
      expect(spec).toMatchObject({ sky: environment, lens: { edges: 'fine' } });
      expect(sent('')).toEqual([]);
      expect(sent('look[11] = 2')).toEqual(['skyLook']);
      expect(sent("scene.userData.softnEnvironment.sky.zenith = '#000000'")).toEqual(['scene']);
      expect(sent('delete scene.userData.softnEnvironment.sky')).toEqual(['scene']);
      expect(sent('look[11] = 3')).toEqual([]);
    } finally { restore(); }
  });

  // One message holds some 32 million characters. A first picture with more never arrived, and
  // since each shape is sent once, the scene stayed empty without a word.
  it('sends the shapes of a large scene ahead of its picture, in portions', () => {
    const { host, frames, guest, restore } = guestWithHost();
    try {
      vm.runInContext(`
        var r = __softnTryNativeWebGLRenderer({ canvas: { __softnNode: 9, width: 8, height: 8, style: {} } });
        var shape = function (count, names) {
          var attributes = {};
          names.forEach(function (n, i) { attributes[n] = { array: new Float32Array(count * 3).fill(i + 1), itemSize: 3, count: count, version: 0 }; });
          return { attributes: attributes, index: null, groups: [], drawRange: { start: 0, count: Infinity } };
        };
        var small = shape(4, ['position']), usual = [1, 2, 3].map(function () { return shape(300000, ['position']); }), large = shape(300000, ['position', 'normal', 'color']);
        var scene = object3d({ isScene: true, background: null, fog: null, userData: {}, children: [small].concat(usual, [large]).map(function (geometry) {
          return object3d({ isMesh: true, geometry: geometry, material: null }); }) });
        var cam = object3d({ isPerspectiveCamera: true, fov: 50, aspect: 1, near: .1, far: 100, zoom: 1 });
        r.render(scene, cam);
      `, guest);
      const drawn = frames.map((ops) => ops.filter(([op]) => op === 'render').length);
      expect(drawn.length).toBeGreaterThan(2);
      expect(drawn).toEqual([...drawn.slice(1).fill(0), 1]);
      for (const ops of frames) expect(JSON.stringify(ops).length).toBeLessThan(16 * 1024 * 1024);
      // Whole on the other side, in the shape's own parts.
      const { geometries } = (host as unknown as { renderers: Map<number, { geometries: Map<number, { attributes: Record<string, { array: Float32Array }> }> }> }).renderers.get(1)!;
      expect([...geometries.values()].map(({ attributes }) => Object.entries(attributes).map(([name, { array }]) => [name, array.length, array.at(-1)]))).toEqual([
        [['position', 12, 1]], [['position', 900000, 1]], [['position', 900000, 1]], [['position', 900000, 1]],
        [['position', 900000, 1], ['normal', 900000, 2], ['color', 900000, 3]],
      ]);
      // Only a shape changed, and all of it went ahead: the picture is still drawn anew.
      frames.length = 0;
      vm.runInContext("scene.userData.softnRetainFrame = true; r.autoClear = true; r.render(scene, cam); r.render(scene, cam);", guest);
      const still = frames.length;
      vm.runInContext("for (var n in large.attributes) large.attributes[n].version++; r.render(scene, cam);", guest);
      expect(frames.slice(still).flat().map(([op]) => op)).toEqual(['geo', 'geo', 'geo', 'geo', 'render']);
    } finally { restore(); }
  });

  it('says so, once, when a picture cannot be sent', () => {
    const { guest, restore } = guestWithHost();
    try {
      const said: string[] = [];
      Object.assign(guest, { console: { error: (text: string) => said.push(text) } });
      vm.runInContext(`
        var r = __softnTryNativeWebGLRenderer({ canvas: { __softnNode: 9, width: 8, height: 8, style: {} } });
        host.callSync = function () { throw Error('string of 40000000 characters'); };
        var scene = object3d({ isScene: true, background: null, fog: null, userData: {} }), cam = object3d({ isPerspectiveCamera: true, fov: 50, aspect: 1, near: .1, far: 100, zoom: 1 });
        r.render(scene, cam); r.render(scene, cam);
      `, guest);
      expect(said).toEqual([expect.stringMatching(/too large.*40000000/)]);
    } finally { restore(); }
  });

  it('offsets a WebGPU shadow by the map it really has', () => {
    const { host, entry } = hostWithRenderer();
    const gpu = { lights: Three };
    Object.assign(entry, { gpu });
    const light = (size: number, normalBias: number) =>
      host.frame(1, [['obj', 1, 'DirectionalLight', { castShadow: true, shadow: { mapSize: [size, size], normalBias } }]], '');
    light(2048, 0.02);
    const { shadow } = entry.objects.get(1) as Three.DirectionalLight;
    expect(shadow.mapSize.width).toBe(2048);
    expect(shadow.normalBias).toBe(0.02);
    // A live WebGPU map keeps its size when quality drops.
    shadow.map = {} as Three.WebGLRenderTarget;
    light(512, 0.08);
    expect(shadow.mapSize.width).toBe(2048);
    expect(shadow.normalBias).toBeCloseTo(0.02, 10);
    // On WebGL the map follows, and so does the offset.
    Object.assign(entry, { gpu: undefined });
    shadow.map = null;
    light(512, 0.08);
    expect(shadow.mapSize.width).toBe(512);
    expect(shadow.normalBias).toBe(0.08);
  });
});

describe('ThreeWorkerHost weather', () => {
  it('keeps WebGPU fog references stable until the scene changes fog model or clears it', () => {
    const { host, entry, THREE } = hostWithRenderer();
    Object.assign(THREE, { Fog, FogExp2 });
    host.frame(1, [['obj', 1, 'Scene', {}]], '');
    const scene = entry.objects.get(1) as { fog: Fog | FogExp2 | null; background: unknown };
    const weather = (fog: unknown, v = [1, 1, 1]) =>
      host.frame(1, [['scene', 1, { fog, bg: { t: 'c', v } }]], '');

    weather({ t: 'exp2', c: [1, 1, 1], d: .044 });
    const mist = scene.fog as FogExp2;
    const sky = scene.background;
    weather({ t: 'exp2', c: [.7, .6, .5], d: 0 }, [.3, .4, .5]);
    expect(scene.fog).toBe(mist);
    expect(mist.density).toBe(0);
    expect(mist.color.toArray()).toEqual([.7, .6, .5]);
    expect(scene.background).toBe(sky);
    expect(sky).toMatchObject({ r: .3, g: .4, b: .5 });

    weather({ t: 'linear', c: [1, 1, 1], near: 3, far: 150 });
    const range = scene.fog as Fog;
    expect(range).toBeInstanceOf(Fog);
    weather({ t: 'linear', c: [.2, .3, .4], near: 0, far: 75 });
    expect(scene.fog).toBe(range);
    expect(range).toMatchObject({ near: 0, far: 75 });
    expect(range.color.toArray()).toEqual([.2, .3, .4]);
    weather(null);
    expect(scene.fog).toBeNull();
  });
});

describe('ThreeWorkerHost textures', () => {
  it('shares decoded Studio pixels across separate samplers and rejects invalid handles and dimensions',async()=>{
    const {host,entry}=hostWithRenderer();
    await host.prepareStudioTextures(path=>path==='textures/0.rgba' ? b64([3,10,42,255]) : undefined);
    const spec={kind:'studio',slot:0,w:1,h:1};
    host.frame(1,[
      ['tex',1,{...spec,colorSpace:'srgb'}],
      ['tex',2,{...spec,colorSpace:''}],
      ['tex',3,{...spec,w:2}],
      ['tex',4,{...spec,slot:1}],
      ['tex',5,{...spec,slot:'0'}],
    ],'');
    expect(entry.textures.size).toBe(2);
    const a=entry.textures.get(1)!,b=entry.textures.get(2)!;
    expect(a).not.toBe(b);
    expect(a.colorSpace).toBe('srgb');
    expect(b.colorSpace).toBe('');
    const first=(a.image as {data:Uint8Array}).data;
    expect(Array.from(first)).toEqual([3,10,42,255]);
    expect((b.image as {data:Uint8Array}).data).toBe(first);
    expect(entry.allocatedBytes).toBe(8);
    host.frame(1,[['del','tex',1]],'');
    expect(entry.allocatedBytes).toBe(4);
    host.disposeAll();
    expect(entry.textures.size).toBe(0);
  });

  it('binds a material to a texture whose picture was not decoded yet when both were first sent', () => {
    // TextureLoader hands the app a texture at once and its picture later: the first frame
    // sent the texture before the Worker had its picture, and the material with it. No texture
    // was made then, the material's map was null, and when the picture came the texture was
    // made but the material, unchanged in the app, was never sent again: never textured.
    const { host, entry } = hostWithRenderer();
    let bitmap: unknown = null;
    const resolvers = { getImageBitmap: () => bitmap as ImageBitmap | null };
    host.frame(1, [
      ['tex', 1, { kind: 'img', ref: 'cors:tex.png' }],
      ['mat', 1, { type: 'MeshBasicMaterial', map: 1 }],
    ], '', resolvers);
    bitmap = { width: 2, height: 2, close() {} };
    host.frame(1, [['tex', 1, { kind: 'img', ref: 'cors:tex.png' }]], '', resolvers);
    const map = entry.materials.get(1)?.map as { image: unknown; version: number } | null;
    expect(map?.image).toBe(bitmap);
    // Uploaded once it has its picture.
    expect(map?.version).toBeGreaterThan(0);
  });

  it('hands a picture that is to be flipped over on a canvas, which WebGL flips', () => {
    // It ignores flipY for an ImageBitmap: every picture of TextureLoader was upside down.
    const { host, entry } = hostWithRenderer();
    const scope = globalThis as { OffscreenCanvas?: unknown }, had = scope.OffscreenCanvas;
    class Canvas { constructor(public width: number, public height: number) {} getContext() { return { drawImage() {} }; } }
    scope.OffscreenCanvas = Canvas;
    try {
      const bitmap = { width: 2, height: 2, close() {} } as unknown as ImageBitmap, resolvers = { getImageBitmap: () => bitmap };
      host.frame(1, [['tex', 1, { kind: 'img', ref: 'cors:a.png', flipY: true }], ['tex', 2, { kind: 'img', ref: 'cors:a.png', flipY: false }]], '', resolvers);
      expect(entry.textures.get(1)?.image).toBeInstanceOf(Canvas);
      expect(entry.textures.get(2)?.image).toBe(bitmap);
    } finally { scope.OffscreenCanvas = had; }
  });

  it('updates a DataTexture in place, so the materials and the background drawn with it show the new data', () => {
    // Each update made a new DataTexture under the same id, and the material (and a scene's
    // background) kept the first one, disposed: what the app wrote into its texture after the
    // first frame was never seen.
    const { host, entry } = hostWithRenderer();
    host.frame(1, [
      ['tex', 1, { kind: 'data', w: 1, h: 1, tc: 'u8', b64: b64([1, 2, 3, 4]) }],
      ['mat', 1, { type: 'MeshBasicMaterial', map: 1 }],
      ['obj', 5, 'Scene', {}],
      ['scene', 5, { bg: { t: 'tex', v: 1 } }],
    ], '');
    host.frame(1, [['tex', 1, { kind: 'data', w: 1, h: 1, tc: 'u8', b64: b64([9, 8, 7, 6]) }]], '');
    const shown = entry.materials.get(1)?.map as { image: { data: Uint8Array } };
    expect([...shown.image.data]).toEqual([9, 8, 7, 6]);
    expect((entry.objects.get(5) as { background: unknown }).background).toBe(shown);
    expect(entry.textures.get(1)).toBe(shown);
    // A new size: the same texture, its storage made again at the new size.
    host.frame(1, [['tex', 1, { kind: 'data', w: 2, h: 1, tc: 'u8', b64: b64([1, 1, 1, 1, 2, 2, 2, 2]) }]], '');
    const resized = entry.materials.get(1)?.map as { image: { data: Uint8Array; width: number; height: number }; disposed: number };
    expect(resized).toBe(shown);
    expect([resized.image.width, resized.image.height, [...resized.image.data]]).toEqual([2, 1, [1, 1, 1, 1, 2, 2, 2, 2]]);
    expect(resized.disposed).toBe(1);
    expect(entry.resourceBytes.get('tex:1')).toBe(8);
  });
});

describe('ThreeWorkerHost raycasting', () => {
  it('reports a hit on a model loaded with loadGLTF as a hit on the object the app holds', () => {
    // The meshes of a loaded model are the Worker's own, not the app's, and carry no id of
    // the app's: every hit on a model was dropped, and a model could never be picked.
    const { host, entry, THREE } = hostWithRenderer();
    host.frame(1, [['obj', 7, 'Group', {}]], '');
    const holder = entry.objects.get(7) as InstanceType<typeof THREE.Group>;
    const inner = new THREE.Mesh(null, null);
    const node = new THREE.Group();
    node.add(inner);
    holder.add(node);
    THREE.Raycaster.hits = [{ object: inner, distance: 3, point: new THREE.Vector3(1, 2, 3), faceIndex: 4 }];
    const hits = host.raycast(1, [0, 0, 5], [0, 0, -1], 0, Infinity, [7], true);
    expect(hits).toEqual([{ id: 7, d: 3, p: [1, 2, 3], fi: 4 }]);
  });
});

describe('the objects a native renderer keeps', () => {
  it('reuses a detached WebGPU batch across sweeps while expiring unpooled mirrors', () => {
    const {host,guest,THREE,frames,restore}=guestWithHost();
    Object.assign(THREE,{InstancedMesh,InstancedBufferAttribute});
    try {
      const id=vm.runInContext(`
        var r=__softnTryNativeWebGLRenderer({canvas:{__softnNode:9,width:8,height:8,style:{}}});
        r.softnBackend='webgpu';
        var batch=object3d({isInstancedMesh:true,count:4,
          instanceMatrix:{array:new Float32Array(64),count:4,itemSize:16,version:0},
          instanceColor:{array:new Float32Array(12),count:4,itemSize:3,version:0},
          addEventListener:function(name,cb){ if(name==='dispose') this.retire=cb; }});
        var scene=object3d({isScene:true,userData:{},children:[batch]});
        var cam=object3d({isPerspectiveCamera:true,fov:50,aspect:1,near:.1,far:100,zoom:1});
        r.render(scene,cam);
        batch._snThreeId;
      `,guest);
      const entry=(host as unknown as {renderers:Map<number,{objects:Map<number,InstancedMesh>}>}).renderers.get(1)!;
      const mesh=entry.objects.get(id)!;
      const matrices=mesh.instanceMatrix,colours=mesh.instanceColor!;
      THREE.Raycaster.hits=[{object:mesh,distance:2,point:new THREE.Vector3(),instanceId:1}];
      // A regular Three batch still exposes its slot. Studio maps slots to
      // live nodes, and clears that map before the next worker frame arrives.
      expect(vm.runInContext(`
        function Picker() {
          this.ray={origin:{x:0,y:0,z:0},direction:{x:0,y:0,z:-1}};
          this.near=0; this.far=10;
        }
        __softnPatchBundledRaycaster(Picker);
        var pick=new Picker();
        var raw=pick.intersectObject(scene)[0].instanceId;
        batch.userData={softnInstanceSources:[{}, {name:'old'}]};
        var before=pick.intersectObject(scene)[0].object.name;
        batch.userData.softnInstanceSources.length=0;
        [raw,before,pick.intersectObject(scene).length];
      `,guest)).toEqual([1,'old',0]);
      vm.runInContext(`
        scene.children.length=0;
        batch.count=0;
        batch.visible=false;
        scene.userData.softnIdleBatches=[batch];
        for(var i=0;i<480;i++)r.render(scene,cam);
      `,guest);
      expect(mesh.parent).toBeNull();
      expect(entry.objects.get(id)).toBe(mesh);
      expect(frames.slice(1).flat().some(op=>op[0]==='im')).toBe(false);
      vm.runInContext(`
        scene.userData.softnIdleBatches.length=0;
        scene.children.push(batch);
        batch.count=2;
        batch.visible=true;
        batch.instanceMatrix.array[12]=80;
        batch.instanceMatrix.version++;
        batch.instanceColor.array[2]=1;
        batch.instanceColor.version++;
        batch.userData.softnInstanceSources=[{}, {name:'new'}];
        r.render(scene,cam);
      `,guest);
      expect(vm.runInContext('pick.intersectObject(scene)[0].object.name',guest)).toBe('new');
      expect(entry.objects.get(id)).toBe(mesh);
      expect(mesh.count).toBe(2);
      expect(mesh.instanceMatrix).toBe(matrices);
      expect(mesh.instanceColor).toBe(colours);
      expect(matrices.array[12]).toBe(80);
      expect(colours.array[2]).toBe(1);
      vm.runInContext('scene.children.length=0; for(var i=0;i<480;i++)r.render(scene,cam);',guest);
      expect(entry.objects.has(id)).toBe(false);
    } finally {
      restore();
    }
  });

  it('retires a streamed cell on its next render, including the guest picking reference', () => {
    const { frames, guest, restore } = guestWithHost();
    try {
      const [id, remaining, next] = vm.runInContext(`
        var r = __softnTryNativeWebGLRenderer({ canvas: { __softnNode: 9, width: 8, height: 8, style: {} } });
        var piece = object3d({isGroup:true,userData:{softnStreamed:true},
          addEventListener:function(name,cb){ if(name==='dispose') this.retire=cb; }});
        var scene = object3d({ isScene: true, background: null, fog: null, children: [piece] });
        var cam = object3d({ isPerspectiveCamera:true, fov:50, aspect:1, near:.1, far:100, zoom:1 });
        r.render(scene,cam);
        var id = piece._snThreeId;
        scene.children.length=0;
        piece.retire();
        r.render(scene,cam);
        var remaining = r._objById[id];
        scene.children.push(piece);
        r.render(scene,cam);
        [id,remaining,piece._snThreeId];
      `, guest);
      expect(remaining).toBeUndefined();
      expect(frames[1]).toContainEqual(['del','obj',id]);
      expect(next).toBeGreaterThan(id);
    } finally {
      restore();
    }
  });

  it('lets go of objects the app no longer draws, so a game that keeps making them still shows the new ones', () => {
    // Every object the app ever drew was kept by the guest's renderer (by id, for raycasting)
    // and by the Worker, though nothing drew it again: a game making a bullet, a particle or an
    // enemy at a time as a new Mesh had its 65,537th refused by the Worker, and after that the
    // new ones were never drawn (and the guest held all of them, and what they held).
    const { host, THREE, guest, restore } = guestWithHost();
    try {
      const { r, scene, cam } = vm.runInContext(`
        var r = __softnTryNativeWebGLRenderer({ canvas: { __softnNode: 9, width: 8, height: 8, style: {} } });
        var geo = { attributes: {}, drawRange: { start: 0, count: Infinity }, groups: [], index: null };
        var mat = { isMeshBasicMaterial: true, color: { r: 1, g: 1, b: 1 }, version: 0, opacity: 1, side: 0, blending: 1, visible: true };
        var scene = object3d({ isScene: true, background: null, fog: null });
        var cam = object3d({ isPerspectiveCamera: true, fov: 50, aspect: 1, near: 0.1, far: 100, zoom: 1 });
        ({ r: r, scene: scene, cam: cam });
      `, guest) as { r: Record<string, unknown> & { render: (s: unknown, c: unknown) => void }; scene: { children: unknown[] }; cam: unknown };
      expect(r && r._rid).toBeTruthy();
      const spawn = vm.runInContext('(function () { return object3d({ isMesh: true, geometry: geo, material: mat }); })', guest) as () => unknown;
      const drawn = (THREE.WebGLRenderer as unknown as { drawn: Array<{ children: number }> }).drawn;
      for (let i = 0; i < 66_000; i++) {
        // One bullet at a time: the last one gone, a new one in the scene.
        scene.children = [spawn()];
        r.render(scene, cam);
      }
      // The newest is drawn.
      expect(drawn[drawn.length - 1]).toEqual({ children: 1 });
      const entry = (host as unknown as { renderers: Map<number, { objects: Map<number, unknown> }> }).renderers.get(Number(r._rid))!;
      expect(entry.objects.size).toBeLessThan(1000);
      expect(Object.keys(r._objById as object).length).toBeLessThan(1000);
    } finally {
      restore();
    }
  });
});

describe('the objects a native renderer lets go of', () => {
  it('sends again an object the app puts back, and keeps the objects of every scene it still draws', () => {
    const { host, THREE, guest, restore } = guestWithHost();
    try {
      const made = vm.runInContext(`
        var r = __softnTryNativeWebGLRenderer({ canvas: { __softnNode: 9, width: 8, height: 8, style: {} } });
        var geo = { attributes: {}, drawRange: { start: 0, count: Infinity }, groups: [], index: null };
        var mat = { isMeshBasicMaterial: true, color: { r: 1, g: 1, b: 1 }, version: 0, opacity: 1, side: 0, blending: 1, visible: true };
        var a = object3d({ isMesh: true, geometry: geo, material: mat });
        var b = object3d({ isMesh: true, geometry: geo, material: mat });
        var main = object3d({ isScene: true, background: null, fog: null, children: [a] });
        var overlay = object3d({ isScene: true, background: null, fog: null, children: [b] });
        var cam = object3d({ isPerspectiveCamera: true, fov: 50, aspect: 1, near: 0.1, far: 100, zoom: 1 });
        ({ r: r, a: a, b: b, main: main, overlay: overlay, cam: cam });
      `, guest) as Record<string, { children: unknown[]; _snThreeId?: number } & Record<string, unknown>> & { r: { render: (s: unknown, c: unknown) => void; _rid: number; _objById: Record<string, unknown> } };
      const { r, a, b, main, overlay, cam } = made;
      const drawn = (THREE.WebGLRenderer as unknown as { drawn: Array<{ children: number }> }).drawn;
      const entry = (host as unknown as { renderers: Map<number, { objects: Map<number, { children: unknown[] }> }> }).renderers.get(Number(r._rid))!;
      // Two scenes drawn in turn, as an app draws a scene and an overlay: neither is let go of.
      for (let i = 0; i < 600; i++) r.render(i % 2 ? overlay : main, cam);
      const mainOnHost = entry.objects.get(Number(main._snThreeId));
      const overlayOnHost = entry.objects.get(Number(overlay._snThreeId));
      expect(mainOnHost?.children.length).toBe(1);
      expect(overlayOnHost?.children.length).toBe(1);
      expect(entry.objects.get(Number(a._snThreeId))).toBe(mainOnHost?.children[0]);
      expect(entry.objects.get(Number(b._snThreeId))).toBe(overlayOnHost?.children[0]);
      // Taken out of the scene for long enough, let go of by both sides...
      main.children = [];
      for (let i = 0; i < 400; i++) r.render(main, cam);
      expect(a._snThreeId).toBeFalsy();
      expect(Object.values(r._objById)).not.toContain(a);
      // ...and drawn again when it is put back.
      main.children = [a];
      r.render(main, cam);
      expect(drawn[drawn.length - 1]).toEqual({ children: 1 });
      const again = entry.objects.get(Number(a._snThreeId));
      expect(again).toBeDefined();
      expect(entry.objects.get(Number(main._snThreeId))?.children[0]).toBe(again);
      expect(r._objById[String(a._snThreeId)]).toBe(a);
    } finally {
      restore();
    }
  });
});

describe('what ThreeWorkerHost counts of a geometry', () => {
  it.each([true, false])('encodes just the changed attribute view with native base64 available = %s', native => {
    const { guest, restore } = guestWithHost();
    try {
      const calls: number[] = [];
      guest.encode = (bytes: Uint8Array) => {
        calls.push(bytes.byteLength);
        return b64(bytes);
      };
      guest.native = native;
      const encoded = vm.runInContext(`
        Uint8Array.prototype.toBase64 = native ? function () { return encode(this); } : undefined;
        var r = __softnTryNativeWebGLRenderer({ canvas: { __softnNode: 9, width: 8, height: 8, style: {} } });
        var view = new Float32Array([99, 1.25, -2.5, 99]).subarray(1, 3);
        r._syncGeometry({ attributes: { uv: { array: view, itemSize: 2, count: 1, version: 0 } } });
        r._ops.find(function (op) { return op[0] === 'geo'; })[2].attrs.uv.b64;
      `, guest);
      expect(encoded).toBe(b64(new Uint8Array(new Float32Array([1.25, -2.5]).buffer)));
      expect(calls).toEqual(native ? [8] : []);
    } finally {
      restore();
    }
  });

  it('aligns packed tree normals only on WebGPU and accounts for their decoded size',()=>{
    for(const gpu of [false,true]) {
      const {host,entry}=hostWithRenderer();
      if(gpu)Object.assign(entry,{gpu:{}});
      const packed=new Int8Array([-128,0,127,63,-127,0]);
      host.frame(1,[['geo',1,{attrs:{normal:{tc:'i8',s:3,n:true,b64:b64(new Uint8Array(packed.buffer))}}}]],'');
      const attribute=(entry.geometries.get(1) as import('three').BufferGeometry).getAttribute('normal');
      expect(attribute.itemSize).toBe(3);
      expect(attribute.array).toEqual(gpu?new Float32Array([-1,0,1,63/127,-1,0]):packed);
      expect(entry.allocatedBytes).toBe(gpu?24:6);
    }
  });

  it('lets go of exactly the deleted geometry’s parts, whatever else is counted', () => {
    const { host, entry } = hostWithRenderer();
    const f = b64(new Uint8Array(new Float32Array([0, 0, 0, 1, 1, 1]).buffer));
    const index = b64(new Uint8Array(new Uint16Array([0, 1, 1, 0]).buffer));
    host.frame(1, [
      ['geo', 1, { attrs: { position: { tc: 'f32', b64: f, s: 3 }, uv: { tc: 'f32', b64: f, s: 2 } }, index: { tc: 'u16', b64: index } }],
      ['geo', 12, { attrs: { position: { tc: 'f32', b64: f, s: 3 } } }],
      ['tex', 1, { kind: 'data', w: 1, h: 1, tc: 'u8', b64: b64([1, 2, 3, 4]) }],
    ], '');
    expect(entry.allocatedBytes).toBe(24 + 24 + 8 + 24 + 4);
    // Geometry 1 (its id a prefix of geometry 12's): its parts only.
    host.frame(1, [['del', 'geo', 1]], '');
    expect([...entry.resourceBytes.keys()].sort()).toEqual(['geo:12:attr:position', 'tex:1']);
    expect(entry.allocatedBytes).toBe(24 + 4);
    // Its index taken away before: not counted twice.
    host.frame(1, [['geo', 12, { index: null }], ['del', 'geo', 12]], '');
    expect([...entry.resourceBytes.keys()]).toEqual(['tex:1']);
    expect(entry.allocatedBytes).toBe(4);
  });
});

describe('a material or geometry many meshes share', () => {
  it('is sent once a render, and again when it changes', () => {
    const { host, frames, guest, restore } = guestWithHost();
    try {
      const made = vm.runInContext(`
        var r = __softnTryNativeWebGLRenderer({ canvas: { __softnNode: 9, width: 8, height: 8, style: {} } });
        var geo = { attributes: {}, drawRange: { start: 0, count: Infinity }, groups: [], index: null };
        var mat = { isMeshBasicMaterial: true, color: { r: 1, g: 1, b: 1 }, version: 0, opacity: 1, side: 0, blending: 1, visible: true };
        var shader = { isShaderMaterial: true, version: 0, opacity: 1, side: 0, blending: 1, visible: true, vertexShader: 'v', fragmentShader: 'f', uniforms: { t: { value: 0 } } };
        var kids = [];
        for (var i = 0; i < 50; i++) kids.push(object3d({ isMesh: true, geometry: geo, material: i % 2 ? mat : shader }));
        var scene = object3d({ isScene: true, background: null, fog: null, children: kids });
        var cam = object3d({ isPerspectiveCamera: true, fov: 50, aspect: 1, near: 0.1, far: 100, zoom: 1 });
        ({ r: r, mat: mat, shader: shader, geo: geo, scene: scene, cam: cam });
      `, guest) as Record<string, Record<string, unknown>> & { r: { render: (s: unknown, c: unknown) => void; _rid: number } };
      const { r, mat, shader, scene, cam } = made;
      const count = (ops: unknown[][], code: string) => ops.filter((op) => op[0] === code).length;
      r.render(scene, cam);
      expect([count(frames[0], 'mat'), count(frames[0], 'geo'), count(frames[0], 'obj')]).toEqual([2, 1, 52]);
      r.render(scene, cam);
      expect([count(frames[1], 'mat'), count(frames[1], 'mu'), count(frames[1], 'geo')]).toEqual([0, 0, 0]);
      // Changed between renders: sent, once.
      (mat.color as { r: number }).r = 0.25;
      (shader.uniforms as { t: { value: number } }).t.value = 2;
      r.render(scene, cam);
      expect([count(frames[2], 'mat'), count(frames[2], 'mu')]).toEqual([1, 1]);
      const entry = (host as unknown as { renderers: Map<number, { materials: Map<number, { color: { r: number }; uniforms?: Record<string, { value: unknown }> }> }> }).renderers.get(Number(r._rid))!;
      const colors = [...entry.materials.values()].map((m) => m.color?.r);
      expect(colors).toContain(0.25);
      expect([...entry.materials.values()].some((m) => m.uniforms?.t?.value === 2)).toBe(true);
    } finally {
      restore();
    }
  });

  it('is sent again when a shader has another texture in place of one it was drawn with once', () => {
    const { frames, guest, restore } = guestWithHost();
    try {
      const { r, shader, scene, cam, loaded } = vm.runInContext(`
        var r = __softnTryNativeWebGLRenderer({ canvas: { __softnNode: 9, width: 8, height: 8, style: {} } });
        var texture = function (value) { return { isTexture: true, isDataTexture: true, version: 1, colorSpace: '', image: { width: 1, height: 1, data: new Uint8Array([value, 0, 0, 255]) } }; };
        var shader = { isShaderMaterial: true, version: 0, opacity: 1, side: 0, blending: 1, visible: true, vertexShader: 'v', fragmentShader: 'f', uniforms: { names: { value: texture(1) } } };
        var scene = object3d({ isScene: true, background: null, fog: null, children: [object3d({ isMesh: true, geometry: { attributes: {}, drawRange: { start: 0, count: Infinity }, groups: [], index: null }, material: shader })] });
        var cam = object3d({ isPerspectiveCamera: true, fov: 50, aspect: 1, near: 0.1, far: 100, zoom: 1 });
        ({ r: r, shader: shader, scene: scene, cam: cam, loaded: texture(2) });
      `, guest) as { r: { render: (s: unknown, c: unknown) => void }; shader: { uniforms: { names: { value: unknown } } }; scene: unknown; cam: unknown; loaded: unknown };
      r.render(scene, cam);
      // Both pictures are new to the renderer's books at the time, and of the same version.
      shader.uniforms.names.value = loaded;
      r.render(scene, cam);
      expect(frames[1].filter((op) => op[0] === 'tex' || op[0] === 'mu').map((op) => op[0])).toEqual(['tex', 'mu']);
      r.render(scene, cam);
      expect(frames[2].filter((op) => op[0] === 'tex' || op[0] === 'mu')).toEqual([]);
    } finally {
      restore();
    }
  });
});

describe('the children of a model loaded with loadGLTF', () => {
  it('keeps the model’s own meshes when the app adds to it, takes away from it, or orders what it added', () => {
    // The app's list of a group's children was made the group's whole list on the Worker:
    // the meshes of a model the Worker loaded into its group are none of the app's, and an app
    // that added a label (or anything) to a loaded model saw the model vanish.
    const { host, entry, THREE } = hostWithRenderer();
    host.frame(1, [['obj', 7, 'Group', {}], ['obj', 8, 'Group', {}], ['obj', 9, 'Group', {}]], '');
    const holder = entry.objects.get(7) as InstanceType<typeof THREE.Group>;
    // What loadGltfIntoHolder adds when the model has loaded.
    const model = new THREE.Group();
    holder.add(model);
    const label = entry.objects.get(8);
    const marker = entry.objects.get(9);
    host.frame(1, [['ch', 7, [8, 9]]], '');
    expect(holder.children).toEqual([model, label, marker]);
    host.frame(1, [['ch', 7, [9, 8]]], '');
    expect(holder.children).toEqual([model, marker, label]);
    host.frame(1, [['ch', 7, [9]]], '');
    expect(holder.children).toEqual([model, marker]);
    expect((label as { parent: unknown }).parent).toBeNull();
    // A group of the app's own is the app's list exactly, as before.
    host.frame(1, [['ch', 8, [9]]], '');
    expect((label as { children: unknown[] }).children).toEqual([marker]);
  });
});

describe('a geometry or texture the app disposes and goes on drawing', () => {
  it('is sent again as new, so what the app changes after is drawn', () => {
    // three.js lets an app dispose a geometry or a texture and use it again (it is uploaded
    // again): how a DataTexture is given a new size. The Worker let go of it under its id and
    // the next change made a new one under the same id, which the mesh and the material did not
    // draw with: everything the app changed after the first frame was lost.
    const { host, guest, restore } = guestWithHost();
    try {
      const made = vm.runInContext(`
        var r = __softnTryNativeWebGLRenderer({ canvas: { __softnNode: 9, width: 8, height: 8, style: {} } });
        function disposable(o) {
          var listeners = [];
          o.addEventListener = function (type, fn) { if (type === 'dispose') listeners.push(fn); };
          o.dispose = function () { for (var i = 0; i < listeners.length; i++) listeners[i]({ type: 'dispose', target: o }); };
          return o;
        }
        function attr(values) { return { array: new Float32Array(values), itemSize: 3, count: values.length / 3, version: 0 }; }
        var geo = disposable({ attributes: { position: attr([0, 0, 0]) }, drawRange: { start: 0, count: Infinity }, groups: [], index: null });
        var tex = disposable({ isTexture: true, isDataTexture: true, image: { data: new Uint8Array([1, 1, 1, 1]), width: 1, height: 1 }, version: 1, format: 1023, type: 1009,
          colorSpace: '', wrapS: 1001, wrapT: 1001, repeat: { x: 1, y: 1 }, offset: { x: 0, y: 0 }, minFilter: 1006, magFilter: 1006, generateMipmaps: false, flipY: false, anisotropy: 1 });
        var mat = { isMeshBasicMaterial: true, map: tex, color: { r: 1, g: 1, b: 1 }, version: 0, opacity: 1, side: 0, blending: 1, visible: true };
        var mesh = object3d({ isMesh: true, geometry: geo, material: mat });
        var scene = object3d({ isScene: true, background: null, fog: null, children: [mesh] });
        var cam = object3d({ isPerspectiveCamera: true, fov: 50, aspect: 1, near: 0.1, far: 100, zoom: 1 });
        var step = function (n) {
          // Disposed, and given new data (a new size), as three.js has an app do it.
          geo.dispose();
          geo.attributes.position = attr(new Array(3 * (n + 1)).fill(n));
          tex.dispose();
          tex.image = { data: new Uint8Array(4 * (n + 1)).fill(n), width: n + 1, height: 1 };
          tex.version++;
        };
        ({ r: r, mesh: mesh, scene: scene, cam: cam, step: step });
      `, guest) as { r: { render: (s: unknown, c: unknown) => void; _rid: number }; mesh: { _snThreeId: number }; scene: unknown; cam: unknown; step: (n: number) => void };
      const { r, mesh, scene, cam, step } = made;
      const entry = (host as unknown as { renderers: Map<number, { objects: Map<number, { geometry: { attributes: Record<string, { array: Float32Array }> }; material: { map: { image: { data: Uint8Array; width: number } } } }> }> }).renderers.get(Number(r._rid))!;
      r.render(scene, cam);
      for (let n = 1; n <= 3; n++) {
        step(n);
        r.render(scene, cam);
        const drawn = entry.objects.get(Number(mesh._snThreeId))!;
        expect([...drawn.geometry.attributes.position.array]).toEqual(new Array(3 * (n + 1)).fill(n));
        expect([drawn.material.map.image.width, ...drawn.material.map.image.data]).toEqual([n + 1, ...new Array(4 * (n + 1)).fill(n)]);
      }
    } finally {
      restore();
    }
  });
});
