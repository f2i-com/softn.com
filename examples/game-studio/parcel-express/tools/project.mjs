import { createProject, createShader, makeNode } from '@softn/game'
import { readHall } from '../src/hall.js'
import { facing, furnish, roomOf } from '../src/layout.js'
import { shifts } from '../src/levels.js'
import { looks } from '../src/looks.js'
import { badge, belt, floor, parcel, plate, sign } from './shaders.mjs'

const names = {
  bed: 'Belt', bend: 'Belt round a corner', table: 'Frame of a sorter', wheel: 'Wheel of a sorter', guard: 'Rail', post: 'Post of a rail', chute: 'Chute', gate: 'Bar of a chute', tunnel: 'Tunnel', cage: 'Cage', robot: 'Robot', mast: 'Mast of a sign', reader: 'Camera that reads addresses',
  panel: 'Wall', door: 'Gate with a lorry', 'rack-0': 'Rack 1', 'rack-1': 'Rack 2', 'pallet-0': 'Pallet 1', 'pallet-1': 'Pallet 2', desk: 'Desk', pillar: 'Pillar', tree: 'Tree',
}
/** The scene as it opens in Game Studio, from what `assets()` has made and the script. */
export function author(made, code = '') {
  const project = createProject('Parcel Express'), look = looks[0], hall = readHall(shifts[0]), room = roomOf(hall), deg = 180 / Math.PI
  Object.assign(project, {
    renderer: 'webgl2',
    description: 'A night in a sorting centre. Turn the sorters and send every parcel to its lorry.',
    sun: look.sun, sunColor: look.sunColor, sunDirection: look.sunDirection, background: look.background, fill: look.fill, environment: look.environment,
    shadows: { distance: 70 },
    bloom: 0.3,
    occlusion: 0.9,
    lens: { edges: 'temporal', toneMapping: 'aces', contrast: 1.05, sharpen: 0.35, vignette: 0.3, grain: 0.03, contactShadows: 0.5, contactDistance: 0.35, occlusionRadius: 0.6, aperture: 2.5, focusDistance: 30, focusRange: 4, ...look.lens },
    camera: { position: [0, 24, 18], target: [0, 0, 0.6], fov: 28 },
    radius: 500,
    speed: 0,
    sounds: made.sounds,
  })
  const add = (kind, id, more) => project.nodes.push(makeNode(kind, id, more)), used = new Set()
  const program = ({ vertex, fragment, uniforms }, values) => ({ ...createShader('Program'), speed: 1, strength: 1, program: { vertex, fragment, uniforms: { ...uniforms, ...values }, sceneLights: true, texture: made.grain } })
  const docks = Object.fromEntries(hall.docks.map((o, i) => ['dock' + i, [...o.cage, o.dir, o.n]]))
  add('box', 'floor', { name: 'Floor', group: 'Hall', color: '#59605f', position: [0, -0.5, 0], scale: [90, 1, 70], shader: program(floor, { ...docks, room: [room.west, room.east, room.north, room.south] }) })
  const model = (id, position, more) => add('gltf', id, { name: names[id], group: 'Hall', model: made.models[id], color: '#ffffff', position, ...more })
  // The first hall as it stands. The script builds every hall from the same models, one of each is enough for it.
  for (const [id, { x, y, z, turn = 0, size = 1 }] of furnish(hall)) if (!used.has(id)) {
    used.add(id)
    model(id, [x, y, z], { rotation: [0, turn * deg, 0], scale: Array.isArray(size) ? size : [size, size, size] })
  }
  const [dock] = hall.docks, [at] = hall.sorters
  for (const [id, y] of [['cage', 0], ['robot', 0]]) {
    used.add(id)
    model(id, [dock.cage[0], y, dock.cage[1]], { rotation: [0, facing(dock.dir) * deg, 0] })
  }
  let k = 0
  for (const id in made.models) if (!used.has(id)) model(id, [(k % 8) * 3 - 10, -12, Math.floor(k++ / 8) * 3 - 4], { group: 'For other halls', hidden: true })
  // One of each surface that the script draws many of.
  add('box', 'belt', { name: 'Rubber of the belts', group: 'Surfaces', color: '#23272b', position: [at.x - 4, 0.98, at.z], scale: [6, 0.04, 1.3], shader: program(belt) })
  add('box', 'plate', { name: 'Top of a sorter', group: 'Surfaces', color: '#4c565c', position: [at.x, 0.9, at.z], scale: [1.98, 0.1, 1.98], shader: program(plate) })
  add('box', 'sign', { name: 'Sign of a route', group: 'Surfaces', color: '#1c5fbf', position: [dock.sign[0], 2.36, dock.sign[1]], rotation: [-28, 0, 0], scale: [1.5, 0.78, 0.1], shader: program(sign) })
  add('box', 'parcel', { name: 'Parcel', group: 'Surfaces', color: '#b98d5c', position: [at.x - 4, 1.16, at.z], scale: [0.84, 0.3, 0.62], shader: program(parcel) })
  add('box', 'badge', { name: 'Shape of a route, for small screens', group: 'Surfaces', color: '#1c5fbf', position: [0, -12, 6], scale: [0.8, 0.8, 0.02], hidden: true, shader: program(badge) })
  if (code) Object.assign(project, { code, language: 'js' })
  return project
}
