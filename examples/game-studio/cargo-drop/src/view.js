import * as THREE from 'three'
import { raft as float_, ship as hull } from './harbour.js'

export const views = ['From the quay', 'From the cabin', 'Along the ship']
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), eye = new THREE.Vector3(), at = new THREE.Vector3(), from = new THREE.Vector3(), look = new THREE.Vector3()
/** What the title page shows, one after the other: from, to, both over some seconds, and the angle. */
const shots = [
  [[-15, 5, 15], [-11, 8, 16], [2, 5, -9], [2, 4, -9], 46],
  [[33, 9, -38], [22, 11, -42], [2, 7, -9], [0, 7, -9], 40],
  [[-3, 2.4, 11.5], [4, 3.6, 12.5], [-1, 2.8, 2], [1, 3.6, 0], 50],
  [[15, 13, 14], [11, 17, 9], [0, 4, -8], [0, 3, -8], 46],
]
const each = 11
export function makeView(game, crane, stow) {
  const { camera } = game
  let shake = 0, clock = 0, was = ''
  const view = {
    kind: 0,
    /** How dark the picture is between two shots. */
    dark: 0,
    hit(much) {
      shake = Math.min(1, shake + much)
    },
    /** `scene` is title, ship, raft or sail. */
    step(dt, scene) {
      clock += dt
      const o = crane.object.position, tall = camera.aspect < 0.8, foot = clamp(crane.foot, -2, 18), cut = was !== scene + (scene === 'title' ? Math.floor(clock / each) % shots.length : view.kind)
      let fov = 46, soft = 2.6
      view.dark = 0
      if (scene === 'title') {
        const [a, b, c, d, angle] = shots[Math.floor(clock / each) % shots.length], t = (clock % each) / each
        eye.set(...a).lerp(at.set(...b), t)
        at.set(...c).lerp(look.set(...d), t)
        // Words stand at the left, or below.
        if (!tall) at.x -= 3
        else at.y -= 5
        fov = tall ? angle * 1.45 : angle
        view.dark = clamp(1 - Math.min(clock % each, each - (clock % each)) / 0.35, 0, 1)
        soft = 1e3
      } else if (scene === 'sail') {
        eye.set(crane.x - 1, 6.5, tall ? 16 : 9.4)
        at.set(crane.x + Math.min(60, stow.ship.away) * 0.7 - (tall ? 0 : 6), 4.5, hull.z)
        fov = tall ? 66 : 48
        soft = 1.4
      } else if (view.kind === 1) {
        eye.set(crane.x, 20.4, crane.z + 5.2)
        at.set(o.x * 0.4 + crane.x * 0.6, Math.min(foot, 12) - 4, o.z * 0.4 + crane.z * 0.6 - 0.6)
        fov = tall ? 72 : 54
        soft = 7
      } else if (view.kind === 2) {
        const z = clamp(o.z, -16, 3)
        eye.set(crane.x + (tall ? 25 : 20), Math.max(10.5, foot * 0.7 + 8), z + 3.5)
        at.set(crane.x - 1, foot * 0.62 + 0.6, z - 0.5)
        fov = tall ? 56 : 44
      } else if (scene === 'raft') {
        const high = foot * 0.55 + float_.deck * 0.3
        eye.set(crane.x * 0.5 + (tall ? 4 : 6.5), 7.5 + high * 0.75, tall ? 9 : 8.5)
        at.set(crane.x * 0.5, (tall ? -3 : 1) + high * 0.8, -8.5 + clamp(crane.z + 9, 0, 9) * 0.3)
        fov = tall ? 62 : 48
      } else {
        // Between the legs on the land side, which stay out of the picture.
        // Upright, the thumbs have the lower third of the picture, so that the quay lies above it.
        eye.set(crane.x + 0.7, (tall ? 13 : 10.5) + foot * 0.36, tall ? 21 : 18.4)
        at.set(crane.x, foot * 0.42 - (tall ? 5 : 0), (tall ? -5 : -8) + clamp(crane.z + 9, 0, 14) * 0.42)
        fov = tall ? 64 : 45
      }
      const k = cut ? 1 : 1 - Math.exp(-dt * soft)
      was = scene + (scene === 'title' ? Math.floor(clock / each) % shots.length : view.kind)
      if (cut) shake = 0
      from.lerp(eye, k)
      view.at ??= at.clone()
      view.at.lerp(at, k)
      camera.fov += (fov - camera.fov) * k
      camera.near = 0.3
      camera.far = 1500
      camera.updateProjectionMatrix()
      shake = Math.max(0, shake - dt * 2.6)
      const wave = shake * shake * 0.24
      camera.position.set(from.x + Math.sin(clock * 61) * wave, from.y + Math.sin(clock * 73 + 1) * wave, from.z)
      camera.lookAt(view.at)
    },
    /** The title starts with its first shot. */
    begin() {
      clock = 0
      was = ''
    },
  }
  return view
}
