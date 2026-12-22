import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { openPage } from '../../pad-page.mjs'
import { create, step } from '../src/sim.js'
import { toward } from '../src/pad.js'

const project = JSON.parse(readFileSync(new URL('../DeepShift.game.json', import.meta.url)))
let pages = 0

/** The game as somebody finds it, with this shift in the log. */
async function open(t, record, size) {
  // The script keeps one shift for its page.
  const { createHooks } = await import('../src/game.js?page=' + ++pages)
  let row = { revision: record ? 1 : 0, payload: record ? JSON.stringify(record) : null, recovered: false }
  const page = await openPage(t, {
    project,
    createHooks,
    ...size,
    async fetch(_, options) {
      if (options?.method === 'PUT')
        row = { revision: row.revision + 1, payload: JSON.parse(options.body).payload, recovered: false }
      return { ok: true, status: 200, json: async () => row }
    },
  })
  const label = (id) => page.text('#ds-' + id)
  return Object.assign(page, {
    label,
    menu: () => label('menuTitle'),
    panel: () => label('title'),
    ring: () => page.marked('#shift button'),
    /** Where the marker is on the screen. */
    marker() {
      const { display, transform } = page.$('#ds-mark')?.style ?? { display: 'none' }
      return display === 'none' ? null : transform.slice(7, -1).split(',').slice(4).map(Number)
    },
    async reach(name) {
      for (let i = 0; i < 40 && !name.test(page.ring()); i++) await page.tap('down')
      assert.match(page.ring(), name)
    },
    async lean(lx, ly, frames, ...buttons) {
      page.hold(buttons, { lx, ly })
      await page.frame(frames)
    },
  })
}

test('a gamepad goes through the menus, and each comes back to where it was', async (t) => {
  const page = await open(t)
  assert.equal(page.ring(), '')
  await page.tap('down')
  assert.match(page.ring(), /^Start Shift/, 'the first press only shows where one is')
  await page.reach(/^Settings$/)
  await page.tap('south', 'down', 'south')
  assert.match(page.ring(), /^Reduced motion .* ON$/)
  await page.lean(0, 1, 4)
  page.hold()
  await page.frame(2)
  assert.match(page.ring(), /^Low detail/, 'one lean of the stick is one step')
  await page.tap('east')
  assert.equal(page.ring(), 'Settings')
  await page.reach(/^How to Play$/)
  await page.tap('south')
  assert.match(page.label('tip4'), /left stick moves the marker.*X \/ Square confirms/s)
  await page.tap('start', 'up')
  await page.reach(/^Start Shift/)
  await page.tap('south')
  assert.equal(page.label('shipped'), 'LIFT\n0/60')
  await page.tap('start')
  assert.equal(page.menu(), 'Shift paused')
  await page.reach(/^Restart/)
  await page.tap('south')
  assert.equal(page.menu(), 'Replace progress?')
  assert.equal(page.ring(), 'Cancel')
  await page.tap('east')
  assert.match(page.ring(), /^Restart/)
  await page.key('x')
  assert.equal(page.ring(), '', 'somebody at the keys has no use for it')
  await page.tap('start')
  assert.equal(page.menu(), '')
})

