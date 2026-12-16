import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  create,
  queue,
  preview,
  route,
  quietReady,
  info,
  obstruction,
  step,
  CROSSING,
} from '../src/sim.js'
import { cell, PAD, START } from '../src/scenario.js'

function conserved(s) {
  const { A, B } = s.seams
  const cargo = s.trucks.reduce((n, t) => n + t.cargo, 0)
  assert.equal(328 - A.ore - B.ore, cargo + s.raw + s.crusherOre + 2 * s.produced)
  const spent =
    s.generators.length * 6 +
    s.trucks.reduce((n, t) => n + (t.id === 'H02' ? 4 : t.id === 'H03' ? 8 : 0), 0)
  assert.equal(s.produced, spent + s.stock + s.beltPlate + s.output + s.shipped)
  for (const [id, seam] of Object.entries(s.seams)) {
    assert.equal(
      seam.reserved,
      s.trucks.reduce((n, t) => n + (t.target === id ? t.reserved : 0), 0)
    )
    assert.ok(seam.ore >= seam.reserved && seam.reserved >= 0)
  }
  assert.ok(s.stock >= 0 && s.stock + s.beltPlate <= 40)
  assert.ok(s.output >= 0 && s.output + s.crusherOre / 2 <= 4)
  assert.ok(s.raw >= 0 && s.raw <= 24)
  assert.ok(s.shipped >= 0 && s.shipped <= 60)
}

function run(s, ticks = 1, until = () => false) {
  while (ticks-- && !until(s)) {
    step(s)
    conserved(s)
  }
}

const assign = (s, mode, id = 'H01') => queue(s, 'assign', { id, mode })
const dig = (s, cells) => queue(s, 'cut', { cells })

test('orders freeze payload, apply by tick and sequence and reject invalid values unchanged', () => {
  const s = create()
  const cells = START.slice()
  queue(s, 'cut', { cells }, 2)
  cells.pop()
  queue(s, 'reserve', { value: 4 })
  queue(s, 'reserve', { value: 7 })
  assert.equal(queue(s, 'reserve', { value: 21 }).code, 'reserve')
  assert.equal(queue(s, 'cut', { cells: Array(769).fill(395) }).code, 'stroke')
  queue(s, 'ship')
  queue(s, 'cut', { cells: [START[1]] })
  assert.equal(queue(s, 'assign', null).ok, false)
  assert.equal(queue(s, 'assign', {}, 0).ok, false)
  run(s)
  assert.equal(s.reserve, 7)
  assert.equal(s.cuts.length, 0)
  assert.deepEqual(
    s.events.map((e) => e.code),
    ['empty', 'gap']
  )
  run(s)
  assert.deepEqual(s.cuts, START)
})

test('Echo Basin yard and cardinal cuts, cancellation and cache invalidation', () => {
  const s = create()
  assert.equal(s.map.yard.length, 56)
  assert.equal(s.map.roads.length, 51)
  assert.equal(s.map.short.length, 11)
  assert.equal(s.map.quiet.length, 17)
  assert.deepEqual(route(s, PAD, cell(10, 11)), [PAD, cell(9, 11), cell(10, 11)])
  assert.deepEqual(route(s, PAD, START[1]), [])
  assert.equal(preview(s, 'cut', { cells: [START[1]] }).code, 'gap')
  assert.equal(preview(s, 'cut', { cells: [s.map.a] }).code, 'ore')
  assert.equal(preview(s, 'cut', { cells: [cell(31, 1)] }).code, 'edge')
  dig(s, [...START, ...START])
  run(s, 30)
  assert.equal(s.cutWork, 29)
  assert.deepEqual(s.cuts, START)
  run(s, 2)
  assert.deepEqual(s.cuts, [START[1]])
  queue(s, 'cancel')
  run(s, 31)
  assert.deepEqual(s.cuts, [])
  assert.equal(s.cutWork, 0)
  assert.equal(route(s, PAD, START[0]).length, 3)
  assert.deepEqual(route(s, PAD, START[1]), [])
})

