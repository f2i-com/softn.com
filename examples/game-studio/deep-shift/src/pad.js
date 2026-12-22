import { clamp, X, Z } from './camera.js'
import { hint } from './hud.js'
import { adjacent, stroke } from './input.js'
import { layout } from './layout.js'

/** What is printed on the buttons that only this game uses. The SDK names the others. */
export const printed = {
  back: 'B / Circle',
  speed: 'Y / Triangle',
  pause: 'View / Share',
  zoom: 'LT / L2 and RT / R2',
  turn: 'LB / L1 and RB / R1',
}
const ways = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }
const direct = {
  north: 'speed',
  select: 'pause',
  start: 'menu',
  'left-shoulder': 'left',
  'right-shoulder': 'right',
  'left-trigger': 'out',
  'right-trigger': 'in',
  'left-stick': 'home',
  'right-stick': 'overview',
}

/** The button that lies that way from this one, or -1. Without measures the next in their order. */
export function toward(boxes, from, dx, dy) {
  const a = boxes[from]
  if (!a?.width) return (from + dx + dy + boxes.length) % boxes.length
  let best = -1,
    least = Infinity
  boxes.forEach((b, i) => {
    const x = b.x + b.width / 2 - a.x - a.width / 2,
      y = b.y + b.height / 2 - a.y - a.height / 2
    const ahead = x * dx + y * dy,
      aside = Math.abs(x * dy + y * dx)
    // What lies straight ahead, by however little, comes before anything beside it.
    const straight = dy ? 2 * aside < a.width + b.width : 2 * aside < a.height + b.height
    const cost = ahead + (straight ? 0.2 * aside : 1e4 + 3 * aside)
    if (b.width && ahead > 4 && cost < least) {
      least = cost
      best = i
    }
  })
  return best
}

/** A gamepad for the mine. The left stick moves a marker from tile to tile, and in a menu
 * from choice to choice. The d-pad goes through the buttons on the screen. */
