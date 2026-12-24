/**
 * Lazy-Loaded Three.js WebGL2 PBR Engine for `<softn-scene3d>` / `<Scene3D>`.
 *
 * NEVER fetched or parsed unless a container actually mounts a `<Scene3D>` or `<softn-scene3d>` element!
 * Supports:
 * - Real Blender `.glb` / `.gltf` models loaded strictly from container VFS (`resolveVfsBlobUrl`)
 * - Radiance `.hdr` image-based lighting (`RGBELoader` + `PMREMGenerator`) with `RoomEnvironment` fallback
 * - Procedural PBR Canvas textures (`brick`, `concrete`, `grass`, `metal`, `noise`, `rust`, `sand`, `stone`, `stripes`, `tile`, `wood`)
 *   + VFS `textureUrl` decals/cloth with `textureRepeat` and `bumpScale`
 * - `InstancedMesh` batches (3-stride & 4-stride palette + `instanceRotations` + `instanceScales`)
 * - Soft/round/square `Points` particle sprites (`particleShape`) + per-material `fog: false`
 * - First-person `attach: 'camera'` objects & lights, `pointerLock` / `mouseLook` + bidirectional `__scene3dYaw`/`__scene3dPitch`/`__scene3dLocked`
 * - `AgXToneMapping` / `ACESFilmicToneMapping`, soft PCF shadows, `perspective` & `orthographic` cameras, `follow` chase rig,
 *   `OrbitControls`, `Raycaster` picking (`instanceId`, `normal`, `distance`), `SceneAnchor` projection, and `@firstFrame`.
 */

import * as THREE from 'three';
import { safeMipmaps } from '../mipmaps';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

const TONE_MAP = {
  agx: THREE.AgXToneMapping,
  aces: THREE.ACESFilmicToneMapping,
  acesfilmic: THREE.ACESFilmicToneMapping,
  reinhard: THREE.ReinhardToneMapping,
  cineon: THREE.CineonToneMapping,
  linear: THREE.LinearToneMapping,
  none: THREE.NoToneMapping,
};

const SKY_COLORS = { day: '#7db7e8', dusk: '#3a2c4a', night: '#090f1e', dawn: '#6d506b', overcast: '#64748b' };
const VALID_ROT_ORDERS = new Set(['XYZ', 'YXZ', 'ZXY', 'ZYX', 'YZX', 'XZY']);

function finiteNum(x, d) {
  if (x === null || x === undefined || x === '') return d;
  const n = Number(x);
  return Number.isFinite(n) ? n : d;
}

function vec3(v, dx = 0, dy = 0, dz = 0) {
  if (!v) return [dx, dy, dz];
  if (Array.isArray(v)) return [finiteNum(v[0], dx), finiteNum(v[1], dy), finiteNum(v[2], dz)];
  return [
    finiteNum(v.x, dx),
    finiteNum(v.y, dy),
    finiteNum(v.z, dz),
  ];
}

function parseRepeat(rep) {
  if (rep == null) return [1, 1];
  if (typeof rep === 'number' && Number.isFinite(rep)) return [rep, rep];
  if (Array.isArray(rep)) return [Number(rep[0]) || 1, Number(rep[1]) || 1];
  return [Number(rep.x) || 1, Number(rep.y) || 1];
}

function rotOrderOf(v) {
  const s = String(v || 'XYZ').toUpperCase();
  return VALID_ROT_ORDERS.has(s) ? s : 'XYZ';
}

function seededRand(seed) {
  let s = seed | 0;
  return () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 0) % 10000) / 10000;
  };
}

function paintProceduralTexture(kind, baseColorStr, repeat) {
  if (typeof document === 'undefined') return null;
  const t = String(kind || 'noise').toLowerCase();
  const isDecal = t === 'blood' || t === 'splatter' || t === 'acid' || t === 'scorch' || t === 'bullethole';
  const size = isDecal ? 256 : 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const base = new THREE.Color(baseColorStr || '#ffffff');
  const r0 = Math.round(base.r * 255);
  const g0 = Math.round(base.g * 255);
  const b0 = Math.round(base.b * 255);
  const clamp = (n) => Math.max(0, Math.min(255, Math.round(n)));
  const tint = (f) => `rgb(${clamp(r0 * f)},${clamp(g0 * f)},${clamp(b0 * f)})`;
  const rand = seededRand(t.split('').reduce((a, c) => a * 31 + c.charCodeAt(0), 7));

  if (!isDecal) {
    ctx.fillStyle = tint(1);
    ctx.fillRect(0, 0, size, size);
  } else {
    ctx.clearRect(0, 0, size, size);
  }

  if (t === 'blood' || t === 'splatter' || t === 'acid') {
    const cx = size * 0.5, cy = size * 0.5;
    const isNeutralWhite = r0 > 235 && g0 > 235 && b0 > 235;
    const dr = t === 'acid' ? 62 : (isNeutralWhite ? 132 : r0);
    const dg = t === 'acid' ? 218 : (isNeutralWhite ? 12 : g0);
    const db = t === 'acid' ? 104 : (isNeutralWhite ? 18 : b0);
    const rgba = (f, a) => `rgba(${clamp(dr * f)},${clamp(dg * f)},${clamp(db * f)},${a.toFixed(3)})`;

    // Organic feathered central pool
    const coreGrad = ctx.createRadialGradient(cx, cy, size * 0.04, cx, cy, size * 0.36);
    coreGrad.addColorStop(0, rgba(0.62, 0.96));
    coreGrad.addColorStop(0.55, rgba(0.86, 0.90));
    coreGrad.addColorStop(0.82, rgba(1.0, 0.62));
    coreGrad.addColorStop(1, rgba(1.0, 0));
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.36, 0, Math.PI * 2);
    ctx.fill();

    // Irregular organic lobes around the pool
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2 + (rand() - 0.5) * 0.35;
      const dist = size * (0.11 + rand() * 0.16);
      const rad = size * (0.045 + rand() * 0.075);
      const lx = cx + Math.cos(ang) * dist;
      const ly = cy + Math.sin(ang) * dist;
      const lg = ctx.createRadialGradient(lx, ly, rad * 0.15, lx, ly, rad);
      lg.addColorStop(0, rgba(0.75 + rand() * 0.25, 0.92));
      lg.addColorStop(0.75, rgba(0.95, 0.68));
      lg.addColorStop(1, rgba(1.0, 0));
      ctx.fillStyle = lg;
      ctx.beginPath();
      ctx.arc(lx, ly, rad, 0, Math.PI * 2);
      ctx.fill();
    }

    // Radial splatter streaks & droplets
    for (let i = 0; i < 24; i++) {
      const ang = rand() * Math.PI * 2;
      const d1 = size * (0.20 + rand() * 0.10);
      const d2 = size * (0.28 + rand() * 0.19);
      ctx.strokeStyle = rgba(0.82 + rand() * 0.2, 0.72 + rand() * 0.22);
      ctx.lineWidth = 1.6 + rand() * 3.8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * d1, cy + Math.sin(ang) * d1);
      ctx.lineTo(cx + Math.cos(ang) * d2, cy + Math.sin(ang) * d2);
      ctx.stroke();

      const dropDist = d2 + size * (0.02 + rand() * 0.06);
      if (dropDist < size * 0.47) {
        ctx.fillStyle = rgba(0.78 + rand() * 0.22, 0.85);
        ctx.beginPath();
        ctx.arc(cx + Math.cos(ang) * dropDist, cy + Math.sin(ang) * dropDist, 1.5 + rand() * 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (t === 'scorch') {
    const cx = size * 0.5, cy = size * 0.5;
    const g = ctx.createRadialGradient(cx, cy, size * 0.05, cx, cy, size * 0.48);
    g.addColorStop(0, 'rgba(10,10,10,0.96)');
    g.addColorStop(0.35, 'rgba(22,20,18,0.88)');
    g.addColorStop(0.68, 'rgba(38,34,30,0.48)');
    g.addColorStop(1, 'rgba(20,18,16,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.48, 0, Math.PI * 2);
    ctx.fill();

    // Radiating blast soot streaks
    for (let i = 0; i < 28; i++) {
      const ang = (i / 28) * Math.PI * 2 + (rand() - 0.5) * 0.18;
      const len = size * (0.28 + rand() * 0.20);
      const sg = ctx.createLinearGradient(cx, cy, cx + Math.cos(ang) * len, cy + Math.sin(ang) * len);
      sg.addColorStop(0, 'rgba(12,11,10,0.75)');
      sg.addColorStop(0.65, 'rgba(26,23,20,0.35)');
      sg.addColorStop(1, 'rgba(20,18,16,0)');
      ctx.strokeStyle = sg;
      ctx.lineWidth = 4 + rand() * 10;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(ang) * len, cy + Math.sin(ang) * len);
      ctx.stroke();
    }
  } else if (t === 'bullethole') {
    const cx = size * 0.5, cy = size * 0.5;
    // Outer chipped impact halo
    const halo = ctx.createRadialGradient(cx, cy, size * 0.10, cx, cy, size * 0.42);
    halo.addColorStop(0, 'rgba(12,12,14,0.96)');
    halo.addColorStop(0.45, 'rgba(135,130,122,0.72)');
    halo.addColorStop(0.72, 'rgba(72,70,68,0.34)');
    halo.addColorStop(1, 'rgba(40,40,40,0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.42, 0, Math.PI * 2);
    ctx.fill();

    // Radial fracture cracks
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + (rand() - 0.5) * 0.4;
      const r1 = size * 0.13;
      const r2 = size * (0.26 + rand() * 0.17);
      ctx.strokeStyle = 'rgba(24,24,26,0.75)';
      ctx.lineWidth = 1.6 + rand() * 1.4;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
      ctx.lineTo(cx + Math.cos(ang + 0.08) * (r1 + r2) * 0.5, cy + Math.sin(ang + 0.08) * (r1 + r2) * 0.5);
      ctx.lineTo(cx + Math.cos(ang) * r2, cy + Math.sin(ang) * r2);
      ctx.stroke();
    }

    // Deep dark bullet cavity center
    ctx.fillStyle = 'rgba(6,6,8,0.98)';
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.14, 0, Math.PI * 2);
    ctx.fill();
  } else if (t === 'brick') {
    ctx.fillStyle = tint(0.72);
    ctx.fillRect(0, 0, size, size);
    const rows = 4, cols = 2, bh = size / rows, bw = size / cols;
    for (let row = 0; row < rows; row++) {
      const off = (row % 2) * (bw * 0.5);
      for (let col = -1; col <= cols; col++) {
        ctx.fillStyle = tint(0.88 + rand() * 0.24);
        ctx.fillRect(col * bw + off + 2, row * bh + 2, bw - 4, bh - 4);
      }
    }
  } else if (t === 'wood') {
    for (let y = 0; y < size; y += 2) {
      const wave = Math.sin(y * 0.14) * 0.08 + (rand() - 0.5) * 0.1;
      ctx.fillStyle = tint(0.92 + wave);
      ctx.fillRect(0, y, size, 2);
    }
    ctx.strokeStyle = tint(0.68);
    ctx.lineWidth = 1.5;
    for (let p = 32; p < size; p += 32) {
      ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(size, p); ctx.stroke();
    }
  } else if (t === 'stone' || t === 'concrete') {
    for (let i = 0; i < 650; i++) {
      const sz = t === 'stone' ? (4 + rand() * 14) : (2 + rand() * 6);
      ctx.fillStyle = tint(0.8 + rand() * 0.36);
      ctx.fillRect(rand() * size, rand() * size, sz, sz);
    }
    if (t === 'stone') {
      ctx.strokeStyle = tint(0.65);
      ctx.lineWidth = 1;
      for (let i = 0; i < 8; i++) {
        ctx.beginPath();
        ctx.moveTo(rand() * size, rand() * size);
        ctx.lineTo(rand() * size, rand() * size);
        ctx.stroke();
      }
    }
  } else if (t === 'metal') {
    for (let y = 0; y < size; y++) {
      ctx.fillStyle = tint(0.88 + (rand() - 0.5) * 0.18);
      ctx.fillRect(0, y, size, 1);
    }
    ctx.fillStyle = tint(1.12);
    ctx.fillRect(0, 0, size, 2);
    ctx.fillStyle = tint(0.75);
    ctx.fillRect(0, size - 2, size, 2);
  } else if (t === 'rust') {
    for (let i = 0; i < 420; i++) {
      const rad = 2 + rand() * 10;
      ctx.fillStyle = rand() > 0.45 ? tint(0.68 + rand() * 0.25) : `rgba(148,68,28,${(0.25 + rand() * 0.35).toFixed(2)})`;
      ctx.beginPath(); ctx.arc(rand() * size, rand() * size, rad, 0, Math.PI * 2); ctx.fill();
    }
  } else if (t === 'grass' || t === 'sand') {
    const n = t === 'grass' ? 900 : 750;
    for (let i = 0; i < n; i++) {
      ctx.fillStyle = tint(0.78 + rand() * 0.42);
      ctx.fillRect(rand() * size, rand() * size, t === 'grass' ? 2 : 3, t === 'grass' ? (3 + rand() * 5) : 2);
    }
  } else if (t === 'tile' || t === 'checker' || t === 'grid') {
    const cells = 4, cs = size / cells;
    for (let y = 0; y < cells; y++) {
      for (let x = 0; x < cells; x++) {
        const alt = (x + y) % 2 === 0 ? 1.05 : 0.88;
        ctx.fillStyle = tint(alt + (rand() - 0.5) * 0.04);
        ctx.fillRect(x * cs + 1, y * cs + 1, cs - 2, cs - 2);
      }
    }
  } else if (t === 'stripes') {
    const sw = 16;
    for (let x = 0; x < size; x += sw) {
      ctx.fillStyle = (x / sw) % 2 === 0 ? tint(1.06) : tint(0.76);
      ctx.fillRect(x, 0, sw, size);
    }
  } else {
    // 'noise' and any custom procedural name
    for (let i = 0; i < 1200; i++) {
      ctx.fillStyle = tint(0.82 + rand() * 0.36);
      ctx.fillRect(rand() * size, rand() * size, 3, 3);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = isDecal ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.wrapT = isDecal ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  const [rx, ry] = parseRepeat(repeat);
  tex.repeat.set(rx, ry);
  tex.userData.__softnSharedTex = true;
  tex.userData.__softnHasAlpha = isDecal;
  tex.needsUpdate = true;
  return tex;
}

function buildParticleSprite(shape) {
  if (shape !== 'round' && shape !== 'soft') return null;
  const SIZE = 64;
  const data = new Uint8Array(SIZE * SIZE * 4);
  const radius = SIZE / 2 - 1;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dx = x + 0.5 - SIZE / 2;
      const dy = y + 0.5 - SIZE / 2;
      const r = Math.sqrt(dx * dx + dy * dy) / radius;
      let alpha = 0;
      if (shape === 'round') {
        alpha = Math.max(0, Math.min(1, (1 - r) * (SIZE / 2 - 1) + 0.5));
      } else {
        const u = Math.max(0, Math.min(1, (1 - r) / 0.9));
        alpha = u * u * (3 - 2 * u);
      }
      const at = (y * SIZE + x) * 4;
      data[at] = 255;
      data[at + 1] = 255;
      data[at + 2] = 255;
      data[at + 3] = Math.round(alpha * 255);
    }
  }
  const tex = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.userData.__softnSharedTex = true;
  tex.needsUpdate = true;
  return tex;
}

