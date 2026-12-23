import { clamp, curve, mix, smooth, tray, water } from './ground.js'

export const heights = { bamboo: 0.56, kerb: 0.3, log: 0.36, rail: 0.34 }
const thick = { bamboo: 0.07, kerb: 0.15, log: 0.15, rail: 0.05 }, stuff = { bamboo: 'bamboo', kerb: 'stone', log: 'wood', rail: 'wood' }
/** A wall along a line, round at both ends. */
function bar(a, b, r, top, kind, more) {
  const w = { x: 0, z: 0, far: 0, top, kind, a, b, ...more }
  w.place = () => {
    w.x = (w.a[0] + w.b[0]) / 2
    w.z = (w.a[1] + w.b[1]) / 2
    w.far = Math.hypot(w.a[0] - w.b[0], w.a[1] - w.b[1]) / 2 + r
  }
  w.near = (x, z) => {
    const dx = w.b[0] - w.a[0], dz = w.b[1] - w.a[1], long = dx * dx + dz * dz, t = long ? clamp(((x - w.a[0]) * dx + (z - w.a[1]) * dz) / long) : 0
    const px = w.a[0] + dx * t, pz = w.a[1] + dz * t, far = Math.hypot(x - px, z - pz)
    return far <= r ? [px, pz, true] : [px + ((x - px) / far) * r, pz + ((z - pz) / far) * r, false]
  }
  w.place()
  return w
}
const round = (x, z, r, top, kind) => bar([x, z], [x, z], r, top, kind)
/** A side of the tray. */
function side(x0, x1, z0, z1) {
  return { x: (x0 + x1) / 2, z: (z0 + z1) / 2, far: Math.max(x1 - x0, z1 - z0) / 2, top: tray.rim, kind: 'wood', near: (x, z) => [clamp(x, x0, x1), clamp(z, z0, z1), x > x0 && x < x1 && z > z0 && z < z1] }
}
/** A board to roll on, between two points [x, y, z]. It may rise in the middle. */
function plank(from, to, w, arch, kind) {
  const dx = to[0] - from[0], dz = to[2] - from[2], long = Math.hypot(dx, dz), ux = dx / long, uz = dz / long
  const d = { x: (from[0] + to[0]) / 2, z: (from[2] + to[2]) / 2, y: 0, far: Math.hypot(long, w) / 2, kind, vx: 0, vy: 0, vz: 0 }
  const high = (t) => mix(from[1], to[1], t) + arch * 4 * t * (1 - t)
  d.under = (x, z) => {
    const ax = x - d.x, az = z - d.z, u = ax * ux + az * uz + long / 2, v = az * ux - ax * uz, s = clamp(u, 0, long), k = clamp(v, -w / 2, w / 2), t = s / long
    if (s === u && k === v) {
      const rise = (to[1] - from[1] + arch * 4 * (1 - 2 * t)) / long
      return { y: d.y + high(t), nx: -rise * ux, nz: -rise * uz }
    }
    return { out: true, x: d.x + (s - long / 2) * ux - k * uz, z: d.z + (s - long / 2) * uz + k * ux, y: d.y + high(t) }
  }
  d.high = high
  return d
}
/** A round place to roll on, a little hollow. */
function plate(x, z, r, y, kind, dish = 0.07) {
  const d = { x, z, y, far: r, r, kind, vx: 0, vy: 0, vz: 0 }
  d.under = (px, pz) => {
    const ax = px - d.x, az = pz - d.z, q = Math.hypot(ax, az)
    return q <= r ? { y: d.y + dish * (q / r) ** 2, nx: (-2 * dish * ax) / (r * r), nz: (-2 * dish * az) / (r * r) } : { out: true, x: d.x + (ax / q) * r, z: d.z + (az / q) * r, y: d.y + dish }
  }
  return d
}
/** Everything on a board that the marble can run against or roll on, and what of it moves. */
export function makeThings(board, ground, told = () => {}) {
  const decks = [], walls = [], movers = [], { x, z } = tray, w = tray.wide
  const things = { decks, walls, clock: 0, wind: { x: 0, z: 0, now: 0 }, ice: -0.05, bridges: [], rafts: [], pads: [], spinners: [], tippers: [], drums: [], thin: [] }
  walls.push(side(-x - w, x + w, -z - w, -z), side(-x - w, x + w, z, z + w), side(-x - w, -x, -z, z), side(x, x + w, -z, z))
  for (const { kind, at, bend } of board.walls ?? []) {
    const line = bend ? curve(at, 6) : at
    line.slice(1).forEach((p, i) => {
      const y = Math.min(ground.heightAt(...line[i]), ground.heightAt(...p))
      walls.push(bar(line[i], p, thick[kind], y + heights[kind], stuff[kind]))
    })
  }
  for (const [a, b, r, high = r * 0.9] of board.rocks ?? []) walls.push(round(a, b, r, ground.heightAt(a, b) + high, 'stone'))
  for (const [a, b] of board.lanterns ?? []) walls.push(round(a, b, 0.24, ground.heightAt(a, b) + 1.2, 'stone'))
  for (const [, a, b, size = 1] of board.trees ?? []) walls.push(round(a, b, 0.2 * size, ground.heightAt(a, b) + 1.5, 'wood'))
  // A board that lies on the ground ends level with it.
  const flush = ([x, y, z]) => [x, ground.shore(x, z) > 0.3 ? ground.heightAt(x, z) - 0.01 : y, z]
  for (const d of board.decks ?? []) {
    const from = flush(d.from), to = flush(d.to), deck = plank(from, to, d.w, d.arch ?? 0, d.kind === 'slab' ? 'stone' : 'wood')
    decks.push(deck)
    things.bridges.push({ ...d, from, to, deck })
    if (d.rails) {
      const dx = d.to[0] - d.from[0], dz = d.to[2] - d.from[2], long = Math.hypot(dx, dz), sx = (-dz / long) * (d.w / 2), sz = (dx / long) * (d.w / 2), n = 6
      for (const k of [-1, 1]) for (let i = 0; i < n; i++) {
        const at = (t) => [d.from[0] + dx * t + sx * k, d.from[2] + dz * t + sz * k], y = Math.min(deck.high(i / n), deck.high((i + 1) / n))
        walls.push(bar(at(i / n), at((i + 1) / n), thick.rail, Math.max(deck.high(i / n), deck.high((i + 1) / n)) + heights.rail, 'wood', { low: y - 0.1 }))
      }
    }
  }
  // Rafts go to and fro and wait at both ends.
  for (const r of board.rafts ?? []) {
    const along = r.turn ? [0, 1] : [1, 0], long = r.long ?? 1.9, wide = r.w ?? 1.5, y = r.y ?? water + 0.2
    const deck = plank([-along[0] * (long / 2), 0, -along[1] * (long / 2)], [along[0] * (long / 2), 0, along[1] * (long / 2)], wide, 0, 'wood')
    const lips = r.open ? [] : [-1, 1].map(() => bar([0, 0], [0, 0], 0.06, y + 0.2, 'wood', { low: y - 0.2, move: () => [deck.vx, deck.vz] }))
    const raft = { ...r, deck, t: 0, long, wide }
    deck.moves = true
    raft.place = (t) => {
      // A round trip: wait, go, wait, come back.
      const p = (((t / r.period + (r.shift ?? 0)) % 1) + 1) % 1, rest = r.rest ?? 0.18, k = p < 0.5 ? smooth(rest, 0.5, p) : 1 - smooth(0.5 + rest, 1, p)
      deck.x = mix(r.from[0], r.to[0], k)
      deck.z = mix(r.from[1], r.to[1], k)
      deck.y = y
      raft.k = k
      raft.waits = p < rest || (p > 0.5 && p < 0.5 + rest)
      lips.forEach((l, i) => {
        const s = (i ? 1 : -1) * (wide / 2), h = long / 2
        l.a = [deck.x - along[0] * h - along[1] * s, deck.z - along[1] * h + along[0] * s]
        l.b = [deck.x + along[0] * h - along[1] * s, deck.z + along[1] * h + along[0] * s]
        l.place()
      })
    }
    raft.place(0)
    decks.push(deck)
    walls.push(...lips)
    things.rafts.push(raft)
    movers.push((dt) => {
      const { x: a, z: b } = deck
      raft.place(things.clock)
      deck.vx = (deck.x - a) / dt
      deck.vz = (deck.z - b) / dt
    })
  }
  // Lotus leaves carry a marble for a while, then they go under.
  for (const [a, b, r = 0.85] of board.pads ?? []) {
    const deck = Object.assign(plate(a, b, r, water + 0.22, 'leaf'), { moves: true }), pad = { x: a, z: b, r, deck, load: 0, sink: 0, tilt: [0, 0] }
    decks.push(deck)
    things.pads.push(pad)
    movers.push((dt, balls) => {
      const on = balls.find((m) => m.on === deck && !m.lost), was = pad.sink
      pad.load = clamp(pad.load + (on ? dt : -dt * 0.9), 0, 3)
      const want = pad.load > 1.8 ? smooth(1.8, 2.8, pad.load) * 0.75 : pad.load > 0 ? 0.03 : 0
      pad.sink += (want - pad.sink) * Math.min(1, dt * 6)
      if (was < 0.12 && pad.sink >= 0.12) told('sink', { x: a, z: b })
      deck.y = water + 0.22 - pad.sink
      deck.vy = -(pad.sink - was) / dt
      deck.off = pad.sink > 0.45
      pad.tilt = [0, 1].map((k) => pad.tilt[k] + ((on ? [on.x - a, on.z - b][k] / r : 0) - pad.tilt[k]) * Math.min(1, dt * 5))
    })
  }
  if (board.frozen) {
    const y = things.ice, gone = { out: true, x: 999, z: 999, y: -99 }, deck = { x: 0, z: 0, y, far: 12, kind: 'ice', vx: 0, vy: 0, vz: 0 }
    deck.under = (a, b) => (ground.shore(a, b) > 0.3 || things.thin.some((t) => t.hole && Math.hypot(a - t.x, b - t.z) < t.r) ? gone : { y, nx: 0, nz: 0 })
    decks.push(deck)
    for (const [a, b, r = 0.9] of board.thin ?? []) {
      const thin = { x: a, z: b, r, load: 0, hole: 0, ice: 1 }
      things.thin.push(thin)
      movers.push((dt, balls) => {
        const on = balls.some((m) => m.on === deck && !m.lost && Math.hypot(m.x - a, m.z - b) < r)
        if (thin.hole) {
          thin.hole = Math.max(0, thin.hole - dt)
          thin.ice = 1 - smooth(0, 1.2, thin.hole)
          if (!thin.hole) thin.load = 0
          return
        }
        const was = thin.load
        thin.load = on ? thin.load + dt : Math.max(0, thin.load - dt * 0.35)
        for (const k of [0.02, 0.45, 0.8]) if (was < k && thin.load >= k) told('crack', { x: a, z: b, hard: k })
        if (thin.load > 1.15) {
          Object.assign(thin, { hole: 5, ice: 0 })
          told('break', { x: a, z: b })
        }
      })
    }
  }
  for (const s of board.spinners ?? []) {
    const y = ground.heightAt(s.x, s.z), n = s.arms ?? 4, spinner = { ...s, y, angle: 0 }
    const arms = Array.from({ length: n }, () => bar([0, 0], [0, 0], 0.07, y + 0.55, 'bamboo', { move: (a, b) => [-s.speed * (b - s.z), s.speed * (a - s.x)] }))
    walls.push(round(s.x, s.z, 0.14, y + 0.8, 'wood'), ...arms)
    things.spinners.push(spinner)
    const place = () => {
      spinner.angle = things.clock * s.speed + (s.shift ?? 0)
      arms.forEach((w, i) => {
        const t = spinner.angle + (i / n) * Math.PI * 2
        w.a = [s.x, s.z]
        w.b = [s.x + Math.cos(t) * s.r, s.z + Math.sin(t) * s.r]
        w.place()
      })
    }
    place()
    movers.push(place)
  }
  // A bamboo pipe that fills with water, tips over and falls back with a knock.
  for (const t of board.tippers ?? []) {
    const y = ground.heightAt(t.x + Math.cos(t.turn) * t.long * 0.6, t.z + Math.sin(t.turn) * t.long * 0.6), pipe = bar([t.x, t.z], [t.x + Math.cos(t.turn) * t.long, t.z + Math.sin(t.turn) * t.long], 0.16, y + 0.42, 'bamboo'), tipper = { ...t, y, lift: 0, pipe }
    walls.push(pipe, round(t.x, t.z, 0.2, y + 0.6, 'wood'))
    things.tippers.push(tipper)
    movers.push((dt, balls) => {
      const p = (((things.clock / t.period + (t.shift ?? 0)) % 1) + 1) % 1, was = tipper.lift
      tipper.lift = p < 0.46 ? 0 : p < 0.56 ? smooth(0.46, 0.56, p) : p < 0.93 ? 1 : 1 - ((p - 0.93) / 0.07) ** 2
      tipper.fill = p < 0.46 ? p / 0.46 : 0
      // It stays up while a marble lies under it, as the real one would come to rest on it.
      if (tipper.lift < was && was > 0.5 && balls.some((m) => !m.lost && Math.hypot(...pipe.near(m.x, m.z).slice(0, 2).map((v, k) => v - [m.x, m.z][k])) < 0.34)) tipper.lift = Math.max(tipper.lift, 0.55)
      pipe.off = tipper.lift > 0.4
      if (was > 0.05 && tipper.lift <= 0.05) told('tock', { x: t.x + Math.cos(t.turn) * t.long, z: t.z + Math.sin(t.turn) * t.long })
    })
  }
  for (const d of board.drums ?? []) {
    const y = ground.heightAt(d.x, d.z) + 0.03, deck = plate(d.x, d.z, d.r ?? 0.62, y, 'drum', 0), drum = { ...d, y, deck, beat: 0 }
    decks.push(deck)
    things.drums.push(drum)
    movers.push((dt, balls) => {
      drum.beat = Math.max(0, drum.beat - dt * 3)
      for (const m of balls) if (m.on === deck && !m.lost) {
        // The height at the far end decides how long it flies.
        const drop = m.y - (d.to[1] + 0.3), time = (d.up + Math.sqrt(Math.max(0, d.up * d.up + 2 * 16 * drop))) / 16
        Object.assign(m, { vx: (d.to[0] - m.x) / time, vz: (d.to[2] - m.z) / time, vy: d.up, on: undefined, ground: false, air: 0.06 })
        drum.beat = 1
        told('drum', { x: d.x, z: d.z })
      }
    })
  }
  things.step = (dt, balls) => {
    things.clock += dt
    for (const move of movers) move(dt, balls)
    const { wind } = board, now = things.wind
    if (wind) {
      const p = (things.clock / wind.period + (wind.shift ?? 0.4)) % 1, turn = Math.floor(things.clock / wind.period + (wind.shift ?? 0.4)) % wind.from.length, was = now.now
      now.now = smooth(0, 0.12, p) * (1 - smooth(0.36, 0.5, p))
      const [a, b] = wind.from[turn]
      now.x = a * wind.power * now.now
      now.z = b * wind.power * now.now
      if (was < 0.02 && now.now >= 0.02) told('gust', { x: a, z: b })
    }
  }
  return things
}
