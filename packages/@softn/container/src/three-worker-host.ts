/**
 * Worker-Side Native V8 External Three.js Engine Host (`ThreeWorkerHost`).
 *
 * Lazily loads SoftN's external `/runtime/vendor/three.js` directly in Native V8
 * inside the isolated `container-worker.js` Web Worker (zero host DOM/cookie access),
 * renders onto an OffscreenCanvas using WebGPU or WebGL 2, and transfers
 * finished frames zero-copy via `OffscreenCanvas.transferToImageBitmap()` -> host
 * `ImageBitmapRenderingContext.transferFromImageBitmap()`.
 *
 * Also executes `THREE.Raycaster.intersectObjects()` natively in V8 against the live
 * mirrored scene graph, accelerating high-poly terrain picking by >200x vs the guest VM.
 */

import { safeMipmaps } from './mipmaps';
import { base64ToBytes, bytesToBase64, canvasSide, pictureForUpload } from './worker-gpu-utils';
import type { WebGLExecResolvers, WebGLFramePayload } from './webgl-worker-host';
import { GltfPlayback } from './gltf-playback';
import { StudioModelCache } from './studio-model-cache';
import { programsFirst } from './programs-first';
import { SceneColorPass } from './scene-color';
import { validEnvironment } from './studio-sky';
import { validSky, validSkyLook } from './sky-dome';
import { validLens } from './lens';
import { surfaceMap, surfaceSide, validSurfaceRequest } from './surface-maps';
import { decodeStudioTextures } from './studio-textures';
import type { StudioGPU } from './studio-webgpu';
import { clothPacket } from './webgpu-physics-data';

export interface ThreeFrameResolvers extends WebGLExecResolvers {
  /** Read a bundled file (e.g. `.glb`, `.gltf`, or sibling `.bin`/image) strictly from the sandboxed archive. */
  getArchiveBytes?: (relPath: string, limit?:number) => Uint8Array | null;
  /** Called when an async GLTF load finishes and produces a fresh rendered frame. */
  onAsyncDirty?: () => void;
}

type GltfLoaderModule = {
  GLTFLoader: new (manager?: import('three').LoadingManager) => {
    setMeshoptDecoder?: (decoder: unknown) => unknown;
    register?: (plugin: (parser: unknown) => { name: string }) => unknown;
    parse: (
      data: ArrayBuffer | string,
      path: string,
      onLoad: (gltf: { scene: import('three').Group; animations?: import('three').AnimationClip[] }) => void,
      onError?: (err: unknown) => void
    ) => void;
  };
  MeshoptDecoder?: { ready?: Promise<void> };
};

type ThreeNamespace = typeof import('three');

const MAX_RENDERERS = 8;
const MAX_OBJECTS = 65_536;
const BLOCKED_THREE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_THREE_TEXTURE_SIDE = 4096;
const MAX_THREE_TEXTURE_BYTES = 32 * 1024 * 1024;
const MAX_INSTANCED_MESH_CAP = 1_000_000;
const ALLOWED_SHADER_EXTENSIONS = new Set([
  'clipCullDistance',
  'multiDraw',
  'derivatives',
  'fragDepth',
  'drawBuffers',
  'shaderTextureLOD',
]);
const MAX_RESOURCES = 16_384;
const MAX_UPLOAD_BYTES = 32 * 1024 * 1024;
const MAX_GEO_GROUPS = 256;
const MAX_GLTF_TEMPLATES = 32;
const MAX_UPCOMING_MODELS = 4;
const MAX_UPCOMING_BYTES = 1024 * 1024;

/**
 * Guard against extreme `far / near` ratios (> 10,000:1) on perspective cameras,
 * which cause severe 24-bit linear Z-buffer quantization and visual clipping /
 * Z-fighting between closely layered terrain, roads, contours, and markers.
 */
function safePerspectiveNear(near: number, far: number): number {
  const n = Number.isFinite(near) && near > 0 ? near : 0.1;
  const f = Number.isFinite(far) && far > n ? far : 2000;
  if (f / n > 10_000) {
    return Math.max(n, f / 4000);
  }
  return n;
}

const BLOB_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SHADER_RECOMPILE_KEYS = new Set([
  'transparent', 'side', 'vertexColors', 'flatShading', 'fog', 'alphaTest',
  'wireframe', 'toneMapped', 'blending', 'depthWrite', 'depthTest',
  'polygonOffset', 'dithering', 'lights', 'clipping', 'premultipliedAlpha',
]);

const MAX_THREE_CUMULATIVE_BYTES = 256 * 1024 * 1024;

interface NativeThreeRendererEntry {
  rendererId: number;
  canvasId: number;
  canvas: OffscreenCanvas;
  renderer: import('three').WebGLRenderer;
  gpu?:StudioGPU;
  cloth?:Set<number>;
  fallback?:string;
  asyncDirty?:()=>void;
  antialias?:boolean;
  sceneColor?: SceneColorPass;
  objects: Map<number, import('three').Object3D>;
  geometries: Map<number, import('three').BufferGeometry>;
  materials: Map<number, import('three').Material>;
  textures: Map<number, import('three').Texture>;
  resourceBytes: Map<string, number>;
  /** The keys of `resourceBytes` of each geometry, by its prefix (`geo:<id>:`), made as they are tracked. */
  resourceKeys?: Map<string, Set<string>>;
  allocatedBytes: number;
  dirty: boolean;
  disposed?: boolean;
  /** Draws what has arrived since the last picture, unless the app draws first. */
  redraw?: ReturnType<typeof setTimeout>;
  /** When the last picture left for the page. */
  shownAt?: number;
  /** The app draws again soon after each picture, as a running game does. */
  running?: boolean;
  lastRender?: { sceneId: number; cameraId: number };
}

type MirrorNode = import('three').Object3D;

// Three r170's EventDispatcher stores listeners here. Use the public
// remove/add sequence if an observer can see intermediate parent changes.
function quietHierarchy(node: MirrorNode, proto: MirrorNode) {
  const listeners = (node as MirrorNode & { _listeners?: Record<string, unknown[]> })._listeners;
  return node.add === proto.add && node.remove === proto.remove &&
    node.removeFromParent === proto.removeFromParent && node.dispatchEvent === proto.dispatchEvent &&
    !listeners?.added?.length && !listeners?.removed?.length &&
    !listeners?.childadded?.length && !listeners?.childremoved?.length;
}

function reconcileChildren(THREE: ThreeNamespace, objects: Map<number, MirrorNode>, parent: MirrorNode, ids: number[]) {
  // Never attach the parent or one of its ancestors beneath itself. Check
  // the chain once even when replacing thousands of children in a deep tree.
  const ancestors = new Set<MirrorNode>();
  for (let p: MirrorNode | null = parent; p && !ancestors.has(p); p = p.parent) ancestors.add(p);
  const wanted = new Set<MirrorNode>();
  const proto = THREE.Object3D.prototype;
  let quiet = quietHierarchy(parent, proto);
  let sources: Set<MirrorNode> | undefined;
  for (const id of ids) {
    const child = objects.get(id);
    if (!child || ancestors.has(child) || wanted.has(child)) continue;
    wanted.add(child);
    if (quiet && child.parent !== parent) {
      quiet = quietHierarchy(child, proto);
      if (child.parent) {
        quiet = quiet && quietHierarchy(child.parent, proto);
        (sources ??= new Set()).add(child.parent);
      }
    }
  }

  // Keep worker-owned glTF subtrees, even if imported extras contain a
  // field with the same name as a mirror ID.
  const mirrored = (child: MirrorNode) => objects.get(child.userData?.__snId) === child;
  if (quiet) for (const child of parent.children) {
    if (!wanted.has(child) && mirrored(child) && !quietHierarchy(child, proto)) {
      quiet = false;
      break;
    }
  }
  if (!quiet) {
    for (let i = parent.children.length - 1; i >= 0; i--) {
      const child = parent.children[i];
      if (child && !wanted.has(child) && mirrored(child)) parent.remove(child);
    }
    for (const child of wanted) if (child.parent !== parent) parent.add(child);
    const own = parent.children.filter(child => !wanted.has(child));
    if (parent.children.length !== own.length + wanted.size) return;
    let index = 0;
    for (const child of own) parent.children[index++] = child;
    for (const child of wanted) parent.children[index++] = child;
    return;
  }

  // Object3D.remove searches and splices the sibling array for each child.
  // Compact each source once, then rewrite the target in place, respecting
  // the worker's own child order followed by the requested guest order.
  if (sources) for (const source of sources) {
    let count = 0;
    for (const child of source.children) if (!wanted.has(child)) source.children[count++] = child;
    source.children.length = count;
  }
  let count = 0;
  for (const child of parent.children) {
    if (wanted.has(child)) continue;
    if (mirrored(child)) child.parent = null;
    else parent.children[count++] = child;
  }
  for (const child of wanted) {
    child.parent = parent;
    parent.children[count++] = child;
  }
  parent.children.length = count;
}

function markSharedTemplateTree(root: import('three').Object3D): void {
  root.traverse((node) => {
    const m = node as {
      geometry?: { userData?: Record<string, unknown> };
      material?: unknown | unknown[];
    };
    if (m.geometry && typeof m.geometry === 'object') {
      m.geometry.userData = { ...(m.geometry.userData ?? {}), __softnSharedTemplate: true };
    }
    const markMat = (mat: unknown) => {
      if (!mat || typeof mat !== 'object') return;
      const rec = mat as { userData?: Record<string, unknown> } & Record<string, unknown>;
      rec.userData = { ...(rec.userData ?? {}), __softnSharedTemplate: true };
      for (const val of Object.values(rec)) {
        if (val && typeof val === 'object' && (val as { isTexture?: boolean }).isTexture) {
          const tex = val as { userData?: Record<string, unknown> };
          tex.userData = { ...(tex.userData ?? {}), __softnSharedTemplate: true };
        }
      }
    };
    if (Array.isArray(m.material)) {
      for (const mat of m.material) markMat(mat);
    } else if (m.material) {
      markMat(m.material);
    }
  });
}

function disposeMaterialWithTextures(mat: unknown, forceShared = false): void {
  if (!mat || typeof mat !== 'object') return;
  const matRec = mat as { userData?: Record<string, unknown>; dispose?: () => void } & Record<string, unknown>;
  for (const val of Object.values(matRec)) {
    if (val && typeof val === 'object' && (val as { isTexture?: boolean; dispose?: () => void }).isTexture) {
      const tex = val as { userData?: Record<string, unknown>; dispose?: () => void };
      if (!forceShared && tex.userData?.__softnSharedTemplate) continue;
      try { tex.dispose?.(); } catch { /* ignore */ }
    }
  }
  if (!forceShared && matRec.userData?.__softnSharedTemplate) return;
  try { matRec.dispose?.(); } catch { /* ignore */ }
}

function disposeObjectTree(root: import('three').Object3D, forceShared = false): void {
  root.traverse((node) => {
    if ((node as import('three').SkinnedMesh).isSkinnedMesh) {
      (node as import('three').SkinnedMesh).skeleton?.dispose();
    }
    const m = node as {
      geometry?: { userData?: Record<string, unknown>; dispose?: () => void };
      material?: unknown | unknown[];
    };
    if (m.geometry && (forceShared || !m.geometry.userData?.__softnSharedTemplate)) {
      try { m.geometry.dispose?.(); } catch { /* ignore */ }
    }
    if (Array.isArray(m.material)) {
      for (const mat of m.material) {
        disposeMaterialWithTextures(mat, forceShared);
      }
    } else if (m.material) {
      disposeMaterialWithTextures(m.material, forceShared);
    }
  });
}

