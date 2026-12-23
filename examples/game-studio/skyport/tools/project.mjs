import { createProject, createShader, makeNode } from '@softn/game'
import { looks } from '../src/looks.js'
import { cloud, sea, stone } from './shaders.mjs'

const names = {
  'dock-0': 'Dock 1', 'dock-1': 'Dock 2', 'dock-old': 'Old dock', railing: 'Railing', mast: 'Mast under a dock', crate: 'Crate', 'container-0': 'Red container', 'container-1': 'Blue container', 'container-2': 'Yellow container', plates: 'Steel plates', ferry: 'Ferry', lift: 'Lift', track: 'Rail of a lift', load: 'Load of a crane', jib: 'Crane', wheel: 'Big wheel', seat: 'Seat of the wheel', float: 'Balloon', plank: 'Old boards', bracket: 'Bracket', post: 'Post of a cable', handle: 'Handle', fan: 'Fan', blades: 'Blades of a fan', lamp: 'Lamp', flame: 'Flame', coin: 'Token', sock: 'Windsock', umbrella: 'Umbrella', folded: 'Folded umbrella', pine: 'Pine', dart: 'Paper dart', ship: 'Airship', 'house-0': 'House 1', 'house-1': 'House 2', 'house-2': 'House 3', 'cargo-0': 'Barrels', 'cargo-1': 'Sacks of mail', 'wing-l': 'Wing of a gull, left', 'wing-r': 'Gull with its right wing', screw: 'Propeller', 'rock-7': 'Narrow rock', 'rock-12': 'Rock', 'rock-22': 'Wide rock', peak: 'Mountain', courier: 'Courier',
}
/** Where a model stands in the scene as it opens in Game Studio: a small part of the first stage. */
const shown = {
  'rock-22': [-3, 0, 0], 'dock-0': [13.5, 0.6, 0], 'dock-1': [15.5, 0.6, 0], railing: [14.5, 0.6, -1.5], mast: [14.5, 0.29, 0], crate: [4.65, 1, 0], courier: [1, 0, 0], ferry: [21, 1.4, 0], 'house-0': [-4, 0, -5.4], 'house-1': [2, 0, -6], pine: [-0.6, 0, -4.4], lamp: [7, 0, -0.95], flame: [7, 0, -0.95], coin: [9.6, 2.6, 0], 'rock-12': [22, 5, -46], 'rock-7': [-20, 2, -38], 'house-2': [21, 5, -51], peak: [40, -30, -620], ship: [34, 3, -24], 'cargo-1': [16, 0.6, -1],
}
/** The scene as it opens in Game Studio, from what `assets()` has made and the script. */
export function author(made, code = '') {
  const project = createProject('Skyport'), look = looks[0]
  Object.assign(project, {
    renderer: 'webgl2',
    description: 'A harbour above the clouds. Carry the last mail to its airship before it casts off.',
    sun: look.sun, sunColor: look.sunColor, sunDirection: look.sunDirection, background: look.fog.color, fog: look.fog, fill: look.fill ?? 0.35, environment: look.environment,
    shadows: { distance: 62 },
    bloom: 0.32,
    occlusion: 0.75,
    lens: { edges: 'temporal', toneMapping: 'aces', contrast: 1.04, sharpen: 0.25, vignette: 0.22, grain: 0.02, contactShadows: 0.5, contactDistance: 0.4, ...look.lens },
    camera: { position: [4, 4.4, 19], target: [6, 2.2, 0], fov: 32 },
    radius: 500,
    speed: 0,
    sounds: made.sounds,
  })
  const add = (kind, id, more) => project.nodes.push(makeNode(kind, id, more))
  const program = ({ vertex, fragment, uniforms }, texture) => ({ ...createShader('Program'), speed: 1, strength: 1, program: { vertex, fragment, uniforms: { ...uniforms }, sceneLights: true, texture } })
  // The script gives these three surfaces to rocks, to the sea of clouds and to the clouds above it.
  add('box', 'stone', { name: 'Stone', group: 'Surfaces', color: '#8a8278', position: [9, -4, -14], scale: [4, 6, 4], shader: program(stone, made.grain) })
  add('box', 'sea', { name: 'Sea of clouds', group: 'Surfaces', color: '#e6edf5', position: [0, -19, -60], scale: [100, 0.1, 100], shader: program(sea, made.grain) })
  add('box', 'cloud', { name: 'Cloud', group: 'Surfaces', color: '#ffffff', position: [-14, 12, -90], scale: [50, 33, 0.1], shader: program(cloud, made.clouds) })
  let k = 0
  for (const id in made.models) {
    const at = shown[id], size = id === 'peak' ? 100 : 1
    add('gltf', id, { name: names[id] ?? id, group: id === 'courier' ? 'Courier' : at ? 'Harbour' : 'For the stages', model: made.models[id], color: '#ffffff', position: at ?? [(k % 9) * 6 - 24, -60, -Math.floor(k++ / 9) * 8], scale: [size, size, size], ...(at ? {} : { hidden: true }) })
  }
  if (code) Object.assign(project, { code, language: 'js' })
  return project
}
