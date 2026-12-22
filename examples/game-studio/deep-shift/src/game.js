import { effects } from './effects.js'
import { audio } from './audio.js'
import { createSlot } from './save.js'
import { camera, X, Z, clamp } from './camera.js'
import { create, queue, preview, advanceFrame, info, restore, cutPlan } from './sim.js'
import { agentShift } from './agent.js'
import { START, PAD, MACHINES } from './scenario.js'
import { hud, reached } from './hud.js'
import { layout } from './layout.js'
import { controls } from './input.js'
import { gamepad } from './pad.js'
import { terrain } from './terrain.js'
import { machinery } from './machinery.js'

let session
export function start(game) {
  game.manualPlayer = true
  if (!session) session = mine(game)
  session.title()
}
export function update(game, dt) {
  session.frame(dt)
}

// The editor keeps the regular title screen, renderer, input and save slot.
// A manual run starts a new shift without constructing those presentation layers.
export function createHooks() {
  let shift
  return {
    start(game) {
      if (!game.headless) return start(game)
      shift = agentShift(game)
    },
    update(game, dt) {
      if (shift) shift.frame(dt)
      else update(game, dt)
    },
    gamepad: (_, button) => !shift && session?.press(button) === true,
    commands: () => shift?.commands() ?? [],
    use: (_, id) => shift?.use(id) === true,
    publicState: () => shift?.observe() ?? {},
    terminal: () => shift?.won() === true,
  }
}

