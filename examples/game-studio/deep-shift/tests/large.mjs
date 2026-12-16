// Build the profile fixture through the same queue the player uses. No
// resources, roads, assignments or timers are granted by the test harness.
import assert from 'node:assert/strict'
import { create, queue, restore, step } from '../src/sim.js'
import { MACHINES, interior } from '../src/scenario.js'
import { NESW } from '../src/routes.js'
import { validate } from '../backend/validate.js'

export function large() {
  const s = create()
  const seen = new Set([...s.map.roads, ...Object.values(MACHINES), s.map.a, s.map.b])
  const front = s.map.roads.slice()
  for (let n = 0; n < front.length; ++n)
    for (const d of NESW) {
      const i = front[n] + d
      if (interior(i) && !seen.has(i)) {
        seen.add(i)
        front.push(i)
      }
    }
  const cells = front.slice(s.map.roads.length)
  assert.equal(cells.length, 602)
  queue(s, 'cut', { cells })
  queue(s, 'surplus', { value: false })
  const assign = (id, mode, tick) => queue(s, 'assign', { id, mode }, tick)
  assign('H01', 'A', 2 + 30 * cells.length)
  while (s.stock < 12 && s.tick < 20000) step(s)
  assert.ok(s.stock >= 12)
  assign('H01', 'park')
  do {
    step(s)
  } while ((s.trucks[0].phase !== 'idle' || s.raw || s.crusherOre) && s.tick < 22000)
  queue(s, 'buy', { id: 'H02' })
  queue(s, 'buy', { id: 'H03' })
  queue(s, 'surplus', { value: true })
  assign('H01', 'B')
  assign('H02', 'B', s.tick + 36)
  assign('H03', 'B', s.tick + 71)
  for (let i = 0; i < 91; ++i) step(s)
  assert.equal(s.roads.filter(Boolean).length, 653)
  assert.equal(s.trucks.length, 3)
  assert.ok(s.trucks.every((t) => t.powered && t.target === 'B' && t.phase !== 'idle'))
  assert.equal(s.commands.length, 0)
  assert.equal(
    s.events.some((e) => e.type === 'reject'),
    false
  )
  validate(s)
  return restore(s)
}
