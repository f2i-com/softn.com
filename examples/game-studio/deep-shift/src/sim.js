import { PAD, MACHINES, ORE, START, scenario, interior } from './scenario.js'
import { dispatch, home, closesRoad, NESW, route } from './routes.js'
export { quietReady, route } from './routes.js'

const machines = Object.values(MACHINES)
// At +35 even an isolated tipper lost to the bypass on time and cave health.
// +15 rewards a single-truck shortcut but penalises heavy convoy traffic.
export const CROSSING = 15

function hauler(id) {
  return {
    id,
    mode: 'park',
    pending: '',
    phase: 'idle',
    target: '',
    powered: false,
    cell: PAD,
    next: PAD,
    pad: PAD,
    path: [PAD],
    heading: 1,
    progress: 0,
    cargo: 0,
    reserved: 0,
    timer: 0,
    arrived: 0,
    queue: 0,
    start: 0,
    lastCycle: 0,
    stats: { moving: 0, servicing: 0, queued: 0, idle: 0 },
  }
}

function transient(data) {
  // Notifications are presentation-only. Everything else can round-trip via JSON.
  return Object.defineProperty(data, 'events', { value: [], writable: true, configurable: true })
}

export function restore(snapshot) {
  // The save slot keeps a reference to its last confirmed revision.
  return transient(JSON.parse(JSON.stringify(snapshot)))
}

export function create(seed = 0) {
  const map = scenario(seed)
  const roads = Array(768).fill(0)
  for (const i of map.roads) roads[i] = 1
  const seam = (cell, ore) => ({ cell, ore, reserved: 0, quiet: false })
  const s = transient({
    version: 1,
    seed: map.seed,
    rng: map.seed,
    map,
    roads,
    revision: 0,
    tick: 0,
    seq: 0,
    commands: [],
    cuts: [],
    cutWork: 0,
    nextId: 1,
    settings: { mute: false, reduced: false, skip: false, low: false },
    trucks: [hauler('H01')],
    generators: [],
    seams: { A: seam(map.a, ORE.A), B: seam(map.b, ORE.B) },
    enabled: { depot: true, belt: true, crusher: true, cutter: true },
    power: {},
    raw: 0,
    crusherWork: 0,
    crusherOre: 0,
    output: 0,
    beltPlate: 0,
    beltWork: 0,
    stock: 0,
    produced: 0,
    shipped: 0,
    surplus: true,
    reserve: 8,
    shipWork: 0,
    standby: false,
    hold: 0,
    won: false,
    free: false,
    result: null,
    disturbance: 0,
    resonance: false,
    crossings: 0,
    peak: 0,
    slowTicks: 0,
    resonanceTicks: 0,
    stats: {
      moved: 0,
      queued: 0,
      firstShip: 0,
      firstPlate: 0,
      crew: 1,
      usedOptional: false,
      rpm: 0,
      wait: 0,
    },
    plates: [],
    delays: Array(600).fill(0),
  })
  power(s)
  return s
}

function emit(s, type, detail = {}) {
  s.events.push({ type, tick: s.tick, ...detail })
}

const fail = (code, reason) => ({ ok: false, code, reason })
const ok = { ok: true, code: 'ok', reason: '' }
const truckBy = (s, id) => s.trucks.find((t) => t.id === id)
const price = (id) => (id === 'H02' ? 4 : id === 'H03' ? 8 : 0)
const canSpend = (s, cost) =>
  s.stock >= cost ? ok : fail('funds', 'Need ' + cost + ' plates in stock.')
const canRefund = (s, cost) =>
  s.stock + s.beltPlate + cost <= 40
    ? ok
    : fail('full', 'Make room in stock for the ' + cost + ' plate refund.')

