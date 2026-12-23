import * as THREE from 'three'

export const views = ['Whole table', 'Close', 'From above']
const deg = Math.PI / 180, look = new THREE.Vector3(), eye = new THREE.Vector3(), at = new THREE.Vector3(), from = new THREE.Vector3()
/** Where a camera must stand so that the points fill the picture: at an angle, `lift` in degrees. */
function frame(points, lift, fov, aspect, sides = [0.97, 0.95]) {
  const c = Math.cos(lift * deg), s = Math.sin(lift * deg), up = Math.tan((fov * deg) / 2), wide = up * aspect
  let far = 14, z = 0
  for (let n = 0; n < 40; n++) {
    let low = 9, top = -9, side = 0
    for (const [px, py, pz] of points) {
      // Away from the middle: depth into the picture, and height in it.
      const dy = py, dz = pz - z, deep = far - dy * s - dz * c, v = (dy * c - dz * s) / deep
      low = Math.min(low, v / up)
      top = Math.max(top, v / up)
      side = Math.max(side, Math.abs(px) / deep / wide)
    }
    const middle = (low + top) / 2, need = Math.max((top - low) / 2 / sides[1], side / sides[0])
    far *= 1 + (need - 1) * 0.7
    // Along the table, because the camera looks at its wood.
    z -= (middle * up * far) / s
  }
  return { eye: [0, far * s, z + far * c], at: [0, 0, z] }
}
const corners = [[-2.85, 0.7, 5.95], [2.85, 0.7, 5.95], [-3, 2.35, -5.6], [3, 2.35, -5.6]]
export function makeCamera(game) {
  const { camera } = game
  let ratio = 0, whole, above, shake = 0, cutTo = null, cutFor = 0, clock = 0
  const cam = {
    view: 0,
    /** Room that words take at the left of the picture, from 0 to 1. */
    left: 0,
    /** A moment that is shown from near by, for some seconds. */
    show(shot, seconds) {
      cutTo = shot
      cutFor = seconds
      clock = 0
    },
    free() {
      cutFor = 0
    },
    get cut() {
      return cutFor > 0
    },
    hit(much) {
      shake = Math.min(1, shake + much)
    },
    step(dt, title, ball) {
      clock += dt
      if (Math.abs(camera.aspect - ratio) > 1e-3) {
        ratio = camera.aspect
        whole = frame(corners, ratio < 0.8 ? 60 : 48, 38, ratio)
        above = frame([[-2.85, 0.7, 5.95], [2.85, 0.7, 5.95], [-2.85, 0.7, -5.4], [2.85, 0.7, -5.4]], 80, 38, ratio)
      }
      let fov = 38, soft = 6
      cutFor -= dt
      if (cutFor > 0) {
        // Round the roof of the garage.
        const a = cutTo.turn + clock * cutTo.speed
        eye.set(cutTo.x + Math.sin(a) * cutTo.far, cutTo.y + cutTo.high, cutTo.z + Math.cos(a) * cutTo.far)
        at.set(cutTo.x, cutTo.y, cutTo.z)
        fov = 32
        soft = clock < 0.05 ? 1e3 : 5
      } else if (title) {
        const t = clock * 0.09, narrow = ratio < 0.8
        eye.set(Math.sin(t) * 2.2 - (narrow ? 0 : 1.6), 7.6 + Math.sin(t * 1.7) * 1.2, 7.6 + Math.cos(t * 1.3) * 0.7)
        at.set(narrow ? 0 : -2.9, 0, narrow ? 1.6 : -0.5)
        fov = narrow ? 62 : 46
        soft = 3
      } else {
        const pose = cam.view === 2 ? above : whole
        eye.set(...pose.eye)
        at.set(...pose.at)
        if (cam.view === 1) {
          const z = Math.min(2.7, Math.max(-1.7, ball ?? 2.7)), near = ratio < 0.8 ? 1.75 : 1
          eye.set(0, 5.6 * near, z + 5.3 * near)
          at.set(0, 0, z + 0.2)
          soft = 3.2
        }
      }
      const k = 1 - Math.exp(-dt * soft)
      if (!cam.ready) {
        cam.ready = true
        from.copy(eye)
        look.copy(at)
        camera.fov = fov
      }
      from.lerp(eye, k)
      look.lerp(at, k)
      if (Math.abs(camera.fov - fov) > 0.01) camera.fov += (fov - camera.fov) * k
      camera.near = 0.2
      camera.far = 90
      camera.updateProjectionMatrix()
      shake = Math.max(0, shake - dt * 4)
      camera.position.copy(from)
      const wave = shake * shake * 0.1
      camera.position.x += Math.sin(clock * 71) * wave
      camera.position.z += Math.cos(clock * 63) * wave
      camera.lookAt(look)
    },
  }
  return cam
}
