/**
 * Guest-Side Native V8 Three.js Accelerator Shim (`GUEST_THREE_NATIVE_SOURCE`)
 * and Bundled-Three.js Instrumentation (`hasBundledThree`, `instrumentBundledThree`).
 *
 * Patches BOTH externalized `'three'` AND bundled/inlined Three.js chunks produced by
 * Vite / Rollup / Webpack / esbuild / UMD (`WebGLRenderer` + `Raycaster`) inside the ZIPP
 * sandbox so that:
 * - All GPU WebGL2 rendering, shadow mapping, shader compilation, frustum culling,
 *   and draw calls execute in Native V8 inside `container-worker.js` via `ThreeWorkerHost`
 *   (`/runtime/vendor/three.js` on `OffscreenCanvas` -> zero-copy `ImageBitmap`).
 * - High-poly `Raycaster.intersectObject(s)` calls execute in Native V8 (>200x faster).
 * - Guest JS keeps full Three.js API compatibility (`Vector3`, `Matrix4`, `ExtrudeGeometry`,
 *   `ShaderMaterial`, `Line2`, `OrbitControls`, `Grid`, `Html`, `@react-three/fiber`,
 *   `@react-three/drei`) while sending only tiny dirty scene deltas (~400 bytes/frame).
 */

// In this file's chunk: whatever keeps one for offline use keeps the other.
export { GUEST_THREE_LAYOUTS } from './guest-three-layouts';

/** Fast check for whether a JS module/script contains an inlined/bundled Three.js library. */
export function hasBundledThree(code: string): boolean {
  return code.includes('THREE.WebGLRenderer') && code.includes('isWebGLRenderer');
}

/**
 * Find the matching closing `}` for the `{` at `openBraceIdx`, skipping JS string
 * literals, template literals, and line/block comments. Returns -1 if unbalanced.
 */
