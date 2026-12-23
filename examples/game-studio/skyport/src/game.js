import { clock, makeTaps } from '../../arcade/src/keys.js'
import { makeModels } from '../../arcade/src/models.js'
import { makePace } from '../../arcade/src/pace.js'
import { makeSound } from '../../arcade/src/sound.js'
import { makeStore } from '../../arcade/src/store.js'
import { makeDust } from './air.js'
import { makeCamera } from './camera.js'
import { makeCourier } from './courier.js'
import { makeDisplay } from './display.js'
import { stages } from './levels.js'
import { looks } from './looks.js'
import { hands, makeRun } from './run.js'
import { tick } from './runner.js'
import { makeScene, modelIds } from './scene.js'
import { makeSong } from './song.js'
import { tapes, unroll } from './tapes.js'
import { umbrellas } from './umbrellas.js'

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

const { abs, ceil, exp, floor, hypot, max, min, random, round, sign } = Math
const clamp = (v, a = 0, b = 1) => min(b, max(a, v)), bits = (n) => (n & 1) + ((n >> 1) & 1) + ((n >> 2) & 1), idle = { x: 0, up: false, down: false }
/** The surfaces of the scene that only the script draws. */
const surfaces = [...modelIds, 'stone', 'sea', 'cloud']
function makeSession(game) {
  const base = game.project, models = makeModels(game, modelIds), store = makeStore('skyport'), saved = store.read(), tapped = makeTaps(game), sound = makeSound(game), song = makeSong(sound), display = makeDisplay(act, () => sound.play('flap', 0.5, 0.9 + random() * 0.25, 0.045)), cam = makeCamera(game), pace = makePace()
  const whole = (v, most) => (Number.isFinite(v) ? clamp(floor(v), 0, most) : 0), listOf = (v) => (Array.isArray(v) ? v : [])
  const state = {
    scene: 'title', at: 0, sound: saved.sound === undefined ? 2 : whole(saved.sound, 2), fine: saved.fine ?? true, asked: saved.fine !== undefined, umbrella: whole(saved.umbrella, umbrellas.length - 1),
    best: stages.map((_, i) => (saved.best?.[i] > 1 && saved.best[i] < 999 ? saved.best[i] : 0)), stars: stages.map((_, i) => whole(saved.stars?.[i], 3)), coins: stages.map((_, i) => whole(saved.coins?.[i], 7)),
    // Where the best run was, ten times a second, and when it reached each lamp.
    ways: stages.map((_, i) => listOf(saved.ways?.[i]).filter(Number.isFinite).slice(0, 4000)), splits: stages.map((_, i) => listOf(saved.splits?.[i]).filter(Number.isFinite)),
    tokens: 0, touch: false, hold: { x: 0, up: false, down: false }, still: 0, age: 0, clock: 0, pops: [], word: undefined, note: undefined, mine: undefined, left: 0, reach: 3, stage: stages[0], run: undefined,
  }
  const count = () => (state.tokens = state.coins.reduce((n, c) => n + bits(c), 0))
  if (count() < umbrellas[state.umbrella].tokens) state.umbrella = 0
  let scene, courier, dust, run, tape, taken = [0, 0, 0], sail = 0, way = [], splits = [], said = 0, rest = 0, pops = 0, stamped = 0, ticked = 0, horn = false, before
  sound.on = state.sound > 0
  globalThis.hub = { act, cam, state, stages, get run() { return run }, get scene() { return scene }, get courier() { return courier }, get left() { return state.left }, play: (list) => (tape = { list: [...list], at: 0 }), set clock(t) { run.time = t } }

  const keep = () => store.write({ best: state.best, stars: state.stars, coins: state.coins, ways: state.ways, splits: state.splits, umbrella: state.umbrella, sound: state.sound, ...(state.asked && { fine: state.fine }) })
  const near = () => (state.scene === 'title' ? 0.3 : state.scene === 'over' ? 0.6 : 1), say = (text, long = 5) => (state.word = { text, left: long, shown: 1 }), device = () => (state.touch ? 'touch' : game.input.device === 'gamepad' ? 'gamepad' : 'keys')
  const aspect = () => window.innerWidth / window.innerHeight
  /** The light of the hour, as fine as the player wants it. */
  function light() {
    const { lens, sun, sunColor, sunDirection, fog, environment } = looks[state.stage.look], project = { ...base, sun, sunColor, sunDirection, background: fog.color, fog, environment, lens: { ...base.lens, ...lens } }
    game.sync(state.fine ? project : { ...project, occlusion: 0, bloom: 0.25, shadows: { distance: 46 }, lens: { ...project.lens, contactShadows: 0, reflections: 0, grain: 0, aperture: 0, edges: 'fast' } })
    for (const id of surfaces) game.objects.get(id).visible = false
    courier.wear()
    scene.dress(state.stage.look)
    dust.tone.set(looks[state.stage.look].haze).multiplyScalar(0.8)
  }
  const paint = () => {
    const { colour, glow } = umbrellas[state.umbrella]
    courier.colour(colour, glow)
  }
  function open(i) {
    state.at = i
    state.stage = stages[i]
    state.run = run = makeRun(state.stage, hear)
    state.word = undefined
    state.pops = []
    taken = [0, 0, 0]
    sail = said = stamped = rest = 0
    ticked = 11
    horn = false
    way = []
    splits = []
    if (before !== i) {
      before = i
      light()
      scene.build(state.stage, i + 1)
    }
    dust.clear()
    courier.joy = 0
    courier.jumped()
    cam.snap(run.me, aspect(), view())
    measure()
  }
  function measure() {
    const [three, two, leaves] = state.stage.times
    state.left = leaves - run.time
    state.reach = run.time <= three ? 3 : run.time <= two ? 2 : 1
  }
  function pop(x, y, text) {
    if (state.scene !== 'play') return
    state.pops = [...state.pops.slice(-3), { id: pops++ % 5, ...cam.seen(x, y), text, age: 0, shown: 1, up: 0 }]
  }
  const soil = (deck) => deck?.kind === 'rock'
  function hear(what, d) {
    const soft = near(), { me } = run ?? {}, playing = state.scene === 'play'
    if (what === 'step') {
      sound.play(soil(d.on) ? 'grass' : 'step', 0.42 * soft, 0.88 + random() * 0.24, 0.05)
      if (soil(d.on) && random() < 0.6) dust.add(d.x, d.y, 1, 0.2, 0.3)
    } else if (what === 'jump') sound.play('jump', 0.4 * soft, 0.94 + random() * 0.12)
    else if (what === 'land') {
      sound.play('land', clamp(d.hard / 13, 0.12, 0.8) * soft, 1.15 - clamp(d.hard / 40, 0, 0.3))
      courier.landed(d.hard)
      if (d.hard > 7) dust.add(me.x, me.y, min(9, round(d.hard * 0.6)), 0.7)
      if (d.hard > 13 && playing) {
        cam.shake = 0.6
        game.input.rumble?.(0.35, 0.12)
      }
    } else if (what === 'grab') sound.play('grab', 0.55 * soft)
    else if (what === 'climb') sound.play('grass', 0.7 * soft, 0.8)
    else if (what === 'zip') sound.play('hook', 0.6 * soft)
    else if (what === 'open') sound.play('open', 0.6 * soft, 0.95 + random() * 0.1)
    else if (what === 'shut') sound.play('shut', 0.4 * soft)
    else if (what === 'crack') sound.play('crack', 0.6 * soft, 0.9 + random() * 0.2)
    else if (what === 'break') {
      const at = d.thing.decks[0]
      if (abs(at.x0 - me.x) < 14) sound.play('break', 0.6 * soft)
      dust.add((at.x0 + at.x1) / 2, at.y, 7, 1.4)
    } else if (what === 'ferry') sound.play('ferry', 0.55 * soft, d.on ? 1 : 0.8)
    else if (what === 'coin') {
      sound.play('coin', 0.6 * soft)
      pop(d.x, d.y + 0.9, 'Token')
    } else if (what === 'flag') {
      splits[d.i] = round(run.time * 100) / 100
      const old = state.splits[state.at][d.i], off = old && playing ? splits[d.i] - old : 0
      sound.play('lamp', 0.6 * soft)
      pop(d.x, d.y + 3.3, abs(off) < 0.05 ? 'Lamp lit' : 'Lamp lit, ' + abs(off).toFixed(1) + (off < 0 ? ' s ahead' : ' s behind'))
    } else if (what === 'fall') {
      sound.play('fall', 0.5 * soft)
      if (playing) game.input.rumble?.(0.6, 0.25)
    } else if (what === 'back') {
      courier.jumped()
      dust.add(d.x, d.y, 8, 0.9)
      sound.play('land', 0.4 * soft)
    } else if (what === 'thunder') sound.play('thunder', 0.75 * (state.scene === 'title' ? 0.5 : 1) * d, 0.85 + random() * 0.3)
    else if (what === 'done' && playing) finish()
  }
  function finish(lost = false) {
    const i = state.at, { stage } = state, time = round(run.time * 100) / 100, old = state.best[i], record = !lost && (!old || time < old), had = state.tokens, [three, two] = stage.times, got = time <= three ? 3 : time <= two ? 2 : 1, last = i === stages.length - 1
    state.scene = 'over'
    state.still = stamped = 0
    state.word = undefined
    state.mine = { lost, go: lost ? 'again' : last ? 'home' : 'stage-' + (i + 1), next: lost ? 'Again' : last ? 'All stages' : 'Next stage', hint: lost ? 'It casts off ' + stage.times[2] + ' seconds after your first step.' : '' }
    if (lost) return
    courier.joy = 1
    if (record) {
      state.best[i] = time
      state.ways[i] = way
      state.splits[i] = splits
    }
    state.stars[i] = max(state.stars[i], got)
    state.coins[i] |= run.got.reduce((n, on, k) => n | (on ? 1 << k : 0), 0)
    const now = count(), gift = umbrellas.findLast((u) => u.tokens > had && u.tokens <= now)
    if (gift) {
      state.umbrella = umbrellas.indexOf(gift)
      paint()
    }
    const all = state.stars.every((n) => n === 3) && now === stages.length * 3
    Object.assign(state.mine, { stars: got, record, gift, time: clock(time), best: clock(state.best[i]), gain: record && old ? (old - time).toFixed(2) : '', left: floor(state.left), hint: all ? 'Every star and every token. The harbour is yours.' : got < 3 ? (got === 1 ? 'Two stars' : 'Three stars') + ' for ' + (got === 1 ? two : three) + ' seconds or less.' : last ? 'That was the last ship of the day.' : '' })
    keep()
  }
  const nextOne = () => {
    const i = state.stars.findIndex((n) => !n)
    return i < 0 ? max(0, state.stars.findIndex((n) => n < 3)) : i
  }
  function act(action) {
    sound.unlock()
    sound.play('click', 0.5)
    if (action.startsWith('stage-')) go(+action.slice(6))
    else if (action === 'again') go(state.at)
    else if (action === 'home') home()
    else if (action === 'pause') {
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
    } else if (action.startsWith('umbrella-')) {
      state.umbrella = +action.slice(9)
      state.note = undefined
      if (courier) paint()
      keep()
    } else if (action.startsWith('locked-')) {
      const { name, tokens } = umbrellas[+action.slice(7)]
      state.note = name + ' needs ' + (tokens - state.tokens) + (tokens - state.tokens === 1 ? ' more token.' : ' more tokens.')
    }
  }
  function go(i) {
    if (!scene) return
    state.scene = 'play'
    state.still = 0
    tape = undefined
    open(i)
    if (state.stars[i]) say(state.stage.about, 3)
  }
  function home() {
    state.scene = 'title'
    state.still = 0
    state.age = 0
    state.note = undefined
    if (scene) show_(nextOne())
  }
  /** The title plays by itself: the stage that comes next, and then the others. */
  function show_(i) {
    open(i)
    tape = { list: unroll(tapes[i]), at: 0 }
  }
  /** Nobody has to find the setting: a picture that is late for seconds becomes a lighter one. */
  function watch(interval) {
    if (state.asked || !state.fine || !scene || state.clock < 2) return
    if (pace.late(interval)) {
      state.fine = false
      light()
    }
  }
  // The left side of the screen is for running, the right side for jumping.
  const zone = document.createElement('div'), touches = new Map()
  zone.id = 'skyport-zone'
  zone.style.cssText = 'position:absolute;inset:0;z-index:1;touch-action:none;display:none;'
  const steer = () => {
    const { hold } = state
    hold.x = 0
    hold.up = hold.down = false
    for (const t of touches.values()) {
      if (t.jump) hold.up = true
      else {
        hold.x = abs(t.dx) > 0.28 ? sign(t.dx) : 0
        hold.down = t.dy > 54
      }
    }
  }
  zone.addEventListener('pointerdown', (event) => {
    sound.unlock()
    state.touch = event.pointerType === 'touch'
    if (state.scene !== 'play') return
    const { clientX: x, clientY: y } = event, low = display.page.low || display.page.narrow, mid = 20 + (low ? 74 : 92) * 0.95
    zone.setPointerCapture?.(event.pointerId)
    // A thumb on the pad has its middle there. Anywhere else the middle is where it came down.
    const t = x > window.innerWidth * 0.5 ? { jump: true } : { x: x < mid * 2 + 24 && y > window.innerHeight - 140 ? mid : x, y, dx: 0, dy: 0 }
    if (!t.jump) t.dx = clamp((x - t.x) / 34, -1, 1)
    touches.set(event.pointerId, t)
    steer()
  })
  zone.addEventListener('pointermove', (event) => {
    const t = touches.get(event.pointerId)
    if (!t || t.jump) return
    const dx = (event.clientX - t.x) / 34
    // The middle comes along, so that turning back is always as near.
    if (abs(dx) > 1.5) t.x += (dx - sign(dx) * 1.5) * 34
    t.dx = clamp(dx, -1, 1)
    t.dy = event.clientY - t.y
    steer()
  })
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) zone.addEventListener(name, (event) => {
    if (touches.delete(event.pointerId)) steer()
  })
  document.body.appendChild(zone)
  document.addEventListener('pointerdown', (event) => (state.touch = event.pointerType === 'touch'), true)

  const order = { x: 0, up: false, down: false }
  function read() {
    if (state.touch) return state.hold
    const { keys, input } = game, { pad, moveX } = input, has = (...names) => names.some((name) => keys.has(name) && !pad.keys.has(name)), x = Number(has('arrowright', 'd')) - Number(has('arrowleft', 'a'))
    order.x = x || (abs(moveX) > 0.3 ? clamp(moveX * 1.3, -1, 1) : 0)
    // A stick comes as arrow keys too. One that runs is seldom quite level, so it never jumps and only drops when it is meant.
    order.up = has(' ', 'arrowup', 'w') || pad.keys.has(' ')
    order.down = has('arrowdown', 's') || (pad.move.y < -0.7 && abs(pad.move.x) < 0.5)
    return order
  }
  const move = () => ({ touch: 'Run with your left thumb. Tap the right side to jump.', gamepad: 'Run with the left stick. A jumps.', keys: 'Run with the arrow keys or A and D. Space jumps.' })[device()]
  /** One tick of the run, with what the hands do. */
  function step() {
    const { scene: now } = state
    let hand = idle
    if (tape) {
      hand = hands[tape.list[tape.at++]] ?? idle
      if (tape.at > tape.list.length) tape.over = true
    } else if (now === 'play') hand = read()
    run.step(hand)
    if (now !== 'play') return
    if (run.left && !run.done && way.length < 4000 && run.time * 10 >= way.length / 2) way.push(round(run.me.x * 20), round(run.me.y * 20))
    const next = state.stage.tips?.[said]
    if (next && !state.stars[state.at] && run.me.x >= next[0]) {
      said++
      say(next[1] === 'move' ? move() : next[1], next[1] === 'move' ? 8 : 5.5)
    }
  }
  /** The place of the best run, for the paper dart. */
  function ghost() {
    const list = state.ways[state.at], at = run.time * 10, i = floor(at), t = at - i, o = i * 2
    if (state.scene !== 'play' || !run.left || list.length < o + 4) return
    const [ax, ay, bx, by] = list.slice(o, o + 4).map((v) => v / 20)
    // Somebody who fell was put elsewhere, and did not fly there.
    if (hypot(bx - ax, by - ay) > 4) return [t < 0.5 ? ax : bx, t < 0.5 ? ay : by, 0, 0]
    return [ax + (bx - ax) * t, ay + (by - ay) * t, (bx - ax) * 10, (by - ay) * 10]
  }
  /** What part of the screen the words leave free. */
  function view() {
    const { narrow, low } = display.page, { scene: now } = state, board = now === 'title' || now === 'over'
    if (!board) return narrow ? { foot: 0.16 } : {}
    if (narrow) return { foot: now === 'title' ? 0.66 : 0.46 }
    return { left: now === 'title' ? (low ? 0.6 : min(0.55, 520 / window.innerWidth)) : (low ? 360 : 450) / window.innerWidth }
  }
  function frame(dt) {
    dt = min(dt, 1 / 20)
    state.clock += dt
    display.clock(state.clock)
    sound.heard = Date.now()
    if (!models.ready) return
    if (!scene) {
      for (const id of surfaces) game.objects.get(id).visible = false
      scene = makeScene(game, models, hear)
      courier = makeCourier(game, models)
      dust = makeDust(game)
      paint()
      home()
    }
    const enter = tapped('enter'), restart = tapped('backspace'), leave = tapped('escape', 'p')
    if (game.keys.size) {
      sound.unlock()
      if (game.input.device !== 'touch') state.touch = false
    }
    if (enter) {
      if (state.scene === 'title') act('stage-' + nextOne())
      else if (state.scene === 'pause') act('pause')
      else if (state.scene === 'over' && state.still > 0.8) act(state.mine.go)
    } else if (restart && state.scene !== 'title') act('again')
    else if (leave) act(state.scene === 'over' ? 'home' : 'pause')
    if (tapped('n')) act('sound')
    state.still += dt
    state.age += dt
    const { scene: now } = state, stop = now === 'pause'
    if (!stop) {
      rest += dt
      while (rest >= tick) {
        rest -= tick
        step()
      }
      measure()
    }
    if (now === 'play') hurry()
    else if (now === 'title' && (tape?.over || run.falls > 1) && (state.idle = (state.idle ?? 0) + dt) > 3) {
      state.idle = 0
      show_((state.at + 1) % stages.length)
    } else if (now === 'over') {
      const { stars = 0 } = state.mine
      if (stamped < stars && state.still > 0.9 + stamped * 0.36) sound.play('stamp', 0.7, 0.9 + stamped++ * 0.12)
      if (state.still > 1.1) {
        if (!sail) sound.play('horn', 0.55)
        sail += dt * min(5.5, (state.still - 1.1) * 1.3)
      }
    }
    if (stop) dt = 0
    for (const p of state.pops) {
      p.age += dt
      p.up = 30 * (1 - exp(-p.age * 3))
      p.shown = round(clamp((1.6 - p.age) * 2.5) * 20) / 20
    }
    state.pops = state.pops.filter((p) => p.age < 1.6)
    if (state.word && (state.word.left -= dt) < 0.5) {
      state.word.shown = max(0, round(state.word.left * 20) / 10)
      if (state.word.left <= 0) state.word = undefined
    }
    run.got.forEach((on, i) => (taken[i] = on ? min(1, taken[i] + dt * 2.2) : 0))
    const { me, world } = run, gone = now === 'over' && !state.mine.lost ? sail : 0, off = [sail, sail * sail * 0.006], wind = world.wind(me.x)
    scene.draw(dt, run, { rest, sail: off, coins: taken, dart: ghost() })
    // Whoever is on board leaves with the ship.
    courier.draw(dt, me, { rest, wind, umbrella: world.umbrella, dx: gone ? off[0] : 0, dy: gone ? off[1] : 0 })
    courier.show(run.wait <= 0 || me.y > -40)
    dust.step(dt)
    scene.done()
    const { stage } = state, free = view()
    if (now === 'over' && state.mine.lost) cam.step(dt, me, aspect(), { x: stage.ship[0] + 9 + sail * 0.4, y: stage.ship[1] + 3.6, much: 1.5, free })
    else if (now === 'over') cam.step(dt, me, aspect(), { x: me.x + 1.5 + sail * 0.55, y: me.y + 2 + min(2.4, sail * 0.1), much: 1 + min(0.7, sail * 0.03), free })
    else cam.step(dt, me, aspect(), { free, much: now === 'title' ? 0.86 : 1 })
    listen(dt, stop)
    show()
  }
  /** The last seconds, and the ship that does not wait. */
  function hurry() {
    if (run.done) return
    const { left } = state
    if (left < 10.5 && !horn) {
      horn = true
      sound.play('horn', 0.6, 1.12)
      say('The ship casts off in ten seconds', 2.5)
    }
    if (left < ticked && left > 0 && left <= 10) {
      ticked = ceil(left) - 1
      sound.play('tick', 0.6, ticked < 3 ? 1.5 : 1)
    }
    if (left <= 0) finish(true)
  }
  let gust = 0
  function listen(dt, stop) {
    const { me, world } = run, { scene: now } = state, on = stop ? 0 : now === 'title' ? 0.35 : now === 'over' ? 0.6 : 1, look = looks[state.stage.look], dark = state.stage.look > 2
    const blow = abs(world.wind(me.x).x) / 13, fast = clamp((me.speed() - 7) / 10), lift = me.open && world.lift(me.x, me.y) ? 0.5 : 0
    gust += (max(blow * 0.8, fast * 0.4, lift, me.open ? 0.22 : 0) - gust) * (1 - exp(-dt * 6))
    sound.loop('air', (look.rain ? 0.12 : 0.3) * on)
    sound.loop('wind', gust * on, 0.85 + gust * 0.45)
    sound.loop('rain', look.rain ? 0.34 * on : 0)
    sound.loop('cable', me.state === 'zip' ? clamp(me.speed() / 16, 0.15, 0.5) * on : 0, 0.7 + me.speed() * 0.04)
    // Ferries, lifts and the ship are heard when they are near.
    let motor = 0
    for (const o of world.things) if (o.kind === 'ferry' ? o.way : o.kind === 'lift') motor = max(motor, 0.26 * clamp(1 - abs((o.decks[0].x0 + o.decks[0].x1) / 2 - me.x) / 12))
    const far = abs(state.stage.ship[0] + 8 + sail - me.x)
    motor = max(motor, 0.42 * clamp(1 - far / 34))
    sound.loop('motor', motor * on, 0.9 + min(0.5, sail * 0.02))
    const { left } = state, late = now === 'play' && left < 20
    song.step(dt, { band: now === 'title' ? 2 : now === 'over' ? 3 : late ? 4 : run.left ? 3 : 1, loud: state.sound === 2 && !stop ? (now === 'title' ? 0.4 : 0.36) : 0, tempo: now === 'title' ? 0.92 : late ? 1.2 : 1.03, tune: [0, 2, -3, 0, -2][state.stage.look], sad: dark || now === 'title' || state.stage.look === 2 })
  }
  let told = 0
  function show() {
    // The words follow at half the rate of the picture.
    if (++told % 2 && state.drawn === state.scene) return
    if (state.drawn !== state.scene) for (const part of [document.getElementById('pad'), document.querySelector('.stick-zone')]) if (part) part.style.display = 'none'
    state.drawn = state.scene
    const css = state.scene === 'play' ? 'block' : 'none'
    if (zone.shown !== css) zone.style.display = zone.shown = css
    if (css === 'none' && touches.size) {
      touches.clear()
      steer()
    }
    const next = nextOne()
    if (state.scene === 'title') display.title({ ...state, next, start: (state.stars.some(Boolean) ? 'Go on with ' : 'Start with ') + stages[next].name, list: stages.map(({ name, hour }, i) => ({ name, hour, stars: state.stars[i], coins: bits(state.coins[i]) })) })
    else if (state.scene === 'pause') display.pause(state)
    else if (state.scene === 'over') display.over(state)
    else display.play(state)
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
      const { scene: now } = state
      if (now === 'play') {
        if (button === 'start') act('pause')
        else if (button === 'north') act('again')
        else return
      } else if (button === 'south') act(now === 'title' ? 'stage-' + nextOne() : now === 'pause' ? 'pause' : state.mine.go)
      else if (button === 'start' && now === 'pause') act('pause')
      else if (button === 'north' && now === 'over') act('again')
      else if (button === 'east' && now !== 'title') act('home')
      else if (button === 'west') act('sound')
      else return
      return true
    },
  }
}
