import { makeTaps } from '../../arcade/src/keys.js'
import { makeModels } from '../../arcade/src/models.js'
import { makePace } from '../../arcade/src/pace.js'
import { makeSound } from '../../arcade/src/sound.js'
import { makeStore } from '../../arcade/src/store.js'
import { boards } from './boards.js'
import { makeCamera } from './camera.js'
import { makeDisplay } from './display.js'
import { marbles } from './looks.js'
import { makePilot } from './pilot.js'
import { makePlay, medalOf } from './play.js'
import { makeScene, modelIds } from './scene.js'
import { makeSong } from './song.js'
import { makeTape } from './tape.js'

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

const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), { hypot } = Math
function makeSession(game) {
  const base = game.project, models = makeModels(game, modelIds), store = makeStore('tilt-garden'), saved = store.read(), tapped = makeTaps(game), sound = makeSound(game), song = makeSong(sound), display = makeDisplay(act), cam = makeCamera(game)
  const list = (v) => (Array.isArray(v) ? v : [])
  const state = {
    scene: 'title', at: 0, best: boards.map((_, i) => (saved.best?.[i] > 0 ? saved.best[i] : 0)), found: boards.map((b, i) => (b.blossoms ?? []).map((_, k) => list(saved.found?.[i])[k] === true)), tapes: boards.map((_, i) => list(saved.tapes?.[i])), yearBest: saved.year > 0 ? saved.year : 0,
    sound: clamp(saved.sound ?? 2, 0, 2), fine: saved.fine ?? true, asked: saved.fine !== undefined, kind: clamp(saved.kind ?? 0, 0, marbles.length - 1), games: saved.games ?? 0, year: undefined, mine: undefined, word: undefined, clock: 0, hold: undefined, touch: false, still: 0,
  }
  let scene, play, pilot, tape, press = 0
  const pace = makePace()
  sound.on = state.sound > 0
  globalThis.garden = { act, boards, cam, state, get play() { return play }, get scene() { return scene }, get pilot() { return pilot }, get tape() { return tape } }

  const keep = () => store.write({ best: state.best, found: state.found, tapes: state.tapes, year: state.yearBest, sound: state.sound, kind: state.kind, games: state.games, ...(state.asked && { fine: state.fine }) })
  const medal = (i) => medalOf(boards[i], state.best[i]), points = () => boards.reduce((n, _, i) => n + (medal(i) < 0 ? 0 : 3 - medal(i)) + state.found[i].filter(Boolean).length, 0)
  const quiet = () => (state.scene === 'play' ? 1 : 0.35), say = (text, long = 3.2) => (state.word = { text, left: long, shown: 1 })
  /** The light of a board, as fine as the player wants it. */
  function light() {
    const project = scene.project(base, boards[state.at])
    game.sync(state.fine ? project : { ...project, occlusion: 0, bloom: 0.15, shadows: { distance: 40 }, lens: { ...project.lens, contactShadows: 0, reflections: 0, grain: 0, aperture: 0, edges: 'fast' } })
    scene.look(boards[state.at])
  }
  function open(i) {
    state.at = i
    state.word = state.hold = undefined
    play = makePlay(boards[i], hear)
    pilot = makePilot(play)
    tape = makeTape(state.tapes[i])
    light()
    scene.build(play, [state.kind, 1, 2], points())
  }
  function hear(what, d) {
    const { x = 0, z = 0 } = d ?? {}, near = quiet(), playing = state.scene === 'play'
    if (what === 'hit') {
      const soft = ['moss', 'sand', 'snow', 'gravel', 'leaf'].includes(d.kind) && !d.wall
      if (!soft) sound.play(d.kind === 'wood' || d.kind === 'bamboo' ? 'knock' : 'tick', clamp(d.hard / 6, 0.04, 0.8) * near, 0.92 + Math.random() * 0.16, 0.05)
      if (d.hard > 3 && playing) cam.shake = Math.min(1, d.hard / 9)
    } else if (what === 'land') sound.play('knock', clamp(d.after, 0.1, 0.6) * near, 0.7)
    else if (what === 'click') sound.play('glass', clamp(d.hard / 4, 0.1, 0.7) * near)
    else if (what === 'lost') {
      sound.play('splash', d.why === 'water' ? 0.7 * near : 0)
      if (d.why === 'water') scene.ripple(d.ball.x, d.ball.z, 1.4)
      if (playing) game.input.rumble?.(0.4, 0.25)
    } else if (what === 'tock') sound.play('tock', clamp(0.75 - 0.05 * hypot(x - play.balls[0].x, z - play.balls[0].z), 0.12, 0.7) * near, x < 0 ? 0.92 : 1.04)
    else if (what === 'drum' || what === 'crack' || what === 'break' || what === 'sink') sound.play(what, near * (what === 'crack' ? 0.35 + 0.4 * d.hard : 0.8))
    else if (what === 'lit') {
      sound.play('bell', 0.55 * near, 1 + 0.122 * (play.lit.length - d.left - 1))
      if (playing && !d.left) say(boards[state.at].night ? 'All of them are lit. Now over the leaf to the ring' : 'All of them are lit. Now to the stone ring')
    } else if (what === 'bowl') sound.play('bell', 0.4 * near, 0.8)
    else if (what === 'found') {
      for (const n of [7, 9, 12]) song.note(n, 0.35 * near)
      if (playing && !state.found[state.at][d.i]) {
        state.found[state.at][d.i] = true
        keep()
      }
    } else if (what === 'early' && playing) say(d.left === 1 ? 'One lantern is still dark' : d.left + ' lanterns are still dark')
    else if (what === 'done') {
      sound.play('bowl', 0.7 * near)
      if (playing) finish()
    }
  }
  function finish() {
    const i = state.at, before = state.best[i], { time, lost, found } = play, had = marbles.filter((m) => m.at <= state.had).length
    const record = !before || time < before
    if (record) {
      state.best[i] = time
      state.tapes[i] = tape.taken()
    }
    const marble = marbles.filter((m) => m.at <= points()).slice(had).map((m) => m.name).join(', ')
    state.mine = { time, lost, record, before, medal: medalOf(boards[i], time), found: [...found], marble }
    if (state.year) {
      state.year.sum += time
      state.year.done = i === boards.length - 1
      if (state.year.done && (!state.yearBest || state.year.sum < state.yearBest)) {
        state.yearBest = state.year.sum
        state.year.record = true
      }
    }
    state.scene = 'over'
    state.still = 0
    state.word = state.hold = undefined
    keep()
  }
  function act(action) {
    sound.unlock()
    if (action === 'locked') return
    sound.play('click', 0.5)
    if (action.startsWith('garden-')) {
      state.year = undefined
      go(+action.slice(7))
    } else if (action === 'year') {
      state.year = { sum: 0 }
      go(0)
    } else if (action === 'next') go(state.at + 1)
    else if (action === 'again') {
      // In a year there is no second try of one garden.
      if (state.year) state.year = { sum: 0 }
      go(state.year ? 0 : state.at)
    } else if (action === 'home') home()
    else if (action.startsWith('marble-')) {
      state.kind = +action.slice(7)
      scene?.build(play, [state.kind, 1, 2], points())
      keep()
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
  function go(i) {
    if (!scene) return
    state.games++
    state.scene = 'play'
    state.had = points()
    open(i)
    const { board } = play
    say(board.about + (state.games < 6 ? '\n' + how() : ''), state.games < 6 ? 6 : 3)
    keep()
  }
  const how = () => (state.touch ? 'Drag anywhere to lean the tray' : game.input.device === 'gamepad' ? 'The left stick leans the tray' : 'Lean the tray with the arrow keys, or drag with the mouse') + (play.board.bowls ? '\nBring every marble to rest in a hollow' : '\nLight the lanterns, then roll to the stone ring')
  const nextOne = () => Math.max(0, state.best.findIndex((t) => !t))
  function home() {
    state.scene = 'title'
    state.year = undefined
    if (scene) open(nextOne())
  }
  /** Nobody has to find the setting: a picture that is late for seconds becomes a lighter one. */
  function watch(interval) {
    if (state.asked || !state.fine || !scene || state.clock < 2) return
    if (pace.late(interval)) {
      state.fine = false
      light()
    }
  }
  // Press anywhere and drag: the tray leans the way the hand has gone.
  const zone = document.createElement('div')
  zone.id = 'garden-zone'
  zone.style.cssText = 'position:absolute;inset:0;z-index:1;touch-action:none;display:none;'
  let finger
  zone.addEventListener('pointerdown', (event) => {
    if (finger !== undefined) return
    finger = event.pointerId
    sound.unlock()
    zone.setPointerCapture?.(event.pointerId)
    state.hold = { x: event.clientX, y: event.clientY, r: Math.round(clamp(Math.min(window.innerWidth, window.innerHeight) * 0.13, 52, 92)), dx: 0, dz: 0 }
  })
  zone.addEventListener('pointermove', (event) => {
    const h = state.hold
    if (event.pointerId !== finger || !h) return
    const dx = (event.clientX - h.x) / h.r, dz = (event.clientY - h.y) / h.r, n = Math.max(1, hypot(dx, dz))
    Object.assign(h, { dx: dx / n, dz: dz / n })
  })
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) zone.addEventListener(name, (event) => {
    if (event.pointerId === finger) finger = state.hold = undefined
  })
  document.body.appendChild(zone)
  document.addEventListener('pointerdown', (event) => (state.touch = event.pointerType === 'touch'), true)

  function hands(dt) {
    const { keys, input } = game, has = (...names) => (names.some((k) => keys.has(k)) ? 1 : 0), x = has('d', 'arrowright') - has('a', 'arrowleft'), z = has('s', 'arrowdown') - has('w', 'arrowup')
    // A short press leans it a little, a long one all the way.
    press = x || z ? Math.min(1, press + dt * 2.4) : 0
    if (x || z) {
      const k = (0.42 + 0.58 * press) * (keys.has('shift') ? 0.5 : 1) / Math.max(1, hypot(x, z))
      return [x * k, z * k]
    }
    if (state.hold) return [state.hold.dx, state.hold.dz]
    const stick = input.pad?.move
    return stick ? [stick.x ?? 0, -(stick.y ?? 0)] : [0, 0]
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
    const enter = tapped('enter', ' '), restart = tapped('backspace'), leave = tapped('escape', 'h')
    if (enter || game.keys.size) sound.unlock()
    if (enter) {
      if (state.scene === 'title') act('garden-' + nextOne())
      else if (state.scene === 'over' && state.still > 0.8) act(state.at === boards.length - 1 ? 'home' : 'next')
    } else if (restart && state.scene !== 'title') act('again')
    else if (leave && state.scene !== 'title') act('home')
    if (tapped('n')) act('sound')
    state.still += dt
    const ball = play.balls[0]
    if (state.scene === 'play') {
      play.step(dt, ...cam.ways(...hands(dt)))
      if (state.scene === 'play' && play.going) tape.write(play.time, ball)
    } else if (state.scene === 'title') {
      const { x, z } = pilot.step(dt)
      play.step(dt, x, z)
      if (play.done && state.still > 4) open((state.at + 1) % boards.length)
      if (!play.done) state.still = 0
    } else play.step(dt, 0, 0)
    if (state.word && (state.word.left -= dt) < 0.5) {
      state.word.shown = Math.max(0, Math.round(state.word.left * 20) / 10)
      if (state.word.left <= 0) state.word = undefined
    }
    const best = state.scene === 'play' && play.going && state.tapes[state.at].length ? tape.read(play.time) : undefined
    scene.step(dt, play.lean, best)
    const all = play.balls.length > 1, title = state.scene === 'title'
    cam.step(dt, { turn: scene.turn, ball: all ? { x: 0, z: 0.4 } : ball, title, all: all && !title })
    listen(dt)
    show()
  }
  function listen(dt) {
    let hard = 0, soft = 0
    for (const b of play.balls) if (b.ground && !b.lost && !b.held) {
      const v = hypot(b.vx, b.vz)
      if (['stone', 'wood', 'bamboo', 'ice', 'drum'].includes(b.kind)) hard = Math.max(hard, v)
      else soft = Math.max(soft, v)
    }
    const near = quiet(), { board, things } = play, ball = play.balls[0], music = state.sound === 2 ? (state.scene === 'play' ? 0.3 : 0.42) : 0
    sound.loop('hard', clamp(hard / 7, 0, 0.55) * near, 0.72 + hard * 0.07)
    sound.loop('soft', clamp(soft / 5, 0, 0.6) * near, 0.75 + soft * 0.08)
    sound.loop('day', board.season < 2 ? 0.2 : 0)
    sound.loop('night', board.night ? 0.13 : board.season === 2 ? 0.05 : 0)
    sound.loop('wind', Math.max(things.wind.now * 0.5, board.season === 3 && !board.night ? 0.16 : 0))
    sound.loop('brook', board.ponds && !board.frozen ? clamp(0.22 - 0.02 * Math.max(0, play.ground.shore(ball.x, ball.z)), 0.05, 0.22) : 0)
    song.step(dt, board.season, music)
  }
  let told = 0
  function show() {
    // The words follow at half the rate of the picture.
    if (++told % 2 && state.drawn === state.scene) return
    if (state.drawn !== state.scene) for (const part of [document.getElementById('pad'), document.querySelector('.stick-zone')]) if (part) part.style.display = 'none'
    state.drawn = state.scene
    const css = state.scene === 'play' ? 'block' : 'none'
    if (zone.shown !== css) zone.style.display = zone.shown = css
    if (css === 'none') finger = state.hold = undefined
    if (state.scene === 'title') display.title({ ...state, next: nextOne(), points: points(), year: state.yearBest, gardens: boards.map(({ name }, i) => ({ name, medal: medal(i), best: state.best[i], found: state.found[i] })) })
    else if (state.scene === 'over') display.over({ ...state, board: play.board, points: points() })
    else display.play({ ...state, board: play.board, play })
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
      if (state.scene === 'play') {
        if (button === 'north') act('again')
        else if (button === 'east') act('home')
        else return
      } else if (button === 'south') act(state.scene === 'title' ? 'garden-' + nextOne() : state.at === boards.length - 1 ? 'home' : 'next')
      else if (button === 'west') act('sound')
      else if (button === 'east' && state.scene === 'over') act('home')
      else return
      return true
    },
  }
}
