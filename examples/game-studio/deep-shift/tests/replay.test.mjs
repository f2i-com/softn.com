import { test } from 'node:test'
import assert from 'node:assert/strict'
import { START, PAD, scenario } from '../src/scenario.js'
import { create, queue, step, advanceFrame, restore, route, quietReady } from '../src/sim.js'
import { validate } from '../backend/validate.js'
import { large } from './large.mjs'

function plan(path, seed = 0) {
  const s = create(seed)
  queue(s, 'cut', { cells: START })
  queue(s, 'assign', { id: 'H01', mode: 'auto' }, 62)
  queue(s, 'cut', { cells: s.map[path] }, 570)
  return s
}

function until(s, predicate) {
  for (let i = 0; i < 10000; ++i) {
    if (predicate(s)) return s
    step(s)
  }
  assert.fail('Timed out at tick ' + s.tick)
}

const clone = (s) => restore(JSON.parse(JSON.stringify(s)))

function compare(s) {
  const r = clone(s)
  validate(r)
  assert.deepEqual(r, s)
  assert.equal(r.events.length, 0)
  for (let n = 0; n < 600; n++) {
    r.events.length = s.events.length = 0
    step(s)
    step(r)
    assert.deepEqual(r.events, s.events, 'notification divergence at tick ' + s.tick)
    assert.deepEqual(r, s, 'save divergence at tick ' + s.tick)
  }
}

test('Mid-unload restarts with the same payload, timer and next 600 ticks', () => {
  const s = until(plan('quiet'), (s) => s.trucks[0].phase === 'unload' && s.trucks[0].timer === 10)
  queue(s, 'assign', { id: 'H01', mode: 'park' })
  queue(s, 'assign', { id: 'H01', mode: 'auto' }, s.tick + 40)
  compare(s)
})

test('An odd half-speed work unit, traffic and the next 600 ticks round-trip', () => {
  const s = until(
    plan('short'),
    (s) => s.resonance && s.crusherWork % 2 && s.trucks[0].phase === 'back' && s.trucks[0].progress > 0
  )
  queue(s, 'cut', { cells: s.map.quiet })
  queue(s, 'quiet', { id: 'B', value: true })
  compare(s)
})

test('Hysteresis enters at exactly 60 and clears at exactly 30', () => {
  const s = until(plan('short'), (s) => {
    const t = s.trucks[0]
    return t.cargo && t.progress === 4 && !s.map.shelf.includes(t.cell) && s.map.shelf.includes(t.next)
  })
  s.disturbance = 45
  step(s)
  assert.equal(s.disturbance, 60)
  assert.ok(s.resonance)
  queue(s, 'assign', { id: 'H01', mode: 'park' })
  until(s, (s) => s.disturbance === 31 && s.tick % 20 === 19)
  assert.ok(s.resonance)
  step(s)
  assert.equal(s.disturbance, 30)
  assert.equal(s.resonance, false)
})

test('149/150 reserve snapshot wins once. Demand on the final tick resets the run', () => {
  const s = until(plan('quiet'), (s) => s.shipped === 60)
  queue(s, 'assign', { id: 'H01', mode: 'park' })
  until(s, (s) => s.hold === 149)
  assert.equal(s.won, false)
  const broken = clone(s),
    complete = clone(s)
  compare(s)
  assert.equal(s.won, true)
  queue(broken, 'assign', { id: 'H01', mode: 'auto' })
  step(broken)
  assert.equal(broken.power.spare, 14)
  assert.equal(broken.hold, 0)
  assert.equal(broken.won, false)
  step(complete)
  assert.equal(complete.won, true)
  assert.ok(complete.result.badges.includes('Silent Shift'))
  assert.ok(complete.result.badges.includes('Lean Crew'))
  const result = structuredClone(complete.result)
  queue(complete, 'continue')
  queue(complete, 'assign', { id: 'H01', mode: 'auto' })
  for (let i = 0; i < 600; ++i) step(complete)
  assert.ok(complete.free)
  assert.equal(complete.shipped, 60)
  assert.deepEqual(complete.result, result)
  assert.equal(complete.events.filter((e) => e.type === 'win').length, 1)
})

