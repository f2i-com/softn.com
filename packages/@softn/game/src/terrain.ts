import * as THREE from 'three';
import type { GameNode } from './project';

/** A square XZ height field. Rows run from -Z to +Z, columns from -X to +X.
 * Resolution counts cells, so there is one extra vertex on each axis. */
export interface TerrainData {
  size: number;
  resolution: number;
  heights: number[];
}

export interface TerrainBrush {
  mode: 'raise' | 'lower' | 'smooth' | 'flatten';
  radius: number;
  strength: number;
}

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const rounded = (n: number) => Math.round(n * 10000) / 10000;
const maxHeight = 64;

export function validateTerrain(value: unknown): asserts value is TerrainData {
  const t = value as TerrainData;
  if (!t || !Number.isFinite(t.size) || t.size < 2 || t.size > 512 ||
    !Number.isInteger(t.resolution) || t.resolution < 1 || t.resolution > 64 ||
    !Array.isArray(t.heights) || t.heights.length !== (t.resolution + 1) ** 2) {
    throw new Error('Invalid terrain dimensions or missing height data.');
  }
  for (const h of t.heights) {
    if (!Number.isFinite(h) || Math.abs(h) > maxHeight) throw new Error('Terrain heights must be between -64 and 64.');
  }
}

/** Deterministic rolling hills with a low, open spawn area at the origin. */
export function createTerrain(size = 18, resolution = 32): TerrainData {
  const terrain: TerrainData = { size, resolution, heights: [] };
  if (!Number.isInteger(resolution) || resolution < 1 || resolution > 64) {
    throw new Error('Use between 1 and 64 terrain cells per axis.');
  }
  for (let row = 0; row <= resolution; row++) {
    for (let col = 0; col <= resolution; col++) {
      const x = 2 * col / resolution - 1;
      const z = 2 * row / resolution - 1;
      const hill = (a: number, b: number, width: number) =>
        Math.exp(-((x - a) ** 2 + (z - b) ** 2) / width);
      const h = 2.65 * hill(-.68, -.51, .17) + 1.95 * hill(.31, -.77, .14) +
        1.22 * hill(.8, .14, .12) + 1.1 * hill(-.62, .65, .18) +
        .13 * Math.sin(12 * x + 2 * z) * Math.cos(9 * z);
      terrain.heights.push(rounded(h * Math.min(1, 4 * (x * x + z * z))));
    }
  }
  validateTerrain(terrain);
  return terrain;
}

/** Interpolate the same two triangles as buildTerrain, including the far edges. */
export function terrainHeight(data: TerrainData, x: number, z: number) {
  const { size, resolution: n, heights: h } = data;
  const u = clamp((x / size + .5) * n, 0, n);
  const v = clamp((z / size + .5) * n, 0, n);
  const i = Math.min(Math.floor(u), n - 1), j = Math.min(Math.floor(v), n - 1);
  const a = j * (n + 1) + i, c = a + n + 1;
  const tx = u - i, tz = v - j;
  if (tx + tz <= 1) return h[a] + tx * (h[a + 1] - h[a]) + tz * (h[c] - h[a]);
  return h[c + 1] + (1 - tx) * (h[c] - h[c + 1]) + (1 - tz) * (h[a + 1] - h[c + 1]);
}

/** World-space surface height. Terrain nodes can be translated, scaled and yawed. */
export function sampleTerrainHeight(node: GameNode, x: number, z: number): number | undefined {
  const terrain = node.terrain;
  if (!terrain) return;
  const yaw = node.rotation[1] * Math.PI / 180;
  const dx = x - node.position[0], dz = z - node.position[2];
  const lx = (Math.cos(yaw) * dx - Math.sin(yaw) * dz) / node.scale[0];
  const lz = (Math.sin(yaw) * dx + Math.cos(yaw) * dz) / node.scale[2];
  if (Math.max(Math.abs(lx), Math.abs(lz)) > terrain.size / 2 + 1e-8) return;
  return node.position[1] + node.scale[1] * terrainHeight(terrain, lx, lz);
}

