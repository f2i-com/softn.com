import * as THREE from 'three'
import { makeCrowd } from '../../arcade/src/crowd.js'
import { makeGlows } from '../../arcade/src/glows.js'
import { ways } from './hall.js'
import { facing, furnish, roomOf, rubber } from './layout.js'
import { routes } from './levels.js'
import { looks } from './looks.js'
import { high, resting } from './shift.js'

const { atan2, cos, exp, max, min, sin } = Math
/** What the hall is made of, and how many of each at most. */
const most = {
  bed: 60, bend: 4, table: 6, wheel: 160, guard: 400, post: 420, chute: 5, gate: 5, tunnel: 3, cage: 6, robot: 6, mast: 5, reader: 2, panel: 60, door: 6,
  'rack-0': 14, 'rack-1': 14, 'pallet-0': 12, 'pallet-1': 12, desk: 1, pillar: 8, tree: 1,
}
const quiet = new Set(['wheel', 'panel', 'door', 'post'])
export const modelIds = Object.keys(most)
export const mostParcels = 120
const up = new THREE.Vector3(0, 1, 0), along = new THREE.Vector3(0, 0, 1), m = new THREE.Matrix4(), q = new THREE.Quaternion(), o1 = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3()

/** Boxes of one node of the scene: each has a place, a size and eight numbers for the shader of that node. */
function makeBoxes(game, id, count, cast) {
  const geometry = new THREE.BoxGeometry(1, 1, 1), look = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4), more = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4), mesh = new THREE.InstancedMesh(geometry, game.objects.get(id).material, count)
  geometry.setAttribute('look', look.setUsage(THREE.DynamicDrawUsage))
  geometry.setAttribute('more', more.setUsage(THREE.DynamicDrawUsage))
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  Object.assign(mesh, { castShadow: cast, receiveShadow: true, frustumCulled: false, count: 0, visible: false })
  game.scene.add(mesh)
  let n = 0
  return {
    mesh,
    begin() {
      n = 0
    },
    add(x, y, z, turn, size, a, b) {
      if (n >= count) return
      mesh.setMatrixAt(n, m.compose(p.set(x, y, z), turn, s.set(...size)))
      look.array.set(a, n * 4)
      more.array.set(b, n * 4)
      n++
    },
    done() {
      mesh.count = n
      mesh.visible = n > 0
      mesh.instanceMatrix.needsUpdate = look.needsUpdate = more.needsUpdate = true
    },
  }
}
/** Everything that is seen of a shift. */
export function makeScene(game, models) {
  const get = (id) => game.objects.get(id), uniforms = (id) => get(id).material.uniforms, crowds = {}, own = ['parcel', 'belt', 'plate', 'sign', 'badge'], glows = makeGlows(game, 210)
  for (const id of modelIds) crowds[id] = makeCrowd(game, models, id, most[id], { cast: !quiet.has(id) })
  const parcels = makeBoxes(game, 'parcel', mostParcels, true), plates = makeBoxes(game, 'plate', 6, false), signs = makeBoxes(game, 'sign', 8, false), badges = makeBoxes(game, 'badge', mostParcels, false)
  let belt, shift, hall, room, look = looks[0], clock = 0, run = [0, 0], signals = [], string = []
  const scene = {
    crowds, parcels, signs,
    get room() { return room },
    /** The settings of the project for the light of a shift. */
    project(project, level) {
      const { sun, sunColor, sunDirection, background, fill, environment, lens } = looks[level.look]
      return { ...project, sun, sunColor, sunDirection, background, fill, environment, lens: { ...project.lens, ...lens } }
    },
    /** What the script draws itself is not seen twice. New settings of the project bring everything back. */
    look() {
      for (const id of [...modelIds, ...own]) get(id).visible = false
      get('floor').castShadow = false
    },
    build(next) {
      shift = next
      hall = shift.hall
      look = looks[shift.level.look]
      room = roomOf(hall)
      run = [0, 0]
      signals = hall.docks.map(() => ({ good: 0, bad: 0 }))
      string = look.tree ? lampString(room, hall) : []
      scene.look()
      for (const id in crowds) crowds[id].clear()
      for (const [id, place] of furnish(hall, look)) crowds[id].add(place)
      hall.docks.forEach(() => crowds.gate.add({ x: 0, y: -9, z: 0 }))
      for (const id in crowds) crowds[id].done()
      if (belt) {
        game.scene.remove(belt)
        belt.geometry.dispose()
      }
      const { position, lane, index } = rubber(hall), geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(position), 3))
      geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(position.map((_, i) => (i % 3 === 1 ? 1 : 0))), 3))
      geometry.setAttribute('lane', new THREE.BufferAttribute(new Float32Array(lane), 3))
      geometry.setIndex(index)
      belt = new THREE.Mesh(geometry, get('belt').material)
      Object.assign(belt, { receiveShadow: true, frustumCulled: false })
      game.scene.add(belt)
      const u = uniforms('floor')
      u.room.value.set(room.west, room.east, room.north, room.south)
      for (let i = 0; i < 5; i++) {
        const o = hall.docks[i], v = u['dock' + i].value
        if (o) v.set(...o.cage, o.dir, o.n)
        else v.set(0, 0, -1, 0)
      }
      u.lamp.value = look.lamps
      uniforms('parcel').gifts.value = look.gifts
      uniforms('sign').lamp.value = uniforms('plate').lamp.value = look.lamps
      scene.step(0)
    },
    /** A parcel has come to a dock: its sign says whether it was the right one. */
    signal(n, good) {
      signals[n][good ? 'good' : 'bad'] = 1
    },
    /**
     * `chosen` is the sorter that keys and sticks work on, and `side` says that the camera looks from the right.
     * `least` is how large a shape must be to be told on this screen, in metres.
     */
    step(dt, { chosen = -1, side = false, least = 0 } = {}) {
      clock += dt
      run[0] += dt * 1.7
      if (!hall.held) run[1] += dt * 1.7
      const b = uniforms('belt')
      // Two metres on, the pattern is the same again.
      b.run0.value = run[0] % 2
      b.run1.value = run[1] % 2
      drawParcels(dt, least)
      drawSorters(dt, chosen)
      drawDocks(dt, side, min(1.5, max(1, (least * 1.2) / 0.78)))
    },
  }
  function drawParcels(dt, least) {
    parcels.begin()
    badges.begin()
    for (const one of shift.parcels) {
      const { size, box, route = one.to } = one, body = [size.hx * 2, size.h, size.hz * 2]
      one.flash = max(0, (one.flash ?? 0) - dt * 2.4)
      one.shame = one.bad ? min(1, (one.shame ?? 0) + dt * 6) : 0
      const known = one.read ? 1 : 0, left = one.limit && one.state === 'belt' ? max(0.001, 1 - one.age / one.limit) : 0
      if (one.state === 'belt') {
        const dock = one.tip ? hall.cellAt(box.x, box.z) : undefined, d = dock?.kind === 'dock' ? facing(dock.dir) : 0
        q.setFromAxisAngle(up, d)
        if (one.tip) q.multiply(o1.setFromAxisAngle(along, -one.tip))
        q.multiply(o1.setFromAxisAngle(up, -box.a - d))
        parcels.add(box.x, one.y + size.h / 2 + 0.005, box.z, q, body, [route, one.wrap, one.seed, known], [left, one.shame, one.flash, 0])
        if (least > 0.6 && !one.tip) badges.add(box.x, one.y + size.h + 0.45, box.z, game.camera.quaternion, [min(1, least), min(1, least), 0.02], [route, 0, 0, known], [left, 0, 0, 0])
      } else {
        const { dock } = one.cage, [x, z] = ways[dock.dir], at = resting(one), d = facing(dock.dir)
        q.setFromAxisAngle(up, d).multiply(o1.setFromAxisAngle(along, -at.tip)).multiply(o1.setFromAxisAngle(up, -at.a))
        parcels.add(dock.x + x * at.along - z * at.across, at.y + size.h / 2, dock.z + z * at.along + x * at.across, q, body, [route, one.wrap, one.seed, 1], [0, one.shame, one.flash, 0])
      }
    }
    parcels.done()
    badges.done()
  }
  function drawSorters(dt, chosen) {
    plates.begin()
    crowds.wheel.clear()
    q.identity()
    for (const o of hall.sorters) {
      const now = hall.wayOf(o), bits = (list) => list.reduce((n, d) => n | (1 << d), 0), open = bits([...o.outs, ...o.ins.map((d) => (d + 2) % 4)])
      plates.add(o.x, 0.9, o.z, q, [1.98, 0.1, 1.98], [open, now, o.n === chosen ? 1 : 0, bits(o.outs)], [0, 0, 0, 0])
      // Each wheel turns to where the floor goes at its place.
      o.wheels ??= Array.from({ length: 25 }, (_, i) => ({ x: ((i % 5) - 2) * 0.25, z: (Math.floor(i / 5) - 2) * 0.25, a: undefined }))
      for (const w of o.wheels) {
        const [vx, vz] = hall.flow(o.x + w.x, o.z + w.z), want = atan2(-vz, vx)
        w.a = w.a === undefined ? want : w.a + atan2(sin(want - w.a), cos(want - w.a)) * (1 - exp(-dt * 16))
        crowds.wheel.add({ x: o.x + w.x, y: high - 0.072, z: o.z + w.z, turn: w.a })
      }
    }
    plates.done()
    crowds.wheel.done()
  }
  function drawDocks(dt, side, large) {
    for (const id of ['cage', 'robot', 'gate']) crowds[id].clear()
    signs.begin()
    glows.begin()
    q.setFromAxisAngle(up, side ? Math.PI / 2 : 0).multiply(o1.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.5))
    for (const cage of shift.cages) {
      const { dock } = cage, [x, z] = ways[dock.dir], turn = facing(dock.dir), [cx, cz] = dock.cage, sig = signals[dock.n], place = { x: cx + x * cage.out, z: cz + z * cage.out, turn }
      crowds.cage.add({ ...place, y: cage.state === 'here' ? 0 : 0.03 })
      crowds.robot.add({ ...place, y: 0 })
      dock.lid = (dock.lid ?? 0) + ((dock.shut ? 1 : 0) - (dock.lid ?? 0)) * (1 - exp(-dt * 12))
      crowds.gate.add({ x: dock.x + x * 0.98, y: 0.6 + 0.36 * dock.lid, z: dock.z + z * 0.98, turn })
      sig.good = max(0, sig.good - dt * 2)
      sig.bad = max(0, sig.bad - dt * 1.4)
      signs.add(dock.sign[0], 2.36, dock.sign[1], q, [1.5 * large, 0.78 * large, 0.1], [dock.n, cage.state === 'come' ? 0 : cage.items.length, shift.level.size, dock.shut ? 1 : 0], [sig.good, sig.bad, 0, 0])
      if (cage.state !== 'here') for (const k of [-1, 1]) glows.add(place.x + x * 0.6 - z * k * 0.36, 0.18, place.z + z * 0.6 + x * k * 0.36, 1.1, 1, 0.5, 0.1)
      const { r, g, b } = tones[dock.n]
      glows.add(dock.sign[0], 2.36, dock.sign[1], 2.6, r * 0.32, g * 0.32, b * 0.32)
    }
    // A robot takes an empty cage from one side of the hall to the other, and later back.
    const lap = (clock % 44) / 22, there = lap < 1, t = min(1, (lap % 1) * 1.5), x = room.west - 3 + (room.east - room.west + 6) * (there ? t : 1 - t), z = room.south - 1.5
    if (t < 1) {
      crowds.robot.add({ x, y: 0, z, turn: 0 })
      if (there) crowds.cage.add({ x, y: 0.03, z, turn: Math.PI })
      for (const k of [-1, 1]) glows.add(x + (there ? 0.6 : -0.6), 0.18, z + k * 0.36, 0.9, 0.5, 0.85, 1)
    }
    for (const [i, [a, b, c]] of string.entries()) {
      const on = 0.55 + 0.45 * sin(clock * 1.6 + i * 1.9), v = [[1, 0.62, 0.22], [1, 0.12, 0.08], [0.15, 0.8, 0.25], [0.2, 0.42, 1]][i % 4]
      glows.add(a, b, c, b > 2 ? 0.75 : 0.5, v[0] * on, v[1] * on, v[2] * on)
    }
    // Over each tunnel stands what comes out of it next, and how many wait.
    for (const o of hall.feeds) {
      const [x, z] = ways[o.dir], waits = shift.waiting[o.n], first = waits[0] ?? shift.next.find((n) => n.from === o.n), route = !first ? 9 : first.blank ? 8 : first.to
      signs.add(o.x - x * 0.5, 2.5, o.z - z * 0.5, q, [1.5 * large, 0.78 * large, 0.1], [route, waits.length, 4, waits.length > 2 || hall.held ? 1 : 0], [0, 0, 0, 0])
    }
    for (const id of ['cage', 'robot', 'gate']) crowds[id].done()
    signs.done()
    glows.done()
  }
  /** Lamps on a cord along all rails, and along the far wall, where it hangs a little between its nails. */
  function lampString({ west, east, north }, { cells }) {
    const list = cells.filter((o) => o.kind !== 'dock').flatMap((o) => o.rails.filter((r) => r.side !== undefined && r.side !== 0 && r.side !== 2 && Math.abs(r.bx - r.ax) > 1).flatMap((r) => [0, 0.5].map((k) => [r.ax + (r.bx - r.ax) * k, 1.2, r.az])))
    for (let x = west + 0.6; x < east - 0.4 && list.length < 180; x += 0.62) list.push([x, 2.95 - 0.38 * sin((((x - west) % 3.72) / 3.72) * Math.PI), north + 0.3])
    return list
  }
  const tones = routes.map((r) => new THREE.Color(r.tone))
  return scene
}
