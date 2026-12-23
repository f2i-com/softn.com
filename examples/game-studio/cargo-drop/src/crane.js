import * as THREE from 'three'
import { box, crane, quay } from './harbour.js'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
/** Goes from `v` to `to` by at most `step`. */
const toward = (v, to, step) => v + clamp(to - v, -step, step)
/** The pull that a load feels on its ropes. More than on earth, so that it swings in five seconds and not in eight. */
const pull = 26
const turn = new THREE.Quaternion(), want = new THREE.Quaternion(), rope = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0)

/**
 * The crane: a trolley that runs out over the sea, a frame that runs along the quay, and a hoist. What
 * hangs on the ropes is a body of the scene. The crane gives it the speed that the ropes would, and
 * whatever it hits is left to the physics of the studio.
 */
export function makeCrane(game) {
  const { objects, physics } = game, node = new Map(game.project.nodes.map((n) => [n.id, n]))
  const c = {
    x: 0, z: 0, vx: 0, vz: 0,
    /** Length of the ropes down to what holds the load, and how fast it changes. */
    rope: 8, vy: 0,
    /** The body on the ropes: the empty spreader, or a container. */
    body: 'feeler', high: crane.spreader, mass: 2,
    /** How long it has been resting on something, and how fast it came down on that. */
    slack: 0, hit: 0,
    wind: { x: 0, z: 0 },
    /** 1 is a load that hardly swings, 0 one that swings for a minute. */
    calm: 0.3,
    get object() {
      return objects.get(c.body)
    },
    /** Height of the lower side of what hangs there. */
    get foot() {
      return c.object.position.y - c.high / 2
    },
    /** Puts the crane somewhere, with the ropes hanging still. */
    place(x, z, foot) {
      Object.assign(c, { x, z, vx: 0, vz: 0, vy: 0, slack: 0, hit: 0, fell: 0 })
      const o = c.object
      o.position.set(x, foot + c.high / 2, z)
      o.quaternion.identity()
      c.rope = crane.boom - o.position.y - c.high / 2
      physics.setVelocity(c.body, [0, 0, 0])
      physics.setAngularVelocity(c.body, [0, 0, 0])
    },
    /** Another body takes the place of the one on the ropes, at the same upper side or where it is. */
    take(id, mass) {
      const high = id === 'feeler' ? crane.spreader : box[1], old = c.object, v = physics.velocity(c.body) ?? [0, 0, 0]
      const top = id === 'feeler' ? old.position.y + c.high / 2 + crane.spreader : 0
      if (id === 'feeler') {
        const o = objects.get(id)
        o.position.set(old.position.x, top - high / 2, old.position.z)
        o.quaternion.copy(old.quaternion)
      } else old.visible = false
      Object.assign(c, { body: id, high, mass, slack: 0, hit: 0 })
      const o = c.object
      o.visible = true
      node.get(id).body.gravityScale = 0
      c.rope = crane.boom - o.position.y - high / 2
      c.vy = 0
      physics.setVelocity(id, id === 'feeler' ? [0, 0, 0] : [v[0] * 0.3, 0, v[2] * 0.3])
    },
    /** From now on `id` falls by itself. */
    drop(id) {
      node.get(id).body.gravityScale = 1
      physics.wake(id)
    },
    /**
     * `order` is { along, out, hoist } from -1 to 1: along the quay, out to sea, and up. `guide` is a
     * place { x, z, near } that the load is led to, as strongly as `near` says from 0 to 1.
     */
    step(dt, order, guide) {
      const loaded = c.body !== 'feeler', o = c.object, v = physics.velocity(c.body) ?? [0, 0, 0]
      c.vx = toward(c.vx, order.along * 4.6, dt * (order.along ? 3 : 4.4))
      c.vz = toward(c.vz, -order.out * 6.4, dt * (order.out ? 4 : 5.6))
      c.x += c.vx * dt
      c.z += c.vz * dt
      for (const [k, way] of [['x', 'vx'], ['z', 'vz']]) if (c[k] < crane[k][0] || c[k] > crane[k][1]) {
        c[k] = clamp(c[k], ...crane[k])
        c[way] = 0
      }
      const fast = order.hoist > 0 ? (loaded ? 3.8 : 5.4) : loaded ? 4.2 : 5.6
      c.vy = toward(c.vy, order.hoist * fast * (order.slow ?? 1), dt * (Math.abs(order.hoist) > 0.01 ? 5 : 11))
      c.rope -= c.vy * dt
      const top = o.position.y + c.high / 2
      if (crane.boom - c.rope > crane.top) {
        c.rope = crane.boom - crane.top
        c.vy = Math.min(0, c.vy)
      }
      // Nothing is worked under water.
      const deep = crane.boom - quay.water + 0.5 - c.high
      if (c.rope > deep) {
        c.rope = deep
        c.vy = Math.max(0, c.vy)
      }
      // Ropes cannot push. When the load stands on something they hang loose, and the hoist stops by itself.
      const over = top - (crane.boom - c.rope)
      const rests = physics.contactsFor(c.body).some(({ a, normal }) => (a === c.body ? normal[1] : -normal[1]) > 0.6)
      // A load that is stuck on an edge does not follow the ropes either.
      if ((over > 0.03 && rests) || over > 0.4) {
        if (!c.slack) c.hit = c.fell
        c.slack += dt
        c.rope = Math.min(c.rope, crane.boom - top + 0.12)
        c.vy = Math.max(c.vy, 0)
        node.get(c.body).body.gravityScale = 1
        // The spreader still finds the corners while it stands on a container.
        if (guide?.near) physics.setVelocity(c.body, [(guide.x - o.position.x) * 3, v[1], (guide.z - o.position.z) * 3])
        return
      }
      if (over < 0.02) c.slack = 0
      node.get(c.body).body.gravityScale = 0
      const long = Math.max(3, c.rope), stiff = pull / long, damp = 2 * Math.sqrt(stiff) * c.calm
      let ax = -(o.position.x - c.x) * stiff - (v[0] - c.vx) * damp + c.wind.x / c.mass, az = -(o.position.z - c.z) * stiff - (v[2] - c.vz) * damp + c.wind.z / c.mass
      if (guide?.near) {
        const k = guide.near * 14, d = guide.near * 5
        ax += (guide.x - o.position.x) * k - v[0] * d
        az += (guide.z - o.position.z) * k - v[2] * d
      }
      // It only follows the ropes as fast as it can be pulled, and falls no faster than it would.
      const vy = Math.max(clamp((crane.boom - c.rope - top) / Math.max(dt, 1 / 120), -9, 7), v[1] - 14 * dt)
      c.fell = -Math.min(0, vy)
      physics.setVelocity(c.body, [v[0] + ax * dt, vy, v[2] + az * dt])
      // It hangs straight below its ropes, or nearly.
      rope.set(c.x - o.position.x, long * 1.6, c.z - o.position.z).normalize()
      want.setFromUnitVectors(up, rope)
      turn.copy(want).multiply(o.quaternion.clone().invert())
      if (turn.w < 0) turn.set(-turn.x, -turn.y, -turn.z, -turn.w)
      physics.setAngularVelocity(c.body, [turn.x * 9, turn.y * 9, turn.z * 9])
    },
  }
  return c
}
