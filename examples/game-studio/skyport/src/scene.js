// The harbour as one sees it: everything stands where the stage says, and what is behind it is made up.
import * as THREE from 'three'
import { makeCrowd } from '../../arcade/src/crowd.js'
import { makeGlows } from '../../arcade/src/glows.js'
import { drawWind, makeRain, makeStorm, makeStreaks } from './air.js'
import { looks } from './looks.js'
import { reach } from './runner.js'
import { shipLong } from './run.js'

const { PI, abs, ceil, cos, floor, hypot, max, min, round, sin } = Math
/** How many of each model there may be. */
const most = {
  'dock-0': 70, 'dock-1': 70, 'dock-old': 30, railing: 110, mast: 420, crate: 10, 'container-0': 3, 'container-1': 3, 'container-2': 3, plates: 90, ferry: 4, lift: 6, track: 90, load: 6, jib: 6, wheel: 3, seat: 14, float: 12, plank: 12, bracket: 12, post: 24, handle: 8, fan: 5, blades: 5, lamp: 14, flame: 14, coin: 3, sock: 8, pine: 60, 'house-0': 26, 'house-1': 26, 'house-2': 26, 'cargo-0': 16, 'cargo-1': 16, 'wing-l': 14, 'wing-r': 14, screw: 8, peak: 26,
}
const quiet = new Set(['peak', 'wing-l', 'wing-r', 'coin', 'handle', 'house-0', 'house-1', 'house-2', 'screw', 'flame']), moving = ['ferry', 'lift', 'load', 'wheel', 'seat', 'float', 'plank', 'handle', 'blades', 'flame', 'coin', 'sock', 'wing-l', 'wing-r', 'screw'], still = Object.keys(most).filter((id) => !moving.includes(id))
const rocks = [7, 12, 22]
export const modelIds = [...Object.keys(most), ...rocks.map((w) => 'rock-' + w), 'umbrella', 'folded', 'dart', 'ship']
/** How high the clouds lie. */
export const sea = -19
const up = new THREE.Vector3(0, 1, 0), out = new THREE.Vector3(0, 0, 1), side = new THREE.Vector3(1, 0, 0), m = new THREE.Matrix4(), q = new THREE.Quaternion(), q2 = new THREE.Quaternion(), p = new THREE.Vector3(), d = new THREE.Vector3(), s = new THREE.Vector3(), tone = new THREE.Color()
const chance = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
/** Ropes and cables: thin rods between two points. */
function makeRopes(game, count, material) {
  const geometry = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true), mesh = new THREE.InstancedMesh(geometry, material, count)
  Object.assign(mesh, { castShadow: true, receiveShadow: true, frustumCulled: false, count: 0 })
  game.scene.add(mesh)
  const ropes = {
    count: 0,
    add(ax, ay, az, bx, by, bz, thick = 0.022) {
      if (ropes.count >= count) return
      d.set(bx - ax, by - ay, bz - az)
      const l = d.length() || 1e-3
      m.compose(p.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), q.setFromUnitVectors(up, d.divideScalar(l)), s.set(thick, l, thick))
      mesh.setMatrixAt(ropes.count++, m)
    },
    done() {
      mesh.count = ropes.count
      mesh.visible = ropes.count > 0
      mesh.instanceMatrix.needsUpdate = true
    },
  }
  return ropes
}
/** Copies of one shape with the surface of a node of the scene. */
function makeMany(game, id, geometry, count, { cast = false, order = 0, kind = false } = {}) {
  const { material } = game.objects.get(id), mesh = new THREE.InstancedMesh(geometry, material, count)
  Object.assign(mesh, { castShadow: cast, receiveShadow: cast, frustumCulled: false, count: 0, renderOrder: order })
  const kinds = kind && new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4)
  if (kinds) geometry.setAttribute('kind', kinds)
  game.scene.add(mesh)
  return {
    mesh, material, count: 0,
    add(x, y, z, sx, sy = sx, sz = sx, turn = 0, more) {
      if (this.count >= count) return
      if (more) kinds.array.set(more, this.count * 4)
      mesh.setMatrixAt(this.count++, m.compose(p.set(x, y, z), q.setFromAxisAngle(up, turn), s.set(sx, sy, sz)))
    },
    done() {
      mesh.count = this.count
      mesh.visible = this.count > 0
      mesh.instanceMatrix.needsUpdate = true
      if (kinds) kinds.needsUpdate = true
    },
  }
}
/** The cloud sea is close-meshed where the camera is, and wide far away. */
function seaGrid() {
  const nx = 150, nz = 110, place = [], index = []
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const v = j / nz, u = (i / nx) * 2 - 1, z = 46 - 150 * v - 2300 * v ** 3.2
    place.push(u * (90 + 1.05 * (46 - z)) * (0.55 + 0.45 * abs(u)), 0, z)
    if (i < nx && j < nz) {
      const k = j * (nx + 1) + i
      index.push(k, k + 1, k + nx + 1, k + 1, k + nx + 2, k + nx + 1)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(place), 3))
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(place.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3))
  g.setIndex(index)
  return g
}
export function makeScene(game, models, tell = () => {}) {
  const crowds = {}
  for (const id in most) crowds[id] = makeCrowd(game, models, id, most[id], { cast: !quiet.has(id) })
  const cable = new THREE.MeshStandardMaterial({ color: '#2b2f33', roughness: 0.6, metalness: 0.4 }), fixed = makeRopes(game, 80, cable), loose = makeRopes(game, 60, cable)
  const stones = rocks.map((w) => makeMany(game, 'stone', models.parts('rock-' + w)[0].geometry, 26, { cast: true }))
  const clouds = makeMany(game, 'cloud', new THREE.PlaneGeometry(1, 1), 90, { order: 1, kind: true }), wisps = makeMany(game, 'cloud', new THREE.PlaneGeometry(1, 1), 12, { order: 5, kind: true })
  Object.assign(clouds.material, { transparent: true, depthWrite: true })
  const water = new THREE.Mesh(seaGrid(), game.objects.get('sea').material)
  water.frustumCulled = false
  water.position.y = sea
  game.scene.add(water)
  const glows = makeGlows(game, 90), streaks = makeStreaks(game, 110), rain = makeRain(game), storm = makeStorm(game, (loud) => tell('thunder', loud))
  const paper = models.copy('dart'), ship = new THREE.Group(), hull = models.copy('ship'), screws = [[2.1, 4.2, 5.4], [2.1, 4.2, -5.4]], far = []
  ship.add(hull)
  game.scene.add(ship, paper)
  for (let i = 0; i < 2; i++) {
    const other = models.copy('ship')
    other.children.forEach((mesh) => (mesh.castShadow = mesh.receiveShadow = false))
    game.scene.add(other)
    far.push(other)
  }
  const panes = ['house-0', 'house-1', 'house-2', 'ship'].flatMap((id) => models.parts(id)).map((part) => part.material).filter(({ emissive }) => emissive.r > 0.1), warm = panes[0].emissive.clone()
  const uniforms = (id) => game.objects.get(id).material.uniforms, sun = new THREE.Vector3()
  let stage, look = looks[0], time = 0, birds = [], lamps = [], decks = [], windows = []
  const add = (id, x, y, z, more) => crowds[id].add({ x, y, z, ...more })
  /** A lattice mast from y down into the clouds. */
  const mast = (x, y, z) => {
    for (let n = 0; n < 14 && y > sea - 6; n++, y -= 4) add('mast', x, y, z)
  }
  const stone = (x, y, z, w, size = 1) => {
    const i = w / size < 9 ? 0 : w / size < 17 ? 1 : 2
    stones[i].add(x, y, z, w / rocks[i], size, size)
  }
  /** Houses, trees and goods on a flat place. */
  function settle(r, x, y, z, wide, deep, size, homes) {
    for (let i = 0; i < homes; i++) {
      const at = x + ((i + 0.5) / homes - 0.5) * wide * 0.8 + (r() - 0.5) * 1.5, k = floor(r() * 3), back = z - deep * (0.25 + 0.45 * r())
      add('house-' + k, at, y - 0.1, back, { turn: (r() - 0.5) * 0.7, size: size * (0.9 + r() * 0.25) })
      windows.push([at, y + 1.5 * size, back + 1.7 * size, size])
    }
    for (let i = 0; i < homes * 2 + 1; i++) add('pine', x + (r() - 0.5) * wide * 0.9, y - 0.15, z - deep * (0.1 + 0.8 * r()), { turn: r() * 7, size: size * (0.55 + r() * 0.75) })
  }
  const scene = {
    ship, dart: paper,
    /** Give the light and the colours of the day. It has to be called again after the scene was synced. */
    dress(index = stage?.look ?? 0) {
      look = looks[index]
      const lamp = [...game.lights.values()][0]
      const { elevation, azimuth } = look.sunDirection, k = PI / 180
      sun.set(sin(azimuth * k) * cos(elevation * k), sin(elevation * k), cos(azimuth * k) * cos(elevation * k))
      const linear = (hex) => {
        tone.set(hex)
        return [tone.r, tone.g, tone.b]
      }
      const put = (u, name, value) => (Array.isArray(value) && u[name].value.set ? u[name].value.set(...value) : (u[name].value = value))
      for (const id of ['sea', 'cloud']) {
        const u = uniforms(id)
        put(u, 'way', [sun.x, sun.y, sun.z])
        for (const name of ['glow', 'shade', 'haze']) put(u, name, linear(look[name]))
      }
      const u = uniforms('stone')
      put(u, 'moss', look.moss)
      put(u, 'haze', linear(look.haze))
      const glow = linear(look.glow)
      put(u, 'foam', linear(look.shade).map((v, i) => v * 0.56 + glow[i] * 0.2))
      for (const { emissive, isMaterial } of panes) if (isMaterial) emissive.copy(warm).multiplyScalar(look.lamps ? 1 : 0.03)
      put(u, 'wet', look.wet ?? 0)
      put(u, 'floor', sea)
      rain.set(look.rain ?? 0)
      return lamp
    },
    /** Build a stage. */
    build(next, seed = 1) {
      stage = next
      const r = chance(seed * 977 + 13), old = stage.look === 3
      for (const id of still) crowds[id].clear()
      for (const o of [...stones, clouds, wisps]) o.count = 0
      fixed.count = 0
      lamps = []
      windows = []
      decks = stage.decks.map(([x, y, w, kind = 'dock', h]) => ({ x, y, w, kind, h }))
      const [sx, sy] = stage.ship, top = (x) => {
        // How high the way goes there.
        let best = 0, near = 1e9
        for (const o of decks) {
          const l = max(0, o.x - x, x - o.x - o.w)
          if (l < near) {
            near = l
            best = o.y
          }
        }
        return best
      }
      decks.forEach(({ x, y, w, kind, h = kind === 'rock' ? 6 : 1 }, i) => {
        const mid = x + w / 2
        if (kind === 'rock') {
          stone(mid, y, 0, w)
          if (w > 9) settle(r, mid, y, -2.6, w - 3, 5.4, 1, w > 18 ? 2 : 1)
        } else if (kind === 'crate' && w > 3) add('container-' + (round(y / h) % 3), mid, y, 0, { size: [w / 6, h / 2.4, 1] })
        else if (kind === 'crate') for (let n = max(1, round(h / w)), k = 0; k < n; k++) add('crate', mid + (k ? 0.03 : 0), y - (k * h) / n, 0, { size: [w, h / n, min(w, 1.7)], turn: 0 })
        else if (kind === 'wall') for (let nx = max(1, round(w / 1.3)), ny = max(1, round(h / 1.15)), a = 0; a < nx; a++) for (let b = 0; b < ny; b++) {
          add('plates', x + ((a + 0.5) * w) / nx, y - (b * h) / ny, 0, { size: [w / nx, h / ny, 0.92] })
          // A small one is held from below.
          if (h < 2 && w < 2) fixed.add(mid, y - h, 0, mid, sea - 6, 0, 0.08)
        }
        else {
          const n = max(1, round(w / 2)), k = w / n / 2
          for (let a = 0; a < n; a++) add(old ? 'dock-old' : 'dock-' + ((a + i) % 2), x + (a + 0.5) * k * 2, y, 0, { size: [k, 1, 1] })
          if (w > 3.2) for (let a = 0; a < n; a++) add('railing', x + (a + 0.5) * k * 2 - k + 0.06, y, -1.5, { size: [k * 0.985, 1, 1] })
          for (const a of w > 5.4 ? [0.22, 0.78] : [0.5]) mast(x + w * a, y - 0.31, 0)
          if (w > 3.8) add('cargo-' + floor(r() * 2), x + w * (0.25 + 0.5 * r()), y, -1.0, { turn: r() * 7, size: 0.85 })
        }
      })
      for (const [ax, ay, bx, by, w = 3] of stage.ferries ?? []) {
        // The cable of a ferry hangs 3.5 over its boards, between two posts.
        const way = Math.sign(bx - ax), e = w / 2 + 0.55, slope = (by - ay) / (bx - ax), a = [ax - way * e, ay + 3.5 - way * e * slope], b = [bx + way * e, by + 3.5 + way * e * slope]
        fixed.add(a[0], a[1] + 0.02, 0, b[0], b[1] + 0.02, 0, 0.03)
        for (const [x, y] of [a, b]) {
          add('post', x, y, 0)
          mast(x, y - 3.4, -2.1)
        }
      }
      for (const [x0, y0, x1, y1] of stage.zips ?? []) {
        fixed.add(x0, y0, 0, x1, y1, 0, 0.026)
        add('post', x0, y0, 0)
        add('post', x1, y1, 0)
      }
      for (const [ax, ay, bx, by] of stage.lifts ?? []) {
        const l = hypot(bx - ax, by - ay), lean = Math.atan2(by - ay, bx - ax), n = ceil(l) + 1
        for (let i = 0; i <= n; i++) add('track', ax + ((bx - ax) * (i - 0.5)) / l, ay - 0.2 + ((by - ay) * (i - 0.5)) / l, -1.96, { lean })
        if (abs(bx - ax) < 1) mast(ax, max(ay, by) + 0.4, -2.86)
        else for (const [x, y] of [[ax, ay], [bx, by]]) mast(x, y - 0.4, -2.86)
      }
      for (const [x, y] of stage.swings ?? []) {
        add('jib', x, y, 0)
        mast(x, y - 0.35, -6.6)
      }
      for (const [x, y, radius] of stage.wheels ?? []) mast(x, y + 1, -1.95 - 0.12 * radius - 0.9)
      for (const [x, y, w = 1.6] of stage.planks ?? []) add('bracket', x + w / 2, y, 0)
      for (const [x, y, w] of stage.fans ?? []) {
        add('fan', x, y - 0.42, 0, { size: w / 5 })
        mast(x, y - 1.5, 0)
      }
      for (const [x, y] of stage.flags) {
        add('lamp', x + 0.1, y, -0.95)
        lamps.push([x + 0.1, y + 2.34, -0.95])
      }
      ship.position.set(sx, sy, 0)
      // Behind: rocks with houses, mountains, and clouds from far to near.
      const from = -45, to = sx + shipLong + 60
      for (let x = from; x < to; ) {
        const z = -30 - r() * 105, size = 1 + r() * 0.9 - z * 0.004, w = (r() < 0.45 ? 7 : r() < 0.7 ? 12 : 20) * size, y = top(x) * 0.8 + (r() - 0.62) * 17 + z * -0.02
        stone(x, max(sea + 7, y), z, w, size)
        if (w > 11) settle(r, x, max(sea + 7, y), z - 1.5 * size, w * 0.75, 7 * size, size * 1.05, 1 + floor(r() * 2.6 * min(1.4, w / 18)))
        x += 10 + r() * 21
      }
      for (let i = 0; i < 22; i++) {
        const z = -300 - ((i * 0.618) % 1) * 520, wide = 70 + r() * 150
        add('peak', sx * 0.45 + (i / 21 - 0.5) * (sx + 2.6 * -z), sea - 14, z, { turn: r() * 7, size: [wide, wide * (0.5 + 0.35 * r()), wide] })
      }
      const list = []
      for (let i = 0; i < 62; i++) {
        const u = (i + 0.5) / 62, z = -26 - 900 * u ** 2.1, wide = (18 + 55 * u) * (0.8 + r() * 0.9), k = floor(r() * 6), low = r() < 0.55
        list.push([sx * 0.45 + (r() - 0.5) * (sx + 90 + 2.1 * -z), (low ? sea + 5 + r() * 9 : 12 + r() * (18 + 130 * u)) + wide * 0.1, z, wide, wide * 0.664, k, min(0.9, 1 - Math.exp(z * 0.0021)), (r() < 0.5 ? -1 : 1) * (low ? 1 : 0.55 + 0.4 * r())])
      }
      // Far ones first: each is laid over those behind it.
      list.sort((a, b) => a[2] - b[2])
      for (const [x, y, z, w, h, k, haze, turn] of list) clouds.add(x, y, z, w, h, 1, 0, [k, haze, turn, r()])
      for (let i = 0; i < 8; i++) wisps.add(from + 30 + ((i + r() * 0.7) / 8) * (to - from - 40), top(from + 30 + (i / 8) * (to - from - 40)) - 9 - r() * 6, 5 + r() * 6, 15 + r() * 12, 7 + r() * 4, 1, 0, [floor(r() * 6), 0.25, (r() < 0.5 ? -1 : 1) * 0.42, r()])
      birds = Array.from({ length: stage.look > 2 ? 3 : 9 }, (_, i) => ({ x: from + r() * (to - from), y: 9 + r() * 12, z: -7 - r() * 34, v: (r() < 0.4 ? -1 : 1) * (4 + r() * 3), t: r() * 9, i }))
      for (const o of [...stones, clouds, wisps]) o.done()
      for (const id of still) crowds[id].done()
      fixed.done()
      // Wind blows at the height of the way.
      return { from, to, top }
    },
    /** Move everything to where the world of a run has it. `rest` is the time since its last tick. */
    draw(dt, run, { rest = 0, sail = [0, 0], coins = [0, 0, 0], dart } = {}) {
      time += dt
      const { world, me } = run, c = crowds, now = (o) => [(o.x0 + o.x1) / 2 + o.vx * rest, o.y + o.vy * rest]
      for (const id of moving) c[id].clear()
      loose.count = 0
      glows.begin()
      const lampy = look.lamps ?? 0
      for (const o of world.things) {
        const [x, y] = now(o.decks[0])
        if (o.kind === 'ferry') {
          add('ferry', x, y, 0, { size: [o.w / 3.2, 1, 1] })
          glows.add(x - o.w * 0.32, y + 2.96, -0.1, lampy ? 1.5 : 0.7, 0.9, 0.5, 0.16)
        } else if (o.kind === 'lift') add('lift', x, y, 0, { size: [o.w / 2.6, 1, 1] })
        else if (o.kind === 'swing') {
          add('load', x, y, 0, { lean: o.turn, size: [o.w / 2.6, 1, 1] })
          const sx = x - 2.45 * sin(o.turn), sy = y + 2.45 * cos(o.turn)
          loose.add(sx, sy, 0, o.x, o.y, 0, 0.026)
        } else if (o.kind === 'wheel') {
          const back = -1.95 + 0.3 * o.r
          q.setFromAxisAngle(out, -o.turn)
          add('wheel', o.x, o.y, back, { tilt: q, size: o.r })
          for (const one of o.decks) {
            const [a, b] = now(one)
            add('seat', a, b - 1.5, 0, { size: [(one.x1 - one.x0) / 2.2, 1, 1] })
            if (lampy) glows.add(a, b, -1.95, 1.1, 1.1 * lampy, 0.6 * lampy, 0.2 * lampy)
          }
        } else if (o.kind === 'balloon') {
          const tilt = 0.05 * sin(time * 1.1 + o.x)
          add('float', x, y, 0, { size: [o.w / 1.9, 1, 1], lean: tilt * 0.4, turn: 0 })
        } else if (o.kind === 'plank') {
          const f = o.fall, shake = o.t && !o.fall ? sin(time * 70 + o.x) * 0.02 : 0
          if (!f || f < 1.6) add('plank', x, y - 4.9 * f * f + shake, 0, { size: [o.w, 1, 1], lean: shake + f * 1.6 * (o.i % 2 ? 1 : -1) })
          // New boards come up from below.
          else if (o.t > 3.6) add('plank', x, y - (4 - o.t) * 3, 0, { size: [o.w, 1, 1] })
        }
      }
      for (const [x, y, w] of stage.fans ?? []) add('blades', x, y - 0.5, 0, { turn: -time * 13, size: [w * 0.46, 1.6, w * 0.46] })
      if (me.state === 'zip') {
        const z = me.zip
        add('handle', me.x + me.vx * rest, me.y + me.vy * rest + reach, 0, { lean: Math.atan2(z.dy, z.dx) })
      }
      stage.coins.forEach(([x, y], i) => {
        // A token that was taken goes up, spins fast and is gone.
        const k = coins[i]
        if (k >= 1) return
        add('coin', x, y + 0.08 * sin(time * 2 + i) + 1.3 * k, 0, { turn: time * 2.2 + i + k * 14, size: 1 - 0.8 * k * k })
        glows.add(x, y + 1.3 * k, 0.1, 1.9 + 1.6 * k, (0.42 + k) * (1 - k * 0.6), (0.27 + 0.6 * k) * (1 - k * 0.6), 0.08)
      })
      lamps.forEach(([x, y, z], i) => {
        if (i > run.flag) return
        add('flame', x, y - 2.34, z)
        glows.add(x, y, z, 2.8, 1.7, 0.95, 0.34)
      })
      for (const g of world.gusts) {
        const x = (g.x0 + g.x1) / 2, y = (g.mid ??= world.still.reduce((a, o) => (abs((o.x0 + o.x1) / 2 - x) < abs(a[0] - x) ? [(o.x0 + o.x1) / 2, o.y] : a), [1e9, 5])[1] + 1.5) + 3.6, blow = 0.18 + 0.82 * g.now
        q.setFromAxisAngle(out, (g.power > 0 ? 0 : PI) + (g.power > 0 ? -1 : 1) * (1.35 * (1 - blow) - 0.05 * sin(time * 13) * blow))
        add('sock', x, y, -2.4, { tilt: q })
        loose.add(x, y + 0.4, -2.4, x, sea - 5, -2.4, 0.045)
      }
      drawWind(streaks, world, time, lampy ? 0.8 : 1.5)
      // Birds sail, and flap now and then.
      for (const b of birds) {
        b.x += b.v * dt
        if (abs(b.x - me.x) > 60) b.x = me.x - Math.sign(b.v) * (45 + 12 * abs(sin(b.t)))
        const flap = sin(time * 9 + b.t) * (sin(time * 0.6 + b.t * 3) > 0.1 ? 0.55 : 0.12) + 0.12, turn = b.v > 0 ? 0 : PI, y = b.y + max(0, me.y) * 0.6 + sin(time * 0.5 + b.t) * 1.6
        for (const [id, k] of [['wing-r', 1], ['wing-l', -1]]) add(id, b.x, y, b.z, { tilt: q.setFromAxisAngle(up, turn).multiply(q2.setFromAxisAngle(side, -k * flap)), size: 1.5 })
      }
      // The ship, and others that pass far away.
      const [ox, oy] = sail
      ship.position.set(stage.ship[0] + ox, stage.ship[1] + oy, 0)
      ship.rotation.z = min(0.06, ox * 0.004)
      const turnShip = (x, y, z, k, fast) => {
        for (const [a, b, e] of screws) add('screw', x + a * k, y + b * k, z + e * abs(k), { tilt: q.setFromAxisAngle(out, PI / 2).multiply(q2.setFromAxisAngle(up, time * fast)), size: 1.7 * abs(k) })
      }
      turnShip(ship.position.x, ship.position.y, 0, 1, 5 + min(14, ox * 2))
      if (lampy) for (const x of [10.7, 11.7, 12.7, 13.7]) glows.add(ship.position.x + x, ship.position.y + 1.42, 1.0, 1.8, 0.8 * lampy, 0.5 * lampy, 0.2 * lampy)
      far.forEach((o, i) => {
        const way = i ? -1 : 1, wide = 420, x = ((time * (2.4 + i) * way + i * 160 + 9000) % wide) - wide / 2 + me.x, z = -170 - i * 150
        o.position.set(x, 15 + i * 26 + stage.ship[1] * 0.5 + 0.8 * sin(time * 0.3 + i), z)
        o.rotation.y = way > 0 ? 0.08 : PI - 0.08
      })
      if (lampy) for (const [x, y, z, k] of windows) glows.add(x, y, z, 2.6 * k, 0.55 * lampy, 0.32 * lampy, 0.11 * lampy)
      if (dart) {
        const [x, y, vx, vy] = dart
        paper.visible = true
        paper.position.set(x, y + 1.2, 0.5)
        paper.quaternion.setFromAxisAngle(up, vx < 0 ? PI : 0).multiply(q2.setFromAxisAngle(out, max(-0.8, min(0.8, vy * 0.08))))
        glows.add(x, y + 1.2, 0.5, 1.6, 0.4, 0.42, 0.5)
      } else paper.visible = false
      for (const id of moving) c[id].done()
      loose.done()
      const u = uniforms('sea')
      u.drift.value += dt * (stage.look === 4 ? 7 : 1.6)
      storm.step(dt, !!look.rain)
      u.flash.value = uniforms('cloud').flash.value = storm.now
      rain.step(dt, world.wind(me.x).x)
      water.position.x = round(game.camera.position.x / 4) * 4
    },
    /** To be called last, when others have added their lights. */
    done() {
      glows.done()
    },
  }
  return scene
}
