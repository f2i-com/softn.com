import { createProject, createShader, makeNode } from '@softn/game'
import { inserts } from '../src/inserts.js'
import { bumpers, drops, flap, flippers, gate, plunger, radius, stands } from '../src/table.js'
import { ball, glass, hall, wood } from '../src/wood.js'
import { back, roof } from './parts.mjs'

/** The scene as it opens in Game Studio, from what `assets()` has made and the script. */
export function author(made, code = '') {
  const project = createProject('Motor Works'), deg = 180 / Math.PI
  Object.assign(project, {
    renderer: 'webgl2',
    description: 'A pinball machine: build a car part by part, then drive it.',
    background: '#07080f',
    sun: 1.5, sunColor: '#ffe6c8', sunDirection: { elevation: 62, azimuth: -28 },
    fill: 0.25,
    environment: { preset: 'studio', intensity: 0.7, rotation: 40, background: false },
    shadows: { distance: 32 },
    bloom: 0.42,
    occlusion: 0.75,
    lens: { edges: 'temporal', toneMapping: 'aces', exposure: 0.1, contrast: 1.04, saturation: 1.06, sharpen: 0.25, vignette: 0.3, grain: 0.03, contactShadows: 0.5, contactDistance: 0.18, occlusionRadius: 0.35, reflections: 0.5, reflectionHeight: 0, reflectionDistance: 4 },
    camera: { position: [0, 11.6, 9.6], target: [0, 0, 0.1], fov: 42 },
    radius: 500,
    sounds: made.sounds,
    speed: 0,
    lights: [
      ...bumpers.map(({ x, z }, i) => ({ id: 'bumper-' + i, name: 'Bumper lamp ' + (i + 1), type: 'point', position: [x, 0.95, z], target: [x, 0, z], color: ['#ff5a5a', '#ffb84a', '#4affcf'][i], intensity: 1.2, range: 3 })),
      ...[-1.55, 1.15].map((x, i) => ({ id: 'low-' + i, name: 'Lamp at the slingshot ' + (i + 1), type: 'point', position: [x, 1.7, 2.6], target: [x, 0, 2.6], color: '#ffd9a0', intensity: 2.6, range: 4.5 })),
      { id: 'garage', name: 'Lamp in the garage', type: 'point', position: [-0.18, 0.4, -1.05], target: [-0.18, 0, -1.05], color: '#ff8a5a', intensity: 0.7, range: 1.8 },
      { id: 'back', name: 'Light of the picture', type: 'point', position: [0, 3.2, -4.2], target: [0, 0, -3], color: '#ff9a7a', intensity: 9, range: 9 },
    ],
  })
  const add = (kind, id, more) => project.nodes.push(makeNode(kind, id, more)), program = (p, uniforms, texture, maps, lights = true) => ({ ...createShader('Program'), speed: 1, strength: 1, program: { ...p, uniforms, sceneLights: lights, ...(texture && { texture }), ...(maps && { maps }) } })
  const model = (id, from, name, group, position = [0, 0, 0], more) => add('gltf', id, { name, group, model: made.models[from], color: '#ffffff', position, ...more })
  // Each lamp has one point of this picture. In the editor all of them are lit a little.
  const lamps = { width: 32, height: 1, linear: true, rgba: btoa(String.fromCharCode(...Array.from({ length: 128 }, (_, i) => (i % 4 === 3 ? 255 : i < inserts.length * 4 ? [150, 130, 96][i % 4] : 0)))) }
  made.tiles.forEach(({ x, z, art, lamps: map }, i) => add('box', 'wood-' + i, {
    name: 'Playfield ' + (i + 1), group: 'Table', color: '#22366a', position: [x, -0.05, z], scale: [2.5, 0.1, 2.65], shader: program(wood, { spot: [x - 1.25, z - 1.325, 2.5, 2.65], gloss: 1 }, art, [map, lamps]),
  }))
  model('table', 'table', 'Rails, posts and cabinet', 'Table')
  model('ramps', 'ramps', 'Ramps', 'Table')
  model('garage', 'garage', 'Garage', 'Table')
  model('sign', 'sign', 'Garage sign', 'Table', [-0.18, 0.53, -1.13], { rotation: [-24, 0, 0] })
  model('backbox', 'backbox', 'Box behind the table', 'Table')
  add('box', 'picture', { name: 'Lit picture', group: 'Table', color: '#c2405a', position: [0, back.picture.y, back.z + 0.18], scale: [back.picture.wide, back.picture.high, 0.04], shader: program(glass, { power: 1.15, flash: 0 }, made.picture) })
  bumpers.forEach(({ x, z }, i) => {
    model('bumper-' + i, 'bumper-' + i, 'Bumper ' + (i + 1), 'Bumpers', [x, 0, z])
    model('ring-' + i, 'ring', 'Ring of bumper ' + (i + 1), 'Bumpers', [x, 0.36, z], { rotation: [0, i * 40, 0] })
    add('mesh', 'cap-' + i, { name: 'Cap of bumper ' + (i + 1), group: 'Bumpers', color: ['#e5344a', '#f7a823', '#27c5a4'][i], position: [x, 0.485, z], mesh: made.cap, smooth: 50, roughness: 0.22, coat: 1, glow: 0.5 })
  })
  flippers.forEach(({ side, x, z, rest }, i) => model('flipper-' + i, 'flipper', side < 0 ? 'Left flipper' : 'Right flipper', 'Moving parts', [x, 0.02, z], { rotation: [0, side < 0 ? -rest * deg : 180 + rest * deg, 0] }))
  drops.forEach((t, i) => model('drop-' + i, 'drop', 'Drop target ' + (i + 1), 'Moving parts', [t.x, 0, t.z], { rotation: [0, 90 - Math.atan2(t.along[0], t.along[1]) * -deg - 0, 0] }))
  stands.forEach((t, i) => model('stand-' + i, 'stand', 'Target ' + 'OIL'[i], 'Moving parts', [t.x, 0, t.z], { rotation: [0, -90, 0] }))
  model('spinner', 'spinner', 'Spinner', 'Moving parts', [-2.26, 0.36, -1.3])
  model('rod', 'rod', 'Plunger', 'Moving parts', [plunger.x, 0.14, plunger.z])
  model('spring', 'spring', 'Spring of the plunger', 'Moving parts', [plunger.x, 0.14, plunger.z + 0.13], { scale: [1, 1, 0.6] })
  model('gate', 'gate', 'Gate over the lanes', 'Moving parts', [gate.a[0], 0.4, gate.a[1]], { rotation: [0, -Math.atan2(gate.b[1] - gate.a[1], gate.b[0] - gate.a[0]) * deg, 0] })
  model('flap', 'flap', 'Flap of the plunger lane', 'Moving parts', [flap.a[0], 0.4, flap.a[1]], { rotation: [0, -Math.atan2(flap.b[1] - flap.a[1], flap.b[0] - flap.a[0]) * deg, 0], scale: [0.85, 1, 1] })
  for (const [id, name] of [['frame', 'Chassis'], ['engine', 'Engine'], ['wheels', 'Wheels'], ['gearbox', 'Gearbox'], ['exhaust', 'Exhaust'], ['body', 'Body']]) model('car-' + id, id, name, 'Car', [roof.x, roof.y, roof.z], { scale: [0.19, 0.19, 0.19], rotation: [0, 205, 0] })
  for (let i = 0; i < 5; i++) add('sphere', 'ball-' + i, { name: 'Ball ' + (i + 1), group: 'Balls', color: '#c9d2dc', position: i ? [2.325, radius, 4.4 - i * 0.28] : [plunger.x, radius, plunger.z - radius], scale: [radius * 2, radius * 2, radius * 2], roughness: 0.05, metalness: 1, shader: program(ball, {}, made.whole) })
  add('box', 'floor', { name: 'Floor of the hall', group: 'Hall', color: '#171a26', position: [0, -8.2, -2], scale: [70, 0.2, 60], shader: program(hall, {}) })
  if (code) Object.assign(project, { code, language: 'js' })
  return project
}
