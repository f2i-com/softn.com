import assert from 'node:assert/strict'
import test from 'node:test'
import { create } from '../src/sim.js'
import { cutRisk, hint, reached } from '../src/hud.js'

test('Held stock can finish a shift even after every truck has parked', () => {
  const s = create()
  s.shipped = 52
  s.stock = 8
  assert.equal(hint(s)[1], 'lift')
  s.stock = 0
  s.seams.A.ore = s.seams.B.ore = 0
  s.generators.push({ cell: 300, id: 'G1', on: true })
  assert.equal(hint(s)[1], 'salvage')
  s.generators = []
  assert.match(hint(s)[0], /scrap/)
})

test('Custom loading faces at all four edges are valid for guidance', () => {
  for (const d of [-32, -1, 1, 32]) {
    const s = create()
    s.roads[s.map.b + d] = 1
    assert.equal(reached(s, 'B'), true)
    assert.deepEqual(hint(s), ['Assign H01 to Iron B.', 'dispatch'])
  }
})

test('Resuming a partially excavated shortcut reports the whole crossing', () => {
  const s = create()
  const tail = s.map.short.slice(-2)
  assert.equal(cutRisk(s, 'short', tail), '+15 per load')
  assert.equal(cutRisk(s, 'quiet', tail), 'Quiet')
  assert.equal(cutRisk(s, '', tail), 'No shelf in cut')
  assert.equal(cutRisk(s, '', s.map.short), 'Shelf in cut')
})