function generatorSite(s, cell) {
  if (cell === PAD) return fail('pad', 'Keep the unloading pad clear.')
  if (!interior(cell) || !s.roads[cell]) return fail('site', 'Choose an empty excavated road.')
  if (
    s.trucks.some(
      (t) => t.path.includes(cell) || (t.reserved && home(s, t.pad, s.seams[t.target]).includes(cell))
    )
  )
    return fail('reserved', 'Truck route reserved. Park it first.')
  if (closesRoad(s, cell)) return fail('blocked', 'Would block a road, pad or planned cut.')
  return canSpend(s, 6)
}

function stroke(s, cells) {
  if (!Array.isArray(cells) || !cells.length || cells.length > 768)
    return fail('empty', 'Choose a connected cut.')
  const open = s.roads.slice()
  for (const i of s.cuts) open[i] = 1
  const targets = []
  let error
  for (const i of cells) {
    if (!interior(i)) error = fail('edge', 'The outer wall is sealed.')
    else if (i === s.map.a || i === s.map.b) error = fail('ore', 'Stop beside the seam.')
    else if (machines.includes(i) || s.generators.some((g) => g.cell === i))
      error = fail('machine', 'A machine occupies that cell.')
    else if (open[i]) continue
    else if (!NESW.some((d) => open[i + d])) error = fail('gap', 'Start at a road or queued cut.')
    else {
      targets.push(i)
      open[i] = 1
    }
  }
  if (!targets.length) return error || fail('duplicate', 'Already open or queued.')
  return {
    ...ok,
    cells: targets,
    code: error ? error.code : 'ok',
    reason: error ? 'Skipped · ' + error.reason : '',
  }
}

export function cutPlan(s, name) {
  return START.concat(name === 'opening' ? [] : s.map[name]).filter(
    (i) => !s.roads[i] && !s.cuts.includes(i),
  )
}

export function preview(s, type, payload = {}) {
  if (!payload || typeof payload !== 'object') return fail('invalid', 'Incomplete command.')
  const { id, mode, cell, value } = payload
  switch (type) {
    case 'cut':
      return stroke(s, payload.cells)
    case 'cancel':
      return s.cuts.length ? ok : fail('empty', 'No cuts queued.')
    case 'assign':
      if (truckBy(s, id) && ['A', 'B', 'auto', 'park'].includes(mode)) return ok
      break
    case 'build':
      return generatorSite(s, cell)
    case 'remove':
      return s.generators.some((g) => g.cell === cell)
        ? canRefund(s, 6)
        : fail('locked', 'Only generators can be dismantled.')
    case 'buy':
      if (price(id) && !truckBy(s, id)) return canSpend(s, price(id))
      break
    case 'scrap': {
      const t = truckBy(s, id)
      if (!t || !price(id)) return fail('locked', 'Keep H01 for emergency haulage.')
      return t.mode === 'park' && t.phase === 'idle'
        ? canRefund(s, price(id))
        : fail('park', 'Park this truck at the depot first.')
    }
    case 'switch':
      if (
        typeof value === 'boolean' &&
        (['depot', 'belt', 'crusher', 'cutter'].includes(id) || s.generators.some((g) => g.id === id))
      )
        return ok
      break
    case 'quiet':
      if ((id === 'A' || id === 'B') && typeof value === 'boolean') return ok
      break
    case 'reserve':
      if (Number.isInteger(value) && value >= 0 && value <= 20) return ok
      break
    case 'standby':
    case 'surplus':
      if (typeof value === 'boolean') return ok
      break
    case 'ship':
      if (s.shipped >= 60) return fail('done', 'Lift manifest complete.')
      return s.stock ? ok : fail('empty', 'Wait for a plate in stock.')
    case 'continue':
      if (s.won && !s.free) return ok
      break
  }
  return fail('invalid', 'Unavailable command.')
}