test('H01 dispatch and exact service times, zero starting stock, release on cancel', () => {
  const s = create()
  dig(s, START)
  run(s, 61)
  assign(s, 'A')
  run(s, 3)
  assert.equal(s.seams.A.reserved, 4)
  assert.equal(s.seams.A.ore, 88)
  assert.equal(s.power.demand, 46)
  assign(s, 'park')
  run(s, 2)
  assert.equal(s.seams.A.reserved, 0)
  assert.equal(s.trucks[0].cell, PAD)
  assign(s, 'A')
  run(s, 16)
  assert.equal(s.trucks[0].phase, 'load')
  assign(s, 'auto')
  run(s, 30)
  assert.equal(s.trucks[0].cargo, 4)
  assert.equal(s.seams.A.ore, 84)
  assign(s, 'park')
  run(s, 35)
  assert.equal(s.trucks[0].lastCycle, 80)
  assert.equal(s.trucks[0].mode, 'park')
  assert.equal(s.raw + s.crusherOre, 4)
  assert.equal(s.crusherWork, 0)
  run(s, 60)
  assert.equal(s.beltPlate, 1)
  assert.equal(s.beltWork, 0)
  run(s, 20)
  assert.equal(s.stock, 1)
})

test('Complete the fixed map with one truck, no grants or shortcuts', (t) => {
  const s = create()
  dig(s, START)
  run(s, 61)
  assign(s, 'A')
  run(s, 1000, (s) => s.produced === 8)
  assert.equal(s.produced, 8)
  dig(s, s.map.quiet)
  assign(s, 'auto')
  run(s, 9000, (s) => s.shipped === 60)
  assert.equal(s.shipped, 60)
  assert.equal(s.stock, 8)
  assert.equal(s.seams.A.ore, 0)
  assert.ok(s.seams.B.ore < 240)
  assert.equal(s.hold, 0)
  assign(s, 'park')
  run(s, 600, (s) => s.won)
  assert.ok(s.won)
  assert.equal(s.power.spare, 20)
  assert.equal(s.hold, 150)
  assert.equal(s.events.filter((e) => e.type === 'win').length, 1)
  t.diagnostic(
    JSON.stringify({ firstPlate: s.stats.firstPlate, firstShip: s.stats.firstShip, ...s.result })
  )
})

function production(s, path, count = 1) {
  dig(s, START)
  queue(s, 'assign', { id: 'H01', mode: 'auto' }, 62)
  queue(s, 'cut', { cells: s.map[path] }, 570)
  if (count >= 2) {
    queue(s, 'buy', { id: 'H02' }, 430)
    queue(s, 'assign', { id: 'H02', mode: 'auto' }, 431)
    queue(s, 'build', { cell: cell(4, 10) }, 800)
  }
  if (count === 3) {
    queue(s, 'buy', { id: 'H03' }, 1300)
    queue(s, 'assign', { id: 'H03', mode: 'auto' }, 1301)
  }
  queue(s, 'standby', { value: true }, 1500)
  return s
}

test('Route comparison. Only the second stroke changes within each pair', (t) => {
  for (const count of [1, 2, 3]) {
    const results = []
    for (const path of ['short', 'quiet']) {
      const s = production(create(), path, count)
      run(s, 10000, (s) => s.won)
      assert.ok(s.won)
      assert.equal(
        s.events.some((e) => e.type === 'reject'),
        false
      )
      assert.equal(s.crossings, s.events.filter((e) => e.type === 'cross').length)
      assert.equal(s.trucks.length, count)
      assert.equal(
        s.trucks.reduce((v, truck) => v + truck.stats.queued, 0),
        s.stats.queued
      )
      for (const truck of s.trucks) {
        const birth = { H01: 1, H02: 430, H03: 1300 }[truck.id]
        assert.equal(
          Object.values(truck.stats).reduce((x, y) => x + y, 0),
          s.tick - birth + 1
        )
      }
      results.push(s.result)
      t.diagnostic(JSON.stringify({ count, path, firstShip: s.stats.firstShip, ...s.result }))
    }
    const [direct, bypass] = results
    assert.ok(direct.peak >= 60)
    assert.ok(direct.slowTicks > 0)
    assert.equal(bypass.peak, 0)
    assert.equal(bypass.slowTicks, 0)
    assert.equal(direct.tick < bypass.tick, count === 1)
  }
})

