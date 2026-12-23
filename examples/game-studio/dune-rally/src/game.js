import * as THREE from 'three'
import { clock, gap, makeTaps } from '../../arcade/src/keys.js'
import { makeMarks } from '../../arcade/src/marks.js'
import { makeModels } from '../../arcade/src/models.js'
import { makePuffs } from '../../arcade/src/puffs.js'
import { makePace } from '../../arcade/src/pace.js'
import { makeSound } from '../../arcade/src/sound.js'
import { makeStore } from '../../arcade/src/store.js'
import { makeCamera, views } from './camera.js'
import { makeCar } from './car.js'
import { bendPath, makeDisplay } from './display.js'
import { makeDouble, makeTape, pack, unpack } from './double.js'
import { makeLamps } from './lamps.js'
import { looks } from './looks.js'
import { classes, medalOf, medals, pars, standing } from './rivals.js'
import { makeRoute } from './route.js'
import { routes as stages } from './routes.js'
import { scatter } from './scatter.js'
import { readValley } from './terrain.js'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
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

function makeSession(game) {
  const valley = readValley(game.project), routes = stages.map((_, i) => makeRoute(i)), car = makeCar(game, valley), cam = makeCamera(game, valley), sound = makeSound(game), store = makeStore('dune-rally'), tapped = makeTaps(game)
  const grounds = []
  for (const [id, object] of game.objects) if (id.startsWith('ground-') || id === 'plain') object.traverse((part) => {
    if (part.isMesh) grounds.push(part.material)
  })
  for (const { uniforms } of grounds) {
    // From far away the grain is a colour, not a pattern of dots.
    const { value: grain } = uniforms.imageMap1
    grain.generateMipmaps = true
    grain.minFilter = THREE.LinearMipmapLinearFilter
    grain.anisotropy = 8
    grain.needsUpdate = true
  }
  for (const route of routes) for (const note of route.notes) note.path = bendPath(note)
  const puffs = makePuffs(game, 700), marks = makeMarks(game, valley), lamps = makeLamps(game, car.object, grounds), double = makeDouble(game), display = makeDisplay(act, routes)
  const saved = store.read(), wind = [0.9, 0.35], order = {}, out = {}
  const state = {
    scene: 'title', chosen: clamp(Math.floor(saved.chosen) || 0, 0, 2), level: clamp(Math.floor(saved.level) || 0, 0, 2), best: saved.best ?? {}, splits: saved.splits ?? {}, tapes: saved.tapes ?? {}, medals: [], sound: saved.sound !== false, fine: saved.fine ?? true, asked: saved.fine !== undefined, drives: saved.drives ?? 0,
    stage: 0, shown: -1, rally: null, time: 0, clock: 0, after: 0, count: 0, veil: 0, veiling: 0, next: null, lost: 0, call: '', calling: 0, split: null, marks: [], gear: 1,
  }
  let route = routes[0], tape, ghost, dusty = 0
  sound.on = state.sound
  rankMedals()
  globalThis.rally = { act, cam, car, double, marks, puffs, routes, sound, state, valley }

  const keep = () => store.write({ best: state.best, splits: state.splits, tapes: state.tapes, chosen: state.chosen, level: state.level, sound: state.sound, drives: state.drives, ...(state.asked && { fine: state.fine }) })
  function rankMedals() {
    state.medals = routes.map((r, i) => (state.best[r.id] ? medalOf(i, state.best[r.id]) : -1))
  }
  /** The light and the road of a stage. */
  function visit(i) {
    state.stage = i
    route = car.route = routes[i]
    if (state.shown === i) return
    state.shown = i
    const { lens, lamps: lit, ...look } = looks[i], { project } = game
    const now = { ...project, ...look, occlusion: state.fine ? project.occlusion : 0, lens: { ...project.lens, ...lens, ...(!state.fine && { motionBlur: 0, contactShadows: 0, grain: 0 }) }, ...(!state.fine && { shadows: { distance: 55 } }) }
    game.sync(now)
    state.lit = lit ? 1 : 0.12
    puffs.light(now)
    puffs.values.wind.value.set(wind[0], 0, wind[1])
  }
  function place(i, speed) {
    car.place(i, speed)
    marks.clear()
    puffs.clear()
    cam.cut()
  }
  function act(action) {
    sound.unlock()
    if (action !== 'go') sound.play('click', 0.6)
    if (action.startsWith('stage:')) {
      const i = +action.slice(6)
      if (i !== state.chosen) choose(i)
    } else if (action === 'rally') cover(() => {
      state.rally = { times: [] }
      grid(0)
    })
    else if (action === 'stage') cover(() => {
      state.rally = null
      grid(state.chosen)
    })
    else if (action === 'again') cover(() => grid(state.stage))
    else if (action === 'next') cover(() => (state.rally.times.length < 3 ? grid(state.rally.times.length) : podium()))
    else if (action === 'home') cover(home)
    else if (action === 'reset' && state.scene === 'drive' && !state.next) cover(rescue)
    else if (action === 'view') {
      cam.view = (cam.view + 1) % views.length
      cam.cut()
      say(views[cam.view], 1.2)
    } else if (action === 'class') {
      state.level = (state.level + 1) % classes.length
      keep()
    } else if (action === 'sound') {
      state.sound = sound.on = !state.sound
      if (!state.sound) sound.hush()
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
    const i = state.shown, { position, quaternion } = car.object, p = position.clone(), q = quaternion.clone()
    state.shown = -1
    visit(i)
    position.copy(p)
    quaternion.copy(q)
  }
  /** The models of a scene arrive a little after the game has begun. */
  const made = makeModels(game, ['car', 'wheel-0', 'bush1', 'bush2', 'pebble', 'stake'])
  let filled = false
  function fill() {
    if (!made.ready) return
    filled = true
    double.fill(made)
    scatter(game, made, valley, routes)
  }
  const pace = makePace()
  /** Nobody has to find the setting: a picture that is late for seconds becomes a lighter one. */
  function watch(interval) {
    if (state.asked || !state.fine || state.clock < 1.5) return
    if (pace.late(interval)) picture(false)
  }
  /** Fade over, change something, fade back. */
  function cover(change) {
    if (state.next) return
    state.next = change
    state.veiling = 1
  }
  function choose(i) {
    state.chosen = i
    keep()
    cover(() => {
      visit(i)
      demo()
    })
  }
  /** Somebody drives behind the title. */
  function demo() {
    double.wear(null)
    place([170, 60, 150][state.stage] / route.step, 15)
    state.time = 0
  }
  function home() {
    state.scene = 'title'
    state.rally = null
    visit(state.chosen)
    demo()
  }
  function grid(i) {
    visit(i)
    place(route.begin)
    state.scene = 'grid'
    state.count = 4.6
    state.time = state.lost = state.turned = 0
    state.split = null
    state.marks = []
    state.call = ''
    tape = makeTape()
    ghost = unpack(state.tapes[route.id])
    double.wear(ghost ? 'ghost' : null)
  }
  function rescue() {
    // Back where the road was left, slower than before.
    place(clamp(Math.floor(car.at.i) - 1, route.begin, route.end - 4))
    state.lost = 0
  }
  function say(text, long = 1.6) {
    state.call = text
    state.calling = long
  }
  const share = (i) => clamp((i - route.start) / (route.end - route.start), 0, 1), checks = [1 / 3, 2 / 3]
  function splits() {
    const at = share(car.at.i), n = state.marks.length
    if (n < checks.length && at >= checks[n]) {
      state.marks.push(state.time)
      const mine = state.splits[route.id], lead = standing(state.level, [state.stage], [1e6])[0], other = mine?.[n] ?? lead.time * (checks[n] * 0.985 + 0.015)
      state.split = { gap: state.time - other, to: mine ? 'to your best' : 'to ' + lead.name, left: 3.6 }
      sound.play(state.split.gap <= 0 ? 'split' : 'late', 0.7)
    } else if (at >= 1) finish()
  }
  function finish() {
    const { id } = route, best = state.best[id], time = Math.round(state.time * 100) / 100
    state.scene = 'done'
    state.after = 0
    state.finished = time
    state.before = best
    state.record = !best || time < best
    state.drives++
    if (state.record) {
      state.best[id] = time
      state.splits[id] = state.marks
      state.tapes[id] = pack(tape)
      rankMedals()
    }
    if (state.rally) state.rally.times.push(time)
    keep()
    state.split = null
    say(clock(time), 3)
    sound.play('finish', 0.7)
  }
  function showResult() {
    state.scene = 'result'
    state.after = 0
    double.wear('car')
    cam.cut()
    marks.clear()
    puffs.clear()
  }
  function podium() {
    state.scene = 'podium'
    state.after = 0
    visit(0)
    tape = unpack(state.tapes[route.id]) ?? tape
    double.wear('car')
    cam.cut()
    const place_ = standing(state.level, [0, 1, 2], state.rally.times).find((r) => r.you).place
    sound.play(place_ < 4 ? 'finish' : 'split', 0.8)
  }

  function command() {
    const { input } = game, pad = input.pad
    order.steer = clamp(input.moveX, -1, 1)
    order.drive = clamp(input.moveY + (pad?.drive ?? 0), -1, 1)
    order.brake = clamp(pad?.brake ?? 0, 0, 1)
    // The left trigger stops the car, and then drives it back.
    if (order.brake > 0.05 && car.speed < 1.5 && order.drive < 0.1) {
      order.drive = -order.brake
      order.brake = 0
    }
    order.hand = game.keys.has(' ') || pad?.keys?.has?.(' ') ? 1 : 0
    return order
  }
  /** Dust, stones and tracks of a car that is on the ground. */
  function dirt(dt, object, speed, slip, wheels, vx, vz) {
    dusty += dt * clamp(Math.abs(speed) * 6.5 + Math.abs(slip) * 160, 0, 230) * (state.fine ? 1 : 0.55)
    const side = { x: 1, y: 0, z: 0 }, q = object.quaternion
    const a = new THREE.Vector3(side.x, 0, 0).applyQuaternion(q), n = new THREE.Vector3(0, 0, -1).applyQuaternion(q)
    while (dusty > 1) {
      dusty--
      const r = Math.random, back = r() < 0.82, i = (back ? 2 : 0) + (r() < 0.5 ? 0 : 1), w = wheels[i]
      if (!w) continue
      const [x, y, z] = w, away = (i % 2 ? 1 : -1) * (0.3 + r() * 0.9), thrown = Math.abs(speed) * (back ? 0.10 : 0.05), much = clamp(Math.abs(speed) / 22 + Math.abs(slip) * 1.4, 0.15, 1.15)
      puffs.add(x + (r() - 0.5) * 0.3, y - 0.2, z + (r() - 0.5) * 0.3, vx * (0.3 + r() * 0.35) - n.x * thrown + a.x * away * (1 + thrown), 0.5 + r() * (0.7 + thrown), vz * (0.3 + r() * 0.35) - n.z * thrown + a.z * away * (1 + thrown), 0.8 + r() * 1.7, 0.16 + r() * 0.2, 1.2 + r() * 2.2 * much, (0.12 + r() * 0.2) * much)
      if (r() < 0.07 * much) puffs.add(x, y - 0.24, z, vx * 0.55 - n.x * 3 + (r() - 0.5) * 3, 1.6 + r() * 3.2, vz * 0.55 - n.z * 3 + (r() - 0.5) * 3, 0.55 + r() * 0.4, 0.018 + r() * 0.022, 0.03, 2)
    }
    for (let i = 0; i < 4; i++) {
      const w = wheels[i]
      if (w && Math.abs(speed) > 0.6) marks.roll(i, w[0], w[2], n.x, n.z, i < 2 ? 0.26 : 0.34 + Math.min(0.3, Math.abs(slip) * 0.7))
      else marks.lift(i)
    }
  }
  const touching = [], spot = new THREE.Vector3()
  function dirtOfDouble(dt) {
    const { object, wheels, speed } = double, n = new THREE.Vector3(0, 0, -1).applyQuaternion(object.quaternion)
    wheels.forEach((w, i) => {
      spot.copy(w.position).applyQuaternion(object.quaternion).add(object.position)
      touching[i] = spot.y - valley.height(spot.x, spot.z) < 0.48 ? [spot.x, spot.y, spot.z] : null
    })
    dirt(dt, object, speed, 0, touching, n.x * speed, n.z * speed)
  }

  function frame(dt) {
    dt = Math.min(dt, 1 / 20)
    state.clock += dt
    if (!filled) fill()
    sound.heard = Date.now()
    const enter = tapped('enter'), jump = tapped(' '), { scene } = state
    if (enter || jump || game.keys.size) sound.unlock()
    if (tapped('m')) act('sound')
    if (tapped('c') && scene === 'drive') act('view')
    if (tapped('b')) act('reset')
    if (state.calling > 0 && (state.calling -= dt) <= 0) state.call = ''
    if (state.split && (state.split.left -= dt) <= 0) state.split = null
    if (scene === 'title') {
      if (tapped('arrowleft', 'a')) choose((state.chosen + 2) % 3)
      if (tapped('arrowright', 'd')) choose((state.chosen + 1) % 3)
      if (enter || jump) act('rally')
      car.read(dt)
      car.pilot(out)
      car.drive(dt, out.drive, out.steer, out.brake, 0)
      if ((car.at.i > route.end || car.turned > 1 || Math.abs(car.at.side) > 16) && !state.next) cover(demo)
    } else if (scene === 'grid') {
      car.read(dt)
      const { drive, steer } = command(), before = Math.ceil(state.count)
      state.count -= dt
      // The engine can be heard before the start, but the brakes hold.
      car.drive(dt, 0, steer, 1, 1)
      car.revs = 0.2 + 0.55 * Math.max(0, drive)
      const now = Math.ceil(state.count)
      if (now < before && now > 0 && now < 4) {
        say(String(now), 0.9)
        sound.play('beep', 0.8)
      }
      if (state.count <= 0) {
        state.scene = 'drive'
        say('Go', 0.8)
        sound.play('go', 0.9)
      }
    } else if (scene === 'drive') {
      state.time += dt
      car.read(dt)
      const { drive, steer, brake, hand } = command()
      car.drive(dt, drive, steer, brake, hand)
      tape.note(dt, car.object)
      if (ghost && !double.follow(ghost, state.time)) double.wear(null)
      const off = Math.abs(car.at.side)
      state.lost = off > 24 ? state.lost + dt : 0
      if (off > 24 && !state.call) say('The road is behind you', 1)
      if ((state.lost > 2.5 || car.turned > 1.4) && !state.next) cover(rescue)
      splits()
    } else if (scene === 'done') {
      state.after += dt
      car.read(dt)
      tape.note(dt, car.object)
      car.pilot(out)
      car.drive(dt, 0, out.steer, clamp(state.after * 0.5, 0, 0.8), 0)
      if (state.after > 2.8 && !state.next) cover(showResult)
    } else {
      // The drive once more, as the television has seen it.
      state.after += dt
      if (!double.follow(tape, state.after)) {
        state.after = 0
        cam.cut()
      }
      route.find(double.object.position.x, double.object.position.z, Math.max(0, state.seen ?? 0), (state.seenAt ??= { i: 0, side: 0 }), state.after < 0.2 ? 999 : 12)
      state.seen = state.seenAt.i
      car.place(1)
      if ((enter || jump) && !state.next) act(buttons()[0][1])
    }
    if (scene === 'title' || scene === 'drive' || scene === 'done') {
      if (car.landed) {
        const hard = clamp(car.landed * 1.3, 0.2, 1)
        sound.play('land', hard)
        cam.hit(hard * 0.7)
        for (let i = 0; i < 14; i++) puffs.add(car.position.x + (Math.random() - 0.5) * 2, car.position.y + 0.1, car.position.z + (Math.random() - 0.5) * 3, car.velocity[0] * 0.5 + (Math.random() - 0.5) * 5, 0.6 + Math.random(), car.velocity[2] * 0.5 + (Math.random() - 0.5) * 5, 1.2 + Math.random(), 0.4, 2.4, 0.22)
      }
      // A sudden loss of speed is a rock.
      if (state.pace - car.pace > 5) {
        sound.play('crash', clamp((state.pace - car.pace) / 12, 0.4, 1), 1, 0.4)
        cam.hit(1)
      }
      state.pace = car.pace
      dirt(dt, car.object, car.speed, car.slip, car.wheels.map((w) => (w.support !== undefined ? w.position : null)), car.velocity[0], car.velocity[2])
    } else if (scene === 'result' || scene === 'podium') dirtOfDouble(dt)
    const shown = scene === 'result' || scene === 'podium' ? double : car
    const { sunward, lit } = puffs.values, { position: p } = shown.object
    lit.value += (valley.sunny(p.x, p.y + 0.8, p.z, sunward.value) - lit.value) * Math.min(1, dt * 5)
    puffs.step(dt)
    marks.step(dt)
    lamps.draw(shown.object, state.lit, shown === car ? clamp((car.braking ?? 0) + (scene === 'grid' ? 1 : 0), 0, 1) : 0)
    if (scene === 'title') cam.tv(dt, car.object, route, car.at.i)
    else if (scene === 'grid') cam.grid(car, clamp(1 - (state.count - 0.7) / 3.9, 0, 1))
    else if (shown === double) cam.tv(dt, double.object, route, state.seen)
    else cam.drive(dt, car)
    fade(dt)
    listen(scene, shown)
    show()
  }
  function fade(dt) {
    if (state.veiling) {
      state.veil = Math.min(1, state.veil + dt * 5)
      if (state.veil === 1) {
        const change = state.next
        state.next = null
        state.veiling = 0
        change?.()
      }
    } else state.veil = Math.max(0, state.veil - dt * 3)
    display.page.veil(state.veil, '#1a120c')
  }
  function listen(scene, shown) {
    const speed = Math.abs(shown.speed), far = shown === double || scene === 'title' ? clamp(9 / (3 + game.camera.position.distanceTo(shown.object.position)), 0.12, 0.7) : 1
    const revs = shown === double ? clamp(0.32 + ((speed % 6.6) / 6.6) * 0.5, 0.2, 1) : car.revs, push = scene === 'grid' ? 0.4 : shown === double ? 0.8 : clamp(car.throttle ?? 0, 0, 1)
    state.push = (state.push ?? 0) + (push - (state.push ?? 0)) * 0.25
    state.revs = (state.revs ?? 0) + (revs - (state.revs ?? 0)) * 0.3
    const rate = 0.42 + state.revs * 1.05
    sound.loop('engine', (0.2 + 0.5 * state.push) * far, rate)
    sound.loop('coast', 0.4 * (1 - state.push * 0.8) * far, rate)
    const down = shown === double || car.down
    sound.loop('gravel', down ? clamp(speed / 36, 0, 0.75) * far : 0, 0.8 + speed * 0.014)
    sound.loop('slide', shown === car && down ? clamp((Math.abs(car.slip) - 0.12) * 1.9, 0, 0.8) * clamp(speed / 8, 0, 1) * far : 0)
    sound.loop('wind', clamp((speed - 9) / 40, 0, 0.55) * far)
    if (shown === car && car.gear !== state.gear) {
      if (car.gear > state.gear && speed > 4) sound.play('shift', 0.45 * far, 1, 0.3)
      state.gear = car.gear
    }
    if (state.held > 0.7 && push < 0.1 && speed > 10) sound.play('blow', 0.4 * far, 1, 0.7)
    state.held = push
  }

  const placeOf = (n) => ['', 'You win', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth'][n]
  function buttons() {
    if (state.scene === 'podium') return [['Drive the rally again', 'rally'], ['Choose a stage', 'home']]
    if (state.rally) return state.rally.times.length < 3 ? [['Next: ' + routes[state.rally.times.length].name, 'next'], ['Leave the rally', 'home']] : [['See the final result', 'next']]
    return [['Drive it again', 'again'], ['Choose a stage', 'home']]
  }
  /** The next two calls, as the co-driver reads them. */
  function calls() {
    const at = car.at.i * route.step, list = route.notes.filter((n) => n.at + Math.min(12, n.long * 0.4) > at).slice(0, 2)
    return list.filter((n, i) => i || n.at - at < Math.max(110, car.speed * 5)).map((note) => ({ note, far: Math.max(0, Math.round((note.at - at) / 10) * 10) }))
  }
  function hints() {
    if (state.drives > 1 || state.scene === 'done' || state.time > 14 || game.input.device === 'touch') return ''
    return game.input.device === 'gamepad'
      ? 'Right trigger: drive\nLeft trigger: brake\n' + game.input.nameOf('jump') + ': handbrake for tight bends\nBends go from 1, a hairpin, to 6, nearly straight'
      : 'W and S: drive and brake\nA and D: steer\nSpace: handbrake for tight bends\nB: back to the road, C: another view, R: start again\nBends go from 1, a hairpin, to 6, nearly straight'
  }
  let told = 0
  function show() {
    // The display follows at half the rate of the picture.
    if (++told % 2 && state.drawn === state.scene) return
    const { scene } = state, touch = game.input.device === 'touch', driving = scene === 'grid' || scene === 'drive'
    if (state.drawn !== scene || state.padded !== driving) {
      state.padded = driving
      for (const part of [document.getElementById('pad'), document.querySelector('.stick-zone')]) if (part) part.style.visibility = driving ? 'visible' : 'hidden'
      const label = document.getElementById('jump')
      if (label) label.textContent = 'Handbrake'
    }
    state.drawn = scene
    if (scene === 'title') display.title(state)
    else if (scene === 'result') {
      const table = standing(state.level, [state.stage], [state.finished]), mine = table.find((r) => r.you), medal = medalOf(state.stage, state.finished)
      const sub = state.record ? (state.before ? 'Your best time here by ' + gap(state.finished - state.before).slice(1) + ' s' : 'Your first time here') : 'Your best time here is ' + clock(state.best[route.id])
      const aim = medal !== 0 && medals[medal < 0 ? 2 : medal - 1]
      display.result({ head: route.name + ', ' + (mine.place === 1 ? 'fastest' : placeOf(mine.place).toLowerCase()), sub: sub + (aim ? '. ' + aim[0] + ' at ' + clock(Math.floor(pars[state.stage] * aim[1] * 100) / 100) : ''), table, medal, buttons: buttons() })
    } else if (scene === 'podium') {
      const table = standing(state.level, [0, 1, 2], state.rally.times), mine = table.find((r) => r.you)
      const more = mine.place === 1 && state.level < 2 ? '. Now try the ' + classes[state.level + 1].name + ' class' : ''
      display.result({ head: mine.place === 1 ? 'You win the rally' : placeOf(mine.place) + ' in the rally', sub: classes[state.level].name + ' class, three stages' + more, table, medal: -1, buttons: buttons() })
    } else
      display.drive({
        where: state.rally ? 'Stage ' + (state.stage + 1) + ' of 3, ' + route.name : route.name, time: scene === 'done' ? state.finished : state.time, split: state.split, notes: scene === 'done' ? [] : calls(), touch,
        speed: Math.round(Math.abs(car.speed) * 3.6), revs: car.revs, gear: car.speed < -0.8 ? 'R' : scene === 'grid' ? 'N' : String(car.gear), done: share(car.at.i), splits: checks,
        ghost: ghost && scene === 'drive' && double.object.visible ? share(ghostAt()) : undefined, call: state.call, hint: hints(),
      })
  }
  const seen = { i: 0, side: 0 }
  function ghostAt() {
    if (state.time < 0.3) seen.i = route.begin
    route.find(double.object.position.x, double.object.position.z, seen.i, seen, 14)
    return seen.i
  }
  return {
    /** The game begins, or somebody has pressed R: the stage starts again. */
    begin() {
      state.next = null
      state.veiling = 0
      if (state.scene === 'grid' || state.scene === 'drive') grid(state.stage)
      else home()
    },
    frame,
    watch,
    pad(button) {
      const { scene } = state
      if (scene === 'drive') {
        if (button === 'north') act('view')
        else if (button === 'west' || button === 'east') act('reset')
        else return
        return true
      }
      if (button === 'south') {
        if (scene === 'title') act('rally')
        else if (scene === 'result' || scene === 'podium') act(buttons()[0][1])
        else return
        return true
      }
      if (scene === 'title') {
        if (button === 'left') choose((state.chosen + 2) % 3)
        else if (button === 'right') choose((state.chosen + 1) % 3)
        else if (button === 'north') act('stage')
        else if (button === 'west') act('class')
        else return
        return true
      }
      if (button === 'east' && (scene === 'result' || scene === 'podium')) {
        act('home')
        return true
      }
    },
  }
}