// xyz, quaternion, scale and visibility share one mask. Partial transforms
// refer to an existing automatic pose. Consume the payload even for deleted
// IDs so later objects keep their own offsets. Visibility-only runs need no data.
function applyTransformDeltas(entry: NativeThreeRendererEntry, op: number[], f32: Float32Array | null) {
  let off = op[1];
  if (op.length < 3 || op.length > 258 || !Number.isInteger(off) || off < 0) return;
  for (let i = 2; i < op.length; i++) {
    const packed = op[i];
    if (!Number.isSafeInteger(packed) || packed < 16) return;
    const start = off;
    const size = (packed & 1 ? 3 : 0) + (packed & 2 ? 4 : 0) + (packed & 4 ? 3 : 0);
    off += size;
    if (off > (f32?.length ?? 0)) return;
    const obj = entry.objects.get(Math.floor(packed / 16));
    if (!obj || !obj.matrixAutoUpdate) continue;
    if (size && f32) {
      let valid = true;
      for (let j = start; j < off; j++) if (!Number.isFinite(f32[j])) { valid = false; break; }
      if (!valid) continue;
      let p = start;
      if (packed & 1) { obj.position.set(f32[p], f32[p+1], f32[p+2]); p += 3; }
      if (packed & 2) { obj.quaternion.set(f32[p], f32[p+1], f32[p+2], f32[p+3]); p += 4; }
      if (packed & 4) obj.scale.set(f32[p], f32[p+1], f32[p+2]);
    }
    obj.visible = Boolean(packed & 8);
  }
}

// Validate every span in both streams before changing either allocation.
function validInstanceSpans(spans: number[], f32: Float32Array | null, capacity: number) {
  const offset = spans[0];
  if (!f32 || spans.length < 3 || spans.length > 129 || spans.length % 2 !== 1 ||
      !Number.isInteger(offset) || offset < 0) return false;
  let length = 0;
  for (let j = 1; j < spans.length; j += 2) {
    const start = spans[j], count = spans[j+1];
    if (!Number.isInteger(start) || !Number.isInteger(count) ||
        start < 0 || count <= 0 || start + count > capacity) return false;
    length += count;
  }
  return length <= 65536 && offset + length <= f32.length;
}

function applyInstanceSpans(target: import('three').InstancedBufferAttribute, spans: number[], f32: Float32Array) {
  let offset = spans[0];
  for (let j = 1; j < spans.length; j += 2) {
    const end = offset + spans[j+1];
    target.array.set(f32.subarray(offset, end), spans[j]);
    offset = end;
  }
  target.needsUpdate = true;
}

function estimateBase64Bytes(b64: string): number {
  const len = b64.length;
  if (len === 0) return 0;
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((len * 3) / 4) - pad);
}

function decodeTypedArray(typeCode: string, b64: string): Float32Array | Uint16Array | Uint32Array | Int32Array | Int16Array | Int8Array | Uint8Array | Uint8ClampedArray {
  if (Math.ceil((b64.length * 3) / 4) > MAX_UPLOAD_BYTES + 4) {
    throw new RangeError('Three.js buffer upload exceeds size limit');
  }
  const bytes = base64ToBytes(b64);
  if (bytes.byteLength > MAX_UPLOAD_BYTES) {
    throw new RangeError('Three.js buffer upload exceeds size limit');
  }
  const buf =
    bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
      ? bytes.buffer
      : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  switch (typeCode) {
    case 'f32': return new Float32Array(buf);
    case 'u16': return new Uint16Array(buf);
    case 'u32': return new Uint32Array(buf);
    case 'i32': return new Int32Array(buf);
    case 'i16': return new Int16Array(buf);
    case 'i8': return new Int8Array(buf);
    case 'u8c': return new Uint8ClampedArray(buf);
    default: return new Uint8Array(buf);
  }
}

function decodeUniformValue(
  THREE: ThreeNamespace,
  entry: NativeThreeRendererEntry,
  val: unknown,
  existing?: unknown
): unknown {
  if (val === null || val === undefined) return val;
  if (typeof val !== 'object') return val;
  if (Array.isArray(val)) {
    return val.map((item) => decodeUniformValue(THREE, entry, item));
  }
  const rec = val as Record<string, unknown>;
  const tag = rec.$t;
  if (typeof tag !== 'string') return val;
  switch (tag) {
    case 'v2': {
      const v = rec.v as number[];
      if (existing && (existing as import('three').Vector2).isVector2) {
        return (existing as import('three').Vector2).set(v[0] || 0, v[1] || 0);
      }
      return new THREE.Vector2(v[0] || 0, v[1] || 0);
    }
    case 'v3': {
      const v = rec.v as number[];
      if (existing && (existing as import('three').Vector3).isVector3) {
        return (existing as import('three').Vector3).set(v[0] || 0, v[1] || 0, v[2] || 0);
      }
      return new THREE.Vector3(v[0] || 0, v[1] || 0, v[2] || 0);
    }
    case 'v4': {
      const v = rec.v as number[];
      if (existing && (existing as import('three').Vector4).isVector4) {
        return (existing as import('three').Vector4).set(v[0] || 0, v[1] || 0, v[2] || 0, v[3] || 0);
      }
      return new THREE.Vector4(v[0] || 0, v[1] || 0, v[2] || 0, v[3] || 0);
    }
    case 'c': {
      const v = rec.v as number[];
      if (existing && (existing as import('three').Color).isColor) {
        return (existing as import('three').Color).setRGB(v[0] || 0, v[1] || 0, v[2] || 0);
      }
      return new THREE.Color().setRGB(v[0] || 0, v[1] || 0, v[2] || 0);
    }
    case 'm3': {
      const v = rec.v as number[];
      if (existing && (existing as import('three').Matrix3).isMatrix3) {
        return (existing as import('three').Matrix3).fromArray(v);
      }
      return new THREE.Matrix3().fromArray(v);
    }
    case 'm4': {
      const v = rec.v as number[];
      if (existing && (existing as import('three').Matrix4).isMatrix4) {
        return (existing as import('three').Matrix4).fromArray(v);
      }
      return new THREE.Matrix4().fromArray(v);
    }
    case 'tex': {
      const tid = Number(rec.v);
      return tid > 0 ? (entry.textures.get(tid) ?? null) : null;
    }
    case 'ta': {
      return decodeTypedArray(String(rec.tc || 'f32'), String(rec.v || ''));
    }
    default:
      return rec.v;
  }
}

export class ThreeWorkerHost {
  constructor(private readonly loadGPU=()=>import('./studio-webgpu')) {}
  private THREE: ThreeNamespace | null = null;
  private loadPromise: Promise<ThreeNamespace | null> | null = null;
  private runtimeBase = '/runtime/';
  private gltfModulePromise: Promise<GltfLoaderModule | null> | null = null;
  private readonly gltfTemplateCache = new Map<string, Promise<import('three').Object3D | null>>();
  private readonly upcomingModels = new Set<string>();
  private modelCache?: StudioModelCache;
  private readonly playback = new WeakMap<import('three').Object3D, GltfPlayback>();
  private readonly renderers = new Map<number, NativeThreeRendererEntry>();
  private nextRendererId = 1;
  private prepared?:StudioGPU;
  private generation=0;
  private fallback?:string;

  private studioMaps:Uint8Array[]=[];

  async prepareStudioTextures(read:(path:string)=>string|Uint8Array|undefined) {
    const generation=this.generation;
    const maps=await decodeStudioTextures(read,()=>this.generation!==generation);
    if(this.generation===generation)this.studioMaps=maps;
  }

  private async prepare(config:string,scope?:string) {
    if(config.length>256)return;
    // Older games include planar/lens compatibility hints for effects now
    // supported on WebGPU. Only an explicit renderer preference opts out.
    const {api,post}=JSON.parse(config);
    if(api!=='auto')return;
    if(typeof navigator==='undefined' || !navigator.gpu){
      this.fallback='WebGPU unavailable';
      return;
    }
    const version=this.generation;
    let expired=false;
    let timer:ReturnType<typeof setTimeout>|undefined;
    const setup=this.loadGPU().then(mod=>
      mod.prepareStudioGPU(this.runtimeBase+'vendor/three-webgpu.js',post===true,scope)).then(gpu=>{
        if(expired || version!==this.generation)gpu.dispose();
        else this.prepared=gpu;
      });
    try {
      await Promise.race([setup,new Promise<void>(resolve=>{
        timer=setTimeout(()=>{expired=true;this.fallback='WebGPU startup timed out';resolve();},4500);
      })]);
    } catch(error){
      this.fallback=error instanceof Error && error.message==='No WebGPU adapter' ? error.message : 'WebGPU initialization failed';
    } finally {clearTimeout(timer);}
  }

  rendererInfo(id:number) {
    const entry=this.renderers.get(id);
    return entry ? {backend:entry.gpu?'webgpu':'webgl2',fallback:entry.fallback ?? '',visibility:entry.gpu?.visibility,shaderCache:entry.gpu?.shaderCache} : null;
  }

  isLoaded(): boolean {
    return this.THREE !== null;
  }

  hasActiveRenderers(): boolean {
    return this.renderers.size > 0;
  }

  async ensureLoaded(runtimeUrl: string,studioConfig?:string,modelCacheScope?:string): Promise<boolean> {
    if (this.THREE) return true;
    if (typeof OffscreenCanvas !== 'function') return false;
    if (!this.loadPromise) {
      const base = (runtimeUrl || '/runtime/').replace(/\/?$/, '/');
      this.runtimeBase = base;
      if (studioConfig && modelCacheScope) this.modelCache = new StudioModelCache(modelCacheScope);
      const url = `${base}vendor/three.js`;
      this.loadPromise = Promise.all([
        import(/* @vite-ignore */ url) as Promise<ThreeNamespace>,
        studioConfig && this.prepare(studioConfig,modelCacheScope).catch(()=>undefined),
      ]).then(([mod]) => {
          this.THREE = mod;
          return mod;
        })
        .catch(() => {
          this.loadPromise = null;
          return null;
        });
    }
    const loaded = await this.loadPromise;
    return loaded !== null;
  }

  private ensureGltfLoader(): Promise<GltfLoaderModule | null> {
    if (!this.gltfModulePromise) {
      const url = `${this.runtimeBase}vendor/gltf-loader.js`;
      this.gltfModulePromise = (import(/* @vite-ignore */ url) as Promise<GltfLoaderModule>)
        .then(async (mod) => {
          if (mod?.MeshoptDecoder?.ready) {
            await mod.MeshoptDecoder.ready.catch(() => undefined);
          }
          return mod;
        })
        .catch(() => {
          this.gltfModulePromise = null;
          return null;
        });
    }
    return this.gltfModulePromise;
  }

