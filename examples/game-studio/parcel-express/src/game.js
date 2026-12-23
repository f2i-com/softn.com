import { makeTaps } from '../../arcade/src/keys.js'
import { makeModels } from '../../arcade/src/models.js'
import { makePace } from '../../arcade/src/pace.js'
import { makeSound } from '../../arcade/src/sound.js'
import { makeStore } from '../../arcade/src/store.js'
import { makeCamera } from './camera.js'
import { makeDisplay } from './display.js'
import { ways } from './hall.js'
import { endless, routes, shifts } from './levels.js'
import { makePilot } from './pilot.js'
import { makeScene, modelIds } from './scene.js'
import { makeShift, times } from './shift.js'
import { makeSong } from './song.js'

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

const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), all = [...shifts, endless], night = shifts.length
function makeSession(game) {
  const base = game.project, models = makeModels(game, modelIds), store = makeStore('parcel-express'), saved = store.read(), tapped = makeTaps(game), sound = makeSound(game), song = makeSong(sound), display = makeDisplay(act), cam = makeCamera(game), pace = makePace()
  const whole = (v, most) => (Number.isFinite(v) ? clamp(Math.floor(v), 0, most) : 0)
  const state = {
    scene: 'title', at: 0, best: all.map((_, i) => whole(saved.best?.[i], 1e6)), stars: all.map((_, i) => whole(saved.stars?.[i], 3)), sound: saved.sound === undefined ? 2 : whole(saved.sound, 2), fine: saved.fine ?? true, asked: saved.fine !== undefined, games: whole(saved.games, 1e6),
    chosen: 0, touch: false, still: 0, clock: 0, beat: 1, pops: [], tags: [], word: undefined, mine: undefined, seed: whole(saved.games, 1e6) + 1,
  }
  let scene, shift, pilot, pops = 0, ends = 0
  sound.on = state.sound > 0
  globalThis.hub = { act, all, cam, state, get shift() { return shift }, get scene() { return scene }, get pilot() { return pilot } }

  const keep = () => store.write({ best: state.best, stars: state.stars, sound: state.sound, games: state.games, ...(state.asked && { fine: state.fine }) })
  const near = () => (state.scene === 'play' ? 1 : 0.3), say = (text, long = 4) => (state.word = { text, left: long, shown: 1 }), device = () => (state.touch ? 'touch' : game.input.device === 'gamepad' ? 'gamepad' : 'keys')
  /** The light of a shift, as fine as the player wants it. */
  function light() {
    const project = scene.project(base, shift.level)
    game.sync(state.fine ? project : { ...project, occlusion: 0, bloom: 0.2, shadows: { distance: 60 }, lens: { ...project.lens, contactShadows: 0, reflections: 0, grain: 0, aperture: 0, edges: 'fast' } })
    scene.look()
  }
  function open(i) {
    state.at = i
    state.word = undefined
    state.pops = []
    state.chosen = 0
    shift = makeShift(all[i], hear, state.seed)
    Object.assign(shift, { hurried: 0, astray: 0, clean: 0 })
    pilot = makePilot(shift)
    light()
    scene.build(shift)
  }
  function pop(dock, text, bad) {
    if (state.scene !== 'play') return
    const at = cam.seen(dock.sign[0], 2.9, dock.sign[1])
    state.pops = [...state.pops.slice(-5), { id: pops++ % 8, ...at, text, bad, age: 0, shown: 1, up: 0 }]
  }
  function hear(what, d) {
    const soft = near(), playing = state.scene === 'play'
    if (what === 'enter') {
      if (!d.parcel.limit) return
      if (playing) shift.hurried++
      sound.play('hurry', 0.4 * soft)
    } else if (what === 'turn') sound.play('turn', 0.5 * soft, 0.94 + Math.random() * 0.12, 0.03)
    else if (what === 'bump') sound.play('bump', clamp(d.hard / 5, 0.05, 0.4) * soft, 0.85 + Math.random() * 0.3, 0.06)
    else if (what === 'hold') sound.play('hold', 0.6 * soft, d.on ? 1 : 1.35)
    else if (what === 'scan') {
      d.parcel.flash = 1
      sound.play('scan', 0.55 * soft)
    } else if (what === 'drop') sound.play('thud', 0.6 * soft, 1.25 - d.parcel.size.hx * 0.9)
    else if (what === 'right') {
      scene.signal(d.dock.n, true)
      d.parcel.flash = 1
      song.note(shift.streak, 0.55 * soft)
      if (d.clean) {
        shift.clean++
        sound.play('clean', 0.6 * soft)
      }
      if (shift.streak % 5 === 0 && shift.streak <= 20) state.beat = 1.6
      pop(d.dock, '+' + d.won + (d.clean ? ' Cage without a mistake' : d.fast ? ' Express in time' : ''))
    } else if (what === 'wrong' || what === 'away') {
      sound.play('wrong', 0.7 * soft)
      if (d.parcel.limit) shift.astray++
      if (what === 'wrong') {
        const { dock } = d.parcel.cage
        d.parcel.bad = true
        scene.signal(dock.n, false)
        pop(dock, 'This one was for ' + routes[d.parcel.to].name, true)
      }
      if (!playing) return
      cam.shake = 0.8
      game.input.rumble?.(0.5, 0.2)
      if (what === 'away') say('A tunnel was full, and a parcel went to another hall')
    } else if (what === 'go') sound.play('robot', 0.4 * soft)
    else if (what === 'here') sound.play('gate', 0.4 * soft)
    else if (what === 'end') {
      if (playing) finish()
    }
  }
  function finish() {
    const i = state.at, before = state.best[i], score = shift.endless ? shift.right : shift.points, record = score > before, last = i >= night - 1
    if (record) state.best[i] = score
    state.stars[i] = Math.max(state.stars[i], shift.stars)
    const need = shift.endless || shift.stars > 2 ? 0 : Math.ceil(shift.perfect * [0.3, 0.55, 0.85][shift.stars])
    state.mine = { before, record, next: shift.endless ? 'Again' : last ? 'Night without end' : 'Next shift', go: shift.endless ? 'again' : last ? 'shift-' + night : 'next', hint: need ? 'The ' + ['first', 'second', 'third'][shift.stars] + ' star needs ' + need + ' points.' : '' }
    state.scene = 'over'
    state.still = ends = 0
    state.word = undefined
    state.pops = []
    sound.play('done', 0.6)
    keep()
  }
  const nextOne = () => {
    const i = state.stars.slice(0, night).findIndex((n) => !n)
    return i < 0 ? night : i
  }
  function act(action) {
    sound.unlock()
    if (action !== 'hold') sound.play('click', 0.5)
    if (action.startsWith('shift-')) go(+action.slice(6))
    else if (action === 'next') go(state.at + 1)
    else if (action === 'again') go(state.at)
    else if (action === 'home') home()
    else if (action === 'hold') {
      if (state.scene === 'play') shift.hold(!shift.hall.held)
    } else if (action === 'pause') {
      if (state.scene === 'play') state.scene = 'pause'
      else if (state.scene === 'pause') state.scene = 'play'
    } else if (action === 'sound') {
      state.sound = (state.sound + 2) % 3
      sound.on = state.sound > 0
      if (!sound.on) sound.hush()
      keep()
    } else if (action === 'fine') {
      state.asked = true
      state.fine = !state.fine
      if (scene) light()
      keep()
    }
  }
  const how = () => ({ touch: 'Tap a sorter to turn it. Near an edge, it turns that way.', gamepad: 'A turns the bright sorter, the left stick chooses another one.', keys: 'Click a sorter to turn it, or press its number.' })[device()]
  function go(i) {
    if (!scene) return
    state.games++
    state.seed = state.games + 1
    state.scene = 'play'
    open(i)
    const { level } = shift
    say(state.games < 3 || !i ? how() + '\nColour and shape say where a parcel goes.' : level.about + '.' + (level.blank ? '' : level.hurry && i === 1 ? ' The red ring is their time.' : ''), i ? 6 : 9)
    keep()
  }
  function home() {
    state.scene = 'title'
    state.still = 0
    if (scene) open(Math.min(nextOne(), night - 1))
  }
  /** Nobody has to find the setting: a picture that is late for seconds becomes a lighter one. */
  function watch(interval) {
    if (state.asked || !state.fine || !scene || state.clock < 2) return
    if (pace.late(interval)) {
      state.fine = false
      light()
    }
  }
  /** Turn a sorter to a way of the hall, or to its next one. */
  function turn(n, to) {
    state.chosen = n
    if (!shift.turn(n, to) && to !== undefined) sound.play('click', 0.3)
  }
  // A press on a sorter turns it at once. Whoever goes on and pulls gives the way with the pull.
  const zone = document.createElement('div')
  zone.id = 'parcels-zone'
  zone.style.cssText = 'position:absolute;inset:0;z-index:1;touch-action:none;display:none;'
  const holds = new Map(), place = (event) => cam.under((event.clientX / window.innerWidth) * 2 - 1, 1 - (event.clientY / window.innerHeight) * 2), wayOf = (x, z) => (Math.abs(x) > Math.abs(z) ? (x > 0 ? 0 : 2) : z > 0 ? 1 : 3)
  zone.addEventListener('pointerdown', (event) => {
    sound.unlock()
    state.touch = event.pointerType === 'touch'
    if (state.scene !== 'play') return
    const p = place(event)
    if (!p) return
    // A finger is wide: it may miss a sorter by a little.
    const reach = Math.max(1.5, cam.metres(state.touch ? 40 : 22)), [first] = shift.hall.sorters.map((o) => ({ o, x: p.x - o.x, z: p.z - o.z })).filter(({ x, z }) => Math.hypot(x, z) < reach).sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z))
    if (!first) return
    zone.setPointerCapture?.(event.pointerId)
    const { o, x, z } = first, side = wayOf(x, z), edge = Math.max(Math.abs(x), Math.abs(z)) > 0.5
    holds.set(event.pointerId, { n: o.n, x: p.x, z: p.z })
    if (edge && o.outs.includes(side) && shift.hall.wayOf(o) !== side) turn(o.n, side)
    else turn(o.n)
  })
  zone.addEventListener('pointermove', (event) => {
    const hold = holds.get(event.pointerId), p = hold && state.scene === 'play' && place(event)
    if (!p) return
    const x = p.x - hold.x, z = p.z - hold.z
    if (Math.hypot(x, z) < Math.max(0.7, cam.metres(20))) return
    if (shift.hall.sorters[hold.n].outs.includes(wayOf(x, z))) turn(hold.n, wayOf(x, z))
    Object.assign(hold, { x: p.x, z: p.z })
  })
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) zone.addEventListener(name, (event) => holds.delete(event.pointerId))
  document.body.appendChild(zone)
  document.addEventListener('pointerdown', (event) => (state.touch = event.pointerType === 'touch'), true)

  /** What a hand means on the screen, as a way of the hall: right, near, left, far. */
  const seenAs = (d) => (cam.side ? (d + 3) % 4 : d)
  /** The next sorter that lies that way on the screen. */
  function step(d) {
    const { sorters } = shift.hall, now = sorters[state.chosen], [a, b] = ways[seenAs(d)]
    const list = sorters.map((o) => ({ o, l: (o.x - now.x) * a + (o.z - now.z) * b, s: Math.abs((o.x - now.x) * -b + (o.z - now.z) * a) })).filter(({ l }) => l > 0.5).sort((p, q) => p.l + p.s * 2 - q.l - q.s * 2)
    if (list.length) state.chosen = list[0].o.n
  }
  let space = false, stick
  function hands() {
    const { keys, input } = game, { sorters } = shift.hall, pad = device() === 'gamepad'
    if (keys.size && !pad) state.touch = false
    for (let i = 0; i < sorters.length; i++) if (tapped(String(i + 1))) turn(i)
    if (tapped('q')) state.chosen = (state.chosen + sorters.length - 1) % sorters.length
    if (tapped('e') && !pad) state.chosen = (state.chosen + 1) % sorters.length
    if (!pad) [['arrowright', 'd'], ['arrowdown', 's'], ['arrowleft', 'a'], ['arrowup', 'w']].forEach((names, d) => tapped(...names) && turn(state.chosen, seenAs(d)))
    // The tunnels stand as long as the key is down.
    const down = keys.has(' ') && !pad
    if (down !== space) shift.hold((space = down))
    const look = input.pad?.look, x = look?.x ?? 0, y = look?.y ?? 0, way = Math.hypot(x, y) > 0.6 ? wayOf(x, -y) : undefined
    if (way !== stick && way !== undefined) turn(state.chosen, seenAs(way))
    stick = way
  }
  function frame(dt) {
    dt = Math.min(dt, 1 / 20)
    state.clock += dt
    sound.heard = Date.now()
    if (!models.ready) return
    if (!scene) {
      scene = makeScene(game, models)
      home()
    }
    const enter = tapped('enter'), restart = tapped('backspace'), leave = tapped('escape', 'p')
    if (enter || game.keys.size) sound.unlock()
    if (enter) {
      if (state.scene === 'title') act('shift-' + nextOne())
      else if (state.scene === 'pause') act('pause')
      else if (state.scene === 'over' && state.still > 0.8) act(state.mine.go)
    } else if (restart && state.scene !== 'title') act('again')
    else if (leave) act(state.scene === 'over' ? 'home' : 'pause')
    if (tapped('n')) act('sound')
    state.still += dt
    state.beat = Math.max(1, state.beat - dt * 2.4)
    const { scene: now } = state
    if (now === 'play') hands()
    else if (now !== 'pause') pilot.step()
    if (now !== 'pause') shift.step(dt)
    if (now === 'title' && shift.done && state.still > 5) {
      state.seed++
      open(state.at)
    }
    if (now === 'title' && !shift.done) state.still = 0
    if (now === 'over' && ends < shift.stars && state.still > 0.5 + ends * 0.42) sound.play('stamp', 0.7, 0.9 + ends++ * 0.12)
    if (now !== 'pause') {
      for (const p of state.pops) {
        p.age += dt
        p.up = 34 * (1 - Math.exp(-p.age * 3))
        p.shown = Math.round(clamp((1.7 - p.age) * 2.5, 0, 1) * 20) / 20
      }
      state.pops = state.pops.filter((p) => p.age < 1.7)
      if (state.word && (state.word.left -= dt) < 0.5) {
        state.word.shown = Math.max(0, Math.round(state.word.left * 20) / 10)
        if (state.word.left <= 0) state.word = undefined
      }
    }
    const { narrow, low } = display.page, sheet = now === 'title', card = now === 'over'
    // The hall has the part of the screen that the labels leave free.
    cam.step(dt, { hall: shift.hall, soft: sheet, free: narrow ? { top: sheet ? 0.03 : 0.16, foot: sheet ? 0.62 : card ? 0.5 : 0.1, left: 0.02, right: 0.02 } : { top: low ? 0.13 : 0.1, foot: 0.04, left: sheet ? (low ? 0.62 : 0.36) : 0.02, right: 0.02 } })
    scene.step(now === 'pause' ? 0 : dt, { chosen: now === 'play' && !state.touch ? state.chosen : -1, side: cam.side, least: cam.metres(23) })
    listen(dt)
    show()
  }
  function listen(dt) {
    const playing = state.scene === 'play', still = state.scene === 'pause', { hall } = shift, m = times(shift.streak)
    sound.loop('hum', still ? 0 : (playing ? 0.24 : 0.1) * (hall.held ? 0.7 : 1), hall.held ? 0.9 : 1)
    sound.loop('hall', playing ? 0.22 : 0.3)
    song.step(dt, { band: playing ? m : state.scene === 'over' ? 2 : 3, loud: state.sound === 2 && !still ? (playing ? 0.34 : 0.4) : 0, tempo: 1 + (playing ? 0.03 * m + (shift.endless ? Math.min(0.2, shift.time / 900) : 0) : 0), tune: [0, -2, 3, 5, 0][shift.level.look] })
  }
  let told = 0
  function show() {
    // The words follow at half the rate of the picture.
    if (++told % 2 && state.drawn === state.scene) return
    if (state.drawn !== state.scene) for (const part of [document.getElementById('pad'), document.querySelector('.stick-zone')]) if (part) part.style.display = 'none'
    state.drawn = state.scene
    const css = state.scene === 'play' ? 'block' : 'none', how_ = device()
    if (zone.shown !== css) zone.style.display = zone.shown = css
    if (css === 'none') holds.clear()
    const next = nextOne()
    if (state.scene === 'title') display.title({ ...state, next, start: (state.stars.some(Boolean) ? 'Go on with ' : 'Start with ') + all[next].name, list: all.map(({ name, hour }, i) => ({ name, hour, stars: state.stars[i], best: state.best[i], night: i === night })) })
    else if (state.scene === 'pause') display.pause({ ...state, shift })
    else if (state.scene === 'over') display.over({ ...state, shift })
    else display.play({ ...state, shift, keys: { keys: 'Space', gamepad: 'X' }[how_], tags: how_ === 'keys' ? shift.hall.sorters.map((o) => ({ n: o.n, on: o.n === state.chosen, ...cam.seen(o.x - (cam.side ? 1.05 : 1.05), 1, o.z + (cam.side ? -1.25 : 1.25)) })) : [] })
  }
  return {
    /** The game begins, or somebody has pressed R. */
    begin() {
      if (state.scene === 'play') act('again')
      else home()
    },
    frame,
    watch,
    pad(button) {
      state.touch = false
      const d = ['right', 'down', 'left', 'up'].indexOf(button), { move } = game.input.pad ?? {}
      if (state.scene === 'play') {
        if (d >= 0) {
          if (Math.hypot(move?.x ?? 0, move?.y ?? 0) > 0.4) step(d)
          else turn(state.chosen, seenAs(d))
        } else if (button === 'south') turn(state.chosen)
        else if (button === 'west') act('hold')
        else if (button === 'left-shoulder' || button === 'right-shoulder') state.chosen = (state.chosen + (button === 'left-shoulder' ? shift.hall.sorters.length - 1 : 1)) % shift.hall.sorters.length
        else if (button === 'start') act('pause')
        else return
      } else if (button === 'south') act(state.scene === 'title' ? 'shift-' + nextOne() : state.scene === 'pause' ? 'pause' : state.mine.go)
      else if (button === 'start' && state.scene === 'pause') act('pause')
      else if (button === 'east' && state.scene !== 'title') act('home')
      else if (button === 'west') act('sound')
      else return
      return true
    },
  }
}
