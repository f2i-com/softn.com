import assert from 'node:assert/strict'
import { test } from 'node:test'
import { OrthographicCamera, Scene } from 'three'
import { camera, X, Z } from '../src/camera.js'
import { controls, stroke } from '../src/input.js'
import { layout } from '../src/layout.js'
import { START, MACHINES, PAD, cell } from '../src/scenario.js'
import { create } from '../src/sim.js'
import { terrain } from '../src/terrain.js'

// Mirror the CSS-pixel PointerEvents the container sends to the guest. Exercise
// the real input and camera closures, without a GPU or private game commands.
function surface() {
  const listeners = new Map()
  return {
    style: {},
    addEventListener(type, f) {
      if (!listeners.has(type)) listeners.set(type, [])
      listeners.get(type).push(f)
    },
    emit(type, data = {}) {
      for (const f of listeners.get(type) || []) f({ preventDefault() {}, ...data })
    },
  }
}

function setup(t, width = 360, height = 800) {
  const canvas = surface()
  const host = Object.assign(surface(), { innerWidth: width, innerHeight: height })
  globalThis.document = Object.assign(surface(), { getElementById: () => canvas })
  globalThis.window = host
  t.after(() => {
    delete globalThis.document
    delete globalThis.window
  })
  const view = camera({ camera: new OrthographicCamera() })
  view.focus(PAD, Math.max(16, (16 * height) / width))
  const u = { s: create(), tool: 'inspect', sel: -1, menu: '', plan: [], planName: '' }
  const calls = []
  const heights = new Float32Array(768)
  const objects = new Map([['H01', { position: { x: X(PAD), z: Z(PAD) } }]])
  const reset = controls(view, (...args) => calls.push(args), () => u, heights, objects)
  const point = (i, h = 0) => view.screen(X(i), Z(i), h)
  function pointer(kind, [clientX, clientY], pointerId = 1, pointerType = 'touch') {
    const target = kind === 'down' ? canvas : host
    target.emit('pointer' + kind, { clientX, clientY, pointerId, pointerType, button: 0 })
  }
  function tap(p, type = 'touch') {
    pointer('down', p, 1, type)
    pointer('up', p, 1, type)
  }
  return { host, canvas, u, view, calls, pointer, tap, point, reset, heights }
}

function samePoint(actual, expected) {
  assert.ok(Math.hypot(actual[0] - expected[0], actual[1] - expected[1]) < 1e-6)
}

test('Touch wobble stays a tap. Swipes with only a down and up still pan', t => {
  const { calls, point, pointer, view, tap } = setup(t)
  const i = cell(8, 13)
  const [x, y] = point(i)
  pointer('down', [x, y])
  pointer('move', [x + 5, y + 5])
  pointer('up', [x + 6, y + 4])
  assert.deepEqual(calls, [['select', i]])
  samePoint(point(i), [x, y])
  pointer('down', [x, y])
  pointer('up', [x + 40, y + 28])
  samePoint(point(i), [x + 40, y + 28])
  assert.equal(calls.length, 1)
  tap(point(PAD, 0.57))
  assert.deepEqual(calls.at(-1), ['select', PAD])
  tap(point(MACHINES.lift, 2.2))
  assert.deepEqual(calls.at(-1), ['select', MACHINES.lift])
  assert.equal(view.pick(NaN, 0), -1)
})

test('Custom taps extend, rewind and replace. A drag never confirms a cut', t => {
  const { u, point, pointer, tap, calls, heights } = setup(t)
  u.tool = 'dig'
  for (const i of START) {
    heights[i] = 0.5
    tap(point(i, 0.5))
  }
  assert.deepEqual(u.plan, START)
  tap(point(START[0], 0.5))
  assert.deepEqual(u.plan, [START[0]])
  tap(point(PAD))
  assert.deepEqual(u.plan, [PAD])
  u.planName = 'short'
  pointer('down', point(START[0], 0.5))
  pointer('up', point(START[1], 0.5))
  assert.deepEqual(u.plan, START)
  assert.equal(u.planName, '')
  assert.deepEqual(calls, [])
  assert.deepEqual(u.s.commands, [])
})

test('Sparse drag samples stay cardinal, even after crossing an old segment', () => {
  const path = [cell(12, 10)]
  for (const i of [cell(16, 10), cell(16, 11), cell(14, 11), cell(14, 9), cell(9, 13)]) {
    stroke(path, i)
    assert.equal(path.at(-1), i)
    assert.equal(new Set(path).size, path.length)
    for (let n = 1; n < path.length; n++)
      assert.ok([1, 32].includes(Math.abs(path[n] - path[n - 1])))
  }
})

test('A finger sliding over the inspector cannot extend a cut behind the panel', t => {
  const { u, pointer, point } = setup(t)
  u.tool = 'dig'
  pointer('down', point(START[0]))
  pointer('move', point(START[1]))
  pointer('move', [188, 590])
  pointer('up', [188, 630])
  assert.deepEqual(u.plan, START)
})

