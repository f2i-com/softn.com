import { arch } from '../../arcade/tools/arch.mjs'
import { random, smooth } from '../../arcade/tools/noise.mjs'
import { solid } from '../../arcade/tools/solid.mjs'
import { side } from '../src/routes.js'
import { car, wheel } from './car.mjs'
import { soundBank } from './sounds.mjs'
import { arrow, boulder, bush, mesas, saguaro, stake } from './props.mjs'
import { buttes, grain, land, toRoad, valley, ways } from './valley.mjs'

/** Everything of the game that is made by a program. It takes a few seconds. */
export function assets() {
  const ground = valley(), r = random(12), props = []
  const models = { car: car(), wheel: wheel(), 
    bush1: bush(4, ['#4b5230', '#7e8350', '#b59a63']), bush2: bush(9, ['#6b6a45', '#a39a68', '#cdb584'], 0.8), start: arch('START', '#0b4a59'), finish: arch('FINISH', '#e2492a'), right: arrow(1), left: arrow(-1), stake: stake(), pebble: boulder(4, 0.2).gltf() }
  const shapes = { rock1: boulder(1), rock2: boulder(2), rock3: boulder(5), cactus1: saguaro(3), cactus2: saguaro(8), cactus3: saguaro(21) }
  let serial = 0
  const put = (name, model, x, z, turn, size, sink = 0) => {
    props.push(['thing-' + serial++, name, model, [x, ground.height(x, z) - sink, z].map((v) => Math.round(v * 1000) / 1000), Math.round(turn), Math.round(size * 100) / 100])
  }
  ways.forEach((w, k) => {
    const heading = (i) => (Math.atan2(-(w.x[i + 1] - w.x[i]), -(w.z[i + 1] - w.z[i])) * 180) / Math.PI
    for (const [i, model] of [[6, 'start'], [w.count - 14, 'finish']]) props.push([model + '-' + k, model === 'start' ? 'Start' : 'Finish', model, [w.x[i], w.y[i] - 0.05, w.z[i]], heading(i), 1])
    // Arrows stand outside of the sharp bends, where a driver looks.
    let last = -30
    for (let i = 10; i < w.count - 16; i++) {
      const a = heading(i - 6), b = heading(i + 6), bend = ((b - a + 540) % 360) - 180
      if (Math.abs(bend) < 42 || i - last < 13) continue
      last = i
      const m = Math.sign(bend), way = (heading(i) * Math.PI) / 180, x = w.x[i] + Math.cos(way) * m * 6.6, z = w.z[i] - Math.sin(way) * m * 6.6
      if (props.length < 330) put('Arrow', m > 0 ? 'left' : 'right', x, z, heading(i) - m * 24, 1)
    }
  })
  /** Neighbours share a model, so that what is behind the camera is not drawn. */
  const things = { Rocks: [], Cacti: [] }, groups = []
  function gather() {
    for (const [name, list] of Object.entries(things)) for (let n = 1; list.length; n++) {
      const first = list.reduce((a, b) => (a.x + a.z < b.x + b.z ? a : b)), near = list.sort((a, b) => Math.hypot(a.x - first.x, a.z - first.z) - Math.hypot(b.x - first.x, b.z - first.z)).splice(0, 8)
      const at = [first.x, ground.height(first.x, first.z), first.z].map(Math.round), s = solid()
      const colliders = near.map(({ x, z, model, turn, size }) => {
        const rock = name === 'Rocks', p = [x - at[0], ground.height(x, z) - at[1] - (rock ? -0.12 * size : 0.05), z - at[2]]
        s.put(shapes[model], p, [0, turn, 0], size)
        return rock ? { shape: 'sphere', radius: Math.round(size * 48) / 100, offset: p } : { shape: 'box', size: [0.4, 6, 0.4], offset: [p[0], p[1] + 2.4, p[2]] }
      })
      groups.push({ id: name.toLowerCase() + '-' + n, name: name + ' ' + n, model: s.gltf(), at, colliders })
    }
  }
  let tries = 0
  const free = (x, z, room) => toRoad(x, z).d > room && Math.abs(x) < side / 2 - 20 && Math.abs(z) < side / 2 - 20
  for (let n = 0; n < 62 && tries < 9000; tries++) {
    // Rocks lie below walls, and near the roads where one sees them.
    const x = (r() - 0.5) * side, z = (r() - 0.5) * side, d = toRoad(x, z).d, near = Math.min(...buttes.map(([a, b, c]) => Math.hypot(x - a, z - b) - c))
    if (!free(x, z, 7.5) || d > 38 || (near > 34 && r() > 0.12) || land(x, z, toRoad(x, z, 1).d)[1] > 0.75) continue
    n++
    const size = 0.7 + r() ** 2.2 * 3.1
    things.Rocks.push({ model: 'rock' + (1 + (n % 3)), x, z, turn: r() * 360, size })
  }
  tries = 0
  for (let n = 0; n < 46 && tries < 9000; tries++) {
    const x = (r() - 0.5) * side, z = (r() - 0.5) * side, d = toRoad(x, z).d
    if (!free(x, z, 8) || d > 55 || x + 0.4 * z > 120 || land(x, z, toRoad(x, z, 1).d)[1] > 0.35) continue
    n++
    things.Cacti.push({ model: 'cactus' + (1 + (n % 3)), x, z, turn: r() * 360, size: 0.75 + r() * 0.5 })
  }
  gather()
  const plain = { size: 512, resolution: 64, heights: [] }
  for (let j = 0; j <= 64; j++) for (let i = 0; i <= 64; i++) {
    const x = (i / 64 - 0.5) * 512 * 14, z = (j / 64 - 0.5) * 512 * 14, d = Math.max(Math.abs(x), Math.abs(z))
    plain.heights.push(d < side / 2 - 60 ? -30 : Math.round((-0.6 - 9 * smooth(1500, 3200, d)) * 100) / 100)
  }
  const w = ways[0], i = 4, turn = (Math.atan2(-(w.x[i + 1] - w.x[i]), -(w.z[i + 1] - w.z[i])) * 180) / Math.PI
  return { tiles: ground.list, plain, grain: grain(), mesas: mesas(), models, props, groups, start: [w.x[i], w.y[i] + 0.02, w.z[i], turn], sounds: soundBank() }
}
