import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Game, createProject, makeNode, validateProject } from '@softn/game'
import { art } from '../tools/art.mjs'
import { machinery } from '../src/machinery.js'
import { cell, START } from '../src/scenario.js'
import { create, queue, step } from '../src/sim.js'

// Preserve the SDK's restart path and authored pivots without starting
// Chromium for the glTF loader. Exported textures and materials are covered
// by the separate browser playthrough.
const project = validateProject({ ...createProject(), ...art() })
function fixture(t) {
  const nodes = project.nodes.map(({ id, position }) => makeNode('box', id, { position }))
  const game = new Game({ ...createProject(), nodes, instancing: false, sharePrimitives: true })
  t.after(() => game.dispose())
  const bind = machinery(game)
  return { game, bind, get: (id) => game.objects.get(id) }
}

test('Studio restarts restore axle and tray pivots without duplicating children', (t) => {
  const { game, bind, get } = fixture(t)
  let expected
  for (let run = 0; run < 3; run++) {
    game.restart()
    const state = create()
    bind(state, 0, 0, 0)
    const cab = get('H01'),
      tray = get('H01T')
    expected ??= cab.children.length
    assert.equal(cab.children.length, expected)
    assert.equal(tray.parent, cab)
    assert.equal(get('H01L').parent, tray)
    assert.deepEqual(tray.position.toArray(), [-0.84, 0.5, 0])
    assert.deepEqual(get('H01F').position.toArray(), [0.55, 0.24, 0])
    assert.equal(get('H01L').visible, false)
    assert.equal(get('H02').visible, false)
    queue(state, 'cut', { cells: START })
    queue(state, 'assign', { id: 'H01', mode: 'A' }, 62)
    let tipped = false,
      loaded = false,
      shippedToStore = false
    while (state.tick < 240) {
      step(state)
      bind(state, 0, state.tick / 10, 0)
      if (state.trucks[0].phase === 'back') loaded ||= get('H01L').visible
      tipped ||= tray.rotation.z > 0.7
      shippedToStore ||= get('plate').visible && get('plate').position.x < -4
    }
    assert.ok(loaded && tipped && shippedToStore)
    assert.ok(get('H01R').rotation.z < 0)
  }
})

test('three-truck queues approach from the road, advance smoothly and lift at victory', (t) => {
  const { game, bind, get } = fixture(t)
  game.restart()
  const state = create()
  queue(state, 'cut', { cells: START })
  queue(state, 'assign', { id: 'H01', mode: 'auto' }, 62)
  queue(state, 'buy', { id: 'H02' }, 430)
  queue(state, 'assign', { id: 'H02', mode: 'auto' }, 431)
  queue(state, 'cut', { cells: state.map.short }, 570)
  queue(state, 'build', { cell: cell(4, 10) }, 800)
  queue(state, 'buy', { id: 'H03' }, 1300)
  queue(state, 'assign', { id: 'H03', mode: 'auto' }, 1301)
  queue(state, 'standby', { value: true }, 1500)
  const previous = new Map()
  let fullyQueued = false
  while (!state.won && state.tick < 11000) {
    step(state)
    bind(state, 0.5, state.tick / 10, Number(state.won))
    if (state.tick === 900) assert.ok(get('pilot1').visible)
    for (const truck of state.trucks) {
      const p = get(truck.id).position,
        old = previous.get(truck.id)
      const tile = cell(Math.round(p.x / 2) + 8, Math.round(p.z / 2) + 12)
      assert.ok(state.roads[tile], truck.id + ' off road at ' + state.tick)
      if (old)
        assert.ok(p.distanceTo(old) <= 0.651, truck.id + ' jumped into the queue at ' + state.tick)
      previous.set(truck.id, p.clone())
      if (truck.queue >= 2) fullyQueued = true
    }
  }
  assert.ok(fullyQueued)
  assert.ok(state.won)
  assert.ok(get('platform').position.y > 4)
})
