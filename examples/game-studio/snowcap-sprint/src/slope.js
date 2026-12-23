import { across, along, cells, kicker, kickersOf, runs, span } from './runs.js'

/** The snow as it is ridden on: the tiles of the scene and the kickers that stand on them. */
export function readSlope(project) {
  const halfX = (span * across) / 2, halfZ = (span * along) / 2, list = []
  for (const { id, position: [x, y, z], terrain } of project.nodes) if (id.startsWith('ground-')) list[Math.round((z + halfZ) / span - 0.5) * across + Math.round((x + halfX) / span - 0.5)] = { heights: terrain.heights, y }
  /** The two triangles of a cell, as they are drawn. */
  const snow = (x, z) => {
    const u = Math.min(Math.max((x + halfX) / span, 0), across - 1e-6), v = Math.min(Math.max((z + halfZ) / span, 0), along - 1e-6), a = Math.floor(u), b = Math.floor(v), { heights: h, y } = list[b * across + a]
    const p = (u - a) * cells, q = (v - b) * cells, i = Math.floor(p), j = Math.floor(q), s = p - i, t = q - j, k = j * (cells + 1) + i, m = k + cells + 1
    return y + (s + t <= 1 ? h[k] + s * (h[k + 1] - h[k]) + t * (h[m] - h[k]) : h[m + 1] + (1 - s) * (h[m] - h[m + 1]) + (1 - t) * (h[k + 1] - h[m + 1]))
  }
  const jumps = runs.map((run) => kickersOf(run).map((k) => {
    const c = Math.cos(k.way), s = Math.sin(k.way), at = (along_, aside) => snow(k.x + s * -along_ + c * aside, k.z - c * along_ - s * aside)
    // It is built up from the snow under its foot, so that its lip points up from the slope there.
    const foot = at(0, 0), end = at(kicker.long, 0)
    return { ...k, c, s, foot, grade: (end - foot) / kicker.long }
  }))
  /** How far along and beside a kicker a place is. */
  const on = (k, x, z) => {
    const dx = x - k.x, dz = z - k.z
    return [-dx * k.s - dz * k.c, dx * k.c - dz * k.s]
  }
  /** Height of a kicker's snow over the slope, `t` from 0 at its foot to 1 at its lip. */
  const rise = (t) => kicker.high * t * t * (1.6 - 0.6 * t)
  function height(x, z) {
    const y = snow(x, z)
    for (const run of jumps) for (const k of run) {
      if (Math.abs(z - k.z) > 14 || Math.abs(x - k.x) > 14) continue
      const [t, side] = on(k, x, z)
      if (t < 0 || t > kicker.long || Math.abs(side) > kicker.wide / 2 + 0.6) continue
      return Math.max(y, k.foot + k.grade * t + rise(t / kicker.long) - Math.max(0, Math.abs(side) - kicker.wide / 2) * 3)
    }
    return y
  }
  return {
    snow, height, jumps, on,
    /** Into `out`: the way up from the snow, which has the length 1. */
    normal(x, z, out, e = 0.7) {
      for (const run of jumps) for (const k of run) {
        if (Math.abs(z - k.z) > 14 || Math.abs(x - k.x) > 14) continue
        const [t, side] = on(k, x, z)
        if (t < 0.5 || t > kicker.long || Math.abs(side) > kicker.wide / 2) continue
        // On a ramp up to its very lip, not what lies behind it.
        const u = t / kicker.long, steep = k.grade + (kicker.high / kicker.long) * (3.2 * u - 1.8 * u * u)
        return out.set(k.s * steep, 1, k.c * steep).normalize()
      }
      return out.set(height(x - e, z) - height(x + e, z), e * 2, height(x, z - e) - height(x, z + e)).normalize()
    },
    /** How much of the sun gets to a place: 1 is all of it. */
    sunny(x, y, z, way) {
      let clear = 1
      for (let d = 4; d < 120; d *= 1.32) clear = Math.min(clear, 0.5 + (y + way.y * d - snow(x + way.x * d, z + way.z * d)) / (0.8 + d * 0.06))
      return Math.max(0, Math.min(1, clear))
    },
    /** Whether one sees from one place to the other. */
    clear(ax, ay, az, bx, by, bz) {
      for (let k = 1; k < 12; k++) if (snow(ax + ((bx - ax) * k) / 12, az + ((bz - az) * k) / 12) > ay + ((by - ay) * k) / 12 - 0.2) return false
      return true
    },
  }
}
