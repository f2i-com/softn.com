import { breaks, planned, wavesInAHeat } from './breaks.js'
import { makeCamera } from './camera.js'
import { makeHud, points } from './hud.js'
import { makeJudge } from './judge.js'
import { makeLineup } from './lineup.js'
import { autopilot, makeRide } from './ride.js'
import { makeRider } from './rider.js'
import { takeSea } from './sea.js'
import { makePace } from '../../arcade/src/pace.js'
import { makeSound } from './sound.js'
import { makeSpray, sprayFragment } from './spray.js'
import { makeWake } from './wake.js'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
let session
export function start(game) {
  game.manualPlayer = true
  session ??= makeSession(game)
  session.home()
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

const store = {
  read() {
    try {
      return JSON.parse(localStorage.getItem('offshore')) ?? {}
    } catch {
      return {}
    }
  },
  write(value) {
    try {
      localStorage.setItem('offshore', JSON.stringify(value))
    } catch {
      // Without storage the best scores last as long as the game is open.
    }
  },
}
const reasons = {
  landing: 'You came down across the wave',
  foamball: 'The foam ball caught you',
  whitewater: 'The white water caught you',
  lip: 'The lip came down on you',
  pitched: 'Over with the lip',
  kickout: 'Kicked out clean',
  faded: 'The wave left you behind',
}

function makeSession(game) {
  const sea = takeSea(game),
    spray = makeSpray(game, sea),
    wake = makeWake(game, sea, spray, sprayFragment),
    ride = makeRide(sea),
    { wave } = ride,
    lineup = makeLineup(ride),
    judge = makeJudge(ride),
    pilot = autopilot(ride),
    cam = makeCamera(game, ride),
    sound = makeSound(game),
    hud = makeHud(act)
  let rider = makeRider(game, ride)
  const saved = store.read(),
    plan = { sweep: 7, steep: 0 },
    before = {}
  const state = {
    scene: 'title', chosen: clamp(saved.chosen ?? 1, 0, breaks.length - 1), place: breaks[1], best: saved.best ?? {}, sound: saved.sound !== false, fine: saved.fine ?? true, asked: saved.fine !== undefined,
    wave: 1, waves: [], time: 0, clock: 0, since: 0, sweep: 7, calls: [], veil: 0, veiling: 0, next: null, going: false, hinted: !!saved.hinted, shown: -1, style: 'carve', after: 0, breath: 0,
  }
  sound.on = state.sound
  if (!state.fine) picture(false)
  globalThis.offshore = { act, cam, judge, lineup, ride, rider, sea, sound, spray, state, wave }

  function keep() {
    store.write({ best: state.best, chosen: state.chosen, sound: state.sound, ...(state.asked && { fine: state.fine }), hinted: state.hinted })
  }
  /** The light and the water of a place. */
  function visit(i) {
    const place = breaks[i]
    state.place = place
    if (state.shown !== i) {
      state.shown = i
      const project = { ...game.project, ...place.look, occlusion: state.fine ? game.project.occlusion : 0, lens: { ...game.project.lens, ...place.look.lens, ...(!state.fine && { motionBlur: 0, contactShadows: 0, grain: 0 }) } }
      game.sync(project)
      rider = globalThis.offshore.rider = makeRider(game, ride)
      sea.pigment.value.set(place.pigment)
      sea.accent.value.set(place.accent)
      light(project)
    }
    for (const name of ['high', 'pace', 'run', 'chop']) sea[name].value = place[name]
    judge.par = place.par
  }
  function light(project) {
    const { values } = spray,
      { elevation, azimuth } = project.sunDirection,
      rad = Math.PI / 180
    values.sunward.value.set(Math.sin(azimuth * rad) * Math.cos(elevation * rad), Math.sin(elevation * rad), Math.cos(azimuth * rad) * Math.cos(elevation * rad))
    values.sunlight.value.set(project.sunColor).multiplyScalar(project.sun / Math.PI)
    values.skylight.value.set(project.environment.sky.horizon).multiplyScalar(0.62)
    values.haze.value.set(project.fog.color)
    values.mist.value = project.fog.density
  }
  function act(action) {
    sound.unlock()
    if (action.startsWith('look:')) {
      const i = +action.slice(5)
      if (state.scene === 'title' && i !== state.chosen) choose(i)
    } else if (action.startsWith('break:')) {
      // The beach that is already in the picture: off to its water.
      const i = +action.slice(6)
      if (i === state.chosen) act('start')
      else choose(i)
    } else if (action === 'start') {
      cover(() => {
        state.going = false
        state.waves = []
        state.wave = 1
        paddleOut()
      })
      state.going = true
    } else if (action === 'home') cover(home)
    else if (action === 'next' && state.scene === 'scored') cover(onward)
    else if (action === 'sound') {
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
    takeSea(game, fine)
    for (const cloud of Object.values(spray.clouds)) cloud.geometry.instanceCount = Math.round(cloud.userData.count * (fine ? 1 : 0.55))
    state.shown = -1
    visit(state.chosen)
  }
  const pace = makePace()
  /** Nobody has to find the setting: a picture that is late for seconds becomes a lighter one. */
  function watch(interval) {
    if (state.asked || !state.fine || state.clock < 1.5) return
    if (pace.late(interval)) picture(false)
  }
  function choose(i) {
    if (state.going) return
    state.chosen = i
    keep()
    cover(() => {
      visit(i)
      demo()
    })
  }
  /** Fade over, change something, fade back. Nothing takes back a heat that is about to start. */
  function cover(change) {
    if (state.going) return
    state.next = change
    state.veiling = 1
  }
  function clearWater() {
    sea.peel.value = sea.steep.value = sea.front.value = 0
    state.time = state.since = 0
    state.calls = []
    wake.clear()
  }
  /** Somebody surfs behind the title. */
  function demo() {
    clearWater()
    rider.lying = 0
    ride.ending = false
    state.sweep = state.place.plan[1][1]
    ride.begin(4, 0.62, 6)
    judge.begin()
    state.style = 'carve'
    cam.cut()
  }
  function home() {
    state.scene = 'title'
    visit(state.chosen)
    demo()
  }
  function paddleOut() {
    visit(state.chosen)
    clearWater()
    state.scene = 'lineup'
    ride.ending = false
    judge.begin()
    lineup.begin(0, 4.8)
    rider.lying = 1
    cam.cut()
  }
  function standUp() {
    const quality = lineup.stand()
    rider.lying = 0
    state.scene = 'ride'
    state.since = 0
    judge.begin()
    judge.add(quality > 0.8 ? 'Late drop' : quality > 0.45 ? 'Clean take-off' : 'Early take-off', 0.15 + 0.55 * quality)
    sound.play('splash', 0.35)
  }
  function over(reason, fell) {
    state.scene = fell ? 'fell' : 'leaving'
    state.after = 0
    state.reason = reason
    if (fell) {
      ride.mode = 'down'
      rider.fall()
      cam.hit(1)
      sound.play('crash', 1)
      wake.step(1, ride, 1)
    }
  }
  function showScore() {
    state.scene = 'scored'
    state.time = 5
    sea.steep.value = 0
    wake.clear()
    const score = judge.score
    state.waves.push(score)
    // Five judges sit apart and seldom agree to the decimal.
    const spread = score > 0.3 ? 0.35 : 0
    state.judges = Array.from({ length: 5 }, () => clamp(Math.round((score + (game.random() - 0.5) * 2 * spread) * 10) / 10, 0, 10))
    state.after = 0
  }
  function onward() {
    if (state.wave < wavesInAHeat) {
      state.wave++
      paddleOut()
      return
    }
    state.scene = 'result'
    const best = state.best[state.place.id] ?? 0,
      total = totalOf(state.waves)
    state.record = total > best
    if (state.record) state.best[state.place.id] = total
    state.hinted = true
    keep()
    clearWater()
    demo()
    state.scene = 'result'
    sound.play('horn', 0.5)
  }
  const top = (waves) => [...waves].sort((a, b) => b - a).slice(0, 2)
  const totalOf = (waves) => Math.round(top(waves).reduce((n, w) => n + w, 0) * 100) / 100
  function standing() {
    const table = [{ name: 'You', you: true, waves: top(state.waves), total: totalOf(state.waves) }]
    for (const [name, a, b] of state.place.rivals) table.push({ name, waves: [a, b], total: Math.round((a + b) * 100) / 100 })
    return table.sort((a, b) => b.total - a.total)
  }
  function needed() {
    const lead = Math.max(...state.place.rivals.map(([, a, b]) => a + b)),
      kept = top(state.waves)
    if (!kept.length) return points(lead) + ' leads the heat'
    if (totalOf(state.waves) > lead) return 'You lead the heat'
    const need = lead - kept[0] + 0.01
    return need > 10 ? 'Two better waves needed' : points(need) + ' takes the lead'
  }

  // What is held, and what has just been pressed.
  const steer = () => clamp(-game.input.moveX, -1, 1),
    lean = () => clamp(game.input.moveY + (game.input.pad?.drive ?? 0) - (game.input.pad?.brake ?? 0), -1, 1)
  function tapped(key) {
    const down = game.keys.has(key),
      was = before[key]
    before[key] = down
    return down && !was
  }
  function demoRide(dt) {
    if (ride.mode !== 'ride' && ride.mode !== 'air') return demo()
    state.demoing = (state.demoing ?? 0) + dt
    state.style = state.demoing % 26 > 13 ? 'tube' : 'carve'
    if (state.demoing % 26 > 12 && state.demoing % 26 < 23) state.sweep += (state.place.plan[3][1] - state.sweep) * dt
    sea.steep.value += ((state.style === 'tube' ? 0.75 : 0) - sea.steep.value) * dt * 0.8
    const [s, l] = pilot(dt, state.style)
    ride.step(dt, s, l)
    if (ride.phase > 1.9) sea.peel.value -= 3 * dt
    ride.balance = 1
    ride.events.length = 0
  }
  /** Slow views of the wave for the title and the results. */
  function gaze(goal, look) {
    const p = ride.position, t = state.clock * 0.11, tall = ride.tall
    const swing = Math.sin(t)
    goal.set(p.x + 6.4 + 2.6 * swing, 0.75 + tall * 0.2 + 0.4 * Math.sin(t * 1.7), p.z + 4.4 + tall * 0.55 - swing)
    look.set(p.x - 2.2 - tall * 0.5, p.y * 0.5 + 0.9, p.z - 0.4)
    return game.camera.aspect < 0.9 ? 62 : 44
  }

  function frame(dt) {
    dt = Math.min(dt, 1 / 20)
    state.clock += dt
    sound.heard = Date.now()
    const { place } = state,
      jump = tapped(' '),
      enter = tapped('enter')
    if (jump || enter || game.keys.size) sound.unlock()
    if (tapped('c') && state.scene !== 'title') nextView()
    if (tapped('m')) act('sound')
    const moving = state.scene
    sea.front.value += sea.pace.value * dt
    if (moving === 'title' || moving === 'result') {
      sea.peel.value += state.sweep * dt
      demoRide(dt)
      if (moving === 'title') {
        if (tapped('arrowup') || tapped('w')) choose((state.chosen + breaks.length - 1) % breaks.length)
        if (tapped('arrowdown') || tapped('s')) choose((state.chosen + 1) % breaks.length)
      }
      if (enter || jump) act('start')
    } else if (moving === 'lineup') {
      // The peak comes along and is a few metres to the side when the wave gets here.
      const away = place.run * (1.25 - 0.3 * Math.min(1, lineup.tired))
      sea.peel.value = ride.x - away - plan.sweep * lineup.wait * 0.8 + (lineup.gone ?? 0)
      planned(place, 0, plan)
      sea.steep.value += (plan.steep - sea.steep.value) * dt
      const paddling = Math.max(0, lean())
      rider.paddling = Math.max(0.15, lineup.arms)
      const now = lineup.step(dt, paddling)
      if (now === 'caught') lineup.gone = (lineup.gone ?? 0) + plan.sweep * dt * Math.min(1, lineup.tired * 1.4)
      else lineup.gone = 0
      if (jump && now === 'caught') {
        sea.peel.value = ride.x - (ride.phase * -1) * place.run
        standUp()
      } else if (now === 'pitched') over('pitched', true)
      else if (now === 'missed') {
        state.lost = (state.lost ?? 0) + dt
        if (state.lost > 1.6) {
          state.lost = 0
          cover(paddleOut)
        }
      }
    } else {
      state.time += dt
      // Behind the score the wave goes on and does not close out.
      planned(place, moving === 'scored' ? state.time % 30 : state.time, plan)
      state.sweep += (plan.sweep - state.sweep) * Math.min(1, dt * 2)
      sea.peel.value += state.sweep * dt
      sea.steep.value += (plan.steep - sea.steep.value) * Math.min(1, dt * 3)
      if (moving === 'ride') {
        ride.ending = state.time > place.ends
        ride.step(dt, steer(), lean(), game.keys.has(' ') || (game.input.pad?.keys?.has?.(' ') ?? false))
        judge.step(dt)
        for (const e of ride.events) heard(e)
        ride.events.length = 0
      } else {
        state.after += dt
        if (moving === 'leaving') leave(dt)
        if (state.after > (moving === 'fell' ? 2.6 : 1.7) && state.scene !== 'scored' && !state.next) cover(showScore)
        if (moving === 'scored' && !state.next && (jump || enter)) cover(onward)
      }
      for (const c of judge.calls) {
        state.calls.push({ id: (state.called = (state.called ?? 0) + 1), text: c.name + (c.more ? ' ' + c.more : '') + ' +' + points(c.points), left: 2.2 })
        if (state.calls.length > 3) state.calls.shift()
      }
      judge.calls.length = 0
    }
    for (const c of state.calls) c.left -= dt
    if (state.calls.length && state.calls[0].left <= 0) state.calls.shift()
    // The tube breathes out when it closes behind somebody.
    state.breath += ((ride.covered && ride.phase > 1.1 ? 1 : 0) - state.breath) * dt * 2
    spray.values.breathing.value = state.breath
    spray.values.sweep.value = state.sweep
    cam.carry = moving === 'lineup' ? 0 : state.sweep
    // The fine part of the sea is where the camera looks.
    sea.focus.value = moving === 'fell' || moving === 'scored' ? sea.peel.value : ride.x
    rider.draw(dt)
    wake.step(dt, ride)
    // The water knows where the board is and foams around it.
    const wet = ride.mode === 'ride' ? Math.min(1, 0.55 + Math.abs(ride.lift) / 40) : moving === 'lineup' ? 0.28 : 0
    sea.craft.value.set(ride.position.x, ride.position.y, ride.position.z, wet)
    sea.bow.value.copy(ride.ahead)
    cam.draw(dt, state.scene === 'title' || state.scene === 'result' ? gaze : state.scene === 'lineup' ? waiting : state.scene === 'fell' || state.scene === 'scored' ? aftermath : null)
    fade(dt)
    listen()
    show()
  }
  function leave(dt) {
    // Over the top and down the back, with the arms up.
    ride.velocity.y -= 9.8 * dt
    ride.position.addScaledVector(ride.velocity, dt)
    ride.position.z -= sea.pace.value * 1.15 * dt
    const floor = wave.sea(ride.position.x, ride.position.z) + 0.05
    if (ride.position.y < floor) {
      ride.position.y = floor
      ride.velocity.set(ride.velocity.x * 0.97, 0, ride.velocity.z * 0.97)
    }
    ride.x = ride.position.x
  }
  /** Before the wave: the surfer in front, the sea behind. */
  function waiting(goal, look) {
    const p = ride.position
    // A wave that is gone stands between the two, so the camera looks over its back.
    const over = lineup.state === 'missed' ? ride.tall + 2.4 : 1.2
    goal.set(p.x - 4.4, Math.max(p.y + 1.15, over), p.z + 4.6)
    look.set(p.x + 1.4, p.y + 0.75, p.z - 2.4)
    return game.camera.aspect < 0.9 ? 62 : 50
  }
  function aftermath(goal, look) {
    // The surfer stays behind. The wave goes on, and the camera with it.
    const { high } = state.place,
      x = sea.peel.value
    goal.set(x + 5, 2.2 + high * 0.8, sea.front.value + 6.5 + high * 1.5)
    look.set(x - 3 - high, high * 0.42, sea.front.value + high * 0.3)
    return game.camera.aspect < 0.9 ? 62 : 48
  }
  function nextView() {
    cam.view = (cam.view + 1) % 3
    cam.cut()
  }
  function heard(e) {
    if (e.kind === 'wipeout') over(e.reason, true)
    else if (e.kind === 'kickout') {
      judge.add('Kick-out', 0.25)
      over('kickout', false)
    } else if (e.kind === 'faded') over('faded', false)
    else if (e.kind === 'lip') sound.play('carve', clamp(e.speed / 9, 0.3, 1))
    else if (e.kind === 'launch') sound.play('carve', 0.7)
    else if (e.kind === 'land') {
      sound.play('splash', 0.7)
      cam.hit(0.5)
    }
  }
  function fade(dt) {
    if (state.veiling) {
      state.veil = Math.min(1, state.veil + dt * 4.5)
      if (state.veil === 1) {
        const change = state.next
        state.next = null
        state.veiling = 0
        change?.()
      }
    } else state.veil = Math.max(0, state.veil - dt * 2.4)
    const under = state.scene === 'fell' ? clamp(1 - Math.abs(state.after - 0.55) / 0.5, 0, 0.75) : 0
    hud.veil(Math.max(state.veil, under), under > state.veil ? '#e6f1ee' : '#0b2a33')
  }
  function listen() {
    const riding = ride.mode === 'ride',
      close = clamp(1 - Math.abs(ride.phase - 1) / 4.5, 0.12, 1),
      { tall } = ride
    sound.loop('sea', 0.4)
    sound.loop('roar', clamp(close * (0.35 + tall * 0.11) * (state.scene === 'lineup' ? 0.6 : 1), 0, 1))
    sound.loop('tube', ride.covered ? clamp((ride.phase - 0.2) * 0.9, 0, 0.9) : 0)
    sound.loop('board', riding ? clamp((ride.speed - 4) / 11 + Math.abs(ride.lift) / 60, 0, 0.8) : 0)
    if (riding && Math.abs(ride.lift) > 17) {
      if (!state.carving) sound.play('carve', clamp(Math.abs(ride.lift) / 34, 0.3, 0.9))
      state.carving = true
    } else if (Math.abs(ride.lift) < 11) state.carving = false
  }

  function prompt() {
    const { input } = game,
      stick = input.device === 'gamepad' ? 'left stick' : 'stick'
    if (state.scene === 'lineup') {
      if (lineup.state === 'missed') return 'It went under you. Paddle earlier for the next one.'
      if (lineup.state === 'caught') return input.device === 'touch' ? 'Tap Stand up' : input.nameOf('jump') + ' to stand up'
      if (lineup.wait > 3.9) return 'Here comes one.'
      return input.device === 'keys' ? 'Hold W to paddle' : 'Push the ' + stick + ' up to paddle'
    }
    if (state.scene === 'ride' && ride.ending) return 'It is closing out. Turn up and leave over the top.'
    return ''
  }
  function hints() {
    if (state.hinted || state.scene !== 'ride' || state.wave > 2 || state.time > 16) return ''
    const { input } = game
    if (input.device === 'touch') return ''
    return input.device === 'gamepad'
      ? 'Left: climb the wave\nRight: drop down\nUp: pump for speed\nDown: stall for the tube\n' + input.nameOf('jump') + ' at the lip: air'
      : 'A: climb the wave\nD: drop down\nW: pump for speed\nS: stall for the tube\nSpace at the lip: air\nC: another camera'
  }
  let told = 0
  function show() {
    // The display follows at half the rate of the picture.
    if (++told % 2 && state.drawn === state.scene) return
    state.drawn = state.scene
    const { scene } = state, touch = game.input.device === 'touch', pad = document.getElementById('pad')
    if (pad && state.padded !== (scene === 'lineup' || scene === 'ride')) {
      state.padded = scene === 'lineup' || scene === 'ride'
      for (const part of [pad, document.querySelector('.stick-zone')]) if (part) part.style.visibility = state.padded ? 'visible' : 'hidden'
    }
    if (pad && state.labelled !== scene) {
      state.labelled = scene
      const label = document.getElementById('jump')
      if (label) label.textContent = scene === 'lineup' ? 'Stand up' : 'Jump'
    }
    if (scene === 'title') hud.title(state)
    else if (scene === 'result') {
      const table = standing(), place = table.findIndex((r) => r.you)
      hud.result({
        head: ['You win the heat', 'Second place', 'Third place'][place],
        sub: state.place.name + (state.record ? '. ' + points(totalOf(state.waves)) + ' is your best here.' : '. Your best here is ' + points(state.best[state.place.id] ?? 0) + '.'),
        table,
      })
    } else if (scene === 'scored') {
      const moves = [...new Set(judge.moves)]
      hud.scored({
        why: reasons[state.reason] ?? '',
        score: judge.score,
        moves: moves.length ? moves.join(', ') : 'Nothing to score yet.',
        judges: 'Judges: ' + state.judges.map((n) => n.toFixed(1)).join(', '),
        next: state.wave < wavesInAHeat ? 'Next wave' : 'See the result',
      })
    } else {
      const caught = scene === 'lineup' && lineup.state === 'caught'
      hud.ride({
        wave: state.wave, need: needed(), riding: scene !== 'lineup', score: judge.score, tube: scene === 'ride' ? ride.tube : 0,
        calls: state.calls, prompt: prompt(), hint: hints(), touch,
        meter: caught ? lineup.moment() : undefined, now: caught && lineup.moment() > 0.8,
      })
    }
  }
  return {
    home() {
      state.scene = 'title'
      visit(state.chosen)
      demo()
    },
    frame,
    watch,
    pad(button) {
      const { scene } = state
      if (scene === 'title') {
        if (button === 'up') choose((state.chosen + breaks.length - 1) % breaks.length)
        else if (button === 'down') choose((state.chosen + 1) % breaks.length)
        else if (button === 'south') act('start')
        else return false
        return true
      }
      if (scene === 'result' && button === 'south') act('start')
      else if (scene === 'result' && button === 'east') act('home')
      else if (scene === 'scored' && button === 'south') act('next')
      else if (button === 'north') nextView()
      else return false
      return true
    },
  }
}