function mine(g) {
  const cam = camera(g),
    land = terrain(g),
    bind = machinery(g)
  const draw = hud(act, cam, g.objects),
    reset = controls(cam, act, () => u, land.heights, g.objects)
  const pad = gamepad(g, cam, act, () => u, draw, land.heights)
  const fx = effects(g),
    sound = audio(g),
    slot = createSlot()
  let u,
    loaded = false,
    seenStatus = ''
  let phoneFull = false
  const viewport = (tab = u?.tab) => layout(window.innerWidth, window.innerHeight, tab)
  const skinny = () => viewport().sheet
  const side = () => (skinny() ? 0 : -150)
  function graphics() {
    u.compact = viewport().compact && !phoneFull
    u.dirty = true
  }
  // Fit projected road endpoints to the space left by the inspector.
  // A portrait phone has room above the sheet. A short phone has room to its left.
  function frameCells(cells, span = 1) {
    const box = viewport(),
      w = window.innerWidth,
      h = window.innerHeight
    if (!box.compact || !cells.length) return false
    const anchor = cells[0]
    cam.focus(anchor, 20)
    const points = cells.map((i) => cam.screen(X(i), Z(i)))
    const xs = points.map((p) => p[0]),
      ys = points.map((p) => p[1])
    const x0 = Math.min(...xs),
      x1 = Math.max(...xs),
      y0 = Math.min(...ys),
      y1 = Math.max(...ys)
    const scale = Math.min(
      (box.right - box.left) / Math.max(span, (x1 - x0) / cam.scale + 4),
      Math.max(85, box.bottom - box.top) / ((y1 - y0) / cam.scale + 4.7),
      Math.max(22, h / 8),
    )
    const dx = (x0 + x1 - w) / 2 / cam.scale
    const dy = (y0 + y1 - h) / 2 / cam.scale
    cam.focus(
      anchor,
      h / scale,
      (box.left + box.right - w) / 2 - dx * scale,
      (box.top + box.bottom - h) / 2 - (dy - 0.55) * scale,
    )
    return true
  }
  function routesFrame() {
    const map = u.s.map
    if (frameCells([map.a, map.b, ...map.quiet, ...map.short])) return
    cam.focus(
      320 + Math.floor((11 + (map.b % 32)) / 2),
      Math.max(
        u.s.seed ? 21 : 19,
        ((u.s.seed ? 35 : 31) * window.innerHeight) / Math.max(265, window.innerWidth + side() * 2),
      ),
      side(),
      12,
    )
  }
  const wide = () => Math.max(16, (25 * window.innerHeight) / window.innerWidth)
  function home() {
    cam.rotate(-u.turn)
    u.turn = 0
    if (viewport('').compact) {
      const w = window.innerWidth,
        h = window.innerHeight
      cam.focus(392, Math.max(15, (21.4 * h) / w), 0, -h * 0.012)
    } else cam.focus(392, wide(), 0, -window.innerHeight * 0.028)
  }
  function region(i, h = 17) {
    if (frameCells([i], u.tool === 'inspect' ? 16 : 12.8)) return
    cam.focus(
      i,
      Math.max(h, (25 * window.innerHeight) / Math.max(300, window.innerWidth + side() * 2)),
      side(),
      skinny() ? -92 : 0,
    )
  }
  function begin(s = create()) {
    if (u) cam.rotate(-u.turn)
    reset()
    for (const id of ['geology0', 'geology1', 'geology2', 'geology3', 'shelfGlow', 'cutGlow']) {
      const n = g.objects.get(id)
      if (n) n.removeFromParent()
    }
    u = {
      s,
      slot,
      turn: 0,
      dt: 0,
      time: 0,
      tool: 'inspect',
      tab: '',
      menu: '',
      plan: [],
      sel: -1,
      speed: 1,
      paused: false,
      note: '',
      until: 0,
      dirty: true,
      dawn: 0,
    }
    graphics()
    home()
  }
  function cover() {
    const w = window.innerWidth,
      h = window.innerHeight
    if (u.menu === 'end') {
      cam.focus(
        MACHINES.lift,
        Math.max(12, (13 * h) / w),
        skinny() ? 0 : w * 0.18,
        skinny() ? -h * 0.26 : h * 0.07,
      )
    } else if (skinny()) cam.focus(391, (15 * h) / w, 0, -h * 0.2)
    else cam.focus(392, Math.max(15, (29 * h) / w), w * 0.142, 0)
  }
  function title() {
    const settings = u?.s.settings
    begin()
    u.menu = 'title'
    cover()
    if (settings) u.s.settings = settings
    if (!loaded) {
      loaded = true
      slot.read().then(() => {
        if (slot.record && u.menu === 'title') u.s.settings = { ...slot.record.settings }
        u.dirty = true
      })
    }
  }
  function save() {
    const state = u
    return slot.write(state.s).then((ok) => {
      state.dirty = true
      return ok
    })
  }
  function finish() {
    close()
    u.menu = 'end'
    u.dirty = true
    u.dawn = u.s.settings.reduced ? 1 : 0
    cover()
  }
  function open(key) {
    const prefs = u.s.settings
    if (slot.status === 'recovered') slot.acceptRecovery()
    if (key === 'resume') {
      begin(restore(slot.record))
      u.s.settings = prefs
      if (u.s.won && !u.s.free) finish()
    } else if (key === 'replace') {
      u.menu = 'options'
      save()
    } else {
      const seed = key === 'new' ? Date.now() >>> 0 || 1 : key === 'start' ? 0 : u.s.seed
      begin(create(seed))
      u.s.settings = prefs
      save()
    }
    u.dirty = true
  }
  function confirm(next) {
    u.prev = u.menu
    u.next = next
    u.menu = 'confirm'
  }
  function handleMenu(key) {
    const { menu, s } = u
    if (key === 'enter') key = menu === 'title' ? (slot.record ? 'resume' : 'start') : 'back'
    if (menu === 'saving') return
    if (key === 'yes') {
      open(u.next)
      return
    }
    if (key === 'no' || (menu === 'confirm' && key === 'cancel')) {
      u.menu = u.prev
      return
    }
    if (key === 'discard') {
      title()
      return
    }
    if (key === 'exit') {
      if (slot.status === 'recovered') {
        confirm('replace')
        return
      }
      const owner = u
      u.menu = 'saving'
      save().then((ok) => {
        if (owner !== u) return
        if (ok) title()
        else {
          u.menu = 'options'
          u.dirty = true
        }
      })
      return
    }
    if (key === 'retry') {
      const state = u,
        prior = slot.record
      slot.retry().then((ok) => {
        state.dirty = true
        if (!ok || state !== u || menu === 'title') return
        if (slot.status === 'recovered' || (!prior && slot.record)) {
          slot.protect()
          confirm('replace')
        } else save()
      })
      return
    }
    if (key === 'free') {
      u.menu = ''
      u.dawn = 0
      home()
      order('continue')
      return
    }
    if (['start', 'resume', 'restart', 'new', 'replay'].includes(key)) {
      if (slot.status === 'loading') return
      if (key === 'resume' ? slot.status === 'recovered' : slot.record || s.tick) confirm(key)
      else open(key)
      return
    }
    if (key === 'low' && viewport().compact) {
      phoneFull = !phoneFull
      s.settings.low = false
      graphics()
      return
    }
    if (['mute', 'low', 'skip', 'reduced'].includes(key)) {
      s.settings[key] = !s.settings[key]
      return
    }
    if (key === 'settings' || key === 'help') {
      u.back = menu
      u.menu = key
      return
    }
    if (['back', 'cancel', 'menu', 'pause'].includes(key)) {
      if (menu === 'options') u.menu = ''
      else if (menu === 'help' || menu === 'settings') u.menu = u.back
      else if (menu === 'confirm') u.menu = u.prev
    }
  }
  function flash(message, target = 'clear') {
    u.target = target
    u.note = message
    u.until = u.time + 4
    u.dirty = true
  }
  function pending(kind, id, value) {
    for (let i = u.s.commands.length - 1; i >= 0; i--) {
      const c = u.s.commands[i]
      if (c.type === kind && (!id || c.payload.id === id)) return c.payload.value
    }
    return value
  }
  function order(kind, data) {
    const result = queue(u.s, kind, data)
    if (!result.ok) flash(result.reason)
  }
  function close(recentre = true) {
    if (recentre && u.tab && viewport().compact) {
      const { stage, sheet, panelHeight } = viewport()
      cam.pan(
        (window.innerWidth - stage) / 2,
        sheet ? Math.min(panelHeight * 0.43, window.innerHeight * 0.16) : 0,
      )
    }
    u.tab = ''
    u.sel = -1
    u.plan = []
    u.tool = 'inspect'
    u.track = ''
    u.planName = ''
  }
  function act(action, value) {
    if (!u) return
    u.dirty = true
    const { s } = u,
      [key, id, arg] = action.split(':')
    if (key === 'suspend') {
      if (!u.menu) u.paused = true
      return
    }
    sound.unlock()
    if (key !== 'select') sound.play('tap')
    if (u.menu) {
      handleMenu(key)
      return
    }
    if (key === 'menu') {
      reset()
      u.menu = 'options'
      return
    }
    if (key === 'pause') {
      u.paused = !u.paused
      return
    }
    if (key === 'clear') {
      u.note = ''
      return
    }
    if (['1', '2', '4'].includes(key)) {
      u.speed = +key
      u.paused = false
      return
    }
    if (key === 'home') {
      close()
      home()
      return
    }
    if (key === 'left' || key === 'right') {
      const d = key === 'left' ? -1 : 1
      u.turn = (u.turn + d + 4) % 4
      cam.rotate(d)
      return
    }
    if (key === 'in' || key === 'out') {
      cam.zoom(key === 'in' ? 0.8 : 1.25)
      return
    }
    if (key === 'cancel' || key === 'inspect') {
      close()
      return
    }
    if (key === 'salvage' && s.generators.length) {
      close()
      u.sel = s.generators[0].cell
      u.tab = 'generator'
      region(u.sel)
      return
    }
    if (key === 'dispatch') {
      order('assign', { id: 'H01', mode: s.seams.A.ore && reached(s, 'A') ? 'A' : 'B' })
      close()
      home()
      return
    }
    if (key === 'cutHere' || key === 'buildHere') {
      u.plan = [u.sel]
      u.tool = u.tab = key === 'cutHere' ? 'dig' : 'build'
      return
    }
    if (key === 'dig' || key === 'build') {
      close()
      u.tool = u.tab = key
      if (key === 'build') region(PAD - 2)
      else if (s.cuts.length) region(s.cuts[0])
      else if (viewport().compact && !reached(s, 'A')) region(395)
      return
    }
    if (key === 'fleet' || key === 'power' || key === 'routes' || MACHINES[key]) {
      close()
      u.tab = key
      u.sel = MACHINES[key] ?? -1
      if (key === 'fleet') {
        u.track = s.trucks[0].id
        if (viewport().compact) region(s.trucks[0].cell)
      }
      if (key === 'routes') routesFrame()
      if (u.sel >= 0) region(u.sel)
      if (key === 'power') region(MACHINES.depot)
      return
    }
    if (key === 'select') {
      close(false)
      if (value < 0) return
      u.sel = value
      const t = s.trucks.find((t) => {
        const p = g.objects.get(t.id).position
        return Math.round(p.x / 2) + 8 + (Math.round(p.z / 2) + 12) * 32 === value
      })
      if (t) u.track = t.id
      const [px, py] = cam.screen(X(value), Z(value))
      if (
        !viewport().compact &&
        (px > window.innerWidth - 330 || py > window.innerHeight * 0.85 || py < 130)
      )
        region(value)
      u.tab = s.generators.find((a) => a.cell === value)
        ? 'generator'
        : t
          ? 'fleet'
          : Object.keys(MACHINES).find((k) => MACHINES[k] === value) ||
            (value === s.map.b
              ? 'routes'
              : value === s.map.a
                ? 'iron A'
                : s.roads[value]
                  ? 'road'
                  : 'basalt')
      if (viewport().compact) {
        if (u.tab === 'routes') routesFrame()
        else if (t) region(value)
        else cam.reveal(value, u.tab)
      }
      return
    }
    if (['short', 'quiet', 'opening'].includes(key)) {
      close()
      u.tool = u.tab = 'dig'
      u.planName = key
      u.plan = cutPlan(s, key)
      if (key === 'opening' && frameCells([PAD, ...START, s.map.a], 13)) return
      if (key !== 'opening' && viewport().compact) routesFrame()
      if (key === 'opening')
        cam.focus(
          394,
          Math.max(13, (16 * window.innerHeight) / Math.max(300, window.innerWidth + 2 * side())),
          side(),
          skinny() ? -72 : 0,
        )
      return
    }
    if ((key === 'enter' || key === 'confirm') && u.plan.length) {
      const starter = u.plan.includes(396) && u.plan.length <= 2
      const kind = u.tool === 'dig' ? 'cut' : 'build'
      const data = kind === 'cut' ? { cells: u.plan } : { cell: u.sel }
      const check = preview(s, kind, data)
      if (!check.ok && !u.paused) {
        flash(check.reason)
        return
      }
      order(kind, data)
      if (u.planName === 'quiet') order('quiet', { id: 'B', value: true })
      if (u.planName === 'short') order('quiet', { id: 'B', value: false })
      close()
      if (starter) home()
      return
    }
    if (key === 'overview') {
      close()
      cam.focus(
        368,
        Math.max(28, Math.min(91, (46 * window.innerHeight) / window.innerWidth)),
        0,
        0,
      )
      return
    }
    if (key === 'cancelCut') {
      order('cancel')
      close()
    }
    if (key === 'buy' || key === 'scrap') {
      if (viewport().compact && preview(s, key, { id }).ok) u.track = key === 'buy' ? id : 'H01'
      order(key, { id })
    }
    if (key === 'remove') {
      order(key, { cell: u.sel })
      close()
    }
    if (key === 'switch')
      order(key, {
        id,
        value: !pending(key, id, s.enabled[id] ?? s.generators.find((gen) => gen.id === id)?.on),
      })
    if (key === 'bypass') order('quiet', { id, value: !pending('quiet', id, s.seams[id].quiet) })
    if (key === 'standby') order(key, { value: !pending(key, null, s.standby) })
    if (key === 'assign') {
      u.track = id
      order('assign', { id, mode: arg })
      u.sel = s.trucks.find((t) => t.id === id).cell
    }
    if (key === 'find') {
      const t = s.trucks.find((t) => t.id === id)
      if (!t) return
      close()
      u.track = id
      u.tab = 'fleet'
      u.sel = t.cell
      if (!frameCells([t.cell], 13)) cam.focus(t.cell, 13, side(), 0)
    }
    if (key === 'park') for (const t of s.trucks) order('assign', { id: t.id, mode: 'park' })
    if (key === 'surplus') order('surplus', { value: !pending('surplus', null, s.surplus) })
    if (key === 'ship') order('ship')
    if (key === 'raise' || key === 'lower')
      order('reserve', { value: pending('reserve', null, s.reserve) + (key === 'raise' ? 1 : -1) })
  }
  function frame(dt) {
    const { s } = u
    u.time += dt
    if (cam.resize()) {
      reset()
      graphics()
      if (['end', 'title'].includes(u.menu) || (u.menu && ['end', 'title'].includes(u.back)))
        cover()
      else if (u.tab === 'routes' || ['short', 'quiet'].includes(u.planName)) routesFrame()
      else if (u.plan.length) {
        if (!frameCells(u.plan, 13)) cam.reveal(u.plan[u.plan.length - 1], u.tab)
      } else if (u.tab === 'fleet')
        region((s.trucks.find((t) => t.id === u.track) || s.trucks[0]).cell)
      else if (u.sel >= 0) region(u.sel)
      else if (u.tab === 'build' || u.tab === 'power') region(MACHINES.depot)
      else if (u.tab === 'dig') region(s.cuts[0] ?? 395)
      else if (!u.tab && (viewport().compact || cam.height > wide() * 2)) home()
    }
    pad.frame(dt)
    if (seenStatus !== slot.status) {
      seenStatus = slot.status
      u.dirty = true
    }
    if (u.note && u.time > u.until) {
      u.note = ''
      u.dirty = true
    }
    advanceFrame(u, dt, () => {
      for (const e of s.events) {
        fx.event(e, u)
        sound.play(e.type)
        if (e.type === 'win') finish()
        if (e.type === 'reject') flash(e.reason)
        if (e.type === 'reveal' && !reached(s, 'B')) {
          flash('Iron B located. Choose a route.', 'routes')
          if (!s.settings.skip && !u.tab && !s.cuts.length) act('routes')
        }
        if (e.type === 'cross' && s.crossings === 1)
          flash('The shelf responds to loaded trucks.', 'routes')
        if (e.type === 'stock' && s.stock === 4 && s.stats.crew === 1 && s.produced === 4)
          flash('H02 available for 4 plates.', 'fleet')
        if (e.type === 'plate' && s.produced === 1) flash('First plate on the belt', 'belt')
        if (e.type === 'unload' && s.stats.moved === 4) flash('Hopper received 4 ore', 'depot')
      }
      s.events.length = 0
      if (s.tick % 300 === 0 || u.menu === 'end') save()
      u.dirty = true
    })
    if (u.menu === 'end') u.dawn = Math.min(1, u.dawn + dt / 3)
    bind(s, clamp(u.dt * 10, 0, 1), u.time, u.dawn, u.compact)
    if (u.dirty) {
      u.route = u.track && s.trucks.some((t) => t.id === u.track) ? info(s, u.track).route : []
      land.draw(s, u)
      draw(u)
      if (pad.settle()) draw(u)
      u.dirty = false
    }
    pad.show()
    fx.draw(u)
    sound.frame(s, !!u.menu || u.paused)
  }
  return { title, frame, press: pad.press }
}