test('Exactly 156 ore funds 60 shipments, H02, one generator and 8 reserved plates', () => {
  const s = production(create(), 'quiet', 2)
  run(s, 8000, (s) => s.stats.moved + s.trucks.reduce((n, t) => n + t.cargo, 0) === 156)
  assert.equal(s.stats.moved + s.trucks.reduce((n, t) => n + t.cargo, 0), 156)
  for (const t of s.trucks) assign(s, 'park', t.id)
  run(s, 1500, (s) => s.won)
  assert.ok(s.won)
  assert.equal(s.stats.moved, 156)
  assert.equal(s.produced, 78)
  assert.equal(s.stock, 8)
  assert.equal(s.shipped, 60)
  assert.equal(s.trucks.length, 2)
  assert.equal(s.generators.length, 1)
  assert.equal(s.raw + s.crusherOre, 0)
})

test('A five-ore tail is reserved atomically, serviced FIFO and loaded exactly once', () => {
  const s = create()
  // An odd remainder cannot arise naturally with full four-ore loads on A.
  // This isolated boundary fixture preserves ore and plate accounting.
  Object.assign(s, { raw: 1, produced: 41, shipped: 33, stock: 8 })
  s.seams.A.ore = 5
  dig(s, START)
  run(s, 61)
  queue(s, 'buy', { id: 'H02' })
  assign(s, 'A', 'H02')
  assign(s, 'A')
  run(s)
  assert.equal(s.seams.A.ore, 5)
  assert.deepEqual(
    s.trucks.map((t) => t.reserved),
    [4, 1]
  )
  run(s, 15)
  assert.deepEqual(
    s.trucks.map((t) => t.phase),
    ['load', 'loadQueue']
  )
  assert.equal(info(s, 'H02').eta - info(s, 'H01').eta, 30)
  run(s, 200)
  assert.equal(s.seams.A.ore, 0)
  assert.equal(s.stats.moved, 5)
  assert.deepEqual(
    s.events.filter((e) => e.type === 'load').map((e) => [e.id, e.amount]),
    [
      ['H01', 4],
      ['H02', 1],
    ]
  )
  assert.match(info(s, 'H01').reason, /depleted/)
})

test('Power priority, preserving paused work and full refunds without duplication', () => {
  const s = create()
  queue(s, 'surplus', { value: false })
  dig(s, START)
  assign(s, 'A')
  run(s, 1250)
  assert.ok(s.stock >= 18)
  assert.equal(s.power.demand, 46)
  const cell = 324
  assert.equal(preview(s, 'build', { cell: PAD }).code, 'pad')
  assert.equal(preview(s, 'build', { cell: START[0] }).ok, false)
  assert.equal(preview(s, 'remove', { cell: 391 }).code, 'locked')
  queue(s, 'build', { cell })
  run(s)
  assert.equal(s.power.spare, 38)
  const gen = s.generators[0]
  queue(s, 'switch', { id: gen.id, value: false })
  queue(s, 'buy', { id: 'H03' })
  queue(s, 'buy', { id: 'H02' })
  run(s)
  assert.deepEqual(
    s.trucks.map((t) => t.id),
    ['H01', 'H02', 'H03']
  )
  assert.equal(s.power.spare, 14)
  dig(s, s.map.quiet)
  assign(s, 'auto', 'H02')
  assign(s, 'auto', 'H03')
  run(s)
  assert.equal(s.power.demand, 66)
  assert.equal(s.power.spare, -6)
  assert.equal(s.power.cutter, true)
  assert.deepEqual(
    s.trucks.map((t) => t.powered),
    [true, true, false]
  )
  queue(s, 'switch', { id: 'crusher', value: false })
  const work = s.crusherWork,
    ore = s.crusherOre
  assert.equal(ore, 2)
  run(s, 100)
  assert.equal(s.crusherWork, work)
  assert.equal(s.crusherOre, ore)
  queue(s, 'switch', { id: 'crusher', value: true })
  queue(s, 'switch', { id: gen.id, value: true })
  for (const t of s.trucks) assign(s, 'park', t.id)
  run(s, 600)
  assert.equal(
    s.trucks.every((t) => t.phase === 'idle'),
    true
  )
  assert.equal(preview(s, 'build', { cell: START[0] }).code, 'blocked')
  const balance = s.stock
  for (let n = 0; n < 2; ++n) {
    queue(s, 'remove', { cell })
    queue(s, 'scrap', { id: 'H02' })
    queue(s, 'scrap', { id: 'H03' })
  }
  run(s)
  assert.equal(s.stock, balance + 18)
  assert.equal(s.events.filter((e) => e.type === 'reject').length, 3)
  assert.equal(s.roads[cell], 1)
})