export function queue(s, type, payload = {}, tick = s.tick + 1) {
  if (
    typeof type !== 'string' ||
    !payload ||
    typeof payload !== 'object' ||
    !Number.isSafeInteger(tick) ||
    tick <= s.tick
  )
    return fail('invalid', 'Incomplete command.')
  // Immutable limits also apply to orders still pending in a paused save.
  if (type === 'reserve' && !preview(s, type, payload).ok)
    return fail('reserve', 'Keep between 0 and 20 plates.')
  if (
    type === 'cut' &&
    (!Array.isArray(payload.cells) ||
      !payload.cells.length ||
      payload.cells.length > 768 ||
      payload.cells.some((i) => !Number.isInteger(i) || i < 0 || i >= 768))
  )
    return fail('stroke', 'Choose up to 768 cells on the map.')
  if (s.commands.length >= 256) return fail('limit', 'Resume to apply pending orders.')
  const cmd = { tick, seq: ++s.seq, type, payload: JSON.parse(JSON.stringify(payload)) }
  let pos = s.commands.length
  while (pos && s.commands[pos - 1].tick > tick) --pos
  s.commands.splice(pos, 0, cmd)
  return ok
}

function execute(s, { type, payload }) {
  const check = preview(s, type, payload)
  if (check.reason) emit(s, 'reject', { code: check.code, reason: check.reason })
  if (!check.ok) return
  const { id, mode, cell, value } = payload
  switch (type) {
    case 'cut':
      s.cuts.push(...check.cells)
      break
    case 'cancel':
      s.cuts.length = s.cutWork = 0
      s.power.cutter = false
      break
    case 'assign':
      assign(s, truckBy(s, id), mode)
      break
    case 'buy':
      s.stock -= price(id)
      s.trucks.push(hauler(id))
      s.trucks.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      s.stats.crew = Math.max(s.stats.crew, s.trucks.length)
      break
    case 'scrap':
      s.stock += price(id)
      s.trucks = s.trucks.filter((t) => t.id !== id)
      break
    case 'build':
      s.stock -= 6
      s.generators.push({ id: 'G' + s.nextId++, cell, on: true })
      s.roads[cell] = 0
      ++s.revision
      break
    case 'remove':
      s.stock += 6
      s.generators = s.generators.filter((g) => g.cell !== cell)
      s.roads[cell] = 1
      ++s.revision
      break
    case 'switch': {
      const gen = s.generators.find((g) => g.id === id)
      if (gen) gen.on = value
      else s.enabled[id] = value
      break
    }
    case 'quiet':
      s.seams[id].quiet = value
      break
    case 'standby':
    case 'reserve':
    case 'surplus':
      s[type] = value
      break
    case 'ship':
      ship(s, Math.min(s.stock, 60 - s.shipped))
      break
    case 'continue':
      s.free = true
      break
  }
}

function advanceCut(s) {
  if (s.cuts.length && s.power.cutter && ++s.cutWork === 30) {
    const cell = s.cuts.shift()
    s.cutWork = 0
    s.roads[cell] = 1
    ++s.revision
    emit(s, 'cut', { cell })
  }
}

const sleeping = (s) => s.standby && s.shipped === 60 && !s.free

function power(s) {
  const p = s.power
  const sleep = sleeping(s)
  p.supply = 60
  for (const g of s.generators) if (g.on) p.supply += 24
  p.demand = 12
  let free = p.supply - p.demand
  function request(on, amount) {
    if (!on) return false
    p.demand += amount
    if (amount > free) return false
    free -= amount
    return true
  }
  p.depot = request(s.enabled.depot && (!sleep || s.trucks.some((t) => t.phase !== 'idle')), 6)
  p.belt = request(s.enabled.belt && (!sleep || s.beltPlate || (s.output && s.stock < 40)), 4)
  for (const t of s.trucks) if (t.cargo) t.powered = request(true, 6)
  p.crusher = request(s.enabled.crusher && (!sleep || s.crusherOre || (s.raw >= 2 && s.output < 4)), 18)
  p.cutter = request(s.enabled.cutter && s.cuts.length, 8)
  for (const t of s.trucks)
    if (!t.cargo) t.powered = request(t.phase !== 'idle' || (!sleep && t.mode !== 'park'), 6)
  p.spare = p.supply - p.demand
}

