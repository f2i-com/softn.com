// A hall is a drawing: belts as arrows, sorters as stars, chutes as letters and tunnels as numbers.
export const cell = 2
/** Half the width of a belt, and how far the rails are from its middle. */
export const half = 0.65
export const rail = 0.7
export const speed = 1.7
/** A sorter runs faster than the belts, so that there is a gap between two parcels. */
export const quick = speed * 1.5
/** Right, near, left, far: as [x, z]. */
export const ways = [[1, 0], [0, 1], [-1, 0], [0, -1]]
const arrows = { '>': 0, v: 1, '<': 2, '^': 3 }, back = (d) => (d + 2) % 4
const smooth = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
export function readHall({ map, scan = [] }) {
  const wide = Math.max(...map.map((r) => r.length)), deep = map.length, cells = [], grid = new Map()
  const at = (i, j) => grid.get(i + ',' + j)
  map.forEach((row, j) => [...row].forEach((c, i) => {
    if (c === '.' || c === ' ') return
    const kind = c in arrows ? 'belt' : c === '*' ? 'sorter' : /[A-E]/.test(c) ? 'dock' : 'feed'
    const o = { i, j, k: cells.length, x: (i - (wide - 1) / 2) * cell, z: (j - (deep - 1) / 2) * cell, kind, name: c, dir: arrows[c] ?? -1, ins: [], outs: [], rails: [] }
    cells.push(o)
    grid.set(i + ',' + j, o)
  }))
  const next = (o, d) => at(o.i + ways[d][0], o.j + ways[d][1]), link = (o, d) => {
    o.outs.push(d)
    next(o, d).ins.push(d)
  }
  const free = (o, d) => {
    const n = next(o, d)
    return n && (n.kind === 'dock' || (n.kind === 'belt' && n.dir !== back(d)))
  }
  for (const o of cells) if (o.kind === 'belt') {
    if (!next(o, o.dir) || next(o, o.dir).kind === 'feed') throw new Error('A belt leads nowhere at ' + o.i + ', ' + o.j)
    link(o, o.dir)
  }
  for (const o of cells) {
    if (o.kind === 'feed') {
      const d = [0, 1, 2, 3].find((v) => next(o, v)?.dir === v) ?? [0, 1, 2, 3].find((v) => free(o, v) || next(o, v)?.kind === 'sorter')
      o.dir = d
      link(o, d)
    } else if (o.kind === 'sorter') for (let d = 0; d < 4; d++) if (free(o, d)) link(o, d)
  }
  for (const o of cells) {
    if (o.kind === 'dock') o.dir = o.ins[0]
    // One way in, from the side: a bend.
    o.bend = o.kind === 'belt' && o.ins.length === 1 && o.ins[0] !== o.dir && o.ins[0] !== back(o.dir)
    if (o.kind === 'sorter') o.turn = Math.max(0, o.outs.indexOf(o.ins[0]))
    o.scan = scan.some(([i, j]) => i === o.i && j === o.j)
  }
  const sorters = cells.filter((o) => o.kind === 'sorter').sort((a, b) => a.i - b.i || a.j - b.j), docks = cells.filter((o) => o.kind === 'dock').sort((a, b) => a.name.localeCompare(b.name)), feeds = cells.filter((o) => o.kind === 'feed').sort((a, b) => a.name.localeCompare(b.name))
  sorters.forEach((o, n) => (o.n = n))
  feeds.forEach((o, n) => (o.n = n))
  docks.forEach((o, n) => {
    o.n = n
    // Where the cage stands, and the gate of the chute.
    const [x, z] = ways[o.dir]
    Object.assign(o, { cage: [o.x + x * 1.98, o.z + z * 1.98], shut: false })
  })
  const seg = (o, ax, az, bx, bz, more) => {
    const s = { ax: o.x + ax, az: o.z + az, bx: o.x + bx, bz: o.z + bz, ...more }
    o.rails.push(s)
    return s
  }
  for (const o of cells) {
    if (o.bend) {
      // Two arcs about the corner between the way in and the way out.
      const [ix, iz] = ways[o.ins[0]], [ox, oz] = ways[o.dir], cx = -ix + ox, cz = -iz + oz
      o.pivot = [cx, cz]
      for (const [r, n] of [[1 - rail, 3], [1 + rail, 7]]) for (let k = 0; k < n; k++) {
        const p = [k, k + 1].map((v) => {
          const a = (v / n) * (Math.PI / 2)
          return [cx - ox * r * Math.cos(a) + ix * r * Math.sin(a), cz - oz * r * Math.cos(a) + iz * r * Math.sin(a)]
        })
        seg(o, ...p[0], ...p[1])
      }
      continue
    }
    for (let d = 0; d < 4; d++) {
      const [x, z] = ways[d], [u, v] = ways[(d + 1) % 4], open = o.outs.includes(d) || o.ins.includes(back(d)) || (o.kind === 'dock' && d === o.dir) || (o.kind === 'feed' && d === back(o.dir)), far = o.kind === 'sorter' ? rail + 0.06 : rail
      if (open) for (const s of [-1, 1]) seg(o, x * rail + u * rail * s, z * rail + v * rail * s, x + u * rail * s, z + v * rail * s, { arm: d })
      else seg(o, x * far - u * rail, z * far - v * rail, x * far + u * rail, z * far + v * rail, { side: d })
    }
    if (o.kind === 'dock') {
      const [x, z] = ways[o.dir], [u, v] = ways[(o.dir + 1) % 4]
      o.gate = seg(o, x * 0.98 - u * rail, z * 0.98 - v * rail, x * 0.98 + u * rail, z * 0.98 + v * rail, { gate: o })
    }
  }
  const out = [0, 0, 0], hall = {
    cells, sorters, docks, feeds, wide, deep, at,
    /** The cell around a place. */
    cellAt: (x, z) => at(Math.round(x / cell + (wide - 1) / 2), Math.round(z / cell + (deep - 1) / 2)),
    /** Which way a sorter sends what is on it. */
    wayOf: (o) => (o.kind === 'sorter' ? o.outs[o.turn] : o.dir),
    held: false,
    /** The way out of a sorter that a parcel has already taken when its middle is there. */
    exit(x, z) {
      const o = hall.cellAt(x, z)
      return o?.kind === 'sorter' ? o.outs.find((d) => (x - o.x) * ways[d][0] + (z - o.z) * ways[d][1] > 0.4) : undefined
    },
    /** How fast the floor under a parcel moves there: [x, z, how well it holds]. A sorter goes on with what is on its way out, `exit`. */
    flow(x, z, exit) {
      const o = hall.cellAt(x, z)
      out[0] = out[1] = 0
      out[2] = 0.12
      if (!o) return out
      const p = x - o.x, q = z - o.z
      if (o.bend) {
        const a = p - o.pivot[0], b = q - o.pivot[1], r = Math.hypot(a, b), [ox, oz] = ways[o.dir]
        if (Math.abs(r - 1) > half + 0.02) return out
        // Round about the corner, the outside faster than the inside.
        const s = Math.sign(-b * ox + a * oz || -b * ways[o.ins[0]][0] + a * ways[o.ins[0]][1]) * speed
        out[0] = -b * s
        out[1] = a * s
        out[2] = 0.6
        return out
      }
      const d = hall.wayOf(o), [x0, z0] = ways[d], along = p * x0 + q * z0, side = p * -z0 + q * x0
      if (o.kind === 'dock') {
        if (Math.abs(side) > rail) return out
        out[0] = x0 * speed * 1.25 - -z0 * side * 1.5
        out[1] = z0 * speed * 1.25 - x0 * side * 1.5
        out[2] = 0.3
        return out
      }
      if (o.kind === 'feed') {
        if (Math.abs(side) > half) return out
        const v = hall.held ? 0 : speed
        out[0] = x0 * v
        out[1] = z0 * v
        out[2] = 0.6
        return out
      }
      if (o.kind === 'sorter' && exit !== undefined) {
        const [a, b] = ways[exit], s = p * -b + q * a
        out[0] = (a + b * s) * quick
        out[1] = (b - a * s) * quick
        out[2] = 0.6
        return out
      }
      // What comes from the side is still on its own belt until it is on this one.
      if (Math.abs(side) > half || (o.kind === 'sorter' && along < -half)) for (const i of o.ins) {
        const [a, b] = ways[i], l = p * a + q * b
        if (l < -half && Math.abs(p * -b + q * a) <= half) {
          out[0] = a * speed
          out[1] = b * speed
          out[2] = 0.6
          return out
        }
      }
      if (Math.abs(side) > half) return out
      out[2] = 0.6
      if (o.kind === 'belt') {
        // Where another belt joins, slanted rollers draw everything to the middle.
        let pull = 0
        if (o.ins.length > 1 || o.ins[0] !== d) pull = -side * 1.5
        out[0] = (x0 + -z0 * pull) * speed
        out[1] = (z0 + x0 * pull) * speed
        return out
      }
      // A sorter first brings a parcel in front of its way out, and then sends it off.
      const on = smooth(0.62, 0.16, Math.abs(side)), pull = Math.max(-1, Math.min(1, -side * 2.6)), n = quick / Math.max(0.35, Math.hypot(on, pull))
      out[0] = (x0 * on + -z0 * pull) * n
      out[1] = (z0 * on + x0 * pull) * n
      return out
    },
  }
  /** `steps[dock][cell]`: how many cells it is from there to that dock. */
  hall.steps = docks.map((dock) => {
    const far = cells.map(() => Infinity), list = [dock]
    far[dock.k] = 0
    for (const o of list) for (const d of o.ins) {
      const p = at(o.i - ways[d][0], o.j - ways[d][1])
      if (far[p.k] === Infinity) {
        far[p.k] = far[o.k] + 1
        list.push(p)
      }
    }
    return far
  })
  /** The way out of a sorter that is the shortest to a dock, as the number of the way. */
  hall.best = (o, n) => {
    const far = (d) => hall.steps[n][next(o, d).k]
    return o.outs.reduce((best, d, i) => (far(d) < far(o.outs[best]) ? i : best), 0)
  }
  /** The docks that a tunnel can reach. */
  hall.reach = (o) => docks.filter((d) => hall.steps[d.n][o.k] < Infinity)
  hall.next = next
  return hall
}