test('Frame budget carries debt, stops at a menu and discards paused wall time', () => {
  const u = { s: create(), speed: 4, dt: 0 }
  advanceFrame(u, 0.25)
  assert.equal(u.s.tick, 8)
  advanceFrame(u, 0, () => {
    u.menu = 'win'
  })
  assert.equal(u.s.tick, 9)
  advanceFrame(u, 60)
  u.menu = ''
  u.paused = true
  advanceFrame(u, 60)
  u.paused = false
  advanceFrame(u, 0)
  assert.equal(u.s.tick, 10)
  assert.ok(u.dt < 1e-9)
})

function replay(fps, speed, seed) {
  const u = { s: plan('short', seed), speed, dt: 0 }
  queue(u.s, 'buy', { id: 'H02' }, 430)
  queue(u.s, 'assign', { id: 'H02', mode: 'auto' }, 431)
  queue(u.s, 'build', { cell: 324 }, 800)
  queue(u.s, 'quiet', { id: 'B', value: true }, 3010)
  queue(u.s, 'cut', { cells: u.s.map.quiet }, 3090)
  for (let i = 0; i < (360 * fps) / speed; ++i) advanceFrame(u, 1 / fps)
  assert.equal(u.s.tick, 3600)
  assert.equal(
    u.s.events.some((e) => e.type === 'reject'),
    false
  )
  return u.s
}

test('Playback at 30 and 60 fps, at 1×, 2× and 4× is identical at tick 3600', () => {
  for (const seed of [0, 17, 0xffffffff]) {
    const reference = replay(60, 1, seed)
    for (const fps of [30, 60])
      for (const speed of [1, 2, 4]) {
        const s = replay(fps, speed, seed)
        assert.deepEqual(s, reference)
        assert.deepEqual(s.events, reference.events)
      }
  }
})

// Repeatable order stress test. Exercise power cuts, mid-haul reassignment,
// refunds, blocked sites, old reservations and the actual XDB save schema.
test('40 long shifts preserve all materials across autosaves and disruptive orders', (t) => {
  let state = 1773
  function random(limit) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return Math.floor((state / 4294967296) * limit)
  }
  const pick = (items) => items[random(items.length)]
  const ids = ['H01', 'H02', 'H03']
  const types = [
    'assign',
    'assign',
    'assign',
    'build',
    'remove',
    'buy',
    'scrap',
    'quiet',
    'switch',
    'switch',
    'standby',
    'surplus',
    'ship',
    'reserve',
    'cut',
  ]
  let saves = 0
  for (let shift = 0; shift < 40; ++shift) {
    let s = create()
    queue(s, 'cut', { cells: [...START, ...s.map.quiet, ...s.map.short] })
    queue(s, 'assign', { id: 'H01', mode: 'auto' })
    queue(s, 'buy', { id: 'H02' }, 450)
    queue(s, 'assign', { id: 'H02', mode: 'auto' }, 451)
    queue(s, 'buy', { id: 'H03' }, 950)
    queue(s, 'assign', { id: 'H03', mode: 'auto' }, 951)
    for (let n = 0; n < 16000; ++n) {
      if (!random(55) && s.tick > 1000) {
        const type = pick(types)
        let payload
        switch (type) {
          case 'assign':
            payload = { id: pick(ids), mode: pick(['auto', 'park', 'A', 'B']) }
            break
          case 'buy':
          case 'scrap':
            payload = { id: pick(ids.slice(1)) }
            break
          case 'build':
            payload = { cell: pick(s.map.yard) }
            break
          case 'remove':
            payload = { cell: pick(s.generators)?.cell ?? 0 }
            break
          case 'quiet':
            payload = { id: pick(['A', 'B']), value: !!random(2) }
            break
          case 'switch':
            payload = {
              id: pick([...Object.keys(s.enabled), ...s.generators.map((g) => g.id)]),
              value: !!random(4),
            }
            break
          case 'standby':
          case 'surplus':
            payload = { value: !!random(3) }
            break
          case 'reserve':
            payload = { value: random(21) }
            break
          case 'cut':
            payload = { cells: [random(768)] }
            break
        }
        queue(s, type, payload)
      }
      step(s)
      if (s.tick % 300 === 0 || s.tick === 16000) {
        validate(s)
        s = restore(s)
        saves++
      }
      const cargo = s.trucks.reduce((n, truck) => n + truck.cargo, 0)
      const invested = s.trucks.reduce(
        (n, truck) => n + (truck.id === 'H01' ? 0 : truck.id === 'H02' ? 4 : 8),
        s.generators.length * 6
      )
      assert.equal(328 - s.seams.A.ore - s.seams.B.ore, cargo + s.raw + s.crusherOre + s.produced * 2)
      assert.equal(s.produced, s.stock + s.beltPlate + s.output + s.shipped + invested)
      for (const truck of s.trucks) {
        assert.equal(truck.cell, truck.path[0])
        assert.equal(truck.next, truck.path[1] ?? truck.cell)
        for (const cell of truck.path) assert.ok(s.roads[cell])
      }
    }
  }
  t.diagnostic('Checked ' + saves + ' snapshots and 640,000 ticks.')
})

