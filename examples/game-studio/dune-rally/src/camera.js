import * as THREE from 'three'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), mix = (a, b, t) => a + (b - a) * t
export const views = ['Behind the car', 'On the bonnet', 'Further away']
/** Cameras of the driver, and those of the television. */
export function makeCamera(game, valley) {
  const { camera } = game, place = new THREE.Vector3(), look = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0)
  // The mesas stand up to three kilometres away.
  camera.near = 0.1
  camera.far = 3600
  camera.updateProjectionMatrix()
  let shake = 0, fresh = true, angle = 0, fov = 50, post = -1, lift = 0, time = 0, beside = false
  function show(field, tilt = 0) {
    // On a narrow picture the same width of the scene is seen.
    const wide = camera.aspect < 1.2 ? (2 * Math.atan(Math.tan((field * Math.PI) / 360) * Math.min(1.45, 1.2 / camera.aspect)) * 180) / Math.PI : field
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
      if (camera.aspect > 1) camera.rotateY(Math.atan(half * camera.aspect * 0.42))
      else camera.rotateX(-Math.atan(half * 0.38))
    }
  }
  const cam = {
    view: 0,
    cut() {
      fresh = true
      post = -1
    },
    hit(strength) {
      shake = Math.min(1, shake + strength)
    },
    /** What the driver sees. */
    drive(dt, car) {
      beside = false
      time += dt
      const { position: p, nose, velocity: v } = car, speed = Math.abs(car.speed)
      shake = Math.max(0, shake - dt * 2.4)
      const rough = shake * 0.16 + (car.down ? Math.min(0.012, speed * 0.0004) * (car.ground === 'road' ? 1 : 2) : 0), rx = Math.sin(time * 47) * rough, ry = Math.sin(time * 61 + 1) * rough
      if (cam.view === 1) {
        a.set(rx * 0.5, 1.22 + ry * 0.6, -0.62).applyQuaternion(car.object.quaternion).add(p)
        b.set(rx, 0.82, -14).applyQuaternion(car.object.quaternion).add(p)
        camera.position.copy(a)
        look.copy(b)
        camera.up.set(0, 1, 0)
        up.set(0, 1, 0).applyQuaternion(car.object.quaternion)
        show(66)
        up.set(0, 1, 0)
        fresh = true
        return
      }
      // The camera hangs behind the way the car goes, not behind its nose, so that a slide is seen.
      const way = speed > 3 && car.speed > 0 ? Math.atan2(-(v[0] * 0.45 + nose.x * speed * 0.55), -(v[2] * 0.45 + nose.z * speed * 0.55)) : Math.atan2(-nose.x, -nose.z)
      let turn = (way - angle) % (Math.PI * 2)
      if (turn > Math.PI) turn -= Math.PI * 2
      if (turn < -Math.PI) turn += Math.PI * 2
      if (fresh) turn = way - angle
      angle += turn * (fresh ? 1 : 1 - Math.exp(-dt * 4.6))
      const far = (cam.view ? 9.4 : 5.9) + Math.min(1.5, speed * 0.035), high = cam.view ? 3.7 : 2.15
      // Jumps lift the car out of the middle of the picture.
      lift = fresh ? p.y : lift + (p.y - lift) * (1 - Math.exp(-dt * 7))
      a.set(p.x + Math.sin(angle) * far, lift + high, p.z + Math.cos(angle) * far)
      a.y = Math.max(a.y, valley.height(a.x, a.z) + 0.75)
      camera.position.copy(a)
      camera.position.x += rx
      camera.position.y += ry
      look.set(p.x - Math.sin(angle) * 4.5, mix(lift, p.y, 0.5) + (cam.view ? 1.1 : 1.05), p.z - Math.cos(angle) * 4.5)
      fov += (mix(47, 64, clamp(speed / 34, 0, 1)) - fov) * (fresh ? 1 : Math.min(1, dt * 3))
      show(fov, clamp(turn * 0.05, -0.03, 0.03))
      fresh = false
    },
    /** Before the start: from the front of the car around to its back. `t` goes from 0 to 1. */
    grid(car, t) {
      beside = false
      const e = t * t * (3 - 2 * t), way = Math.atan2(-car.nose.x, -car.nose.z), at = way + mix(2.55, 0, e), far = mix(5.2, 5.9, e), { position: p } = car
      camera.position.set(p.x + Math.sin(at) * far, 0, p.z + Math.cos(at) * far)
      camera.position.y = Math.max(p.y + mix(0.75, 2.15, e), valley.height(camera.position.x, camera.position.z) + 0.4)
      look.set(p.x - Math.sin(way) * 4.5 * e, p.y + mix(0.7, 1.05, e), p.z - Math.cos(way) * 4.5 * e)
      show(mix(38, 47, e))
      fresh = true
    },
    /** Cameras beside the road, one after another. `i` is the place of the car on the road. */
    tv(dt, object, route, i) {
      beside = true
      time += dt
      const p = object.position, now = Math.floor((i + 3) / 26), kind = [0, 2, 1, 0, 3, 1][now % 6]
      if (now !== post) {
        post = now
        const k = Math.floor(clamp(now * 26 + (kind === 0 ? 13 : 17), 2, route.count - 2)), way = route.heading[k], inside = Math.sign(route.bend[k] || 1) * (now % 4 === 3 ? -1 : 1)
        // The first place from where one sees the car come and go.
        for (const [side, off, high] of kind === 1 ? [[inside, 13, 4.2], [-inside, 13, 4.2], [inside, 7, 3], [-inside, 7, 3], [inside, 4.6, 5.5]] : [[inside, 6.4, 0.62], [-inside, 6.4, 0.62], [inside, 4.8, 0.9], [-inside, 4.8, 0.9], [inside, 4.6, 2.6]]) {
          place.set(route.x[k] - Math.cos(way) * side * off, 0, route.z[k] + Math.sin(way) * side * off)
          place.y = valley.height(place.x, place.z) + high
          const seen = [k - 12, k - 5, k + 5].every((i) => {
            const j = clamp(i, 0, route.count - 1), x = route.x[j], z = route.z[j]
            return valley.clear(place.x, place.y, place.z, x, valley.height(x, z) + 1, z)
          })
          if (seen) break
        }
        angle = Math.atan2(-(route.x[Math.min(route.count - 1, k + 4)] - route.x[k]), -(route.z[Math.min(route.count - 1, k + 4)] - route.z[k]))
        fresh = true
      }
      if (kind === 2) {
        // From a helicopter.
        const way = route.between(route.heading, i)
        if (fresh) angle = way
        let turn = (way - angle) % (Math.PI * 2)
        if (turn > Math.PI) turn -= Math.PI * 2
        if (turn < -Math.PI) turn += Math.PI * 2
        angle += turn * Math.min(1, dt * 1.4)
        a.set(p.x + Math.sin(angle + 0.7) * 13, p.y + 7.5, p.z + Math.cos(angle + 0.7) * 13)
        a.y = Math.max(a.y, valley.height(a.x, a.z) + 2)
        camera.position.lerp(a, fresh ? 1 : Math.min(1, dt * 4))
        look.copy(p).y += 0.7
        show(42)
      } else if (kind === 3) {
        // Low beside the front wheel.
        a.set(1.75, 0.62 + Math.sin(time * 41) * 0.006, 1.5).applyQuaternion(object.quaternion).add(p)
        camera.position.copy(a)
        b.set(0.55, 0.62, -3.2).applyQuaternion(object.quaternion)
        look.copy(p).add(b)
        show(58)
      } else {
        camera.position.copy(place)
        a.copy(p).y += 0.7
        look.lerp(a, fresh ? 1 : Math.min(1, dt * 14))
        show(clamp((2 * Math.atan(3.4 / Math.max(3, place.distanceTo(p))) * 180) / Math.PI, 17, 62))
      }
      fresh = false
    },
  }
  return cam
}
