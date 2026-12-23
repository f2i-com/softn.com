import * as THREE from 'three'
import { clock, gap, makeTaps } from '../../arcade/src/keys.js'
import { makeModels } from '../../arcade/src/models.js'
import { makeMarks } from '../../arcade/src/marks.js'
import { makePuffs } from '../../arcade/src/puffs.js'
import { makePace } from '../../arcade/src/pace.js'
import { makeSound } from '../../arcade/src/sound.js'
import { makeStore } from '../../arcade/src/store.js'
import { makeCamera, views } from './camera.js'
import { makeCourse } from './course.js'
import { makeDisplay } from './display.js'
import { ghostly } from './ghost.js'
import { looks } from './looks.js'
import { makePilot, makeRide } from './ride.js'
import { makeRider } from './rider.js'
import { classes, medalOf, medals, pars, standing } from './rivals.js'
import { middle, runs } from './runs.js'
import { makeScenery, models } from './scenery.js'
import { readSlope } from './slope.js'
import { makeSnowfall } from './snowfall.js'
import { makeDouble, makeTape, pack, unpack } from './tape.js'
import { makeWoods } from './woods.js'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), missed = 2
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
  const slope = readSlope(game.project), woods = makeWoods(game, slope), course = makeCourse(slope), ride = makeRide(slope, woods, course), pilot = makePilot(course, slope), cam = makeCamera(game, slope), sound = makeSound(game), store = makeStore('snowcap-sprint'), tapped = makeTaps(game), display = makeDisplay(act)
  const puffs = makePuffs(game, 900), snowfall = makeSnowfall(game)
  // A groove in the snow: one of its walls is lit, the other is not.
  const marks = makeMarks(game, slope, { count: 480, tone: '#9fb4d2', look: 'float wall=smoothstep(.35,.85,abs(x));mark.rgb=mix(tone,x>0. ? tone*1.35 : tone*.55,wall);mark.a=smoothstep(1.,.8,abs(x))*(.55+.35*wall);' })
  // Snow in the air is darker than snow in the sun, or nobody would see it.
  puffs.values.tone.value.set('#c0d0e8')
  puffs.values.stones.value.set('#eaf1fb')
  puffs.values.wind.value.set(0.5, 0, 0.2)
  const grounds = []
  for (const [id, object] of game.objects) if (/^(ground|range)-/.test(id)) object.traverse((part) => {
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
  const saved = store.read(), order = { steer: 0, tuck: 0, brake: 0, jump: false, flip: 0 }, double = makeDouble(), ghostRide = makeDouble()
  const state = {
    scene: 'title', chosen: clamp(Math.floor(saved.chosen) || 0, 0, 2), level: clamp(Math.floor(saved.level) || 0, 0, 2), best: saved.best ?? {}, splits: saved.splits ?? {}, tapes: saved.tapes ?? {}, medals: [], sound: saved.sound !== false, fine: saved.fine ?? true, asked: saved.fine !== undefined, rides: saved.rides ?? 0,
    run: 0, shown: -1, cup: null, raw: 0, added: 0, made: 0, clock: 0, after: 0, count: 0, veil: 0, veiling: 0, next: null, lost: 0, call: '', calling: 0, split: null, news: null, marks: [], tricks: 0,
  }
  let tape, ghost, scenery, rider, phantom, spray = 0, wasUp = 0, before = { x: 0, z: 0 }
  sound.on = state.sound
  rankMedals()
  globalThis.snowcap = { act, cam, course, order, pilot, ride, slope, state, woods }

  const keep = () => store.write({ best: state.best, splits: state.splits, tapes: state.tapes, chosen: state.chosen, level: state.level, sound: state.sound, rides: state.rides, ...(state.asked && { fine: state.fine }) })
  function rankMedals() {
    state.medals = runs.map((r, i) => (state.best[r.id] ? medalOf(i, state.best[r.id]) : -1))
  }
  const time = () => Math.max(0, state.raw + state.added)
  /** The light and the gates of a run. */
  function visit(i) {
    state.run = i
    scenery?.show(i)
    if (state.shown === i) return
    state.shown = i
    const { lens, lamps = 0, flakes = 0, mark, ...look } = looks[i], { project } = game
    const now = { ...project, ...look, occlusion: state.fine ? project.occlusion : 0, lens: { ...project.lens, ...lens, ...(!state.fine && { motionBlur: 0, contactShadows: 0, grain: 0 }) }, ...(!state.fine && { shadows: { distance: 45 } }) }
    game.sync(now)
    for (const { uniforms } of grounds) uniforms.lamps.value = lamps
    puffs.light(now)
    puffs.values.lit.value = 1
    if (lamps) puffs.values.skylight.value.setRGB(0.34, 0.33, 0.36)
    marks.values.tone.value.set(mark)
    snowfall.show(state.fine ? flakes : flakes * 0.7, lamps ? '#dfe6ff' : '#ffffff')
    // Models that `sync` has put back.
    if (scenery) {
      hideSources()
      rider.wear()
      phantom.wear()
    }
  }
  function hideSources() {
    for (const id of [...drawn, 'ghost']) game.objects.get(id).visible = false
  }
  function place(z, speed, aside) {
    ride.place(state.run, z, speed, aside)
    before = { x: ride.position.x, z: ride.position.z }
    for (const wheel of ['board', 'ghost']) marks.lift(wheel)
    cam.cut()
  }
  function act(action) {
    sound.unlock()
    sound.play('click', 0.6)
    if (action.startsWith('run:')) {
      const i = +action.slice(4)
      if (i !== state.chosen) choose(i)
    } else if (action === 'cup') cover(() => {
      state.cup = { times: [] }
      gate(0)
    })
    else if (action === 'one') cover(() => {
      state.cup = null
      gate(state.chosen)
    })
    else if (action === 'again') cover(() => gate(state.run))
    else if (action === 'next') cover(() => (state.cup.times.length < 3 ? gate(state.cup.times.length) : podium()))
    else if (action === 'home') cover(home)
    else if (action === 'reset' && state.scene === 'ride' && !state.next) cover(rescue)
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
    state.shown = -1
    visit(state.run)
  }
  /** The models are read a little after the game has begun. */
  const drawn = [...models, 'tree-0', 'tree-1', 'tree-2', 'far-tree-0', 'far-tree-1', 'far-tree-2'], made = makeModels(game, [...drawn, 'ghost', 'board'])
  function fill() {
    if (!made.ready) return
    woods.plant(made)
    scenery = makeScenery(game, made, slope, course)
    scenery.show(state.run)
    rider = makeRider(game)
    phantom = makeRider(game, ghostly(game, made))
    phantom.show(false)
    hideSources()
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
  const clean = () => {
    marks.clear()
    puffs.clear()
  }
  /** Somebody rides behind the title. */
  function demo() {
    clean()
    pilot.reset()
    ride.done = {}
    place([330, 262, 345][state.run], 15)
  }
  function home() {
    state.scene = 'title'
    state.cup = null
    ghost = undefined
    phantom?.show(false)
    visit(state.chosen)
    demo()
  }
  /** Up in the start, before the clock runs. */
  function gate(i) {
    visit(i)
    clean()
    place(course.start + 2.4)
    if (rider) rider.joy = 0
    Object.assign(state, { scene: 'gate', count: 4.4, raw: 0, added: 0, made: 0, lost: 0, split: null, news: null, marks: [], call: '', tricks: 0, off: 0 })
    ride.done = {}
    tape = makeTape()
    ghost = unpack(state.tapes[runs[i].id])
  }
  function rescue() {
    // Back in the middle of the run, a little further up.
    const { position: p } = ride
    place(Math.min(course.start, p.z + 3), 5, 0)
    state.lost = state.off = 0
  }
  function say(text, long = 1.6) {
    state.call = text
    state.calling = long
  }
  function tell(text, seconds) {
    state.news = { text, seconds, left: 1.9 }
    state.added = Math.round((state.added + seconds) * 100) / 100
  }
  const share = (z) => clamp((course.start - z) / (course.start - course.finish), 0, 1), checks = [1 / 3, 2 / 3]
  function rules() {
    const { position: p } = ride
    course.passed(state.run, before, p, (g, i, through) => {
      if (through) {
        state.made++
        sound.play('gate', 0.55, 1 + (i % 2) * 0.12)
      } else {
        tell('Gate missed', missed)
        sound.play('miss', 0.8)
      }
    })
    // Poles give way.
    if (p.y - slope.height(p.x, p.z) < 1.4) for (const pole of scenery?.of(state.run).poles ?? []) if (Math.abs(pole.z - p.z) < 0.8 && Math.abs(pole.x - p.x) < 0.42 && !pole.fast) {
      scenery.push(pole, 9 + ride.speed * 0.3)
      ride.velocity.multiplyScalar(0.97)
      sound.play('flag', 0.9, 0.95 + Math.random() * 0.1)
    }
    if (ride.trick) {
      tell(ride.trick.name + (ride.trick.clean ? '' : ', rough landing'), -ride.trick.seconds)
      state.tricks += ride.trick.seconds
      sound.play('trick', 0.7, ride.trick.seconds > 1.5 ? 1.12 : 1)
    }
    if (ride.fell) say({ tree: 'Into a tree', spin: 'Landed sideways', flip: 'Not all the way round', hard: 'Too hard a landing', rock: 'Off the rocks' }[ride.fell], 1.5)
    const at = share(p.z), n = state.marks.length
    if (n < checks.length && at >= checks[n]) {
      state.marks.push(time())
      const mine = state.splits[runs[state.run].id], lead = standing(state.level, [state.run], [1e6])[0], other = mine?.[n] ?? lead.time * (checks[n] * 0.98 + 0.02)
      state.split = { gap: time() - other, to: mine ? 'to your best' : 'to ' + lead.name, left: 3.6 }
      sound.play(state.split.gap <= 0 ? 'split' : 'late', 0.6)
    } else if (at >= 1) finish()
  }
  function finish() {
    const { id } = runs[state.run], best = state.best[id], all = Math.round(time() * 100) / 100
    state.scene = 'done'
    state.after = 0
    state.finished = all
    state.before = best
    state.record = !best || all < best
    state.rides++
    if (state.record) {
      state.best[id] = all
      state.splits[id] = state.marks
      state.tapes[id] = pack(tape)
      rankMedals()
    }
    if (state.cup) state.cup.times.push(all)
    keep()
    state.split = null
    say(clock(all), 3)
    sound.play('finish', 0.7)
  }
  function showResult() {
    Object.assign(state, { scene: 'result', after: 0 })
    double.mode = 'still'
    phantom?.show(false)
    clean()
    cam.cut()
  }
  function podium() {
    Object.assign(state, { scene: 'podium', after: 0 })
    phantom?.show(false)
    const z = course.finish - 14
    clean()
    place(z)
    // The chest to the valley, the finish and its people behind.
    ride.yaw = -Math.PI / 2
    if (rider) rider.joy = 1
    sound.play(standing(state.level, [0, 1, 2], state.cup.times).find((r) => r.you).place < 4 ? 'finish' : 'split', 0.8)
  }

  let pushed = 0
  function command() {
    const { input } = game, pad = input.pad, up = clamp(input.moveY + (pad?.drive ?? 0) - (pad?.brake ?? 0), -1, 1)
    order.steer = clamp(input.moveX, -1, 1)
    order.jump = game.keys.has(' ') || !!pad?.keys?.has?.(' ')
    // On the snow this is a tuck or the brake. In the air a new push starts a flip.
    const now = Math.abs(up) > 0.55 ? Math.sign(up) : 0
    order.flip = ride.mode === 'air' && now && now !== pushed ? -now : 0
    pushed = now
    order.tuck = Math.max(0, up)
    order.brake = Math.max(0, -up)
    return order
  }
  /** Snow that a board throws, and the groove that it leaves. */
  function snow(dt, who, wheel = 'board') {
    const { position: p, velocity: v, speed, mode } = who, r = Math.random, fx = speed > 0.5 ? v.x / speed : 0, fz = speed > 0.5 ? v.z / speed : -1
    if (mode === 'ride' && speed > 0.8) {
      const flat = Math.min(1, Math.abs(who.edge) * 1.3), wide = 0.05 + 0.11 * (1 - flat) + 0.55 * Math.min(1, who.skid)
      marks.roll(wheel, p.x, p.z, fx, fz, (0.55 + 0.4 * flat) * (1 - 0.45 * Math.min(1, who.skid)), wide)
    } else marks.lift(wheel)
    if (wheel !== 'board') return
    const much = mode === 'ride' ? clamp((Math.abs(who.edge) * 0.85 + who.skid * 1.5 + who.powder * 0.9) * (speed / 17), 0, 1.7) : mode === 'down' ? clamp(speed / 7, 0, 1.4) : 0
    spray += dt * much * 320 * (state.fine ? 1 : 0.5)
    // It flies to the outside of the bend.
    const side = Math.sign(who.edge || 1), ox = fz * side, oz = -fx * side
    while (spray > 1) {
      spray--
      // A sheet of snow that starts at the edge, with lumps in it. It keeps much of the board's speed.
      const back = r() * 1.1 - 0.5, high = r(), out = (1.6 + high * 4.2) * (0.45 + 0.6 * much), lump = r() < 0.3, keep = 0.5 + r() * 0.42
      puffs.add(p.x - fx * back + ox * 0.14, p.y + 0.05, p.z - fz * back + oz * 0.14, v.x * keep + ox * out + (r() - 0.5) * 0.9, (0.6 + high * 4.4) * (0.4 + much * 0.7), v.z * keep + oz * out + (r() - 0.5) * 0.9, lump ? 0.5 + r() * 0.4 : 0.4 + r() * 0.8, lump ? 0.016 + r() * 0.034 : 0.16 + r() * 0.14, lump ? 0.02 : 0.7 + r() * 1.3 * much, lump ? 2 : (0.26 + r() * 0.36) * Math.min(1, 0.45 + much * 0.6))
    }
  }
  function burst(p, v, much) {
    const r = Math.random
    for (let i = 0; i < 16 + 26 * much; i++) {
      // It goes out in a ring, some of it in lumps.
      const a = r() * 6.283, out = 1.5 + r() * 5 * much, lump = r() < 0.3
      puffs.add(p.x + Math.cos(a) * 0.3, p.y + 0.06, p.z + Math.sin(a) * 0.4, v.x * (0.2 + r() * 0.55) + Math.cos(a) * out, 0.5 + r() * 2.6 * much, v.z * (0.2 + r() * 0.55) + Math.sin(a) * out, 0.5 + r() * 0.8, lump ? 0.02 + r() * 0.03 : 0.12, lump ? 0.02 : 0.6 + r() * 1.0, lump ? 2 : 0.1 + r() * 0.16)
    }
  }
  /** What is heard and seen when somebody jumps, lands or falls. */
  function events(who, near) {
    if (who.took && who.speed > 3) {
      sound.play('pop', 0.6 * near, 1, 0.3)
      sound.play('whoosh', 0.5 * near, 1, 0.5)
    }
    if (who.landed) {
      const hard = clamp(who.landed / 9, 0.12, 1)
      if (hard > 0.2) sound.play('land', hard * near, 0.95 + Math.random() * 0.1, 0.15)
      if (who === ride) cam.hit(hard * 0.55)
      wasUp = Math.max(wasUp, hard * 0.2)
      if (hard > 0.3) burst(who.position, who.velocity, hard)
    }
    if (who.fell) {
      sound.play('crash', near, 1, 0.5)
      if (who === ride) cam.hit(1)
      rider?.fall()
      burst(who.position, who.velocity, 1.4)
    }
    if (who.netted > 1.5) {
      sound.play('flag', clamp(who.netted / 6, 0.3, 1) * near, 0.6, 0.25)
      if (who === ride) cam.hit(clamp(who.netted / 14, 0.1, 0.6))
    }
  }

  function frame(dt) {
    dt = Math.min(dt, 1 / 20)
    state.clock += dt
    if (!scenery) fill()
    sound.heard = Date.now()
    const enter = tapped('enter'), jump = tapped(' '), { scene } = state, { position: p } = ride
    if (enter || jump || game.keys.size) sound.unlock()
    if (tapped('m')) act('sound')
    if (tapped('c') && scene === 'ride') act('view')
    if (tapped('b')) act('reset')
    if (state.calling > 0 && (state.calling -= dt) <= 0) state.call = ''
    if (state.split && (state.split.left -= dt) <= 0) state.split = null
    if (state.news && (state.news.left -= dt) <= 0) state.news = null
    before.x = p.x
    before.z = p.z
    let shown = ride
    if (scene === 'title') {
      if (tapped('arrowleft', 'a')) choose((state.chosen + 2) % 3)
      if (tapped('arrowright', 'd')) choose((state.chosen + 1) % 3)
      if (enter || jump) act('cup')
      pilot.fly(ride, order)
      ride.step(dt, order)
      if ((p.z < course.finish + 6 || ride.mode === 'down') && !state.next) cover(demo)
    } else if (scene === 'gate') {
      const was = Math.ceil(state.count)
      state.count -= dt
      command()
      const now = Math.ceil(state.count)
      if (now < was && now > 0 && now < 4) {
        say(String(now), 0.9)
        sound.play('beep', 0.8)
      }
      if (state.count <= 0) {
        state.scene = 'ride'
        ride.go()
        say('Go', 0.8)
        sound.play('go', 0.9)
      }
    } else if (scene === 'ride') {
      state.raw += dt
      ride.step(dt, command())
      tape.note(dt, ride)
      rules()
      const off = Math.abs(p.x - middle(runs[state.run], p.z)) - runs[state.run].half
      state.off = off > 14 || (ride.mode === 'ride' && ride.speed < 0.7) ? (state.off ?? 0) + dt : 0
      if (off > 14 && !state.call) say('The run is over there', 1)
      if (((ride.mode === 'down' && ride.down > 1.9) || state.off > 2.4 || off > 34) && !state.next) cover(rescue)
    } else if (scene === 'done') {
      // Out into the open, and to a halt.
      state.after += dt
      Object.assign(order, { steer: clamp((middle(runs[state.run], p.z - 10) - p.x) * 0.12, -0.6, 0.6), tuck: 0, jump: false, flip: 0, brake: state.after > 0.7 ? 0.8 : 0 })
      ride.step(dt, order)
      if (rider) rider.joy = clamp((state.after - 1.4) * 2, 0, 1)
      if (state.after > 3.4 && !state.next) cover(showResult)
    } else if (scene === 'result') {
      // The ride once more, as the television has seen it.
      state.after += dt
      shown = double
      if (rider) rider.joy = 0
      const more = double.follow(tape, state.after)
      double.run = state.run
      if (!more) {
        state.after = 0
        marks.clear()
        cam.cut()
      }
      if ((enter || jump) && !state.next) act(buttons()[0][1])
    } else {
      state.after += dt
      if ((enter || jump) && !state.next) act(buttons()[0][1])
    }
    const near = shown === double || scene === 'title' ? clamp(7 / (2 + game.camera.position.distanceTo(shown.position)), 0.12, 0.8) : 1
    events(shown, near)
    snow(dt, shown)
    wasUp = Math.max(0, wasUp - dt * 0.55)
    shown.press = wasUp
    if (rider) {
      rider.draw(dt, shown)
      rider.person.visible = !(cam.view === 2 && (scene === 'ride' || scene === 'done') && ride.mode !== 'down')
      if (scene === 'ride' && ghost) {
        const on = ghostRide.follow(ghost, state.raw), far = ghostRide.position.distanceTo(p)
        phantom.show(on && far > 1.6)
        if (ghostRide.fell) phantom.fall()
        if (on) phantom.draw(dt, ghostRide)
        state.ghostZ = on ? ghostRide.position.z : undefined
      } else {
        phantom.show(false)
        state.ghostZ = undefined
      }
      scenery.step(dt, shown.position)
    }
    puffs.step(dt)
    marks.step(dt)
    if (scene === 'title' || shown === double) cam.tv(dt, shown)
    else if (scene === 'podium') {
      cam.stand(ride, state.after)
    } else if (scene === 'gate') cam.start(ride, clamp(1 - (state.count - 0.6) / 3.8, 0, 1))
    else cam.follow(dt, ride)
    woods.look(game.camera.position, state.fine ? 95 : 55)
    snowfall.step(dt)
    fade(dt)
    listen(scene, shown, near)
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
    display.page.veil(state.veil, state.run === 2 ? '#101c3c' : '#eef4f9')
  }
  function listen(scene, shown, near) {
    const speed = shown.speed, down = shown.mode === 'ride' && scene !== 'gate' && scene !== 'podium', cut = down ? clamp(Math.abs(shown.edge) * 0.7 + shown.skid, 0, 1) : 0
    sound.loop('glide', down ? clamp(speed / 26, 0, 0.6) * (1 - cut * 0.6) * near : 0, 0.75 + speed * 0.015)
    sound.loop('edge', cut * clamp(speed / 16, 0, 0.8) * near, 0.8 + speed * 0.014)
    sound.loop('wind', clamp((speed - 6) / 26, 0, 0.6) * (shown === ride ? 1 : 0.5))
    const crowd = scene === 'podium' ? 0.7 : Math.max(clamp(1 - Math.abs(shown.position.z - course.finish) / 130, 0, 1), ...course.of(state.run).jumps.map((j) => 0.45 * clamp(1 - Math.abs(shown.position.z - j.z + 10) / 55, 0, 1)))
    sound.loop('crowd', crowd * 0.75)
  }

  const placeOf = (n) => ['', 'You win', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth'][n]
  function buttons() {
    if (state.scene === 'podium') return [['Ride the cup again', 'cup'], ['Choose a run', 'home']]
    if (state.cup) return state.cup.times.length < 3 ? [['Next: ' + runs[state.cup.times.length].name, 'next'], ['Leave the cup', 'home']] : [['See the final result', 'next']]
    return [['Ride it again', 'again'], ['Choose a run', 'home']]
  }
  function hints() {
    if (state.rides > 1 || state.scene === 'done' || state.raw > 14 || game.input.device === 'touch') return ''
    const { input } = game
    return input.device === 'gamepad'
      ? 'Stick: carve, tuck and brake\n' + input.nameOf('jump') + ': hold to crouch, let go to jump\nIn the air: left and right spin, up and down flip, ' + input.nameOf('jump') + ' grabs\nTricks take time off, a missed gate adds 2 seconds'
      : 'A and D: carve\nW: tuck, S: brake\nSpace: hold to crouch, let go to jump\nIn the air: A and D spin, W and S flip, Space grabs\nTricks take time off, a missed gate adds 2 seconds'
  }
  let told = 0
  function show() {
    // The display follows at half the rate of the picture.
    if (++told % 2 && state.drawn === state.scene) return
    const { scene } = state, touch = game.input.device === 'touch', riding = scene === 'gate' || scene === 'ride', night = state.run === 2
    if (state.drawn !== scene || state.padded !== riding) {
      state.padded = riding
      for (const part of [document.getElementById('pad'), document.querySelector('.stick-zone')]) if (part) part.style.visibility = riding ? 'visible' : 'hidden'
    }
    state.drawn = scene
    if (scene === 'title') display.title(state)
    else if (scene === 'result') {
      const table = standing(state.level, [state.run], [state.finished]), mine = table.find((r) => r.you), medal = medalOf(state.run, state.finished), { id, name } = runs[state.run], all = course.of(state.run).gates.length
      const sub = 'Gates ' + state.made + ' of ' + all + (state.tricks ? ', ' + state.tricks.toFixed(2) + ' s off for tricks' : ', no tricks landed') + '. ' + (state.record ? (state.before ? 'Your best by ' + gap(state.finished - state.before).slice(1) + ' s' : 'Your first time here') : 'Your best is ' + clock(state.best[id]))
      const aim = medal !== 0 && medals[medal < 0 ? 2 : medal - 1]
      display.result({ night, head: name + ', ' + (mine.place === 1 ? 'fastest' : placeOf(mine.place).toLowerCase()), sub: sub + (aim ? '. ' + aim[0] + ' at ' + clock(Math.floor(pars[state.run] * aim[1] * 100) / 100) : ''), table, medal, buttons: buttons() })
    } else if (scene === 'podium') {
      const table = standing(state.level, [0, 1, 2], state.cup.times), mine = table.find((r) => r.you)
      const more = mine.place === 1 && state.level < 2 ? '. Now try the ' + classes[state.level + 1].name + ' class' : ''
      display.result({ night, head: mine.place === 1 ? 'You win the cup' : placeOf(mine.place) + ' in the cup', sub: classes[state.level].name + ' class, three runs' + more, table, medal: -1, buttons: buttons() })
    } else
      display.ride({
        run: state.run, night, where: (state.cup ? 'Run ' + (state.run + 1) + ' of 3, ' : '') + runs[state.run].name, time: scene === 'done' ? state.finished : time(), split: state.split, news: scene === 'done' ? null : state.news, touch,
        speed: Math.round(ride.speed * 3.6), made: state.made, gates: course.of(state.run).gates.length, z: ride.position.z, ghost: state.ghostZ, call: state.call, hint: hints(),
      })
  }
  return {
    /** The game begins, or somebody has pressed R: the run starts again. */
    begin() {
      state.next = null
      state.veiling = 0
      if (state.scene === 'gate' || state.scene === 'ride') gate(state.run)
      else home()
    },
    frame,
    watch,
    pad(button) {
      const { scene } = state
      if (scene === 'ride') {
        if (button === 'north') act('view')
        else if (button === 'west' || button === 'east') act('reset')
        else return
        return true
      }
      if (button === 'south') {
        if (scene === 'title') act('cup')
        else if (scene === 'result' || scene === 'podium') act(buttons()[0][1])
        else return
        return true
      }
      if (scene === 'title') {
        if (button === 'left') choose((state.chosen + 2) % 3)
        else if (button === 'right') choose((state.chosen + 1) % 3)
        else if (button === 'north') act('one')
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
