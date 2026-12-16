import { layout } from './layout.js'

export const X = (i) => ((i % 32) - 8) * 2,
  Z = (i) => ((i >> 5) - 12) * 2
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
export function camera(g) {
  const cam = g.camera
  const tilt = 0.76,
    up = Math.sin(tilt),
    side = Math.cos(tilt)
  let x = 2,
    z = 0,
    yaw = 0.52,
    h = 19,
    w = 0,
    v = 0,
    px = 1,
    a,
    b
  function sync() {
    w = Math.max(1, window.innerWidth)
    v = Math.max(1, window.innerHeight)
    px = v / h
    a = Math.cos(yaw)
    b = Math.sin(yaw)
    cam.position.set(x + 60 * side * b, 60 * up, z + 60 * side * a)
    cam.lookAt(x, 0, z)
    cam.left = -w / (2 * px)
    cam.right = -cam.left
    cam.top = h / 2
    cam.bottom = -h / 2
    cam.updateProjectionMatrix()
  }
  function screen(X, Z, Y = 0) {
    return [
      w / 2 + ((X - x) * a - (Z - z) * b) * px,
      v / 2 + (((X - x) * b + (Z - z) * a) * up - Y * side) * px,
    ]
  }
  function ground(u, t) {
    const dx = (u - w / 2) / px,
      dz = (t - v / 2) / px / up
    return [x + dx * a + dz * b, z - dx * b + dz * a]
  }
  function pick(u, t, heights) {
    const [gx, gz] = ground(u, t)
    if (!Number.isFinite(gx + gz)) return -1
    let i = Math.round(gx / 2) + 8,
      j = Math.round(gz / 2) + 12
    let hit = i < 0 || i > 31 || j < 0 || j > 23 ? -1 : i + j * 32
    if (!heights) return hit
    // Walk from the floor towards the eye, crossing a grid edge at each
    // iteration. The last intersected basalt column owns this pixel. This
    // includes its visible side as well as its top, at every quarter turn.
    const dx = (b * side) / up,
      dz = (a * side) / up,
      sx = Math.sign(dx),
      sz = Math.sign(dz)
    let tx = ((i - 8) * 2 + sx - gx) / dx,
      tz = ((j - 12) * 2 + sz - gz) / dz
    for (let y = 0; y < 5.5; ) {
      if (i >= 0 && i < 32 && j >= 0 && j < 24 && heights[i + j * 32] > y) hit = i + j * 32
      if (tx < tz) {
        i += sx
        y = tx
        tx += 2 / Math.abs(dx)
      } else {
        j += sz
        y = tz
        tz += 2 / Math.abs(dz)
      }
    }
    return hit
  }
  function pan(dx, dy, revealing = false) {
    const [u, t] = ground(w / 2 - dx, v / 2 - dy)
    // A tall bottom sheet can cover even the centre of a zoomed-out mine.
    // Allow the brief extra room needed to reveal an edge tile, then let the
    // next pan move back in bounds without snapping the camera.
    x = revealing ? u : clamp(u, Math.min(-16, x), Math.max(46, x))
    z = revealing ? t : clamp(t, Math.min(-24, z), Math.max(22, z))
    sync()
  }
  function zoom(r, u = w / 2, t = v / 2) {
    const [X, Z] = ground(u, t)
    h = clamp(h * r, 7, Math.max(90, h))
    sync()
    const [sx, sy] = screen(X, Z)
    pan(u - sx, t - sy)
  }
  function focus(i, height = h, offset = 0, top = 0) {
    x = X(i)
    z = Z(i)
    h = height
    sync()
    pan(offset, top)
  }
  // Keep the working tile clear of the inspector and controls. Leave the
  // camera alone while a finger is drawing, including the first tap of a drag.
  function reveal(i, panel = true) {
    if (!Number.isInteger(i) || i < 0 || i >= 768) return
    const tab = typeof panel === 'string' ? panel : panel ? 'dig' : ''
    const { left, right, top, bottom } = layout(w, v, tab)
    const [u, t] = screen(X(i), Z(i))
    const pad = Math.max(0, Math.min(23, px, (right - left) / 2, (bottom - top) / 2))
    const dx = clamp(u, left + pad, right - pad) - u
    const dy = clamp(t, top + pad, bottom - pad) - t
    if (Math.abs(dx) + Math.abs(dy) > 0.5) pan(dx, dy, true)
  }
  sync()
  return {
    sync,
    screen,
    ground,
    pick,
    pan,
    zoom,
    focus,
    reveal,
    rotate(dir) {
      yaw += (dir * Math.PI) / 2
      sync()
    },
    get scale() {
      return px
    },
    get height() {
      return h
    },
    resize() {
      if (w !== window.innerWidth || v !== window.innerHeight) {
        sync()
        return true
      }
    },
  }
}
