import * as THREE from 'three'
import { makeCrowd } from '../../arcade/src/crowd.js'
import { makeGlows } from '../../arcade/src/glows.js'
import { boards } from './boards.js'
import { dress } from './dress.js'
import { tray, water as level } from './ground.js'
import { lookOf, marbles } from './looks.js'

const { cos, hypot, sin, min, max } = Math, tau = Math.PI * 2
/** What the scene draws many of, and how many at most. */
const sizes = {
  'rock-0': 6, 'rock-1': 6, 'rock-2': 6, 'rock-3': 8, 'rock-4': 8, fence: 110, post: 60, 'kerb-0': 70, 'kerb-1': 70, log: 24, plank: 10, pile: 30, bridge: 2, slab: 2, raft: 1, pad: 6, lotus: 4, turnstile: 1, pipe: 3, stand: 3, drum: 1, 'lantern-0': 4, 'lantern-1': 4, flame: 4, goal: 1, moon: 3, blossom: 3,
  cherry: 2, maple: 3, pine: 2, snowpine: 3, willow: 1, cane: 6, grass: 170, dry: 120, reed: 24, fern: 24, 'flower-0': 60, 'flower-1': 60, petal: 190, leaf: 190, pebbles: 50, 'koi-0': 5, 'koi-1': 5,
}
const still = new Set(['grass', 'dry', 'fern', 'flower-0', 'flower-1', 'petal', 'leaf', 'pebbles', 'koi-0', 'koi-1', 'flame', 'goal', 'moon'])
export const modelIds = Object.keys(sizes)
/** Everything that is seen of a board. The tray stays level in it: the room around it turns the other way. */
export function makeScene(game, models) {
  const get = (id) => game.objects.get(id), crowds = {}, uniforms = (id) => get(id).material.uniforms, turn = new THREE.Quaternion(), back = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), spin = new THREE.Quaternion(), glows = makeGlows(game, 24)
  for (const id of modelIds) {
    crowds[id] = makeCrowd(game, models, id, sizes[id], { cast: !still.has(id) })
  }
  for (let i = 0; i < 6; i++) Object.assign(get('ground-' + i), { frustumCulled: false, castShadow: false })
  for (const id of ['water', 'veranda']) Object.assign(get(id), { castShadow: false })
  let look = lookOf(boards[0]), play, clock = 0, rings = 0, falling = [], koi = []
  const sunAt = new THREE.Vector3(), room = [...game.objects].filter(([id]) => ['veranda', 'shade'].includes(id)).map(([, o]) => ({ o, at: o.position.clone() }))
  const scene = {
    crowds, turn,
    /** The settings of the project for the light of a board. */
    project(project, board) {
      const { sun, sunColor, sunDirection, background, fill, environment, lens } = lookOf(board)
      return { ...project, sun, sunColor, sunDirection, background, fill, environment, lens: { ...project.lens, ...lens } }
    },
    /** What of the project is seen on this board. New settings of the project bring everything back. */
    look(board = play.board) {
      for (const id in crowds) get(id).visible = false
      for (let i = 0; i < 6; i++) get('ground-' + i).castShadow = false
      get('water').visible = !!board.ponds
      get('andon').visible = board.season === 3
      get('shade').visible = !board.night
    },
    build(next, kinds = [0, 0, 0], points = 0) {
      play = next
      const { board, ground, things } = play, i = boards.indexOf(board), from = uniforms('maps-' + (i >> 1)), maps = i % 2 ? ['imageMap2', 'imageMap3'] : ['imageMap', 'imageMap1']
      look = lookOf(board)
      scene.look()
      for (const id of ['ground-0', 'ground-1', 'ground-2', 'ground-3', 'ground-4', 'ground-5', 'water']) {
        const u = uniforms(id)
        u.imageMap = from[maps[0]]
        u.imageMap1 = from[maps[1]]
        if (id === 'water') {
          u.frozen.value = board.frozen ? 1 : 0
          u.murk.value.set(look.murk)
        } else {
          u.kind.value = ['moss', 'gravel', 'sand', 'snow'].indexOf(board.ground ?? 'moss')
          u.still.value = board.frozen ? 1 : 0
          u.mossLow.value.set(look.moss[0])
          u.mossHigh.value.set(look.moss[1])
          u.sunTint.value.set(look.sunColor).multiplyScalar(look.sun * 0.3)
        }
      }
      get('water').position.y = (board.frozen ? things.ice : level) - 0.01
      const { elevation, azimuth } = look.sunDirection, r = Math.PI / 180
      sunAt.set(cos(elevation * r) * sin(azimuth * r), sin(elevation * r), cos(elevation * r) * cos(azimuth * r))
      for (const id in crowds) crowds[id].clear()
      for (const [id, place] of dress(board, ground, things)) crowds[id].add(place)
      for (const id in crowds) crowds[id].done()
      play.balls.concat([null, null]).slice(0, 3).forEach((ball, n) => {
        const o = get('marble-' + n), u = o.material.uniforms, { inner, outer, style } = marbles[kinds[n] ?? 0]
        o.visible = !!ball || points >= marbles[n].at
        u.inner.value.set(inner)
        u.outer.value.set(outer)
        u.style.value = style
        for (let k = 0; k < 6; k++) uniforms('ground-' + k)['tint' + n].value.set(outer).lerp(new THREE.Color(inner), 0.35)
      })
      // Petals, leaves or snow come down all the time.
      const kind = board.season === 0 ? 'petal' : board.season === 2 ? 'leaf' : undefined
      falling = kind ? Array.from({ length: 26 }, (_, k) => ({ kind, i: crowds[kind].count + k, x: Math.random() * 20 - 10, y: Math.random() * 9, z: Math.random() * 13 - 6.5, a: Math.random() * 6, b: Math.random() * 6 })) : []
      if (kind) crowds[kind].count = min(sizes[kind], crowds[kind].count + 26)
      koi = []
      const pond = board.ponds?.[0]
      if (pond && !board.frozen) for (let k = 0; k < (pond.r > 2 ? 7 : 4); k++) koi.push({ kind: 'koi-' + (k % 2), t: k * 0.23, speed: (0.35 + (k % 3) * 0.12) * (k % 2 ? -1 : 1), off: ((k * 0.37) % 1) * 0.8 - 0.4, line: pond.at, r: min(pond.r, 2.6) })
      scene.step(0, play.lean)
    },
    ripple(x, z, hard) {
      const u = uniforms('water')
      u[rings++ % 2 ? 'ring' : 'ring1'].value.set(x, z, u.time.value, min(1.6, hard))
    },
    /** `best` is where the marble of the best run is now. */
    step(dt, lean, best) {
      clock += dt
      const { things, balls, board } = play
      // The room leans the other way, and the sun with it.
      // It leans a little less to the eye than to the marble.
      e.set(lean[1] * 0.7, 0, -lean[0] * 0.7)
      turn.setFromEuler(e)
      back.copy(turn).invert()
      for (const { o, at } of room) {
        o.position.copy(at).applyQuaternion(back)
        o.quaternion.copy(back)
      }
      const shade = get('shade')
      shade.position.copy(sunAt).multiplyScalar(29).applyQuaternion(back)
      shade.rotation.y += sin(clock * 0.7) * 0.004
      shade.position.x += sin(clock * 0.9) * 0.12 + things.wind.x * 0.3 * sin(clock * 5)
      v.copy(sunAt).applyQuaternion(back)
      const sun = game.scene.children.find((o) => o.isDirectionalLight)
      if (sun) sun.position.copy(sun.target.position).addScaledVector(v, 40)
      balls.forEach((ball, i) => {
        const o = get('marble-' + i), u = o.material.uniforms, gone = !!ball.lost
        o.visible = !gone || ball.wait > 0.75
        o.position.set(ball.x, ball.y, ball.z)
        o.quaternion.set(...ball.q)
        u.under.value.set(ball.kind === 'moss' || ball.kind === 'leaf' ? look.moss[1] : { sand: '#a08a68', snow: '#c9d4e6', ice: '#8fb0c4', wood: '#8f6a48', gravel: '#7d786c' }[ball.kind] ?? '#8d877a')
        for (let k = 0; k < 6; k++) {
          const g = uniforms('ground-' + k)
          g['ball' + i].value.set(ball.x, ball.y, ball.z, gone ? 0 : 1)
          g.sunward.value.copy(v)
        }
      })
      for (let i = balls.length; i < 3; i++) {
        for (let k = 0; k < 6; k++) uniforms('ground-' + k)['ball' + i].value.w = 0
        // Marbles that wait lie in the dish beside the tray.
        const o = get('marble-' + i)
        o.position.set(13.05 + i * 0.75, -2.32, 3.2 + (i % 2) * 0.8).applyQuaternion(back)
        o.quaternion.copy(back)
      }
      moving(things, board)
      drift(dt, things)
      swim(dt, board)
      lamps(board)
      lights(board, best)
    },
  }
  /** At night the lanterns that are lit throw light, and the paper lamp stands by from the start. */
  function lamps(board) {
    for (let i = 0; i < 5; i++) {
      const light = game.lights.get('light-' + i), at = board.lanterns?.[i], flicker = 1 + 0.06 * sin(clock * 9 + i * 2) + 0.04 * sin(clock * 23 + i)
      if (!light) continue
      if (i === 4) light.intensity = board.night ? 120 * flicker : 0
      else {
        light.intensity = at && play.lit[i] ? (board.night ? 13 : 1.6) * flicker : 0
        if (at) light.position.set(at[0], play.ground.heightAt(...at) + 0.85, at[1])
      }
    }
  }
  /** The glow of the lanterns, of the ring when it is open, of the blossoms, and the firefly. */
  function lights(board, best) {
    glows.begin()
    const { ground } = play, night = board.night ? 1 : 0.45
    ;(board.lanterns ?? []).forEach(([x, z], i) => play.lit[i] && glows.add(x, ground.heightAt(x, z) + 0.68, z, 1.5 + night, 1.1 * night, 0.5 * night, 0.13 * night))
    if (board.goal && play.things.free && !play.done) for (let i = 0; i < 6; i++) {
      const a = clock * 1.1 + (i / 6) * tau
      glows.add(board.goal[0] + cos(a) * 0.5, ground.heightAt(...board.goal) + 0.1 + 0.05 * sin(clock * 3 + i), board.goal[1] + sin(a) * 0.5, 0.5, 1, 0.66, 0.2)
    }
    if (board.night) play.blossoms.forEach((o, i) => !play.found[i] && glows.add(o.x, o.y + 0.05, o.z, 0.9, 0.42, 0.16, 0.26))
    if (best) {
      const y = max(level, ground.heightAt(best.x, best.z)) + 0.55 + 0.1 * sin(clock * 3.1), k = 0.75 + 0.25 * sin(clock * 6)
      glows.add(best.x + 0.08 * sin(clock * 2.3), y, best.z + 0.08 * cos(clock * 2.9), 0.7, 0.62 * k, 0.95 * k, 0.2 * k)
      glows.add(best.x, y, best.z, 0.2, 1, 1, 0.6)
    }
    glows.done()
  }
  /** What the marble can stand on or be pushed by. */
  function moving(things, board) {
    const one = (id, list, place) => {
      crowds[id].clear()
      list.forEach((o, i) => {
        const p = place(o, i)
        if (p) crowds[id].add(p)
      })
      crowds[id].done()
    }
    one('raft', things.rafts, ({ deck, turn: t }) => ({ x: deck.x, y: deck.y + 0.012 * sin(clock * 1.7), z: deck.z, turn: t ? Math.PI / 2 : 0, lean: 0.01 * sin(clock * 1.3) }))
    one('pad', things.pads, ({ x, z, r, deck, tilt }, i) => ({ x, y: deck.y - 0.01, z, tilt: spin.setFromEuler(e.set(tilt[1] * 0.07, i * 1.9, -tilt[0] * 0.07, 'XZY')).clone(), size: r }))
    e.order = 'XYZ'
    one('turnstile', things.spinners, ({ x, y, z, r, angle }) => ({ x, y, z, turn: -angle, size: [r, 1, r] }))
    // It rests on a stone at its far end, and points up while it is full.
    one('pipe', things.tippers, ({ x, y, z, turn: t, long, lift }) => ({ x, y: y + 0.32, z, turn: -t, lean: -0.1 + lift * 0.62, size: [long, 1, 1] }))
    one('flame', board.lanterns ?? [], ([x, z], i) => play.lit[i] && { x, y: play.ground.heightAt(x, z), z, turn: x })
    one('blossom', play.blossoms, ({ x, y, z }, i) => !play.found[i] && { x, y: y + 0.05 * sin(clock * 2 + i), z, turn: clock * 0.9 + i, size: 1.25 })
    const u = uniforms('water')
    for (let i = 0; i < 4; i++) {
      const t = things.thin[i]
      if (t) u['thin' + i].value.set(t.x, t.z, t.r, t.hole ? 1.2 + min(1, t.hole) : t.load / 1.15)
      else u['thin' + i].value.z = 0
    }
  }
  function drift(dt, things) {
    if (!falling.length) return
    const { kind } = falling[0]
    for (const f of falling) {
      f.y -= dt * (kind === 'leaf' ? 0.85 : 0.6)
      f.x += dt * (0.5 + 0.5 * sin(clock * 1.1 + f.a) + things.wind.x * 1.4)
      f.z += dt * 0.35 * cos(clock * 1.4 + f.b)
      f.a += dt * 1.3
      const floor = Math.abs(f.x) < tray.x && Math.abs(f.z) < tray.z ? max(level, play.ground.heightAt(f.x, f.z)) : -3
      if (f.y < floor + 0.04) Object.assign(f, { x: Math.random() * 22 - 12, y: 8 + Math.random() * 3, z: Math.random() * 13 - 6.5 })
      if (f.i < sizes[kind]) crowds[kind].set(f.i, { x: f.x, y: f.y, z: f.z, tilt: spin.setFromEuler(e.set(sin(f.a * 2), f.a, cos(f.b + f.a * 1.7))) })
    }
    crowds[kind].done()
  }
  function swim(dt) {
    for (const id of ['koi-0', 'koi-1']) crowds[id].clear()
    for (const f of koi) {
      // To and fro along the pond, on a long loop.
      f.t += (dt * f.speed) / 9
      const loop = ((f.t % 1) + 1) % 1, there = loop < 0.5 ? loop * 2 : 2 - loop * 2, line = f.line, k = there * (line.length - 1) * 0.999, i = k | 0, s = k - i, a = line[i], b = line[i + 1]
      const swing = sin(f.t * tau * 3 + f.off * 9) * 0.35, dx = b[0] - a[0], dz = b[1] - a[1], l = hypot(dx, dz) || 1, o = (f.off + (loop < 0.5 ? 0.3 : -0.3) + swing) * f.r, x = a[0] + dx * s - (dz / l) * o, z = a[1] + dz * s + (dx / l) * o
      const way = f.x === undefined || !dt ? 0 : Math.atan2(-(z - f.z), x - f.x)
      if (f.x !== undefined && dt) f.turn = (f.turn ?? way) + Math.atan2(sin(way - (f.turn ?? way)), cos(way - (f.turn ?? way))) * min(1, dt * 4)
      Object.assign(f, { x, z })
      if (play.ground.shore(x, z) < -0.32 && Math.abs(x) < 8.6 && Math.abs(z) < 5.4) crowds[f.kind].add({ x, y: -0.44, z, turn: (f.turn ?? 0) + sin(clock * 7 + f.off * 20) * 0.12, size: 0.95 })
    }
    for (const id of ['koi-0', 'koi-1']) crowds[id].done()
  }
  return scene
}
