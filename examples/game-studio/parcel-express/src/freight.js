import { cell, rail } from './hall.js'

/** Parcels on belts, seen from above: boxes that are carried, push each other and turn. */
const step = 1 / 120, weight = 9.81, thick = 0.035
export function makeBox(more) {
  const { hx, hz, h } = more, m = 0.4 + hx * hz * h * 10
  return { x: 0, z: 0, a: 0, vx: 0, vz: 0, w: 0, m, turn: (m * (hx * hx + hz * hz)) / 3, ...more }
}
export function makeFreight(hall, told = () => {}) {
  const boxes = [], hits = []
  let left = 0, used = 0
  const world = { boxes }
  function hit(A, B, nx, nz, px, pz, deep, rub) {
    const c = (hits[used] ??= {})
    used++
    const rax = px - A.x, raz = pz - A.z, rbx = B ? px - B.x : 0, rbz = B ? pz - B.z : 0
    // `n` pushes A away. A turn is from X to Z.
    const an = rax * nz - raz * nx, bn = rbx * nz - rbz * nx, tx = -nz, tz = nx, at = rax * tz - raz * tx, bt = rbx * tz - rbz * tx, im = 1 / A.m + (B ? 1 / B.m : 0)
    Object.assign(c, { A, B, nx, nz, tx, tz, rax, raz, rbx, rbz, an, bn, at, bt, rub, jn: 0, jt: 0, mn: 1 / (im + (an * an) / A.turn + (B ? (bn * bn) / B.turn : 0)), mt: 1 / (im + (at * at) / A.turn + (B ? (bt * bt) / B.turn : 0)), push: Math.min(1.2, Math.max(0, deep - 0.004) * 14) })
    const into = -((A.vx - A.w * raz - (B ? B.vx - B.w * rbz : 0)) * nx + (A.vz + A.w * rax - (B ? B.vz + B.w * rbx : 0)) * nz)
    if (into > 0.7) told('bump', { box: A, other: B, hard: into })
  }
  function against(b, s, cs, sn) {
    let ex = s.bx - s.ax, ez = s.bz - s.az
    const l = Math.hypot(ex, ez), side = (b.x - s.ax) * -ez + (b.z - s.az) * ex >= 0 ? 1 : -1
    ex /= l
    ez /= l
    const nx = -ez * side, nz = ex * side
    for (let k = 0; k < 4; k++) {
      const u = k & 1 ? b.hx : -b.hx, v = k & 2 ? b.hz : -b.hz, px = b.x + cs * u - sn * v, pz = b.z + sn * u + cs * v, t = (px - s.ax) * ex + (pz - s.az) * ez
      if (t < 0 || t > l) continue
      const d = thick - (px - s.ax) * nx - (pz - s.az) * nz
      if (d > 0 && d < 0.4) hit(b, null, nx, nz, px, pz, d, 0.1)
    }
    // The ends of a rail, which are round.
    for (let k = 0; k < 2; k++) {
      const px = k ? s.bx : s.ax, pz = k ? s.bz : s.az, dx = px - b.x, dz = pz - b.z, u = dx * cs + dz * sn, v = -dx * sn + dz * cs, gu = b.hx + thick - Math.abs(u), gv = b.hz + thick - Math.abs(v)
      if (gu <= 0 || gv <= 0) continue
      if (gu < gv) hit(b, null, -Math.sign(u) * cs, -Math.sign(u) * sn, px, pz, gu, 0.05)
      else hit(b, null, Math.sign(v) * sn, -Math.sign(v) * cs, px, pz, gv, 0.05)
    }
  }
  /** Two boxes: the side with the least overlap, and the two corners that are deepest in it. */
  function meet(A, B) {
    const dx = B.x - A.x, dz = B.z - A.z, far = Math.hypot(A.hx, A.hz) + Math.hypot(B.hx, B.hz)
    if (dx * dx + dz * dz > far * far) return
    let best = 9, nx = 0, nz = 0, own = A
    for (const o of [A, B]) {
      const p = o === A ? B : A, cs = o.cs, sn = o.sn, rc = Math.abs(p.cs * cs + p.sn * sn), rs = Math.abs(p.sn * cs - p.cs * sn), ox = o === A ? dx : -dx, oz = o === A ? dz : -dz
      for (let k = 0; k < 2; k++) {
        const ax = k ? -sn : cs, az = k ? cs : sn, d = ox * ax + oz * az, reach = (k ? o.hz + p.hz * rc + p.hx * rs : o.hx + p.hx * rc + p.hz * rs) - Math.abs(d)
        if (reach <= 0) return
        if (reach < best - (o === B ? 0.004 : 0)) {
          best = reach
          own = o
          const s = Math.sign(d) || 1
          nx = ax * s
          nz = az * s
        }
      }
    }
    // `n` points from `own` to the other.
    const o = own, p = own === A ? B : A, top = Math.abs(nx * o.cs + nz * o.sn) > 0.7 ? o.hx : o.hz, wide = top === o.hx && Math.abs(nx * o.cs + nz * o.sn) > 0.7 ? o.hz : o.hx
    let n = 0
    const found = []
    for (let k = 0; k < 4; k++) {
      const u = k & 1 ? p.hx : -p.hx, v = k & 2 ? p.hz : -p.hz, x = p.x + p.cs * u - p.sn * v, z = p.z + p.sn * u + p.cs * v
      found.push([(x - o.x) * nx + (z - o.z) * nz - top, x, z])
    }
    found.sort((a, b) => a[0] - b[0])
    const [f, g] = found, t = (q) => (q[1] - o.x) * -nz + (q[2] - o.z) * nx, a = t(f), b = t(g)
    for (const [c, e] of [[a, b], [b, a]]) {
      // A corner beside the face counts where its edge comes to the end of the face.
      const w = Math.max(-wide, Math.min(wide, c)), k = Math.abs(e - c) > 1e-4 ? (w - c) / (e - c) : 0, [P, Q] = c === a ? [f, g] : [g, f]
      if (k > 1 || k < 0) continue
      const deep = -(P[0] + (Q[0] - P[0]) * k)
      if (deep <= 0 || (n === 1 && Math.abs(a - b) < 1e-4)) continue
      hit(p, o, nx, nz, P[1] + (Q[1] - P[1]) * k, P[2] + (Q[2] - P[2]) * k, deep, 0.25)
      n++
    }
  }
  function advance() {
    used = 0
    for (const b of boxes) {
      b.cs = Math.cos(b.a)
      b.sn = Math.sin(b.a)
      const exit = hall.exit(b.x, b.z)
      // Four spots of its bottom, each with a quarter of the weight.
      for (let k = 0; k < 4; k++) {
        const u = (k & 1 ? 0.55 : -0.55) * b.hx, v = (k & 2 ? 0.55 : -0.55) * b.hz, rx = b.cs * u - b.sn * v, rz = b.sn * u + b.cs * v, [fx, fz, hold] = hall.flow(b.x + rx, b.z + rz, exit)
        const dx = fx - (b.vx - b.w * rz), dz = fz - (b.vz + b.w * rx), r = Math.hypot(dx, dz)
        if (r < 1e-6) continue
        const m = 0.25 / (1 / b.m + (rx * rx + rz * rz) / b.turn), j = Math.min(r * m, hold * b.m * 0.25 * weight * step) / r
        b.vx += (dx * j) / b.m
        b.vz += (dz * j) / b.m
        b.w += ((rx * dz - rz * dx) * j) / b.turn
      }
    }
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i], reach = Math.hypot(b.hx, b.hz) + thick
      for (let k = i + 1; k < boxes.length; k++) if (!(b.loose > 0 || boxes[k].loose > 0)) meet(b, boxes[k])
      const i0 = Math.round((b.x - reach) / cell + (hall.wide - 1) / 2), i1 = Math.round((b.x + reach) / cell + (hall.wide - 1) / 2), j0 = Math.round((b.z - reach) / cell + (hall.deep - 1) / 2), j1 = Math.round((b.z + reach) / cell + (hall.deep - 1) / 2)
      for (let p = i0; p <= i1; p++) for (let q = j0; q <= j1; q++) {
        const o = hall.at(p, q)
        if (!o) continue
        for (const s of o.rails) {
          if (s.gate && !s.gate.shut) continue
          if (Math.min(s.ax, s.bx) - reach > b.x || Math.max(s.ax, s.bx) + reach < b.x || Math.min(s.az, s.bz) - reach > b.z || Math.max(s.az, s.bz) + reach < b.z) continue
          against(b, s, b.cs, b.sn)
        }
      }
    }
    for (let n = 0; n < 6; n++) for (let i = 0; i < used; i++) {
      const c = hits[i], { A, B } = c
      let vx = A.vx - A.w * c.raz, vz = A.vz + A.w * c.rax
      if (B) {
        vx -= B.vx - B.w * c.rbz
        vz -= B.vz + B.w * c.rbx
      }
      const was = c.jn
      c.jn = Math.max(0, was + (c.push - vx * c.nx - vz * c.nz) * c.mn)
      const most = c.rub * c.jn, old = c.jt
      c.jt = Math.max(-most, Math.min(most, old - (vx * c.tx + vz * c.tz) * c.mt))
      const jn = c.jn - was, jt = c.jt - old, jx = c.nx * jn + c.tx * jt, jz = c.nz * jn + c.tz * jt
      A.vx += jx / A.m
      A.vz += jz / A.m
      A.w += (c.rax * jz - c.raz * jx) / A.turn
      if (B) {
        B.vx -= jx / B.m
        B.vz -= jz / B.m
        B.w -= (c.rbx * jz - c.rbz * jx) / B.turn
      }
    }
    for (const b of boxes) {
      b.x += b.vx * step
      b.z += b.vz * step
      b.a += b.w * step
      b.w *= 0.995
      if (b.loose > 0) b.loose -= step
    }
  }
  world.step = (dt) => {
    left += dt
    while (left > 0) {
      left -= step
      advance()
    }
  }
  /** Whether a box of that size could be put there. */
  world.room = (x, z, r) => boxes.every((b) => Math.hypot(b.x - x, b.z - z) > r + Math.hypot(b.hx, b.hz))
  return world
}
export { rail }
