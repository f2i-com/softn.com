/** The mountain in tiles of 64 cells: metres of a tile, tiles across and along. The way down is -Z. */
export const span = 192, across = 3, along = 6, cells = 64
/** Where a run begins and ends, and how far it goes down. */
export const top = 540, foot = -540, drop = 324

/**
 * Three runs down one mountain. `line` is where the middle is across the slope, every 90 metres.
 * `pitch` is how steep each of those stretches is. `kickers` are jumps, as shares of the way.
 */
export const runs = [
  {
    id: 'larch', name: 'Larch Run', sky: 'morning', half: 13, wave: 5.6,
    line: [-170, -170, -148, -192, -212, -166, -128, -160, -208, -202, -152, -134, -150],
    pitch: [0.16, 0.3, 0.34, 0.27, 0.36, 0.31, 0.25, 0.37, 0.33, 0.28, 0.33, 0.14],
    kickers: [0.335, 0.705],
  },
  {
    id: 'gully', name: 'Raven Gully', sky: 'afternoon', half: 9.5, wave: 4.6,
    line: [0, 0, -16, 22, 38, 2, -32, -22, 22, 38, 10, -8, 0],
    pitch: [0.16, 0.38, 0.42, 0.27, 0.33, 0.43, 0.27, 0.35, 0.42, 0.28, 0.34, 0.14],
    kickers: [0.27, 0.515, 0.77],
  },
  {
    id: 'lights', name: 'Blue Hour', sky: 'dusk', half: 14, wave: 5.2,
    line: [170, 170, 188, 152, 134, 172, 208, 192, 146, 138, 176, 188, 172],
    pitch: [0.16, 0.34, 0.24, 0.4, 0.25, 0.41, 0.25, 0.4, 0.26, 0.38, 0.3, 0.14],
    kickers: [0.2, 0.375, 0.545, 0.72, 0.87],
  },
]
/** A kicker: metres long and wide, how high its lip is. Snow falls away behind the lip. */
export const kicker = { long: 11, wide: 8, high: 2.1 }

const curve = (list, at) => {
  const n = list.length - 1, u = Math.min(n - 1e-6, Math.max(0, at)), i = Math.floor(u), t = u - i, [a, b, c, d] = [list[Math.max(0, i - 1)], list[i], list[i + 1], list[Math.min(n, i + 2)]]
  return 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t)
}
const long = top - foot
/** The middle of a run at a height on the map. */
export const middle = (run, z) => curve(run.line, ((top - z) / long) * (run.line.length - 1))
/** How many metres sideways the run goes for each metre down. */
export const lean = (run, z) => (middle(run, z - 1) - middle(run, z + 1)) / 2
/** From 0 at the start to 1 at the finish. */
export const shareOf = (z) => (top - z) / long
export const zOf = (share) => top - share * long

/** Start and finish lines, as shares of the way. */
export const line = { start: 0.022, finish: 0.955 }

/** The kickers of a run: where the foot of the ramp is and which way it points. */
export const kickersOf = (run) => run.kickers.map((share) => {
  const z = zOf(share), way = Math.atan2(-lean(run, z), 1)
  return { x: middle(run, z), z, way }
})
/** Pairs of poles, left and right in turn. A straight stretch is kept before and behind a kicker. */
export function gatesOf(run) {
  const list = []
  let side = 1
  for (let z = zOf(line.start) - 62; z > zOf(line.finish) + 34; z -= 1) {
    const jump = run.kickers.map(zOf).find((k) => z < k + 40 && z > k - 74)
    if (jump !== undefined) {
      z = jump - 74
      continue
    }
    list.push({ x: middle(run, z) + side * run.wave, z, side, red: list.length % 2 === 0 })
    side = -side
    z -= 41
  }
  return list
}
/** Metres between the poles of a gate. */
export const gateWide = 7

/** Where the lamps stand, and the middle of the light that each throws on the snow. */
export function lamps() {
  const run = runs[2], list = []
  for (let i = 0, z = top - 20; z > foot + 10; z -= 43, i++) {
    const side = i % 2 ? 1 : -1, way = Math.hypot(1, lean(run, z)), off = side * (run.half + 2.6)
    list.push({ x: middle(run, z) + off * way, z, side, ax: middle(run, z) + side * 3.5, az: z - 3 })
  }
  return list
}
/** The chairlift goes straight up the mountain here. No trees stand under it. */
export const liftAt = -86

/** Nets hang in pieces of eight metres. This is the number of the piece at a height of the map. */
export const netAt = (z) => Math.floor((zOf(line.start) - 30 - z) / 8)
/** Where a net keeps people out of the woods: beside the outside of every bend, and beside the finish. */
export function netsOf(k) {
  const run = runs[k], list = []
  for (let z = zOf(line.start) - 30; z > zOf(line.finish) + 34; z -= 8) {
    const bend = middle(run, z - 26) - 2 * middle(run, z - 4) + middle(run, z + 18)
    if (Math.abs(bend) < 3.4) continue
    const side = -Math.sign(bend), out = (at) => middle(run, at) + side * (run.half + 1.7) * Math.hypot(1, lean(run, at))
    list.push({ side, z, x: out(z), endX: out(z - 8), endZ: z - 8 })
  }
  return list
}
