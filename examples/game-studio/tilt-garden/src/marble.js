import { clamp, water } from './ground.js'

/** The marble rolls on surfaces that look up, and against walls. All of it is measured on the tray, which stays level here: a tilt turns the weight instead. */
export const radius = 0.3
export const weight = 16
/** How a surface brakes: always, and with the speed. And how hard it throws a marble back. */
export const surfaces = {
  moss: [0.62, 0.16, 0.06], stone: [0.2, 0.07, 0.2], wood: [0.16, 0.06, 0.2], gravel: [0.5, 0.14, 0.08], sand: [0.5, 0.26, 0.02],
  snow: [0.6, 0.32, 0.02], ice: [0.02, 0.015, 0.12], leaf: [0.5, 0.3, 0.05], drum: [0.2, 0.1, 0.1], bamboo: [0.2, 0.06, 0.35],
}
const step = 1 / 240
export function makeMarble(i = 0) {
  return { i, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, q: [0, 0, 0, 1], wx: 0, wy: 0, wz: 0, on: undefined, kind: 'moss', still: 0, air: 0, lost: '' }
}
/** Turn a rotation a little about a vector in space. */
function spin(q, x, y, z, dt) {
  const [a, b, c, d] = q, h = dt / 2
  q[0] = a + h * (x * d + y * c - z * b)
  q[1] = b + h * (y * d + z * a - x * c)
  q[2] = c + h * (z * d + x * b - y * a)
  q[3] = d - h * (x * a + y * b + z * c)
  const n = 1 / Math.hypot(...q)
  for (let k = 0; k < 4; k++) q[k] *= n
}
/**
 * `world` has `heightAt` and `kindAt` of the ground, `decks` to roll on and `walls` to run against.
 * A deck: { inside(x, z) -> { x, z, y, nx, nz, out } , kind, vx, vz, vy, thick }. A wall: { near(x, z) -> [x, z, d], top, low, kind, move(x, z) }.
 */
