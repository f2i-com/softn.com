import { cell, readHall, speed, ways } from './hall.js'
import { makeBox, makeFreight } from './freight.js'

/** Half the size of each kind of parcel, and its height. */
export const sizes = [
  { name: 'small', hx: 0.33, hz: 0.27, h: 0.25 },
  { name: 'middle', hx: 0.42, hz: 0.31, h: 0.3 },
  { name: 'large', hx: 0.5, hz: 0.4, h: 0.36 },
  { name: 'flat', hx: 0.45, hz: 0.31, h: 0.13 },
  { name: 'long', hx: 0.6, hz: 0.24, h: 0.25 },
]
/** The belts are as high as a table. A chute goes down from there. */
export const high = 1
export const drop = (along) => high - 0.13 * Math.max(0, Math.min(1.9, along + 0.9))
export const starsOf = (share) => (share >= 0.85 ? 3 : share >= 0.55 ? 2 : share >= 0.3 ? 1 : 0)
const base = 10, early = 20, clean = 25, wrong = 10
export const times = (streak) => 1 + Math.min(4, Math.floor(streak / 5))
export function chance(seed) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
/** What the night brings: one parcel after the other, with the tunnel it comes from. */
function order(level, hall, r, i, last) {
  const from = i % hall.feeds.length, reach = hall.reach(hall.feeds[from]), kind = Math.floor(r() ** 0.9 * 5)
  let to = reach[Math.floor(r() * reach.length)].n
  // Not the same way three times.
  if (last[0] === to && last[1] === to) to = reach[(reach.findIndex((d) => d.n === to) + 1) % reach.length].n
  last.unshift(to)
  const scans = hall.cells.some((c) => c.scan && hall.path(hall.feeds[from], c) < Infinity), blank = r() < level.blank && scans
  return { from, to, kind, blank, hurry: !blank && r() < level.hurry, seed: Math.floor(r() * 1000), wrap: Math.floor(r() * 4) }
}
/** One night of work in a hall, without a picture. `tell` hears of everything that happens. */
export function makeShift(level, tell = () => {}, seed = 7) {
  const own = seed * 7919 + Math.min(999, level.count), hall = readHall(level), r = chance(own), last = []
  const reached = new Map()
  /** How many cells it is from one to another, along the belts. */
  hall.path = (from, to) => {
    let far = reached.get(to)
    if (!far) {
      reached.set(to, (far = hall.cells.map(() => Infinity)))
      far[to.k] = 0
      for (const list = [to], o = { i: 0 }; o.i < list.length; o.i++) for (const d of list[o.i].ins) {
        const p = hall.at(list[o.i].i - ways[d][0], list[o.i].j - ways[d][1])
        if (far[p.k] === Infinity) {
          far[p.k] = far[list[o.i].k] + 1
          list.push(p)
        }
      }
    }
    return far[from.k]
  }
  const endless = level.count === Infinity, shift = { level, hall, parcels: [], endless, points: 0, streak: 0, longest: 0, right: 0, wrong: 0, late: 0, sent: 0, time: 0, done: false, waiting: hall.feeds.map(() => []), next: [], perfect: 0, bumped: 0 }
  const freight = (shift.freight = makeFreight(hall, (what, d) => tell(what, d)))
  shift.cages = hall.docks.map((dock) => ({ dock, items: [], state: 'here', t: 0, out: 0, right: 0, sent: 0, load: [0, 0, 0, 0] }))
  // The list is made ahead, so that the player can see what comes.
  let drawn = 0, due = 1.2
  const draw = () => {
    while (shift.next.length < 6 && drawn < level.count) shift.next.push(order(level, hall, r, drawn++, last))
  }
  draw()
  const every = () => {
    const k = endless ? 1 - Math.exp(-shift.time / 150) : shift.sent / level.count
    return level.every[0] + (level.every[1] - level.every[0]) * k
  }
  function miss(parcel, why) {
    shift.wrong++
    // One step back, not all the way.
    shift.streak = Math.max(0, Math.min(20, shift.streak) - 5)
    shift.points = Math.max(0, shift.points - wrong)
    tell(why, { parcel })
    if (endless && shift.wrong >= 3) end()
  }
  function end() {
    if (shift.done) return
    shift.done = true
    shift.share = endless ? 0 : shift.points / shift.perfect
    shift.stars = endless ? 0 : starsOf(shift.share)
    tell('end', shift)
  }
  shift.turn = (n, to) => {
    const o = hall.sorters[n], was = o.turn
    if (to === undefined) o.turn = (o.turn + 1) % o.outs.length
    else if (o.outs.includes(to)) o.turn = o.outs.indexOf(to)
    if (o.turn !== was) tell('turn', { sorter: o })
    return o.turn !== was
  }
  shift.hold = (on) => {
    if (hall.held !== on) tell('hold', { on })
    hall.held = on
  }
  /** A parcel comes in, if there is room for it in its tunnel. */
  function enter(plan, n) {
    const feed = hall.feeds[n], [x, z] = ways[feed.dir], size = sizes[plan.kind], at = [feed.x - x * 0.55, feed.z - z * 0.55]
    if (hall.held || !freight.room(at[0], at[1], Math.hypot(size.hx, size.hz) * 0.9)) return false
    const box = makeBox({ ...size, x: at[0], z: at[1], a: Math.atan2(z, x) + ((plan.seed % 7) - 3) * 0.07, vx: x * speed, vz: z * speed })
    const limit = (hall.steps[plan.to][feed.k] * cell) / speed
    const parcel = { ...plan, size, box, state: 'belt', y: high, read: !plan.blank, limit: plan.hurry ? limit * 1.25 + 4 : 0, age: 0 }
    box.parcel = parcel
    freight.boxes.push(box)
    shift.parcels.push(parcel)
    tell('enter', { parcel, feed })
    return true
  }
  /** The place for a parcel in a cage: where the pile is lowest. The long side lies across, and a large one takes a whole layer. */
  function stack(cage, { size, seed }) {
    const { load } = cage, all = size.hz > 0.35, two = size.hx > 0.36, spots = all ? [[0, 1, 2, 3]] : two ? [[0, 1], [2, 3]] : [[0], [1], [2], [3]], top = (s) => Math.max(...s.map((i) => load[i])), spot = spots.reduce((a, b) => (top(b) < top(a) - 0.001 ? b : a)), y = top(spot)
    for (const i of spot) load[i] = y + size.h + 0.01
    // `across` and `along` are measured from the middle of the cage.
    return { across: two ? ((seed % 5) - 2) * 0.02 : spot[0] % 2 ? 0.35 : -0.35, along: all ? 0 : spot[0] < 2 ? 0.3 : -0.3, y, twist: ((seed % 9) - 4) * 0.012 }
  }
  function take(parcel, dock) {
    const { box } = parcel, cage = shift.cages[dock.n], [x, z] = ways[dock.dir]
    freight.boxes.splice(freight.boxes.indexOf(box), 1)
    const spot = stack(cage, parcel)
    cage.items.push(parcel)
    Object.assign(parcel, { state: 'fall', t: 0, cage, spot, from: { along: (box.x - dock.x) * x + (box.z - dock.z) * z, across: (box.x - dock.x) * -z + (box.z - dock.z) * x, y: parcel.y, a: box.a - Math.atan2(z, x) } })
    if (cage.items.length >= level.size) {
      cage.state = 'full'
      cage.t = 0
      dock.shut = true
    }
    if (parcel.to !== dock.n) return miss(parcel, 'wrong')
    shift.right++
    cage.right++
    shift.streak++
    shift.longest = Math.max(shift.longest, shift.streak)
    let won = base * times(shift.streak)
    const fast = parcel.limit && parcel.age <= parcel.limit
    if (fast) won += early
    if (parcel.limit && !fast) shift.late++
    if (cage.items.length >= level.size && cage.right === cage.items.length) won += clean
    shift.points += won
    tell('right', { parcel, dock, won, fast: !!fast, late: !!parcel.limit && !fast, clean: cage.items.length >= level.size && cage.right === cage.items.length })
  }
  shift.step = (dt) => {
    if (!shift.done) shift.time += dt
    if (!shift.done && shift.sent < level.count && (due -= dt) <= 0) {
      const plan = shift.next.shift()
      if (plan) {
        shift.sent++
        shift.waiting[plan.from].push(plan)
        draw()
      }
      due += every()
    }
    shift.waiting.forEach((list, n) => {
      if (list.length && enter(list[0], n)) list.shift()
      // The hall next door takes what does not fit in here.
      if (list.length > 3) miss(list.shift(), 'away')
    })
    freight.step(dt)
    for (const p of shift.parcels) {
      if (!shift.done) p.age += p.state === 'belt' ? dt : 0
      if (p.state !== 'belt') continue
      const { box } = p, o = hall.cellAt(box.x, box.z)
      if (!o) continue
      if (o.scan && !p.read && Math.hypot(box.x - o.x, box.z - o.z) < 0.3) {
        p.read = true
        tell('scan', { parcel: p, cell: o })
      }
      // Two that wedge each other come loose: one of them slides over the other. Those that wait at a closed chute do not count.
      const [a, b] = (p.mark ??= [box.x, box.z]), on = Math.hypot(box.x - a, box.z - b) > 0.3
      if (on) p.mark = [box.x, box.z]
      p.still = on || hall.held ? 0 : (p.still ?? 0) + (hall.docks.some((d) => d.shut && Math.hypot(d.x - box.x, d.z - box.z) < 7) ? 0 : dt)
      if (p.still > 2 && !freight.boxes.some((b) => b.loose > 0 && Math.hypot(b.x - box.x, b.z - box.z) < 1.5)) {
        p.still = 0
        box.loose = 0.9
        shift.bumped++
      }
      if (o.kind !== 'dock') {
        p.y = high
        p.tip = 0
        continue
      }
      const [x, z] = ways[o.dir], along = (box.x - o.x) * x + (box.z - o.z) * z, reach = Math.abs(Math.cos(box.a) * x + Math.sin(box.a) * z) * box.hx + Math.abs(-Math.sin(box.a) * x + Math.cos(box.a) * z) * box.hz
      p.y = drop(along)
      p.tip = along > -0.9 ? 0.13 : 0
      if (along + reach > 0.86 && !o.shut) take(p, o)
    }
    for (const cage of shift.cages) {
      cage.t += dt
      if (cage.state === 'full' && cage.t > 1.1) {
        cage.state = 'go'
        cage.t = 0
        tell('go', { cage })
      } else if (cage.state === 'go') {
        cage.out = 1.4 * cage.t * cage.t
        if (cage.t > 2.4) {
          for (const p of cage.items) p.state = 'gone'
          shift.parcels = shift.parcels.filter((p) => p.state !== 'gone')
          cage.sent++
          Object.assign(cage, { items: [], right: 0, load: [0, 0, 0, 0], state: 'come', t: 0 })
        }
      } else if (cage.state === 'come') {
        const left = Math.max(0, 1.5 - cage.t)
        cage.out = 3.4 * left * left
        if (!left) {
          cage.state = 'here'
          cage.dock.shut = false
          tell('here', { cage })
        }
      }
      for (const p of cage.items) if (p.state === 'fall' && (p.t += dt) > 0.55) {
        p.state = 'cage'
        tell('drop', { parcel: p, cage })
      }
    }
    if (!shift.done && !endless && shift.sent >= level.count && !freight.boxes.length && shift.waiting.every((l) => !l.length)) end()
  }
  // What a night without a mistake would bring.
  if (!endless) {
    const again = chance(own), was = [], full = hall.docks.map(() => 0)
    for (let i = 0; i < level.count; i++) {
      const p = order(level, hall, again, i, was)
      shift.perfect += base * times(i + 1) + (p.hurry ? early : 0)
      if (++full[p.to] % level.size === 0) shift.perfect += clean
    }
  }
  return shift
}
/**
 * Where a parcel is while it falls into its cage and lies there: outwards and across from the middle of its dock,
 * and how it is turned, from the way out of the dock.
 */
export function resting(p) {
  const { from, spot, cage } = p, t = p.state === 'fall' ? Math.min(1, p.t / 0.55) : 1, e = t * t * (3 - 2 * t), floor = 0.34 + spot.y, start = 0.3
  // Half a turn makes no difference to a box, so it takes the shorter way to lie across.
  let turn = Math.PI / 2 - from.a
  turn -= Math.PI * Math.round(turn / Math.PI)
  const out = from.along + (1.98 + spot.along - from.along) * Math.min(1, t * 1.35), fall = Math.max(0, (t - start) / (1 - start)) ** 2
  return { along: out + cage.out, across: from.across + (spot.across - from.across) * e, y: from.y + (floor - from.y) * fall + 0.12 * Math.sin(Math.PI * t), a: from.a + (turn + spot.twist) * e, tip: p.tip * (1 - e) + 0.35 * Math.sin(Math.PI * t) }
}