function buildPrismGeometry(w, h, d) {
  const hw = w * 0.5, hh = h * 0.5, hd = d * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hh);
  shape.lineTo(hw, -hh);
  shape.lineTo(0, hh);
  shape.closePath();
  const geom = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false });
  geom.translate(0, 0, -hd);
  geom.computeVertexNormals();
  return geom;
}

function buildGeometry(spec, shapeOverride) {
  const t = String(shapeOverride || spec.shape || spec.type || 'box').toLowerCase();
  const w = Number(spec.width) || 1;
  const h = Number(spec.height) || 1;
  const d = Number(spec.depth) || 1;
  const r = Number(spec.radius) || (w * 0.5);
  switch (t) {
    case 'plane': return new THREE.PlaneGeometry(w, h);
    case 'prism': return buildPrismGeometry(w, h, d);
    case 'sphere': return new THREE.SphereGeometry(r, 24, 16);
    case 'cylinder': return new THREE.CylinderGeometry(Number(spec.radiusTop) || r, Number(spec.radiusBottom) || r, h, 20);
    case 'cone': return new THREE.ConeGeometry(r, h, 16);
    case 'torus': return new THREE.TorusGeometry(r, Number(spec.tube) || r * 0.32, 18, 40);
    case 'octahedron': return new THREE.OctahedronGeometry(r, Number(spec.detail) || 0);
    case 'dodecahedron': return new THREE.DodecahedronGeometry(r, Number(spec.detail) || 0);
    case 'icosahedron': return new THREE.IcosahedronGeometry(r, Number(spec.detail) || 0);
    case 'capsule': return new THREE.CapsuleGeometry(r, h, 8, 18);
    case 'ring': return new THREE.RingGeometry(Number(spec.innerRadius) || r * 0.5, Number(spec.outerRadius) || r, 32);
    case 'circle': return new THREE.CircleGeometry(r, 32);
    default: return new THREE.BoxGeometry(w, h, d);
  }
}

const _instMat4 = new THREE.Matrix4();
const _instPos = new THREE.Vector3();
const _instQuat = new THREE.Quaternion();
const _instScale = new THREE.Vector3();
const _instEuler = new THREE.Euler();
const _instColor = new THREE.Color();
const _alignUp = new THREE.Vector3(0, 1, 0);
const _alignDir = new THREE.Vector3();

function numbersPerCopy(values, count) {
  if (!Array.isArray(values) || values.length === 0 || count <= 0) return 0;
  return values.length >= count * 3 ? 3 : 1;
}

function hashNumArray(arr) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < arr.length; i++) {
    const v = Math.round((Number(arr[i]) || 0) * 1000) | 0;
    h = Math.imul(h ^ (v & 0xff), 16777619);
    h = Math.imul(h ^ ((v >> 8) & 0xff), 16777619);
    h = Math.imul(h ^ ((v >> 16) & 0xff), 16777619);
    h = Math.imul(h ^ ((v >> 24) & 0xff), 16777619);
  }
  return h >>> 0;
}

function hashInstObjects(arr) {
  let h = 2166136261 >>> 0;
  const mix = (n) => {
    const v = Math.round((Number(n) || 0) * 1000) | 0;
    h = Math.imul(h ^ v, 16777619);
  };
  const mixStr = (s) => {
    if (!s) return;
    const str = String(s);
    for (let j = 0; j < str.length; j++) h = Math.imul(h ^ str.charCodeAt(j), 16777619);
  };
  for (let i = 0; i < arr.length; i++) {
    const it = arr[i];
    if (!it || typeof it !== 'object') { mix(it); continue; }
    const [px, py, pz] = vec3(it.position || it);
    mix(px); mix(py); mix(pz);
    if (it.rotation) { const [rx, ry, rz] = vec3(it.rotation); mix(rx); mix(ry); mix(rz); }
    if (it.scale != null) {
      if (typeof it.scale === 'number') mix(it.scale);
      else { const [sx, sy, sz] = vec3(it.scale, 1, 1, 1); mix(sx); mix(sy); mix(sz); }
    }
    if (it.color) mixStr(it.color);
  }
  return h >>> 0;
}

function instancedSig(spec) {
  const arr = Array.isArray(spec.instances) ? spec.instances : [];
  const pal = Array.isArray(spec.palette) ? spec.palette : [];
  const rots = Array.isArray(spec.instanceRotations) ? spec.instanceRotations : [];
  const scs = Array.isArray(spec.instanceScales) ? spec.instanceScales : [];
  const n = arr.length;
  const rev = spec.revision ?? spec.version ?? '';
  const dataHash = n > 0
    ? (typeof arr[0] === 'number' ? hashNumArray(arr) : hashInstObjects(arr))
    : 0;
  const rotHash = rots.length > 0 ? hashNumArray(rots) : 0;
  const scHash = scs.length > 0 ? hashNumArray(scs) : 0;
  const palStr = pal.length > 0 ? pal.join(',') : '';
  return `${spec.shape || 'box'}|${spec.width}|${spec.height}|${spec.depth}|${spec.radius}|${spec.texture || ''}|${spec.textureUrl || ''}|${spec.color || ''}|${n}|${rev}|${dataHash}|${palStr}|${rots.length}:${rotHash}|${scs.length}:${scHash}|${spec.emissiveIntensity ?? ''}|${spec.blending || ''}|${spec.opacity ?? ''}`;
}

function applyAppearance(root, appearance) {
  if (!root || !appearance || typeof appearance !== 'object') return;
  const colors = appearance.colors;
  if (!colors || typeof colors !== 'object' || Object.keys(colors).length === 0) return;
  root.traverse((node) => {
    if (!node.isMesh || !node.material) return;
    // Clone shared cached template materials lazily before mutating so other instances are unaffected
    if (node.userData?.sharedMat) {
      node.material = Array.isArray(node.material)
        ? node.material.map((m) => (m?.clone ? m.clone() : m))
        : (node.material.clone ? node.material.clone() : node.material);
      node.userData.sharedMat = false;
    }
    const mats = Array.isArray(node.material) ? node.material : [node.material];
    for (const m of mats) {
      if (m && m.name && colors[m.name] && m.color) {
        m.color.set(colors[m.name]);
      }
    }
  });
}

function setAttachedRenderState(root, attached) {
  root.traverse((node) => {
    if (attached) {
      node.renderOrder = 1000;
      if (node.isMesh && node.material) {
        if (node.userData?.sharedMat) {
          node.material = Array.isArray(node.material)
            ? node.material.map((m) => (m?.clone ? m.clone() : m))
            : (node.material.clone ? node.material.clone() : node.material);
          node.userData.sharedMat = false;
        }
        const mats = Array.isArray(node.material) ? node.material : [node.material];
        for (const m of mats) {
          if (!m) continue;
          m.depthTest = false;
          m.depthWrite = false;
        }
      }
    } else {
      node.renderOrder = 0;
    }
  });
}