export function gamepad(g, view, act, state, draw, heights) {
  let mark,
    on = false,
    ring = '',
    panel = '',
    x = X(396),
    z = Z(396),
    drawing = false,
    leaning = '',
    again = 0,
    page = 0,
    placed = ''
  const asked = new Set()
  /** The choice that each menu was left with. */
  let left = {}
  const tile = () => Math.round(x / 2) + 8 + (Math.round(z / 2) + 12) * 32

  function first(list, u) {
    if (u.menu) {
      const safe = u.menu === 'confirm' && u.next !== 'resume' ? 'opt-no' : left[u.menu]
      return (list.find((b) => b.id === safe) || list[0])?.id || ''
    }
    const inside = list.filter((b) => b.panel)
    if (u.tab) return (inside.find((b) => b.id === 'confirm') || inside[0])?.id || ''
    return (list.find((b) => b.id === 'hint') || list[0])?.id || ''
  }
  function to(id) {
    const u = state()
    ring = id
    if (u.menu && id) left[u.menu] = id
    u.dirty = true
    if (id) draw.reveal(id)
  }
  function step(dx, dy) {
    const u = state(),
      list = draw.buttons()
    if (u.menu === 'help') {
      page = clamp(page + dx + dy, 0, 5)
      draw.reveal(page < 5 ? 'tip' + page : ring)
      return
    }
    if (!list.length) return
    const from = list.findIndex((b) => b.id === ring)
    if (from < 0) return to(first(list, u))
    let next = toward(list.map((b) => b.node.getBoundingClientRect()), from, dx, dy)
    if (next < 0 && u.menu) next = (from + dx + dy + list.length) % list.length
    if (next >= 0) to(list[next].id)
  }
  function choose() {
    const u = state(),
      list = draw.buttons()
    const id = ring || first(list, u)
    const button = list.find((b) => b.id === id)
    if (button) act(button.action)
  }
  function paint(begun) {
    const u = state(),
      i = tile()
    if (u.tool === 'inspect') {
      if (!begun) return
      // A truck is seldom in the middle of a tile.
      const t = u.s.trucks.find((t) => {
        const p = g.objects.get(t.id).position
        return Math.hypot(p.x - X(i), p.z - Z(i)) < 1.6
      })
      const p = t && g.objects.get(t.id).position
      act('select', p ? Math.round(p.x / 2) + 8 + (Math.round(p.z / 2) + 12) * 32 : i)
      return
    }
    if (!begun && i === u.sel) return
    const last = u.plan[u.plan.length - 1]
    if (u.tool === 'build' || (begun && (u.planName || !adjacent(last, i)))) u.plan = [i]
    else stroke(u.plan, i)
    u.planName = ''
    u.sel = i
    u.dirty = true
  }

  /** A button has gone down. True keeps it from the SDK, which has a pause of its own. */
  function press(button) {
    const u = state()
    if (!u) return false
    const fresh = !on,
      way = ways[button]
    hold(true)
    if (way) {
      // The first press shows where one is.
      if (!fresh || !u.menu) step(...way)
      return true
    }
    if (u.menu) {
      const full = u.menu === 'title' || u.menu === 'end'
      if (button === 'south' || (button === 'start' && full)) choose()
      else if (!full && (button === 'east' || button === 'start')) act('back')
      return true
    }
    if (button === 'south') {
      if (ring) {
        choose()
        return true
      }
      drawing = true
      paint(true)
      return false
    }
    if (button === 'east') {
      if (u.tab || u.plan.length || u.tool !== 'inspect') act('cancel')
      to('')
      return true
    }
    if (button === 'west') {
      act(u.plan.length ? 'confirm' : hint(u.s)[1])
      // A panel to choose from opened. With a plan or a tool the marker goes on.
      to(u.tab && u.tool === 'inspect' ? 'panel' : '')
      return true
    }
    const action = direct[button]
    if (action) act(action === 'speed' ? String(u.speed === 4 ? 1 : u.speed * 2) : action)
    return true
  }
  function hold(now) {
    if (on === now) return
    on = now
    if (!mark) {
      mark = document.createElement('div')
      mark.id = 'ds-mark'
      mark.style.cssText =
        'position:absolute;left:-50px;top:-50px;width:100px;height:100px;box-sizing:border-box;border:3px solid;display:none'
      document.getElementById('shift').appendChild(mark)
    }
    const u = state()
    ring = ''
    drawing = false
    u.dirty = true
  }

  /** Keep the marker clear of the panels: the view follows it, or it goes along with the view. */
  function inside(follow) {
    const u = state(),
      box = layout(window.innerWidth, window.innerHeight, u.tab),
      margin = Math.min(view.scale, 40),
      // The line with the buttons is below the hint.
      top = box.top + (u.s.settings.skip || box.flat || (box.compact && u.tab) ? 0 : 50)
    const [a, b] = view.screen(x, z)
    const right = Math.max(clamp(a, box.left + margin, box.right - margin), 0),
      down = Math.max(clamp(b, top + margin, box.bottom - margin), 0)
    if (Math.abs(right - a) + Math.abs(down - b) < 0.5) return
    if (follow) {
      view.pan(right - a, down - b, true)
      u.dirty = true
    } else set(...view.ground(right, down))
  }
  function set(nx, nz) {
    x = clamp(nx, X(0), X(31))
    z = clamp(nz, Z(0), Z(23 * 32))
  }
  function frame(dt) {
    const u = state()
    hold(g.input.device === 'gamepad')
    if (!!u.pad !== on) {
      u.pad = on && { ok: g.input.nameOf('jump'), use: g.input.nameOf('use'), menu: g.input.nameOf('restart') }
      u.dirty = true
    }
    if (!on) return
    const { moveX, moveY, lookX, lookY } = g.input,
      size = Math.hypot(moveX, moveY)
    if (u.menu) {
      drawing = false
      const way =
        size < 0.5 ? '' : Math.abs(moveX) > Math.abs(moveY) ? (moveX > 0 ? 'right' : 'left') : moveY > 0 ? 'up' : 'down'
      again -= dt
      if (way !== leaning || (way && again < 0)) {
        again = way === leaning ? 0.16 : 0.42
        leaning = way
        if (way && ring) step(...ways[way])
      }
      return
    }
    left = {}
    leaning = size < 0.5 ? '' : 'mine'
    if (lookX || lookY) {
      view.pan(-lookX * 320, lookY * 320)
      u.dirty = true
      inside(false)
    }
    if (size) {
      if (ring) to('')
      // Slowly near the middle, to aim by, and slower still while drawing.
      const speed = 0.8 * window.innerHeight * size * dt * (drawing ? 0.6 : 1)
      const [a, b] = view.screen(x, z)
      set(...view.ground(a + moveX * speed, b - moveY * speed))
      inside(true)
    }
    if (drawing && !g.input.held('jump')) drawing = false
    if (drawing && u.tool !== 'inspect') paint(false)
  }
  /** After the buttons were drawn: whether the ring has moved, because its button has gone or a panel has opened. */
  function settle() {
    const u = state(),
      before = u.ring,
      list = on ? draw.buttons() : []
    // The page measures a button from the first time it is asked, and answers later. Ask before it matters.
    for (const b of list)
      if (!asked.has(b.id)) {
        asked.add(b.id)
        b.node.getBoundingClientRect()
      }
    if (u.menu !== 'help') page = -1
    const now = u.menu || u.tab + !!u.plan.length
    const gone = !list.some((b) => b.id === ring)
    if (!on) ring = ''
    // A tool without a plan is for the mine, and the d-pad still finds its panel.
    else if (u.menu ? gone || now !== panel : ring && (gone || (now !== panel && u.tab)))
      ring = u.menu || (u.tab && (u.plan.length || u.tool === 'inspect')) ? first(list, u) : ''
    panel = now
    u.ring = ring
    return before !== ring
  }
  function show() {
    const u = state(),
      seen = on && !u.menu && !ring
    let css = '',
      width = '',
      color = ''
    if (seen) {
      inside(false)
      const i = tile(),
        [a, b] = view.screen(X(i), Z(i), heights[i]),
        [c, d] = view.screen(X(i) + 2, Z(i), heights[i]),
        [e, f] = view.screen(X(i), Z(i) + 2, heights[i])
      const turn = [c - a, d - b, e - a, f - b].map((n) => (n / 100).toFixed(4))
      css = 'matrix(' + turn + ',' + a.toFixed(1) + ',' + b.toFixed(1) + ')'
      width = clamp(150 / view.scale, 3, 14).toFixed(1) + 'px'
      color = u.tool === 'dig' ? '#59fce2' : u.tool === 'build' ? '#ffb547' : '#fff4dc'
    }
    if (css + width + color === placed) return
    placed = css + width + color
    Object.assign(mark.style, { display: seen ? 'block' : 'none', transform: css, borderWidth: width, borderColor: color })
  }
  return { press, frame, settle, show }
}