export function makeRolling(world, told = () => {}) {
  let left = 0
  const roll = {
    /** Which way is down, by how far the tray leans to +X and to +Z. */
    pull: { x: 0, y: -weight, z: 0 },
    lean(x, z) {
      const n = weight / Math.hypot(Math.tan(x), 1, Math.tan(z))
      Object.assign(roll.pull, { x: Math.tan(x) * n, y: -n, z: Math.tan(z) * n })
    },
    /** What else pushes: wind. */
    push: { x: 0, z: 0 },
    step(balls, dt) {
      left += dt
      while (left > 0) {
        left -= step
        for (const b of balls) if (!b.lost && !b.held) advance(b)
        for (let i = 0; i < balls.length; i++) for (let k = i + 1; k < balls.length; k++) if (!balls[i].lost && !balls[k].lost) meet(balls[i], balls[k])
      }
    },
  }
  /** Something solid is at `x, y, z` of the marble's side. `n` looks at the marble. */
  function touch(b, nx, ny, nz, deep, kind, mx = 0, my = 0, mz = 0, wall = false) {
    b.x += nx * deep
    b.y += ny * deep
    b.z += nz * deep
    const into = (b.vx - mx) * nx + (b.vy - my) * ny + (b.vz - mz) * nz
    if (into < 0) {
      const back = -into > 0.7 ? 1 + (surfaces[kind]?.[2] ?? 0.3) : 1
      b.vx -= into * back * nx
      b.vy -= into * back * ny
      b.vz -= into * back * nz
      if (-into > 0.55) told('hit', { ball: b, kind, hard: -into, wall })
    }
  }
  function advance(b) {
    const { pull, push } = roll, share = b.ground ? 5 / 7 : 1
    b.vx += (pull.x + push.x) * share * step
    b.vy += pull.y * step
    b.vz += (pull.z + push.z) * share * step
    const ride = b.on
    b.x += (b.vx + (ride ? ride.vx : 0)) * step
    b.y += (b.vy + (ride ? ride.vy : 0)) * step
    b.z += (b.vz + (ride ? ride.vz : 0)) * step
    b.ground = false
    let on, kind, nx = 0, ny = 1, nz = 0
    // Decks first: a marble on a bridge is not on the ground below it.
    for (const d of world.decks) {
      if (d.off || Math.abs(b.x - d.x) > d.far + 0.4 || Math.abs(b.z - d.z) > d.far + 0.4) continue
      const s = d.under(b.x, b.z), high = b.y - s.y
      if (!s.out) {
        const n = 1 / Math.hypot(s.nx, 1, s.nz), gap = high * n
        if (gap < radius && high > -0.12) {
          touch(b, s.nx * n, n, s.nz * n, radius - gap, d.kind)
          ;[on, kind, nx, ny, nz] = [d, d.kind, s.nx * n, n, s.nz * n]
          b.ground = true
        }
      } else if (high > -(d.thick ?? 0.16) - radius) {
        // Beside it: the edge, or the side of it.
        const ex = b.x - s.x, ez = b.z - s.z, ey = Math.max(0, high), far = Math.hypot(ex, ey, ez)
        if (far < radius && far > 1e-4) touch(b, ex / far, ey / far, ez / far, radius - far, d.kind, d.vx, 0, d.vz, high < 0.1)
      }
    }
    const h = world.heightAt(b.x, b.z)
    if (b.y - h < radius + 0.5 && b.y > h - 0.4) {
      // The nearest point of the ground: from below the marble, go where the slope there points to.
      const e = 0.1
      let px = b.x, pz = b.z, py = h, gx = 0, gz = 0
      for (let i = 0; i < 3; i++) {
        gx = (world.heightAt(px - e, pz) - world.heightAt(px + e, pz)) / (2 * e)
        gz = (world.heightAt(px, pz - e) - world.heightAt(px, pz + e)) / (2 * e)
        const over = ((b.x - px) * gx + b.y - py + (b.z - pz) * gz) / (gx * gx + 1 + gz * gz), tx = clamp(b.x - gx * over - px, -0.12, 0.12), tz = clamp(b.z - gz * over - pz, -0.12, 0.12)
        px += tx
        pz += tz
        py = world.heightAt(px, pz)
        if (Math.abs(tx) + Math.abs(tz) < 0.004) break
      }
      const dx = b.x - px, dy = b.y - py, dz = b.z - pz, far = Math.hypot(dx, dy, dz), n = 1 / Math.hypot(gx, 1, gz)
      if (dy < 0 || far < 0.02) {
        kind = world.kindAt(b.x, b.z)
        touch(b, gx * n, n, gz * n, radius - dy * n, kind)
        ;[on, nx, ny, nz] = [undefined, gx * n, n, gz * n]
        b.ground = true
      } else if (far < radius) {
        const was = b.ground
        kind = world.kindAt(px, pz)
        touch(b, dx / far, dy / far, dz / far, radius - far, kind)
        // On a deck it stays there, even when the bank beside it touches.
        if (!was || dy / far > 0.9) [on, nx, ny, nz] = [was ? on : undefined, dx / far, dy / far, dz / far]
        b.ground = true
      }
    }
    for (const w of world.walls) {
      if (w.off || Math.abs(b.x - w.x) > w.far + 0.35 || Math.abs(b.z - w.z) > w.far + 0.35 || b.y - radius > w.top || b.y < (w.low ?? -9)) continue
      const [x, z, inside] = w.near(b.x, b.z)
      const ex = inside ? 0 : b.x - x, ez = inside ? 0 : b.z - z, ey = Math.max(0, b.y - w.top)
      const far = Math.hypot(ex, ey, ez)
      if (far >= radius || far < 1e-5) continue
      const m = w.move?.(x, z)
      touch(b, ex / far, ey / far, ez / far, radius - far, w.kind, m?.[0], 0, m?.[1], ey < radius * 0.7)
      if (ey / far > 0.8) [b.ground, kind, nx, ny, nz] = [true, w.kind, ex / far, ey / far, ez / far]
    }
    // A marble goes along with what carries it.
    if (b.on !== on && (b.ground || b.air > 0.05)) {
      const old = b.on, next = b.ground ? on : undefined
      b.vx += (old?.vx ?? 0) - (next?.vx ?? 0)
      b.vz += (old?.vz ?? 0) - (next?.vz ?? 0)
      b.on = next
    }
    const speed = Math.hypot(b.vx, b.vy, b.vz)
    if (b.ground) {
      if (b.air > 0.12) told('land', { ball: b, kind, after: b.air })
      b.air = 0
      b.kind = kind
      const [always, more] = surfaces[kind] ?? surfaces.stone, brake = (always + more * speed) * step
      const k = speed > brake ? 1 - brake / speed : 0
      b.vx *= k
      b.vz *= k
      // Rolling: the side that touches stands still.
      const r = 1 / radius
      b.wx = (ny * b.vz - nz * b.vy) * r
      b.wy = (nz * b.vx - nx * b.vz) * r
      b.wz = (nx * b.vy - ny * b.vx) * r
    } else b.air += step
    b.still = speed < 0.12 ? b.still + step : 0
    spin(b.q, b.wx, b.wy, b.wz, step)
    if (b.y < water - 0.12 && !b.on && h < water - 0.3) lose(b, 'water')
    else if (b.y < -3 || Math.abs(b.x) > 11.5 || Math.abs(b.z) > 8.4) lose(b, 'floor')
  }
  function lose(b, why) {
    b.lost = why
    told('lost', { ball: b, why })
  }
  function meet(a, b) {
    const x = b.x - a.x, y = b.y - a.y, z = b.z - a.z, far = Math.hypot(x, y, z)
    if (far >= radius * 2 || far < 1e-5) return
    const [nx, ny, nz] = [x / far, y / far, z / far], deep = radius - far / 2, into = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny + (b.vz - a.vz) * nz
    for (const [m, k] of [[a, -1], [b, 1]]) {
      m.x += nx * deep * k
      m.y += ny * deep * k
      m.z += nz * deep * k
      if (into < 0) {
        m.vx -= into * nx * 0.95 * k
        m.vy -= into * ny * 0.95 * k
        m.vz -= into * nz * 0.95 * k
      }
    }
    if (into < -0.4) told('click', { ball: b, hard: -into })
  }
  return roll
}
/** The greatest lean of the tray, in radians. */
export const most = 0.21
export const leanOf = (x, z) => {
  const n = Math.max(1, Math.hypot(x, z))
  return [clamp(x / n, -1, 1) * most, clamp(z / n, -1, 1) * most]
}