function findClosingBrace(code: string, openBraceIdx: number): number {
  let depth = 0;
  const len = code.length;
  for (let i = openBraceIdx; i < len; i++) {
    const ch = code.charCodeAt(i);
    // Single / double / template string
    if (ch === 34 || ch === 39 || ch === 96) {
      const q = ch;
      i++;
      while (i < len) {
        const c = code.charCodeAt(i);
        if (c === 92) {
          i += 2;
          continue;
        }
        if (c === q) break;
        i++;
      }
      continue;
    }
    // Comments (`//` and `/* ... */`)
    if (ch === 47 && i + 1 < len) {
      const next = code.charCodeAt(i + 1);
      if (next === 47) {
        i += 2;
        while (i < len && code.charCodeAt(i) !== 10) i++;
        continue;
      }
      if (next === 42) {
        i += 2;
        while (i + 1 < len && !(code.charCodeAt(i) === 42 && code.charCodeAt(i + 1) === 47)) i++;
        i++;
        continue;
      }
    }
    if (ch === 123) {
      depth++;
    } else if (ch === 125) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Surgically instrument a pre-bundled (Vite/Rollup/Webpack/esbuild/UMD) Three.js chunk
 * so `new WebGLRenderer(opts)` delegates to SoftN's Native V8 `ThreeWorkerHost` when
 * available (falling back seamlessly to the bundled JS renderer if unavailable or if a
 * custom `opts.context` was passed), and `Raycaster` delegates `intersectObject(s)` to
 * Native V8 raycasting.
 */
export function instrumentBundledThree(code: string): { code: string; patched: boolean } {
  if (!hasBundledThree(code)) return { code, patched: false };
  const insertions: Array<{ offset: number; text: string }> = [];

  // 1. Hook bundled `WebGLRenderer` constructor right after its opening `{`
  const rendererFlagMatch = /\bthis\.isWebGLRenderer\s*=\s*(?:true|!0)\b/.exec(code);
  if (rendererFlagMatch) {
    const flagIdx = rendererFlagMatch.index;
    const lookbackStart = Math.max(0, flagIdx - 900);
    const slice = code.slice(lookbackStart, flagIdx);
    const ctorRe =
      /(?:\bconstructor|\bfunction(?:\s+[A-Za-z_$][\w$]*)?)\s*\(\s*([A-Za-z_$][\w$]*)?(?:\s*=\s*\{\s*\})?\s*\)\s*\{/g;
    let lastMatch: RegExpExecArray | null = null;
    let m: RegExpExecArray | null;
    while ((m = ctorRe.exec(slice)) !== null) {
      lastMatch = m;
    }
    if (lastMatch) {
      const insertAt = lookbackStart + lastMatch.index + lastMatch[0].length;
      const argExpr = lastMatch[1] || 'arguments[0]';
      insertions.push({
        offset: insertAt,
        text: `var __snR=typeof globalThis.__softnTryNativeWebGLRenderer==="function"&&globalThis.__softnTryNativeWebGLRenderer(${argExpr});if(__snR)return __snR;`,
      });
    }
  }

  // 2. Hook bundled `Raycaster` constructor right before its closing `}` so its
  //    prototype's `intersectObject` / `intersectObjects` run in Native V8.
  const rayAnchorIdx = code.indexOf('THREE.Raycaster: Unsupported camera type:');
  if (rayAnchorIdx > 0) {
    const lookbackStart = Math.max(0, rayAnchorIdx - 1200);
    const slice = code.slice(lookbackStart, rayAnchorIdx);
    const ctorRe = /(?:\bconstructor|\bfunction\s+[A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/g;
    let matchedClose = -1;
    let m: RegExpExecArray | null;
    while ((m = ctorRe.exec(slice)) !== null) {
      const openBrace = lookbackStart + m.index + m[0].length - 1;
      const closeBrace = findClosingBrace(code, openBrace);
      if (closeBrace > openBrace && closeBrace < rayAnchorIdx) {
        const body = code.slice(openBrace, closeBrace);
        if (body.includes('this.ray') && body.includes('this.params')) {
          matchedClose = closeBrace;
        }
      }
    }
    if (matchedClose > 0) {
      insertions.push({
        offset: matchedClose,
        text: `;if(typeof globalThis.__softnPatchBundledRaycaster==="function"&&!this.constructor.__softnRayPatched)globalThis.__softnPatchBundledRaycaster(this.constructor,this.ray&&this.ray.origin&&this.ray.origin.constructor);`,
      });
    }
  }

  if (insertions.length === 0) return { code, patched: false };
  // Apply from highest offset to lowest so indices never shift.
  insertions.sort((a, b) => b.offset - a.offset);
  let out = code;
  for (const ins of insertions) {
    out = out.slice(0, ins.offset) + ins.text + out.slice(ins.offset);
  }
  return { code: out, patched: true };
}

export const GUEST_THREE_NATIVE_SOURCE = String.raw`
(function () {
  var g = globalThis;
  var doc = g.document;

  function parseHexColor(color, ColorCtor) {
    if (color && color.isColor && typeof color.getHex === 'function') return color.getHex();
    if (typeof color === 'number') return color & 0xffffff;
    if (ColorCtor) {
      try { return new ColorCtor(color).getHex(); } catch (_) {}
    }
    if (typeof color === 'string') {
      var s = color.trim();
      if (s.charAt(0) === '#') {
        var hex = s.slice(1);
        if (hex.length === 3) {
          hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
        }
        var n = parseInt(hex.slice(0, 6), 16);
        if (!isNaN(n)) return n & 0xffffff;
      }
      var rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(s);
      if (rgb) {
        return (((Number(rgb[1]) & 255) << 16) | ((Number(rgb[2]) & 255) << 8) | (Number(rgb[3]) & 255)) >>> 0;
      }
    }
    return 0;
  }

  function makeVec2(x, y, Vec2Ctor) {
    if (Vec2Ctor) return new Vec2Ctor(x, y);
    return {
      x: x,
      y: y,
      isVector2: true,
      set: function (nx, ny) { this.x = nx; this.y = ny; return this; },
      clone: function () { return makeVec2(this.x, this.y, null); },
      copy: function (v) { this.x = v.x; this.y = v.y; return this; },
    };
  }

  function makeVec3(x, y, z, Vec3Ctor) {
    if (Vec3Ctor) return new Vec3Ctor(x, y, z);
    return {
      x: x,
      y: y,
      z: z,
      isVector3: true,
      set: function (nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
      clone: function () { return makeVec3(this.x, this.y, this.z, null); },
      copy: function (v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; },
    };
  }

  function makeColor(hex, ColorCtor) {
    if (ColorCtor) return new ColorCtor().setHex(hex);
    var c = {
      r: ((hex >> 16) & 255) / 255,
      g: ((hex >> 8) & 255) / 255,
      b: (hex & 255) / 255,
      isColor: true,
      getHex: function () {
        return (((Math.round(this.r * 255) & 255) << 16) | ((Math.round(this.g * 255) & 255) << 8) | (Math.round(this.b * 255) & 255)) >>> 0;
      },
      setHex: function (h) {
        this.r = ((h >> 16) & 255) / 255;
        this.g = ((h >> 8) & 255) / 255;
        this.b = (h & 255) / 255;
        return this;
      },
    };
    return c;
  }

  function bytesToB64(u8) {
    // ZIPP can encode the exact view directly. Avoid a large intermediate
    // string and per-byte guest work when streaming terrain and instances.
    if (typeof u8.toBase64 === 'function') return u8.toBase64();
    var s = '';
    for (var i = 0; i < u8.length; i += 4096) {
      s += String.fromCharCode.apply(null, u8.subarray(i, i + 4096));
    }
    return g.btoa(s);
  }

  function taTypeCode(v) {
    if (v instanceof Float32Array) return 'f32';
    if (v instanceof Uint16Array) return 'u16';
    if (v instanceof Uint32Array) return 'u32';
    if (v instanceof Int32Array) return 'i32';
    if (v instanceof Int16Array) return 'i16';
    if (v instanceof Int8Array) return 'i8';
    if (v instanceof Uint8ClampedArray) return 'u8c';
    return 'u8';
  }

  // Characters of shapes and pictures that go to the worker in one message.
  var DATA_PORTION = 8 * 1024 * 1024;

  function encodeTypedArray(v) {
    var u8 = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    return { tc: taTypeCode(v), b64: bytesToB64(u8) };
  }

  function unpackInterleaved(attr) {
    var count = attr.count | 0;
    var itemSize = attr.itemSize | 0;
    var stride = attr.data && attr.data.stride ? attr.data.stride | 0 : itemSize;
    var offset = attr.offset | 0;
    var src = attr.data && attr.data.array ? attr.data.array : null;
    if (!src || count <= 0 || itemSize <= 0) return new Float32Array(0);
    var out = new Float32Array(count * itemSize);
    for (var i = 0; i < count; i++) {
      var base = i * stride + offset;
      var dst = i * itemSize;
      for (var k = 0; k < itemSize; k++) {
        out[dst + k] = src[base + k];
      }
    }
    return out;
  }

  function objectKindOf(obj) {
    if (obj._snGltfSrc) return 'GLTF';
    if (obj.isScene) return 'Scene';
    if (obj.isInstancedMesh) return 'InstancedMesh';
    if (obj.isMesh) return 'Mesh';
    if (obj.isLineSegments) return 'LineSegments';
    if (obj.isLineLoop) return 'LineLoop';
    if (obj.isLine) return 'Line';
    if (obj.isPoints) return 'Points';
    if (obj.isSprite) return 'Sprite';
    if (obj.isAmbientLight) return 'AmbientLight';
    if (obj.isHemisphereLight) return 'HemisphereLight';
    if (obj.isDirectionalLight) return 'DirectionalLight';
    if (obj.isPointLight) return 'PointLight';
    if (obj.isSpotLight) return 'SpotLight';
    if (obj.isPerspectiveCamera) return 'PerspectiveCamera';
    if (obj.isOrthographicCamera) return 'OrthographicCamera';
    if (obj.isGroup) return 'Group';
    return 'Object3D';
  }

  function materialTypeOf(mat) {
    if (mat.isRawShaderMaterial) return 'RawShaderMaterial';
    if (mat.isShaderMaterial) return 'ShaderMaterial';
    if (mat.isMeshPhysicalMaterial) return 'MeshPhysicalMaterial';
    if (mat.isMeshStandardMaterial) return 'MeshStandardMaterial';
    if (mat.isMeshBasicMaterial) return 'MeshBasicMaterial';
    if (mat.isMeshLambertMaterial) return 'MeshLambertMaterial';
    if (mat.isMeshPhongMaterial) return 'MeshPhongMaterial';
    if (mat.isMeshNormalMaterial) return 'MeshNormalMaterial';
    if (mat.isMeshDepthMaterial) return 'MeshDepthMaterial';
    if (mat.isLineDashedMaterial) return 'LineDashedMaterial';
    if (mat.isLineBasicMaterial) return 'LineBasicMaterial';
    if (mat.isPointsMaterial) return 'PointsMaterial';
    if (mat.isShadowMaterial) return 'ShadowMaterial';
    if (mat.isSpriteMaterial) return 'SpriteMaterial';
    return 'MeshStandardMaterial';
  }

  function colorTriplet(c) {
    return c && typeof c.r === 'number' ? [c.r, c.g, c.b] : null;
  }

  var __activeRenderers = Object.create(null);
  // A shared resource may outlive many previews. Its listener must not
  // retain any one renderer or its scene and instance buffers.
  var __hookedResources = new WeakMap();
  function hookDispose(res, kind) {
    if (typeof res.addEventListener !== 'function' || __hookedResources.has(res)) return;
    __hookedResources.set(res, true);
    res.addEventListener('dispose', function () {
      for (var rid in __activeRenderers) {
        var renderer = __activeRenderers[rid];
        var ids = renderer['_' + kind + 'Ids'];
        var gone = ids.get(res);
        if (gone === undefined) continue;
        ids.delete(res);
        renderer['_' + kind + 'State'].delete(res);
        if (kind === 'obj') {
          delete renderer._objById[gone];
          if (res._snThreeRid === renderer._rid) { res._snThreeRid = 0; res._snThreeId = 0; }
        }
        renderer._pendingDeletes.push(['del', kind, gone]);
      }
    });
  }
  // An object no render reached for this many renders is one the app let go of (looked for
  // every SWEEP_EVERY renders): both sides let go of it, and one the app draws again is sent
  // again as new. Object3Ds are never disposed; each one drawn was kept for good.
  var SWEEP_EVERY = 120;
  var SWEEP_AGE = 240;
  // A finite double can still overflow the float stream. Never cache a pose
  // that the worker would reject, since later deltas may omit unchanged axes.
  var MAX_F32 = 3.4028234663852886e38;

  function createNativeRendererClass(THREE) {
    var OrigWebGLRenderer = THREE && THREE.WebGLRenderer ? THREE.WebGLRenderer : null;
    var Vec2Ctor = THREE && THREE.Vector2 ? THREE.Vector2 : null;
    var ColorCtor = THREE && THREE.Color ? THREE.Color : null;

    function NativeWebGLRenderer(opts) {
      opts = opts || {};
      if (opts.context) {
        if (OrigWebGLRenderer) return new OrigWebGLRenderer(opts);
        this._snInitFailed = true;
        return;
      }
      this.domElement = opts.canvas || (doc && doc.createElement ? doc.createElement('canvas') : { width: 300, height: 150, style: {} });
      var w = this.domElement.width || 300;
      var h = this.domElement.height || 150;
      var initOpts = {
        antialias: opts.antialias !== undefined ? !!opts.antialias : true,
        alpha: !!opts.alpha,
        depth: opts.depth !== undefined ? !!opts.depth : true,
        stencil: !!opts.stencil,
        premultipliedAlpha: opts.premultipliedAlpha !== undefined ? !!opts.premultipliedAlpha : true,
        preserveDrawingBuffer: !!opts.preserveDrawingBuffer,
        powerPreference: opts.powerPreference || 'default',
      };
      var info = null;
      try {
        info = host.callSync('three', 'init', String(this.domElement.__softnNode || 0), String(w), String(h), JSON.stringify(initOpts));
      } catch (e) {
        info = null;
      }
      if (!info || !info.rendererId) {
        // Fallback cleanly to built-in JS WebGLRenderer if OffscreenCanvas Three host is unavailable
        if (OrigWebGLRenderer) return new OrigWebGLRenderer(opts);
        this._snInitFailed = true;
        return;
      }

      this.isWebGLRenderer = true;
      this.softnBackend = info.backend || 'webgl2';
      this.softnSoftware = !!info.software;
      this._packedUpdates = info.packedUpdates === true;
      this.softnFallback = info.fallback || '';
      this._rid = info.rendererId;
      this._canvasIdSent = this.domElement.__softnNode || 0;
      this._w = w;
      this._h = h;
      this._dpr = 1;
      this._sizeDirty = false;
      this._clearColor = 0x000000;
      this._clearAlpha = opts.alpha ? 0 : 1;
      this._lastCfgSig = '';

      this._nextObjId = 1;
      this._nextGeoId = 1;
      this._nextMatId = 1;
      this._nextTexId = 1;
      this._objIds = new WeakMap();
      this._objById = Object.create(null);
      this._objState = new WeakMap();
      this._geoIds = new WeakMap();
      this._geoState = new WeakMap();
      this._matIds = new WeakMap();
      this._matState = new WeakMap();
      this._texIds = new WeakMap();
      this._texState = new WeakMap();
      this.softnWallCulling = true;
      this.softnGPULOD = true;
      this._f32 = new Float32Array(2048);
      this._f32Pos = 0;
      this._ops = [];
      this._pendingDeletes = [];
      this._drawnOps = [];
      this._dataSize = 0;
      this._sentAhead = false;
      this._renderSeq = 0;
      this._disposed = false;
      this._animCb = null;
      this._animRafId = 0;

      this.shadowMap = {
        enabled: false,
        autoUpdate: true,
        needsUpdate: false,
        type: THREE && THREE.PCFShadowMap !== undefined ? THREE.PCFShadowMap : 1,
      };
      this.toneMapping = THREE && THREE.NoToneMapping !== undefined ? THREE.NoToneMapping : 0;
      this.toneMappingExposure = 1;
      this.outputColorSpace = (THREE && THREE.SRGBColorSpace) || 'srgb';
      this.autoClear = true;
      this.autoClearColor = true;
      this.autoClearDepth = true;
      this.autoClearStencil = true;
      this.localClippingEnabled = false;
      this.clippingPlanes = [];
      this.sortObjects = true;
      this.debug = { checkShaderErrors: false };
      this.capabilities = {
        isWebGL2: !!info.isWebGL2,
        maxTextures: 16,
        maxVertexTextures: 16,
        maxTextureSize: info.maxTextureSize || 4096,
        maxCubemapSize: 4096,
        maxAttributes: 16,
        maxVertexUniforms: info.maxVertexUniforms || 1024,
        maxVaryings: 30,
        maxFragmentUniforms: 1024,
        vertexTextures: true,
        logarithmicDepthBuffer: false,
        precision: info.precision || 'highp',
        getMaxAnisotropy: function () { return info.maxAnisotropy || 16; },
        getMaxPrecision: function () { return 'highp'; },
      };
      this.info = {
        memory: { geometries: 0, textures: 0 },
        render: { frame: 0, calls: 0, triangles: 0, points: 0, lines: 0 },
        programs: [],
        autoReset: true,
        reset: function () {},
      };
      this.state = { reset: function () {} };
      this.extensions = { get: function () { return null; }, has: function () { return true; } };
      this.properties = { get: function () { return {}; } };
      this.xr = {
        enabled: false,
        isPresenting: false,
        addEventListener: function () {},
        removeEventListener: function () {},
        setAnimationLoop: function () {},
        setReferenceSpaceType: function () {},
        getSession: function () { return null; },
      };

      var self = this;
      this._glStub = {
        canvas: this.domElement,
        getContextAttributes: function () {
          return info.contextAttributes || { alpha: initOpts.alpha, antialias: initOpts.antialias, depth: initOpts.depth };
        },
        isContextLost: function () { return self._disposed; },
        getParameter: function () { return info.maxTextureSize || 4096; },
        getExtension: function () { return null; },
      };

      __activeRenderers[this._rid] = this;
    }

    NativeWebGLRenderer.prototype._allocF32 = function (count) {
      var off = this._f32Pos;
      var need = off + count;
      if (need > this._f32.length) {
        var nextLen = this._f32.length * 2;
        while (nextLen < need) nextLen *= 2;
        var next = new Float32Array(nextLen);
        next.set(this._f32.subarray(0, off));
        this._f32 = next;
      }
      this._f32Pos = need;
      return off;
    };

    // One message to the worker holds about 32 million characters, and the first picture of a large
    // scene has more: nothing of it arrived, and nothing was ever drawn. Its shapes and pictures go
    // ahead in portions. They stand by themselves; what is drawn with them follows.
    NativeWebGLRenderer.prototype._pushData = function (op, size) {
      this._ops.push(op);
      this._dataSize += size;
      if (this._dataSize < DATA_PORTION) return;
      var ahead = [], rest = 0;
      for (var i = 0; i < this._ops.length; i++) {
        var one = this._ops[i];
        if (one[0] === 'geo' || (one[0] === 'tex' && one[2].kind === 'data')) ahead.push(one);
        else this._ops[rest++] = one;
      }
      this._ops.length = rest;
      this._dataSize = 0;
      this._sentAhead = true;
      this._send(ahead, '');
    };
    NativeWebGLRenderer.prototype._send = function (ops, f32B64) {
      try {
        return host.callSync('three', 'frame', String(this._rid), JSON.stringify(ops), f32B64) === true;
      } catch (e) {
        if (!this._sendFailed && g.console) g.console.error('Three.js: a part of the picture is too large to be drawn, or could not be sent: ' + (e && e.message || e));
        this._sendFailed = true;
        return false;
      }
    };

    // Changed spans of an existing attribute share the transform stream.
    // Replacements and skipped versions require complete data.
    NativeWebGLRenderer.prototype._instanceDelta = function (attribute, previous, version, size) {
      var ranges = attribute.updateRanges;
      var spans = null;
      if ((size === 16 || this._packedUpdates) && ranges && ranges.length && ranges.length <= 64 &&
          previous === attribute && version + 1 === attribute.version && attribute.itemSize === size) {
        var floats = 0;
        for (var i = 0; i < ranges.length; i++) {
          var span = ranges[i];
          if (!Number.isInteger(span.start) || !Number.isInteger(span.count) ||
              span.start < 0 || span.count <= 0 || span.start + span.count > attribute.array.length) {
            floats = Infinity;
            break;
          }
          floats += span.count;
        }
        if (floats < attribute.array.length && floats <= 65536) {
          var write = this._allocF32(floats);
          spans = [write];
          for (var j = 0; j < ranges.length; j++) {
            var range = ranges[j];
            spans.push(range.start, range.count);
            this._f32.set(attribute.array.subarray(range.start, range.start + range.count), write);
            write += range.count;
          }
        }
      }
      if (ranges && ranges.length) ranges.length = 0;
      return spans || encodeTypedArray(attribute.array).b64;
    };

    NativeWebGLRenderer.prototype.getContext = function () { return this._glStub; };
    NativeWebGLRenderer.prototype.getPixelRatio = function () { return this._dpr; };
    NativeWebGLRenderer.prototype.setPixelRatio = function (dpr) {
      var next = Math.max(0.5, Math.min(2, Number(dpr) || 1));
      if (next !== this._dpr) {
        this._dpr = next;
        this._sizeDirty = true;
      }
    };
    NativeWebGLRenderer.prototype.setSize = function (w, h, updateStyle) {
      var nw = Math.max(1, Math.floor(Number(w) || 1));
      var nh = Math.max(1, Math.floor(Number(h) || 1));
      this._w = nw;
      this._h = nh;
      if (this.domElement) {
        this.domElement.width = Math.round(nw * this._dpr);
        this.domElement.height = Math.round(nh * this._dpr);
        if (updateStyle !== false && this.domElement.style) {
          this.domElement.style.width = nw + 'px';
          this.domElement.style.height = nh + 'px';
        }
      }
      this._sizeDirty = true;
    };
    Object.defineProperty(NativeWebGLRenderer.prototype, 'outputEncoding', {
      enumerable: true,
      configurable: true,
      get: function () { return this.outputColorSpace === 'srgb-linear' ? 3000 : 3001; },
      set: function (enc) { this.outputColorSpace = enc === 3000 ? 'srgb-linear' : 'srgb'; },
    });
    NativeWebGLRenderer.prototype.getSize = function (target) {
      return (target || makeVec2(0, 0, Vec2Ctor)).set(this._w, this._h);
    };
    NativeWebGLRenderer.prototype.getDrawingBufferSize = function (target) {
      return (target || makeVec2(0, 0, Vec2Ctor)).set(Math.round(this._w * this._dpr), Math.round(this._h * this._dpr));
    };
    NativeWebGLRenderer.prototype.setClearColor = function (color, alpha) {
      this._clearColor = parseHexColor(color, ColorCtor);
      if (alpha !== undefined) this._clearAlpha = Number(alpha);
    };
    NativeWebGLRenderer.prototype.getClearColor = function (target) {
      return (target || makeColor(0, ColorCtor)).setHex(this._clearColor);
    };
    NativeWebGLRenderer.prototype.getClearAlpha = function () { return this._clearAlpha; };
    NativeWebGLRenderer.prototype.setClearAlpha = function (a) { this._clearAlpha = Number(a); };
    NativeWebGLRenderer.prototype.setViewport = function () {};
    NativeWebGLRenderer.prototype.setScissor = function () {};
    NativeWebGLRenderer.prototype.setScissorTest = function () {};
    NativeWebGLRenderer.prototype.clear = function () {};
    NativeWebGLRenderer.prototype.clearColor = function () {};
    NativeWebGLRenderer.prototype.clearDepth = function () {};
    NativeWebGLRenderer.prototype.clearStencil = function () {};
    NativeWebGLRenderer.prototype.resetState = function () {};
    NativeWebGLRenderer.prototype.setRenderTarget = function () {};
    NativeWebGLRenderer.prototype.getRenderTarget = function () { return null; };
    NativeWebGLRenderer.prototype.compile = function () {};
    NativeWebGLRenderer.prototype.compileAsync = function () { return Promise.resolve(); };
    NativeWebGLRenderer.prototype.forceContextLoss = function () {};
    NativeWebGLRenderer.prototype.setAnimationLoop = function (cb) {
      this._animCb = typeof cb === 'function' ? cb : null;
      if (this._animRafId) {
        g.cancelAnimationFrame(this._animRafId);
        this._animRafId = 0;
      }
      if (!this._animCb) return;
      var self = this;
      function tick(ts) {
        if (!self._animCb || self._disposed) return;
        self._animRafId = g.requestAnimationFrame(tick);
        self._animCb(ts);
      }
      this._animRafId = g.requestAnimationFrame(tick);
    };

    NativeWebGLRenderer.prototype._encodeUniformVal = function (v) {
      if (v === null || v === undefined) return null;
      var t = typeof v;
      if (t === 'number' || t === 'boolean' || t === 'string') return v;
      if (v.isVector2) return { $t: 'v2', v: [v.x, v.y] };
      if (v.isVector3) return { $t: 'v3', v: [v.x, v.y, v.z] };
      if (v.isVector4) return { $t: 'v4', v: [v.x, v.y, v.z, v.w] };
      if (v.isColor) return { $t: 'c', v: [v.r, v.g, v.b] };
      if (v.isMatrix3) return { $t: 'm3', v: Array.prototype.slice.call(v.elements) };
      if (v.isMatrix4) return { $t: 'm4', v: Array.prototype.slice.call(v.elements) };
      if (v.isTexture) return { $t: 'tex', v: this._syncTexture(v) };
      if (ArrayBuffer.isView(v)) {
        var enc = encodeTypedArray(v);
        return { $t: 'ta', tc: enc.tc, v: enc.b64 };
      }
      if (Array.isArray(v)) {
        var out = [];
        for (var i = 0; i < v.length; i++) out.push(this._encodeUniformVal(v[i]));
        return out;
      }
      return null;
    };

    // Given to a texture when it is first met, sent or not: two that were not sent yet are not the same one.
    NativeWebGLRenderer.prototype._texId = function (tex) {
      var id = this._texIds.get(tex);
      if (!id) {
        id = this._nextTexId++;
        this._texIds.set(tex, id);
        hookDispose(tex, 'tex');
      }
      return id;
    };

    NativeWebGLRenderer.prototype._uniformSig = function (v, depth) {
      if (v === null || v === undefined) return 'n';
      var t = typeof v;
      if (t === 'number' || t === 'boolean' || t === 'string') return String(v);
      if (v.isVector2) return 'v2:' + v.x + ',' + v.y;
      if (v.isVector3) return 'v3:' + v.x + ',' + v.y + ',' + v.z;
      if (v.isVector4) return 'v4:' + v.x + ',' + v.y + ',' + v.z + ',' + v.w;
      if (v.isColor) return 'c:' + v.r + ',' + v.g + ',' + v.b;
      if (v.isTexture) return 'tex:' + this._texId(v) + ':' + v.version;
      if (v.isMatrix3 || v.isMatrix4) return 'm:' + v.elements.join(',');
      if (ArrayBuffer.isView(v)) {
        var bytes = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
        var h1 = 0x811c9dc5;
        var h2 = 0x9e3779b1;
        for (var bi = 0; bi < bytes.length; bi++) {
          var b = bytes[bi];
          h1 = Math.imul(h1 ^ b, 0x01000193) >>> 0;
          h2 = Math.imul((h2 + b + (bi & 255)) >>> 0, 0x85ebca6b) >>> 0;
        }
        return 'ta:' + (v.constructor ? v.constructor.name : '') + ':' + bytes.length + ':' + h1 + ':' + h2;
      }
      if (Array.isArray(v)) {
        var d = depth || 0;
        if (d > 4) return 'arr:' + v.length;
        var parts = [];
        for (var ai = 0; ai < v.length; ai++) parts.push(this._uniformSig(v[ai], d + 1));
        return 'arr:' + v.length + ':' + parts.join('|');
      }
      return '';
    };

    NativeWebGLRenderer.prototype._syncTexture = function (tex) {
      if (!tex) return 0;
      var st = this._texState.get(tex);
      var img = tex.image;
      var hasCanvasCmds = !!(img && img.tagName === 'CANVAS' && img.__ctx2d && img.__ctx2d._cmds && img.__ctx2d._cmds.length > 0);
      var repeat = tex.repeat, offset = tex.offset;
      if (st && !hasCanvasCmds && st.version === tex.version && st.colorSpace === tex.colorSpace &&
          st.wrapS === tex.wrapS && st.wrapT === tex.wrapT && st.anisotropy === (tex.anisotropy || 1) &&
          st.rx === (repeat ? repeat.x : 1) && st.ry === (repeat ? repeat.y : 1) &&
          st.ox === (offset ? offset.x : 0) && st.oy === (offset ? offset.y : 0) &&
          st.minFilter === tex.minFilter && st.magFilter === tex.magFilter &&
          st.generateMipmaps === !!tex.generateMipmaps && st.flipY === !!tex.flipY) return st.id;
      var id = st ? st.id : this._texId(tex);

      var spec = {
        colorSpace: tex.colorSpace,
        wrapS: tex.wrapS,
        wrapT: tex.wrapT,
        repeat: tex.repeat ? [tex.repeat.x, tex.repeat.y] : [1, 1],
        offset: tex.offset ? [tex.offset.x, tex.offset.y] : [0, 0],
        minFilter: tex.minFilter,
        magFilter: tex.magFilter,
        generateMipmaps: !!tex.generateMipmaps,
        flipY: !!tex.flipY,
        premultiplyAlpha: !!tex.premultiplyAlpha,
        anisotropy: tex.anisotropy || 1,
      };
      if (img && img.tagName === 'CANVAS') {
        var pending = [];
        if (img.__ctx2d && img.__ctx2d._cmds && img.__ctx2d._cmds.length > 0) {
          pending = img.__ctx2d._cmds.splice(0, img.__ctx2d._cmds.length);
          // Drawn on the page's canvas too, which they were taken from (a canvas the app also
          // shows was blank there); marked as drawn on the Worker's copy once the frame that
          // draws them there has run (render).
          if (img.__softnNode && typeof g.__softnPushExtraOp === 'function') {
            var drawnOp = ['k2d', img.__softnNode, img.width, img.height, pending];
            g.__softnPushExtraOp(drawnOp);
            this._drawnOps.push(drawnOp);
          }
          if (typeof g.__softnClearCanvas2DDrawing === 'function') g.__softnClearCanvas2DDrawing(img.__ctx2d);
        }
        spec.kind = 'canvas';
        spec.cid = img.__softnNode || 0;
        spec.w = img.width || 256;
        spec.h = img.height || 256;
        spec.cmds = pending;
      } else if (tex.isDataTexture && img && !img.data && tex.userData && Number.isInteger(tex.userData.softnTextureId)) {
        spec.kind = 'studio';
        spec.slot = tex.userData.softnTextureId;
        spec.w = img.width;
        spec.h = img.height;
      } else if (tex.isDataTexture && img && !img.data && tex.userData && tex.userData.softnSurface) {
        // A named surface. The renderer draws its picture.
        spec.kind = 'surface';
        spec.surface = tex.userData.softnSurface;
      } else if (tex.isDataTexture && img && img.data) {
        var enc = encodeTypedArray(img.data);
        spec.kind = 'data';
        spec.w = img.width || 1;
        spec.h = img.height || 1;
        spec.tc = enc.tc;
        spec.b64 = enc.b64;
        spec.format = tex.format;
        spec.type = tex.type;
      } else if (img && img.tagName === 'IMG') {
        if (typeof g.__softnMirrorPicture === 'function') g.__softnMirrorPicture(img);
        var src = typeof img.getAttribute === 'function' ? img.getAttribute('src') : null;
        spec.kind = 'img';
        // By the name its picture was decoded under, the one a canvas draws it by: an image
        // asked for with CORS and on no page (every one TextureLoader makes) is 'cors:' and
        // its address, and asked for by its address alone it had no picture.
        var picRef = typeof g.__softnPictureRef === 'function' ? g.__softnPictureRef(img) : null;
        spec.ref = picRef || (img.__softnNode && img.isConnected ? 'node:' + img.__softnNode : (src || ''));
      } else {
        return 0;
      }

      this._pushData(['tex', id, spec], spec.kind === 'data' ? spec.b64.length : 0);
      // Do not retain the upload payload or pending canvas commands.
      this._texState.set(tex, {
        id:id, version:tex.version, colorSpace:spec.colorSpace, wrapS:spec.wrapS, wrapT:spec.wrapT,
        rx:spec.repeat[0], ry:spec.repeat[1], ox:spec.offset[0], oy:spec.offset[1],
        minFilter:spec.minFilter, magFilter:spec.magFilter, anisotropy:spec.anisotropy,
        generateMipmaps:spec.generateMipmaps, flipY:spec.flipY,
      });
      return id;
    };

    NativeWebGLRenderer.prototype._syncGeometry = function (geo, st) {
      if (!geo) return 0;
      if (!st) st = this._geoState.get(geo);
      // Shared by many meshes: looked at once a render.
      if (st && st.seq === this._renderSeq) return st.id;
      var id = st ? st.id : this._geoIds.get(geo);
      var attrs = geo.attributes || {};
      var attrNames = Object.keys(attrs);
      var dr = geo.drawRange || { start: 0, count: Infinity };
      var groups = geo.groups;
      var index = geo.index;
      var indexChanged = !st || st.index !== index || (index &&
        (st.indexVersion !== index.version || st.indexCount !== index.count || st.indexArray !== index.array));
      if (st && !indexChanged && st.start === dr.start && st.count === dr.count &&
          st.instanceCount === geo.instanceCount && st.attrCount === attrNames.length &&
          st.groups.length === (groups ? groups.length : 0)) {
        // Attribute identity matters: replacing a buffer does not have to
        // increment its version. Group ranges are editable in place too.
        var clean = true;
        for (var i = 0; i < attrNames.length; i++) {
          var key = attrNames[i], a = attrs[key], cached = st.attrVers[key];
          if (!a || !cached || cached.attr !== a || cached.array !== a.array || cached.normalized !== a.normalized ||
              cached.count !== a.count || cached.size !== a.itemSize ||
              cached.version !== (a.isInterleavedBufferAttribute && a.data ? a.data.version : a.version)) {
            clean = false;
            break;
          }
        }
        for (var j = 0; clean && j < st.groups.length; j++) {
          var before = st.groups[j], group = groups[j];
          clean = before[0] === group.start && before[1] === group.count && before[2] === group.materialIndex;
        }
        if (clean) {
          st.seq = this._renderSeq;
          return id;
        }
      }
      if (!id) {
        id = this._nextGeoId++;
        this._geoIds.set(geo, id);
        hookDispose(geo, 'geo');
      }

      var prevVers = st ? st.attrVers : Object.create(null);
      var nextVers = Object.create(null);
      var encAttrs = {};
      var hasAttrDelta = false;
      for (var ai = 0; ai < attrNames.length; ai++) {
        var name = attrNames[ai];
        var attr = attrs[name];
        if (!attr) continue;
        var ver = attr.isInterleavedBufferAttribute && attr.data ? attr.data.version : attr.version;
        var prior = prevVers[name];
        if (prior && prior.attr === attr && prior.array === attr.array && prior.normalized === attr.normalized &&
            prior.version === ver && prior.count === attr.count && prior.size === attr.itemSize) {
          nextVers[name] = prior;
          continue;
        }
        nextVers[name] = { attr:attr, array:attr.array, normalized:attr.normalized, version:ver, count:attr.count, size:attr.itemSize };
        hasAttrDelta = true;
        if (attr.isInterleavedBufferAttribute) {
          var unpacked = unpackInterleaved(attr);
          var uEnc = encodeTypedArray(unpacked);
          encAttrs[name] = {
            tc: uEnc.tc,
            b64: uEnc.b64,
            s: attr.itemSize,
            n: !!attr.normalized,
            inst: !!(attr.data && attr.data.isInstancedInterleavedBuffer),
            mpa: (attr.data && attr.data.meshPerAttribute) || 1,
          };
        } else if (attr.array) {
          var aEnc = encodeTypedArray(attr.array);
          encAttrs[name] = {
            tc: aEnc.tc,
            b64: aEnc.b64,
            s: attr.itemSize,
            n: !!attr.normalized,
            inst: !!attr.isInstancedBufferAttribute,
            mpa: attr.meshPerAttribute || 1,
          };
        }
      }

      var spec = {
        instanced: !!geo.isInstancedBufferGeometry,
        drawRange: [dr.start, dr.count === Infinity ? 2147483647 : dr.count],
      };
      if (hasAttrDelta) spec.attrs = encAttrs;
      if (st) for (var oldName in prevVers) {
        if (!nextVers[oldName]) (spec.removed || (spec.removed = [])).push(oldName);
      }
      if (indexChanged) {
        if (geo.index && geo.index.array) {
          spec.index = encodeTypedArray(geo.index.array);
        } else {
          spec.index = null;
        }
      }
      if ((groups && groups.length > 0) || (st && st.groups.length)) {
        var grps = [];
        for (var gi = 0; groups && gi < groups.length; gi++) {
          grps.push([geo.groups[gi].start, geo.groups[gi].count, geo.groups[gi].materialIndex]);
        }
        spec.groups = grps;
      }
      if (geo.isInstancedBufferGeometry && typeof geo.instanceCount === 'number' && geo.instanceCount !== Infinity) {
        spec.instanceCount = geo.instanceCount;
      }
      // The host computes ordinary mesh bounds from the received vertices.
      // Caching an inferred sphere here would replay stale bounds after a
      // position edit. Keep explicit bounds and custom instanced methods.
      if (geo.isInstancedBufferGeometry && !geo.boundingSphere && typeof geo.computeBoundingSphere === 'function') {
        try { geo.computeBoundingSphere(); } catch (_) {}
      }
      if (geo.boundingSphere && geo.boundingSphere.center && isFinite(geo.boundingSphere.radius)) {
        var bsc = geo.boundingSphere.center;
        if (isFinite(bsc.x) && isFinite(bsc.y) && isFinite(bsc.z)) {
          spec.bs = [bsc.x, bsc.y, bsc.z, geo.boundingSphere.radius];
        }
      }

      var size = spec.index ? spec.index.b64.length : 0;
      for (var sized in encAttrs) size += encAttrs[sized].b64.length;
      if (size >= DATA_PORTION && hasAttrDelta) {
        for (var single in encAttrs) {
          var alone = {};
          alone[single] = encAttrs[single];
          this._pushData(['geo', id, { instanced: spec.instanced, drawRange: spec.drawRange, attrs: alone }], alone[single].b64.length);
        }
        delete spec.attrs;
        size = spec.index ? spec.index.b64.length : 0;
      }
      this._pushData(['geo', id, spec], size);
      this._geoState.set(geo, {
        id:id, seq:this._renderSeq, start:dr.start, count:dr.count, instanceCount:geo.instanceCount,
        attrCount:attrNames.length, attrVers:nextVers, groups:spec.groups || [],
        index:index, indexVersion:index && index.version, indexCount:index && index.count, indexArray:index && index.array,
      });
      return id;
    };

    NativeWebGLRenderer.prototype._syncMaterial = function (mat, previous, st) {
      if (!mat) return 0;
      if (Array.isArray(mat)) {
        // Preserve the previous immutable ID list while every slot still
        // points to the same material. Each material remains live and editable.
        var arr = Array.isArray(previous) && previous.length === mat.length ? null : new Array(mat.length);
        for (var i = 0; i < mat.length; i++) {
          var item = this._syncMaterial(mat[i], previous && previous[i]);
          if (!arr && previous[i] !== item) arr = previous.slice();
          if (arr) arr[i] = item;
        }
        return arr || previous;
      }
      if (!st) st = this._matState.get(mat);
      // Shared by many meshes: looked at once a render (its textures and uniforms with it).
      if (st && st.seq === this._renderSeq) return st.id;
      var id = st ? st.id : this._matIds.get(mat);
      var isShader = !!mat.isShaderMaterial;
      var mapId = mat.map ? this._syncTexture(mat.map) : 0;
      var alphaMapId = mat.alphaMap ? this._syncTexture(mat.alphaMap) : 0;
      var emissiveMapId = mat.emissiveMap ? this._syncTexture(mat.emissiveMap) : 0;
      var normalMapId = mat.normalMap ? this._syncTexture(mat.normalMap) : 0;
      var roughnessMapId = mat.roughnessMap ? this._syncTexture(mat.roughnessMap) : 0;
      var metalnessMapId = mat.metalnessMap ? this._syncTexture(mat.metalnessMap) : 0;
      var aoMapId = mat.aoMap ? this._syncTexture(mat.aoMap) : 0;
      var ns = normalMapId && mat.normalScale;

      var c = mat.color;
      var em = mat.emissive;
      var defSig = '';
      if (isShader && mat.defines) {
        var dKeys = Object.keys(mat.defines);
        for (var dki = 0; dki < dKeys.length; dki++) {
          defSig += dKeys[dki] + '=' + mat.defines[dKeys[dki]] + ';';
        }
      }
      // How it mixes with what lies behind it. Only a material that says more than its blending needs a longer word.
      var plainBlend = mat.blending !== 5 && !mat.premultipliedAlpha && mat.colorWrite !== false &&
        (mat.depthFunc === 3 || typeof mat.depthFunc !== 'number');
      var blend = plainBlend ? mat.blending : [mat.blending, mat.blendSrc, mat.blendDst, mat.blendEquation,
        mat.blendSrcAlpha, mat.blendDstAlpha, mat.blendEquationAlpha, mat.premultipliedAlpha ? 1 : 0,
        mat.colorWrite === false ? 0 : 1, mat.depthFunc].join();
      // This runs once per material per frame inside ZIPP. Compare numeric
      // fields directly instead of formatting six channels and building a
      // long string even when a material did not change.
      var flags = (mat.transparent ? 1 : 0) | (mat.vertexColors ? 2 : 0) |
        (mat.wireframe ? 4 : 0) | (mat.depthWrite ? 8 : 0) | (mat.depthTest ? 16 : 0) |
        (mat.toneMapped ? 32 : 0) | (mat.fog ? 64 : 0) | (mat.visible ? 128 : 0) |
        (mat.polygonOffset ? 256 : 0) | (mat.flatShading ? 512 : 0) | (mat.sizeAttenuation ? 1024 : 0);
      if (id && st && st.flags === flags && st.version === mat.version && st.defSig === defSig &&
          st.mapId === mapId && st.alphaMapId === alphaMapId && st.emissiveMapId === emissiveMapId &&
          st.normalMapId === normalMapId && st.roughnessMapId === roughnessMapId && st.metalnessMapId === metalnessMapId && st.aoMapId === aoMapId &&
          st.clearcoat === mat.clearcoat && st.coatRoughness === mat.clearcoatRoughness &&
          st.nsx === (ns ? ns.x : 0) && st.nsy === (ns ? ns.y : 0) &&
          st.r === (c && c.r) && st.g === (c && c.g) && st.b === (c && c.b) &&
          st.er === (em && em.r) && st.eg === (em && em.g) && st.eb === (em && em.b) &&
          st.emissiveIntensity === mat.emissiveIntensity && st.roughness === mat.roughness &&
          st.metalness === mat.metalness && st.opacity === mat.opacity && st.side === mat.side &&
          st.blending === blend && st.size === mat.size && st.linewidth === mat.linewidth &&
          st.offsetFactor === mat.polygonOffsetFactor && st.offsetUnits === mat.polygonOffsetUnits &&
          st.alphaTest === mat.alphaTest && st.dash === mat.dashSize && st.gap === mat.gapSize && st.scale === mat.scale) {
        if (isShader && mat.uniforms) {
          // Check only shader uniforms for incremental updates
          var uKeys = Object.keys(mat.uniforms);
          var changedU = null;
          for (var ui = 0; ui < uKeys.length; ui++) {
            var uk = uKeys[ui];
            var uEntry = mat.uniforms[uk];
            if (!uEntry) continue;
            var uSig = this._uniformSig(uEntry.value);
            if (st.uSigs[uk] !== uSig) {
              st.uSigs[uk] = uSig;
              if (!changedU) changedU = {};
              changedU[uk] = this._encodeUniformVal(uEntry.value);
            }
          }
          if (changedU) this._ops.push(['mu', id, changedU]);
        }
        st.seq = this._renderSeq;
        return id;
      }

      if (!id) {
        id = this._nextMatId++;
        this._matIds.set(mat, id);
        hookDispose(mat, 'mat');
      }

      var spec = {
        type: materialTypeOf(mat),
        opacity: mat.opacity,
        transparent: !!mat.transparent,
        side: mat.side,
        vertexColors: !!mat.vertexColors,
        depthWrite: !!mat.depthWrite,
        depthTest: !!mat.depthTest,
        toneMapped: !!mat.toneMapped,
        blending: mat.blending,
        fog: mat.fog !== false,
        visible: mat.visible !== false,
      };
      if (!plainBlend || (st && typeof st.blending === 'string')) {
        spec.premultipliedAlpha = !!mat.premultipliedAlpha;
        spec.colorWrite = mat.colorWrite !== false;
        if (typeof mat.depthFunc === 'number') spec.depthFunc = mat.depthFunc;
        if (mat.blending === 5) {
          spec.blendSrc = mat.blendSrc;
          spec.blendDst = mat.blendDst;
          spec.blendEquation = mat.blendEquation;
          // Null means: as the colours.
          spec.blendSrcAlpha = mat.blendSrcAlpha;
          spec.blendDstAlpha = mat.blendDstAlpha;
          spec.blendEquationAlpha = mat.blendEquationAlpha;
        }
      }
      if (c) spec.color = [c.r, c.g, c.b];
      if (em) spec.emissive = [em.r, em.g, em.b];
      if (typeof mat.emissiveIntensity === 'number') spec.emissiveIntensity = mat.emissiveIntensity;
      if (typeof mat.roughness === 'number') spec.roughness = mat.roughness;
      if (typeof mat.metalness === 'number') spec.metalness = mat.metalness;
      if (typeof mat.wireframe === 'boolean') spec.wireframe = mat.wireframe;
      // What is not set is left out, unless it was set before: then it is taken off again.
      if (typeof mat.alphaTest === 'number' && (mat.alphaTest > 0 || (st && st.alphaTest > 0))) spec.alphaTest = mat.alphaTest;
      if (typeof mat.size === 'number') spec.size = mat.size;
      if (typeof mat.sizeAttenuation === 'boolean') spec.sizeAttenuation = mat.sizeAttenuation;
      if (typeof mat.polygonOffset === 'boolean') spec.polygonOffset = mat.polygonOffset;
      if (typeof mat.polygonOffsetFactor === 'number') spec.polygonOffsetFactor = mat.polygonOffsetFactor;
      if (typeof mat.polygonOffsetUnits === 'number') spec.polygonOffsetUnits = mat.polygonOffsetUnits;
      if (typeof mat.linewidth === 'number') spec.linewidth = mat.linewidth;
      if (typeof mat.dashSize === 'number') spec.dashSize = mat.dashSize;
      if (typeof mat.gapSize === 'number') spec.gapSize = mat.gapSize;
      if (typeof mat.scale === 'number') spec.scale = mat.scale;
      if (typeof mat.flatShading === 'boolean') spec.flatShading = mat.flatShading;
      if (mapId) spec.map = mapId; else if ('map' in mat) spec.map = 0;
      if (alphaMapId || (st && st.alphaMapId)) spec.alphaMap = alphaMapId;
      if (emissiveMapId || (st && st.emissiveMapId)) spec.emissiveMap = emissiveMapId;
      if (normalMapId || (st && st.normalMapId)) spec.normalMap = normalMapId;
      if (roughnessMapId || (st && st.roughnessMapId)) spec.roughnessMap = roughnessMapId;
      if (metalnessMapId || (st && st.metalnessMapId)) spec.metalnessMap = metalnessMapId;
      if (aoMapId || (st && st.aoMapId)) spec.aoMap = aoMapId;
      if (ns) spec.normalScale = [ns.x, ns.y];
      if (typeof mat.clearcoat === 'number') {
        spec.clearcoat = mat.clearcoat;
        spec.clearcoatRoughness = mat.clearcoatRoughness;
      }

      var uSigs = Object.create(null);
      if (isShader) {
        spec.vertexShader = mat.vertexShader;
        spec.fragmentShader = mat.fragmentShader;
        if (mat.defines) spec.defines = mat.defines;
        if (mat.extensions) spec.extensions = mat.extensions;
        if (mat.glslVersion) spec.glslVersion = mat.glslVersion;
        if (typeof mat.lights === 'boolean') spec.lights = mat.lights;
        if (typeof mat.clipping === 'boolean') spec.clipping = mat.clipping;
        if (mat.uniforms) {
          var encU = {};
          var keys = Object.keys(mat.uniforms);
          for (var k = 0; k < keys.length; k++) {
            var kn = keys[k];
            var uv = mat.uniforms[kn] ? mat.uniforms[kn].value : null;
            uSigs[kn] = this._uniformSig(uv);
            encU[kn] = this._encodeUniformVal(uv);
          }
          spec.uniforms = encU;
        }
      }

      this._ops.push(['mat', id, spec]);
      this._matState.set(mat, {
        id:id, flags:flags, version:mat.version, defSig:defSig, uSigs:uSigs, seq:this._renderSeq,
        mapId:mapId, alphaMapId:alphaMapId, emissiveMapId:emissiveMapId,
        normalMapId:normalMapId, roughnessMapId:roughnessMapId, metalnessMapId:metalnessMapId, aoMapId:aoMapId,
        clearcoat:mat.clearcoat, coatRoughness:mat.clearcoatRoughness,
        nsx:ns ? ns.x : 0, nsy:ns ? ns.y : 0,
        r:c && c.r, g:c && c.g, b:c && c.b, er:em && em.r, eg:em && em.g, eb:em && em.b,
        emissiveIntensity:mat.emissiveIntensity, roughness:mat.roughness, metalness:mat.metalness,
        opacity:mat.opacity, side:mat.side, blending:blend, size:mat.size, linewidth:mat.linewidth,
        offsetFactor:mat.polygonOffsetFactor, offsetUnits:mat.polygonOffsetUnits, alphaTest:mat.alphaTest,
        dash:mat.dashSize, gap:mat.gapSize, scale:mat.scale,
      });
      return id;
    };

    NativeWebGLRenderer.prototype._syncObject = function (obj) {
      if (!obj) return 0;
      var st = this._objState.get(obj);
      var id = st && st.id;
      var kind = st ? st.kind : objectKindOf(obj);
      var meta = st && st.meta;

      // Shared resources need a full comparison only for their first draw
      // in this frame. Disposal invalidates the corresponding WeakMap entry.
      var geometry = obj.geometry, material = obj.material, geoId, matId;
      if (geometry) {
        var geo = this._geoState.get(geometry);
        geoId = geo && geo.seq === this._renderSeq ? geo.id : this._syncGeometry(geometry, geo);
      }
      if (material) {
        var mat = this._matState.get(material);
        matId = mat && mat.seq === this._renderSeq ? mat.id : this._syncMaterial(material, meta && meta.mat, mat);
      }
      var targetId = 0;
      if ((obj.isDirectionalLight || obj.isSpotLight) && obj.target) {
        targetId = this._syncObject(obj.target);
      }

      if (!st) {
        id = this._nextObjId++;
        this._objIds.set(obj, id);
        this._objById[id] = obj;
        if (obj.isInstancedMesh || (obj.userData && obj.userData.softnStreamed === true)) {
          hookDispose(obj, 'obj');
        }
        obj._snThreeRid = this._rid;
        obj._snThreeId = id;
        st = { id: id, kind: kind, xf: null, ch: null, meta: null, camSig: '', sceneSig: '' };
        this._objState.set(obj, st);
      }
      st.seen = this._renderSeq;

      // Compare the last transmitted fields directly. This avoids formatting
      // each mesh and copying glTF sources into a string on every frame.
      // Keep the extra light parameters separate.
      var lightSig = '';
      if (obj.isLight) {
        lightSig += '|L:' + (obj.color ? obj.color.r.toFixed(4) + ',' + obj.color.g.toFixed(4) + ',' + obj.color.b.toFixed(4) : '') +
          '|' + obj.intensity + '|' + targetId;
        if (obj.isHemisphereLight && obj.groundColor) {
          lightSig += '|G:' + obj.groundColor.r.toFixed(4) + ',' + obj.groundColor.g.toFixed(4) + ',' + obj.groundColor.b.toFixed(4);
        }
        if (obj.isPointLight || obj.isSpotLight) {
          lightSig += '|D:' + obj.distance + '|' + obj.decay + '|' + (obj.angle || 0) + '|' + (obj.penumbra || 0);
        }
        if (obj.shadow && obj.shadow.camera) {
          var sc = obj.shadow.camera;
          lightSig += '|S:' + obj.shadow.mapSize.width + 'x' + obj.shadow.mapSize.height + '|' +
            obj.shadow.bias + '|' + obj.shadow.normalBias + '|' + obj.shadow.radius + '|' +
            sc.left + ',' + sc.right + ',' + sc.top + ',' + sc.bottom + ',' + sc.near + ',' + sc.far;
        }
      }

      if (!meta || meta.geo !== geoId || meta.mat !== matId || st.lightSig !== lightSig ||
          meta.castShadow !== !!obj.castShadow || meta.receiveShadow !== !!obj.receiveShadow ||
          meta.frustumCulled !== (obj.frustumCulled !== false) || meta.renderOrder !== (obj.renderOrder || 0) ||
          meta.layersMask !== (obj.layers ? obj.layers.mask : 1) || meta.src !== (obj._snGltfSrc || undefined)) {
        var spec = {
          castShadow: !!obj.castShadow,
          receiveShadow: !!obj.receiveShadow,
          frustumCulled: obj.frustumCulled !== false,
          renderOrder: obj.renderOrder || 0,
          visible: obj.visible !== false,
          layersMask: obj.layers ? obj.layers.mask : 1,
        };
        if (geoId) spec.geo = geoId;
        if (matId) spec.mat = matId;
        if (obj._snGltfSrc) spec.src = obj._snGltfSrc;
        if (obj.isInstancedMesh) {
          spec.cap = obj.instanceMatrix ? Math.max(1, obj.instanceMatrix.count | 0) : Math.max(1, obj.count | 0);
          spec.count = obj.count | 0;
        }
        if (obj.isPerspectiveCamera) {
          spec.fov = obj.fov; spec.aspect = obj.aspect; spec.near = obj.near; spec.far = obj.far;
        } else if (obj.isOrthographicCamera) {
          spec.left = obj.left; spec.right = obj.right; spec.top = obj.top; spec.bottom = obj.bottom;
          spec.near = obj.near; spec.far = obj.far;
        }
        if (obj.isLight) {
          spec.color = colorTriplet(obj.color);
          spec.intensity = obj.intensity;
          if (obj.isHemisphereLight) spec.groundColor = colorTriplet(obj.groundColor);
          if (obj.isPointLight || obj.isSpotLight) {
            spec.distance = obj.distance;
            spec.decay = obj.decay;
          }
          if (obj.isSpotLight) {
            spec.angle = obj.angle;
            spec.penumbra = obj.penumbra;
          }
          if (targetId) spec.targetId = targetId;
          if (obj.shadow) {
            var shSpec = {
              mapSize: [obj.shadow.mapSize.width, obj.shadow.mapSize.height],
              bias: obj.shadow.bias,
              normalBias: obj.shadow.normalBias,
              radius: obj.shadow.radius,
            };
            if (obj.shadow.camera && obj.shadow.camera.isOrthographicCamera) {
              shSpec.cam = {
                left: obj.shadow.camera.left,
                right: obj.shadow.camera.right,
                top: obj.shadow.camera.top,
                bottom: obj.shadow.camera.bottom,
                near: obj.shadow.camera.near,
                far: obj.shadow.camera.far,
              };
            }
            spec.shadow = shSpec;
          }
        }
        this._ops.push(['obj', id, kind, spec]);
        st.meta = spec;
        st.lightSig = lightSig;
      }

      // One initial cloth topology followed by bounded pin/collider controls.
      if (this.softnBackend === 'webgpu') {
        var cloth = obj.userData && obj.userData.softnCloth;
        if (cloth && cloth.frame && st.clothFrame !== cloth.frame) {
          this._ops.push(['cloth',id,st.clothTopology === cloth.topology ? null : cloth.topology,cloth.frame]);
          st.clothTopology = cloth.topology;
          st.clothFrame = cloth.frame;
        } else if (!cloth && st.clothTopology) {
          this._ops.push(['cloth',id,null,null]);
          st.clothTopology = st.clothFrame = null;
        }
      }
      // The glTF hierarchy and GPU skin live in the native renderer. A guest
      // can drive its clip clock, or provide local joint transforms, without
      // mirroring a skinned vertex buffer across the VM every frame.
      if (kind === 'GLTF' && obj.userData && obj.userData.playback) {
        var playback = obj.userData.playback;
        var pose = playback.pose;
        var skinDetail = obj.userData.skinDetail || 0;
        if (skinDetail !== (st.skinDetail || 0)) {
          this._ops.push(['gd', id, skinDetail]);
          st.skinDetail = skinDetail;
        }
        if (playback.time !== st.time || playback.clip !== st.clip || pose !== st.pose) {
          // An authored pose has no worker-side clock. A held pose needs
          // no traffic. Sparse edits can update only the affected joints.
          var changedPose = null;
          if (playback.clip === -1 && st.clip === -1 && Array.isArray(pose) && st.pose &&
              pose.length === st.pose.length && pose.length <= 256) {
            changedPose = [];
            for (var qi=0; qi<pose.length; qi++) {
              var qNew = pose[qi], qOld = st.pose[qi];
              if (!qNew || !qOld || qNew[0] !== qOld[0]) { changedPose=null; break; }
              if (qNew===qOld) continue;
              var samePose = qNew.length===qOld.length;
              for (var qk=1; samePose && qk<qNew.length; qk++) samePose=qNew[qk]===qOld[qk];
              if (!samePose) {
                if (changedPose.length+1>pose.length*.6) { changedPose=null; break; }
                changedPose.push([qi,qNew]);
              }
            }
          }
          if (!changedPose) this._ops.push(['ga', id, playback.clip, playback.time, pose]);
          else if (changedPose.length) this._ops.push(['gp', id, playback.time, changedPose]);
          st.time = playback.time;
          st.clip = playback.clip;
          st.pose = pose;
        }
      }

      // Transform delta (packed directly into Float32Array staging buffer)
      var vis = obj.visible !== false ? 1 : 0;
      if (obj.matrixAutoUpdate !== false) {
        var p = obj.position, q = obj.quaternion, s = obj.scale;
        var prev = st.xf;
        var initial = !prev || prev.length !== 11;
        var moved = initial || prev[0] !== p.x || prev[1] !== p.y || prev[2] !== p.z;
        var turned = initial || prev[3] !== q.x || prev[4] !== q.y || prev[5] !== q.z || prev[6] !== q.w;
        var scaled = initial || prev[7] !== s.x || prev[8] !== s.y || prev[9] !== s.z;
        if ((moved || turned || scaled || prev[10] !== vis) &&
            (!moved || (Math.abs(p.x) <= MAX_F32 && Math.abs(p.y) <= MAX_F32 && Math.abs(p.z) <= MAX_F32)) &&
            (!turned || (Math.abs(q.x) <= MAX_F32 && Math.abs(q.y) <= MAX_F32 && Math.abs(q.z) <= MAX_F32 && Math.abs(q.w) <= MAX_F32)) &&
            (!scaled || (Math.abs(s.x) <= MAX_F32 && Math.abs(s.y) <= MAX_F32 && Math.abs(s.z) <= MAX_F32))) {
          var off;
          if (initial || !this._packedUpdates) {
            // New objects, manual-to-automatic transitions and older hosts
            // always get the complete transform.
            moved = turned = scaled = true;
            off = this._allocF32(10);
            this._ops.push(['xf', id, 0, off, vis]);
            if (initial) prev = st.xf = new Array(11);
          } else {
            // Group adjacent updates without crossing another operation.
            // The low four bits carry position, rotation, scale and visibility.
            off = this._allocF32((moved ? 3 : 0) + (turned ? 4 : 0) + (scaled ? 3 : 0));
            var tail = this._ops[this._ops.length - 1];
            if (!tail || tail[0] !== 'xd' || tail.length >= 258) {
              tail = ['xd', off];
              this._ops.push(tail);
            }
            tail.push(id * 16 + (moved ? 1 : 0) + (turned ? 2 : 0) + (scaled ? 4 : 0) + vis * 8);
          }
          var f = this._f32;
          if (moved) {
            f[off++] = prev[0] = p.x; f[off++] = prev[1] = p.y; f[off++] = prev[2] = p.z;
          }
          if (turned) {
            f[off++] = prev[3] = q.x; f[off++] = prev[4] = q.y; f[off++] = prev[5] = q.z; f[off++] = prev[6] = q.w;
          }
          if (scaled) {
            f[off++] = prev[7] = s.x; f[off++] = prev[8] = s.y; f[off++] = prev[9] = s.z;
          }
          prev[10] = vis;
        }
      } else {
        var el = obj.matrix.elements;
        var mFinite = true;
        for (var mf = 0; mf < 16; mf++) {
          if (!isFinite(el[mf])) { mFinite = false; break; }
        }
        var prevM = st.xf;
        var mChanged = mFinite && (!prevM || prevM.length !== 17 || prevM[16] !== vis);
        if (mFinite && !mChanged) {
          for (var mi = 0; mi < 16; mi++) {
            if (prevM[mi] !== el[mi]) { mChanged = true; break; }
          }
        }
        if (mChanged) {
          var mOff = this._allocF32(16);
          this._f32.set(el, mOff);
          this._ops.push(['xf', id, 1, mOff, vis]);
          if (!prevM || prevM.length !== 17) prevM = st.xf = new Array(17);
          for (var mj = 0; mj < 16; mj++) prevM[mj] = el[mj];
          prevM[16] = vis;
        }
      }

      // Camera projection delta
      if (obj.isPerspectiveCamera) {
        var pcSig = obj.fov + '|' + obj.aspect + '|' + obj.near + '|' + obj.far + '|' + obj.zoom;
        if (st.camSig !== pcSig) {
          this._ops.push(['cam', id, { fov: obj.fov, aspect: obj.aspect, near: obj.near, far: obj.far, zoom: obj.zoom }]);
          st.camSig = pcSig;
        }
      } else if (obj.isOrthographicCamera) {
        var ocSig = obj.left + '|' + obj.right + '|' + obj.top + '|' + obj.bottom + '|' + obj.near + '|' + obj.far + '|' + obj.zoom;
        if (st.camSig !== ocSig) {
          this._ops.push(['cam', id, { left: obj.left, right: obj.right, top: obj.top, bottom: obj.bottom, near: obj.near, far: obj.far, zoom: obj.zoom }]);
          st.camSig = ocSig;
        }
      }

      // Scene background & fog delta
      if (obj.isScene) {
        var bg = obj.background;
        var bgTexId = bg && bg.isTexture ? this._syncTexture(bg) : 0;
        var bgSig = !bg ? 'n' : bg.isColor ? 'c:' + bg.r + ',' + bg.g + ',' + bg.b : bgTexId ? 't:' + bgTexId : 'n';
        var fg = obj.fog;
        var fgSig = !fg ? 'n' : fg.isFogExp2
          ? 'e:' + fg.color.r + ',' + fg.color.g + ',' + fg.color.b + ',' + fg.density
          : 'l:' + fg.color.r + ',' + fg.color.g + ',' + fg.color.b + ',' + fg.near + ',' + fg.far;
        var bloom = obj.userData && Number.isFinite(obj.userData.softnBloom) ? Math.min(2, Math.max(0, obj.userData.softnBloom)) : 0;
        var ao = obj.userData && Number.isFinite(obj.userData.softnOcclusion) ? Math.min(2, Math.max(0, obj.userData.softnOcclusion)) : 0;
        var sky = obj.userData && obj.userData.softnEnvironment;
        var mirrors = obj.userData && Number.isInteger(obj.userData.softnReflectionPlanes) ? obj.userData.softnReflectionPlanes : 4;
        var lens = obj.userData && obj.userData.softnLens;
        var optics = lens ? { exposure:lens.exposure, saturation:lens.saturation, contrast:lens.contrast,
          warmth:lens.warmth, vignette:lens.vignette, filmic:lens.filmic, antialias:lens.antialias, edges:lens.edges, supersample:lens.supersample,
          aperture:lens.aperture, focusDistance:lens.focusDistance, focusRange:lens.focusRange,
          reflections:lens.reflections, reflectionDistance:lens.reflectionDistance, reflectionHeight:lens.reflectionHeight,
          occlusionRadius:lens.occlusionRadius, mist:lens.mist, mistColor:lens.mistColor, mistHeight:lens.mistHeight,
          mistFalloff:lens.mistFalloff, mistDistance:lens.mistDistance, scattering:lens.scattering,
          sunScattering:lens.sunScattering, contactShadows:lens.contactShadows, contactDistance:lens.contactDistance,
          toneMapping:lens.toneMapping, autoExposure:lens.autoExposure, motionBlur:lens.motionBlur,
          sharpen:lens.sharpen, grain:lens.grain, fringe:lens.fringe } : null;
        var skySig = sky ? '|' + sky.preset + '|' + sky.intensity + '|' + sky.rotation + '|' + sky.background + (sky.sky ? '|' + JSON.stringify(sky.sky) : '') : '';
        var fast = !!(obj.userData && obj.userData.softnFast === true);
        var prepare = !!(obj.userData && obj.userData.softnRetainFrame === true);
        var culling = !!(obj.userData && obj.userData.softnGPUCulling === true);
        var scSig = bgSig + '|' + fgSig + '|' + bloom + '|' + ao + '|' + mirrors + '|' + fast + '|' + prepare + '|' + culling + skySig;
        if (optics) scSig += '|' + JSON.stringify(optics);
        if (st.sceneSig !== scSig || st.skyData !== (sky && sky.rgbe)) {
          var scSpec = { bloom: bloom, ao:ao, mirrors:mirrors, lens:optics, fast:fast, prepare:prepare, gpuCulling:culling };
          // Animated focus must not reload a 512 x 256 HDR panorama each frame.
          if (st.skySig !== skySig || st.skyData !== (sky && sky.rgbe)) {
            st.skyData = sky && sky.rgbe;
            st.skySig = skySig;
            scSpec.sky = sky || null;
          }
          if (!bg) scSpec.bg = null;
          else if (bg.isColor) scSpec.bg = { t: 'c', v: [bg.r, bg.g, bg.b] };
          else if (bgTexId) scSpec.bg = { t: 'tex', v: bgTexId };
          if (!fg) scSpec.fog = null;
          else if (fg.isFogExp2) scSpec.fog = { t: 'exp2', c: [fg.color.r, fg.color.g, fg.color.b], d: fg.density };
          else scSpec.fog = { t: 'linear', c: [fg.color.r, fg.color.g, fg.color.b], near: fg.near, far: fg.far };
          this._ops.push(['scene', id, scSpec]);
          st.sceneSig = scSig;
        }
        // Drifting clouds move every frame. They must not send the lens,
        // the fog and the background again each time.
        var look = sky && sky.sky && obj.userData.softnSky;
        if (look && look.length === 16) {
          var lookNow = Array.prototype.slice.call(look), lookSig = lookNow.join();
          if (st.skyLook !== lookSig) {
            st.skyLook = lookSig;
            this._ops.push(['skyLook', id, lookNow]);
          }
        }
      }

      // InstancedMesh matrices / colors delta
      if (obj.isInstancedMesh) {
        // The worker retains both buffers. A colour animation, transform
        // update or change in visible count only needs its own delta.
        var matrix = obj.instanceMatrix, tint = obj.instanceColor;
        var sameMatrix = matrix === st.imMatrix && (!matrix || matrix.array === st.imMatrixArray);
        var sameTint = tint === st.imColor && (!tint || tint.array === st.imColorArray);
        var matrixChanged = !sameMatrix || (matrix && matrix.version !== st.imVer);
        var colorChanged = !sameTint || (tint && tint.version !== st.icVer);
        // The geometry state object changes only when a geometry update is
        // sent. A new shape can move the whole batch outside its old bounds
        // even when the count and every instance matrix are unchanged.
        var shape = geometry && this._geoState.get(geometry);
        var boundsChanged = st.imShape && shape !== st.imShape;
        if (st.imCount !== obj.count || matrixChanged || colorChanged || boundsChanged) {
          var matrices = matrixChanged && matrix ?
            this._instanceDelta(matrix, sameMatrix && st.imMatrix, st.imVer, 16) : '';
          // Empty means unchanged, null explicitly drops a previous tint.
          var colours = colorChanged && tint ?
            this._instanceDelta(tint, sameTint && st.imColor, st.icVer, 3) :
            (colorChanged && st.imColor ? null : '');
          var instanceOp = ['im', id, obj.count | 0, matrices, colours];
          if (boundsChanged) instanceOp.push(true);
          this._ops.push(instanceOp);
          st.imShape = shape;
          st.imMatrixArray = matrix && matrix.array;
          st.imColorArray = tint && tint.array;
          st.imCount = obj.count;
          st.imMatrix = obj.instanceMatrix;
          st.imVer = obj.instanceMatrix && obj.instanceMatrix.version;
          st.imColor = obj.instanceColor;
          st.icVer = obj.instanceColor && obj.instanceColor.version;
        }
        // Positions and colours change independently of LOD history slots.
        var lod = obj.userData && obj.userData.softnLOD;
        if (lod !== st.imLOD || (lod && lod.version !== st.imLODVersion)) {
          this._ops.push(['lod', id, lod ? lod.owner : 0, lod ? lod.bias : 0, lod ? lod.ids.slice() : []]);
          st.imLOD = lod;
          st.imLODVersion = lod && lod.version;
        }
      }

      // Children hierarchy delta
      var children = obj.children;
      if (children && children.length > 0) {
        var prevCh = st.ch;
        var cids = !prevCh || prevCh.length !== children.length ? new Array(children.length) : null;
        for (var ci = 0; ci < children.length; ci++) {
          var child = this._syncObject(children[ci]);
          if (!cids && prevCh[ci] !== child) cids = prevCh.slice();
          if (cids) cids[ci] = child;
        }
        if (cids) {
          this._ops.push(['ch', id, cids]);
          st.ch = cids;
        }
      } else if (st.ch && st.ch.length > 0) {
        this._ops.push(['ch', id, []]);
        st.ch = [];
      }

      return id;
    };

    NativeWebGLRenderer.prototype.render = function (scene, camera) {
      if (this._disposed || !scene || !camera) return;
      this._ops.length = 0;
      this._f32Pos = 0;
      this._drawnOps.length = 0;
      this._dataSize = 0;
      this._sentAhead = false;
      this._renderSeq++;

      var cid = this.domElement && this.domElement.__softnNode ? this.domElement.__softnNode : 0;
      if (cid > 0 && cid !== this._canvasIdSent) {
        this._canvasIdSent = cid;
        this._ops.push(['cid', cid]);
      }
      if (this._sizeDirty) {
        this._sizeDirty = false;
        this._ops.push(['rs', this._w, this._h, this._dpr]);
      }
      var cfgSig = this.toneMapping + '|' + this.toneMappingExposure + '|' + this.outputColorSpace + '|' +
        (this.shadowMap.enabled ? 1 : 0) + '|' + this.shadowMap.type + '|' + (this.autoClear ? 1 : 0) + '|' +
        this._clearColor + '|' + this._clearAlpha;
      if (cfgSig !== this._lastCfgSig) {
        this._lastCfgSig = cfgSig;
        this._ops.push(['rc', {
          toneMapping: this.toneMapping,
          toneMappingExposure: this.toneMappingExposure,
          outputColorSpace: this.outputColorSpace,
          shadowMapEnabled: !!this.shadowMap.enabled,
          shadowMapType: this.shadowMap.type,
          autoClear: !!this.autoClear,
          clearColor: this._clearColor,
          clearAlpha: this._clearAlpha,
        }]);
      }

      var sceneId = this._syncObject(scene);
      var cameraId = this._syncObject(camera);
      if (this.softnBackend === 'webgpu' && scene.userData && typeof scene.userData.softnUpcomingGeometry === 'function') {
        // Only send a detached geometry once. Its normal disposal hook also
        // covers changes of direction before the first visible draw.
        var upcoming = scene.userData.softnUpcomingGeometry();
        if (upcoming && upcoming.isBufferGeometry && !this._geoIds.has(upcoming)) {
          this._ops.push(['stageGeo', this._syncGeometry(upcoming)]);
        }
      }
      if (scene.userData && typeof scene.userData.softnUpcomingModel === 'string') {
        this._ops.push(['preload', scene.userData.softnUpcomingModel]);
        scene.userData.softnUpcomingModel = undefined;
      }
      // Device errors may arrive between frames, even while presenting a still image.
      if (this.softnBackend === 'webgpu' && this._renderSeq % 30 === 0) this._checkBackend();
      // A mounted game owns its whole canvas. With no deltas the last
      // transferred bitmap is still on the page. Keep ticking scripts, but
      // avoid drawing, transferring and presenting that identical frame.
      // Other Three apps can rely on repeated renders for custom effects.
      this.softnFrameReused = !!(scene.userData && scene.userData.softnRetainFrame === true &&
        this.autoClear && this._presentedScene === sceneId && this._presentedCamera === cameraId &&
        !this._ops.length && !this._sentAhead && !this._pendingDeletes.length && this._renderSeq % SWEEP_EVERY !== 0);
      // The temporal filter averages a run of pictures. Draw that many more
      // before the last one may stand, or edges would freeze half smoothed.
      var film = scene.userData && scene.userData.softnLens;
      if (this._ops.length || this._sentAhead) this._settle = !film ? 0 : film.autoExposure ? 90 : film.edges === 'temporal' ? 24 : 0;
      else if (this.softnFrameReused && this._settle > 0) {
        this._settle--;
        this.softnFrameReused = false;
      }
      if (this.softnFrameReused) {
        this.info.render.frame++;
        return;
      }
      // Visibility data belongs to this camera pass only. Piggyback on
      // the transform stream after deciding whether to reuse the frame.
      var walls = scene.userData && scene.userData.softnOccluders;
      if (this.softnBackend === 'webgpu' && walls instanceof Float32Array &&
          walls.length >= 40 && walls.length <= 436 && walls.length === 4 + walls[0] * 36) {
        var wallOffset = this._allocF32(walls.length);
        this._f32.set(walls, wallOffset);
        this._ops.push(['render', sceneId, cameraId, wallOffset, walls.length]);
      } else this._ops.push(['render', sceneId, cameraId]);
      if (this._pendingDeletes.length > 0) {
        for (var di = 0; di < this._pendingDeletes.length; di++) this._ops.push(this._pendingDeletes[di]);
        this._pendingDeletes.length = 0;
      }
      if (this._renderSeq % SWEEP_EVERY === 0) this._sweepObjects(scene);

      var f32B64 = '';
      if (this._f32Pos > 0) {
        var used = this._f32.subarray(0, this._f32Pos);
        f32B64 = bytesToB64(new Uint8Array(used.buffer, used.byteOffset, used.byteLength));
      }
      var ran = this._send(this._ops, f32B64);
      this._presentedScene = ran ? sceneId : 0;
      if (!this._reportedBackend) this._checkBackend();
      this._presentedCamera = ran ? cameraId : 0;
      // Run: the canvases' drawing that came with it is on the Worker's copies now.
      for (var dk = 0; dk < this._drawnOps.length; dk++) if (ran) this._drawnOps[dk][5] = 'mirrored';
      this._drawnOps.length = 0;
      this.info.render.frame++;
    };

    // Report the first drawn frame and any later change of renderer.
    NativeWebGLRenderer.prototype._checkBackend = function () {
      try {
        var info = host.callSync('three', 'rendererInfo', String(this._rid));
        if (info && info.backend) {
          this.softnBackend = info.backend;
          this.softnVisibility = info.visibility;
          this.softnShaderCache = info.shaderCache;
          this.softnFallback = info.fallback || '';
        }
        if (this.domElement && this.domElement.setAttribute && this._reportedBackend !== this.softnBackend) {
          this.domElement.setAttribute('data-game-renderer', this.softnBackend);
          this.domElement.setAttribute('data-render-fallback', this.softnFallback);
        }
        this._reportedBackend = this.softnBackend;
      } catch (e) {}
    };
    // Release objects unreachable for SWEEP_AGE renders here and in the worker.
    NativeWebGLRenderer.prototype._sweepObjects = function (scene) {
      // Studio parks inactive WebGPU draws outside the scene graph. Keep the
      // bounded pool's existing mirrors alive without syncing or drawing them.
      var idle = this.softnBackend === 'webgpu' && scene.userData && scene.userData.softnIdleBatches;
      if (Array.isArray(idle)) {
        for (var i = 0; i < idle.length && i < 32; i++) {
          var mesh = idle[i];
          if (!mesh || !mesh.isInstancedMesh || mesh.visible || mesh.parent || mesh.count !== 0 ||
              !mesh.instanceMatrix || !(mesh.instanceMatrix.count <= 64)) continue;
          var state = this._objState.get(mesh);
          if (state) state.seen = this._renderSeq;
        }
      }
      var ids = Object.keys(this._objById);
      for (var si = 0; si < ids.length; si++) {
        var oid = Number(ids[si]);
        var o = this._objById[oid];
        var ost = o ? this._objState.get(o) : null;
        if (ost && this._renderSeq - (ost.seen || 0) <= SWEEP_AGE) continue;
        this._ops.push(['del', 'obj', oid]);
        delete this._objById[oid];
        if (o) {
          this._objIds.delete(o);
          this._objState.delete(o);
          if (o._snThreeRid === this._rid) { o._snThreeRid = 0; o._snThreeId = 0; }
        }
      }
    };

    NativeWebGLRenderer.prototype.dispose = function () {
      if (this._disposed) return;
      this._disposed = true;
      if (this._animRafId) {
        g.cancelAnimationFrame(this._animRafId);
        this._animRafId = 0;
      }
      delete __activeRenderers[this._rid];
      for (var oid in this._objById) {
        var obj = this._objById[oid];
        if (obj._snThreeRid === this._rid) { obj._snThreeRid = 0; obj._snThreeId = 0; }
      }
      this._objById = Object.create(null);
      this._animCb = null;
      this._f32 = new Float32Array(0);
      this._f32Pos = this._ops.length = this._drawnOps.length = this._pendingDeletes.length = 0;
      try { host.callSync('three', 'dispose', String(this._rid), 'renderer'); } catch (e) {}
    };

    return NativeWebGLRenderer;
  }

  function patchRaycasterCtor(OrigRaycaster, Vector3Ctor, Vector2Ctor) {
    if (!OrigRaycaster || !OrigRaycaster.prototype || OrigRaycaster.__softnRayPatched) return;
    if (typeof host === 'undefined' || typeof host.callSync !== 'function') return;
    OrigRaycaster.__softnRayPatched = true;

    var vec3Ctor = Vector3Ctor || null;
    var vec2Ctor = Vector2Ctor || null;
    var origSetFromCamera = OrigRaycaster.prototype.setFromCamera;
    if (!vec2Ctor && typeof origSetFromCamera === 'function') {
      OrigRaycaster.prototype.setFromCamera = function (coords, camera) {
        if (!vec2Ctor && coords && coords.isVector2 && typeof coords.constructor === 'function') {
          vec2Ctor = coords.constructor;
        }
        return origSetFromCamera.call(this, coords, camera);
      };
    }

    var origIntersectObjects = OrigRaycaster.prototype.intersectObjects;

    function runNativeRaycast(raycaster, list, recursive, optionalTarget) {
      var out = optionalTarget || [];
      var byRid = null;
      var fallback = [];
      for (var i = 0; i < list.length; i++) {
        var o = list[i];
        if (o && o._snThreeRid && o._snThreeId && __activeRenderers[o._snThreeRid]) {
          if (!byRid) byRid = Object.create(null);
          if (!byRid[o._snThreeRid]) byRid[o._snThreeRid] = [];
          byRid[o._snThreeRid].push(o._snThreeId);
        } else if (o) {
          fallback.push(o);
        }
      }
      if (!byRid) {
        return origIntersectObjects.call(raycaster, list, recursive, out);
      }
      var ray = raycaster.ray;
      if (!vec3Ctor && ray && ray.origin && typeof ray.origin.constructor === 'function') {
        vec3Ctor = ray.origin.constructor;
      }
      var origin = [ray.origin.x, ray.origin.y, ray.origin.z];
      var dir = [ray.direction.x, ray.direction.y, ray.direction.z];
      var near = raycaster.near;
      var far = raycaster.far === Infinity ? 1e30 : raycaster.far;
      var rids = Object.keys(byRid);
      for (var ri = 0; ri < rids.length; ri++) {
        var rid = Number(rids[ri]);
        var renderer = __activeRenderers[rid];
        var camId = raycaster.camera && raycaster.camera._snThreeRid === rid ? raycaster.camera._snThreeId : 0;
        var hits = null;
        try {
          hits = host.callSync(
            'three',
            'raycast',
            String(rid),
            JSON.stringify([origin, dir, near, far, byRid[rid], recursive !== false, camId])
          );
        } catch (e) {
          hits = null;
        }
        if (Array.isArray(hits)) {
          for (var hi = 0; hi < hits.length; hi++) {
            var h = hits[hi];
            var guestObj = renderer && renderer._objById[h.id];
            if (!guestObj) continue;
            var item = {
              distance: h.d,
              point: makeVec3(h.p[0], h.p[1], h.p[2], vec3Ctor),
              object: guestObj,
            };
            if (typeof h.fi === 'number') item.faceIndex = h.fi;
            item.face = Array.isArray(h.f)
              ? { a: h.f[0], b: h.f[1], c: h.f[2], normal: makeVec3(h.f[3], h.f[4], h.f[5], vec3Ctor), materialIndex: h.f[6] }
              : null;
            if (Array.isArray(h.uv)) item.uv = makeVec2(h.uv[0], h.uv[1], vec2Ctor);
            if (typeof h.ii === 'number') {
              var sources = guestObj.userData && guestObj.userData.softnInstanceSources;
              // A cell can leave between the last native draw and a script's
              // pick. Never expose a retired slot or its private Studio batch.
              if (sources && !sources[h.ii]) continue;
              if (sources) item.object = sources[h.ii];
              else item.instanceId = h.ii;
            }
            out.push(item);
          }
        }
      }
      if (fallback.length > 0) {
        origIntersectObjects.call(raycaster, fallback, recursive, out);
      }
      if (out.length > 1) {
        out.sort(function (a, b) { return a.distance - b.distance; });
      }
      return out;
    }

    OrigRaycaster.prototype.intersectObject = function (object, recursive, optionalTarget) {
      return runNativeRaycast(this, [object], recursive !== false, optionalTarget);
    };
    OrigRaycaster.prototype.intersectObjects = function (objects, recursive, optionalTarget) {
      return runNativeRaycast(this, objects, recursive !== false, optionalTarget);
    };
  }

  // Standalone native renderer class for pre-bundled/inlined Three.js chunks (Vite/Rollup/Webpack/UMD)
  var BundledNativeWebGLRenderer = createNativeRendererClass(null);

  g.__softnTryNativeWebGLRenderer = function (opts) {
    if (typeof host === 'undefined' || typeof host.callSync !== 'function') return null;
    try {
      var inst = new BundledNativeWebGLRenderer(opts || {});
      if (!inst || inst._snInitFailed || !inst._rid) return null;
      return inst;
    } catch (e) {
      return null;
    }
  };

  g.__softnPatchBundledRaycaster = function (RaycasterCtor, Vector3Ctor, Vector2Ctor) {
    patchRaycasterCtor(RaycasterCtor, Vector3Ctor, Vector2Ctor);
  };

  g.__softnPatchThreeNative = function (THREE) {
    if (!THREE || THREE.__softnNativePatched) return;
    if (typeof host === 'undefined' || typeof host.callSync !== 'function') return;
    THREE.__softnNativePatched = true;

    var NativeWebGLRenderer = createNativeRendererClass(THREE);

    Object.defineProperty(THREE, 'WebGLRenderer', {
      enumerable: true,
      configurable: true,
      value: NativeWebGLRenderer,
    });

    function loadGLTF(path) {
      var grp = new THREE.Group();
      grp._snGltfSrc = String(path || '');
      return grp;
    }
    Object.defineProperty(THREE, 'loadGLTF', {
      enumerable: true,
      configurable: true,
      value: loadGLTF,
    });

    patchRaycasterCtor(THREE.Raycaster, THREE.Vector3, THREE.Vector2);
  };
})();
`;
