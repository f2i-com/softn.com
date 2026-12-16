import { advanceFrame, create, cutPlan, info, preview, queue } from './sim.js'
import { cell } from './scenario.js'
import { hint, reached } from './hud.js'

// Each order goes through the same checks as the HUD and the simulator.
// Distinct trucks can get orders together. Wait one shift tick between
// orders that would compete for the same stock, route or truck.
function orders(s) {
  const choices = []
  const spending = ['buy', 'build', 'ship']
  function offer(id, ...steps) {
    const available = steps.every(([type, data = {}]) =>
      preview(s, type, data).ok && !s.commands.some((command) =>
        (spending.includes(type) && spending.includes(command.type)) ||
        (command.type === type && command.payload.id === data.id),
      ),
    )
    choices.push({ id, available, steps })
  }
  for (const name of ['opening', 'short', 'quiet']) {
    const cut = ['cut', { cells: cutPlan(s, name) }]
    if (name === 'opening') offer('cut_opening', cut)
    else offer('cut_' + name, cut, ['quiet', { id: 'B', value: name === 'quiet' }])
  }
  if (s.cuts.length) offer('cancel_cut', ['cancel'])
  for (const truck of s.trucks) {
    const id = truck.id
    for (const mode of ['auto', 'A', 'B', 'park']) {
      if (mode !== (truck.pending || truck.mode))
        offer('assign_' + id + '_' + mode, ['assign', { id, mode }])
    }
  }
  for (const id of ['H02', 'H03']) {
    if (!s.trucks.some((t) => t.id === id)) offer('buy_' + id, ['buy', { id }])
  }
  if (!s.generators.length) offer('build_generator', ['build', { cell: cell(4, 10) }])
  for (const type of ['standby', 'surplus'])
    offer(type + (s[type] ? '_off' : '_on'), [type, { value: !s[type] }])
  for (const value of [0, 8])
    if (value !== s.reserve) offer('reserve_' + value, ['reserve', { value }])
  offer('ship', ['ship'])
  return choices
}

export function agentShift(game) {
  const s = create()
  const clock = { s, dt: 0, speed: 1 }
  const speeds = [1, 2, 4]
  let pending = []
  function tick() {
    pending = []
    s.events.length = 0
    game.score = s.shipped
    if (s.shipped === 60) game.objectives.add('ship_60')
    if (s.won) {
      game.objectives.add('power_lift')
      clock.menu = 'end'
    }
  }
  return {
    frame: (dt) => advanceFrame(clock, dt, tick),
    won: () => s.won,
    commands() {
      if (s.won) return []
      const targets = orders(s).map(({ id, available }) => ({ id, available }))
      for (const speed of speeds)
        targets.push({ id: 'speed_' + speed, available: clock.speed !== speed })
      return targets
    },
    use(id) {
      if (s.won) return false
      const speed = speeds.find((n) => id === 'speed_' + n && n !== clock.speed)
      if (speed) {
        clock.speed = speed
        return true
      }
      const order = orders(s).find((o) => o.id === id && o.available)
      if (!order || s.commands.length + order.steps.length > 256) return false
      for (const [type, data] of order.steps) if (!queue(s, type, data).ok) return false
      pending.push(id)
      return true
    },
    observe() {
      return {
        goal: 'Ship 60 plates, then hold 20 spare kW for 15 shift seconds.',
        hint: s.won ? 'Evacuation lift powered.' : hint(s)[0],
        shiftSeconds: s.tick / 10, speed: clock.speed, pending: [...pending],
        cutsRemaining: s.cuts.length, disturbance: s.disturbance, resonance: s.resonance,
        seams: ['A', 'B'].map((id) => ({ id, ore: s.seams[id].ore, connected: reached(s, id) })),
        trucks: s.trucks.map(({ id, mode, phase, cargo, target, cell }) =>
          ({ id, mode, phase, cargo, target, cell, status: info(s, id).reason })),
        raw: s.raw, produced: s.produced, stock: s.stock, shipped: s.shipped,
        reserve: s.reserve, surplus: s.surplus, standby: s.standby,
        spareKW: s.power.spare, heldSeconds: s.hold / 10, won: s.won,
        badges: s.result?.badges.slice() ?? [],
      }
    },
  }
}
