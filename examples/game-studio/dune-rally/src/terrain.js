import { cells, side, tiles } from './routes.js'

/** Height of the valley and its slope, from the tiles that the scene is made of. */
export function readValley(project) {
  const span = side / tiles, step = span / cells, half = side / 2, list = []
  for (const node of project.nodes) if (node.id.startsWith('ground-')) list[Math.round((node.position[2] + half) / span - 0.5) * tiles + Math.round((node.position[0] + half) / span - 0.5)] = node.terrain.heights
  const height = (x, z) => {
    const u = Math.min(Math.max((x + half) / span, 0), tiles - 1e-6), v = Math.min(Math.max((z + half) / span, 0), tiles - 1e-6), a = Math.floor(u), b = Math.floor(v), h = list[b * tiles + a]
    const p = (u - a) * cells, q = (v - b) * cells, i = Math.floor(p), j = Math.floor(q), s = p - i, t = q - j, k = j * (cells + 1) + i, m = k + cells + 1
    // The two triangles that are drawn and driven on.
    return s + t <= 1 ? h[k] + s * (h[k + 1] - h[k]) + t * (h[m] - h[k]) : h[m + 1] + (1 - s) * (h[m] - h[m + 1]) + (1 - t) * (h[k + 1] - h[m + 1])
  }
  return {
    height,
    /** How much of the sun gets past the rocks to a place: 1 is all of it. */
    sunny(x, y, z, way) {
      let clear = 1
      for (let d = 4; d < 150 && y + way.y * d < 46; d *= 1.32) clear = Math.min(clear, 0.5 + (y + way.y * d - height(x + way.x * d, z + way.z * d)) / (0.8 + d * 0.06))
      return Math.max(0, Math.min(1, clear))
    },
    /** Whether one sees from one place to the other. */
    clear(ax, ay, az, bx, by, bz) {
      for (let k = 1; k < 12; k++) if (height(ax + ((bx - ax) * k) / 12, az + ((bz - az) * k) / 12) > ay + ((by - ay) * k) / 12 - 0.2) return false
      return true
    },
    /** Into `out`: the way up from the ground, which has the length 1. */
    normal(x, z, out) {
      return out.set(height(x - step, z) - height(x + step, z), step * 2, height(x, z - step) - height(x, z + step)).normalize()
    },
  }
}