function follow(t, path, phase) {
  t.path = path.slice()
  t.phase = phase
  t.progress = t.timer = t.queue = 0
  t.next = path[1] ?? t.cell
  if (t.next !== t.cell) t.heading = t.next - t.cell
}

function idle(t) {
  if (t.pending) t.mode = t.pending
  t.pending = t.target = ''
  follow(t, [PAD], 'idle')
}

function assign(s, t, mode) {
  if (t.cargo) {
    t.pending = mode === t.mode ? '' : mode
    return
  }
  // Switching to Auto, or pinning the current Auto destination, should not
  // send a truck home empty when it already has ore booked at that seam.
  if (t.reserved && mode !== 'auto' && mode !== t.target) {
    s.seams[t.target].reserved -= t.reserved
    t.reserved = 0
    t.target = ''
    // Reverse on the current edge without teleporting to the previous road.
    const progress = t.progress
    const path = route(s, t.cell, PAD)
    if (progress) {
      t.cell = t.next
      follow(t, [t.cell, ...path], 'back')
      t.progress = 5 - progress
    } else if (t.cell === PAD) idle(t)
    else follow(t, path, 'back')
  }
  t.mode = mode
}

function advanceTruck(s, t) {
  if (!t.powered) return
  if (t.phase === 'idle') {
    const trip = dispatch(s, t.mode)
    if (!trip) return
    if (t.id !== 'H01') s.stats.usedOptional = true
    const seam = s.seams[trip.id]
    t.reserved = Math.min(4, seam.ore - seam.reserved)
    seam.reserved += t.reserved
    t.start = s.tick
    t.target = trip.id
    t.pad = trip.pad
    follow(t, trip.out, 'out')
  } else if (t.phase === 'out' || t.phase === 'back') {
    // Re-evaluate at a tile boundary. A bypass completed while a load is in
    // flight can save that crossing, without reversing an unfinished edge.
    if (t.cargo && !t.progress) {
      const path = home(s, t.cell, s.seams[t.target])
      if (path[1] !== t.next) follow(t, path, 'back')
    }
    if (++t.progress < 5) return
    t.progress = 0
    t.path.shift()
    if (t.cargo && !s.map.shelf.includes(t.cell) && s.map.shelf.includes(t.next)) {
      s.disturbance = Math.min(100, s.disturbance + CROSSING)
      s.peak = Math.max(s.peak, s.disturbance)
      ++s.crossings
      emit(s, 'cross', { id: t.id, cell: t.next })
    }
    t.cell = t.next
    if (t.path.length > 1) {
      t.next = t.path[1]
      t.heading = t.next - t.cell
    } else if (t.reserved || t.cargo) {
      t.phase = t.cargo ? 'unloadQueue' : 'loadQueue'
      t.arrived = s.tick
    } else idle(t)
  } else if (t.phase === 'load' && ++t.timer === 30) {
    const seam = s.seams[t.target]
    seam.reserved -= t.reserved
    seam.ore -= t.reserved
    t.cargo = t.reserved
    t.reserved = 0
    emit(s, 'load', { id: t.id, amount: t.cargo })
    follow(t, home(s, t.cell, seam), 'back')
  } else if (t.phase === 'unload' && s.power.depot && ++t.timer === 20) {
    s.raw += t.cargo
    s.stats.moved += t.cargo
    emit(s, 'unload', { id: t.id, amount: t.cargo })
    t.cargo = 0
    t.lastCycle = s.tick - t.start
    idle(t)
  }
}

