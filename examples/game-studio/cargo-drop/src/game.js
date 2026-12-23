import { makeTaps } from '../../arcade/src/keys.js'
import { makeModels } from '../../arcade/src/models.js'
import { makePace } from '../../arcade/src/pace.js'
import { makeSound } from '../../arcade/src/sound.js'
import { makeStore } from '../../arcade/src/store.js'
import { makeCrane } from './crane.js'
import { makeDisplay } from './display.js'
import { makePilot } from './pilot.js'
import { goals, makeRules, medalOf } from './rules.js'
import { makeScene } from './scene.js'
import { classes, shifts } from './shifts.js'
import { makeStow } from './stow.js'
import { makeView, views } from './view.js'

let session
export function start(game) {
  game.manualPlayer = true
  session ??= makeSession(game)
  session.begin()
}
export function update(game, dt) {
  session?.frame(dt)
}
export function contact(game, event) {
  session?.touch(event)
}
export function frameTiming(frame) {
  session?.watch(frame.interval)
}
export function gamepad(game, button) {
  return session?.pad(button) === true
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), mix = (a, b, t) => a + (b - a) * t
function makeSession(game) {
  const store = makeStore('cargo-drop'), saved = store.read(), tapped = makeTaps(game), sound = makeSound(game), display = makeDisplay(act)
  const state = { scene: 'wait', pick: clamp(saved.pick ?? 0, 0, 3), level: clamp(saved.level ?? 0, 0, 2), best: saved.best && typeof saved.best === 'object' ? saved.best : {}, sound: clamp(saved.sound ?? 2, 0, 2), fine: saved.fine ?? true, asked: saved.fine !== undefined, games: saved.games ?? 0, clock: 0, mine: null, touch: false }
  const first = game.project, models = makeModels(game, ['wheel', 'gull', 'wing-0', 'wing-1'])
  const crane = makeCrane(game), stow = makeStow(game, crane, (what, data) => {
    rules.hear(what, data)
    noise(what, data)
  }), rules = makeRules(stow, crane, tell), pilot = makePilot(crane, stow, rules.goal, 0.75), view = makeView(game, crane, stow)
  const s = rules.state, order = { along: 0, out: 0, hoist: 0, slow: 1 }, toasts = [], hold = { up: false, down: false }
  const moved = { along: 0, out: 0, hoist: 0 }
  let scene = null, told = 0, count = 0, hurry = false, look = 0
  const pace = makePace()
  sound.on = state.sound > 0
  globalThis.cargo = { act, crane, pilot, rules, state, stow, view }

  const keep = () => store.write({ pick: state.pick, level: state.level, best: state.best, sound: state.sound, games: state.games, ...(state.asked && { fine: state.fine }) })
  /** On the title page somebody works far away. */
  const near = () => (state.scene === 'play' ? 1 : 0.2)
  const landed = (o, hit) => {
    scene?.thud(o.position, hit)
    sound.play(hit > 2.2 ? 'hard' : 'soft', clamp(0.35 + hit * 0.25, 0.3, 1) * near(), 0.92 + Math.random() * 0.16)
    if (hit > 1.4) view.hit(Math.min(0.8, hit * 0.16))
  }
  function noise(what, data) {
    if (what === 'lock') {
      sound.play('lock', 0.7 * near())
      landed(game.objects.get('set-' + data.cargo.i), data.hit)
    } else if (what === 'grab') sound.play('lock', 0.6 * near(), 1.1)
    else if (what === 'drop') sound.play('free', 0.7 * near())
    else if (what === 'splash') {
      scene?.splash(data.x, data.z, data.fast)
      sound.play('splash', near())
      view.hit(0.25)
    } else if (what === 'lost' && data.why === 'over') sound.play('wreck', near())
    else if (what === 'stand' && state.scene === 'play') sound.play('truck', 0.35)
  }
  function tell(what, data) {
    if (what === 'where') return stow.where(data)
    if (state.scene !== 'play') return undefined
    if (what === 'say') {
      toasts.push({ ...data, id: ++count, age: 0, long: data.more?.length > 22 ? 3 : 2.2 })
      if (toasts.length > 4) toasts.shift()
      if (data.kind === 'bad') sound.play('bad', 0.5)
    } else if (what === 'placed') sound.play(data.clean ? 'clean' : 'pay', 0.6)
    else if (what === 'bump') {
      sound.play('bump', clamp(data.speed / 5, 0.3, 1))
      view.hit(clamp(data.speed / 8, 0.15, 0.6))
    } else if (what === 'raft') sound.play('gold', 0.6)
    else if (what === 'end') end()
    return undefined
  }
  function act(action) {
    if (!scene) return
    sound.unlock()
    sound.play('click', 0.5)
    if (action === 'play') begin()
    else if (action === 'next') {
      state.pick = Math.min(shifts.length - 1, state.pick + 1)
      begin()
    } else if (action === 'home') home()
    else if (action.startsWith('pick-')) {
      state.pick = +action.slice(5)
      home()
      keep()
    } else if (action.startsWith('level-')) {
      state.level = +action.slice(6)
      keep()
    } else if (action === 'view') {
      view.kind = (view.kind + 1) % views.length
      toasts.push({ text: views[view.kind], kind: 'plain', id: ++count, age: 0, long: 1.4 })
    } else if (action === 'sound') {
      state.sound = (state.sound + 2) % 3
      sound.on = state.sound > 0
      if (!sound.on) sound.hush()
      keep()
    } else if (action === 'fine') {
      state.asked = true
      state.fine = !state.fine
      picture()
      keep()
    }
  }
  /** The light of a shift, and only what the graphics chip has time for. Boxes stay where they are. */
  function picture() {
    const { fine } = state, project = scene ? scene.project(first, look) : first
    game.sync({ ...project, occlusion: fine ? project.occlusion : 0, bloom: fine ? project.bloom : 0.15, lights: project.lights.map((l) => (fine ? l : { ...l, shadow: false })), lens: { ...project.lens, ...(!fine && { contactShadows: 0, grain: 0, motionBlur: 0 }) } })
    scene?.begin(look, s.mode === 'raft' ? -1 : s.shift)
  }
  /** Nobody has to find the setting: a picture that is late for seconds becomes a lighter one. */
  function watch(interval) {
    if (state.asked || !state.fine || state.clock < 2.5) return
    if (pace.late(interval)) {
      state.fine = false
      picture()
    }
  }
  function open(mode, shift, level) {
    look = mode === 'raft' ? 1 : shifts[shift].look
    rules.begin(mode, shift, level)
    stow.ship.sway = mode === 'ship' ? [0.05, 0.35, 1][shift] : stow.ship.sway
    toasts.length = 0
    hurry = false
    picture()
  }
  function begin() {
    state.scene = 'play'
    state.games++
    const raft = state.pick === shifts.length
    open(raft ? 'raft' : 'ship', raft ? 0 : state.pick, state.level)
    sound.play('begin', 0.7)
    keep()
  }
  /** Somebody loads the ship behind the title. */
  function home() {
    state.scene = 'title'
    view.kind = 0
    view.begin()
    open(state.pick === shifts.length ? 'raft' : 'ship', Math.min(state.pick, shifts.length - 1), 0)
  }
  function end() {
    const ship = s.mode === 'ship', id = ship ? shifts[s.shift].id : 'raft', old = state.best[id], medal = ship && s.end === 'done' ? medalOf(s.shift, s.pay) : -1
    const next = ship ? (medal < 0 ? 2 : medal - 1) : -1
    state.mine = { pay: s.pay, medal, record: s.pay > (old?.pay ?? 0), next: next >= 0 ? { medal: next, pay: goals[s.shift][next] } : null }
    if (state.mine.record) state.best[id] = { pay: s.pay, medal: medal < 0 ? (old?.medal ?? -1) : old?.medal >= 0 ? Math.min(medal, old.medal) : medal }
    state.scene = 'over'
    state.waits = 1.2
    if (ship) sound.play('horn', 0.8)
    sound.play(s.end === 'done' && medal === 0 ? 'gold' : s.end === 'done' ? 'clean' : 'late', 0.6)
    keep()
  }
  // Up, down and the hook for thumbs.
  const pads = [['up', 'Up', 'M20 30V10M11 19L20 10L29 19'], ['down', 'Down', 'M20 10V30M11 21L20 30L29 21'], ['drop', 'Let go', 'M20 8V19M20 19a6 6 0 1 1 -6 6M10 34L16 34M24 34L30 34']].map(([id, label, path]) => {
    const pad = document.createElement('button')
    pad.type = 'button'
    pad.setAttribute('aria-label', label)
    pad.innerHTML = '<svg viewBox="0 0 40 40" width="38" height="38" aria-hidden="true"><path d="' + path + '" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
    const css = 'position:absolute;z-index:3;width:68px;height:68px;border:0;padding:0;border-radius:50%;touch-action:none;align-items:center;justify-content:center;background:' + (id === 'drop' ? '#ffce1f' : '#fbfbf6') + ';color:#0d2036;right:max(' + (id === 'drop' ? 92 : 14) + 'px,env(safe-area-inset-right,0px));bottom:' + { up: 92, down: 14, drop: 14 }[id] + 'px;'
    pad.style.cssText = css + 'display:none;'
    pad.addEventListener('pointerdown', (event) => {
      event.preventDefault()
      sound.unlock()
      pad.setPointerCapture?.(event.pointerId)
      if (id === 'drop') rules.release()
      else hold[id] = true
    })
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(name, () => {
      if (id !== 'drop') hold[id] = false
    })
    document.body.appendChild(pad)
    return { pad, css }
  })
  document.addEventListener('pointerdown', (event) => event.pointerType === 'touch' && (state.touch = true))

  function controls() {
    const { keys, input } = game, has = (...names) => (names.some((k) => keys.has(k)) ? 1 : 0), pad = input.device === 'gamepad' ? input.pad : null
    if (input.device === 'keys') {
      order.along = has('d', 'arrowright') - has('a', 'arrowleft')
      order.out = has('w') - has('s')
      order.hoist = has('arrowup', 'e', 'pageup') - has('arrowdown', 'q', 'pagedown')
    } else {
      order.along = clamp(input.moveX, -1, 1)
      order.out = clamp(input.moveY, -1, 1)
      order.hoist = pad ? clamp(pad.look.y + pad.drive - pad.brake, -1, 1) : 0
    }
    order.hoist = clamp(order.hoist + (hold.up ? 1 : 0) - (hold.down ? 1 : 0), -1, 1)
    const fine = has('shift') ? 0.35 : 1
    order.along *= fine
    order.out *= fine
    order.slow = fine
    // The hoist brakes by itself near the ground, more for those who learn.
    const n = stow.near
    if (order.hoist < 0 && n && n.far < 0.7 && n.gap < 1.5) order.slow *= mix(1, 0.3, classes[s.level].assist)
    if (tapped(' ', 'enter')) rules.release()
  }
  function hints() {
    const { device } = game.input, thumbs = device === 'touch' || state.touch, m = rules.move, drop = thumbs ? 'the yellow button' : device === 'gamepad' ? game.input.nameOf('jump') : 'Space'
    const ways = thumbs ? 'Stick: move the crane\nArrows: up and down' : device === 'gamepad' ? 'Left stick: move the crane\nRight stick: up and down' : 'W A S D: move the crane\nUp and down arrows: hoist'
    if (state.games > 6) return ''
    if (s.mode === 'raft') return s.tower > 1 ? '' : ways + '\nSet the box on the raft, then let go with ' + drop
    if (s.next > 1 || !m) return ''
    if (!stow.hung) return ways + '\nLower the yellow frame onto the box ' + (m.from ? 'that glows' : 'on the truck') + ' until it takes hold'
    if (!stow.hung.up) return 'Up, until it clears the rail of the ship'
    return 'Over the ' + (m.from ? 'truck' : 'yellow place') + ', let it hang still, then lower it\nLet go with ' + drop
  }
  function frame(dt) {
    dt = Math.min(dt, 1 / 20)
    state.clock += dt
    sound.heard = Date.now()
    if (state.scene === 'wait') {
      // The scene asks for the wheels and the gulls, which come from a file.
      if (!models.ready || !game.objects.get('fore').material?.uniforms) return
      scene = makeScene(game, crane, stow, models)
      home()
    }
    if (game.keys.size) sound.unlock()
    if (state.scene === 'play') {
      controls()
      if (rules.fetching()) fetch_()
      if (tapped('c')) act('view')
    } else {
      state.waits = Math.max(0, (state.waits ?? 0) - dt)
      pilot.step(dt)
      Object.assign(order, pilot.order, { slow: 1 })
      if (rules.fetching()) fetch_()
      if (state.scene === 'over') Object.assign(order, { along: 0, out: 0, hoist: crane.foot < 11 && !stow.hung ? 0.7 : 0 })
      else if (pilot.order.let) rules.release()
      if (!state.waits && tapped('enter', ' ')) act('play')
      if (state.scene === 'title') choose()
    }
    if (tapped('n')) act('sound')
    // Nobody plays on the title page for ever.
    if (state.scene === 'title' && s.scene === 'sail' && s.sail > 9) home()
    stow.step(dt)
    crane.step(dt, order, stow.guide())
    rules.step(dt)
    for (const c of stow.cargo) if (c.drawn !== c.kind + c.brand) {
      c.drawn = c.kind + c.brand
      scene.paint(c)
    }
    const m = rules.move, playing = state.scene === 'play' && s.scene === 'work', aim = !playing || !m ? null : stow.hung ? { slot: stow.hung === m.cargo && !m.from ? m.to : null } : { cargo: m.cargo }
    view.step(dt, state.scene === 'title' ? 'title' : state.scene === 'over' && s.mode === 'ship' ? 'sail' : s.mode === 'raft' ? 'raft' : 'ship')
    scene.step(dt, aim, playing, s.gust ?? 0)
    display.page.veil(view.dark, '#081523')
    for (const t of toasts) t.age += dt
    while (toasts[0] && toasts[0].age > toasts[0].long) toasts.shift()
    listen(dt)
    show()
  }
  /** Between two boxes for the raft the crane runs back to the quay by itself. */
  function fetch_() {
    Object.assign(order, { along: clamp(-crane.x, -1, 1), out: crane.foot > 8 ? -1 : 0, hoist: crane.foot < 11 ? 1 : 0, slow: 1 })
  }
  function choose() {
    const n = shifts.length + 1
    if (tapped('arrowdown', 's')) act('pick-' + ((state.pick + 1) % n))
    if (tapped('arrowup', 'w')) act('pick-' + ((state.pick + n - 1) % n))
    if (tapped('arrowright', 'd')) act('level-' + ((state.level + 1) % 3))
    if (tapped('arrowleft', 'a')) act('level-' + ((state.level + 2) % 3))
  }
  let gulls = 6
  function listen(dt) {
    const k = near(), soft = (key, v) => (moved[key] += (v - moved[key]) * Math.min(1, dt * 7))
    const hoist = soft('hoist', Math.abs(crane.vy) / 4), run = soft('along', Math.min(1, Math.hypot(crane.vx, crane.vz) / 5)), drive = soft('out', Math.max(...stow.trucks.map((t) => (t.state === 'away' ? 0 : 0.25 + t.v / 12))))
    sound.loop('hoist', clamp(hoist * 0.5, 0, 0.4) * k, 0.75 + hoist * 0.4)
    sound.loop('travel', clamp(run * 0.55, 0, 0.5) * k, 0.8 + run * 0.35)
    sound.loop('diesel', clamp(drive * 0.3, 0, 0.32) * k, 0.8 + drive * 0.5)
    sound.loop('sea', look === 2 ? 0.2 : 0.3)
    sound.loop('wind', clamp([0.02, 0.2, 0.3][look] + Math.abs(s.gust ?? 0) * 0.16, 0, 0.6))
    sound.loop('rain', look === 2 ? 0.4 : 0)
    sound.loop('music', state.sound === 2 ? (state.scene === 'play' ? 0.2 : 0.26) : 0, s.limit && s.scene === 'work' && s.limit - s.time < 45 && state.scene === 'play' ? 1.12 : 1)
    gulls -= dt
    if (gulls < 0) {
      gulls = 9 + Math.random() * 16
      if (look < 2) sound.play('gull', 0.1 + Math.random() * 0.16, 0.9 + Math.random() * 0.25)
    }
    if (state.scene === 'play' && s.mode === 'ship' && s.scene === 'work' && s.limit - s.time < 45 && !hurry) {
      hurry = true
      sound.play('hurry', 0.6)
      toasts.push({ text: 'The ship sails soon', more: '45 seconds', kind: 'bad', id: ++count, age: 0, long: 2.4 })
    }
  }
  function show() {
    // The words follow at half the rate of the picture.
    if (++told % 2 && state.drawn === state.scene) return
    const playing = state.scene === 'play', touch = state.touch || game.input.device === 'touch'
    if (state.drawn !== state.scene) {
      // The stick of the studio, without its button: this crane has buttons of its own.
      const stick = document.querySelector('.stick-zone'), pad = document.getElementById('pad')
      if (stick) stick.style.visibility = playing ? 'visible' : 'hidden'
      if (pad) pad.style.visibility = 'hidden'
    }
    for (const p of pads) {
      const css = p.css + (playing && touch ? 'display:flex;' : 'display:none;')
      if (p.shown !== css) p.pad.style.cssText = p.shown = css
    }
    state.drawn = state.scene
    if (playing) display.play({ s, crane, stow, clock: state.clock, hint: hints(), touch, toasts, below: scene.below })
    else if (state.scene === 'title') display.title(state)
    else display.over({ ...state, s })
  }
  return {
    /** The game begins, or somebody has pressed R. */
    begin() {
      if (state.scene === 'play') begin()
      else if (scene) home()
    },
    frame,
    watch,
    /** Two things have touched. Only what hangs on the crane matters here. */
    touch({ phase, a, b, normal, normalImpulse = 0 }) {
      const id = crane.body
      if (phase !== 'begin' || (a !== id && b !== id)) return
      const speed = normalImpulse / crane.mass, side = Math.abs(normal[1]) < 0.6
      if (id === 'feeler') {
        if (speed > 0.6) sound.play('soft', clamp(speed / 6, 0.15, 0.5) * near(), 1.3)
      } else {
        if (side && speed > 0.4) sound.play('bump', clamp(speed / 8, 0.1, 0.5) * near(), 1.1)
        rules.bump(speed, side)
      }
    },
    pad(button) {
      if (state.scene === 'play') {
        if (button !== 'north') return false
        act('view')
        return true
      }
      if (state.scene === 'title' && (button === 'up' || button === 'down')) act('pick-' + ((state.pick + (button === 'down' ? 1 : shifts.length)) % (shifts.length + 1)))
      else if (state.scene === 'title' && (button === 'left' || button === 'right')) act('level-' + ((state.level + (button === 'right' ? 1 : 2)) % 3))
      else if (button === 'south') act('play')
      else if (button === 'west') act('sound')
      else if (button === 'east' && state.scene === 'over') act('home')
      else return false
      return true
    },
  }
}
