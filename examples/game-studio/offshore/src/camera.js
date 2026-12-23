import * as THREE from 'three'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
export const views = ['Chase', 'Water', 'Drone']

/** Follows the ride. In the tube the chase camera goes in behind the surfer. */
export function makeCamera(game, ride) {
  const { camera } = game,
    { wave } = ride
  const eye = new THREE.Vector3(), aim = new THREE.Vector3(), goal = new THREE.Vector3(), look = new THREE.Vector3(), p = new THREE.Vector3(), q = new THREE.Vector3()
  // The coast is far away.
  camera.far = 3400
  camera.updateProjectionMatrix()
  let hollow = false
  let fresh = true, inside = 0, fov = 50, shake = 0, clock = 0
  const cam = {
    view: 0,
    /** Seconds in which the picture trembles after a hit. */
    hit(amount) { shake = Math.max(shake, amount) },
    cut() { fresh = true },
    inside: () => inside,
    draw(dt, extra) {
      clock += dt
      const from = ride.position, tall = ride.tall
      // The lip comes down between a camera in front of the wave and the surfer, so it goes in with them in time.
      hollow = cam.view === 0 && !extra && ride.mode === 'ride' && ride.phase > (hollow ? -0.12 : 0.16) && ride.phase < 2.6
      inside += ((hollow ? 1 : 0) - inside) * Math.min(1, dt * (hollow ? 2.6 : 2.2))
      // A phone that is held upright shows little to the sides, so the surfer stays in the middle.
      const narrow = camera.aspect < 0.9
      let wide = 50
      if (extra) {
        wide = extra(goal, look, clock)
      } else if (cam.view === 1) {
        // Somebody swims in front of the wave with a camera.
        goal.set(from.x + 7.5, Math.max(0.7, from.y * 0.35 + 0.35), from.z + 3.6)
        look.set(from.x - 0.4, from.y + 0.75, from.z - 0.2)
        wide = 38
      } else if (cam.view === 2) {
        goal.set(from.x + 8.5, tall * 1.25 + 3.4, from.z + 8.5)
        look.set(from.x - 0.8, from.y * 0.7 + 0.5, from.z - 0.6)
        wide = 46
      } else {
        const fast = smooth(7, 13, ride.speed)
        goal.set(from.x - 4.7 - 0.7 * fast, Math.max(1.35, from.y * 0.62 + 1.25), from.z + 3.7)
        look.set(from.x + (narrow ? 0.5 : 2.3), from.y * 0.86 + 0.75, from.z - (narrow ? 0.2 : 0.75))
        if (inside > 0.01) {
          // The middle of the tube, as far behind the surfer as it is open.
          const x = Math.max(from.x - 3.1, ride.x - (2.15 - ride.phase) * wave.u.run.value)
          wave.point(x, 0.66, p)
          wave.tip(x, q)
          p.lerp(q, 0.36)
          p.y = Math.max(p.y + 0.12, 0.75)
          goal.lerp(p, inside)
          p.set(from.x + (narrow ? 1.5 : 5), from.y * 0.75 + 0.75, from.z + (narrow ? 0.1 : 0.5))
          look.lerp(p, inside)
        }
        wide = narrow ? 64 + 6 * fast + 6 * inside : 50 + 7 * fast + 16 * inside
      }
      const { peel, front, pace } = wave.u
      if (fresh) {
        eye.copy(goal)
        aim.copy(look)
        fov = wide
        fresh = false
      } else {
        // The wave runs on. What is left to follow is how the surfer moves on it.
        const run = cam.carry ? cam.carry * dt : 0
        eye.x += run
        aim.x += run
        eye.z += pace.value * dt
        aim.z += pace.value * dt
        eye.lerp(goal, 1 - Math.exp(-dt * (cam.view ? 5 : 4.2)))
        aim.lerp(look, 1 - Math.exp(-dt * 7.5))
        fov += (wide - fov) * Math.min(1, dt * 3)
      }
      shake *= Math.exp(-dt * 3.2)
      // Never under the water. In the tube the wave is above on purpose.
      if (inside < 0.25) eye.y = Math.max(eye.y, wave.over(eye.x, eye.z) + 0.55)
      camera.position.copy(eye)
      if (shake > 0.002) {
        camera.position.x += Math.sin(clock * 31) * shake * 0.12
        camera.position.y += Math.sin(clock * 37 + 1) * shake * 0.14
      }
      camera.up.set(0, 1, 0)
      camera.lookAt(aim)
      if (Math.abs(camera.fov - fov) > 0.02) {
        camera.fov = fov
        camera.updateProjectionMatrix()
      }
    },
  }
  return cam
}
