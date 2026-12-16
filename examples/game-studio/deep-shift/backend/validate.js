import { PAD, MACHINES, ORE, interior, scenario } from '../src/scenario.js'

const totalOre = ORE.A + ORE.B
const offsets = [-32, 1, 32, -1]
const modes = ['A', 'B', 'auto', 'park']
const trucks = ['H01', 'H02', 'H03']
const systems = ['depot', 'belt', 'crusher', 'cutter']

function check(condition) {
  if (!condition) throw Error('Invalid shift')
}
function integer(n, max = 4294967295, min = 0) {
  check(Number.isInteger(n) && n >= min && n <= max)
}
function list(values, max, min = 0) {
  check(Array.isArray(values))
  integer(values.length, max, min)
}
function fields(value, names) {
  const keys = names ? names.split(' ') : []
  check(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).length === keys.length &&
      keys.every((k) => value[k] !== undefined)
  )
}
function flags(...values) {
  for (const value of values) check(typeof value === 'boolean')
}
function isGenerator(id) {
  return typeof id === 'string' && /^G[1-9][0-9]{0,9}$/.test(id)
}

// Orders may be impossible at the saved tick (e.g. a build on a queued
// road). Validate structure now and let the simulation check legality then.
function orders(s) {
  list(s.commands, 256)
  const seen = new Set()
  let last = null
  for (const c of s.commands) {
    fields(c, 'tick seq type payload')
    integer(c.seq, s.seq, 1)
    integer(c.tick, 4294967295, s.tick + 1)
    check(
      !seen.has(c.seq) && (!last || last.tick < c.tick || (last.tick === c.tick && last.seq < c.seq))
    )
    seen.add(c.seq)
    last = c
    const p = c.payload
    switch (c.type) {
      case 'cut':
        fields(p, 'cells')
        list(p.cells, 768, 1)
        for (const i of p.cells) integer(i, 767)
        break
      case 'build':
      case 'remove':
        fields(p, 'cell')
        integer(p.cell, 767)
        break
      case 'buy':
      case 'scrap':
        fields(p, 'id')
        check(trucks.includes(p.id))
        break
      case 'assign':
        fields(p, 'id mode')
        check(trucks.includes(p.id) && modes.includes(p.mode))
        break
      case 'switch':
      case 'quiet':
        fields(p, 'id value')
        flags(p.value)
        check(
          c.type === 'switch' ? systems.includes(p.id) || isGenerator(p.id) : ['A', 'B'].includes(p.id)
        )
        break
      case 'reserve':
        fields(p, 'value')
        integer(p.value, 20)
        break
      case 'standby':
      case 'surplus':
        fields(p, 'value')
        flags(p.value)
        break
      case 'cancel':
      case 'ship':
      case 'continue':
        fields(p, '')
        break
      default:
        check(false)
    }
  }
}

function site(s) {
  const map = scenario(s.seed)
  check(s.seed === map.seed && s.rng === s.seed)
  fields(s.map, Object.keys(map).join(' '))
  for (const k of Object.keys(map)) check(JSON.stringify(s.map[k]) === JSON.stringify(map[k]))
  const blocked = new Set([map.a, map.b, ...Object.values(MACHINES)])
  const siteCell = (i) => interior(i) && !blocked.has(i)
  list(s.roads, 768, 768)
  list(s.generators, Math.floor(totalOre / 12))
  let lastId = 0
  let supply = 60
  for (const g of s.generators) {
    fields(g, 'id cell on')
    check(isGenerator(g.id) && siteCell(g.cell) && !s.roads[g.cell])
    blocked.add(g.cell)
    flags(g.on)
    if (g.on) supply += 24
    const n = Number(g.id.slice(1))
    integer(n, s.nextId - 1, lastId + 1)
    lastId = n
  }
  for (const i of map.roads) check(s.roads[i] || blocked.has(i))
  check(s.roads[PAD] === 1 && s.power.supply === supply)
  let count = 0
  for (let i = 0; i < 768; i++) {
    integer(s.roads[i], 1)
    if (s.roads[i]) {
      check(siteCell(i))
      ++count
    }
  }
  // Flood from the unloading pad. An isolated truck must never resume.
  const reached = new Set([PAD])
  const pending = [PAD]
  for (let k = 0; k < pending.length; ++k) {
    for (const offset of offsets) {
      const i = pending[k] + offset
      if (s.roads[i] && !reached.has(i)) {
        reached.add(i)
        pending.push(i)
      }
    }
  }
  check(pending.length === count && count > 1)
  check(s.revision === count - map.roads.length + 2 * (s.nextId - 1))
  list(s.cuts, 768)
  for (const i of s.cuts) {
    check(siteCell(i) && !reached.has(i) && offsets.some((d) => reached.has(i + d)))
    reached.add(i)
  }
  integer(s.cutWork, s.cuts.length ? 29 : 0)
}

