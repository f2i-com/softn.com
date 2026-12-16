import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createGameSession } from '@softn/game'
import { createHooks } from '../src/game.js'
import { START } from '../src/scenario.js'
import { advanceFrame, create, queue } from '../src/sim.js'

const project = JSON.parse(readFileSync(new URL('../DeepShift.game.json', import.meta.url)))
async function launch(t) {
  const session = createGameSession(project, createHooks, { mode: 'headless', clock: 'manual' })
  t.after(() => session.dispose())
  await session.ready
  return {
    session,
    order: (target) => session.perform('game.interact', { target }),
  }
}

test('orders use the ordinary shift clock and economy through a full evacuation', async (t) => {
  const { session, order } = await launch(t)
  assert.equal(project.agent, true)
  const initial = session.observe()
  assert.equal(initial.player, null)
  assert.equal(initial.replayable, false)
  await assert.rejects(order('ship'), { code: 'NOT_AVAILABLE' })
  await assert.rejects(order('assign_H02_A'), { code: 'NOT_AVAILABLE' })
  await order('cut_opening')
  await assert.rejects(order('cut_opening'), { code: 'NOT_AVAILABLE' })
  await order('assign_H01_auto')
  assert.equal(session.observe().tick, 0)
  assert.deepEqual(session.observe().publicState.pending, ['cut_opening', 'assign_H01_auto'])

  // Compare to direct orders on the same clock as the rendered frame handler.
  const s = create()
  const clock = { s, dt: 0, speed: 1 }
  async function run(ticks) {
    const { state, ticksApplied } = await session.advance(ticks)
    for (let n = 0; n < ticksApplied; n++) advanceFrame(clock, 1 / 60)
    const view = state.publicState
    assert.equal(view.shiftSeconds, s.tick / 10)
    for (const key of ['produced', 'stock', 'shipped', 'raw', 'disturbance', 'won'])
      assert.equal(view[key], s[key], key)
    assert.equal(view.heldSeconds, s.hold / 10)
    assert.equal(view.spareKW, s.power.spare)
    assert.equal(state.terminal, s.won)
    return view
  }
  queue(s, 'cut', { cells: START })
  queue(s, 'assign', { id: 'H01', mode: 'auto' })
  assert.equal((await run(366)).seams[0].connected, true)
  await order('speed_4')
  clock.speed = 4
  assert.equal((await run(300)).stock, 1)
  await order('ship')
  await order('cut_quiet')
  await order('standby_on')
  queue(s, 'ship')
  queue(s, 'cut', { cells: s.map.quiet })
  queue(s, 'quiet', { id: 'B', value: true })
  queue(s, 'standby', { value: true })
  for (let i = 0; i < 20 && !s.won; i++) await run(600)
  assert.ok(s.won)
  assert.equal(session.observe().score, 60)
  assert.deepEqual(session.observe().objectives, ['power_lift', 'ship_60'])
  await assert.rejects(session.advance(1), { code: 'NOT_AVAILABLE' })
  const reset = await session.reset()
  assert.deepEqual(reset.publicState, initial.publicState)
  assert.equal(reset.tick, 0)
})

test('hiring uses earned stock and only owned trucks can take assignments', async (t) => {
  const { session, order } = await launch(t)
  await assert.rejects(order('buy_H02'), { code: 'NOT_AVAILABLE' })
  await order('cut_short')
  await order('assign_H01_A')
  await order('speed_4')
  await session.advance(600)
  await session.advance(600)
  const before = session.observe().publicState
  await order('buy_H02')
  await assert.rejects(order('ship'), { code: 'NOT_AVAILABLE' })
  assert.equal((await session.advance(2)).state.publicState.stock, before.stock - 4)
  await order('assign_H02_B')
  const truck = (await session.advance(100)).state.publicState.trucks[1]
  assert.equal(truck.id, 'H02')
  assert.equal(truck.mode, 'B')
  assert.equal(truck.target, 'B')
})