/** One brush dab in local XZ units. Pass the first stroke height to flatten a level path. */
export function sculptTerrain(data: TerrainData, brush: TerrainBrush, x: number, z: number,
  flattenHeight = terrainHeight(data, x, z)): TerrainData {
  const { resolution: n, size, heights } = data;
  const { radius, strength, mode } = brush;
  if (!Number.isFinite(radius) || radius <= 0 || !Number.isFinite(strength) || strength < 0 || strength > 1 ||
      !Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(flattenHeight)) {
    throw new Error('Use a positive terrain brush radius and a strength from 0 to 1.');
  }
  const step = size / n;
  const u = (x + size / 2) / step, v = (z + size / 2) / step, r = radius / step;
  const next = heights.slice();
  for (let j = Math.max(0, Math.ceil(v - r)); j <= Math.min(n, v + r); j++) {
    for (let i = Math.max(0, Math.ceil(u - r)); i <= Math.min(n, u + r); i++) {
      const t = 1 - Math.hypot(i - u, j - v) / r;
      if (t <= 0) continue;
      const weight = strength * t * t * (3 - 2 * t);
      const index = j * (n + 1) + i;
      const h = heights[index];
      let change: number;
      if (mode === 'smooth') {
        let sum = 0, count = 0;
        for (let b = Math.max(0, j - 1); b <= Math.min(n, j + 1); b++) {
          for (let a = Math.max(0, i - 1); a <= Math.min(n, i + 1); a++) {
            sum += heights[b * (n + 1) + a];
            count++;
          }
        }
        change = sum / count - h;
      } else if (mode === 'flatten') change = flattenHeight - h;
      else change = mode === 'raise' ? .55 : -.55;
      next[index] = rounded(clamp(h + change * weight, -maxHeight, maxHeight));
    }
  }
  return { ...data, heights: next };
}

/** Reuse GPU buffers while the editor previews a stroke. */
export function updateTerrain(mesh: THREE.Mesh, data: TerrainData, tint: string) {
  const geometry = mesh.geometry;
  const positions = geometry.getAttribute('position');
  const colors = geometry.getAttribute('color');
  const { heights, size, resolution: n } = data;
  const grass = new THREE.Color(tint);
  const valley = new THREE.Color('#317960');
  const stone = new THREE.Color('#948980');
  const peak = new THREE.Color('#eff2ea');
  const color = new THREE.Color();
  for (let i = 0; i < heights.length; i++) {
    const x = i % (n + 1), z = Math.floor(i / (n + 1)), h = heights[i];
    positions.setXYZ(i, size * (x / n - .5), h, size * (z / n - .5));
    const slope = Math.max(
      Math.abs(h - heights[x ? i - 1 : i + 1]),
      Math.abs(h - heights[z ? i - n - 1 : i + n + 1]),
    ) * n / size;
    color.copy(grass).lerp(valley, clamp(.25 - h * .46, 0, .9))
      .lerp(stone, clamp(Math.max((h - 1.25) / 1.3, slope - .55), 0, 1))
      .lerp(peak, clamp((h - 2.6) / 1.4, 0, 1))
      .multiplyScalar(.98 + .074 * Math.sin(31 * i + z));
    colors.setXYZ(i, color.r, color.g, color.b);
  }
  positions.needsUpdate = colors.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
}

export function buildTerrain(node: GameNode) {
  const data = node.terrain;
  validateTerrain(data);
  const n = data.resolution;
  const geometry = new THREE.BufferGeometry();
  const count = data.heights.length;
  const uv = new Float32Array(count * 2);
  const indices = [];
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const a = j * (n + 1) + i;
      uv[a * 2] = i / n;
      uv[a * 2 + 1] = 1 - j / n;
      if (i === n || j === n) continue;
      const c = a + n + 1;
      indices.push(a, c, a + 1, a + 1, c, c + 1);
    }
  }
  geometry.setIndex(indices);
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: node.roughness, metalness: node.metalness, side: THREE.DoubleSide,
  }));
  mesh.castShadow = mesh.receiveShadow = true;
  updateTerrain(mesh, data, node.color);
  return mesh;
}
