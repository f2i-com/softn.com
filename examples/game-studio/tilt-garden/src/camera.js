import * as THREE from 'three'

const p = new THREE.Vector3(), a = new THREE.Vector3(), up = new THREE.Vector3(), quarter = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2)
/**
 * The camera belongs to the room: it stays where it is while the tray leans under it. With `all`, everything on
 * the tray counts, and on an upright screen the camera looks from the right end of the tray, so that it fits.
 */
export function makeCamera(game) {
  const cam = { x: 0, z: 0, near: 0, side: false, shake: 0, focus: 24, clock: 0 }
  /** What the hands mean on the screen, as a lean of the tray. */
  cam.ways = (x, z) => (cam.side ? [z, -x] : [x, z])
  cam.step = (dt, { turn, ball, title, all }) => {
    const c = game.camera, wide = c.aspect, t = Math.tan(((c.fov / 2) * Math.PI) / 180), side = !!all && wide < 0.85, ease = dt && side === cam.side ? 1 - Math.exp(-dt * 3) : 1, [halfX, halfZ] = side ? [6.7, 9.8] : [10.3, 6.6]
    cam.side = side
    cam.clock += dt
    // The whole tray if a marble is then still large enough to be followed, or a part of it.
    const whole = side ? Math.max(14.6 / (2 * t * wide), 20 / (2 * t)) : Math.max(22 / (2 * t * wide), 14 / (2 * t)), far = Math.min(whole, side ? whole : title ? Math.max(23, 11 / (2 * t * wide)) : Math.max(24, 8.4 / (2 * t * Math.min(wide, 1)))), part = Math.max(0, 1 - far / whole)
    const reachX = Math.max(0, halfX - far * t * wide), reachZ = Math.max(0, halfZ - far * t * 0.86), want = title ? [2.4 * Math.sin(cam.clock * 0.07) - 1, 0.6] : [ball.x, ball.z]
    cam.x += (Math.min(reachX, Math.max(-reachX, want[0])) - cam.x) * ease
    cam.z += (Math.min(reachZ, Math.max(-reachZ, want[1])) - cam.z) * ease
    cam.far = cam.far === undefined ? far : cam.far + (far - cam.far) * ease
    const high = title ? 0.72 : 0.94 + part * 0.1, round = title ? 0.16 * Math.sin(cam.clock * 0.05) : 0
    a.set(cam.x, title ? 0.2 : 0, cam.z + (title ? 2.6 : 0.6))
    p.set(Math.sin(round) * Math.cos(high), Math.sin(high), Math.cos(round) * Math.cos(high)).multiplyScalar(cam.far).add(a)
    cam.shake = Math.max(0, cam.shake - dt * 2.5)
    p.y += Math.sin(cam.clock * 60) * cam.shake * 0.05
    if (side) {
      p.applyQuaternion(quarter)
      a.applyQuaternion(quarter)
    }
    // From the room into the space of the tray.
    const back = turn.clone().invert()
    c.position.copy(p).applyQuaternion(back)
    c.up.copy(up.set(0, 1, 0)).applyQuaternion(back)
    c.lookAt(a.applyQuaternion(back))
    const sharp = title ? cam.far : c.position.distanceTo(a.set(ball.x, 0.2, ball.z))
    cam.focus += (sharp - cam.focus) * ease
    game.setLens?.({ focusDistance: Math.round(cam.focus * 20) / 20 })
  }
  return cam
}