function fleet(s) {
  fields(s.seams, 'A B')
  list(s.trucks, 3, 1)
  check(s.trucks[0].id === 'H01')
  const reserved = { A: 0, B: 0 }
  let last = '',
    cargo = 0,
    spent = s.generators.length * 6
  const serving = new Set()
  for (const t of s.trucks) {
    fields(
      t,
      'id mode pending phase target powered cell next pad path heading progress cargo reserved timer arrived queue start lastCycle stats'
    )
    check(trucks.includes(t.id) && t.id > last && modes.includes(t.mode))
    last = t.id
    spent += t.id === 'H02' ? 4 : t.id === 'H03' ? 8 : 0
    flags(t.powered)
    integer(t.cargo, 4)
    integer(t.reserved, 4 - t.cargo)
    cargo += t.cargo
    check(t.pending === '' || (t.cargo && modes.includes(t.pending)))
    check(['idle', 'out', 'loadQueue', 'load', 'back', 'unloadQueue', 'unload'].includes(t.phase))
    const outbound = ['out', 'loadQueue', 'load'].includes(t.phase)
    const moving = t.phase === 'out' || t.phase === 'back'
    const queued = t.phase === 'unloadQueue' || t.phase === 'loadQueue'
    check(outbound === t.reserved > 0 && (!outbound || !t.cargo))
    check(t.phase === 'back' || t.cargo > 0 === ['unload', 'unloadQueue'].includes(t.phase))
    check(interior(t.pad) && offsets.includes(t.heading))
    if (t.reserved || t.cargo) {
      check(['A', 'B'].includes(t.target) && offsets.includes(t.pad - s.seams[t.target].cell))
      reserved[t.target] += t.reserved
    } else check(t.target === '')
    list(t.path, moving ? 768 : 1, moving ? 2 : 1)
    check(t.path[0] === t.cell && (moving ? t.path[1] : t.cell) === t.next)
    check(t.path[t.path.length - 1] === (outbound ? t.pad : PAD))
    for (let i = 0; i < t.path.length; i++) {
      const cell = t.path[i]
      check(interior(cell) && s.roads[cell] && (!i || offsets.includes(cell - t.path[i - 1])))
    }
    if (t.phase === 'load' || t.phase === 'unload') {
      check(!serving.has(t.cell))
      serving.add(t.cell)
    }
    integer(t.progress, moving ? 4 : 0)
    integer(t.timer, t.phase === 'load' ? 29 : t.phase === 'unload' ? 19 : 0)
    integer(t.queue, queued ? 3 : 0, queued ? 1 : 0)
    fields(t.stats, 'moving servicing queued idle')
    for (const n of [t.arrived, t.start, t.lastCycle, ...Object.values(t.stats)]) integer(n, s.tick)
  }
  const { A, B } = s.seams
  for (const id of ['A', 'B']) {
    const seam = s.seams[id]
    fields(seam, 'cell ore reserved quiet')
    flags(seam.quiet)
    integer(seam.ore, ORE[id], reserved[id])
    check(seam.cell === (id === 'A' ? s.map.a : s.map.b) && reserved[id] === seam.reserved)
  }
  check(totalOre - A.ore - B.ore === cargo + s.stats.moved)
  check(s.stats.moved === s.raw + s.crusherOre + 2 * s.produced)
  check(s.produced === s.shipped + s.stock + s.output + s.beltPlate + spent)
}

