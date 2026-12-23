import { createProject, createShader, makeNode } from '@softn/game'
import { boards } from '../src/boards.js'
import { dress } from '../src/dress.js'
import { makeGround, tray, water as level } from '../src/ground.js'
import { looks, marbles } from '../src/looks.js'
import { makeThings } from '../src/things.js'
import { glass, ground, shelf, water, wood } from './shaders.mjs'

const names = {
  fence: 'Bamboo fence', post: 'Bamboo post', log: 'Fallen trunk', plank: 'Board', pile: 'Piles', bridge: 'Red bridge', slab: 'Bridge of stone', raft: 'Raft', pad: 'Leaf of the lotus', lotus: 'Lotus flower', turnstile: 'Turnstile', pipe: 'Tipping bamboo', stand: 'Stand of the bamboo', drum: 'Drum',
  flame: 'Light in a lantern', goal: 'Goal', moon: 'Ring of a hollow', blossom: 'Blossom', cherry: 'Cherry tree', maple: 'Maple', pine: 'Pine', snowpine: 'Pine with snow', willow: 'Willow', cane: 'Bamboo', grass: 'Grass', dry: 'Dry grass', reed: 'Reed', fern: 'Fern', petal: 'Petal', leaf: 'Maple leaf', pebbles: 'Pebbles',
  bowl: 'Tea bowl', whisk: 'Tea whisk', dish: 'Dish for marbles', andon: 'Paper lamp', shade: 'Leaves that throw shadows',
}
/** Where the things beside the tray stand: [x, z, turn, size]. */
export const beside = { bowl: [-13.6, -4.4, 0.4, 1.15], whisk: [-13.2, 0.9, 1.1, 1], dish: [13.8, 3.6, 0, 1.15], andon: [-14.6, -9.6, 0.3, 1.2] }
export const floor = -3.3
/** The scene as it opens in Game Studio, from what `assets()` has made and the script. */
export function author(made, code = '') {
  const project = createProject('Tilt Garden'), look = looks[0], deg = 180 / Math.PI, [board] = boards
  Object.assign(project, {
    renderer: 'webgl2',
    description: 'A marble game on eight small gardens. Lean the tray and roll through a year.',
    sun: look.sun, sunColor: look.sunColor, sunDirection: look.sunDirection, background: look.background, fill: look.fill, environment: look.environment,
    shadows: { distance: 34 },
    bloom: 0.22,
    occlusion: 0.85,
    lens: { edges: 'temporal', toneMapping: 'aces', contrast: 1.04, sharpen: 0.25, vignette: 0.28, grain: 0.03, contactShadows: 0.55, contactDistance: 0.3, occlusionRadius: 0.55, aperture: 7, focusDistance: 25, focusRange: 1.6, ...look.lens },
    camera: { position: [0, 20.4, 15.2], target: [0, 0, 0.4], fov: 28 },
    radius: 500,
    speed: 0,
    sounds: made.sounds,
    lights: Array.from({ length: 4 }, (_, i) => ({ id: 'light-' + i, name: 'Light of a lantern ' + (i + 1), type: 'point', position: [0, 0.8, 0], target: [0, 0, 0], color: '#ffb45e', intensity: 0, range: 7 })).concat({ id: 'light-4', name: 'Light of the paper lamp', type: 'point', position: [-14, 3, -8.6], target: [0, 0, 0], color: '#ff9f4e', intensity: 0, range: 34 }),
  })
  const add = (kind, id, more) => project.nodes.push(makeNode(kind, id, more)), used = new Set()
  const program = ({ vertex, fragment, uniforms }, values, texture, maps, more) => ({ ...createShader('Program'), speed: 1, strength: 1, program: { vertex, fragment, uniforms: { ...uniforms, ...values }, sceneLights: true, ...(texture && { texture }), ...(maps && { maps }), ...more } })
  const [first, second] = made.maps[0], soil = { mossLow: look.moss[0], mossHigh: look.moss[1] }, land = makeGround(board)
  for (let i = 0; i < 6; i++) {
    const x = (i % 3) * 6 - 6, z = i < 3 ? -3 : 3
    add('terrain', 'ground-' + i, { name: 'Ground ' + (i + 1), group: 'Garden', color: '#6d8a34', position: [x, 0, z], terrain: { size: 6, resolution: 64, heights: Array.from({ length: 65 * 65 }, (_, k) => Math.round(land.plan(x - 3 + ((k % 65) / 64) * 6, z - 3 + (Math.floor(k / 65) / 64) * 6) * 1000) / 1000) }, shader: program(ground, soil, first, [second, made.grain]) })
  }
  add('box', 'water', { name: 'Water', group: 'Garden', color: '#2c5a50', position: [0, level - 0.01, 0], scale: [18, 0.02, 11.7], shader: program(water, { murk: look.murk }, first, [second, made.grain], { transparent: true, depthWrite: true }) })
  for (let i = 0; i < 4; i++) add('box', 'maps-' + i, { name: 'Shapes of boards ' + (i * 2 + 1) + ' and ' + (i * 2 + 2), group: 'Shapes', color: '#ffffff', position: [0, -20, 0], hidden: true, shader: { ...program(shelf, {}, made.maps[i * 2][0], [made.maps[i * 2][1], ...made.maps[i * 2 + 1]]) } })
  // The tray is one trough with a frame around it.
  const { x, z, rim, wide } = tray, frame = (id, name, position, size, along, seed) => add('box', id, { name, group: 'Tray', color: '#8a5a36', position, scale: size, shader: program(wood, { size, along, seed, dark: '#3a2012', light: '#a8703f', gloss: 0.62, round: 0.09 }, made.grain) })
  frame('rim-0', 'Frame, far side', [0, rim / 2 - 0.6, -z - wide / 2], [x * 2 + wide * 2, rim + 1.2, wide], 0, 1)
  frame('rim-1', 'Frame, near side', [0, rim / 2 - 0.6, z + wide / 2], [x * 2 + wide * 2, rim + 1.2, wide], 0, 2)
  frame('rim-2', 'Frame, left', [-x - wide / 2, rim / 2 - 0.595, 0], [wide, rim + 1.19, z * 2 - 0.004], 1, 3)
  frame('rim-3', 'Frame, right', [x + wide / 2, rim / 2 - 0.595, 0], [wide, rim + 1.19, z * 2 - 0.004], 1, 4)
  frame('trough', 'Bottom of the tray', [0, -1.55, 0], [x * 2 + 0.4, 0.72, z * 2 + 0.4], 0, 5)
  add('box', 'veranda', { name: 'Veranda', group: 'Room', color: '#5a3e2a', position: [0, floor - 0.5, 0], scale: [100, 1, 90], shader: program(wood, { size: [100, 1, 90], wide: 4.6, seed: 9, dark: '#23150d', light: '#7a5133', gloss: 0.55, round: 0.01 }, made.grain) })
  const model = (id, from, name, group, position, more) => add('gltf', id, { name, group, model: made.models[from], color: '#ffffff', position, ...more })
  for (const id in beside) {
    const [a, b, turn, size] = beside[id]
    model(id, id, names[id], 'Room', [a, floor + (id === 'whisk' ? 0.44 : 0), b], { rotation: [0, turn * deg, 0], scale: [size, size, size], attach: 'veranda', ...(id === 'andon' && { hidden: true }) })
  }
  model('shade', 'shade', names.shade, 'Room', [-9, 15, 5], { hidden: false })
  // The first board as it stands. The script plants every board from the same models, one of each is enough for it.
  const list = dress(board, land, makeThings(board, land))
  for (const [id, { x: a, y, z: b, turn = 0, size = 1 }] of list) if (!used.has(id)) {
    used.add(id)
    model(id, id, names[id] ?? id, 'Plants and stones', [a, y, b], { rotation: [0, turn * deg, 0], scale: Array.isArray(size) ? size : [size, size, size] })
  }
  let k = 0
  for (const id in made.models) if (!used.has(id) && !beside[id] && id !== 'shade') model(id, id, names[id] ?? id, 'For other boards', [(k % 8) * 3 - 10, -12, Math.floor(k++ / 8) * 3 - 4], { hidden: true })
  const [a, b] = board.start, tone = marbles[0]
  for (let i = 0; i < 3; i++) add('sphere', 'marble-' + i, { name: 'Marble ' + (i + 1), group: 'Marbles', color: '#dfeaf5', position: i ? [12.9 + i, floor + 0.8, 3.6] : [a, land.heightAt(a, b) + 0.3, b], scale: [0.6, 0.6, 0.6], roughness: 0.05, shader: program(glass, { inner: tone.inner, outer: tone.outer, style: tone.style, under: look.moss[1], beside: '#8d877a' }, made.grain) })
  if (code) Object.assign(project, { code, language: 'js' })
  return project
}
