import { cell, ways } from './hall.js'

const { PI } = Math
/** The turn about Y that lets a model along X look that way. */
export const facing = (d) => (-d * PI) / 2
/** The room around a hall: its walls, in cells from the drawing. */
export function roomOf(hall) {
  const to = (d) => (hall.docks.some((o) => o.dir === d) ? 3 : 2), x = (i) => (i - (hall.wide - 1) / 2) * cell, z = (j) => (j - (hall.deep - 1) / 2) * cell
  const left = -to(2), right = hall.wide - 1 + to(0), back = -to(3), front = hall.deep - 1 + to(1) + 1
  return { left, right, back, front, x, z, west: x(left) - 1, east: x(right) + 1, north: z(back) - 1, south: z(front) + 1 }
}
/** Everything that stands in a hall, as [model, place]. What moves is not here. */
export function furnish(hall, { tree } = {}) {
  const list = [], put = (id, x, z, turn = 0, more) => list.push([id, { x, y: 0, z, turn, ...more }]), room = roomOf(hall), corners = new Map()
  for (const o of hall.cells) {
    if (o.bend) put('bend', o.x, o.z, { '-1,-1': 0, '-1,1': PI / 2, '1,1': PI, '1,-1': -PI / 2 }[o.pivot.join(',')])
    else if (o.kind === 'sorter') put('table', o.x, o.z)
    else if (o.kind === 'dock') {
      const [x, z] = ways[o.dir], far = o.dir === 3 || o.dir === 1
      put('chute', o.x, o.z, facing(o.dir))
      // The sign stands where it hides nothing.
      o.sign = far ? [o.x + 1.75, o.z + z * 0.2] : [o.x + x * 0.2, o.z - 1.45]
      put('mast', ...o.sign)
    } else put('bed', o.x, o.z, facing(o.dir))
    if (o.kind === 'feed') put('tunnel', o.x, o.z, facing(o.dir))
    if (o.scan) put('reader', o.x, o.z, facing(o.dir))
    if (o.kind !== 'dock') for (const s of o.rails) {
      const x = s.bx - s.ax, z = s.bz - s.az, long = Math.hypot(x, z)
      put('guard', (s.ax + s.bx) / 2, (s.az + s.bz) / 2, Math.atan2(-z, x), { size: [long, 1, 1] })
      for (const p of [[s.ax, s.az], [s.bx, s.bz]]) corners.set(p.map((v) => v.toFixed(1)).join(','), p)
    }
  }
  for (const [x, z] of corners.values()) put('post', x, z)
  const doors = (d, k) => hall.docks.some((o) => o.dir === d && (d % 2 ? o.i : o.j) === k), feeds = (d, k) => hall.feeds.some((o) => o.dir === d && (d % 2 ? o.i : o.j) === k)
  for (let i = room.left; i <= room.right; i++) put(doors(3, i) ? 'door' : 'panel', room.x(i), room.north, facing(1))
  for (let j = room.back; j < room.front; j++) {
    put(doors(2, j) ? 'door' : 'panel', room.west, room.z(j), 0)
    put(doors(0, j) ? 'door' : 'panel', room.east, room.z(j), PI)
  }
  // Along the walls stands what is always left over in such a place.
  let k = 0
  for (let i = room.left; i <= room.right; i++) {
    if (doors(3, i) || feeds(1, i)) continue
    const x = room.x(i), next = doors(3, i - 1) || doors(3, i + 1)
    if (k % 4 === 3) put('pallet-' + (k % 2), x, room.north + 1.1, 0.06 * ((k % 3) - 1))
    else if (!next || k % 3) put('rack-' + (k % 2), x, room.north + 0.6, facing(1))
    k++
  }
  for (let j = room.back + 1; j < room.front; j += 1) {
    for (const [d, x] of [[2, room.west + 1.1], [0, room.east - 1.1]]) if (!doors(d, j) && !feeds(back(d), j) && !hall.docks.some((o) => o.dir === d && Math.abs(o.j - j) < 2) && (j + d + k) % 3 === 0) put('pallet-' + (Math.abs(j) % 2), x, room.z(j), PI / 2 + 0.05 * (j % 3))
  }
  for (let i = room.left + 1; i <= room.right; i += 5) if (!doors(3, i) && !doors(3, i - 1)) put('pillar', room.x(i) - 1, room.north + 0.35)
  put('desk', room.x(-1) + 0.2, room.z(hall.deep - 1) + (hall.at(0, hall.deep - 1) || hall.at(1, hall.deep - 1) ? 3.2 : 0.8), PI / 2 + 0.25)
  if (tree) put('tree', room.east - 1.6, room.north + 1.6, 0, { size: 1.25 })
  return list
}
const back = (d) => (d + 2) % 4
/** The rubber of all belts as one surface: points, and for each how far it is from the middle, how far along, and whether its tunnel can stop it. */
export function rubber(hall) {
  const position = [], lane = [], index = [], n = 16
  const strip = (steps, at) => {
    const base = position.length / 3
    for (let k = 0; k <= steps; k++) for (const s of [-0.65, 0.65]) {
      const [x, z, along, group] = at(k / steps, s)
      position.push(x, 1, z)
      lane.push(s, along, group)
    }
    for (let k = 0; k < steps; k++) {
      const a = base + k * 2
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
    }
  }
  for (const o of hall.cells) {
    if (o.kind === 'sorter' || o.kind === 'dock') continue
    const [x, z] = ways[o.dir]
    if (o.bend) {
      const [cx, cz] = o.pivot, a0 = Math.atan2(-cz + -ways[o.ins[0]][1], -cx + -ways[o.ins[0]][0]), a1 = Math.atan2(-cz + z, -cx + x), turn = Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0)), way = Math.sign(turn)
      strip(n, (t, s) => {
        const a = a0 + turn * t, r = 1 - s * way
        return [o.x + cx + Math.cos(a) * r, o.z + cz + Math.sin(a) * r, t * cell, 0]
      })
      continue
    }
    const group = o.kind === 'feed' ? 1 : 0
    strip(1, (t, s) => [o.x + x * (t * 2 - 1) - z * s, o.z + z * (t * 2 - 1) + x * s, t * cell, group])
    // The end of a belt that joins from the side.
    for (const d of o.ins) if (d !== o.dir) {
      const [u, v] = ways[d]
      strip(1, (t, s) => [o.x - u * (1 - t * 0.35) - v * s, o.z - v * (1 - t * 0.35) + u * s, t * 0.35, 0])
    }
  }
  return { position, lane, index }
}