test('Both starter rock faces stay tappable through live terrain redraws at all four angles', t => {
  const { u, point, tap, view, heights } = setup(t)
  const land = terrain({ scene: new Scene() })
  Object.assign(u, { tool: 'dig', tab: 'dig', route: [], compact: true })
  for (let turn = 0; turn < 4; turn++) {
    Object.assign(u, { turn, sel: -1, plan: [] })
    view.focus(START[0], 23, 0, -100)
    for (const i of START) {
      land.draw(u.s, u)
      heights.set(land.heights)
      tap(point(i, heights[i]))
    }
    assert.deepEqual(u.plan, START)
    view.rotate(1)
  }
})

test('Pinching while digging cancels the plan and pans around the moving midpoint', t => {
  const { u, view, calls, pointer, tap, point, host } = setup(t)
  u.tool = 'dig'
  const anchor = view.ground(180, 370)
  const initial = view.height
  pointer('down', [135, 370], 14)
  assert.ok(u.plan.length)
  pointer('down', [225, 370], 3)
  assert.deepEqual(u.plan, [])
  assert.equal(u.sel, -1)
  pointer('move', [108, 385], 14)
  pointer('move', [288, 385], 3)
  samePoint(view.ground(198, 385), anchor)
  assert.ok(Math.abs(initial / 2 - view.height) < 1e-6)
  pointer('up', [108, 385], 14)
  pointer('move', [260, 404], 3)
  host.emit('keydown', { key: 'Enter' })
  pointer('up', [260, 404], 3)
  samePoint(view.ground(198, 385), anchor)
  assert.deepEqual(calls, [])
  assert.deepEqual(u.plan, [])
  tap(point(PAD))
  assert.deepEqual(u.plan, [PAD])
})

test('Interrupted and rotated gestures leave no selection or ghost stroke', t => {
  const { u, view, calls, pointer, tap, reset, host, point } = setup(t)
  u.tool = 'build'
  pointer('down', point(PAD))
  pointer('cancel', point(PAD))
  pointer('up', point(PAD))
  assert.deepEqual(u.plan, [])
  pointer('down', point(PAD))
  host.innerWidth = 800
  host.innerHeight = 360
  assert.equal(view.resize(), true)
  reset()
  pointer('up', [260, 200])
  assert.deepEqual(u.plan, [])
  assert.equal(u.sel, -1)
  u.tool = 'inspect'
  pointer('down', [180, 200], 1)
  pointer('down', [280, 200], 2)
  pointer('cancel', [280, 200], 2)
  pointer('up', [180, 200], 1)
  assert.deepEqual(calls, [])
  tap(point(cell(8, 13)))
  assert.deepEqual(calls, [['select', cell(8, 13)]])
})

test('Pan, wheel, zoom, every rotation and both phone orientations keep picking accurate', t => {
  const { host, view, calls, point, tap, heights, canvas } = setup(t)
  const road = cell(8, 13)
  const cliff = cell(14, 11)
  heights[cliff] = 3.4
  for (const [w, h] of [[1440, 900], [360, 800], [800, 360]]) {
    host.innerWidth = w
    host.innerHeight = h
    view.resize()
    view.focus(road, 20)
    view.pan(14, 10)
    const anchor = [w / 2 + 30, h / 2 + 17]
    const before = view.ground(...anchor)
    canvas.emit('wheel', { clientX: anchor[0], clientY: anchor[1], deltaY: -184 })
    samePoint(view.ground(...anchor), before)
    for (let i = 0; i < 4; i++) {
      view.rotate(1)
      tap(point(road), w === 1440 ? 'mouse' : 'touch')
      assert.deepEqual(calls.at(-1), ['select', road])
      assert.equal(view.pick(...point(cliff, 3.4), heights), cliff)
      assert.equal(view.pick(...point(cliff, 1.5), heights), cliff)
    }
  }
})

test('Reveal keeps a selected tile in the exposed mine and does not drift on repeated taps', t => {
  const { view, point, host } = setup(t)
  for (const [w, h] of [[360, 800], [800, 360]]) {
    host.innerWidth = w
    host.innerHeight = h
    view.resize()
    for (const tab of ['dig', 'fleet']) {
      const { left, right, top, bottom } = layout(w, h, tab)
      view.focus(PAD, 17, w / 2 - 15, h / 2 - 10)
      view.reveal(PAD, tab)
      const [x, y] = point(PAD)
      assert.ok(x >= left && x <= right && y >= top && y <= bottom)
      view.reveal(PAD, tab)
      samePoint(point(PAD), [x, y])
      for (let turn = 0; turn < 4; turn++) {
        view.rotate(1)
        const edge = cell(30, 22)
        view.focus(edge, 78)
        view.reveal(edge, tab)
        const [a, b] = point(edge)
        assert.ok(a >= left && a <= right && b >= top && b <= bottom)
      }
    }
  }
})