test('Full warehouse propagates backpressure and recovers without material loss', () => {
  const s = create()
  queue(s, 'surplus', { value: false })
  dig(s, START.concat(s.map.quiet))
  assign(s, 'auto')
  run(s, 5000)
  assert.deepEqual([s.stock, s.beltPlate, s.output, s.raw], [40, 0, 4, 24])
  assert.equal(s.trucks[0].phase, 'unloadQueue')
  for (const id of ['belt', 'crusher', 'depot']) assert.match(obstruction(s, id), /Warehouse/)
  assert.match(info(s, 'H01').reason, /Warehouse/)
  assign(s, 'park')
  queue(s, 'surplus', { value: true })
  run(s, 300)
  assert.ok(s.shipped)
  assert.equal(s.trucks[0].phase, 'idle')
  assert.equal(s.trucks[0].mode, 'park')
  assign(s, 'auto')
  run(s)
  assert.equal(s.trucks[0].phase, 'out')
})

test('Loaded returns switch when the bypass opens. Disturbance cools at 30', () => {
  const s = production(create(), 'short', 2)
  queue(s, 'quiet', { id: 'B', value: true })
  run(s, 4500, (s) => s.resonance)
  assert.ok(s.resonance)
  assert.equal(quietReady(s, 'B'), false)
  assert.equal(s.peak, s.disturbance)
  const first = s.events.find((e) => e.type === 'cross')
  assert.equal(first.cell, cell(19, 11))
  assert.ok(s.crossings * CROSSING >= 60)
  dig(s, s.map.quiet)
  run(s, 600)
  assert.ok(quietReady(s, 'B'))
  const passages = s.crossings
  run(s, 1800, (s) => !s.resonance)
  assert.equal(s.disturbance, 30)
  assert.equal(s.resonance, false)
  assert.equal(s.crossings, passages)
  assert.equal(s.events.filter((e) => e.type === 'calm').length, 1)
})

test('A loaded H03 outranks the cutter and both empty trucks on a constrained grid', () => {
  const s = production(create(), 'quiet', 3)
  run(s, 1301)
  for (const t of s.trucks) assign(s, 'park', t.id)
  run(s, 600)
  assert.ok(s.trucks.every((t) => t.phase === 'idle'))
  assign(s, 'B', 'H03')
  run(s, 300, (s) => s.trucks[2].cargo > 0)
  assert.equal(s.trucks[2].cargo, 4)
  queue(s, 'switch', { id: s.generators[0].id, value: false })
  dig(s, [cell(11, 14)])
  assign(s, 'auto', 'H01')
  assign(s, 'auto', 'H02')
  run(s)
  assert.equal(s.power.spare, -6)
  assert.equal(s.power.cutter, true)
  assert.deepEqual(
    s.trucks.map((t) => t.powered),
    [true, false, true]
  )
})