function disposeTree(root, includeSharedGeom = false) {
  root.traverse((node) => {
    if (node.isInstancedMesh && typeof node.dispose === 'function') {
      try { node.dispose(); } catch {}
    }
    if (node.geometry && (includeSharedGeom || !node.userData?.sharedGeom)) {
      try { node.geometry.dispose(); } catch {}
    }
    const mats = Array.isArray(node.material) ? node.material : node.material ? [node.material] : [];
    for (const m of mats) {
      if (!m) continue;
      if (!includeSharedGeom && node.userData?.sharedMat) continue;
      if (includeSharedGeom || !node.userData?.sharedGeom) {
        for (const k of ['map', 'bumpMap', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap']) {
          const tx = m[k];
          if (tx && !tx.userData?.__softnSharedTex && typeof tx.dispose === 'function') {
            try { tx.dispose(); } catch {}
          }
        }
      }
      try { m.dispose(); } catch {}
    }
  });
}

export function mountThreeScene(hostEl, shadowRoot, resolveVfsBlobUrl, checkExternalUrl = null) {
  shadowRoot.replaceChildren();
  const style = document.createElement('style');
  style.textContent = `
    :host { display: block; position: relative; width: 100%; height: 100%; min-height: 240px; overflow: hidden; box-sizing: border-box; }
    .s3d-wrap { position: absolute; inset: 0; width: 100%; height: 100%; overflow: hidden; }
    canvas { position: absolute; inset: 0; display: block; width: 100%; height: 100%; touch-action: none; }
    .s3d-slot { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
    .s3d-crosshair {
      position: absolute; left: 50%; top: 50%; width: 18px; height: 18px;
      transform: translate(-50%, -50%); pointer-events: none; display: none; z-index: 6;
    }
    .s3d-crosshair::before, .s3d-crosshair::after {
      content: ""; position: absolute; background: rgba(255,255,255,0.86);
      box-shadow: 0 0 3px rgba(0,0,0,0.85);
    }
    .s3d-crosshair::before { left: 8px; top: 2px; width: 2px; height: 14px; }
    .s3d-crosshair::after { top: 8px; left: 2px; height: 2px; width: 14px; }
    .s3d-hud {
      display: none;
    }
    .s3d-err {
      position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
      padding: 1rem; color: #f87171; font: 500 13px/1.4 system-ui, sans-serif; text-align: center;
    }
  `;
  const wrap = document.createElement('div');
  wrap.className = 's3d-wrap';
  const canvas = document.createElement('canvas');
  const slotWrap = document.createElement('div');
  slotWrap.className = 's3d-slot';
  const slot = document.createElement('slot');
  slotWrap.appendChild(slot);
  const crosshairEl = document.createElement('div');
  crosshairEl.className = 's3d-crosshair';
  const hud = document.createElement('div');
  hud.className = 's3d-hud';
  hud.textContent = 'Three.js r170 · WebGL2 PBR';
  wrap.append(canvas, slotWrap, crosshairEl, hud);
  shadowRoot.append(style, wrap);

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    safeMipmaps(renderer.getContext());
  } catch (err) {
    const msg = document.createElement('div');
    msg.className = 's3d-err';
    msg.textContent = `WebGL2 unavailable: ${err?.message || err}`;
    wrap.appendChild(msg);
    return { update() {}, updateStatic() {}, dispose() {} };
  }

  let contextLost = false;
  const onContextLost = (ev) => {
    ev.preventDefault();
    contextLost = true;
  };
  const onContextRestored = () => {
    contextLost = false;
  };
  canvas.addEventListener('webglcontextlost', onContextLost, false);
  canvas.addEventListener('webglcontextrestored', onContextRestored, false);

  let lastPixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
  renderer.setPixelRatio(lastPixelRatio);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.1;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  let camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1000);
  camera.position.set(4.4, 2.8, 5.6);

  let controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.target.set(0, 1, 0);
  controls.update();

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const approvedUrls = new Set();
  const selfBlobOrigin =
    typeof globalThis.location?.origin === 'string' && globalThis.location.origin !== 'null'
      ? `blob:${globalThis.location.origin}/`
      : null;
  const BLOB_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const safeLoadingManager = new THREE.LoadingManager();
  safeLoadingManager.setURLModifier((rawUrl) => {
    const u = String(rawUrl || '').trim();
    if (!u) return 'data:application/octet-stream;base64,';
    if (approvedUrls.has(u)) return u;
    if (/^data:(?:image\/(?:png|jpeg|jpg|gif|webp|avif)|application\/octet-stream);/i.test(u)) {
      return u;
    }
    // Allow transient same-origin blob: UUID URLs minted by GLTFLoader itself for embedded
    // .glb bufferView textures while a model is loading (any guest-authored blob:/http(s):
    // URIs in glTF JSON are stripped below before parsing begins).
    if (
      gltfInFlight.size > 0 &&
      selfBlobOrigin &&
      u.startsWith(selfBlobOrigin) &&
      BLOB_UUID_RE.test(u.slice(selfBlobOrigin.length))
    ) {
      return u;
    }
    // Block all external network, protocol-relative, file, and host-root paths (prevents egress bypass & cookie leaks)
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/)/i.test(u)) {
      return 'data:application/octet-stream;base64,';
    }
    if (resolveVfsBlobUrl) {
      const clean = u.replace(/^vfs:/i, '').replace(/^\.\//, '').replace(/^\/+/, '');
      const resolved = resolveVfsBlobUrl(clean);
      if (resolved) {
        approvedUrls.add(resolved);
        return resolved;
      }
    }
    return 'data:application/octet-stream;base64,';
  });
  const gltfLoader = new GLTFLoader(safeLoadingManager);
  gltfLoader.register((parser) => {
    const json = parser && parser.json;
    if (json && typeof json === 'object') {
      for (const list of [json.buffers, json.images]) {
        if (!Array.isArray(list)) continue;
        for (const item of list) {
          if (item && typeof item.uri === 'string') {
            const trimmed = item.uri.trim();
            if (/^(?:blob:|https?:|\/\/|file:|javascript:|vbscript:)/i.test(trimmed)) {
              item.uri = 'data:application/octet-stream;base64,';
            }
          }
        }
      }
    }
    return { name: 'softn-uri-guard' };
  });
  gltfLoader.setMeshoptDecoder(MeshoptDecoder);
  const rgbeLoader = new RGBELoader(safeLoadingManager);
  const textureLoader = new THREE.TextureLoader(safeLoadingManager);

  const roomEnv = new RoomEnvironment();
  let envRT = pmrem.fromScene(roomEnv, 0.04);
  roomEnv.dispose();
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.9;

  const lightGroup = new THREE.Group();
  const staticGroup = new THREE.Group();
  const objectGroup = new THREE.Group();
  scene.add(lightGroup, staticGroup, objectGroup);

  // Per-scene shared caches (cleaned up on dispose)
  const proceduralTextures = new Map();
  const urlTextures = new Map();
  const particleSprites = new Map();
  const liveStatic = new Map();
  const liveObjects = new Map();
  const gltfTemplates = new Map();
  const gltfInFlight = new Map();
  const followLights = [];
  const attachedLights = [];
  const liveLights = new Map(); // key -> { type, light, hasTarget, castShadow, shadowSig }
  const freePointLights = []; // pooled intensity=0 non-shadow PointLights (keeps NUM_POINT_LIGHTS constant)
  let pointPoolSeeded = false;

  let gridHelper = null;
  let loadedEnvUrl = null;
  let lastCameraSig = '';
  let lastLightsSig = '';
  let lastBgSig = '';
  let lastFogSig = '';
  let lastW = 0;
  let lastH = 0;
  let disposed = false;
  let rafId = 0;
  let firstFrameSent = false;

  // Camera & mouse-look / pointer-lock state
  let pointerLockEnabled = false;
  let mouseLookEnabled = false;
  let mouseLookSensitivity = 0.0022;
  let pitchLimit = 1.45;
  let cameraSmoothing = 0;
  let lookYaw = 0;
  let lookPitch = 0;
  let hasLookAngles = false;
  let lookDirty = false;
  let isPointerLocked = false;
  let pendingLockRequest = false;
  let dragLooking = false;
  let dragPointerId = null;
  let lastDragX = 0;
  let lastDragY = 0;
  let wantHoverEvents = false;
  let wantPointerMoveEvents = false;
  let wantPickEvents = true;
  let followSpec = null;
  const followTargetPos = new THREE.Vector3();
  const followTargetLook = new THREE.Vector3();
  const followForward = new THREE.Vector3(0, 0, 1);
  const camGoalPos = new THREE.Vector3(4.4, 2.8, 5.6);
  const camGoalLook = new THREE.Vector3(0, 1, 0);
  let hasCamGoal = false;
  let cameraHasExplicitLookAt = true;

  const getProceduralTexture = (type, baseColor, repeat) => {
    const [rx, ry] = parseRepeat(repeat);
    const key = `${type}|${baseColor || ''}|${rx}|${ry}`;
    if (proceduralTextures.has(key)) return proceduralTextures.get(key);
    const tex = paintProceduralTexture(type, baseColor, [rx, ry]);
    if (tex) proceduralTextures.set(key, tex);
    return tex;
  };

  const getUrlTexture = (rawUrl, repeat) => {
    const raw = String(rawUrl || '').trim();
    if (!raw) return null;
    let resolvedUrl = null;
    if (/^data:image\/(?:png|jpeg|jpg|gif|webp|avif);/i.test(raw)) {
      resolvedUrl = raw;
    } else if (/^https?:\/\//i.test(raw)) {
      if (typeof checkExternalUrl === 'function') {
        const dec = checkExternalUrl(raw);
        if (dec === true || dec?.allowed) {
          resolvedUrl = (typeof dec === 'object' && dec?.normalizedUrl) || raw;
        }
      }
    } else if (!/^(?:data:|blob:|javascript:|\/\/)/i.test(raw)) {
      const clean = raw.replace(/^vfs:/i, '').replace(/^\/+/, '');
      resolvedUrl = resolveVfsBlobUrl ? resolveVfsBlobUrl(clean) : null;
    }
    if (!resolvedUrl) return null;
    approvedUrls.add(resolvedUrl);
    const [rx, ry] = parseRepeat(repeat);
    const key = `${resolvedUrl}|${rx}|${ry}`;
    if (urlTextures.has(key)) return urlTextures.get(key);
    const tex = textureLoader.load(resolvedUrl);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(rx, ry);
    tex.userData.__softnSharedTex = true;
    urlTextures.set(key, tex);
    return tex;
  };

  const getParticleSprite = (shape) => {
    const s = shape === 'round' || shape === 'soft' ? shape : 'square';
    if (s === 'square') return null;
    if (particleSprites.has(s)) return particleSprites.get(s);
    const tex = buildParticleSprite(s);
    if (tex) particleSprites.set(s, tex);
    return tex;
  };

  function buildMaterial(spec, forceWhiteBase = false) {
    const m = (spec.material && typeof spec.material === 'object') ? spec.material : spec;
    const colorVal = forceWhiteBase ? '#ffffff' : (m.color ?? spec.color);
    const mat = new THREE.MeshStandardMaterial({
      color: colorVal != null ? new THREE.Color(colorVal) : new THREE.Color('#94a3b8'),
      roughness: (m.roughness ?? spec.roughness) != null ? Number(m.roughness ?? spec.roughness) : 0.45,
      metalness: (m.metalness ?? spec.metalness) != null ? Number(m.metalness ?? spec.metalness) : 0.25,
      wireframe: !!(m.wireframe ?? spec.wireframe),
      flatShading: !!(m.flatShading ?? spec.flatShading),
      fog: (m.fog ?? spec.fog) !== false,
    });
    const texUrl = m.textureUrl ?? spec.textureUrl;
    const procTex = m.texture ?? spec.texture;
    const rep = m.textureRepeat ?? spec.textureRepeat;
    const bump = m.bumpScale ?? spec.bumpScale;

    if (texUrl) {
      const tx = getUrlTexture(texUrl, rep);
      if (tx) {
        mat.map = tx;
        if (bump != null && Number(bump) > 0) {
          mat.bumpMap = tx;
          mat.bumpScale = Number(bump);
        }
        if (/\.svg(\?|$)|\.png(\?|$)/i.test(String(texUrl)) && (m.transparent ?? spec.transparent) !== false) {
          mat.alphaTest = 0.05;
        }
      }
    } else if (procTex && typeof procTex === 'string') {
      const tx = getProceduralTexture(procTex, forceWhiteBase ? '#ffffff' : (colorVal || '#ffffff'), rep);
      if (tx) {
        mat.map = tx;
        mat.color.setHex(0xffffff);
        if (tx.userData?.__softnHasAlpha) {
          mat.transparent = true;
          mat.depthWrite = false;
          mat.polygonOffset = true;
          mat.polygonOffsetFactor = -2;
          mat.polygonOffsetUnits = -2;
          mat.alphaTest = Number(m.alphaTest ?? spec.alphaTest ?? 0.05);
        }
        if (bump != null && Number(bump) > 0) {
          mat.bumpMap = tx;
          mat.bumpScale = Number(bump);
        }
      }
    }

    const alphaMapUrl = m.alphaMap ?? spec.alphaMap;
    if (alphaMapUrl && typeof alphaMapUrl === 'string') {
      const am = getUrlTexture(alphaMapUrl, rep);
      if (am) {
        mat.alphaMap = am;
        mat.transparent = true;
      }
    }

    const alphaTestVal = m.alphaTest ?? spec.alphaTest;
    if (alphaTestVal != null && Number(alphaTestVal) > 0) {
      mat.alphaTest = Number(alphaTestVal);
    }

    const em = m.emissive ?? spec.emissive;
    if (em) {
      mat.emissive = new THREE.Color(em);
      mat.emissiveIntensity = (m.emissiveIntensity ?? spec.emissiveIntensity) != null ? Number(m.emissiveIntensity ?? spec.emissiveIntensity) : 1;
    }
    const op = m.opacity ?? spec.opacity;
    if (op != null && Number(op) < 1) {
      mat.transparent = true;
      mat.opacity = Number(op);
    } else if (m.transparent ?? spec.transparent) {
      mat.transparent = true;
    }
    const blendVal = String(m.blending ?? spec.blending ?? '').toLowerCase();
    if (blendVal === 'additive') {
      mat.blending = THREE.AdditiveBlending;
      mat.transparent = true;
    } else if (blendVal === 'subtractive') {
      mat.blending = THREE.SubtractiveBlending;
      mat.transparent = true;
    } else if (blendVal === 'multiply') {
      mat.blending = THREE.MultiplyBlending;
      mat.transparent = true;
    }
    if ((m.depthWrite ?? spec.depthWrite) !== undefined) {
      mat.depthWrite = Boolean(m.depthWrite ?? spec.depthWrite);
    }
    if ((m.depthTest ?? spec.depthTest) !== undefined) {
      mat.depthTest = Boolean(m.depthTest ?? spec.depthTest);
    }
    if (m.doubleSided || spec.doubleSided || m.side === 'double' || spec.side === 'double' || String(spec.type).toLowerCase() === 'plane') {
      mat.side = THREE.DoubleSide;
    }
    return mat;
  }

  function buildInstancedMesh(spec, rootId) {
    const arr = Array.isArray(spec.instances) ? spec.instances : [];
    const palette = Array.isArray(spec.palette) && spec.palette.length > 0 ? spec.palette : null;
    const isFlat = arr.length > 0 && typeof arr[0] === 'number';
    const stride = palette ? 4 : 3;
    const count = isFlat ? Math.floor(arr.length / stride) : arr.length;
    if (count <= 0) {
      const empty = new THREE.Group();
      empty.userData.softnObjectId = rootId;
      return empty;
    }
    const hasPerColor = isFlat ? !!palette : arr.some((it) => it && it.color);
    const geom = buildGeometry(spec, spec.shape || 'box');
    const mat = buildMaterial(spec, hasPerColor);
    const mesh = new THREE.InstancedMesh(geom, mat, count);
    mesh.castShadow = !!spec.castShadow;
    mesh.receiveShadow = spec.receiveShadow !== false;
    mesh.userData.softnObjectId = rootId;
    mesh.frustumCulled = false;

    if (isFlat) {
      const rots = spec.instanceRotations;
      const scs = spec.instanceScales;
      const turns = numbersPerCopy(rots, count);
      const sizes = numbersPerCopy(scs, count);
      for (let i = 0; i < count; i++) {
        const o = i * stride;
        _instPos.set(Number(arr[o]) || 0, Number(arr[o + 1]) || 0, Number(arr[o + 2]) || 0);
        if (turns === 3) {
          _instEuler.set(Number(rots[i * 3]) || 0, Number(rots[i * 3 + 1]) || 0, Number(rots[i * 3 + 2]) || 0);
          _instQuat.setFromEuler(_instEuler);
        } else if (turns === 1) {
          _instQuat.setFromAxisAngle(_alignUp, Number(rots[i]) || 0);
        } else {
          _instQuat.identity();
        }
        if (sizes === 3) {
          _instScale.set(finiteNum(scs[i * 3], 1), finiteNum(scs[i * 3 + 1], 1), finiteNum(scs[i * 3 + 2], 1));
        } else if (sizes === 1) {
          _instScale.setScalar(finiteNum(scs[i], 1));
        } else {
          _instScale.set(1, 1, 1);
        }
        _instMat4.compose(_instPos, _instQuat, _instScale);
        mesh.setMatrixAt(i, _instMat4);
        if (palette) {
          const cHex = palette[(Number(arr[o + 3]) | 0)] || spec.color || '#94a3b8';
          _instColor.set(cHex);
          mesh.setColorAt(i, _instColor);
        }
      }
    } else {
      for (let i = 0; i < count; i++) {
        const it = arr[i] || {};
        const [px, py, pz] = vec3(it.position || it);
        _instPos.set(px, py, pz);
        if (it.rotation) {
          const [rx, ry, rz] = vec3(it.rotation);
          _instEuler.set(rx, ry, rz);
          _instQuat.setFromEuler(_instEuler);
        } else {
          _instQuat.identity();
        }
        if (it.scale != null) {
          if (typeof it.scale === 'number') _instScale.setScalar(it.scale);
          else {
            const [sx, sy, sz] = vec3(it.scale, 1, 1, 1);
            _instScale.set(sx, sy, sz);
          }
        } else {
          _instScale.set(1, 1, 1);
        }
        _instMat4.compose(_instPos, _instQuat, _instScale);
        mesh.setMatrixAt(i, _instMat4);
        if (hasPerColor) {
          _instColor.set(it.color || spec.color || '#ffffff');
          mesh.setColorAt(i, _instColor);
        }
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    return mesh;
  }

  function buildParticles(spec, rootId) {
    const pos = Array.isArray(spec.particlePositions) ? spec.particlePositions : [];
    const cols = Array.isArray(spec.particleColors) && spec.particleColors.length === pos.length ? spec.particleColors : null;
    const cap = Math.max(96, pos.length);
    const posBuf = new Float32Array(cap);
    for (let i = 0; i < pos.length; i++) posBuf[i] = Number(pos[i]) || 0;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(posBuf, 3));
    if (cols) {
      const colBuf = new Float32Array(cap);
      for (let i = 0; i < cols.length; i++) colBuf[i] = Number(cols[i]) || 0;
      geom.setAttribute('color', new THREE.BufferAttribute(colBuf, 3));
    }
    geom.setDrawRange(0, Math.floor(pos.length / 3));
    const spriteTex = getParticleSprite(spec.particleShape);
    const blendVal = String(spec.blending || '').toLowerCase();
    const mat = new THREE.PointsMaterial({
      size: Number(spec.particleSize) || 0.08,
      color: cols ? 0xffffff : new THREE.Color(spec.color || '#ffffff'),
      vertexColors: !!cols,
      map: spriteTex || null,
      transparent: true,
      opacity: spec.opacity != null ? Number(spec.opacity) : 0.75,
      depthWrite: spec.depthWrite != null ? !!spec.depthWrite : false,
      depthTest: spec.depthTest != null ? !!spec.depthTest : true,
      blending: blendVal === 'additive' ? THREE.AdditiveBlending : blendVal === 'multiply' ? THREE.MultiplyBlending : THREE.NormalBlending,
      sizeAttenuation: true,
      fog: spec.fog !== false,
    });
    const pts = new THREE.Points(geom, mat);
    if (spec.renderOrder != null && Number.isFinite(Number(spec.renderOrder))) pts.renderOrder = Number(spec.renderOrder);
    pts.userData.softnObjectId = rootId;
    pts.userData.particleShape = spec.particleShape || 'square';
    pts.frustumCulled = false;
    return pts;
  }

  function updateParticles(pts, spec) {
    const pos = Array.isArray(spec.particlePositions) ? spec.particlePositions : [];
    const cols = Array.isArray(spec.particleColors) && spec.particleColors.length === pos.length ? spec.particleColors : null;
    let posAttr = pts.geometry.getAttribute('position');
    if (!posAttr || posAttr.array.length < pos.length) {
      const nextCap = Math.max(pos.length, (posAttr ? posAttr.array.length * 2 : 96));
      posAttr = new THREE.BufferAttribute(new Float32Array(nextCap), 3);
      pts.geometry.setAttribute('position', posAttr);
    }
    const pa = posAttr.array;
    for (let i = 0; i < pos.length; i++) pa[i] = Number(pos[i]) || 0;
    posAttr.needsUpdate = true;

    if (cols) {
      let colAttr = pts.geometry.getAttribute('color');
      if (!colAttr || colAttr.array.length < cols.length) {
        const nextCap = Math.max(cols.length, posAttr.array.length);
        colAttr = new THREE.BufferAttribute(new Float32Array(nextCap), 3);
        pts.geometry.setAttribute('color', colAttr);
      }
      const ca = colAttr.array;
      for (let i = 0; i < cols.length; i++) ca[i] = Number(cols[i]) || 0;
      colAttr.needsUpdate = true;
      if (!pts.material.vertexColors) {
        pts.material.vertexColors = true;
        pts.material.color.setHex(0xffffff);
        pts.material.needsUpdate = true;
      }
    } else {
      if (pts.material.vertexColors) {
        pts.material.vertexColors = false;
        pts.material.needsUpdate = true;
      }
      if (spec.color) pts.material.color.set(spec.color);
    }
    const wantShape = spec.particleShape || 'square';
    if (pts.userData.particleShape !== wantShape) {
      pts.userData.particleShape = wantShape;
      pts.material.map = getParticleSprite(wantShape) || null;
      pts.material.needsUpdate = true;
    }
    pts.geometry.setDrawRange(0, Math.floor(pos.length / 3));
    if (spec.particleSize != null) pts.material.size = Number(spec.particleSize);
    if (spec.opacity != null) pts.material.opacity = Number(spec.opacity);
    const wantFog = spec.fog !== false;
    if (pts.material.fog !== wantFog) {
      pts.material.fog = wantFog;
      pts.material.needsUpdate = true;
    }
  }

  function buildPrimitiveOrGroup(spec, rootId) {
    const t = String(spec.type || 'box').toLowerCase();
    if (t === 'group' || Array.isArray(spec.children)) {
      const grp = new THREE.Group();
      grp.userData.softnObjectId = rootId;
      for (const child of spec.children || []) {
        if (!child || typeof child !== 'object') continue;
        const cn = buildPrimitiveOrGroup(child, rootId);
        const [cx, cy, cz] = vec3(child.position);
        cn.position.set(cx, cy, cz);
        if (child.rotation) {
          const [rx, ry, rz] = vec3(child.rotation);
          cn.rotation.set(rx, ry, rz, rotOrderOf(child.rotationOrder));
        }
        if (child.scale != null) {
          if (typeof child.scale === 'number') cn.scale.setScalar(child.scale);
          else {
            const [sx, sy, sz] = vec3(child.scale, 1, 1, 1);
            cn.scale.set(sx, sy, sz);
          }
        }
        grp.add(cn);
      }
      return grp;
    }
    const mesh = new THREE.Mesh(buildGeometry(spec), buildMaterial(spec));
    mesh.castShadow = !!spec.castShadow;
    mesh.receiveShadow = !!spec.receiveShadow;
    if (spec.renderOrder != null && Number.isFinite(Number(spec.renderOrder))) mesh.renderOrder = Number(spec.renderOrder);
    mesh.userData.softnObjectId = rootId;
    return mesh;
  }

  const updateProjection = (w, h) => {
    if (camera.isOrthographicCamera) {
      const aspect = w / h;
      const halfH = (camera.userData.orthoSize || 10) * 0.5;
      camera.left = -halfH * aspect;
      camera.right = halfH * aspect;
      camera.top = halfH;
      camera.bottom = -halfH;
    } else {
      camera.aspect = w / h;
    }
    camera.updateProjectionMatrix();
  };

  const resize = () => {
    if (disposed) return;
    const rect = hostEl.getBoundingClientRect();
    const w = Math.max(120, Math.round(rect.width));
    const h = Math.max(120, Math.round(rect.height));
    if (w === lastW && h === lastH) return;
    lastW = w;
    lastH = h;
    updateProjection(w, h);
    renderer.setSize(w, h, false);
  };
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
  if (ro) ro.observe(hostEl);
  resize();

  const emitLookState = (includeAngles = hasLookAngles) => {
    const detail = { locked: isPointerLocked };
    if (includeAngles) {
      detail.yaw = lookYaw;
      detail.pitch = lookPitch;
    }
    hostEl.dispatchEvent(new CustomEvent('scene3d-look', {
      bubbles: true,
      composed: true,
      detail,
    }));
  };

  const applyParts = (partsMap, partsSpec) => {
    if (!partsMap || !partsSpec || typeof partsSpec !== 'object') return;
    for (const [partName, pSpec] of Object.entries(partsSpec)) {
      const rec = partsMap.get(partName);
      if (!rec || !pSpec) continue;
      const { node, restPos, restRot, restScale } = rec;
      if (pSpec.rotation) {
        const [rx, ry, rz] = vec3(pSpec.rotation);
        node.rotation.set(restRot.x + rx, restRot.y + ry, restRot.z + rz);
      }
      if (pSpec.position) {
        const [px, py, pz] = vec3(pSpec.position);
        node.position.set(restPos.x + px, restPos.y + py, restPos.z + pz);
      }
      if (pSpec.scale != null) {
        if (typeof pSpec.scale === 'number') {
          node.scale.set(restScale.x * pSpec.scale, restScale.y * pSpec.scale, restScale.z * pSpec.scale);
        } else {
          const [sx, sy, sz] = vec3(pSpec.scale, 1, 1, 1);
          node.scale.set(restScale.x * sx, restScale.y * sy, restScale.z * sz);
        }
      }
      if (pSpec.visible !== undefined) node.visible = !!pSpec.visible;
    }
  };

  const syncEnvironment = (cfg) => {
    if (cfg.environment === 'none' || cfg.environment === false) {
      if (loadedEnvUrl !== '__none__') {
        loadedEnvUrl = '__none__';
        scene.environment = null;
      }
      return;
    }
    if (cfg.environmentIntensity != null) {
      scene.environmentIntensity = Number(cfg.environmentIntensity);
    }
    const envUrl = cfg.environment && typeof cfg.environment === 'object' ? cfg.environment.url : null;
    if (!envUrl) {
      if (loadedEnvUrl === '__none__' && envRT) {
        loadedEnvUrl = null;
        scene.environment = envRT.texture;
      }
      return;
    }
    if (envUrl === loadedEnvUrl) return;
    loadedEnvUrl = envUrl;
    const cleanUrl = String(envUrl).replace(/^vfs:/i, '').replace(/^\/+/, '');
    const blobUrl = resolveVfsBlobUrl ? resolveVfsBlobUrl(cleanUrl) : null;
    if (!blobUrl) return;
    approvedUrls.add(blobUrl);
    rgbeLoader.load(
      blobUrl,
      (hdrTex) => {
        if (disposed) { hdrTex.dispose(); return; }
        hdrTex.mapping = THREE.EquirectangularReflectionMapping;
        const nextRT = pmrem.fromEquirectangular(hdrTex);
        hdrTex.dispose();
        if (envRT) envRT.dispose();
        envRT = nextRT;
        scene.environment = envRT.texture;
        if (cfg.environment.background) scene.background = envRT.texture;
      },
      undefined,
      () => {}
    );
  };

  const syncLights = (lights) => {
    const sig = JSON.stringify(lights || []);
    if (sig === lastLightsSig) return;
    lastLightsSig = sig;
    followLights.length = 0;
    attachedLights.length = 0;

    const list = Array.isArray(lights) && lights.length > 0
      ? lights
      : [
          { type: 'hemisphere', color: '#e2e8f0', groundColor: '#1e293b', intensity: 0.7 },
          { type: 'directional', color: '#ffffff', intensity: 1.8, position: { x: 5, y: 8, z: 5 }, castShadow: true },
        ];

    const seenKeys = new Set();
    for (let i = 0; i < list.length; i++) {
      const l = list[i];
      if (!l || typeof l !== 'object') continue;
      const t = String(l.type || 'directional').toLowerCase();
      seenKeys.add(l.id ? `${t}:${l.id}` : `${t}:#${i}`);
    }

    // Recycle removed non-shadow PointLights into freePointLights FIRST so swapping point light A -> B
    // in the same frame reuses A's GPU slot immediately (0 WebGL shader recompiles!).
    for (const [key, entry] of liveLights.entries()) {
      if (seenKeys.has(key)) continue;
      if (entry.type === 'point' && !entry.castShadow && freePointLights.length < 6) {
        entry.light.intensity = 0;
        freePointLights.push(entry.light);
      } else {
        lightGroup.remove(entry.light);
        if (entry.hasTarget && entry.light.target) lightGroup.remove(entry.light.target);
        try { entry.light.dispose?.(); } catch {}
      }
      liveLights.delete(key);
    }

    let hasPointLight = false;
    for (let i = 0; i < list.length; i++) {
      const l = list[i];
      if (!l || typeof l !== 'object') continue;
      const t = String(l.type || 'directional').toLowerCase();
      if (t === 'point') hasPointLight = true;
      const key = l.id ? `${t}:${l.id}` : `${t}:#${i}`;

      const intensity = l.intensity != null ? Number(l.intensity) : 1;
      const isAttached = l.attach === 'camera';
      const wantShadow = Boolean(l.castShadow && (t === 'directional' || t === 'spot'));
      const shadowSig = wantShadow
        ? `${Math.min(2048, Number(l.shadowMapSize) || 1024)}|${l.shadowCameraSize || 12}|${l.shadowNear || 0.5}|${l.shadowFar || 48}|${l.shadowBias ?? -0.0005}`
        : '';

      let entry = liveLights.get(key);
      if (entry && (entry.type !== t || entry.castShadow !== wantShadow || entry.shadowSig !== shadowSig)) {
        if (entry.type === 'point' && !entry.castShadow && freePointLights.length < 6) {
          entry.light.intensity = 0;
          freePointLights.push(entry.light);
        } else {
          lightGroup.remove(entry.light);
          if (entry.hasTarget && entry.light.target) lightGroup.remove(entry.light.target);
          try { entry.light.dispose?.(); } catch {}
        }
        liveLights.delete(key);
        entry = null;
      }

      if (!entry) {
        let light = null;
        let hasTarget = false;
        let reusedFromPool = false;
        if (t === 'ambient') {
          light = new THREE.AmbientLight(l.color || '#ffffff', intensity);
        } else if (t === 'hemisphere') {
          light = new THREE.HemisphereLight(l.color || '#ffffff', l.groundColor || '#1e1b2e', intensity);
        } else if (t === 'point') {
          if (!wantShadow && freePointLights.length > 0) {
            light = freePointLights.pop();
            reusedFromPool = true;
          } else {
            light = new THREE.PointLight(l.color || '#ffffff', intensity, Number(l.distance) || 0, l.decay != null ? Number(l.decay) : 2);
          }
        } else if (t === 'spot') {
          light = new THREE.SpotLight(
            l.color || '#ffffff',
            intensity,
            Number(l.distance) || 0,
            Number(l.angle) || Math.PI / 4,
            Number(l.penumbra) || 0.2,
            l.decay != null ? Number(l.decay) : 2
          );
          if (wantShadow) {
            light.castShadow = true;
            const sz = Math.min(2048, Number(l.shadowMapSize) || 1024);
            light.shadow.mapSize.set(sz, sz);
            if (Number(l.shadowNear) > 0) light.shadow.camera.near = Number(l.shadowNear);
            if (Number(l.shadowFar) > light.shadow.camera.near) light.shadow.camera.far = Number(l.shadowFar);
            light.shadow.bias = l.shadowBias != null ? Number(l.shadowBias) : -0.0005;
          }
          lightGroup.add(light.target);
          hasTarget = true;
        } else {
          light = new THREE.DirectionalLight(l.color || '#ffffff', intensity);
          if (wantShadow) {
            light.castShadow = true;
            const sz = Math.min(2048, Number(l.shadowMapSize) || 1024);
            light.shadow.mapSize.set(sz, sz);
            const halfSpan = Number(l.shadowCameraSize) > 0 ? Number(l.shadowCameraSize) : 12;
            light.shadow.camera.near = Number(l.shadowNear) > 0 ? Number(l.shadowNear) : 0.5;
            light.shadow.camera.far = Number(l.shadowFar) > light.shadow.camera.near ? Number(l.shadowFar) : 48;
            light.shadow.camera.left = -halfSpan;
            light.shadow.camera.right = halfSpan;
            light.shadow.camera.top = halfSpan;
            light.shadow.camera.bottom = -halfSpan;
            light.shadow.bias = l.shadowBias != null ? Number(l.shadowBias) : -0.0005;
          }
          if (l.follow === 'view' || l.follow === 'camera' || isAttached || l.target) {
            lightGroup.add(light.target);
            hasTarget = true;
          }
        }
        if (!reusedFromPool) lightGroup.add(light);
        entry = { type: t, light, hasTarget, castShadow: wantShadow, shadowSig };
        liveLights.set(key, entry);
      }

      // In-place property updates (0 shader recompiles, 0 shadow map reallocations!)
      const light = entry.light;
      light.visible = true;
      light.color.set(l.color || '#ffffff');
      light.intensity = intensity;
      if (t === 'hemisphere') {
        light.groundColor.set(l.groundColor || '#1e1b2e');
      } else if (t === 'point') {
        light.distance = Number(l.distance) || 0;
        light.decay = l.decay != null ? Number(l.decay) : 2;
        const [x, y, z] = vec3(l.position, 0, 3, 0);
        light.position.set(x, y, z);
        if (isAttached) attachedLights.push({ light, offset: new THREE.Vector3(x, y, z), isSpot: false });
      } else if (t === 'spot') {
        light.distance = Number(l.distance) || 0;
        light.angle = Number(l.angle) || Math.PI / 4;
        light.penumbra = Number(l.penumbra) || 0.2;
        light.decay = l.decay != null ? Number(l.decay) : 2;
        const [x, y, z] = vec3(l.position, 0, 5, 5);
        light.position.set(x, y, z);
        if (l.target) {
          const [tx, ty, tz] = vec3(l.target);
          light.target.position.set(tx, ty, tz);
        }
        if (isAttached) attachedLights.push({ light, offset: new THREE.Vector3(x, y, z), isSpot: true });
      } else if (t !== 'ambient') {
        const [x, y, z] = vec3(l.position, 5, 8, 5);
        light.position.set(x, y, z);
        if (l.target) {
          const [tx, ty, tz] = vec3(l.target);
          light.target.position.set(tx, ty, tz);
        }
        if (l.follow === 'view' || l.follow === 'camera' || isAttached) {
          if (!entry.hasTarget) {
            lightGroup.add(light.target);
            entry.hasTarget = true;
          }
          followLights.push({ light, offset: new THREE.Vector3(x, y, z) });
        }
      }
    }

    // Pre-seed 3 spare intensity=0 PointLights once on scenes with point lights so even the VERY FIRST barrel blast / muzzle flash / car fire triggers 0 WebGL shader recompiles!
    if (hasPointLight && !pointPoolSeeded) {
      pointPoolSeeded = true;
      for (let s = 0; s < 3; s++) {
        const spare = new THREE.PointLight(0xffffff, 0, 16, 2);
        lightGroup.add(spare);
        freePointLights.push(spare);
      }
    }
  };

  const emitModelState = (objectId, state, error = '') => {
    if (disposed) return;
    hostEl.dispatchEvent(new CustomEvent('scene3d-modelstate', {
      bubbles: true,
      composed: true,
      detail: error ? { objectId, state, error } : { objectId, state },
    }));
  };

  const applyModelAnimation = (entry, animSpec) => {
    if (!entry.modelRoot || !entry.animations || entry.animations.length === 0 || !animSpec || typeof animSpec !== 'object') {
      entry.animPlaying = false;
      return;
    }
    const wantClipName = typeof animSpec.clip === 'string' ? animSpec.clip : '';
    if (!entry.mixer) {
      entry.mixer = new THREE.AnimationMixer(entry.modelRoot);
    }
    if (!entry.activeAction || entry.activeClipName !== wantClipName) {
      const clip = (wantClipName && entry.animations.find((c) => c && c.name === wantClipName)) || entry.animations[0];
      if (!clip) return;
      if (entry.activeAction) entry.activeAction.stop();
      const action = entry.mixer.clipAction(clip);
      action.reset();
      if (animSpec.loop === false) action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
      action.play();
      entry.activeAction = action;
      entry.activeClip = clip;
      entry.activeClipName = wantClipName;
    }
    const action = entry.activeAction;
    const clip = entry.activeClip;
    if (!action || !clip) return;
    if (typeof animSpec.progress === 'number' && Number.isFinite(animSpec.progress)) {
      const prog = Math.max(0, Math.min(1, animSpec.progress));
      action.paused = false;
      entry.mixer.setTime(prog * (clip.duration || 0));
      action.paused = true;
      entry.animPlaying = false;
    } else if (typeof animSpec.time === 'number' && Number.isFinite(animSpec.time)) {
      const t = Math.max(0, animSpec.time);
      action.paused = false;
      entry.mixer.setTime(t);
      action.paused = true;
      entry.animPlaying = false;
    } else {
      action.paused = animSpec.playing === false;
      entry.animSpeed = animSpec.speed != null ? Number(animSpec.speed) : 1;
      entry.animPlaying = !action.paused;
    }
  };

  const loadGltfTemplate = (blobUrl) => {
    if (gltfTemplates.has(blobUrl)) return Promise.resolve(gltfTemplates.get(blobUrl));
    if (gltfInFlight.has(blobUrl)) return gltfInFlight.get(blobUrl);
    approvedUrls.add(blobUrl);
    const p = new Promise((resolve) => {
      gltfLoader.load(
        blobUrl,
        (gltf) => {
          gltfInFlight.delete(blobUrl);
          if (disposed) {
            disposeTree(gltf.scene, true);
            resolve(null);
            return;
          }
          const tpl = { scene: gltf.scene, animations: Array.isArray(gltf.animations) ? gltf.animations : [] };
          gltfTemplates.set(blobUrl, tpl);
          resolve(tpl);
        },
        undefined,
        () => {
          gltfInFlight.delete(blobUrl);
          resolve(null);
        }
      );
    });
    gltfInFlight.set(blobUrl, p);
    return p;
  };

  const attachModelInstance = (entry, template, targetMap) => {
    if (disposed || targetMap.get(entry.id) !== entry) return;
    const spec = entry.spec;
    const templateScene = template?.scene || template;
    const root = templateScene.clone(true);
    let topY = 0.5;
    if (spec.fit) {
      const box = new THREE.Box3().setFromObject(root);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      const maxDim = Math.max(size.x, size.y, size.z) || 1;
      const s = Number(spec.fit) / maxDim;
      root.scale.setScalar(s);
      root.position.set(-center.x * s, -box.min.y * s, -center.z * s);
      topY = size.y * s;
    }
    entry.localTopY = topY;
    const needMatClone = Boolean(
      (spec.appearance && spec.appearance.colors && Object.keys(spec.appearance.colors).length > 0) ||
      spec.attach === 'camera'
    );
    const wantCastShadow = spec.castShadow !== false;
    const wantReceiveShadow = spec.receiveShadow !== false;
    const needParts = Boolean(spec.parts && typeof spec.parts === 'object');
    root.traverse((node) => {
      if (needParts && node.name) {
        entry.partsMap.set(node.name, {
          node,
          restPos: node.position.clone(),
          restRot: node.rotation.clone(),
          restScale: node.scale.clone(),
        });
      }
      if (node.isMesh) {
        node.userData.sharedGeom = true;
        if (node.material) {
          if (needMatClone) {
            node.material = Array.isArray(node.material)
              ? node.material.map((m) => (m?.clone ? m.clone() : m))
              : (node.material.clone ? node.material.clone() : node.material);
          } else {
            node.userData.sharedMat = true;
          }
        }
        node.castShadow = wantCastShadow;
        node.receiveShadow = wantReceiveShadow;
        node.userData.softnObjectId = entry.id;
        node.userData.partName = node.name || entry.id;
      }
    });
    entry.modelRoot = root;
    entry.animations = template?.animations || [];
    entry.group.add(root);
    if (spec.attach === 'camera') setAttachedRenderState(root, true);
    applyParts(entry.partsMap, entry.spec.parts);
    applyAppearance(root, entry.spec.appearance);
    if (entry.spec.animation) applyModelAnimation(entry, entry.spec.animation);
    emitModelState(entry.id, 'loaded');
  };

  const syncObjectMap = (objects, targetMap, targetGroup) => {
    const list = Array.isArray(objects) ? objects : [];
    const seen = new Set();

    for (let i = 0; i < list.length; i++) {
      const spec = list[i];
      if (!spec || typeof spec !== 'object') continue;
      const id = String(spec.id || spec.name || `obj-${i}`);
      seen.add(id);
      const t = String(spec.type || 'box').toLowerCase();
      let entry = targetMap.get(id);

      const curInstSig = t === 'instanced' ? instancedSig(spec) : null;
      // Only rebuild geometry/material when topology or texture changes;
      // update color, emissive, emissiveIntensity, and opacity IN PLACE on existing meshes!
      const isGroupSpec = t === 'group' || Array.isArray(spec.children);
      const isSimplePrim = t !== 'model' && t !== 'instanced' && t !== 'particles' && !isGroupSpec;
      const matObj = (spec.material && typeof spec.material === 'object') ? spec.material : spec;
      const procTexName = matObj.texture ?? spec.texture;
      const texUrlName = matObj.textureUrl ?? spec.textureUrl;
      const hasProcTex = Boolean(procTexName && typeof procTexName === 'string');
      let curMatSig = null;
      if (isSimplePrim) {
        const rep = matObj.textureRepeat ?? spec.textureRepeat;
        const repStr = Array.isArray(rep) ? rep.join(',') : (rep && typeof rep === 'object' ? `${rep.x},${rep.y}` : String(rep ?? ''));
        curMatSig = [
          hasProcTex ? (matObj.color ?? spec.color ?? '') : '',
          procTexName ?? '',
          texUrlName ?? '',
          matObj.alphaMap ?? spec.alphaMap ?? '',
          spec.shape ?? '',
          spec.width ?? '',
          spec.height ?? '',
          spec.depth ?? '',
          spec.radius ?? '',
          spec.radiusTop ?? '',
          spec.radiusBottom ?? '',
          spec.tube ?? '',
          spec.detail ?? '',
          spec.innerRadius ?? '',
          spec.outerRadius ?? '',
          repStr,
          matObj.bumpScale ?? spec.bumpScale ?? '',
          matObj.wireframe ?? spec.wireframe ?? '',
          matObj.flatShading ?? spec.flatShading ?? '',
          matObj.fog ?? spec.fog ?? '',
          matObj.doubleSided ?? spec.doubleSided ?? '',
          matObj.side ?? spec.side ?? '',
          matObj.alphaTest ?? spec.alphaTest ?? '',
          matObj.blending ?? spec.blending ?? '',
          matObj.depthWrite ?? spec.depthWrite ?? '',
          matObj.depthTest ?? spec.depthTest ?? '',
          spec.renderOrder ?? '',
        ].join('|');
      } else if (isGroupSpec) {
        try {
          curMatSig = `grp:${JSON.stringify(spec.children || [])}`;
        } catch {
          curMatSig = `grp:${(spec.children || []).length}`;
        }
      }
      const curReload = spec.reload ?? 0;
      if (entry && (
        entry.type !== t ||
        entry.modelUrl !== (spec.modelUrl || null) ||
        (t === 'model' && entry.reload !== curReload) ||
        (t === 'instanced' && entry.instSig !== curInstSig) ||
        (curMatSig !== null && entry.matSig !== curMatSig)
      )) {
        if (entry.mixer) {
          try { entry.mixer.stopAllAction(); } catch {}
          if (entry.modelRoot) { try { entry.mixer.uncacheRoot(entry.modelRoot); } catch {} }
        }
        targetGroup.remove(entry.group);
        disposeTree(entry.group, false);
        targetMap.delete(id);
        entry = null;
      }

      if (!entry) {
        const group = new THREE.Group();
        group.userData.softnObjectId = id;
        group.userData.pickable = spec.pickable !== false && spec.attach !== 'camera';
        group.userData.cursor = spec.cursor || (spec.interactive ? 'pointer' : '');
        const [px, py, pz] = vec3(spec.position);
        group.position.set(px, py, pz);

        entry = {
          id,
          type: t,
          modelUrl: spec.modelUrl || null,
          reload: curReload,
          instSig: curInstSig,
          matSig: curMatSig,
          group,
          modelRoot: null,
          animations: [],
          mixer: null,
          activeAction: null,
          activeClip: null,
          activeClipName: '',
          animPlaying: false,
          animSpeed: 1,
          particlesNode: null,
          localTopY: Number(spec.height) ? Number(spec.height) * 0.5 : (Number(spec.radius) || 0.5),
          baseY: py,
          animate: spec.animate || null,
          partsMap: new Map(),
          spec,
        };
        targetMap.set(id, entry);
        targetGroup.add(group);

        if (t === 'model' && spec.modelUrl) {
          const cleanModelUrl = String(spec.modelUrl).replace(/^vfs:/i, '').replace(/^\/+/, '');
          const blobUrl = resolveVfsBlobUrl ? resolveVfsBlobUrl(cleanModelUrl) : null;
          if (blobUrl) {
            const cached = gltfTemplates.get(blobUrl);
            if (cached) {
              attachModelInstance(entry, cached, targetMap);
            } else {
              emitModelState(id, 'pending');
              loadGltfTemplate(blobUrl).then((tpl) => {
                if (disposed || targetMap.get(id) !== entry) return;
                if (tpl) {
                  attachModelInstance(entry, tpl, targetMap);
                } else {
                  emitModelState(id, 'error', `Failed to load model: ${cleanModelUrl}`);
                  const fallback = new THREE.Mesh(
                    new THREE.TorusKnotGeometry(0.65, 0.2, 64, 16),
                    new THREE.MeshStandardMaterial({ color: '#818cf8', metalness: 0.78, roughness: 0.22 })
                  );
                  fallback.position.y = 1.0;
                  fallback.castShadow = true;
                  fallback.userData.softnObjectId = id;
                  group.add(fallback);
                }
              });
            }
          } else {
            emitModelState(id, 'error', `Model not found in bundle: ${cleanModelUrl}`);
          }
        } else if (t === 'instanced') {
          group.add(buildInstancedMesh(spec, id));
        } else if (t === 'particles') {
          const pts = buildParticles(spec, id);
          entry.particlesNode = pts;
          group.add(pts);
        } else {
          const node = buildPrimitiveOrGroup(spec, id);
          if (spec.attach === 'camera') setAttachedRenderState(node, true);
          if (isSimplePrim && node.isMesh) entry.primMesh = node;
          group.add(node);
        }
      }

      // Live updates on existing object
      entry.spec = spec;
      if (entry.primMesh && entry.primMesh.material) {
        const mat = entry.primMesh.material;
        const m = (spec.material && typeof spec.material === 'object') ? spec.material : spec;
        if (!hasProcTex) {
          const cv = m.color ?? spec.color;
          if (cv != null) mat.color.set(cv);
        }
        const em = m.emissive ?? spec.emissive;
        if (em) {
          mat.emissive.set(em);
          mat.emissiveIntensity = (m.emissiveIntensity ?? spec.emissiveIntensity) != null ? Number(m.emissiveIntensity ?? spec.emissiveIntensity) : 1;
        } else if (mat.emissiveIntensity !== 0) {
          mat.emissive.setHex(0x000000);
          mat.emissiveIntensity = 0;
        }
        const op = m.opacity ?? spec.opacity;
        const wantOp = op != null ? Number(op) : 1;
        if (mat.opacity !== wantOp) mat.opacity = wantOp;
        const wantTrans = wantOp < 1 || Boolean(m.transparent ?? spec.transparent) || Boolean(mat.map?.userData?.__softnHasAlpha);
        if (mat.transparent !== wantTrans) {
          mat.transparent = wantTrans;
          mat.needsUpdate = true;
        }
      }
      entry.animate = spec.animate || null;
      entry.group.visible = spec.visible !== false;
      entry.group.userData.pickable = spec.pickable !== false && spec.attach !== 'camera';
      entry.group.userData.cursor = spec.cursor || (spec.interactive ? 'pointer' : '');
      const [px, py, pz] = vec3(spec.position);
      entry.baseY = py;
      if (spec.attach !== 'camera') {
        if (!spec.animate?.floatAmplitude) entry.group.position.set(px, py, pz);
        else { entry.group.position.x = px; entry.group.position.z = pz; }

        if (spec.align) {
          const [ax, ay, az] = vec3(spec.align, 0, 1, 0);
          _alignDir.set(ax, ay, az);
          if (_alignDir.lengthSq() > 1e-8) {
            _alignDir.normalize();
            entry.group.quaternion.setFromUnitVectors(_alignUp, _alignDir);
          }
        } else if (spec.lookAt) {
          const [lx, ly, lz] = vec3(spec.lookAt);
          entry.group.lookAt(lx, ly, lz);
        } else if (spec.rotation) {
          const [rx, ry, rz] = vec3(spec.rotation);
          entry.group.rotation.set(rx, ry, rz, rotOrderOf(spec.rotationOrder));
        }
      }
      if (spec.scale != null) {
        if (typeof spec.scale === 'number') entry.group.scale.setScalar(spec.scale);
        else {
          const [sx, sy, sz] = vec3(spec.scale, 1, 1, 1);
          entry.group.scale.set(sx, sy, sz);
        }
      }
      if (entry.particlesNode) updateParticles(entry.particlesNode, spec);
      if (spec.parts && typeof spec.parts === 'object') {
        if (entry.modelRoot && entry.partsMap.size === 0) {
          entry.modelRoot.traverse((node) => {
            if (node.name) {
              entry.partsMap.set(node.name, {
                node,
                restPos: node.position.clone(),
                restRot: node.rotation.clone(),
                restScale: node.scale.clone(),
              });
            }
          });
        }
        applyParts(entry.partsMap, spec.parts);
      }
      if (entry.modelRoot && spec.appearance) applyAppearance(entry.modelRoot, spec.appearance);
      if (entry.modelRoot && spec.animation) applyModelAnimation(entry, spec.animation);
    }

    for (const [id, entry] of targetMap.entries()) {
      if (!seen.has(id)) {
        if (entry.mixer) {
          try { entry.mixer.stopAllAction(); } catch {}
          if (entry.modelRoot) { try { entry.mixer.uncacheRoot(entry.modelRoot); } catch {} }
        }
        targetGroup.remove(entry.group);
        disposeTree(entry.group, false);
        targetMap.delete(id);
      }
    }
  };

  // Raycaster click & pointer picking + first-person pointerLock/mouseLook
  const raycaster = new THREE.Raycaster();
  const _ndc = new THREE.Vector2();
  const pointerDown = { x: 0, y: 0, active: false };
  let lastMoveEmit = 0;

  const raycastHit = (ev, fromCenter = false) => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    if (fromCenter) {
      _ndc.set(0, 0);
    } else {
      _ndc.set(
        ((ev.clientX - rect.left) / rect.width) * 2 - 1,
        -((ev.clientY - rect.top) / rect.height) * 2 + 1
      );
    }
    raycaster.setFromCamera(_ndc, camera);
    const pickTargets = [];
    for (const entry of liveObjects.values()) {
      if (entry.group.visible && entry.group.userData.pickable) pickTargets.push(entry.group);
    }
    for (const entry of liveStatic.values()) {
      if (entry.group.visible && entry.group.userData.pickable) pickTargets.push(entry.group);
    }
    const screenPt = {
      x: fromCenter ? rect.width * 0.5 : (ev.clientX - rect.left),
      y: fromCenter ? rect.height * 0.5 : (ev.clientY - rect.top),
    };
    const hits = raycaster.intersectObjects(pickTargets, true);
    if (hits.length === 0) {
      return {
        id: '',
        objectId: '',
        rootObjectId: '',
        name: '',
        point: null,
        normal: null,
        distance: 0,
        instanceId: undefined,
        screen: screenPt,
        button: ev.button ?? 0,
        locked: isPointerLocked,
        cursor: '',
      };
    }
    const h0 = hits[0];
    let node = h0.object;
    const partName = node.userData.partName || node.name || '';
    while (node && !node.userData.softnObjectId) node = node.parent;
    const oid = node?.userData?.softnObjectId || '';
    const rootEntry = oid ? (liveObjects.get(oid) || liveStatic.get(oid)) : null;
    const pt = h0.point;
    const nm = h0.face?.normal ? h0.face.normal.clone().transformDirection(h0.object.matrixWorld) : null;
    return {
      id: oid,
      objectId: oid,
      rootObjectId: oid,
      name: partName || oid,
      point: { x: pt.x, y: pt.y, z: pt.z },
      normal: nm ? { x: nm.x, y: nm.y, z: nm.z } : null,
      distance: h0.distance,
      instanceId: typeof h0.instanceId === 'number' ? h0.instanceId : undefined,
      screen: screenPt,
      button: ev.button ?? 0,
      locked: isPointerLocked,
      cursor: rootEntry?.group?.userData?.cursor || node?.userData?.cursor || '',
    };
  };

  const isCanvasLocked = () => {
    if (document.pointerLockElement === canvas) return true;
    if ('pointerLockElement' in shadowRoot) {
      return shadowRoot.pointerLockElement === canvas;
    }
    return Boolean(document.pointerLockElement && pendingLockRequest);
  };

  const tryRequestPointerLock = () => {
    if (disposed || !pointerLockEnabled || isCanvasLocked()) return;
    if (typeof canvas.requestPointerLock !== 'function') return;
    pendingLockRequest = true;
    try {
      const res = canvas.requestPointerLock();
      if (res && typeof res.catch === 'function') {
        res.catch(() => {
          pendingLockRequest = false;
        });
      }
    } catch {
      pendingLockRequest = false;
    }
  };

  const releaseDragLook = () => {
    dragLooking = false;
    if (dragPointerId !== null) {
      const pid = dragPointerId;
      dragPointerId = null;
      try {
        if (canvas.hasPointerCapture?.(pid)) canvas.releasePointerCapture(pid);
      } catch {}
    }
  };

  const turnLookBy = (dx, dy) => {
    lookYaw -= dx * mouseLookSensitivity;
    lookPitch -= dy * mouseLookSensitivity;
    const lim = Math.min(Math.max(pitchLimit, 0.1), 1.55);
    if (lookPitch > lim) lookPitch = lim;
    if (lookPitch < -lim) lookPitch = -lim;
    hasLookAngles = true;
    lookDirty = true;
  };

  const onPointerLockChange = () => {
    const nowLocked = isCanvasLocked();
    if (!nowLocked) pendingLockRequest = false;
    else releaseDragLook();
    if (nowLocked !== isPointerLocked) {
      isPointerLocked = nowLocked;
      emitLookState(hasLookAngles);
    }
  };

  const onPointerLockError = () => {
    pendingLockRequest = false;
  };

  const onDocMouseMove = (ev) => {
    if (!isPointerLocked) return;
    if (Math.abs(ev.movementX) > 400 || Math.abs(ev.movementY) > 400) return;
    turnLookBy(ev.movementX, ev.movementY);
  };

  const onContextMenu = (ev) => {
    if (pointerLockEnabled || mouseLookEnabled) {
      ev.preventDefault();
    }
  };

  const onPointerDown = (ev) => {
    pointerDown.x = ev.clientX;
    pointerDown.y = ev.clientY;
    pointerDown.active = true;
    if (pointerLockEnabled && !isPointerLocked && ev.button === 0) {
      tryRequestPointerLock();
    }
    if ((mouseLookEnabled || pointerLockEnabled) && !isPointerLocked && ev.button === 0 && !dragLooking) {
      dragLooking = true;
      lastDragX = ev.clientX;
      lastDragY = ev.clientY;
      dragPointerId = ev.pointerId;
      try { canvas.setPointerCapture?.(ev.pointerId); } catch {}
    }
    if (wantPickEvents || pointerLockEnabled) {
      const info = raycastHit(ev, isPointerLocked);
      if (info) hostEl.dispatchEvent(new CustomEvent('scene3d-pointerdown', { bubbles: true, composed: true, detail: info }));
      if (isPointerLocked && info) {
        hostEl.dispatchEvent(new CustomEvent('scene3d-pick', { bubbles: true, composed: true, detail: info }));
      }
    }
  };

  const onPointerMove = (ev) => {
    if (dragLooking && !isPointerLocked && (dragPointerId === null || ev.pointerId === dragPointerId)) {
      const dx = ev.clientX - lastDragX;
      const dy = ev.clientY - lastDragY;
      lastDragX = ev.clientX;
      lastDragY = ev.clientY;
      if (dx || dy) turnLookBy(dx, dy);
    }
    // Skip expensive full-scene CPU raycasting on pointermove unless app listens for hover/pointermove!
    if (isPointerLocked) return;
    if (pointerDown.active && !wantPointerMoveEvents) return;
    if (!pointerDown.active && !wantHoverEvents) {
      const wantCursor = mouseLookEnabled ? 'grab' : '';
      if (canvas.style.cursor !== wantCursor) canvas.style.cursor = wantCursor;
      return;
    }
    const now = performance.now();
    if (now - lastMoveEmit < 32) return;
    lastMoveEmit = now;
    const info = raycastHit(ev, false);
    if (!info) return;
    canvas.style.cursor = info.cursor || (mouseLookEnabled ? 'grab' : '');
    if (pointerDown.active) {
      hostEl.dispatchEvent(new CustomEvent('scene3d-pointermove', { bubbles: true, composed: true, detail: info }));
    } else {
      hostEl.dispatchEvent(new CustomEvent('scene3d-hover', { bubbles: true, composed: true, detail: info }));
    }
  };

  const onPointerUp = (ev) => {
    if (dragPointerId !== null && ev.pointerId !== dragPointerId) return;
    pointerDown.active = false;
    releaseDragLook();
    if (!wantPickEvents && !pointerLockEnabled) return;
    const info = raycastHit(ev, isPointerLocked);
    if (info) hostEl.dispatchEvent(new CustomEvent('scene3d-pointerup', { bubbles: true, composed: true, detail: info }));
    if (isPointerLocked) return;
    const dist = Math.hypot(ev.clientX - pointerDown.x, ev.clientY - pointerDown.y);
    if (dist > 6) return;
    if (info && (info.objectId || pointerLockEnabled)) {
      hostEl.dispatchEvent(new CustomEvent('scene3d-pick', { bubbles: true, composed: true, detail: { ...info, dragged: false } }));
    }
  };

  const onPointerCancel = (ev) => {
    if (dragPointerId !== null && ev && ev.pointerId !== undefined && ev.pointerId !== dragPointerId) return;
    pointerDown.active = false;
    releaseDragLook();
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('contextmenu', onContextMenu);
  document.addEventListener('pointerlockchange', onPointerLockChange);
  document.addEventListener('pointerlockerror', onPointerLockError);
  document.addEventListener('mousemove', onDocMouseMove);

  queueMicrotask(() => {
    if (!disposed) hostEl.dispatchEvent(new CustomEvent('scene3d-ready', { bubbles: true, composed: true, detail: { ready: true } }));
  });

  // O(1) 3D SceneAnchor projection
  const anchorVec = new THREE.Vector3();
  const _followOffset = new THREE.Vector3(2, 5, 2);
  const _attOff = new THREE.Vector3();
  const _attEuler = new THREE.Euler();
  const _attQuat = new THREE.Quaternion();
  const _spotTargetOff = new THREE.Vector3();

  const updateAnchors = () => {
    const children = hostEl.children;
    if (!children || children.length === 0) return;
    const w = lastW || wrap.clientWidth;
    const h = lastH || wrap.clientHeight;
    for (let i = 0; i < children.length; i++) {
      const el = children[i];
      const targetId = el.getAttribute('data-scene-anchor');
      if (!targetId) continue;
      const entry = liveObjects.get(targetId) || liveStatic.get(targetId);
      if (!entry || !entry.group.visible) {
        if (el.style.opacity !== '0') el.style.opacity = '0';
        continue;
      }
      anchorVec.copy(entry.group.position);
      anchorVec.y += (entry.localTopY || 0.4) * (entry.group.scale.y || 1);
      const offRaw = el.getAttribute('data-anchor-offset');
      if (offRaw) {
        const off = offRaw.split(',');
        anchorVec.x += Number(off[0]) || 0;
        anchorVec.y += (Number(off[1]) || 0) * 0.45;
        anchorVec.z += Number(off[2]) || 0;
      }
      anchorVec.project(camera);
      if (anchorVec.z > 1) {
        if (el.style.opacity !== '0') el.style.opacity = '0';
        continue;
      }
      const sx = Math.round((anchorVec.x * 0.5 + 0.5) * w);
      const sy = Math.max(24, Math.round((-anchorVec.y * 0.5 + 0.5) * h));
      const nextTransform = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -100%)`;
      if (el._lastAnchorTransform !== nextTransform) {
        el._lastAnchorTransform = nextTransform;
        el.style.position = 'absolute';
        el.style.left = '0';
        el.style.top = '0';
        el.style.transform = nextTransform;
      }
      if (el.style.opacity !== '1') el.style.opacity = '1';
      el.style.pointerEvents = 'none';
    }
  };

  const clock = new THREE.Clock();
  let fpsFrames = 0;
  let fpsTimer = 0;
  const animateLoop = () => {
    if (disposed) return;
    rafId = requestAnimationFrame(animateLoop);
    const dt = Math.min(clock.getDelta(), 0.1);
    const elapsed = clock.elapsedTime;
    fpsFrames++;
    fpsTimer += dt;
    if (fpsTimer >= 0.5) {
      const fps = Math.round(fpsFrames / fpsTimer);
      fpsFrames = 0;
      fpsTimer = 0;
      const rInfo = renderer.info?.render || {};
      hostEl.dispatchEvent(new CustomEvent('scene3d-stats', {
        bubbles: true,
        composed: true,
        detail: {
          fps,
          drawCalls: rInfo.calls || 0,
          triangles: rInfo.triangles || 0,
          width: lastW || wrap.clientWidth,
          height: lastH || wrap.clientHeight,
        },
      }));
    }

    // Object built-in animations + GLB AnimationMixer playback
    for (const entry of liveObjects.values()) {
      if (entry.mixer && entry.animPlaying) entry.mixer.update(dt * (entry.animSpeed || 1));
      const a = entry.animate;
      if (!a) continue;
      if (a.rotateX) entry.group.rotation.x += Number(a.rotateX) * dt;
      if (a.rotateY) entry.group.rotation.y += Number(a.rotateY) * dt;
      if (a.rotateZ) entry.group.rotation.z += Number(a.rotateZ) * dt;
      if (a.floatAmplitude) {
        entry.group.position.y = entry.baseY + Math.sin(elapsed * 2.1) * Number(a.floatAmplitude);
      }
    }
    for (const entry of liveStatic.values()) {
      if (entry.mixer && entry.animPlaying) entry.mixer.update(dt * (entry.animSpeed || 1));
      const a = entry.animate;
      if (!a) continue;
      if (a.rotateX) entry.group.rotation.x += Number(a.rotateX) * dt;
      if (a.rotateY) entry.group.rotation.y += Number(a.rotateY) * dt;
      if (a.rotateZ) entry.group.rotation.z += Number(a.rotateZ) * dt;
    }

    // Camera follow / smoothing / controls
    if (followSpec && followSpec.target && !pointerLockEnabled && !mouseLookEnabled) {
      const targetEntry = liveObjects.get(String(followSpec.target)) || liveStatic.get(String(followSpec.target));
      if (targetEntry) {
        targetEntry.group.updateWorldMatrix(true, false);
        followTargetPos.setFromMatrixPosition(targetEntry.group.matrixWorld);
        followForward.set(0, 0, 1).transformDirection(targetEntry.group.matrixWorld);
        followForward.y = 0;
        if (followForward.lengthSq() > 1e-8) followForward.normalize();
        const dist = Number(followSpec.distance) || 6;
        const height = Number(followSpec.height) || 3;
        const ahead = Number(followSpec.lookAhead) || 0;
        camGoalPos.set(
          followTargetPos.x - followForward.x * dist,
          followTargetPos.y + height,
          followTargetPos.z - followForward.z * dist
        );
        camGoalLook.set(
          followTargetPos.x + followForward.x * ahead,
          followTargetPos.y,
          followTargetPos.z + followForward.z * ahead
        );
        hasCamGoal = true;
      }
    }

    if (hasCamGoal && !controls.enabled) {
      if (cameraSmoothing > 0) {
        const alpha = 1 - Math.exp(-Math.max(1, 20 * (1 - Math.min(0.95, cameraSmoothing))) * dt);
        camera.position.lerp(camGoalPos, alpha);
      } else {
        camera.position.copy(camGoalPos);
      }
      if (!cameraHasExplicitLookAt && (pointerLockEnabled || mouseLookEnabled)) {
        const cp = Math.cos(lookPitch);
        camGoalLook.set(
          camera.position.x + Math.sin(lookYaw) * cp * 10,
          camera.position.y + Math.sin(lookPitch) * 10,
          camera.position.z + Math.cos(lookYaw) * cp * 10
        );
        controls.target.copy(camGoalLook);
      } else if (cameraSmoothing > 0) {
        const alpha = 1 - Math.exp(-Math.max(1, 20 * (1 - Math.min(0.95, cameraSmoothing))) * dt);
        controls.target.lerp(camGoalLook, alpha);
      } else {
        controls.target.copy(camGoalLook);
      }
      camera.lookAt(controls.target);
    } else if (controls.enabled) {
      controls.update();
    }

    // Place camera-attached objects (first-person weapons, tools, flashlights)
    for (const entry of liveObjects.values()) {
      if (entry.spec.attach !== 'camera') continue;
      const [ox, oy, oz] = vec3(entry.spec.position);
      _attOff.set(ox, oy, oz).applyQuaternion(camera.quaternion).add(camera.position);
      entry.group.position.copy(_attOff);
      const [rx, ry, rz] = vec3(entry.spec.rotation);
      _attEuler.set(rx, ry, rz, rotOrderOf(entry.spec.rotationOrder));
      entry.group.quaternion.copy(camera.quaternion).multiply(_attQuat.setFromEuler(_attEuler));
    }

    // Place view-following and camera-attached lights
    for (const fl of followLights) {
      fl.light.position.copy(camera.position).add(fl.offset || _followOffset);
      if (fl.light.target) {
        fl.light.target.position.copy(camera.position);
        fl.light.target.updateMatrixWorld();
      }
    }
    for (const al of attachedLights) {
      _attOff.copy(al.offset).applyQuaternion(camera.quaternion).add(camera.position);
      al.light.position.copy(_attOff);
      if (al.isSpot && al.light.target) {
        _spotTargetOff.set(0, 0, -10).applyQuaternion(camera.quaternion).add(camera.position);
        al.light.target.position.copy(_spotTargetOff);
        al.light.target.updateMatrixWorld();
      }
    }

    if (lookDirty) {
      lookDirty = false;
      emitLookState(true);
    }

    if (!contextLost) {
      try {
        renderer.render(scene, camera);
      } catch {
        // Ignore transient WebGL errors during context loss or teardown
      }
    }
    updateAnchors();

    if (!firstFrameSent) {
      firstFrameSent = true;
      hostEl.dispatchEvent(new CustomEvent('scene3d-firstframe', { bubbles: true, composed: true, detail: { ready: true } }));
    }
  };
  animateLoop();

  return {
    updateStatic(staticList) {
      if (disposed) return;
      syncObjectMap(staticList, liveStatic, staticGroup);
    },
    update(cfg) {
      if (disposed || !cfg) return;
      const bgColor = cfg.background
        || (cfg.sky && typeof cfg.sky === 'object' ? (cfg.sky.middle || cfg.sky.top || cfg.sky.bottom) : null)
        || (cfg.sky ? SKY_COLORS[String(cfg.sky).toLowerCase()] : null);
      if (bgColor && bgColor !== lastBgSig) {
        lastBgSig = bgColor;
        scene.background = new THREE.Color(bgColor);
      }
      if (cfg.fog && cfg.fog.color) {
        const fogSig = `${cfg.fog.color}|${cfg.fog.near}|${cfg.fog.far}|${cfg.fog.density ?? ''}`;
        if (fogSig !== lastFogSig) {
          lastFogSig = fogSig;
          if (cfg.fog.density != null) {
            scene.fog = new THREE.FogExp2(cfg.fog.color, Number(cfg.fog.density) || 0.02);
          } else {
            scene.fog = new THREE.Fog(cfg.fog.color, Number(cfg.fog.near) || 12, Number(cfg.fog.far) || 40);
          }
        }
      } else if (cfg.fog === false && lastFogSig) {
        lastFogSig = '';
        scene.fog = null;
      }

      if (cfg.grid && !gridHelper) {
        const sz = typeof cfg.grid === 'object' ? (Number(cfg.grid.size) || 20) : 20;
        const div = typeof cfg.grid === 'object' ? (Number(cfg.grid.divisions) || 20) : 20;
        gridHelper = new THREE.GridHelper(sz, div, 0x475569, 0x1e293b);
        scene.add(gridHelper);
      } else if (!cfg.grid && gridHelper) {
        scene.remove(gridHelper);
        disposeTree(gridHelper, true);
        gridHelper = null;
      }

      if (cfg.maxPixelRatio != null) {
        const nextPr = Math.min(window.devicePixelRatio || 1, Math.max(0.75, Number(cfg.maxPixelRatio) || 1.5));
        if (Math.abs(nextPr - lastPixelRatio) > 0.05) {
          lastPixelRatio = nextPr;
          renderer.setPixelRatio(nextPr);
          if (lastW > 0 && lastH > 0) renderer.setSize(lastW, lastH, false);
        }
      }
      if (cfg.toneMapping) {
        const tm = TONE_MAP[String(cfg.toneMapping).toLowerCase()];
        if (tm !== undefined && renderer.toneMapping !== tm) renderer.toneMapping = tm;
      }
      if (cfg.toneMappingExposure != null) {
        renderer.toneMappingExposure = Number(cfg.toneMappingExposure);
      }
      if (cfg.shadows !== undefined && renderer.shadowMap.enabled !== !!cfg.shadows) {
        renderer.shadowMap.enabled = !!cfg.shadows;
        scene.traverse((node) => {
          if (node.isMesh && node.material) {
            const mats = Array.isArray(node.material) ? node.material : [node.material];
            for (const m of mats) {
              if (m) m.needsUpdate = true;
            }
          }
        });
      }

      // First-person pointerLock / mouseLook / crosshair / smoothing / event hints
      pointerLockEnabled = !!cfg.pointerLock;
      mouseLookEnabled = !!cfg.mouseLook;
      if (cfg.wantHover !== undefined) wantHoverEvents = !!cfg.wantHover;
      if (cfg.wantPointerMove !== undefined) wantPointerMoveEvents = !!cfg.wantPointerMove;
      if (cfg.wantPick !== undefined) wantPickEvents = !!cfg.wantPick;
      if (cfg.mouseLookSensitivity != null) mouseLookSensitivity = Number(cfg.mouseLookSensitivity) || 0.0022;
      if (cfg.pitchLimit != null) pitchLimit = Number(cfg.pitchLimit) || 1.45;
      if (cfg.cameraSmoothing != null) cameraSmoothing = Math.max(0, Math.min(0.95, Number(cfg.cameraSmoothing) || 0));
      crosshairEl.style.display = cfg.crosshair ? 'block' : 'none';

      if (!pointerLockEnabled && isCanvasLocked()) {
        try { document.exitPointerLock?.(); } catch {}
      }
      if (cfg.lookSync && typeof cfg.lookSync === 'object') {
        if (typeof cfg.lookSync.yaw === 'number' && Number.isFinite(cfg.lookSync.yaw)) {
          lookYaw = cfg.lookSync.yaw;
          hasLookAngles = true;
        }
        if (typeof cfg.lookSync.pitch === 'number' && Number.isFinite(cfg.lookSync.pitch)) {
          lookPitch = cfg.lookSync.pitch;
          hasLookAngles = true;
        }
        if (cfg.lookSync.releaseLock && isCanvasLocked()) {
          try { document.exitPointerLock?.(); } catch {}
        } else if (cfg.lookSync.wantLock && pointerLockEnabled && !isCanvasLocked()) {
          tryRequestPointerLock();
        }
      }

      const applyOrbitOpts = () => {
        controls.enabled = wantOrbit;
        if (cfg.orbit) {
          if (cfg.orbit.minDistance != null) controls.minDistance = Number(cfg.orbit.minDistance);
          if (cfg.orbit.maxDistance != null) controls.maxDistance = Number(cfg.orbit.maxDistance);
          if (cfg.orbit.minPolar != null) controls.minPolarAngle = Number(cfg.orbit.minPolar);
          if (cfg.orbit.maxPolar != null) controls.maxPolarAngle = Number(cfg.orbit.maxPolar);
          if (cfg.orbit.pan !== undefined) controls.enablePan = !!cfg.orbit.pan;
          if (cfg.orbit.zoom !== undefined) controls.enableZoom = !!cfg.orbit.zoom;
        }
      };
      const wantOrbit = cfg.orbitControls !== false && !pointerLockEnabled && !mouseLookEnabled;
      applyOrbitOpts();

      if (cfg.camera) {
        const wantOrtho = cfg.camera.type === 'orthographic';
        if (wantOrtho !== !!camera.isOrthographicCamera) {
          const prevPos = camera.position.clone();
          const prevTarget = controls.target.clone();
          const w = lastW || 800, h = lastH || 450;
          camera = wantOrtho
            ? new THREE.OrthographicCamera(-5, 5, 5, -5, Number(cfg.camera.near) || 0.1, Number(cfg.camera.far) || 1000)
            : new THREE.PerspectiveCamera(Number(cfg.camera.fov) || 60, w / h, Number(cfg.camera.near) || 0.1, Number(cfg.camera.far) || 1000);
          camera.userData.orthoSize = Number(cfg.camera.size) || 10;
          camera.position.copy(prevPos);
          updateProjection(w, h);
          controls.dispose();
          controls = new OrbitControls(camera, canvas);
          controls.enableDamping = true;
          controls.dampingFactor = 0.07;
          applyOrbitOpts();
          controls.target.copy(prevTarget);
          controls.update();
          lastCameraSig = '';
        }

        followSpec = cfg.camera.follow && typeof cfg.camera.follow === 'object' ? cfg.camera.follow : null;
        const camSig = JSON.stringify(cfg.camera);
        if (camSig !== lastCameraSig) {
          lastCameraSig = camSig;
          let projDirty = false;
          if (!camera.isOrthographicCamera && cfg.camera.fov && camera.fov !== Number(cfg.camera.fov)) {
            camera.fov = Number(cfg.camera.fov);
            projDirty = true;
          }
          if (camera.isOrthographicCamera && cfg.camera.size && camera.userData.orthoSize !== Number(cfg.camera.size)) {
            camera.userData.orthoSize = Number(cfg.camera.size);
            projDirty = true;
          }
          if (cfg.camera.near != null && Number(cfg.camera.near) > 0 && camera.near !== Number(cfg.camera.near)) {
            camera.near = Number(cfg.camera.near);
            projDirty = true;
          }
          if (cfg.camera.far != null && Number(cfg.camera.far) > camera.near && camera.far !== Number(cfg.camera.far)) {
            camera.far = Number(cfg.camera.far);
            projDirty = true;
          }
          if (projDirty) updateProjection(lastW || 800, lastH || 450);

          if (!followSpec) {
            const [cx, cy, cz] = vec3(cfg.camera.position, 4.4, 2.8, 5.6);
            cameraHasExplicitLookAt = cfg.camera.lookAt != null;
            camGoalPos.set(cx, cy, cz);
            if (cameraHasExplicitLookAt) {
              const [lx, ly, lz] = vec3(cfg.camera.lookAt, 0, 1, 0);
              if (!hasLookAngles && (pointerLockEnabled || mouseLookEnabled)) {
                const dx = lx - cx;
                const dy = ly - cy;
                const dz = lz - cz;
                const horiz = Math.hypot(dx, dz);
                if (horiz > 1e-5 || Math.abs(dy) > 1e-5) {
                  lookYaw = Math.atan2(dx, dz);
                  lookPitch = Math.atan2(dy, horiz);
                }
              }
              camGoalLook.set(lx, ly, lz);
            } else if (pointerLockEnabled || mouseLookEnabled) {
              const cp = Math.cos(lookPitch);
              camGoalLook.set(cx + Math.sin(lookYaw) * cp * 10, cy + Math.sin(lookPitch) * 10, cz + Math.cos(lookYaw) * cp * 10);
            } else {
              camGoalLook.set(0, 1, 0);
            }
            if (!hasCamGoal || controls.enabled || cameraSmoothing <= 0) {
              camera.position.set(cx, cy, cz);
              controls.target.copy(camGoalLook);
              camera.lookAt(camGoalLook);
              if (controls.enabled) controls.update();
            }
            hasCamGoal = true;
          }
        }
      }

      syncEnvironment(cfg);
      syncLights(cfg.lights);
      syncObjectMap(cfg.objects, liveObjects, objectGroup);
    },
    revokeNetUrls() {
      for (const u of [...approvedUrls]) {
        if (/^(?:https?:)?\/\//i.test(String(u))) approvedUrls.delete(u);
      }
      for (const [key, tx] of [...urlTextures.entries()]) {
        if (/^(?:https?:)?\/\//i.test(key)) {
          try { tx.dispose(); } catch {}
          urlTextures.delete(key);
        }
      }
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(rafId);
      if (ro) ro.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
      canvas.removeEventListener('contextmenu', onContextMenu);
      canvas.removeEventListener('webglcontextlost', onContextLost, false);
      canvas.removeEventListener('webglcontextrestored', onContextRestored, false);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      document.removeEventListener('pointerlockerror', onPointerLockError);
      document.removeEventListener('mousemove', onDocMouseMove);
      if (isCanvasLocked()) {
        try { document.exitPointerLock?.(); } catch {}
      }
      controls.dispose();
      if (gridHelper) {
        scene.remove(gridHelper);
        disposeTree(gridHelper, true);
        gridHelper = null;
      }
      for (const entry of liveLights.values()) { try { entry.light.dispose?.(); } catch {} }
      liveLights.clear();
      for (const pl of freePointLights) { try { pl.dispose?.(); } catch {} }
      freePointLights.length = 0;
      for (const entry of liveObjects.values()) {
        if (entry.mixer) {
          try { entry.mixer.stopAllAction(); } catch {}
          if (entry.modelRoot) { try { entry.mixer.uncacheRoot(entry.modelRoot); } catch {} }
        }
        disposeTree(entry.group, false);
      }
      liveObjects.clear();
      for (const entry of liveStatic.values()) {
        if (entry.mixer) {
          try { entry.mixer.stopAllAction(); } catch {}
          if (entry.modelRoot) { try { entry.mixer.uncacheRoot(entry.modelRoot); } catch {} }
        }
        disposeTree(entry.group, false);
      }
      liveStatic.clear();
      for (const tpl of gltfTemplates.values()) disposeTree(tpl?.scene || tpl, true);
      gltfTemplates.clear();
      gltfInFlight.clear();
      for (const tx of proceduralTextures.values()) { try { tx.dispose(); } catch {} }
      proceduralTextures.clear();
      for (const tx of urlTextures.values()) { try { tx.dispose(); } catch {} }
      urlTextures.clear();
      for (const tx of particleSprites.values()) { try { tx.dispose(); } catch {} }
      particleSprites.clear();
      if (envRT) envRT.dispose();
      pmrem.dispose();
      try { renderer.forceContextLoss?.(); } catch {}
      renderer.dispose();
    },
  };
}