function metrics(s) {
  const a = s.stats
  fields(a, 'moved queued firstShip firstPlate crew usedOptional rpm wait')
  flags(a.usedOptional)
  integer(a.firstPlate, s.tick)
  integer(a.firstShip, s.tick)
  integer(a.crew, 3, s.trucks.length)
  integer(a.moved, totalOre)
  integer(a.queued, s.tick * 3)
  list(s.plates, 10)
  for (const tick of s.plates) integer(tick, s.tick, Math.max(s.tick - 599, 1))
  list(s.delays, 600, 600)
  let wait = 0
  for (const n of s.delays) {
    integer(n, 3)
    wait += n
  }
  check(wait === a.wait && s.plates.length === a.rpm)
  integer(s.peak, 100)
  integer(s.disturbance, s.resonance ? s.peak : Math.min(s.peak, 59), s.resonance ? 31 : 0)
  integer(s.resonanceTicks, s.tick)
  integer(s.slowTicks, s.resonanceTicks)
  integer(s.crossings, s.tick * 3)
  integer(s.hold, s.shipped === 60 ? 150 : 0)
  check(s.won === (s.hold === 150) && (!s.free || s.won))
  const r = s.result
  if (!s.won) return check(r === null)
  fields(r, 'tick moved queued peak crossings slowTicks ppm badges')
  integer(r.tick, s.tick, 150)
  integer(r.moved, a.moved, 120)
  integer(r.queued, a.queued)
  integer(r.peak, s.peak)
  integer(r.crossings, s.crossings)
  integer(r.slowTicks, s.slowTicks)
  check(Number.isFinite(r.ppm) && r.ppm > 0 && r.ppm <= 10)
  list(r.badges, 3)
  for (const name of r.badges) check(['Fast Lift', 'Lean Crew', 'Silent Shift'].includes(name))
}

export function validate(s) {
  fields(
    s,
    'version seed rng map roads revision tick seq commands cuts cutWork nextId settings trucks generators seams enabled power ' +
      'raw crusherWork crusherOre output beltPlate beltWork stock produced shipped surplus reserve shipWork standby hold won free result ' +
      'disturbance resonance crossings peak slowTicks resonanceTicks stats plates delays'
  )
  check(s.version === 1)
  for (const n of [s.tick, s.seed, s.seq, s.revision]) integer(n)
  integer(s.nextId, s.seq + 1, 1)
  fields(s.settings, 'mute reduced skip low')
  fields(s.enabled, systems.join(' '))
  fields(s.power, 'supply demand spare belt crusher cutter depot')
  const p = s.power
  flags(
    ...Object.values(s.settings),
    ...Object.values(s.enabled),
    p.depot,
    p.belt,
    p.crusher,
    p.cutter,
    s.surplus,
    s.standby,
    s.won,
    s.free,
    s.resonance
  )
  integer(p.demand, 66, 12)
  check(p.spare === p.supply - p.demand)
  integer(s.raw, 24)
  check(s.crusherOre === 0 || s.crusherOre === 2)
  integer(s.crusherWork, s.crusherOre ? 119 : 0)
  integer(s.output, s.crusherOre ? 3 : 4)
  integer(s.beltPlate, 1)
  integer(s.beltWork, s.beltPlate ? 19 : 0)
  integer(s.stock, 40 - s.beltPlate)
  integer(s.produced, totalOre / 2)
  integer(s.shipped, 60)
  integer(s.reserve, 20)
  integer(s.shipWork, 9)
  site(s)
  fleet(s)
  orders(s)
  metrics(s)
}
