import { cell, ways } from './hall.js'

/** Somebody who knows every way: they work behind the title, and the tests let them do every shift. `slip` is how often they are wrong. */
export function makePilot(shift, { slip = 0, look = 2.2 } = {}) {
  const { hall, freight } = shift, minds = new Map(), busy = new Map(), scan = hall.cells.find((c) => c.scan)
  /** The way that a parcel should take at a sorter. */
  function want(o, p) {
    if (!p.read && scan && hall.path(o, scan) < Infinity) return o.outs.reduce((a, d) => (hall.path(hall.next(o, d), scan) < hall.path(hall.next(o, a), scan) ? d : a))
    const key = p.seed + ',' + o.n + ',' + Math.floor(p.age / 9)
    if (slip && !minds.has(key)) minds.set(key, (p.seed * 7.13 + o.n * 3.7 + Math.floor(p.age / 9) * 0.37) % 1 < slip)
    const best = hall.best(o, p.to)
    return o.outs[minds.get(key) ? (best + 1) % o.outs.length : best]
  }
  return {
    step() {
      for (const o of hall.sorters) {
        let near = look, first
        for (const box of freight.boxes) {
          const dx = box.x - o.x, dz = box.z - o.z, on = hall.cellAt(box.x, box.z)
          let far
          if (on === o) {
            // Still on it, or already on the way out. The one that was first stays first.
            const [x, z] = ways[want(o, box.parcel)]
            far = dx * x + dz * z > 0.5 ? 9 : busy.get(o) === box ? -2 : -1 + Math.hypot(dx, dz) * 0.1
          } else if (on && on.outs.some((d) => hall.next(on, d) === o) && on.kind !== 'sorter') far = Math.hypot(dx, dz) - cell * 0.2
          else continue
          if (far < near) [near, first] = [far, box]
        }
        busy.set(o, first)
        if (first) shift.turn(o.n, want(o, first.parcel))
      }
    },
  }
}
