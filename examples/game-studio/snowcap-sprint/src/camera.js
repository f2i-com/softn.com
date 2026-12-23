import * as THREE from 'three'
import { lean, middle, runs } from './runs.js'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), mix = (a, b, t) => a + (b - a) * t, soft = (dt, k) => 1 - Math.exp(-dt * k)
export const views = ['Close behind', 'Further away', 'Through the goggles']
/** The camera that follows a rider, and those of the television beside the run. */
export function makeCamera(game, slope) {
  const { camera } = game, place = new THREE.Vector3(), look = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0)
  // The summits across the valley are kilometres away.
  camera.near = 0.12
  camera.far = 5200
  camera.updateProjectionMatrix()
  let shake = 0, fresh = true, angle = 0, fov = 56, post, lift = 0, time = 0, beside = false, bank = 0, kind = 0
  function show(field, tilt = 0) {
    // On a narrow picture the same width of the scene is seen.
    const wide = camera.aspect < 1.2 ? (2 * Math.atan(Math.tan((field * Math.PI) / 360) * Math.min(1.4, 1.2 / camera.aspect)) * 180) / Math.PI : field
    if (Math.abs(camera.fov - wide) > 0.02) {
      camera.fov = wide
      camera.updateProjectionMatrix()
    }
    camera.up.copy(up)
    camera.lookAt(look)
    if (tilt) camera.rotateZ(tilt)
    if (beside) {
      // The words have the left of a wide picture and the bottom of a tall one.
      const half = Math.tan((camera.fov * Math.PI) / 360)
      if (camera.aspect > 1) camera.rotateY(Math.atan(half * camera.aspect * 0.4))
      else camera.rotateX(-Math.atan(half * 0.38))
    }
  }
  const above = (v, high) => (v.y = Math.max(v.y, slope.height(v.x, v.z) + high))
  const cam = {
    view: 0,
    cut() {
      fresh = true
      post = undefined
    },
    hit(strength) {
      shake = Math.min(1, shake + strength)
    },
    /** Behind the rider. */
    follow(dt, ride) {
      beside = false
      time += dt
      const { position: p, velocity: v, speed } = ride, pace = Math.hypot(v.x, v.z)
      shake = Math.max(0, shake - dt * 2.2)
      const rough = shake * 0.13 + (ride.mode === 'ride' ? Math.min(0.01, speed * 0.0004) * (1 + ride.powder + ride.skid) : 0), rx = Math.sin(time * 43) * rough, ry = Math.sin(time * 57 + 1) * rough
      const way = pace > 2.5 ? Math.atan2(-v.x, -v.z) : fresh || ride.mode !== 'down' ? ride.yaw : angle
      let turn = (way - angle) % (Math.PI * 2)
      if (turn > Math.PI) turn -= Math.PI * 2
      if (turn < -Math.PI) turn += Math.PI * 2
      angle += turn * (fresh ? 1 : soft(dt, ride.mode === 'air' ? 2.4 : 3.6))
      bank += (clamp(-ride.edge * speed * 0.0042, -0.075, 0.075) - bank) * (fresh ? 1 : soft(dt, 5))
      if (cam.view === 2 && ride.mode !== 'down') {
        const high = 1.45 - 0.5 * Math.max(ride.tuck, ride.crouch)
        camera.position.set(p.x + rx, p.y + high + ry, p.z)
        look.set(p.x - Math.sin(angle) * 10, p.y + high + clamp(v.y * 0.2, -5, 2) - 0.7, p.z - Math.cos(angle) * 10)
        show(mix(68, 82, clamp(speed / 25, 0, 1)), bank * 2.2)
        fresh = false
        return
      }
      const far = (cam.view === 1 ? 7.4 : 4.3) + clamp(speed * 0.035, 0, 1) + (ride.mode === 'air' ? 0.9 : 0), high = cam.view === 1 ? 2.9 : 1.85
      lift = fresh ? p.y : Math.max(p.y - 0.35, lift + (p.y - lift) * soft(dt, 10))
      a.set(p.x + Math.sin(angle) * far, lift + high + clamp(pace * 0.045, 0, 1.1), p.z + Math.cos(angle) * far)
      above(a, 0.8)
      camera.position.copy(a)
      camera.position.x += rx
      camera.position.y += ry
      // Down the slope, over the head of the rider.
      const ahead = 6
      look.set(p.x - Math.sin(angle) * ahead, 0, p.z - Math.cos(angle) * ahead)
      look.y = mix(slope.snow(look.x, look.z), lift - 1.6, 0.5) + 1.75 + (p.y - lift) * 0.4
      fov += (mix(52, 70, clamp((speed - 5) / 20, 0, 1)) - fov) * (fresh ? 1 : soft(dt, 2.6))
      show(fov, bank)
      fresh = false
    },
    /** Before the start: from in front of the rider around to their back. `t` goes from 0 to 1. */
    start(ride, t) {
      beside = false
      const e = t * t * (3 - 2 * t), at = ride.yaw + mix(2.5, 0, e), far = mix(3.4, 4.3, e), { position: p } = ride
      camera.position.set(p.x + Math.sin(at) * far, p.y + mix(1.1, 1.85, e), p.z + Math.cos(at) * far)
      above(camera.position, 0.7)
      look.set(p.x - Math.sin(ride.yaw) * 6 * e, mix(p.y + 1, slope.snow(p.x, p.z - 6) * 0.5 + (p.y - 1.6) * 0.5 + 1.75, e), p.z - Math.cos(ride.yaw) * 6 * e)
      show(mix(44, 52, e))
      fresh = true
      lift = p.y
      angle = ride.yaw
      fov = 52
    },
    /** Around somebody who stands still. */
    stand(ride, t) {
      beside = true
      const at = ride.yaw + Math.PI / 2 - 0.25 + Math.sin(t * 0.22) * 0.5, { position: p } = ride
      camera.position.set(p.x - Math.sin(at) * 4.3, p.y + 1.25, p.z - Math.cos(at) * 4.3)
      above(camera.position, 0.6)
      look.set(p.x, p.y + 1.05, p.z)
      show(42)
    },
    /** Cameras beside the run, one after another. */
    tv(dt, ride) {
      beside = true
      time += dt
      const { position: p } = ride, run = runs[ride.run], now = Math.floor((600 - p.z - 6) / 52)
      if (now !== post) {
        post = now
        fresh = true
        kind = [0, 2, 1, 3, 0, 4][((now % 6) + 6) % 6]
        const z = 600 - 6 - now * 52 - (kind === 1 ? 44 : 30), first = now % 2 ? 1 : -1
        for (const [side, off, high] of [[first, run.half - 3, 0.9], [-first, run.half - 3, 0.9], [first, 4, 1.4], [-first, 4, 1.4], [first, 3, 4]]) {
          place.set(middle(run, z) + side * off, 0, z + side * off * lean(run, z))
          place.y = slope.height(place.x, place.z) + high * (kind === 1 ? 2.4 : 1)
          if ([26, 14, 6].every((d) => slope.clear(place.x, place.y, place.z, middle(run, z + d), slope.height(middle(run, z + d), z + d) + 1, z + d))) break
        }
      }
      const speed = ride.speed, way = speed > 2 ? Math.atan2(-ride.velocity.x, -ride.velocity.z) : ride.yaw
      if (fresh) angle = way
      let turn = (way - angle) % (Math.PI * 2)
      if (turn > Math.PI) turn -= Math.PI * 2
      if (turn < -Math.PI) turn += Math.PI * 2
      angle += turn * soft(dt, 1.6)
      if (kind === 2) {
        // Someone rides in front and films backwards.
        a.set(p.x - Math.sin(angle + 0.38) * 5.2, 0, p.z - Math.cos(angle + 0.38) * 5.2)
        a.y = Math.max(slope.height(a.x, a.z) + 1.1, p.y - 0.8)
        camera.position.lerp(a, fresh ? 1 : soft(dt, 11))
        above(camera.position, 0.5)
        look.copy(p).y += 0.85
        show(46)
      } else if (kind === 3) {
        // A drone beside and above.
        a.set(p.x + Math.sin(angle + 0.95) * 8.5, p.y + 4.6, p.z + Math.cos(angle + 0.95) * 8.5)
        camera.position.lerp(a, fresh ? 1 : soft(dt, 6))
        above(camera.position, 1.6)
        look.copy(p).y += 0.6
        show(44)
      } else if (kind === 4) {
        // Low behind the board.
        a.set(p.x + Math.sin(angle - 0.34) * 3.4, p.y + 0.75, p.z + Math.cos(angle - 0.34) * 3.4)
        camera.position.lerp(a, fresh ? 1 : soft(dt, 14))
        above(camera.position, 0.45)
        b.set(p.x - Math.sin(angle) * 2, p.y + 0.75, p.z - Math.cos(angle) * 2)
        look.copy(b)
        show(60)
      } else {
        camera.position.copy(place)
        a.copy(p).y += 0.85
        look.lerp(a, fresh ? 1 : soft(dt, 15))
        show(clamp((2 * Math.atan(2.1 / Math.max(2, place.distanceTo(p))) * 180) / Math.PI, 13, 60))
      }
      fresh = false
    },
  }
  return cam
}