function fleet(s) {
  const slot = s.tick % 600
  s.stats.wait -= s.delays[slot]
  s.delays[slot] = 0
  for (const t of s.trucks) {
    if (t.phase === 'idle') ++t.stats.idle
    else if (t.powered && (t.phase === 'out' || t.phase === 'back')) ++t.stats.moving
    else if (t.powered && (t.phase === 'load' || (t.phase === 'unload' && s.power.depot)))
      ++t.stats.servicing
    else {
      ++t.stats.queued
      ++s.stats.queued
      ++s.stats.wait
      ++s.delays[slot]
    }
    advanceTruck(s, t)
  }
  // Arrivals become eligible only after every truck has moved this tick.
  // Order by arrival time before granting service so a later truck with
  // a lower ID doesn't gain (or render) a spurious extra queue position.
  const waiting = []
  for (const t of s.trucks) {
    if (t.phase === 'loadQueue' || t.phase === 'unloadQueue') waiting.push(t)
  }
  if (waiting.length > 1)
    waiting.sort((a, b) => a.arrived - b.arrived || (a.id < b.id ? -1 : a.id === b.id ? 0 : 1))
  for (const t of waiting) {
    const load = t.phase === 'loadQueue'
    const service = load ? 'load' : 'unload'
    t.queue = 1
    for (const other of s.trucks)
      if (
        other.cell === t.cell &&
        other.phase === t.phase &&
        (other.arrived < t.arrived || (other.arrived === t.arrived && other.id < t.id))
      )
        ++t.queue
    if (
      t.queue === 1 &&
      t.powered &&
      (load || (s.power.depot && s.raw + t.cargo <= 24)) &&
      !s.trucks.some((other) => other.cell === t.cell && other.phase === service)
    ) {
      t.phase = service
      t.queue = 0
    }
  }
}

function shelf(s) {
  if (!s.resonance && s.disturbance >= 60) {
    s.resonance = true
    emit(s, 'resonate')
  }
  if (s.tick % 20 === 0 && s.disturbance > 0) --s.disturbance
  if (s.resonance && s.disturbance <= 30) {
    s.resonance = false
    emit(s, 'calm')
  }
  if (s.resonance) ++s.resonanceTicks
}

function ship(s, amount) {
  s.shipped += amount
  s.stock -= amount
  s.shipWork = 0
  if (!s.stats.firstShip) s.stats.firstShip = s.tick
  emit(s, 'ship', { amount })
}

function line(s) {
  if (s.power.crusher) {
    if (s.crusherOre) {
      if (s.resonance) ++s.slowTicks
      s.crusherWork += s.resonance ? 1 : 2
      if (s.crusherWork >= 120) {
        s.crusherWork = s.crusherOre = 0
        ++s.output
        ++s.produced
        s.plates.push(s.tick)
        if (!s.stats.firstPlate) s.stats.firstPlate = s.tick
        emit(s, 'plate')
        if (s.produced === 8) emit(s, 'reveal')
      }
    }
    if (!s.crusherOre && s.raw >= 2 && s.output < 4) {
      s.raw -= 2
      s.crusherOre = 2
    }
  }
  if (s.power.belt) {
    if (s.beltPlate && ++s.beltWork === 20) {
      s.beltWork = s.beltPlate = 0
      ++s.stock
      emit(s, 'stock')
    }
    if (!s.beltPlate && s.stock < 40 && s.output) {
      --s.output
      s.beltPlate = 1
    }
  }
  if (s.surplus && s.stock > s.reserve && s.shipped < 60) {
    if (++s.shipWork === 10) ship(s, 1)
  } else s.shipWork = 0
  if (s.plates.length && s.plates[0] <= s.tick - 600) s.plates.shift()
  s.stats.rpm = s.plates.length
}

function objective(s) {
  if (s.won) return
  s.hold = s.shipped >= 60 && s.power.spare >= 20 ? s.hold + 1 : 0
  if (s.hold !== 150) return
  s.won = true
  const { moved, queued } = s.stats
  const { tick, peak, crossings, slowTicks } = s
  const badges = []
  if (!crossings) badges.push('Silent Shift')
  if (tick <= 5400) badges.push('Fast Lift')
  if (!s.stats.usedOptional) badges.push('Lean Crew')
  s.result = { tick, moved, queued, peak, crossings, slowTicks, ppm: (s.produced * 600) / tick, badges }
  emit(s, 'win')
}