  // A hint shares the eventual load promise, but creates no holder, skeleton
  // or draw request. Never evict a required template on a prediction.
  private gltfTemplate(
    THREE: ThreeNamespace,
    cleanSrc: string,
    resolvers?: ThreeFrameResolvers,
    speculative = false
  ) {
    if (!resolvers?.getArchiveBytes) return;
    if (!speculative) this.upcomingModels.delete(cleanSrc);
    let templatePromise = this.gltfTemplateCache.get(cleanSrc);
    if (!templatePromise) {
      if (speculative && (this.upcomingModels.size >= MAX_UPCOMING_MODELS ||
          this.gltfTemplateCache.size >= MAX_GLTF_TEMPLATES)) return;
      const bytes = speculative ? resolvers.getArchiveBytes(cleanSrc, MAX_UPCOMING_BYTES) : resolvers.getArchiveBytes(cleanSrc);
      if (!bytes?.byteLength || (speculative && bytes.byteLength > MAX_UPCOMING_BYTES)) return;
      const copy = bytes.slice();
      const baseDir = cleanSrc.includes('/') ? cleanSrc.slice(0, cleanSrc.lastIndexOf('/') + 1) : '';
      const isGlb = copy.byteLength >= 4 && copy[0] === 0x67 && copy[1] === 0x6c && copy[2] === 0x54 && copy[3] === 0x46;

      templatePromise = this.ensureGltfLoader().then(async (mod) => {
        if (!mod?.GLTFLoader) return null;
        const manager = new THREE.LoadingManager();
        const ownBlobs = `blob:${globalThis.origin}/`;
        manager.setURLModifier((url) => {
          // A picture inside a .glb: the loader's own address for it (one the model names is taken out below).
          if (/^data:/i.test(url) || (url.startsWith(ownBlobs) && BLOB_UUID_RE.test(url.slice(ownBlobs.length)))) return url;
          const rel = url.replace(/^\.\/+/, '').replace(/^\/+/, '');
          const sideBytes = resolvers.getArchiveBytes?.(rel) ?? resolvers.getArchiveBytes?.(`${baseDir}${rel}`);
          if (sideBytes && sideBytes.byteLength > 0) {
            const ext = rel.slice(rel.lastIndexOf('.') + 1).toLowerCase();
            const mime =
              ext === 'png' ? 'image/png'
                : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg'
                : ext === 'webp' ? 'image/webp'
                : 'application/octet-stream';
            return `data:${mime};base64,${bytesToBase64(sideBytes)}`;
          }
          return 'data:,';
        });
        const loader = new mod.GLTFLoader(manager);
        loader.register?.((parser) => {
          const json = (parser as { json?: { buffers?: unknown; images?: unknown } }).json;
          for (const list of [json?.buffers, json?.images]) {
            if (!Array.isArray(list)) continue;
            for (const item of list as Array<{ uri?: unknown } | null>) {
              if (item && typeof item.uri === 'string' && /^\s*blob:/i.test(item.uri)) item.uri = 'data:application/octet-stream;base64,';
            }
          }
          return { name: 'softn-uri-guard' };
        });
        if (mod.MeshoptDecoder && typeof loader.setMeshoptDecoder === 'function') {
          loader.setMeshoptDecoder(mod.MeshoptDecoder);
        }
        const parse = (payload:string | ArrayBuffer) => new Promise<import('three').Object3D | null>((resolve) => {
          try {
            loader.parse(
              payload,
              baseDir,
              (gltf) => {
                const scene = gltf?.scene ?? null;
                if (scene) {
                  scene.animations = gltf.animations ?? [];
                  markSharedTemplateTree(scene);
                }
                resolve(scene);
              },
              () => resolve(null)
            );
          } catch {
            resolve(null);
          }
        });
        if (!isGlb && this.modelCache && /^models\/[\w-]{1,80}\.gltf$/.test(cleanSrc))
          return this.modelCache.load(copy, parse);
        return parse(isGlb ? copy.buffer : new TextDecoder().decode(copy));
      });
      if (this.gltfTemplateCache.size >= MAX_GLTF_TEMPLATES) {
        const oldestKey = this.upcomingModels.values().next().value ?? this.gltfTemplateCache.keys().next().value;
        if (oldestKey !== undefined) {
          this.upcomingModels.delete(oldestKey);
          const evicted = this.gltfTemplateCache.get(oldestKey);
          this.gltfTemplateCache.delete(oldestKey);
          void evicted?.then((tpl) => { if (tpl) disposeObjectTree(tpl, true); }).catch(() => undefined);
        }
      }
      this.gltfTemplateCache.set(cleanSrc, templatePromise);
      if (speculative) {
        this.upcomingModels.add(cleanSrc);
        const forget = () => {
          if (this.gltfTemplateCache.get(cleanSrc) !== templatePromise) return;
          this.gltfTemplateCache.delete(cleanSrc);
          this.upcomingModels.delete(cleanSrc);
        };
        void templatePromise.then(template => { if (!template) forget(); }, forget);
      }
    }
    return templatePromise;
  }

  private loadGltfIntoHolder(
    THREE: ThreeNamespace,
    entry: NativeThreeRendererEntry,
    holder: import('three').Group,
    rawSrc: string,
    resolvers?: ThreeFrameResolvers
  ): void {
    const cleanSrc = rawSrc.replace(/^\.\/+/, '').replace(/^\/+/, '');
    if (!cleanSrc) return;
    const templatePromise = this.gltfTemplate(THREE, cleanSrc, resolvers);
    if (!templatePromise) return;
    const playback = new GltfPlayback();
    this.playback.set(holder, playback);
    void templatePromise.then((template) => {
      if (!template || entry.disposed || entry.objects.get(holder.userData.__snId) !== holder) return;
      try {
        const instance = playback.instantiate(THREE, template);
        instance.traverse(child => {
          if ((child as import('three').Mesh).isMesh) {
            child.castShadow ||= holder.castShadow;
            child.receiveShadow ||= holder.receiveShadow;
          }
        });
        holder.add(instance);
        this.drawSoon(entry, resolvers);
      } catch {
        // ignore clone/render errors on disposed entries
      }
    });
  }

  /**
   * Shows models that arrived after the last picture. One picture does for all that come together, and none
   * is needed where the app's next one has them anyway. Each model of a new level drew the whole scene again
   * before the app's own frame could begin: with slow graphics that frame ran out of time, and the app was stopped.
   */
  private drawSoon(entry: NativeThreeRendererEntry, resolvers?: ThreeFrameResolvers): void {
    if (!entry.lastRender || entry.redraw !== undefined) return;
    entry.redraw = setTimeout(() => {
      entry.redraw = undefined;
      if (entry.disposed || !entry.lastRender) return;
      const scene = entry.objects.get(entry.lastRender.sceneId) as import('three').Scene | undefined;
      const camera = entry.objects.get(entry.lastRender.cameraId) as import('three').Camera | undefined;
      if (!scene || !camera) return;
      try {
        this.draw(entry, scene, camera);
        entry.dirty = true;
        resolvers?.onAsyncDirty?.();
      } catch {
        // The app's next frame draws it.
      }
    }, entry.running ? 1000 : 30);
  }

  init(
    canvasId: number,
    width: number,
    height: number,
    opts?: Record<string, unknown>
  ): Record<string, unknown> | null {
    const THREE = this.THREE;
    if (!THREE || typeof OffscreenCanvas !== 'function') return null;
    if (this.renderers.size >= MAX_RENDERERS) return null;

    const w = Math.max(1, Math.min(4096, canvasSide(width) || 300));
    const h = Math.max(1, Math.min(4096, canvasSide(height) || 150));

    let canvas: OffscreenCanvas;
    let renderer: import('three').WebGLRenderer;
    const gpu=this.prepared?.healthy ? this.prepared : undefined;
    if(!gpu && this.prepared)this.prepared.dispose();
    this.prepared=undefined;
    try {
      canvas = gpu?.canvas ?? new OffscreenCanvas(w, h);
      // Defensive stub for any Three.js path that inspects canvas.style
      if (!('style' in canvas)) {
        Object.defineProperty(canvas, 'style', { value: {}, writable: true, configurable: true });
      }
      renderer = gpu?.controls ?? new THREE.WebGLRenderer({
        canvas: canvas as unknown as HTMLCanvasElement,
        antialias: opts?.antialias !== undefined ? Boolean(opts.antialias) : true,
        alpha: opts?.alpha !== undefined ? Boolean(opts.alpha) : false,
        depth: opts?.depth !== undefined ? Boolean(opts.depth) : true,
        stencil: opts?.stencil !== undefined ? Boolean(opts.stencil) : false,
        premultipliedAlpha: opts?.premultipliedAlpha !== undefined ? Boolean(opts.premultipliedAlpha) : true,
        preserveDrawingBuffer: opts?.preserveDrawingBuffer !== undefined ? Boolean(opts.preserveDrawingBuffer) : false,
        powerPreference:
          opts?.powerPreference === 'high-performance' || opts?.powerPreference === 'low-power'
            ? opts.powerPreference
            : 'default',
      });
      if(!gpu) {
        safeMipmaps(renderer.getContext());
        programsFirst(renderer);
      }
      renderer.setSize(w, h, false);
    } catch {
      if(gpu){
        gpu.dispose();
        this.fallback='WebGPU resize failed';
        return this.init(canvasId,width,height,opts);
      }
      return null;
    }

    const rendererId = this.nextRendererId++;
    const entry: NativeThreeRendererEntry = {
      rendererId,
      canvasId: Number.isInteger(canvasId) && canvasId > 0 ? canvasId : 0,
      canvas,
      renderer,
      gpu,
      fallback:gpu?undefined:this.fallback,
      antialias:opts?.antialias!==false,
      objects: new Map(),
      geometries: new Map(),
      materials: new Map(),
      textures: new Map(),
      resourceBytes: new Map(),
      allocatedBytes: 0,
      dirty: false,
    };
    this.renderers.set(rendererId, entry);

    if(gpu) {
      gpu.onFailure=reason=>this.recover(entry,reason);
      return {rendererId,packedUpdates:true,backend:'webgpu',software:gpu.software,isWebGL2:false,maxTextureSize:4096,precision:'highp'};
    }
    const gl = renderer.getContext();
    return {
      rendererId,
      packedUpdates:true,backend:'webgl2',fallback:entry.fallback,
      isWebGL2: renderer.capabilities.isWebGL2,
      maxTextureSize: renderer.capabilities.maxTextureSize,
      maxAnisotropy: renderer.capabilities.getMaxAnisotropy(),
      maxVertexUniforms: renderer.capabilities.maxVertexUniforms,
      precision: renderer.capabilities.precision,
      contextAttributes: gl.getContextAttributes?.() ?? {},
    };
  }

