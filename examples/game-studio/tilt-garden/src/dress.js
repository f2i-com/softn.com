import { curve, tray, water } from './ground.js'

/** What stands and grows on a board: a list of [model, { x, y, z, turn, lean, size }]. The same every time. */
export function dress(board, ground, things) {
  const list = [], { hypot, atan2 } = Math, high = ground.heightAt, snow = board.ground === 'snow'
  let seed = 7
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return ((seed ^ (seed >>> 13)) >>> 0) / 4294967296
  }
  const put = (model, x, y, z, more) => list.push([model, { x, y, z, ...more }])
  ;(board.rocks ?? []).forEach(([x, z, r], i) => put('rock-' + (snow ? 3 + (i % 2) : i % 3), x, high(x, z) - r * 0.16, z, { turn: i * 2.1 + x, size: r * 1.07 }))
  for (const [x, z] of board.lanterns ?? []) put('lantern-' + (snow ? 1 : 0), x, high(x, z), z, { turn: x })
  for (const [kind, x, z, size = 1] of board.trees ?? []) put(kind, x, high(x, z), z, { turn: x * 3 + z, size: size * 1.12 })
  for (const { kind, at, bend } of board.walls ?? []) {
    const line = bend ? curve(at, 6) : at
    let odd = 0
    line.slice(1).forEach(([bx, bz], k) => {
      const [ax, az] = line[k], long = hypot(bx - ax, bz - az), n = Math.max(1, Math.round(long / (kind === 'kerb' ? 0.46 : 0.8))), turn = -atan2(bz - az, bx - ax)
      for (let i = 0; i < n; i++) {
        const s = i / n, t = (i + 1) / n, x0 = ax + (bx - ax) * s, z0 = az + (bz - az) * s, x1 = ax + (bx - ax) * t, z1 = az + (bz - az) * t, y0 = high(x0, z0), y1 = high(x1, z1), part = hypot(x1 - x0, z1 - z0), x = (x0 + x1) / 2, z = (z0 + z1) / 2
        if (kind === 'kerb') put('kerb-' + (odd++ % 2), x, (y0 + y1) / 2 - 0.02, z, { turn: turn + (rnd() - 0.5) * 0.2, size: [part / 0.5, 0.95 + rnd() * 0.25, 1.15] })
        else put(kind === 'log' ? 'log' : 'fence', x, (y0 + y1) / 2, z, { turn, lean: atan2(y1 - y0, part), size: [part, 1, 1] })
        if (kind === 'bamboo' && (!bend || k % 2 === 0) && !i) put('post', x0, y0, z0, { turn: rnd() * 6 })
      }
      if (kind === 'bamboo' && k === line.length - 2) put('post', bx, high(bx, bz), bz)
    })
  }
  for (const { kind, from, to, w } of things.bridges) {
    const dx = to[0] - from[0], dz = to[2] - from[2], long = hypot(dx, dz), turn = -atan2(dz, dx), place = { turn, lean: atan2(to[1] - from[1], long) }, x = (from[0] + to[0]) / 2, y = (from[1] + to[1]) / 2, z = (from[2] + to[2]) / 2
    if (kind === 'red') put('bridge', x, y, z, { ...place, size: [long / 3.3, 1, w / 1.3] })
    else put(kind, x, y, z, { ...place, size: [long, 1, w] })
    if (kind === 'plank') for (const t of [0.08, 0.5, 0.92]) put('pile', from[0] + dx * t, y - 0.06, from[2] + dz * t, { turn, size: [1, 1, w] })
  }
  if (board.goal) put('goal', board.goal[0], high(...board.goal) + 0.02, board.goal[1])
  for (const [x, z] of board.bowls ?? []) put('moon', x, high(x + 0.48, z) + 0.01, z)
  for (const d of things.drums) put('drum', d.x, d.y, d.z, { turn: 0.4, size: d.r / 0.72 })
  for (const t of things.tippers) put('stand', t.x, t.y, t.z, { turn: -t.turn })
  // Plants grow where the moss is, and not in the way.
  const busy = [...(board.rocks ?? []), ...(board.lanterns ?? []).map(([x, z]) => [x, z, 0.3]), ...(board.bowls ?? []).map(([x, z]) => [x, z, 0.6]), ...(board.goal ? [[...board.goal, 0.7]] : []), ...(board.tippers ?? []).map((t) => [t.x, t.z, 0.5])]
  const free = (x, z, room) => busy.every(([a, b, r]) => hypot(x - a, z - b) > r + room), wild = (board.ground ?? 'moss') === 'moss', { season } = board
  const beds = Array.from({ length: 7 }, () => [rnd() * 17 - 8.5, rnd() * 10.6 - 5.3])
  for (let i = 0; i < 520; i++) {
    const x = (rnd() * 2 - 1) * (tray.x - 0.12), z = (rnd() * 2 - 1) * (tray.z - 0.12), y = high(x, z), shore = ground.shore(x, z), turn = rnd() * 6.283, big = rnd()
    if (shore < 0.12 && shore > -0.14 && y < water + 0.12) {
      if (!board.frozen && big < 0.4) put(big < 0.14 ? 'reed' : 'pebbles', x, y, z, { turn, size: 0.7 + big })
      else if (board.frozen && big < 0.2) put('dry', x, y + 0.02, z, { turn, size: 1.2 })
      continue
    }
    if (shore < 0.2 || y < water + 0.05 || !free(x, z, 0.12)) continue
    const path = ground.path(x, z)[0]
    if (snow) {
      if (path > 0.25 && i % 9 === 0) put('dry', x, y, z, { turn, size: 0.7 + big * 0.5 })
    } else if (wild && path > 0.14) {
      const bed = beds.findIndex(([a, b]) => hypot(x - a, z - b) < 1.1)
      if (season < 2 && bed >= 0 && i % 2) put('flower-' + (bed % 2), x, y, z, { turn, size: 0.9 + big * 0.5 })
      else if (i % 5 < 2) put(season === 2 && big < 0.6 ? 'dry' : 'grass', x, y, z, { turn, size: 0.55 + big * 0.55 })
      else if (i % 23 === 0 && path > 0.5) put('fern', x, y, z, { turn, size: 0.9 + big * 0.6 })
    } else if (!wild && i % 26 === 0 && season !== 2) put('fern', x, y, z, { turn, size: 0.6 + big * 0.4 })
  }
  // What the trees have let fall.
  const leaf = season === 0 ? 'petal' : season === 2 ? 'leaf' : undefined
  if (leaf) for (let i = 0; i < 130; i++) {
    const tree = (board.trees ?? [])[i % 4], x = tree && i % 3 ? tree[1] + (rnd() - 0.5) * 3.4 : rnd() * 17.6 - 8.8, z = tree && i % 3 ? tree[2] + (rnd() - 0.5) * 3.4 : rnd() * 11.2 - 5.6
    if (Math.abs(x) < 8.9 && Math.abs(z) < 5.7) put(leaf, x, ground.shore(x, z) < 0 ? water + 0.012 : high(x, z) + 0.03, z, { turn: rnd() * 6.283, lean: ground.shore(x, z) < 0 ? 0 : (rnd() - 0.5) * 0.6, size: leaf === 'leaf' ? 1.1 : 1 })
  }
  things.pads.forEach((p, i) => i % 2 || put('lotus', p.x + (i ? 1.05 : -1.05) * p.r, water + 0.05, p.z + 0.35, { turn: i, size: 0.95 }))
  return list
}
