import * as THREE from 'three'

const wide = 13, scale = [50, 50, 50, 500, 100, 100, 100, 100, 200, 1, 10, 100, 100]
/** Writes down how somebody rides, ten times a second. */
export function makeTape(every = 0.1) {
  let wait = 0
  const tape = {
    rows: [], every,
    note(dt, ride) {
      wait -= dt
      if (wait > 0) return
      wait += every
      const { position: p, up, air, mode } = ride
      tape.rows.push([p.x, p.y, p.z, ride.yaw, ride.edge, ride.brake, ride.tuck, ride.crouch, mode === 'air' ? air.flip : 0, ['still', 'ride', 'air', 'down'].indexOf(mode) + (ride.fakie ? 4 : 0) + (mode === 'air' && air.holding ? 8 : 0), ride.skid, up.x, up.z])
    },
  }
  return tape
}
/** A tape as whole numbers, five rows a second, for the storage. */
export const pack = ({ rows }) => rows.filter((_, i) => i % 2 === 0).map((r) => r.map((v, k) => Math.round(v * scale[k]))).flat()
export function unpack(list) {
  if (!Array.isArray(list) || list.length < wide * 2 || list.length > wide * 1500 || !list.every(Number.isFinite)) return
  const rows = []
  for (let i = 0; i + wide <= list.length; i += wide) rows.push(list.slice(i, i + wide).map((v, k) => v / scale[k]))
  return { rows, every: 0.2 }
}
/** Somebody who rides as a tape says. It has what a ride has, as far as a picture needs it. */
export function makeDouble() {
  const V = () => new THREE.Vector3(), up = V(), double = {
    position: V(), velocity: V(), up, yaw: 0, mode: 'still', fakie: false, edge: 0, brake: 0, tuck: 0, crouch: 0, skid: 0, speed: 0, powder: 0, landed: 0, took: false, fell: false, air: { flip: 0, rate: 0, holding: false },
    /** Go to where the tape was after so many seconds. False when it is over. */
    follow({ rows, every }, seconds) {
      const at = Math.min(rows.length - 1.001, Math.max(0, seconds / every)), i = Math.floor(at), t = at - i, p = rows[i], q = rows[i + 1]
      if (!q) return false
      const a = rows[Math.max(0, i - 1)], b = rows[Math.min(rows.length - 1, i + 2)], mix = (k) => p[k] + (q[k] - p[k]) * t
      // A smooth line through the places, unless somebody was put somewhere else in between.
      const jump = [[a, p], [p, q], [q, b]].some(([m, n]) => Math.hypot(m[0] - n[0], m[2] - n[2]) > 40 * every)
      const soft = (k) => (jump ? (t < 0.5 ? p[k] : q[k]) : 0.5 * (2 * p[k] + (q[k] - a[k]) * t + (2 * a[k] - 5 * p[k] + 4 * q[k] - b[k]) * t * t + (3 * p[k] - a[k] - 3 * q[k] + b[k]) * t * t * t))
      double.position.set(soft(0), soft(1), soft(2))
      double.velocity.set(q[0] - p[0], q[1] - p[1], q[2] - p[2]).divideScalar(every)
      if (jump) double.velocity.setScalar(0)
      double.speed = double.velocity.length()
      double.yaw = mix(3)
      double.air.rate = (q[3] - p[3]) / every
      double.edge = mix(4)
      double.brake = mix(5)
      double.tuck = mix(6)
      double.crouch = mix(7)
      double.air.flip = Math.abs(q[8] - p[8]) > 3 ? (t < 0.5 ? p[8] : q[8]) : mix(8)
      double.skid = mix(10)
      up.set(mix(11), 0, mix(12))
      up.y = Math.sqrt(Math.max(0.04, 1 - up.x * up.x - up.z * up.z))
      up.normalize()
      const flags = Math.round((t < 0.5 ? p : q)[9]), was = double.mode
      double.mode = ['still', 'ride', 'air', 'down'][flags % 4]
      double.fakie = flags % 8 > 3
      double.air.holding = flags > 7
      double.took = double.mode === 'air' && was !== 'air'
      double.landed = double.mode === 'ride' && was === 'air' ? 6 : 0
      double.fell = double.mode === 'down' && was !== 'down'
      return seconds < (rows.length - 1) * every
    },
  }
  return double
}