// One deterministic 100 ms tick. Start-of-cycle transfers set timers to zero.
export function step(s) {
  ++s.tick
  while (s.commands.length && s.commands[0].tick <= s.tick) execute(s, s.commands.shift())
  advanceCut(s)
  power(s)
  fleet(s)
  shelf(s)
  line(s)
  objective(s)
}

// Only the fractional clock belongs to the renderer. Pause and opening menus
// can happen inside onTick (for example, at victory).
export function advanceFrame(u, dt, onTick) {
  if (u.menu || u.paused) return
  u.dt += dt * u.speed
  let count = 0
  while (u.dt >= 0.1 - 1e-9 && count++ < 8 && !u.menu && !u.paused) {
    u.dt = Math.max(0, u.dt - 0.1)
    step(u.s)
    if (onTick) onTick(u.s)
  }
}

export function obstruction(s, name) {
  if (!['belt', 'crusher', 'depot', 'cutter'].includes(name)) return ''
  if (name === 'cutter' && !s.cuts.length) return ''
  if (!s.power[name])
    return s.enabled[name]
      ? sleeping(s)
        ? 'On standby.'
        : 'Waiting for power.'
      : 'Switch on the ' + name + '.'
  if (name === 'belt' && s.stock === 40) return 'Warehouse full. Ship plates.'
  if (name === 'crusher' && s.output === 4) return obstruction(s, 'belt') || 'Waiting for the belt.'
  if (name === 'depot' && s.raw > 20) return obstruction(s, 'crusher') || 'Waiting for hopper space.'
  return ''
}

export function info(s, id) {
  const t = truckBy(s, id)
  if (!t) return { reason: 'Truck not owned.', eta: 0, route: [] }
  let reason = '',
    eta = 0,
    path = []
  if (t.phase === 'idle') {
    const trip = dispatch(s, t.mode)
    if (trip) {
      path = trip.out.concat(trip.back.slice(1))
      eta = trip.eta
    } else if (t.mode === 'park') reason = 'Parked'
    else {
      const seams = t.mode === 'auto' ? [s.seams.A, s.seams.B] : [s.seams[t.mode]]
      if (seams.every((a) => !a.ore))
        reason = t.mode === 'auto' ? 'Both seams depleted.' : 'Iron ' + t.mode + ' depleted.'
      else if (seams.every((a) => a.ore === a.reserved)) reason = 'Final loads reserved.'
      else reason = 'Cut a road beside the ore.'
    }
  } else {
    path = t.path.slice()
    eta = (path.length - 1) * 5 - t.progress
    if (t.reserved) {
      const back = home(s, t.pad, s.seams[t.target])
      path.push(...back.slice(1))
      eta += (back.length - 1) * 5 + 30
    }
    if (t.cargo || t.reserved) eta += 20 - t.timer
    if (t.phase === 'loadQueue' || t.phase === 'unloadQueue') {
      const load = t.phase === 'loadQueue'
      const service = s.trucks.find(
        (other) => other.cell === t.cell && other.phase === (load ? 'load' : 'unload')
      )
      eta += (load ? 30 : 20) * (t.queue - 1 + Number(!!service)) - (service ? service.timer : 0)
      reason = load
        ? 'Waiting for loading pad.'
        : obstruction(s, 'depot') || 'Waiting for unloading pad.'
    }
    if (t.phase === 'unload' && !s.power.depot) reason = obstruction(s, 'depot')
  }
  if (!t.powered && t.mode !== 'park')
    reason = sleeping(s) && t.phase === 'idle' ? 'On standby.' : 'Waiting for grid power.'
  return { reason, eta, route: path }
}
