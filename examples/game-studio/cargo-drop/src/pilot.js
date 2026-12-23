import { hold, lane } from './harbour.js'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
/**
 * Works the crane by itself, on the title page and in the tests. `next()` says where to go:
 * { x, z, base, ship } for a container to fetch or a place to set one down. `skill` is from 0 to 1.
 */
export function makePilot(crane, stow, next, skill = 0.8) {
  const order = { along: 0, out: 0, hoist: 0, let: false }
  let wait = 0, again = 0
  return {
    order,
    step(dt) {
      Object.assign(order, { along: 0, out: 0, hoist: 0, let: false })
      const goal = next(), { hung } = stow, foot = crane.foot, o = crane.object
      if (!goal) {
        order.hoist = foot < 9 ? 0.8 : 0
        order.out = clamp((crane.z - lane.z) / 4, -0.6, 0.6)
        order.along = clamp(-crane.x / 4, -0.6, 0.6)
        return order
      }
      const dx = goal.x - crane.x, dz = goal.z - crane.z
      // Everything on the way is lower than this.
      const over = hold.base + hold.tiers * 2.59 + 1, high = goal.z < 0 || crane.z < 0 ? (Math.abs(dz) > 1.4 || Math.abs(dx) > 1.6 ? over : 0) : goal.base + 2.2
      const far = Math.hypot(goal.x - o.position.x, goal.z - o.position.z)
      // It brakes in time, and goes on only as fast as the load can follow.
      const go = (d, v, fast) => clamp((Math.sign(d) * Math.min(fast, Math.sqrt(2 * 1.5 * Math.abs(d)) * (0.75 + 0.35 * skill)) - v) / 1.2 + d * 0.2, -1, 1)
      if (foot > high - 1.4 || (Math.abs(dz) < 1.4 && Math.abs(dx) < 1.6)) {
        order.along = go(dx, crane.vx, 4.6)
        order.out = -go(dz, crane.vz, 6.4)
      }
      const calm = Math.hypot(crane.x - o.position.x, crane.z - o.position.z) < 0.55
      const height = far < 0.6 && calm ? goal.base - 0.4 : Math.max(high, goal.base + (far < 1.8 ? 1 : 1.8)), up = height - foot, above = foot - goal.base
      order.hoist = clamp(up * (up > 0 ? 1.1 : 0.55), -1, 1)
      if (order.hoist < 0 && above < 1.6 && far < 1) order.hoist = Math.max(order.hoist, -0.1 - clamp(above, 0, 1.6) * 0.35)
      // It stands on the wrong thing: up again, and once more.
      if (again > 0) {
        again -= dt
        order.hoist = 1
        return order
      }
      if (crane.slack > 0.1) {
        if (far > (hung ? 0.4 : 0.5) || (hung && above > 0.5)) {
          again = 0.9
          return order
        }
        order.hoist = 0
        wait += dt
        if (hung && wait > 0.35 - 0.2 * skill) {
          order.let = true
          wait = 0
        }
      } else wait = 0
      return order
    },
  }
}
