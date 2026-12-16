import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Object3D, Scene } from 'three'
import { art } from '../tools/art.mjs'
import { terrain } from '../src/terrain.js'
import { effects } from '../src/effects.js'
import { machinery } from '../src/machinery.js'
import { create, queue, step } from '../src/sim.js'
import { START } from '../src/scenario.js'

const view = () => ({ sel: -1, turn: 0, plan: [], tool: 'inspect', tab: '', route: [] })

// Count submitted instances and triangles, independent of driver culling,
// browser refresh caps and the device's final pixel resolution.
function terrainCost(scene) {
  let batches = 0,
    triangles = 0,
    instances = 0
  scene.traverseVisible((m) => {
    if (!m.isInstancedMesh) return
    batches++
    const count = m.geometry.index?.count ?? m.geometry.attributes.position.count
    triangles += (count / 3) * m.count
    instances += m.count
  })
  return { batches, triangles, instances }
}

test('compact and manual low detail share lightweight terrain without changing picking or save data', (t) => {
  const scene = new Scene()
  const land = terrain({ scene }),
    s = create(),
    u = view()
  const snapshot = JSON.stringify(s)
  land.draw(s, u)
  const full = terrainCost(scene),
    heights = land.heights.slice()
  u.compact = true
  land.draw(s, u)
  const compact = terrainCost(scene)
  t.diagnostic(JSON.stringify({ full, compact }))
  assert.ok(compact.triangles < full.triangles * 0.3)
  assert.ok(compact.batches < full.batches / 2)
  assert.deepEqual(land.heights, heights)
  assert.equal(JSON.stringify(s), snapshot)
  for (const m of scene.children) {
    assert.ok(m.visible && m.count > 0)
    if (m.geometry.isPlaneGeometry || m.geometry.type === 'PlaneGeometry')
      assert.ok(m.geometry.attributes.normal.getY(0) > 0.99)
  }
  u.compact = false
  land.draw(s, u)
  assert.deepEqual(terrainCost(scene), full)
  s.settings.low = true
  land.draw(s, u)
  assert.deepEqual(terrainCost(scene), compact)
  assert.equal(s.settings.low, true)
})

test('incremental excavation across strip boundaries agrees with a fresh compact draw', () => {
  const scene = new Scene(),
    land = terrain({ scene }),
    s = create()
  const u = { ...view(), compact: true }
  land.draw(s, u)
  const unchanged = scene.children.find((m) => m.count === 192)
  const version = unchanged.instanceMatrix.version
  queue(s, 'cut', { cells: [...START, ...s.map.short] })
  for (let i = 0; i < 420; i++) {
    const before = s.revision
    step(s)
    if (before === s.revision) continue
    land.draw(s, u)
    if (s.revision === 1) assert.equal(unchanged.instanceMatrix.version, version)
    const freshScene = new Scene(),
      fresh = terrain({ scene: freshScene })
    fresh.draw(s, u)
    assert.deepEqual(land.heights, fresh.heights)
    assert.deepEqual(terrainCost(scene), terrainCost(freshScene))
  }
  assert.ok(s.roads[s.map.b - 1])
})

test('compact rigs keep visible cargo, the cave response and dawn, then restore full effects', () => {
  const scene = new Scene()
  const objects = new Map()
  for (const { id, position } of art().nodes) {
    const part = new Object3D()
    part.position.set(...position)
    scene.add(part)
    objects.set(id, part)
  }
  scene.userData.softnOcclusion = 1.6
  scene.userData.softnBloom = 0.32
  const game = { scene, objects, sun: { castShadow: true } }
  const bind = machinery(game),
    fx = effects(game),
    s = create()
  const u = { ...view(), s, time: 0, compact: true, dawn: 0 }
  bind(s, 0, 0, 0, true)
  fx.draw(u)
  assert.equal(game.sun.castShadow, false)
  assert.equal(scene.userData.softnOcclusion, 0)
  assert.equal(scene.userData.softnBloom, 0.32)
  assert.equal(objects.get('H02').parent, null)
  queue(s, 'cut', { cells: START })
  queue(s, 'assign', { id: 'H01', mode: 'A' }, 62)
  let moved = false
  while (s.tick < 115) {
    step(s)
    bind(s, 0.5, s.tick / 10, 0, true)
    if (s.tick === 10) assert.equal(objects.get('cutter').parent, scene)
    if (s.trucks[0].cargo) moved ||= objects.get('H01L').visible
  }
  assert.ok(moved)
  fx.event({ type: 'cross', cell: s.map.shelf[0] }, u)
  u.time = 0.74
  fx.draw(u)
  assert.ok(scene.children.some((m) => m.visible && m.geometry?.type === 'RingGeometry'))
  u.dawn = 1
  bind(s, 0, u.time, u.dawn, true)
  fx.draw(u)
  assert.ok(objects.get('platform').position.y > 4)
  assert.ok(scene.children.some((m) => m.visible && m.geometry?.type === 'CylinderGeometry'))
  u.compact = false
  bind(s, 0, u.time, 0, false)
  fx.draw(u)
  assert.equal(objects.get('H02').parent, scene)
  assert.equal(
    game.sun.castShadow,
    false,
    'keep the mobile shadow budget through GPU reconfiguration',
  )
  assert.equal(scene.userData.softnOcclusion, 1.6)
  assert.equal(s.settings.low, false)
})