  frame(
    rendererId: number,
    ops: unknown[],
    f32B64: string,
    resolvers?: ThreeFrameResolvers
  ): boolean {
    const THREE = this.THREE;
    const entry = this.renderers.get(rendererId);
    if (!THREE || !entry) return false;
    if(entry.gpu)entry.asyncDirty=resolvers?.onAsyncDirty;

    let f32: Float32Array | null = null;
    if (f32B64 && f32B64.length > 0 && Math.ceil((f32B64.length * 3) / 4) <= MAX_UPLOAD_BYTES) {
      try {
        const bytes = base64ToBytes(f32B64);
        if (bytes.byteLength <= MAX_UPLOAD_BYTES) {
          f32 = new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4));
        }
      } catch {
        f32 = null;
      }
    }

    let drawFailed = false;
    for (let i = 0; i < ops.length; i++) {
      const op = ops[i];
      if (!Array.isArray(op) || op.length === 0) continue;
      const code = op[0];
      try {
        switch (code) {
          case 'cid': {
            const cid = Number(op[1]);
            if (Number.isInteger(cid) && cid > 0) entry.canvasId = cid;
            break;
          }
          case 'rs': {
            const dpr = Math.max(0.5, Math.min(2, Number(op[3]) || 1));
            const maxCssSide = Math.floor(4096 / dpr);
            const w = Math.max(1, Math.min(maxCssSide, canvasSide(Number(op[1])) || 1));
            const h = Math.max(1, Math.min(maxCssSide, canvasSide(Number(op[2])) || 1));
            // A pending draw from before this resize no longer exists.
            entry.dirty = false;
            entry.renderer.setPixelRatio(dpr);
            entry.renderer.setSize(w, h, false);
            break;
          }
          case 'rc': {
            const cfg = (op[1] ?? {}) as Record<string, unknown>;
            if (typeof cfg.toneMapping === 'number') {
              entry.renderer.toneMapping = cfg.toneMapping as import('three').ToneMapping;
            }
            if (typeof cfg.toneMappingExposure === 'number') {
              entry.renderer.toneMappingExposure = cfg.toneMappingExposure;
            }
            if (typeof cfg.outputColorSpace === 'string') {
              entry.renderer.outputColorSpace = cfg.outputColorSpace as import('three').ColorSpace;
            }
            if (typeof cfg.shadowMapEnabled === 'boolean') {
              entry.renderer.shadowMap.enabled = cfg.shadowMapEnabled;
            }
            if (typeof cfg.shadowMapType === 'number') {
              entry.renderer.shadowMap.type = cfg.shadowMapType as import('three').ShadowMapType;
            }
            if (typeof cfg.autoClear === 'boolean') {
              entry.renderer.autoClear = cfg.autoClear;
            }
            if (typeof cfg.clearColor === 'number') {
              entry.renderer.setClearColor(cfg.clearColor, typeof cfg.clearAlpha === 'number' ? cfg.clearAlpha : 1);
            }
            break;
          }
          case 'tex': {
            this.applyTextureOp(THREE, entry, Number(op[1]), (op[2] ?? {}) as Record<string, unknown>, resolvers);
            break;
          }
          case 'cloth': {
            if(!entry.gpu)break;
            const id=Number(op[1]), object=entry.objects.get(id) as import('three').Mesh|undefined;
            if(!object?.isMesh || (object as import('three').InstancedMesh).isInstancedMesh)break;
            const packet=clothPacket(op[2],op[3],object.userData.softnCloth);
            const key='cloth-config:'+id;
            if(!packet) {
              delete object.userData.softnCloth;
              entry.cloth?.delete(id);
              this.releaseResourceBytes(entry,key);
              break;
            }
            const {points,links,triangles,slots}=packet.topology, f=packet.frame;
            const bytes=1024+8*(points.length+links.length+triangles.length+slots.length+
              f.params.length+f.solids.length+f.pins.length+f.kicks.length);
            if(!this.trackResourceBytes(entry,key,bytes))this.switchToGL(entry,'Cloth memory limit');
            else {
              (entry.cloth??=new Set()).add(id);
              object.userData.softnCloth=packet;
            }
            break;
          }
          case 'geo': {
            this.applyGeometryOp(THREE, entry, Number(op[1]), (op[2] ?? {}) as Record<string, unknown>);
            break;
          }
          case 'stageGeo': {
            const geometry=entry.geometries.get(Number(op[1]));
            if (entry.gpu && geometry) entry.gpu.stageGeometry(geometry);
            break;
          }
          case 'mat': {
            this.applyMaterialOp(THREE, entry, Number(op[1]), (op[2] ?? {}) as Record<string, unknown>);
            break;
          }
          case 'mu': {
            const mat = entry.materials.get(Number(op[1])) as import('three').ShaderMaterial | undefined;
            const uMap = op[2] as Record<string, unknown> | undefined;
            if (mat && mat.uniforms && uMap && typeof uMap === 'object') {
              for (const [uk, uv] of Object.entries(uMap)) {
                if (BLOCKED_THREE_KEYS.has(uk)) continue;
                if (!Object.prototype.hasOwnProperty.call(mat.uniforms, uk) || !mat.uniforms[uk]) {
                  mat.uniforms[uk] = { value: decodeUniformValue(THREE, entry, uv) };
                } else {
                  mat.uniforms[uk].value = decodeUniformValue(THREE, entry, uv, mat.uniforms[uk].value);
                }
              }
            }
            break;
          }
          case 'preload': {
            if (typeof op[1] === 'string' && /^[\w-]{1,80}$/.test(op[1]))
              this.gltfTemplate(THREE, 'models/' + op[1] + '.gltf', resolvers, true);
            break;
          }
          case 'obj': {
            this.applyObjectOp(THREE, entry, Number(op[1]), String(op[2]), (op[3] ?? {}) as Record<string, unknown>, resolvers);
            break;
          }
          case 'gp':
          case 'gd': {
            const holder=entry.objects.get(Number(op[1]));
            const player=holder && this.playback.get(holder);
            if(op[0]==='gd')player?.setDetail(op[2]);
            else player?.patch(op[2],op[3]);
            break;
          }
          case 'ga': {
            const holder = entry.objects.get(Number(op[1]));
            if (holder) this.playback.get(holder)?.sample(op[2], op[3], op[4]);
            break;
          }
          case 'skyLook': {
            const sc = entry.objects.get(Number(op[1])) as import('three').Scene | undefined;
            if (sc?.isScene && validSkyLook(op[2])) sc.userData.softnSky=op[2];
            break;
          }
          case 'scene': {
            const sc = entry.objects.get(Number(op[1])) as import('three').Scene | undefined;
            const spec = (op[2] ?? {}) as Record<string, unknown>;
            if (sc && sc.isScene) {
              sc.userData.softnFast=spec.fast===true;
              sc.userData.softnPrepare=spec.prepare===true;
              sc.userData.softnGPUCulling=spec.gpuCulling===true;
              if (typeof spec.ao === 'number' && Number.isFinite(spec.ao)) sc.userData.softnOcclusion=Math.min(2,Math.max(0,spec.ao));
              if (Number.isInteger(spec.mirrors)) sc.userData.softnReflectionPlanes=spec.mirrors;
              if ('sky' in spec) {
                let sky=spec.sky as Record<string,unknown> | null;
                if (sky?.preset==='custom' && sky.rgbe==='') {
                  const bytes=resolvers?.getArchiveBytes?.('environment.rgbe');
                  if (bytes?.byteLength===699052) sky={...sky,rgbe:new TextDecoder().decode(bytes)};
                }
                // A sky from a newer SDK must not take the lighting with it.
                if (sky?.sky!==undefined && !validSky(sky.sky)) sky={...sky,sky:undefined};
                sc.userData.softnEnvironment=validEnvironment(sky) ? sky : undefined;
              }
              sc.userData.softnLens=validLens(spec.lens) ? spec.lens : undefined;
              if (sc.userData.softnEnvironment || sc.userData.softnOcclusion || sc.userData.softnLens) this.ensureScenePass(THREE,entry);
              if (typeof spec.bloom === 'number' && Number.isFinite(spec.bloom)) {
                sc.userData.softnBloom = Math.min(2,Math.max(0,spec.bloom));
                if (sc.userData.softnBloom > 0) this.ensureScenePass(THREE,entry);
              }
              if ('bg' in spec) {
                const bg = spec.bg as Record<string, unknown> | null;
                if (!bg) sc.background = null;
                else if (bg.t === 'c' && Array.isArray(bg.v)) {
                  const v = bg.v as number[];
                  const color = sc.background instanceof THREE.Color ? sc.background : new THREE.Color();
                  sc.background = color.setRGB(v[0] || 0, v[1] || 0, v[2] || 0);
                } else if (bg.t === 'tex') {
                  sc.background = entry.textures.get(Number(bg.v)) ?? null;
                }
              }
              if ('fog' in spec) {
                const f = spec.fog as Record<string, unknown> | null;
                if (!f) sc.fog = null;
                else if (f.t === 'exp2' || f.t === 'linear') {
                  // WebGPU keys its fog node by object identity. Keep weather tweens
                  // on the uniform update path unless the fog model actually changes.
                  if (f.t === 'exp2') {
                    if (!(sc.fog instanceof THREE.FogExp2)) sc.fog = new THREE.FogExp2(0);
                    sc.fog.density = typeof f.d === 'number' && Number.isFinite(f.d) ? f.d : 0.00025;
                  } else {
                    if (!(sc.fog instanceof THREE.Fog)) sc.fog = new THREE.Fog(0);
                    sc.fog.near = typeof f.near === 'number' && Number.isFinite(f.near) ? f.near : 1;
                    sc.fog.far = typeof f.far === 'number' && Number.isFinite(f.far) ? f.far : 1000;
                  }
                  const c = Array.isArray(f.c) ? f.c : [0, 0, 0];
                  sc.fog.color.setRGB(c[0], c[1], c[2]);
                }
              }
            }
            break;
          }
          case 'ch': {
            const parent = entry.objects.get(Number(op[1]));
            const childIds = op[2] as number[];
            if (parent && Array.isArray(childIds)) reconcileChildren(THREE, entry.objects, parent, childIds);
            break;
          }
          case 'xd':
            applyTransformDeltas(entry, op, f32);
            break;
          case 'xf': {
            const obj = entry.objects.get(Number(op[1]));
            if (!obj || !f32) break;
            const mode = Number(op[2]);
            const off = Number(op[3]);
            obj.visible = Boolean(op[4]);
            if (mode === 0 && off + 10 <= f32.length) {
              let ok = true;
              for (let k = 0; k < 10; k++) {
                if (!Number.isFinite(f32[off + k])) { ok = false; break; }
              }
              if (ok) {
                obj.matrixAutoUpdate = true;
                obj.position.set(f32[off], f32[off + 1], f32[off + 2]);
                obj.quaternion.set(f32[off + 3], f32[off + 4], f32[off + 5], f32[off + 6]);
                obj.scale.set(f32[off + 7], f32[off + 8], f32[off + 9]);
              }
            } else if (mode === 1 && off + 16 <= f32.length) {
              let ok = true;
              for (let k = 0; k < 16; k++) {
                if (!Number.isFinite(f32[off + k])) { ok = false; break; }
              }
              if (ok) {
                obj.matrixAutoUpdate = false;
                obj.matrix.fromArray(f32, off);
                obj.matrixWorldNeedsUpdate = true;
              }
            }
            break;
          }
          case 'cam': {
            const cam = entry.objects.get(Number(op[1]));
            const spec = (op[2] ?? {}) as Record<string, unknown>;
            if (cam && (cam as import('three').PerspectiveCamera).isPerspectiveCamera) {
              const p = cam as import('three').PerspectiveCamera;
              if (typeof spec.fov === 'number' && Number.isFinite(spec.fov)) p.fov = spec.fov;
              if (typeof spec.aspect === 'number' && Number.isFinite(spec.aspect) && spec.aspect > 0) p.aspect = spec.aspect;
              const rawNear = typeof spec.near === 'number' && Number.isFinite(spec.near) ? spec.near : p.near;
              const rawFar = typeof spec.far === 'number' && Number.isFinite(spec.far) ? spec.far : p.far;
              p.far = rawFar;
              p.near = safePerspectiveNear(rawNear, rawFar);
              if (typeof spec.zoom === 'number' && Number.isFinite(spec.zoom)) p.zoom = spec.zoom;
              p.updateProjectionMatrix();
            } else if (cam && (cam as import('three').OrthographicCamera).isOrthographicCamera) {
              const o = cam as import('three').OrthographicCamera;
              if (typeof spec.left === 'number' && Number.isFinite(spec.left)) o.left = spec.left;
              if (typeof spec.right === 'number' && Number.isFinite(spec.right)) o.right = spec.right;
              if (typeof spec.top === 'number' && Number.isFinite(spec.top)) o.top = spec.top;
              if (typeof spec.bottom === 'number' && Number.isFinite(spec.bottom)) o.bottom = spec.bottom;
              if (typeof spec.near === 'number' && Number.isFinite(spec.near)) o.near = spec.near;
              if (typeof spec.far === 'number' && Number.isFinite(spec.far)) o.far = spec.far;
              if (typeof spec.zoom === 'number' && Number.isFinite(spec.zoom)) o.zoom = spec.zoom;
              o.updateProjectionMatrix();
            }
            break;
          }
          case 'lod': {
            const inst = entry.objects.get(Number(op[1])) as import('three').InstancedMesh | undefined;
            if (!inst?.isInstancedMesh) break;
            const [, , owner, bias, ids] = op;
            // A compute invocation must have exclusive access to its history slot.
            delete inst.userData.softnLOD;
            if (!Number.isSafeInteger(owner) || owner <= 0 || !Number.isFinite(bias) || bias <= 0 ||
                !Array.isArray(ids) || ids.length !== inst.count || ids.length > 64 ||
                ids.some(id => !Number.isInteger(id) || id < 0 || id >= 64) || new Set(ids).size !== ids.length) break;
            const slots = new Uint32Array(16);
            for (let i = 0; i < ids.length; i++) slots[i >> 2] |= ids[i] << ((i & 3) * 8);
            inst.userData.softnLOD = { owner, bias, slots, count: ids.length };
            break;
          }
          case 'im': {
            const id = Number(op[1]);
            const inst = entry.objects.get(id) as import('three').InstancedMesh | undefined;
            if (!inst || !inst.isInstancedMesh) break;
            const previousCount = inst.count;
            if (Array.isArray(op[4]) && (!inst.instanceColor ||
                !validInstanceSpans(op[4], f32, inst.instanceColor.array.length))) break;
            if (Array.isArray(op[3])) {
              if (!validInstanceSpans(op[3], f32, inst.instanceMatrix.array.length)) break;
              applyInstanceSpans(inst.instanceMatrix, op[3], f32!);
            } else if (typeof op[3] === 'string' && op[3].length > 0) {
              const estBytes = estimateBase64Bytes(op[3]);
              if (estBytes > MAX_UPLOAD_BYTES || !this.trackResourceBytes(entry, `im-mat:${id}`, estBytes)) break;
              const arr = decodeTypedArray('f32', op[3]) as Float32Array;
              if (!this.trackResourceBytes(entry, `im-mat:${id}`, arr.byteLength)) break;
              if (inst.instanceMatrix.array.length !== arr.length) {
                inst.instanceMatrix = new THREE.InstancedBufferAttribute(arr, 16);
              } else {
                (inst.instanceMatrix.array as Float32Array).set(arr);
                inst.instanceMatrix.needsUpdate = true;
              }
            }
            if (typeof op[2] === 'number' && Number.isFinite(op[2])) {
              const maxAllowed = Math.min(MAX_INSTANCED_MESH_CAP, inst.instanceMatrix.count);
              inst.count = Math.max(0, Math.min(maxAllowed, Math.floor(op[2])));
            }
            if (previousCount !== inst.count || op[3] || op[5] === true) {
              inst.boundingBox = null;
              // The WebGPU main view can test the instances directly. Three
              // rebuilds a null aggregate on demand for raycasts, secondary
              // views and batches that still need CPU frustum culling.
              if (entry.gpu && inst.instanceMatrix.count >= 4) {
                inst.boundingSphere = null;
              } else {
                try { inst.computeBoundingSphere(); }
                catch { /* ignore degenerate instance matrices */ }
              }
            }
            const hadColor = Boolean(inst.instanceColor);
            if (Array.isArray(op[4])) {
              applyInstanceSpans(inst.instanceColor!, op[4], f32!);
            } else if (op[4] === null && hadColor) {
              // Release the old GPU bindings while the attribute is attached.
              inst.dispose();
              inst.instanceColor = null;
              this.releaseResourceBytes(entry, `im-col:${id}`);
            } else if (typeof op[4] === 'string' && op[4].length > 0) {
              const estBytes = estimateBase64Bytes(op[4]);
              if (estBytes > MAX_UPLOAD_BYTES || !this.trackResourceBytes(entry, `im-col:${id}`, estBytes)) break;
              const colArr = decodeTypedArray('f32', op[4]) as Float32Array;
              if (!this.trackResourceBytes(entry, `im-col:${id}`, colArr.byteLength)) break;
              if (!inst.instanceColor || inst.instanceColor.array.length !== colArr.length) {
                inst.instanceColor = new THREE.InstancedBufferAttribute(colArr, 3);
              } else {
                (inst.instanceColor.array as Float32Array).set(colArr);
                inst.instanceColor.needsUpdate = true;
              }
            }
            if (hadColor !== Boolean(inst.instanceColor) && inst.material) {
              if (Array.isArray(inst.material)) {
                for (const m of inst.material) m.needsUpdate = true;
              } else {
                inst.material.needsUpdate = true;
              }
            }
            break;
          }
          case 'del': {
            const kind = String(op[1]);
            const id = Number(op[2]);
            if (kind === 'geo') {
              entry.geometries.get(id)?.dispose();
              entry.geometries.delete(id);
              this.releaseResourceBytesPrefix(entry, `geo:${id}:`);
            } else if (kind === 'mat') {
              entry.materials.get(id)?.dispose();
              entry.materials.delete(id);
            } else if (kind === 'tex') {
              entry.textures.get(id)?.dispose();
              entry.textures.delete(id);
              this.releaseResourceBytes(entry, `tex:${id}`);
            } else if (kind === 'obj') {
              const o = entry.objects.get(id);
              o?.parent?.remove(o);
              (o as import('three').Light | undefined)?.shadow?.dispose();
              if ((o as import('three').InstancedMesh | undefined)?.isInstancedMesh) (o as import('three').InstancedMesh).dispose();
              if (o && (o.userData as Record<string, unknown> | undefined)?.__softnGltf) {
                disposeObjectTree(o);
              }
              entry.objects.delete(id);
              this.releaseResourceBytes(entry, `im-mat:${id}`);
              this.releaseResourceBytes(entry, `im-col:${id}`);
              this.releaseResourceBytes(entry,'cloth-config:'+id);
              entry.cloth?.delete(id);
            }
            break;
          }
          case 'render': {
            const scId = Number(op[1]);
            const camId = Number(op[2]);
            const sc = entry.objects.get(scId) as import('three').Scene | undefined;
            const cam = entry.objects.get(camId) as import('three').Camera | undefined;
            if (sc && cam) {
              entry.lastRender = { sceneId: scId, cameraId: camId };
              clearTimeout(entry.redraw);
              entry.redraw = undefined;
              entry.running = entry.shownAt !== undefined && performance.now() - entry.shownAt < 250;
              const offset=op[3], length=op[4];
              const walls=entry.gpu && f32 && Number.isInteger(offset) && offset>=0 &&
                Number.isInteger(length) && length>=40 && length<=436 && offset+length<=f32.length
                ? f32.subarray(offset,offset+length) : undefined;
              // Three silently skips rendering on a lost WebGL context. Do not
              // mark an empty surface as presented or let the guest reuse it.
              entry.dirty = false;
              if (!entry.gpu && entry.renderer.getContext().isContextLost?.()) {
                drawFailed = true;
                break;
              }
              this.draw(entry, sc, cam, walls);
              entry.dirty = true;
            }
            break;
          }
        }
      } catch {
        // Isolate malformed scene ops. Retry a failed render on the next
        // script frame even for a static scene with no more changes.
        if (code === 'render') drawFailed = true;
      }
    }
    return !drawFailed;
  }

  private ensureScenePass(THREE: ThreeNamespace, entry: NativeThreeRendererEntry) {
    entry.sceneColor ??= new SceneColorPass(THREE,
      bytes => this.trackResourceBytes(entry,'scene-color',bytes),
      bytes => this.trackResourceBytes(entry,'bloom',bytes),
      bytes => this.trackResourceBytes(entry,'water-mirror',bytes),
      bytes => this.trackResourceBytes(entry,'studio-sky',bytes));
  }

  private draw(entry: NativeThreeRendererEntry, scene: import('three').Scene, camera: import('three').Camera, walls?:Float32Array) {
    if(entry.gpu) {
      let reason:string|undefined;
      try {
        scene.userData.softnHasCloth=!!entry.cloth?.size;
        reason=entry.gpu.render(scene,camera,(key,bytes)=>this.trackResourceBytes(entry,key,bytes),walls);
        if(!reason)return;
      } catch(error) {
        console.warn('SoftN WebGPU draw failed',error);
        reason='WebGPU drawing failed';
      }
      this.switchToGL(entry,reason);
    }
    if (entry.sceneColor) entry.sceneColor.render(entry.renderer, scene, camera);
    else entry.renderer.render(scene, camera);
  }

  /** A canvas cannot change its context type. Replace only the worker surface.
   * The mirrored scene, live actors, decoded assets and input remain intact. */
  private switchToGL(entry:NativeThreeRendererEntry,reason:string) {
    const gpu=entry.gpu,three=this.THREE;
    if(!gpu || !three)return;
    const old=entry.renderer, size=old.getSize(new three.Vector2());
    const canvas=new OffscreenCanvas(entry.canvas.width,entry.canvas.height);
    const next=new three.WebGLRenderer({canvas:canvas as unknown as HTMLCanvasElement,alpha:true,antialias:entry.antialias});
    safeMipmaps(next.getContext());
    programsFirst(next);
    next.setPixelRatio(old.getPixelRatio());
    next.setSize(size.x,size.y,false);
    next.setClearColor(old.getClearColor(new three.Color()),old.getClearAlpha());
    next.outputColorSpace=old.outputColorSpace;
    next.toneMapping=old.toneMapping;
    next.toneMappingExposure=old.toneMappingExposure;
    next.autoClear=old.autoClear;
    next.shadowMap.enabled=old.shadowMap.enabled;
    next.shadowMap.type=old.shadowMap.type;
    entry.renderer=next;
    entry.canvas=canvas;
    entry.gpu=undefined;
    entry.cloth?.clear();
    entry.fallback=reason;
    for(const obj of entry.objects.values()) {
      if(obj.userData.softnCloth) {
        delete obj.userData.softnCloth;
        this.releaseResourceBytes(entry,'cloth-config:'+obj.userData.__snId);
      }
      const camera=obj as import('three').PerspectiveCamera;
      if(camera.isCamera) {
        camera.coordinateSystem=three.WebGLCoordinateSystem;
        camera.updateProjectionMatrix?.();
      }
      const light=obj as import('three').DirectionalLight;
      if(light.shadow) {
        light.shadow.dispose();
        light.shadow.map=null;
        light.shadow.camera.coordinateSystem=three.WebGLCoordinateSystem;
        light.shadow.camera.updateProjectionMatrix();
      }
    }
    try {gpu.dispose();}catch{/* Lost device. */}
    this.releaseResourceBytes(entry,'gpu-post');
    this.releaseResourceBytes(entry,'studio-sky');
  }

  private recover(entry:NativeThreeRendererEntry,reason:string) {
    if(!entry.gpu || entry.disposed)return;
    try {
      this.switchToGL(entry,reason);
      if(!entry.lastRender)return;
      const scene=entry.objects.get(entry.lastRender.sceneId) as import('three').Scene | undefined;
      const cam=entry.objects.get(entry.lastRender.cameraId) as import('three').Camera | undefined;
      if(scene && cam){
        this.draw(entry,scene,cam);
        entry.dirty=true;
        entry.asyncDirty?.();
      }
    } catch(error) {console.warn('SoftN graphics recovery failed',error);}
  }

  private trackResourceBytes(entry: NativeThreeRendererEntry, key: string, nextBytes: number): boolean {
    if (!entry.resourceBytes) entry.resourceBytes = new Map();
    if (typeof entry.allocatedBytes !== 'number') entry.allocatedBytes = 0;
    const prev = entry.resourceBytes.get(key) ?? 0;
    const nextTotal = entry.allocatedBytes - prev + nextBytes;
    if (nextTotal > MAX_THREE_CUMULATIVE_BYTES) return false;
    entry.allocatedBytes = Math.max(0, nextTotal);
    if (nextBytes > 0) {
      entry.resourceBytes.set(key, nextBytes);
      // Kept by geometry too: letting go of one was a look through every part of every geometry
      // (deleting a scene of 10,000 geometries took seconds).
      if (key.startsWith('geo:')) {
        const prefix = key.slice(0, key.indexOf(':', 4) + 1);
        if (!entry.resourceKeys) entry.resourceKeys = new Map();
        let keys = entry.resourceKeys.get(prefix);
        if (!keys) {
          keys = new Set();
          entry.resourceKeys.set(prefix, keys);
        }
        keys.add(key);
      }
    } else entry.resourceBytes.delete(key);
    return true;
  }

  private releaseResourceBytes(entry: NativeThreeRendererEntry, key: string): void {
    if (!entry.resourceBytes) return;
    if (typeof entry.allocatedBytes !== 'number') entry.allocatedBytes = 0;
    const prev = entry.resourceBytes.get(key);
    if (prev !== undefined) {
      entry.allocatedBytes = Math.max(0, entry.allocatedBytes - prev);
      entry.resourceBytes.delete(key);
    }
  }

  private releaseResourceBytesPrefix(entry: NativeThreeRendererEntry, prefix: string): void {
    if (!entry.resourceBytes) return;
    if (typeof entry.allocatedBytes !== 'number') entry.allocatedBytes = 0;
    if (entry.resourceKeys && prefix.startsWith('geo:')) {
      // Every key of a geometry is kept under its prefix as it is tracked.
      const keys = entry.resourceKeys.get(prefix);
      entry.resourceKeys.delete(prefix);
      if (keys) for (const k of keys) this.releaseResourceBytes(entry, k);
      return;
    }
    for (const [k, v] of [...entry.resourceBytes]) {
      if (k.startsWith(prefix)) {
        entry.allocatedBytes = Math.max(0, entry.allocatedBytes - v);
        entry.resourceBytes.delete(k);
      }
    }
  }

  private applyTextureOp(
    THREE: ThreeNamespace,
    entry: NativeThreeRendererEntry,
    id: number,
    spec: Record<string, unknown>,
    resolvers?: WebGLExecResolvers
  ): void {
    if (!entry.textures.has(id) && entry.textures.size >= MAX_RESOURCES) return;
    let tex = entry.textures.get(id);
    const kind = String(spec.kind || 'canvas');
    if (kind === 'canvas') {
      const cid = Number(spec.cid) || 0;
      const w = Number(spec.w) || 256;
      const h = Number(spec.h) || 256;
      const cmds = Array.isArray(spec.cmds) ? spec.cmds : [];
      const offscreen = resolvers?.getCanvas2DMirror?.(cid, w, h, cmds) ?? null;
      if (offscreen) {
        if (!tex) {
          tex = new THREE.CanvasTexture(offscreen as unknown as HTMLCanvasElement);
          entry.textures.set(id, tex);
        } else {
          tex.image = offscreen;
        }
      }
    } else if (kind === 'data' || kind === 'studio') {
      const packed=kind==='studio';
      const w = Math.max(1, Math.min(MAX_THREE_TEXTURE_SIDE, Math.floor(Number(spec.w) || 1)));
      const h = Math.max(1, Math.min(MAX_THREE_TEXTURE_SIDE, Math.floor(Number(spec.h) || 1)));
      const allocSize = w * h * 4;
      if (allocSize > MAX_THREE_TEXTURE_BYTES) return;
      const prevTexBytes = entry.resourceBytes.get(`tex:${id}`) ?? 0;
      if (entry.allocatedBytes - prevTexBytes + allocSize > MAX_THREE_CUMULATIVE_BYTES) return;
      if (typeof spec.b64 === 'string' && Math.ceil((spec.b64.length * 3) / 4) > MAX_THREE_TEXTURE_BYTES) return;
      // A packed map references only this game's immutable decoded table.
      // Sampler state and GPU allocation accounting are per live texture.
      const slot=spec.slot;
      if(packed && (typeof slot!=='number' || !Number.isInteger(slot) || slot<0 ||
          slot>=this.studioMaps.length || spec.w!==w || spec.h!==h || w>512 || h>512))return;
      const data = packed ? this.studioMaps[slot as number]
        : typeof spec.b64 === 'string' ? decodeTypedArray(String(spec.tc || 'u8'), spec.b64) : new Uint8Array(allocSize);
      if(packed && data.byteLength!==allocSize)return;
      if (data.byteLength > MAX_THREE_TEXTURE_BYTES || !this.trackResourceBytes(entry, `tex:${id}`, data.byteLength)) return;
      const fmt = !packed && typeof spec.format === 'number' ? (spec.format as import('three').PixelFormat) : THREE.RGBAFormat;
      const typ = !packed && typeof spec.type === 'number' ? (spec.type as import('three').TextureDataType) : THREE.UnsignedByteType;
      const prev = tex as import('three').DataTexture | undefined;
      if (prev && prev.isDataTexture) {
        // The same texture, new data: what is drawn with it (a material's map, a scene's
        // background) names this one, and a new one in its place was never seen. Its storage
        // is made again when its size or kind changed.
        const had = prev.image as { width?: number; height?: number } | null;
        if (!had || had.width !== w || had.height !== h || prev.format !== fmt || prev.type !== typ) prev.dispose();
        prev.image = { data, width: w, height: h } as typeof prev.image;
        prev.format = fmt;
        prev.type = typ;
      } else {
        tex?.dispose();
        tex = new THREE.DataTexture(data as BufferSource, w, h, fmt, typ);
        entry.textures.set(id, tex);
      }
    } else if (kind === 'surface') {
      const request=spec.surface;
      if (tex || !validSurfaceRequest(request)) return;
      const bytes=surfaceSide*surfaceSide*4;
      if (entry.allocatedBytes + bytes > MAX_THREE_CUMULATIVE_BYTES || !this.trackResourceBytes(entry, `tex:${id}`, bytes)) return;
      tex = new THREE.DataTexture(surfaceMap(request.kind,request.map,request.color,request.second), surfaceSide, surfaceSide);
      entry.textures.set(id, tex);
    } else if (kind === 'img') {
      const bmp = typeof spec.ref === 'string' ? pictureForUpload(resolvers?.getImageBitmap?.(spec.ref) ?? null, spec.flipY === true || spec.premultiplyAlpha === true) : null;
      if (!tex) {
        // Made now, with its picture or before it has come (TextureLoader's texture is the
        // app's at once, its picture later): a material sent with it is bound to it, and it
        // is given its picture when it comes.
        tex = new THREE.Texture((bmp ?? undefined) as unknown as HTMLImageElement);
        entry.textures.set(id, tex);
      } else if (bmp) {
        tex.image = bmp as unknown as HTMLImageElement;
      }
    }
    if (!tex) return;
    if (typeof spec.colorSpace === 'string') tex.colorSpace = spec.colorSpace as import('three').ColorSpace;
    if (typeof spec.wrapS === 'number') tex.wrapS = spec.wrapS as import('three').Wrapping;
    if (typeof spec.wrapT === 'number') tex.wrapT = spec.wrapT as import('three').Wrapping;
    if (Array.isArray(spec.repeat)) tex.repeat.set(Number(spec.repeat[0]) || 1, Number(spec.repeat[1]) || 1);
    if (Array.isArray(spec.offset)) tex.offset.set(Number(spec.offset[0]) || 0, Number(spec.offset[1]) || 0);
    if (typeof spec.minFilter === 'number') tex.minFilter = spec.minFilter as import('three').MinificationTextureFilter;
    if (typeof spec.magFilter === 'number') tex.magFilter = spec.magFilter as import('three').MagnificationTextureFilter;
    if (typeof spec.generateMipmaps === 'boolean') tex.generateMipmaps = spec.generateMipmaps;
    if (typeof spec.flipY === 'boolean') tex.flipY = spec.flipY;
    if (typeof spec.premultiplyAlpha === 'boolean') tex.premultiplyAlpha = spec.premultiplyAlpha;
    if (typeof spec.anisotropy === 'number') tex.anisotropy = spec.anisotropy;
    // Uploaded when it has a picture (one asked to upload without, Three.js warns of every frame).
    if (tex.image) tex.needsUpdate = true;
  }

  private applyGeometryOp(
    THREE: ThreeNamespace,
    entry: NativeThreeRendererEntry,
    id: number,
    spec: Record<string, unknown>
  ): void {
    let geo = entry.geometries.get(id);
    const existing=entry.gpu ? geo : undefined;
    if (!geo) {
      if (entry.geometries.size >= MAX_RESOURCES) return;
      geo = spec.instanced ? new THREE.InstancedBufferGeometry() : new THREE.BufferGeometry();
      entry.geometries.set(id, geo);
    }
    // WebGPU caches vertex bindings by geometry identity. Preserve the
    // attribute on ordinary edits. Only a changed layout or capacity needs
    // a fresh binding for every mesh that shares this worker geometry.
    const rebind=()=>{
      if(!existing || geo!==existing)return;
      const instanced=existing as import('three').InstancedBufferGeometry;
      const next=instanced.isInstancedBufferGeometry
        ? new THREE.InstancedBufferGeometry() : new THREE.BufferGeometry();
      if(instanced.isInstancedBufferGeometry)
        (next as import('three').InstancedBufferGeometry).instanceCount=instanced.instanceCount;
      next.index=existing.index;
      next.attributes={...existing.attributes};
      next.groups=existing.groups.slice();
      next.setDrawRange(existing.drawRange.start,existing.drawRange.count);
      for(const object of entry.objects.values()) {
        const mesh=object as import('three').InstancedMesh;
        if(mesh.geometry!==existing)continue;
        mesh.geometry=next;
        if(mesh.isInstancedMesh)mesh.boundingBox=mesh.boundingSphere=null;
      }
      entry.geometries.set(id,next);
      existing.dispose();
      geo=next;
    };
    if (Array.isArray(spec.removed)) {
      for (const name of spec.removed) {
        if (typeof name !== 'string' || BLOCKED_THREE_KEYS.has(name) || !geo.getAttribute(name)) continue;
        rebind();
        geo.deleteAttribute(name);
        this.releaseResourceBytes(entry, `geo:${id}:attr:${name}`);
      }
    }
    const attrs = spec.attrs as Record<string, Record<string, unknown>> | undefined;
    if (attrs && typeof attrs === 'object') {
      for (const [name, aSpec] of Object.entries(attrs)) {
        if (BLOCKED_THREE_KEYS.has(name)) continue;
        if (!aSpec || typeof aSpec.b64 !== 'string') continue;
        const estBytes = estimateBase64Bytes(aSpec.b64);
        if (estBytes > MAX_UPLOAD_BYTES) continue;
        const itemSize = Number(aSpec.s) || 3;
        const tc=String(aSpec.tc || 'f32');
        // A packed normal can have three bytes per vertex. WebGPU strides
        // must be aligned to four bytes. Keep the original packed VFS and
        // wire representation and charge the expanded buffer before upload.
        const width=tc==='i16'||tc==='u16'?2:tc==='f32'||tc==='u32'||tc==='i32'?4:1;
        const expand=!!entry.gpu && (width*itemSize)%4!==0;
        const bytes=expand?estBytes*4/width:estBytes;
        const key=`geo:${id}:attr:${name}`;
        if(bytes>MAX_UPLOAD_BYTES || !this.trackResourceBytes(entry,key,bytes))continue;
        let arr = decodeTypedArray(tc, aSpec.b64);
        let normalized = Boolean(aSpec.n);
        if(expand) {
          const signed=tc==='i8' || tc==='i16';
          const max=(2**(width*8-Number(signed)))-1;
          arr=normalized ? Float32Array.from(arr,v=>Math.max(-1,v/max))
            : signed ? Int32Array.from(arr) : Uint32Array.from(arr);
          normalized=false;
        }
        if (!this.trackResourceBytes(entry,key,arr.byteLength)) continue;
        const current=geo.getAttribute(name) as import('three').InstancedBufferAttribute | undefined;
        if(current && current.itemSize===itemSize && current.normalized===normalized &&
           !!current.isInstancedBufferAttribute===!!aSpec.inst &&
           (!aSpec.inst || current.meshPerAttribute===(Number(aSpec.mpa) || 1)) &&
           current.array.constructor===arr.constructor && current.array.length===arr.length) {
          current.array.set(arr);
          current.needsUpdate=true;
          continue;
        }
        rebind();
        if (aSpec.inst) {
          geo.setAttribute(name, new THREE.InstancedBufferAttribute(arr, itemSize, normalized, Number(aSpec.mpa) || 1));
        } else {
          geo.setAttribute(name, new THREE.BufferAttribute(arr, itemSize, normalized));
        }
      }
    }
    if ('index' in spec) {
      const idx = spec.index as { tc?: string; b64?: string } | null;
      if (idx && typeof idx.b64 === 'string') {
        const estBytes = estimateBase64Bytes(idx.b64);
        if (estBytes <= MAX_UPLOAD_BYTES && this.trackResourceBytes(entry, `geo:${id}:index`, estBytes)) {
          const arr = decodeTypedArray(String(idx.tc || 'u16'), idx.b64);
          if (this.trackResourceBytes(entry, `geo:${id}:index`, arr.byteLength)) {
            const index=geo.index;
            // Three expands 16-bit indices to 32 bits on some WebGPU devices.
            if(index && index.array.length===arr.length && (index.array.constructor===arr.constructor ||
               (entry.gpu && index.array instanceof Uint32Array && arr instanceof Uint16Array))) {
              index.array.set(arr);
              index.needsUpdate=true;
            } else {
              rebind();
              geo.setIndex(new THREE.BufferAttribute(arr, 1));
            }
          }
        }
      } else {
        this.releaseResourceBytes(entry, `geo:${id}:index`);
        if(geo.index)rebind();
        geo.setIndex(null);
      }
    }
    if (Array.isArray(spec.drawRange)) {
      geo.setDrawRange(Number(spec.drawRange[0]) || 0, Number(spec.drawRange[1]) ?? Infinity);
    }
    if (Array.isArray(spec.groups)) {
      geo.clearGroups();
      const cappedGroups = (spec.groups as Array<[number, number, number?]>).slice(0, MAX_GEO_GROUPS);
      for (const g of cappedGroups) {
        if (Array.isArray(g)) geo.addGroup(Number(g[0]) || 0, Number(g[1]) || 0, g[2] !== undefined ? Number(g[2]) : undefined);
      }
    }
    if (
      typeof spec.instanceCount === 'number' &&
      Number.isFinite(spec.instanceCount) &&
      (geo as import('three').InstancedBufferGeometry).isInstancedBufferGeometry
    ) {
      (geo as import('three').InstancedBufferGeometry).instanceCount = Math.max(
        0,
        Math.min(MAX_INSTANCED_MESH_CAP, Math.floor(spec.instanceCount))
      );
    }
    if (
      Array.isArray(spec.bs) &&
      spec.bs.length === 4 &&
      spec.bs.every((v) => typeof v === 'number' && Number.isFinite(v))
    ) {
      geo.boundingSphere = new THREE.Sphere(
        new THREE.Vector3(spec.bs[0], spec.bs[1], spec.bs[2]),
        Math.max(0, spec.bs[3])
      );
    } else if ((geo as import('three').InstancedBufferGeometry).isInstancedBufferGeometry) {
      // Custom InstancedBufferGeometry (e.g. LineGeometry) stores world points in instanced
      // attributes rather than `position`, so computing from `position` alone yields a tiny
      // origin sphere that causes false frustum culling.
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
    } else if (geo.getAttribute('position')) {
      try {
        geo.computeBoundingSphere();
      } catch {
        // ignore degenerate geometry
      }
    }
  }

  private applyMaterialOp(
    THREE: ThreeNamespace,
    entry: NativeThreeRendererEntry,
    id: number,
    spec: Record<string, unknown>
  ): void {
    let mat = entry.materials.get(id);
    const isExisting = Boolean(mat);
    const type = String(spec.type || 'MeshStandardMaterial');
    if (!mat) {
      if (entry.materials.size >= MAX_RESOURCES) return;
      switch (type) {
        case 'MeshBasicMaterial': mat = new THREE.MeshBasicMaterial(); break;
        case 'MeshLambertMaterial': mat = new THREE.MeshLambertMaterial(); break;
        case 'MeshPhongMaterial': mat = new THREE.MeshPhongMaterial(); break;
        case 'MeshPhysicalMaterial': mat = new THREE.MeshPhysicalMaterial(); break;
        case 'MeshNormalMaterial': mat = new THREE.MeshNormalMaterial(); break;
        case 'MeshDepthMaterial': mat = new THREE.MeshDepthMaterial(); break;
        case 'LineBasicMaterial': mat = new THREE.LineBasicMaterial(); break;
        case 'LineDashedMaterial': mat = new THREE.LineDashedMaterial(); break;
        case 'PointsMaterial': mat = new THREE.PointsMaterial(); break;
        case 'ShadowMaterial': mat = new THREE.ShadowMaterial(); break;
        case 'SpriteMaterial': mat = new THREE.SpriteMaterial(); break;
        case 'RawShaderMaterial': mat = new THREE.RawShaderMaterial(); break;
        case 'ShaderMaterial': mat = new THREE.ShaderMaterial(); break;
        default: mat = new THREE.MeshStandardMaterial(); break;
      }
      entry.materials.set(id, mat);
    }

    const m = mat as unknown as Record<string, unknown>;
    let shaderPropsChanged = false;
    if (Array.isArray(spec.color) && m.color && (m.color as import('three').Color).isColor) {
      (m.color as import('three').Color).setRGB(spec.color[0], spec.color[1], spec.color[2]);
    }
    if (Array.isArray(spec.emissive) && m.emissive && (m.emissive as import('three').Color).isColor) {
      (m.emissive as import('three').Color).setRGB(spec.emissive[0], spec.emissive[1], spec.emissive[2]);
    }
    const scalarKeys = [
      'emissiveIntensity', 'roughness', 'metalness', 'opacity', 'transparent', 'side',
      'vertexColors', 'wireframe', 'depthWrite', 'depthTest', 'toneMapped', 'blending',
      'fog', 'alphaTest', 'size', 'sizeAttenuation', 'polygonOffset', 'polygonOffsetFactor',
      'polygonOffsetUnits', 'linewidth', 'dashSize', 'gapSize', 'scale', 'visible',
      'flatShading', 'dithering', 'lights', 'clipping', 'clearcoat', 'clearcoatRoughness',
      'premultipliedAlpha', 'colorWrite', 'depthFunc', 'blendSrc', 'blendDst', 'blendEquation',
      'blendSrcAlpha', 'blendDstAlpha', 'blendEquationAlpha',
    ];
    for (const k of scalarKeys) {
      if (k in spec && k in m) {
        if (isExisting && SHADER_RECOMPILE_KEYS.has(k) && m[k] !== spec[k]) {
          shaderPropsChanged = true;
        }
        m[k] = spec[k];
      }
    }
    const texKeys = ['map', 'alphaMap', 'emissiveMap', 'roughnessMap', 'metalnessMap', 'normalMap', 'aoMap'];
    for (const tk of texKeys) {
      if (tk in spec && tk in m) {
        const tid = Number(spec[tk]);
        const nextTex = tid > 0 ? (entry.textures.get(tid) ?? null) : null;
        if (isExisting && Boolean(m[tk]) !== Boolean(nextTex)) {
          shaderPropsChanged = true;
        }
        m[tk] = nextTex;
      }
    }
    if (Array.isArray(spec.normalScale) && (m.normalScale as import('three').Vector2 | undefined)?.isVector2) {
      (m.normalScale as import('three').Vector2).set(spec.normalScale[0], spec.normalScale[1]);
    }
    if ((mat as import('three').ShaderMaterial).isShaderMaterial) {
      const sm = mat as import('three').ShaderMaterial;
      let recompile = shaderPropsChanged;
      if (typeof spec.vertexShader === 'string' && sm.vertexShader !== spec.vertexShader) {
        sm.vertexShader = spec.vertexShader;
        recompile = true;
      }
      if (typeof spec.fragmentShader === 'string' && sm.fragmentShader !== spec.fragmentShader) {
        sm.fragmentShader = spec.fragmentShader;
        recompile = true;
      }
      if (spec.defines && typeof spec.defines === 'object' && !Array.isArray(spec.defines)) {
        const cleanDefines: Record<string, unknown> = Object.create(null);
        for (const [dk, dv] of Object.entries(spec.defines as Record<string, unknown>)) {
          if (BLOCKED_THREE_KEYS.has(dk)) continue;
          cleanDefines[dk] = dv;
        }
        sm.defines = cleanDefines;
        if (cleanDefines.SOFTN_SCENE_COLOR === 1 || cleanDefines.SOFTN_WATER === 1 || cleanDefines.SOFTN_MIRROR_AXIS) {
          this.ensureScenePass(THREE,entry);
        }
        recompile = true;
      }
      if (spec.extensions && typeof spec.extensions === 'object' && !Array.isArray(spec.extensions)) {
        const extTarget = sm.extensions as unknown as Record<string, unknown>;
        for (const [ek, ev] of Object.entries(spec.extensions as Record<string, unknown>)) {
          if (BLOCKED_THREE_KEYS.has(ek) || !ALLOWED_SHADER_EXTENSIONS.has(ek)) continue;
          if (typeof ev === 'boolean') extTarget[ek] = ev;
        }
      }
      if (typeof spec.glslVersion === 'string') {
        sm.glslVersion = spec.glslVersion as import('three').GLSLVersion;
      }
      if (spec.uniforms && typeof spec.uniforms === 'object' && !Array.isArray(spec.uniforms)) {
        const nextUniforms: Record<string, import('three').IUniform> = sm.uniforms ?? Object.create(null);
        for (const [uk, uv] of Object.entries(spec.uniforms as Record<string, unknown>)) {
          if (BLOCKED_THREE_KEYS.has(uk)) continue;
          if (!Object.prototype.hasOwnProperty.call(nextUniforms, uk) || !nextUniforms[uk]) {
            nextUniforms[uk] = { value: decodeUniformValue(THREE, entry, uv) };
          } else {
            nextUniforms[uk].value = decodeUniformValue(THREE, entry, uv, nextUniforms[uk].value);
          }
        }
        sm.uniforms = nextUniforms;
      }
      if (sm.defines?.SOFTN_SCENE_LIGHTS === 1) {
        if (!sm.userData.softnLights) {
          Object.assign(sm.uniforms,THREE.UniformsUtils.merge([THREE.UniformsLib.lights,THREE.UniformsLib.fog]));
          sm.userData.softnLights = true;
          recompile = true;
        }
        sm.lights = sm.fog = true;
      } else if (sm.userData.softnLights) {
        sm.lights = sm.fog = false;
        delete sm.userData.softnLights;
        recompile = true;
      }
      if (recompile) sm.needsUpdate = true;
    } else if (spec.needsUpdate || shaderPropsChanged) {
      mat.needsUpdate = true;
    }
  }

  private applyObjectOp(
    THREE: ThreeNamespace,
    entry: NativeThreeRendererEntry,
    id: number,
    kind: string,
    spec: Record<string, unknown>,
    resolvers?: ThreeFrameResolvers
  ): void {
    let obj = entry.objects.get(id);
    if (!obj) {
      if (entry.objects.size >= MAX_OBJECTS) return;
      switch (kind) {
        case 'Scene': obj = new THREE.Scene(); break;
        case 'Group': obj = new THREE.Group(); break;
        case 'GLTF': {
          const holder = new THREE.Group();
          (holder.userData as Record<string, unknown>).__softnGltf = true;
          obj = holder;
          if (typeof spec.src === 'string' && spec.src) {
            this.loadGltfIntoHolder(THREE, entry, holder, spec.src, resolvers);
          }
          break;
        }
        case 'Mesh': {
          const geo = entry.geometries.get(Number(spec.geo));
          const mat = this.resolveMaterial(entry, spec.mat);
          obj = new THREE.Mesh(geo, mat);
          break;
        }
        case 'InstancedMesh': {
          const geo = entry.geometries.get(Number(spec.geo));
          const mat = this.resolveMaterial(entry, spec.mat);
          const cap = Math.max(1, Math.min(MAX_INSTANCED_MESH_CAP, Math.floor(Number(spec.cap) || Number(spec.count) || 1)));
          const matrixBytes = cap * 64;
          if (!this.trackResourceBytes(entry, `im-mat:${id}`, matrixBytes)) return;
          obj = new THREE.InstancedMesh(geo, mat, cap);
          break;
        }
        case 'Line': {
          obj = new THREE.Line(entry.geometries.get(Number(spec.geo)), this.resolveMaterial(entry, spec.mat));
          break;
        }
        case 'LineSegments': {
          obj = new THREE.LineSegments(entry.geometries.get(Number(spec.geo)), this.resolveMaterial(entry, spec.mat));
          break;
        }
        case 'LineLoop': {
          obj = new THREE.LineLoop(entry.geometries.get(Number(spec.geo)), this.resolveMaterial(entry, spec.mat));
          break;
        }
        case 'Points': {
          const points = new THREE.Points(entry.geometries.get(Number(spec.geo)), this.resolveMaterial(entry, spec.mat));
          // Procedural particles use gl_VertexID, with no CPU positions to raycast.
          const raycast = points.raycast;
          points.raycast = function(raycaster, hits) {
            if (this.geometry.attributes.position) raycast.call(this, raycaster, hits);
          };
          obj = points;
          break;
        }
        case 'Sprite': {
          obj = new THREE.Sprite(this.resolveMaterial(entry, spec.mat) as import('three').SpriteMaterial);
          break;
        }
        case 'AmbientLight': obj = new (entry.gpu?.lights ?? THREE).AmbientLight(); break;
        case 'HemisphereLight': obj = new (entry.gpu?.lights ?? THREE).HemisphereLight(); break;
        case 'DirectionalLight': obj = new (entry.gpu?.lights ?? THREE).DirectionalLight(); break;
        case 'PointLight': obj = new (entry.gpu?.lights ?? THREE).PointLight(); break;
        case 'SpotLight': obj = new (entry.gpu?.lights ?? THREE).SpotLight(); break;
        case 'PerspectiveCamera': {
          const far = Number(spec.far) || 2000;
          const near = safePerspectiveNear(Number(spec.near) || 0.1, far);
          obj = new THREE.PerspectiveCamera(
            Number(spec.fov) || 50,
            Number(spec.aspect) || 1,
            near,
            far
          );
          break;
        }
        case 'OrthographicCamera':
          obj = new THREE.OrthographicCamera(
            Number(spec.left) || -1,
            Number(spec.right) || 1,
            Number(spec.top) || 1,
            Number(spec.bottom) || -1,
            Number(spec.near) || 0.1,
            Number(spec.far) || 2000
          );
          break;
        default:
          obj = new THREE.Object3D();
          break;
      }
      obj.userData.__snId = id;
      entry.objects.set(id, obj);
    }

    if (typeof spec.castShadow === 'boolean') obj.castShadow = spec.castShadow;
    if (typeof spec.receiveShadow === 'boolean') obj.receiveShadow = spec.receiveShadow;
    if (typeof spec.frustumCulled === 'boolean') obj.frustumCulled = spec.frustumCulled;
    if (typeof spec.renderOrder === 'number') obj.renderOrder = spec.renderOrder;
    if (typeof spec.visible === 'boolean') obj.visible = spec.visible;
    if (typeof spec.layersMask === 'number') obj.layers.mask = spec.layersMask;

    if ('geo' in spec && 'geometry' in obj) {
      const g = entry.geometries.get(Number(spec.geo));
      if (g) (obj as import('three').Mesh).geometry = g;
    }
    if ('mat' in spec && 'material' in obj) {
      const m = this.resolveMaterial(entry, spec.mat);
      if (m) (obj as import('three').Mesh).material = m;
    }

    // Light properties
    if ((obj as import('three').Light).isLight) {
      const l = obj as import('three').Light;
      if (Array.isArray(spec.color)) l.color.setRGB(spec.color[0], spec.color[1], spec.color[2]);
      if (typeof spec.intensity === 'number') l.intensity = spec.intensity;
      if ((obj as import('three').HemisphereLight).isHemisphereLight && Array.isArray(spec.groundColor)) {
        (obj as import('three').HemisphereLight).groundColor.setRGB(
          spec.groundColor[0],
          spec.groundColor[1],
          spec.groundColor[2]
        );
      }
      if ((obj as import('three').PointLight).isPointLight) {
        const pl = obj as import('three').PointLight;
        if (typeof spec.distance === 'number') pl.distance = spec.distance;
        if (typeof spec.decay === 'number') pl.decay = spec.decay;
      }
      if ((obj as import('three').SpotLight).isSpotLight) {
        const sl = obj as import('three').SpotLight;
        if (typeof spec.distance === 'number') sl.distance = spec.distance;
        if (typeof spec.decay === 'number') sl.decay = spec.decay;
        if (typeof spec.angle === 'number') sl.angle = spec.angle;
        if (typeof spec.penumbra === 'number') sl.penumbra = spec.penumbra;
      }
      if (typeof spec.targetId === 'number' && 'target' in obj) {
        const tgt = entry.objects.get(spec.targetId);
        if (tgt) (obj as import('three').DirectionalLight).target = tgt;
      }
      if (spec.shadow && typeof spec.shadow === 'object' && 'shadow' in obj && (obj as import('three').DirectionalLight).shadow) {
        const sh = (obj as import('three').DirectionalLight).shadow;
        const sSpec = spec.shadow as Record<string, unknown>;
        // Three r170 shadow nodes retain references to their original depth view.
        // Keep a live WebGPU shadow target stable as play resolution changes.
        if (Array.isArray(sSpec.mapSize) && !(entry.gpu && sh.map)) {
          const limit=entry.gpu?.software?512:2048;
          const mw = Math.max(64, Math.min(limit, Number(sSpec.mapSize[0]) || 512));
          const mh = Math.max(64, Math.min(limit, Number(sSpec.mapSize[1]) || 512));
          if (sh.mapSize.width !== mw || sh.mapSize.height !== mh) {
            sh.mapSize.set(mw, mh);
            if (sh.map) {
              sh.map.dispose();
              sh.map = null;
            }
          }
        }
        if (typeof sSpec.bias === 'number') sh.bias = sSpec.bias;
        // The offset follows the map a WebGPU light really has, which can be
        // smaller than the app asked for, or the size it had when play began.
        if (typeof sSpec.normalBias === 'number') sh.normalBias = sSpec.normalBias *
          (entry.gpu && Array.isArray(sSpec.mapSize) && sSpec.mapSize[0] > 0 ? Number(sSpec.mapSize[0]) / sh.mapSize.width : 1);
        if (typeof sSpec.radius === 'number') sh.radius = sSpec.radius;
        if (sSpec.cam && typeof sSpec.cam === 'object' && (sh.camera as import('three').OrthographicCamera).isOrthographicCamera) {
          const sc = sh.camera as import('three').OrthographicCamera;
          const cSpec = sSpec.cam as Record<string, unknown>;
          if (typeof cSpec.left === 'number') sc.left = cSpec.left;
          if (typeof cSpec.right === 'number') sc.right = cSpec.right;
          if (typeof cSpec.top === 'number') sc.top = cSpec.top;
          if (typeof cSpec.bottom === 'number') sc.bottom = cSpec.bottom;
          if (typeof cSpec.near === 'number') sc.near = cSpec.near;
          if (typeof cSpec.far === 'number') sc.far = cSpec.far;
          sc.updateProjectionMatrix();
        }
      }
    }
  }

  private resolveMaterial(
    entry: NativeThreeRendererEntry,
    matSpec: unknown
  ): import('three').Material | import('three').Material[] | undefined {
    if (Array.isArray(matSpec)) {
      const list = matSpec.map((id) => entry.materials.get(Number(id))).filter((m): m is import('three').Material => Boolean(m));
      return list.length > 0 ? list : undefined;
    }
    return entry.materials.get(Number(matSpec));
  }

  raycast(
    rendererId: number,
    origin: [number, number, number],
    direction: [number, number, number],
    near: number,
    far: number,
    targetIds: number[],
    recursive: boolean,
    cameraId?: number
  ): Array<{
    id: number;
    d: number;
    p: [number, number, number];
    fi?: number;
    uv?: [number, number];
    ii?: number;
    /** The face hit: its corners, its normal in the space of the object the hit is on, and its material. */
    f?: number[];
  }> {
    const THREE = this.THREE;
    const entry = this.renderers.get(rendererId);
    if (!THREE || !entry) return [];

    const targets: import('three').Object3D[] = [];
    for (let i = 0; i < targetIds.length; i++) {
      const o = entry.objects.get(targetIds[i]);
      if (o) targets.push(o);
    }
    if (targets.length === 0) return [];

    const raycaster = new THREE.Raycaster();
    raycaster.ray.origin.set(origin[0] || 0, origin[1] || 0, origin[2] || 0);
    // Each part as it is, 0 among them (a level ray is one with z = 0); -z only for no direction at all.
    const [dx, dy, dz] = [0, 1, 2].map((i) => (Number.isFinite(direction[i]) ? direction[i] : 0));
    raycaster.ray.direction.set(dx, dy, dx || dy || dz ? dz : -1).normalize();
    raycaster.near = Number.isFinite(near) ? near : 0;
    raycaster.far = Number.isFinite(far) ? far : Infinity;
    if (cameraId && cameraId > 0) {
      const cam = entry.objects.get(cameraId);
      if (cam && (cam as import('three').Camera).isCamera) {
        raycaster.camera = cam as import('three').Camera;
      }
    }

    // Ensure root world matrices are current before intersecting (bounded against cyclic graphs).
    const roots = new Set<import('three').Object3D>();
    for (const t of targets) {
      let cur = t;
      const seen = new Set<import('three').Object3D>([cur]);
      while (cur.parent && !seen.has(cur.parent) && seen.size < MAX_OBJECTS) {
        cur = cur.parent;
        seen.add(cur);
      }
      roots.add(cur);
    }
    for (const r of roots) r.updateMatrixWorld();

    const hits = raycaster.intersectObjects(targets, recursive);
    const out: Array<{
      id: number;
      d: number;
      p: [number, number, number];
      fi?: number;
      uv?: [number, number];
      ii?: number;
      f?: number[];
    }> = [];
    for (let i = 0; i < hits.length && i < 64; i++) {
      const h = hits[i];
      // A loaded model's own meshes (loadGLTF) are the Worker's and carry no id of the app's:
      // the hit is on the nearest object up from it that the app holds, the model's.
      let snId = 0;
      let on: import('three').Object3D | null = null;
      for (let o: import('three').Object3D | null = h.object ?? null, depth = 0; o && !snId && depth < MAX_OBJECTS; o = o.parent, depth++) {
        snId = Number(o.userData?.__snId) || 0;
        on = o;
      }
      if (!snId || !on) continue;
      let f: number[] | undefined;
      if (h.face) {
        const normal = h.face.normal.clone();
        if (on !== h.object) normal.transformDirection(h.object.matrixWorld).transformDirection(on.matrixWorld.clone().invert());
        f = [h.face.a, h.face.b, h.face.c, normal.x, normal.y, normal.z, h.face.materialIndex ?? 0];
      }
      out.push({
        id: snId,
        d: h.distance,
        p: [h.point.x, h.point.y, h.point.z],
        ...(typeof h.faceIndex === 'number' ? { fi: h.faceIndex } : {}),
        ...(h.uv ? { uv: [h.uv.x, h.uv.y] } : {}),
        ...(typeof h.instanceId === 'number' ? { ii: h.instanceId } : {}),
        ...(f ? { f } : {}),
      });
    }
    return out;
  }

  takeDirtyFrames(): WebGLFramePayload[] {
    const out: WebGLFramePayload[] = [];
    for (const entry of this.renderers.values()) {
      if (!entry.dirty || entry.canvasId <= 0) continue;
      entry.dirty = false;
      if (entry.canvas.width <= 0 || entry.canvas.height <= 0) continue;
      if (typeof entry.canvas.transferToImageBitmap !== 'function') continue;
      try {
        // Loss may have happened after submission, including async asset draws.
        if (!entry.gpu && entry.renderer.getContext().isContextLost?.()) continue;
        const bitmap = entry.canvas.transferToImageBitmap();
        // This waits for the drawing, so what follows is the app's own pause.
        entry.shownAt = performance.now();
        out.push({
          canvasId: entry.canvasId,
          bitmap,
          width: entry.canvas.width,
          height: entry.canvas.height,
        });
      } catch {
        // Ignore lost-context transfer failures
      }
    }
    return out;
  }

  disposeRenderer(rendererId: number): void {
    const entry = this.renderers.get(rendererId);
    if (!entry) return;
    this.renderers.delete(rendererId);
    this.releaseEntry(entry);
  }

  disposeCanvas(canvasId: number): void {
    for (const [id, entry] of [...this.renderers]) {
      if (entry.canvasId === canvasId) {
        this.renderers.delete(id);
        this.releaseEntry(entry);
      }
    }
  }

  disposeAll(): void {
    this.generation++;
    this.modelCache?.dispose();
    this.modelCache = undefined;
    this.studioMaps=[];
    this.prepared?.dispose();
    this.prepared=undefined;
    for (const entry of this.renderers.values()) {
      this.releaseEntry(entry);
    }
    this.renderers.clear();
    for (const tplPromise of this.gltfTemplateCache.values()) {
      void tplPromise.then((tpl) => { if (tpl) disposeObjectTree(tpl, true); }).catch(() => undefined);
    }
    this.gltfTemplateCache.clear();
    this.upcomingModels.clear();
  }

  private releaseEntry(entry: NativeThreeRendererEntry): void {
    entry.disposed = true;
    clearTimeout(entry.redraw);
    entry.sceneColor?.dispose();
    for (const g of entry.geometries.values()) {
      try { g.dispose(); } catch { /* ignore */ }
    }
    for (const m of entry.materials.values()) {
      try { m.dispose(); } catch { /* ignore */ }
    }
    for (const t of entry.textures.values()) {
      try { t.dispose(); } catch { /* ignore */ }
    }
    entry.geometries.clear();
    entry.materials.clear();
    entry.textures.clear();
    for (const obj of entry.objects.values()) {
      (obj as import('three').Light).shadow?.dispose();
      if ((obj as import('three').InstancedMesh).isInstancedMesh) (obj as import('three').InstancedMesh).dispose();
      if (this.playback.has(obj)) disposeObjectTree(obj);
    }
    entry.objects.clear();
    try {
      if(entry.gpu)entry.gpu.dispose();
      else entry.renderer.dispose();
    } catch {
      // ignore
    }
    try {
      if(!entry.gpu)entry.renderer.getContext()?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // ignore
    }
    try {
      entry.canvas.width = 1;
      entry.canvas.height = 1;
    } catch {
      // ignore
    }
  }
}
