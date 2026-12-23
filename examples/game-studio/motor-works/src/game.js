import { makeTaps } from '../../arcade/src/keys.js'
import { makePace } from '../../arcade/src/pace.js'
import { makeSound } from '../../arcade/src/sound.js'
import { makeStore } from '../../arcade/src/store.js'
import { makeCamera, views } from './camera.js'
import { makeDisplay } from './display.js'
import { lampsOf } from './lamps.js'
import { makeMachine, roof } from './machine.js'
import { makePanel } from './panel.js'
import { makeHand, makePlay } from './play.js'
import { jobs, makeRules } from './rules.js'

let session
export function start(game) {
  game.manualPlayer = true
  session ??= makeSession(game)
  session.begin()
}
export function update(game, dt) {
  session?.frame(dt)
}
export function frameTiming(frame) {
  session?.watch(frame.interval)
}
export function gamepad(game, button) {
  return session?.pad(button) === true
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), lift = { ...roof, y: roof.y + 0.12 }
function makeSession(game) {
  const store = makeStore('motor-works'), saved = store.read(), tapped = makeTaps(game), sound = makeSound(game), display = makeDisplay(act), panel = makePanel(), cam = makeCamera(game)
  const state = { scene: 'title', best: Array.isArray(saved.best) ? saved.best.slice(0, 5) : [], sound: clamp(saved.sound ?? 2, 0, 2), fine: saved.fine ?? true, asked: saved.fine !== undefined, games: saved.games ?? 0, mine: null, clock: 0, touch: false, held: 0 }
  const rules = makeRules(tell), play = makePlay((what, data) => {
    if (what === 'spin') {
      rules.spun()
      sound.play('spin', 0.5 * quiet(), 1, 0.03)
    } else {
      rules.hear(what, data)
      noise(what, data)
    }
  }), hand = makeHand(play, rules.want, 0.85), machine = makeMachine(game, play, { y: 1.62, z: -5.42, wide: 4.4, high: 1.1 })
  rules.bind(play)
  const s = rules.state, fingers = new Map()
  let parade = 0, level = 1
  const pace = makePace()
  sound.on = state.sound > 0
  globalThis.motor = { act, cam, machine, panel, play, rules, state }

  const keep = () => store.write({ best: state.best, sound: state.sound, games: state.games, ...(state.asked && { fine: state.fine }) })
  /** In the title somebody plays, and is heard from far away. */
  const quiet = () => (state.scene === 'play' ? 1 : 0.22)
  function noise(what, { hard = 0, kind, up } = {}) {
    const near = quiet()
    if (what === 'wall') sound.play(kind === 'rubber' || kind === 'sling' ? 'rubber' : 'wall', clamp(hard / 26, 0.04, 0.6) * near, 0.9 + Math.random() * 0.25, 0.05)
    else if (what === 'clack') sound.play('clack', clamp(hard / 14, 0.1, 0.9) * near, 1, 0.05)
    else if (what === 'land') sound.play('land', clamp(hard / 9, 0.2, 0.8) * near)
    else if (what === 'stop' && !up) sound.play('flop', 0.4 * near, 1, 0.03)
    else if (what === 'bat') sound.play('rubber', clamp(hard / 30, 0.1, 0.5) * near, 0.8)
    if (state.scene !== 'play') return
    if (what === 'bumper') cam.hit(0.16)
    else if (what === 'sling') cam.hit(0.1)
  }
  const loud = { bumper: 0.8, sling: 0.7, lane: 0.5, launch: 0.9, eject: 0.9, drive: 1, jackpot: 0.9, super: 1, fit: 0.8 }
  function tell(what, a, b) {
    if (what === 'say') panel.say(a, b)
    else if (what === 'sound') sound.play(a, (loud[a] ?? 0.7) * quiet(), a === 'bumper' ? 0.94 + Math.random() * 0.12 : 1, 0.05)
    else if (a === 'fit') {
      machine.fit(s.fitted, b)
      parade = 1.4
      if (state.scene === 'play') cam.show({ ...lift, far: 1.9, high: 0.85, turn: 0.5, speed: 0.32 }, 2.7)
    } else if (a === 'drive') {
      parade = 3
      machine.flash(1.5)
      if (state.scene === 'play') cam.show({ ...lift, far: 1.75, high: 0.6, turn: -0.5, speed: 0.5 }, 3.7)
    } else if (a === 'delivered') {
      machine.leave()
      parade = 3
    } else if (a === 'multi' || a === 'super') {
      parade = 2.2
      machine.flash(1.4)
    } else if (a === 'kick' || a === 'eject') machine.flash(0.4)
    else if (a === 'over') end()
  }
  function act(action) {
    sound.unlock()
    sound.play('click', 0.5)
    if (action === 'play') {
      state.games++
      state.scene = 'play'
      cam.free()
      panel.clear()
      machine.paint = 0
      rules.begin()
      machine.fit([])
      keep()
    } else if (action === 'home') home()
    else if (action === 'view') {
      cam.view = (cam.view + 1) % views.length
      panel.say(views[cam.view])
    } else if (action === 'nudge') push(0)
    else if (action === 'sound') {
      state.sound = (state.sound + 2) % 3
      sound.on = state.sound > 0
      if (!sound.on) sound.hush()
      keep()
    } else if (action === 'fine') {
      state.asked = true
      picture(!state.fine)
      keep()
    }
  }
  /** Everything that a small graphics chip has no time for. */
  function picture(fine) {
    state.fine = fine
    const { project } = game
    game.sync({ ...project, occlusion: fine ? 0.75 : 0, bloom: fine ? 0.42 : 0.3, lens: { ...project.lens, ...(fine ? { contactShadows: 0.5, reflections: 0.5, grain: 0.03 } : { contactShadows: 0, reflections: 0, grain: 0 }) } })
  }
  /** Nobody has to find the setting: a picture that is late for seconds becomes a lighter one. */
  function watch(interval) {
    if (state.asked || !state.fine || state.clock < 1.5) return
    if (pace.late(interval)) picture(false)
  }
  function home() {
    state.scene = 'title'
    cam.free()
    panel.clear()
    demo()
  }
  /** Somebody plays behind the title, on a table where some of the work is done. */
  function demo() {
    rules.begin()
    s.fitted = ['engine', 'wheels']
    s.job = 2
    machine.paint = 0
    machine.fit([...s.fitted, 'gearbox', 'exhaust', 'paint'])
  }
  function end() {
    if (state.scene !== 'play') return demo()
    state.scene = 'over'
    state.mine = { score: s.score, cars: s.cars, parts: s.fitted.length }
    state.record = s.score > (state.best[0]?.score ?? 0)
    state.best = [...state.best, state.mine].sort((a, b) => b.score - a.score).slice(0, 5)
    panel.clear()
    sound.play(state.record ? 'delivered' : 'over', 0.8)
    keep()
    return undefined
  }
  function push(x) {
    rules.nudge(x * 2.4, x ? -0.6 : -2.6)
    cam.hit(0.7)
  }
  // On a touch screen the left half is one flipper, the right half the other one.
  const zones = [0, 1].map((i) => {
    const zone = document.createElement('div')
    zone.style.cssText = 'position:absolute;top:0;bottom:0;' + (i ? 'right:0' : 'left:0') + ';width:50%;z-index:1;touch-action:none;display:none;'
    zone.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse' && !state.touch) return
      state.touch = true
      sound.unlock()
      fingers.set(event.pointerId, i)
    })
    for (const name of ['pointerup', 'pointercancel', 'pointerleave']) zone.addEventListener(name, (event) => fingers.delete(event.pointerId))
    document.body.appendChild(zone)
    return zone
  })
  document.addEventListener('pointerdown', (event) => event.pointerType === 'touch' && (state.touch = true))
  const side = (i) => [...fingers.values()].includes(i)

  function controls(dt) {
    const { keys, input } = game, has = (...names) => names.some((k) => keys.has(k)), pad = input.pad
    const want = [has('a', 'arrowleft', 'z') || (pad?.brake ?? 0) > 0.3 || side(0), has('d', 'arrowright', '/', 'm') || (pad?.drive ?? 0) > 0.3 || side(1)]
    want.forEach((on, i) => {
      if (s.tilted || s.scene !== 'play') on = false
      if (on && !play.bats[i].held) {
        sound.play('flip', 0.7, 0.97 + Math.random() * 0.06, 0.02)
        rules.turn(i ? 1 : -1)
      }
      play.flip(i, on)
    })
    if (tapped('w', 'arrowup')) push(0)
    if (tapped('q')) push(-1)
    if (tapped('e')) push(1)
    // The longer it is pulled, the harder it hits.
    const pull = has(' ', 'arrowdown', 's', 'enter') || (state.touch && side(1))
    if (play.waiting() && s.fresh) {
      if (pull) {
        state.held += dt
        play.plunger = clamp(state.held / 0.9, 0, 1)
      } else {
        if (state.held) play.shoot(play.plunger)
        // Also when the player on the title page was just pulling it.
        state.held = play.plunger = 0
      }
    } else state.held = play.plunger = 0
  }
  function hints() {
    if (state.scene !== 'play' || s.scene !== 'play') return ''
    const waits = play.waiting() && s.fresh
    if (state.touch) return waits ? 'Hold the right side and let go to shoot\nTap left and right for the flippers' : ''
    if (game.input.device === 'gamepad') return waits ? game.input.nameOf('jump') + ': hold and let go to shoot\nLeft and right trigger: flippers\nStick up: nudge the table' : ''
    if (!waits) return ''
    return 'Space: hold and let go to shoot\nA and D, or left and right: flippers' + (state.games < 4 ? '\nW: nudge the table, but not too often' : '')
  }
  function frame(dt) {
    dt = Math.min(dt, 1 / 20)
    state.clock += dt
    sound.heard = Date.now()
    const enter = tapped('enter', ' '), { scene } = state
    if (enter || game.keys.size) sound.unlock()
    if (scene !== 'play' && enter) act('play')
    else if (tapped('c') && scene === 'play') act('view')
    if (tapped('n')) act('sound')
    if (state.scene === 'play') controls(dt)
    else if (state.scene === 'title') hand.step(dt)
    if (state.scene !== 'over') {
      play.step(dt)
      rules.step(dt)
    }
    parade = Math.max(0, parade - dt)
    lampsOf(state.scene === 'over' ? { ...s, scene: 'over' } : s, state.clock, parade, play.down, machine.colours)
    // The room of lamps goes dark on a tilt and between two balls.
    level += ((s.tilted ? 0.15 : s.scene === 'bonus' ? 0.5 : 1) - level) * Math.min(1, dt * 7)
    machine.step(dt, state.clock, level)
    const best = state.scene === 'play' ? [] : state.best
    machine.dots.show(panel.draw(dt, state.scene === 'play' ? s : { ...s, scene: 'over' }, rules.need(), best))
    const low = play.balls.reduce((z, b) => (b.x < 2.15 && !b.held ? Math.max(z, b.z) : z), -9)
    cam.step(dt, state.scene !== 'play', low > -9 ? low : undefined)
    listen()
    show()
  }
  function listen() {
    let wood = 0, wire = 0
    for (const b of play.balls) if (!b.held) {
      if (b.on) wire = Math.max(wire, b.s > b.on.long * 0.3 ? Math.abs(b.v) : 0)
      else if (!b.y) wood = Math.max(wood, Math.hypot(b.vx, b.vz))
    }
    const near = quiet()
    sound.loop('roll', clamp(wood / 34, 0, 0.6) * near, 0.7 + wood * 0.022)
    sound.loop('wire', clamp(wire / 13, 0, 0.55) * near, 0.8 + wire * 0.03)
    sound.loop('music', state.sound === 2 && state.scene === 'play' && !s.tilted ? (s.scene === 'bonus' ? 0.12 : 0.3) : 0, s.multi === 'drive' ? 1.12 : s.multi ? 1.06 : 1)
  }
  let told = 0
  function show() {
    // The words follow at half the rate of the picture.
    if (++told % 2 && state.drawn === state.scene) return
    if (state.drawn !== state.scene) {
      for (const part of [document.getElementById('pad'), document.querySelector('.stick-zone')]) if (part) part.style.display = 'none'
    }
    for (const zone of zones) {
      const css = state.scene === 'play' ? 'block' : 'none'
      if (zone.shown !== css) zone.style.display = zone.shown = css
    }
    state.drawn = state.scene
    if (state.scene === 'title') display.title(state)
    else if (state.scene === 'over') {
      const { cars, parts, score } = state.mine
      display.over({ ...state, score, sub: cars ? cars + (cars === 1 ? ' car' : ' cars') + ' delivered' + (parts ? ', ' + parts + ' of 5 parts on the next' : '') : parts ? parts + ' of 5 parts fitted. Next was the ' + jobs[s.job].name.toLowerCase() : 'No part fitted yet: ' + jobs[s.job].todo.toLowerCase() + ', then shoot the garage' })
    } else display.play({ s, need: rules.need(), hint: hints(), touch: state.touch })
  }
  return {
    /** The game begins, or somebody has pressed R. */
    begin() {
      if (!state.fine) picture(false)
      if (state.scene === 'play') act('play')
      else home()
    },
    frame,
    watch,
    pad(button) {
      if (state.scene === 'play') {
        if (button !== 'north') return
        act('view')
        return true
      }
      if (button === 'south') act('play')
      else if (button === 'west') act('sound')
      else if (button === 'east' && state.scene === 'over') act('home')
      else return
      return true
    },
  }
}