test('100 seed challenges support complete runs through either route', (t) => {
  const yard = scenario()
  const deposits = new Set(),
    shelves = new Set()
  for (let seed = 1; seed <= 100; ++seed) {
    const map = scenario(seed)
    assert.equal(map.seed, seed)
    assert.deepEqual(map.yard, yard.yard)
    assert.equal(map.a, yard.a)
    deposits.add(map.b)
    shelves.add(String(map.shelf))
    for (const path of ['short', 'quiet']) {
      const s = plan(path, seed)
      assert.deepEqual(s.map, map)
      assert.ok(s.seams.A.ore + s.seams.B.ore >= 156)
      assert.ok(route(s, PAD, 324).length)
      queue(s, 'standby', { value: true })
      until(s, (s) => s.won)
      assert.equal(s.shipped, 60)
      assert.equal(s.seams.A.ore, 0)
      assert.equal(
        s.events.some((e) => e.type === 'reject'),
        false
      )
      assert.equal(quietReady(s, 'B'), path === 'quiet')
      assert.equal(s.crossings === 0, path === 'quiet')
      assert.ok(route(s, PAD, map.b - 1).length)
      validate(s)
    }
  }
  assert.ok(deposits.size > 1 && shelves.size > 1)
  t.diagnostic(deposits.size + ' B locations, ' + shelves.size + ' shelf outlines, 200 wins.')
})

test('A route over the shelf cannot count as quiet. Retry 16 times, then use Echo Basin', () => {
  const fixed = scenario()
  let attempts = 0
  const fallback = scenario(1, () => {
    ++attempts
    return { ...fixed, seed: 1, quiet: fixed.short }
  })
  assert.equal(attempts, 16)
  assert.deepEqual(fallback, fixed)
  const next = scenario(2, () => {
    ++attempts
    return attempts === 17 ? { ...fixed, seed: 2, short: [] } : scenario(2)
  })
  assert.equal(attempts, 18)
  assert.deepEqual(next, scenario(2))
})

test('Maximum mine fixture remains valid over the next minute of three-hauler traffic', () => {
  const s = large()
  const moved = s.stats.moved,
    crossings = s.crossings
  for (let i = 0; i < 600; ++i) step(s)
  assert.ok(s.stats.moved > moved)
  assert.ok(s.crossings > crossings)
  validate(s)
})
