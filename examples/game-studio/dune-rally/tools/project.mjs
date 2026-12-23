import { createProject, createShader, makeNode } from '@softn/game'
import { groundFragment, groundUniforms, groundVertex } from '../src/ground.js'
import { looks } from '../src/looks.js'
import { cells, side, tiles } from '../src/routes.js'
import { axle } from './car.mjs'

/** The scene as it opens in Game Studio, from what `assets()` has made and the script. */
export function author(made, code = '') {
  const project = createProject('Dune Rally'), { lens, sun, sunColor, sunDirection, background, fog, environment } = looks[0]
  Object.assign(project, {
    renderer: 'webgl2',
    description: 'A rally of three stages through one desert valley.',
    sounds: made.sounds,
    controls: { stick: true },
    sun,
    sunColor,
    sunDirection,
    background,
    fog,
    environment,
    fill: 0.3,
    shadows: { distance: 90 },
    bloom: 0.22,
    occlusion: 0.8,
    lens: { edges: 'temporal', toneMapping: 'aces', contrast: 1.03, sharpen: 0.2, vignette: 0.2, grain: 0.035, motionBlur: 0.45, contactShadows: 0.6, contactDistance: 0.4, occlusionRadius: 0.6, ...lens },
    camera: { position: [made.start[0] + 4.6, made.start[1] + 2.1, made.start[2] - 6.4], target: [made.start[0] - 0.4, made.start[1] + 0.8, made.start[2]], fov: 40 },
    radius: 500,
    speed: 0,
    physics: { gravity: 9.81, floor: null, tickRate: 60 },
  })
  const program = (map) => ({ ...createShader('Program'), speed: 1, strength: 1, program: { vertex: groundVertex, fragment: groundFragment, uniforms: { ...groundUniforms, mapped: map ? 1 : 0 }, sceneLights: true, ...(map && { texture: map }), maps: [made.grain] } })
  const span = side / tiles
  made.tiles.forEach((tile, i) => project.nodes.push(makeNode('terrain', 'ground-' + i, {
    name: 'Ground ' + (i + 1), group: 'Valley', color: '#cf9a68', position: [tile.x, 0, tile.z], terrain: { size: span, resolution: cells, heights: tile.heights }, shader: program(tile.map),
  })))
  project.nodes.push(
    makeNode('terrain', 'plain', { name: 'Desert plain', group: 'Valley', color: '#cf9a68', scale: [14, 1, 14], terrain: made.plain, shader: program() }),
    makeNode('gltf', 'mesas', { name: 'Mesas', group: 'Valley', model: made.mesas, color: '#ffffff' })
  )
  for (const [id, name, model, at, turn = 0, size = 1, tint = '#ffffff'] of made.props)
    project.nodes.push(makeNode('gltf', id, { name, group: 'Things', model: made.models[model], position: at, rotation: [0, turn, 0], scale: [size, size, size], color: tint }))
  // The script puts many of each of these beside the roads.
  for (const id of ['bush1', 'bush2', 'pebble', 'stake']) project.nodes.push(makeNode('gltf', id, { name: { bush1: 'Bush', bush2: 'Dry bush', pebble: 'Stone', stake: 'Stake' }[id], group: 'Beside the road', model: made.models[id], color: '#ffffff', position: [made.start[0], -20, made.start[2]] }))
  // One model holds eight rocks or plants, which is as many shapes as a body may have.
  for (const { id, name, model, at, colliders } of made.groups)
    project.nodes.push(makeNode('gltf', id, { name, group: 'Things', model, position: at, color: '#ffffff', body: { type: 'static', friction: 0.4, colliders } }))
  const [x, y, z, turn] = made.start, low = 0.42
  project.nodes.push(makeNode('gltf', 'car', {
    name: 'Rally car', group: 'Car', model: made.models.car, color: '#ffffff', position: [x, y, z], rotation: [0, turn, 0],
    body: {
      type: 'dynamic', mass: 1200, friction: 0.25, bounce: 0.1, linearDamping: 0.05, angularDamping: 0.6, layer: 2,
      colliders: [{ shape: 'box', size: [1.62, 0.4, 3.85], offset: [0, low, 0] }],
      vehicle: {
        wheels: [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b], i) => ({ mount: [a * axle.x, axle.y - low + 0.16, b * axle.z], radius: axle.r, travel: 0.3, steer: b < 0, drive: true, visual: 'wheel-' + i, grip: b < 0 ? 1 : 0.9 })),
        stiffness: 34000, damping: 3100, engineForce: 11500, brakeForce: 17000, maxSpeed: 46, grip: 1.15, steeringAngle: 31, steeringRate: 170,
      },
    },
  }))
  const c = Math.cos((turn * Math.PI) / 180), q = Math.sin((turn * Math.PI) / 180)
  for (let i = 0; i < 4; i++) {
    const a = (i % 2 ? 1 : -1) * axle.x, b = (i < 2 ? -1 : 1) * axle.z
    project.nodes.push(makeNode('gltf', 'wheel-' + i, { name: 'Wheel ' + (i + 1), group: 'Car', model: made.models.wheel, color: '#ffffff', position: [x + a * c + b * q, y + axle.y, z + b * c - a * q], rotation: [0, i % 2 ? 0 : 180, 0] }))
  }
  if (code) Object.assign(project, { code, language: 'js' })
  return project
}
