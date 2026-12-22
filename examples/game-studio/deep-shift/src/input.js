import { MACHINES } from './scenario.js'
import { clamp, X, Z } from './camera.js'
import { layout } from './layout.js'

// Fill any skipped samples with cardinal steps, even on a slow phone.
export function stroke(cells, to) {
  if (!Number.isInteger(to) || to < 0 || to >= 768) return
  if (!cells.length) {
    cells.push(to)
    return
  }
  let from = cells[cells.length - 1]
  const x = (to % 32) - (from % 32),
    z = (to >> 5) - (from >> 5)
  let col = 0,
    row = 0
  while (from !== to) {
    // Visit each edge crossed by the segment between two sample centres.
    if ((2 * col + 1) * Math.abs(z) < (2 * row + 1) * Math.abs(x)) {
      from += Math.sign(x)
      col++
    } else {
      from += 32 * Math.sign(z)
      row++
    }
    // Returning across the stroke rewinds it, keeping later cells connected.
    const earlier = cells.indexOf(from)
    if (earlier >= 0) cells.length = earlier + 1
    else cells.push(from)
  }
}

export function adjacent(a, b) {
  return Math.abs((b % 32) - (a % 32)) + Math.abs((b >> 5) - (a >> 5)) <= 1
}

export function controls(view, act, state, heights, objects) {
  const canvas = document.getElementById('view')
  canvas.style.touchAction = 'none'
  const pointers = new Map()
  let gesture
  const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y)
  const position = (e) => ({ x: e.clientX, y: e.clientY })
  const inside = ({ x, y }) => x >= 0 && x < window.innerWidth && y >= 0 && y < window.innerHeight

  function select({ x, y }) {
    const u = state()
    if (!inside({ x, y })) return -1
    if (u.tool === 'inspect') {
      // The raised cab, service bays and boom project beyond the ground tile.
      // Test their silhouettes before the slabs behind them.
      const extra = gesture.touch ? Math.min(5, view.scale * 0.24) : 0
      let near = 0.78 * view.scale + extra,
        truck = -1
      for (const t of u.s.trucks) {
        const p = objects.get(t.id).position
        const [a, b] = view.screen(p.x, p.z, 0.57)
        const d = Math.hypot(a - x, b - y)
        if (d < near) {
          near = d
          truck = Math.round(p.x / 2) + 8 + (Math.round(p.z / 2) + 12) * 32
        }
      }
      if (truck >= 0) return truck
      const targets = [
        [u.s.map.a, 1.7],
        [u.s.map.b, 1.7],
        [MACHINES.lift, 3],
        [MACHINES.depot, 1.1],
        [MACHINES.reactor, 1.7],
        [MACHINES.belt, 0.52],
        [MACHINES.crusher, 1.48],
      ]
      for (const gen of u.s.generators) targets.push([gen.cell, 1.1])
      for (const [tile, height] of targets) {
        const [a, b] = view.screen(X(tile), Z(tile))
        const d = (b - y) / view.scale
        if (Math.abs(x - a) < 0.76 * view.scale + extra && d >= -0.22 && d < height * 0.72 + 0.22)
          return tile
      }
    }
    return view.pick(x, y, heights)
  }
  function discard() {
    const u = state()
    if (gesture && gesture.tool !== 'inspect' && gesture.tool === u.tool) {
      u.plan = []
      u.planName = ''
      u.sel = -1
      u.dirty = true
    }
  }
  function reset() {
    discard()
    pointers.clear()
    gesture = null
  }
  function paint(p, first = false) {
    const u = state()
    // Pointer capture can keep producing samples over the HUD or sheet.
    // Never drag a hidden extra row into the order as the finger lifts.
    if (!first && gesture.bounds) {
      const { left, right, top, bottom } = gesture.bounds
      if (p.x < left || p.x > right || p.y < top || p.y > bottom) return
    }
    const i = select(p)
    if (first) {
      // Tap adjacent cells to extend a custom cut. Tapping elsewhere or
      // touching a suggested route starts a new preview without placing it.
      const end = u.plan[u.plan.length - 1]
      if (!(gesture.touch && u.tool === 'dig' && !u.planName && i >= 0 && adjacent(end, i)))
        discard()
    }
    if (i < 0) return
    if (!first && i === u.sel) return
    u.planName = ''
    if (u.tool === 'dig') stroke(u.plan, i)
    else u.plan = [i]
    u.sel = i
    u.dirty = true
  }
  canvas.addEventListener('pointerdown', (e) => {
    const u = state()
    if (u.menu || e.button > 0) return
    const p = position(e)
    if (!inside(p)) return
    if (pointers.has(e.pointerId)) reset()
    pointers.set(e.pointerId, p)
    if (pointers.size > 1) {
      gesture.pinch = true
      discard()
      return
    }
    const touch = e.pointerType === 'touch' || e.pointerType === 'pen'
    gesture = {
      start: p, last: p, tool: u.tool, touch, drag: false, pinch: false,
      bounds: touch ? layout(window.innerWidth, window.innerHeight, u.tool) : null,
    }
    if (u.tool !== 'inspect') paint(p, true)
  })
  function move(e) {
    const prev = pointers.get(e.pointerId)
    if (!prev) return
    const u = state()
    if (u.menu || u.tool !== gesture.tool) return reset()
    const p = position(e)
    pointers.set(e.pointerId, p)
    if (gesture.pinch) {
      if (pointers.size !== 2) return
      const [a, b] = Array.from(pointers.values())
      const other = a === p ? b : a
      // Anchor the zoom at the OLD centroid before applying its translation.
      // A small floor keeps crossing fingers from exploding the zoom factor.
      const ratio = Math.max(24, distance(prev, other)) / Math.max(24, distance(p, other))
      if (ratio !== 1) view.zoom(ratio, (prev.x + other.x) / 2, (prev.y + other.y) / 2)
      view.pan((p.x - prev.x) / 2, (p.y - prev.y) / 2)
      u.dirty = true
      return
    }
    const { start, last, touch, tool } = gesture
    const tolerance = touch ? (tool === 'inspect' ? 9 : Math.min(view.scale * 0.6, 7)) : 4
    if (!gesture.drag && distance(p, start) < tolerance) return
    gesture.drag = true
    if (tool === 'inspect') {
      view.pan(p.x - last.x, p.y - last.y)
      u.dirty = true
    } else paint(p)
    gesture.last = p
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointercancel', (e) => {
    if (!pointers.delete(e.pointerId)) return
    discard()
    if (pointers.size) gesture.pinch = true
    else gesture = null
  })
  window.addEventListener('pointerup', (e) => {
    const prev = pointers.get(e.pointerId)
    if (!prev) return
    const u = state()
    if (u.menu || u.tool !== gesture.tool) return reset()
    // Some hosts coalesce an entire short swipe into down and up events.
    if (!gesture.pinch && distance(prev, position(e)) > 0) move(e)
    pointers.delete(e.pointerId)
    if (pointers.size) return
    const { pinch, drag, start, tool, touch } = gesture
    const tile = !pinch && !drag && tool === 'inspect' ? select(start) : -1
    gesture = null
    if (pinch) return
    if (tool === 'inspect' && !drag) act('select', tile)
    if (touch && tool !== 'inspect' && u.sel >= 0) {
      view.reveal(u.sel)
      u.dirty = true
    }
  })
  canvas.addEventListener('wheel', (e) => {
    if (state().menu) return
    e.preventDefault()
    if (gesture) return
    view.zoom(Math.exp(clamp(e.deltaY, -250, 250) * 0.0013), e.clientX, e.clientY)
    state().dirty = true
  })
  window.addEventListener('keydown', (e) => {
    if (
      e.repeat ||
      e.isComposing ||
      e.targetEditable ||
      e.target?.isContentEditable ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName)
    )
      return
    const key = e.key.toLowerCase()
    const action = {
      d: 'dig',
      b: 'build',
      f: 'fleet',
      i: 'inspect',
      q: 'left',
      e: 'right',
      home: 'home',
      ' ': 'pause',
      1: '1',
      2: '2',
      3: '4',
      escape: 'cancel',
      enter: 'enter',
      p: 'menu',
      '+': 'in',
      '-': 'out',
    }[key]
    if (action) {
      e.preventDefault()
      if (gesture && action === 'enter') return
      if (gesture) reset()
      act(action)
    }
  })
  function suspend() {
    reset()
    act('suspend')
  }
  window.addEventListener('blur', suspend)
  canvas.addEventListener('softn:pause', suspend)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) suspend()
  })
  return reset
}
