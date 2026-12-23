// What one stands on in a stage, and how it moves.
const { PI, abs, cos, max, min, sin } = Math
const smooth = (t) => t * t * (3 - 2 * t)
/** A place on something: from x0 to x1 with the top at y, and h thick. `solid` stops a body from the side and from below. */
const deck = (more) => ({ x0: 0, x1: 0, y: 0, h: 0.3, vx: 0, vy: 0, was: 0, solid: false, gone: false, ...more })
export function makeWorld(stage, tell = () => {}) {
  const still = [], moving = [], things = [], calm = { x: 0 }, blow = { x: 0 }
  // Decks that stand still are found by their place, in strips of eight metres.
  const strip = 8, strips = new Map()
  const move = (d, x, y, dt) => {
    const w = d.x1 - d.x0
    d.was = d.y
    if (dt) {
      d.vx = (x - (d.x0 + w / 2)) / dt
      d.vy = (y - d.y) / dt
    }
    d.x0 = x - w / 2
    d.x1 = x + w / 2
    d.y = y
  }
  for (const [x, y, w, kind = 'dock', h] of stage.decks) {
    const solid = kind === 'rock' || kind === 'crate' || kind === 'wall'
    still.push(deck({ x0: x, x1: x + w, y, was: y, kind, solid, h: h ?? (kind === 'rock' ? 6 : kind === 'dock' ? 0.3 : 1) }))
  }
  if (stage.ship) still.push(deck({ x0: stage.ship[0], x1: stage.ship[0] + 16, y: stage.ship[1], was: stage.ship[1], kind: 'ship', h: 0.3 }))
  for (const d of still) for (let i = Math.floor((d.x0 - 1) / strip); i <= Math.floor((d.x1 + 1) / strip); i++) strips.set(i, [...(strips.get(i) ?? []), d])
  const world = {
    still, moving, things, time: 0, umbrella: !!stage.umbrella,
    zips: (stage.zips ?? []).map(([x0, y0, x1, y1]) => {
      const l = Math.hypot(x1 - x0, y1 - y0)
      return { x0, y0, x1, y1, dx: (x1 - x0) / l, dy: (y1 - y0) / l, l }
    }),
    fans: (stage.fans ?? []).map(([x, y, w, h, power = 5.5]) => ({ x0: x - w / 2, x1: x + w / 2, y0: y, y1: y + h, power })),
    gusts: (stage.gusts ?? []).map(([x0, x1, power, every = 4, long = 2, start = 0]) => ({ x0, x1, power, every, long, start, now: 0 })),
  }
  const add = (kind, more, step) => {
    const o = { kind, ...more, decks: [], step }
    o.decks = (o.sizes ?? [o.w]).map((w) => {
      const d = deck({ x1: w, h: o.h ?? 0.35, solid: !!o.solid, kind, thing: o })
      moving.push(d)
      return d
    })
    things.push(o)
    o.step(o, 0)
    for (const d of o.decks) d.was = d.y
    return o
  }
  /** Goes from one place to the other when somebody is on it, waits there, and comes back alone. */
  for (const [ax, ay, bx, by, w = 3, time = 3] of stage.ferries ?? []) add('ferry', { ax, ay, bx, by, w, time, solid: true, u: 0, way: 0, wait: 0, run: 0 }, (o, dt) => {
    const d = o.decks[0]
    if (o.rider && o.u <= 0 && !o.way) {
      o.way = 1
      tell('ferry', { thing: o, on: true })
    }
    o.wait = o.way || o.rider ? 0 : o.wait + dt
    if (o.u >= 1 && !o.way && o.wait > 1.6) o.way = -1
    o.u = min(1, max(0, o.u + (o.way * dt) / o.time))
    if ((o.u >= 1 && o.way > 0) || (o.u <= 0 && o.way < 0)) {
      if (o.way > 0) tell('ferry', { thing: o, on: false })
      o.way = 0
    }
    const k = smooth(o.u)
    move(d, o.ax + (o.bx - o.ax) * k, o.ay + (o.by - o.ay) * k, dt)
  })
  /** Goes up and down, or to and fro, all the time. */
  for (const [ax, ay, bx, by, w = 2.6, time = 5, start = 0] of stage.lifts ?? []) add('lift', { ax, ay, bx, by, w, time, start, solid: true }, (o, dt) => {
    // It stands for a moment at both ends.
    const t = ((world.time / o.time + o.start) % 1) * 2, half = t < 1 ? t : 2 - t, k = smooth(min(1, max(0, (half - 0.1) / 0.8)))
    move(o.decks[0], o.ax + (o.bx - o.ax) * k, o.ay + (o.by - o.ay) * k, dt)
  })
  /** The load of a crane, which swings. */
  for (const [x, y, l, w = 2.6, wide = 0.6, start = 0] of stage.swings ?? []) add('swing', { x, y, l, w, wide, start, turn: 0 }, (o, dt) => {
    o.turn = o.wide * sin(world.time * Math.sqrt(9.8 / o.l) + o.start * 2 * PI)
    move(o.decks[0], o.x + sin(o.turn) * o.l, o.y - cos(o.turn) * o.l, dt)
  })
  /** A wheel with seats that stay level. */
  for (const [x, y, r, n = 4, time = 12, w = 2] of stage.wheels ?? []) add('wheel', { x, y, r, n, time, sizes: Array(n).fill(w), turn: 0 }, (o, dt) => {
    o.turn = (world.time / o.time) * 2 * PI
    o.decks.forEach((d, i) => move(d, o.x + o.r * sin(o.turn + (i / n) * 2 * PI), o.y + o.r * cos(o.turn + (i / n) * 2 * PI), dt))
  })
  /** A balloon goes down as long as somebody stands on it. */
  for (const [x, y, deep = 5, w = 1.9] of stage.balloons ?? []) add('balloon', { x, y, deep, w, sink: 0, v: 0 }, (o, dt) => {
    o.v += ((o.rider ? 1.5 : o.sink > 0 ? -1.6 : 0) - o.v) * min(1, dt * (o.rider ? 3.4 : 2))
    o.sink = min(o.deep, max(0, o.sink + o.v * dt))
    if (o.sink <= 0 && o.v < 0) o.v = 0
    move(o.decks[0], o.x, o.y - o.sink + 0.06 * sin(world.time * 1.3 + o.x), dt)
  })
  /** Old planks that break away under a foot, and are mended a while later. */
  for (const [x, y, w = 1.6] of stage.planks ?? []) add('plank', { x, y, w, h: 0.12, t: 0, fall: 0 }, (o, dt) => {
    const [d] = o.decks
    if (o.rider && !o.t) {
      o.t = 0.001
      tell('crack', { thing: o })
    }
    if (o.t) o.t += dt
    if (o.t > 0.55 && !d.gone) {
      d.gone = true
      tell('break', { thing: o })
    }
    o.fall = max(0, o.t - 0.55)
    if (o.t > 4) {
      o.t = 0
      d.gone = false
    }
    move(d, o.x + o.w / 2, o.y - (d.gone ? 0 : o.t * 0.12), dt)
  })
  let list = [], cell
  world.near = (x) => {
    const i = Math.floor(x / strip)
    if (i !== cell) {
      cell = i
      list = [...(strips.get(i) ?? []), ...moving]
    }
    return list
  }
  /** Whether something stands on a deck right at its edge, so that nobody can climb up there. */
  world.over = (x, d) => world.near(x).some((o) => o !== d && o.solid && !o.gone && x + 0.2 > o.x0 && x - 0.2 < o.x1 && o.y > d.y + 0.35 && o.y - o.h < d.y + 1.6)
  world.wind = (x) => {
    for (const g of world.gusts) if (g.now && x > g.x0 && x < g.x1) {
      blow.x = g.power * g.now
      return blow
    }
    return calm
  }
  /** How fast an open umbrella goes up there. */
  world.lift = (x, y) => {
    for (const f of world.fans) if (x > f.x0 && x < f.x1 && y > f.y0 && y < f.y1) return f.power * min(1, max(0.05, (f.y1 - y) / 1.5))
    return 0
  }
  world.step = (dt, me) => {
    world.time += dt
    for (const o of things) o.rider = !!me?.on && me.on.thing === o
    for (const o of things) o.step(o, dt)
    for (const g of world.gusts) {
      const t = (world.time + g.start) % g.every, want = t < g.long ? smooth(min(1, t / 0.4, (g.long - t) / 0.4)) : 0
      if (want && !g.now) tell('gust', g)
      g.now = want
    }
  }
  return world
}
export { abs, smooth }