test('a gamepad digs with the marker and works the panels', async (t) => {
  const page = await open(t)
  await page.tap('south')
  const [x, y] = page.marker()
  await page.lean(1, 0, 20)
  page.hold()
  await page.frame()
  assert.ok(page.marker()[0] > x + 60 && Math.abs(page.marker()[1] - y) < 60, 'to the right ' + page.marker())
  await page.tap('west')
  assert.match(page.label('estimate'), /^2 cells/, 'the hint opens a preview')
  await page.tap('west')
  assert.equal(page.panel(), '')
  assert.match(page.label('notice'), /^Cutting +\/ +2 left/)

  await page.tap('down')
  await page.reach(/^Dig$/)
  await page.tap('south')
  assert.equal(page.panel(), 'Excavation')
  assert.equal(page.ring(), '', 'the marker comes first with a tool')
  assert.match(page.label('help'), /Hold A \/ Cross/)
  // Back to the end of the cut, and up from there with A held.
  await page.lean(-1, 0, 20)
  page.hold()
  await page.frame()
  await page.lean(0, -1, 50, 'south')
  page.hold()
  await page.frame(2)
  const cells = parseInt(page.label('estimate'))
  assert.ok(cells >= 3, 'drawn over ' + cells)
  assert.equal(page.label('why'), '')
  await page.tap('east')
  assert.equal(page.panel(), '')

  await page.tap('south')
  assert.ok(page.panel(), 'A selects the tile under the marker')
  await page.tap('down')
  assert.notEqual(page.ring(), '')
  await page.tap('east')
  assert.equal(page.panel(), '')
  await page.tap('north')
  assert.deepEqual(page.buttons('#ds-speed1,#ds-speed2,#ds-speed4').length, 3)
  await page.tap('select')
  assert.match(page.label('notice'), /^Paused/)
  assert.match(page.label('padHint'), /^View \/ Share +Go on/)
  await page.tap('select')
  assert.doesNotMatch(page.label('notice'), /^Paused/)
  const before = page.marker()
  await page.tap('right-trigger')
  assert.notDeepEqual(page.marker(), before)
})

test('the hint puts the gamepad into the panel that it opens', async (t) => {
  const s = create()
  s.roads[395] = s.roads[396] = true
  const page = await open(t, s)
  await page.tap('south')
  assert.match(page.label('hint'), /^Assign H01/)
  await page.reach(/^Fleet$/)
  await page.tap('south')
  assert.equal(page.panel(), 'Fleet')
  assert.equal(page.ring(), 'H01')
  await page.reach(/^Auto$/)
  await page.tap('south', 'east')
  assert.doesNotMatch(page.label('hint'), /^Assign/)
})

test('the report offers another shift to a gamepad', async (t) => {
  const s = create()
  Object.assign(s, { shipped: 60, produced: 60 })
  for (let i = 0; i < 400 && !s.won; i++) step(s)
  assert.ok(s.won)
  const page = await open(t, s)
  await page.tap('south')
  assert.equal(page.menu(), 'Lift online')
  assert.equal(page.ring(), 'Continue in free play')
  await page.reach(/^New seam$/)
  await page.tap('south')
  assert.equal(page.ring(), 'Cancel')
  await page.reach(/^Replace$/)
  await page.tap('south')
  assert.equal(page.label('shipped'), 'LIFT\n0/60')
  assert.ok(page.marker())
})

test('nothing of the gamepad is on the page of somebody without one', async (t) => {
  const page = await open(t)
  await page.key('Enter')
  assert.equal(page.label('shipped'), 'LIFT\n0/60')
  assert.equal(page.$('#ds-mark'), null)
  assert.equal(page.label('padHint'), '')
  await page.tap('left-shoulder')
  assert.ok(page.marker())
  await page.key('q')
  assert.equal(page.marker(), null)
  assert.equal(page.label('padHint'), '')
})

test('the button that lies that way', () => {
  const box = (x, y, width) => ({ x, y, width, height: 44 })
  // The hint, the plans of the panel at its right and the dock below.
  const boxes = [box(16, 84, 400), box(640, 186, 150), box(798, 186, 150), box(640, 260, 150), box(260, 540, 90), box(358, 540, 90)]
  assert.equal(toward(boxes, 0, 0, 1), 4)
  assert.equal(toward(boxes, 0, 1, 0), 1, 'nothing straight ahead, so what is nearest')
  assert.equal(toward(boxes, 1, 0, 1), 3, 'the next below, not what is better centred further down')
  assert.equal(toward(boxes, 3, 1, 0), 2)
  assert.equal(toward(boxes, 0, 0, -1), -1)
})
