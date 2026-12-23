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

/** Radius of the upright cylinder around a terrain, whichever way it is turned. */
export const terrainReach = (node: GameNode, terrain: TerrainData) =>
  Math.hypot(node.scale[0], node.scale[2]) * terrain.size * .5000001;

/** World-space surface height. Terrain nodes can be translated, scaled and yawed. */
export function sampleTerrainHeight(node: GameNode, x: number, z: number): number | undefined {
  const terrain = node.terrain;
  if (!terrain) return;
  const dx = x - node.position[0], dz = z - node.position[2];
  if (dx * dx + dz * dz > terrainReach(node, terrain) ** 2) return;
  const yaw = node.rotation[1] * Math.PI / 180;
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

/** Reuse GPU buffers while the editor previews a stroke. A landscape has thousands of corners
 * and a packed game builds it in an interpreter, so this works on the arrays themselves. */
export function updateTerrain(mesh: THREE.Mesh, data: TerrainData, tint: string) {
  const geometry = mesh.geometry;
  const positions = geometry.getAttribute('position'), normals = geometry.getAttribute('normal'), colors = geometry.getAttribute('color');
  const at = positions.array, normal = normals.array, tone = colors?.array;
  const { heights, size, resolution: n } = data, row = n + 1, half = size / 2, step = size / n;
  const [grass, valley, stone, peak] = [tint, '#317960', '#948980', '#eff2ea'].map(value => new THREE.Color(value).toArray());
  let low = Infinity, high = -Infinity;
  for (let z = 0, i = 0, k = 0; z <= n; z++) for (let x = 0; x <= n; x++, i++, k += 3) {
    const h = heights[i];
    if (h < low) low = h;
    if (h > high) high = h;
    at[k] = x * step - half;
    at[k + 1] = h;
    at[k + 2] = z * step - half;
    // The sum of the triangles around a corner, each as large as it is. A cell is cut from its
    // corner at +X to the one at +Z.
    const west = x > 0, east = x < n, north = z > 0, south = z < n;
    let nx = 0, nz = 0, count = 0;
    if (east && south) { nx += h - heights[i + 1]; nz += h - heights[i + row]; count++; }
    if (west && south) {
      const w = heights[i - 1], corner = heights[i + row - 1], s = heights[i + row];
      nx += w - h + corner - s;
      nz += w - corner + h - s;
      count += 2;
    }
    if (east && north) {
      const e = heights[i + 1], up = heights[i - row], corner = heights[i - row + 1];
      nx += up - corner + h - e;
      nz += up - h + corner - e;
      count += 2;
    }
    if (west && north) { nx += heights[i - 1] - h; nz += heights[i - row] - h; count++; }
    const ny = count * step, long = Math.sqrt(nx * nx + ny * ny + nz * nz);
    normal[k] = nx / long;
    normal[k + 1] = ny / long;
    normal[k + 2] = nz / long;
    if (!tone) continue;
    const slope = Math.max(Math.abs(h - heights[x ? i - 1 : i + 1]), Math.abs(h - heights[z ? i - row : i + row])) / step;
    const lowland = clamp(.25 - h * .46, 0, .9), rock = clamp(Math.max((h - 1.25) / 1.3, slope - .55), 0, 1), snow = clamp((h - 2.6) / 1.4, 0, 1);
    const shade = .98 + .074 * Math.sin(31 * i + z);
    for (let c = 0; c < 3; c++) {
      let v = grass[c];
      v += (valley[c] - v) * lowland;
      v += (stone[c] - v) * rock;
      v += (peak[c] - v) * snow;
      tone[k + c] = v * shade;
    }
  }
  positions.needsUpdate = normals.needsUpdate = true;
  if (colors) colors.needsUpdate = true;
  const box = geometry.boundingBox ??= new THREE.Box3(), ball = geometry.boundingSphere ??= new THREE.Sphere();
  box.min.set(-half, low, -half);
  box.max.set(half, high, half);
  box.getBoundingSphere(ball);
}

export function buildTerrain(node: GameNode) {
  const data = node.terrain;
  validateTerrain(data);
  const n = data.resolution, row = n + 1, count = row * row;
  const geometry = new THREE.BufferGeometry(), uv = new Float32Array(count * 2);
  const indices = count > 65535 ? new Uint32Array(n * n * 6) : new Uint16Array(n * n * 6);
  for (let j = 0, k = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const a = j * row + i;
      uv[a * 2] = i / n;
      uv[a * 2 + 1] = 1 - j / n;
      if (i === n || j === n) continue;
      const c = a + row;
      indices[k++] = a;
      indices[k++] = c;
      indices[k++] = a + 1;
      indices[k++] = a + 1;
      indices[k++] = c;
      indices[k++] = c + 1;
    }
  }
  // A program of its own colours the ground, unless it reads the colours of the corners.
  const own = node.shader?.program, tinted = !own || /color/i.test(own.vertex);
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  for (const name of tinted ? ['position', 'color', 'normal'] : ['position', 'normal']) geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    vertexColors: tinted, roughness: node.roughness, metalness: node.metalness, side: THREE.DoubleSide,
  }));
  mesh.castShadow = mesh.receiveShadow = true;
  updateTerrain(mesh, data, node.color);
  return mesh;
}
