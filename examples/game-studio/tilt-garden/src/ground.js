// The ground of a board: its shape and what it is made of, from the lists in boards.js.
// The game asks it where the marble rolls, and the tools draw the same shape into pictures.
export const tray = { x: 9, z: 5.8, rim: 0.62, wide: 0.55 }
export const water = -0.24
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v))
export const mix = (a, b, t) => a + (b - a) * t
export const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}
/** A smooth line through points of any size, `parts` pieces between two of them. */
export function curve(points, parts = 8) {
  const out = [], at = (i) => points[clamp(i, 0, points.length - 1)]
  for (let i = 0; i < points.length - 1; i++) for (let k = 0; k < parts; k++) {
    const t = k / parts, [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
    out.push(b.map((v, n) => 0.5 * (2 * v + (c[n] - a[n]) * t + (2 * a[n] - 5 * v + 4 * c[n] - d[n]) * t * t + (3 * v - a[n] - 3 * c[n] + d[n]) * t * t * t)))
  }
  out.push(points[points.length - 1])
  return out
}
const hash = (x, y) => {
  const n = Math.imul(x * 374761393 + y * 668265263, 1274126177)
  return ((n ^ (n >>> 15)) >>> 0) / 4294967296
}
/** Soft bumps from -1 to 1. */
export function bumps(x, y) {
  const a = Math.floor(x), b = Math.floor(y), u = x - a, v = y - b, s = u * u * (3 - 2 * u), t = v * v * (3 - 2 * v)
  return mix(mix(hash(a, b), hash(a + 1, b), s), mix(hash(a, b + 1), hash(a + 1, b + 1), s), t) * 2 - 1
}
/** How far x, z is from a line of points, and what the line's own numbers are there. */
function along(line, x, z, X, Z, more) {
  let best = 1e9, value = 0
  for (let i = 0; i < line.length - 1 || !i; i++) {
    const a = line[i], b = line[i + 1] ?? a, dx = b[X] - a[X], dz = b[Z] - a[Z], long = dx * dx + dz * dz
    const t = long ? clamp(((x - a[X]) * dx + (z - a[Z]) * dz) / long) : 0, ex = x - a[X] - dx * t, ez = z - a[Z] - dz * t, d = ex * ex + ez * ez
    if (d < best) {
      best = d
      if (more !== undefined) value = a[more] + (b[more] - a[more]) * t
    }
  }
  return [Math.sqrt(best), value]
}
const bounds = (line, X, Z, wide) => [Math.min(...line.map((p) => p[X])) - wide, Math.max(...line.map((p) => p[X])) + wide, Math.min(...line.map((p) => p[Z])) - wide, Math.max(...line.map((p) => p[Z])) + wide]
const within = ([a, b, c, d], x, z) => x > a && x < b && z > c && z < d
/** Distance to an outline of [x, z], negative inside. */
export function edge(points, x, z) {
  let best = 1e9, inside = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, az] = points[i], [bx, bz] = points[j], ex = bx - ax, ez = bz - az, wx = x - ax, wz = z - az, t = clamp((wx * ex + wz * ez) / (ex * ex + ez * ez)), dx = wx - ex * t, dz = wz - ez * t
    best = Math.min(best, dx * dx + dz * dz)
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside
  }
  return Math.sqrt(best) * (inside ? -1 : 1)
}
const cell = 0.125, wide = 160, deep = 108, west = -10, north = -6.75
export function makeGround(board) {
  const paths = (board.paths ?? []).map((p) => {
    const line = curve(p.at)
    return { ...p, line, box: bounds(line, 0, 2, p.w / 2 + 0.9) }
  })
  const ponds = (board.ponds ?? []).map((p) => ({ ...p, box: bounds(p.at, 0, 1, p.r + 0.7) }))
  const flats = board.flats ?? [], hills = board.hills ?? [], bowls = board.bowls ?? [], isles = board.isles ?? [], rough = board.rough ?? 0.05
  const ground = {
    /** Distance to the shore, negative in the water. */
    shore(x, z) {
      let d = 9
      for (const p of ponds) if (within(p.box, x, z)) d = Math.min(d, along(p.at, x, z, 0, 1)[0] - p.r)
      for (const [a, b, r] of isles) d = Math.max(d, r - Math.hypot(x - a, z - b))
      return d < 1.2 ? d + bumps(x * 1.3 + 7, z * 1.3) * 0.1 : d
    },
    /** Distance to the edge of the nearest path, negative on it, and the path. */
    path(x, z) {
      let best = 9, kind
      for (const p of paths) if (within(p.box, x, z)) {
        const d = along(p.line, x, z, 0, 2)[0] - p.w / 2
        if (d < best) [best, kind] = [d, p.kind]
      }
      return [best, kind]
    },
    /** The height as it was planned. `heightAt` is quicker. */
    plan(x, z) {
      let h = board.base ?? 0.1
      h += bumps(x * 0.9, z * 0.9) * rough + bumps(x * 2.3 + 5, z * 2.3) * rough * 0.4
      for (const f of flats) h = mix(h, f.y, 1 - smooth(-(f.soft ?? 0.12), f.soft ?? 0.12, edge(f.at, x, z)))
      for (const [a, b, high, size] of hills) {
        const d = ((x - a) ** 2 + (z - b) ** 2) / (size * size)
        if (d < 6) h += high * Math.exp(-d) * (1 - d / 6)
      }
      for (const p of paths) if (within(p.box, x, z)) {
        const [d, y] = along(p.line, x, z, 0, 2, 1), half = p.w / 2, k = Math.min(1, d / half)
        // A path is a shallow channel.
        h = mix(y - 0.05 + 0.1 * k * k, h, smooth(half, half + (p.soft ?? 0.55), d))
      }
      const d = ponds.length ? ground.shore(x, z) : 9
      if (d < 0.4) h = mix(h, -1, smooth(0.32, -0.42, d))
      for (const [a, b] of bowls) {
        const q = Math.hypot(x - a, z - b)
        if (q < 0.9) h += -0.1 * (1 - smooth(0.1, 0.62, q)) + 0.006 * Math.exp(-(((q - 0.74) / 0.12) ** 2))
      }
      return h
    },
    kindAt(x, z) {
      const [d, kind] = ground.path(x, z)
      if (d < 0.04) return kind
      if (board.sand && (board.sand === true || board.sand.some((s) => edge(s, x, z) < 0))) return 'sand'
      return board.ground ?? 'moss'
    },
  }
  // Only what the marble comes near is ever worked out.
  const grid = new Float32Array(wide * deep).fill(NaN)
  const point = (i, j) => {
    const at = j * wide + i, h = grid[at]
    return h === h ? h : (grid[at] = ground.plan(west + i * cell, north + j * cell))
  }
  ground.heightAt = (x, z) => {
    const u = clamp((x - west) / cell, 0, wide - 1.001), v = clamp((z - north) / cell, 0, deep - 1.001), i = Math.floor(u), j = Math.floor(v), s = u - i, t = v - j
    return mix(mix(point(i, j), point(i + 1, j), s), mix(point(i, j + 1), point(i + 1, j + 1), s), t)
  }
  return ground
}
