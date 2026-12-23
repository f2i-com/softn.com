import { createProject, createShader, makeNode } from '@softn/game'
import { box, crane, lane, quay } from '../src/harbour.js'
import { floods, looks } from '../src/looks.js'
import { paintFragment, paintUniforms, paintVertex } from '../src/paint.js'
import { quayFragment, quayUniforms, quayVertex } from '../src/quay.js'
import { seaFragment, seaUniforms, seaVertex } from '../src/sea.js'
import { bodies } from './bodies.mjs'

/** Stacks that nobody moves: on the ship before and behind the hatches, and on the yard. */
const stacks = [
  ['fore', 'Stack at the bow', [16.9, 4.49, -11.1], [12.8, 5.18, 13], [2, 2, 5]], ['aft', 'Stack at the bridge', [-13.1, 4.49, -11.1], [6.4, 5.18, 13], [1, 2, 5]],
  ['yard-0', 'Yard', [-31, 3.885, 25], [25.6, 7.77, 7.8], [4, 3, 3]], ['yard-1', 'Yard', [33, 5.18, 26], [32, 10.36, 7.8], [5, 4, 3]], ['yard-2', 'Yard', [-28, 5.18, 40], [38.4, 10.36, 10.4], [6, 4, 4]], ['yard-3', 'Yard', [44, 3.885, 42], [25.6, 7.77, 10.4], [4, 3, 4]],
]
/** The scene as it opens in Game Studio, from what `assets()` has made and the script. */
export function author(made, code = '') {
  const project = createProject('Cargo Drop'), { lens, sun, sunColor, sunDirection, background, fog, environment } = looks[0]
  Object.assign(project, {
    renderer: 'webgl2',
    description: 'Load a ship with the crane of the harbour, before the tide turns.',
    controls: { stick: true },
    sun, sunColor, sunDirection, background, fog, environment,
    fill: 0.2,
    shadows: { distance: 70 },
    bloom: 0.25,
    occlusion: 0.8,
    physics: { gravity: 9.81, floor: null, solverIterations: 12, tickRate: 120 },
    lens: { edges: 'temporal', toneMapping: 'aces', contrast: 1.03, sharpen: 0.2, vignette: 0.18, grain: 0.03, motionBlur: 0.25, contactShadows: 0.5, contactDistance: 0.5, occlusionRadius: 1.1, ...lens },
    camera: { position: [6, 11.5, 20], target: [0, 2.2, -9], fov: 44 },
    lights: floods.map(({ id, name, at, to, angle, shadow }) => ({ id, name, type: 'spot', color: '#ffe2b4', intensity: 0, position: at, target: to, range: 70, angle, penumbra: 0.6, ...(shadow && { shadow: true }) })),
    radius: 500,
    sounds: made.sounds,
    speed: 0,
  })
  const program = (vertex, fragment, uniforms, texture, maps) => ({ ...createShader('Program'), speed: 1, strength: 1, program: { vertex, fragment, uniforms, sceneLights: true, ...(texture && { texture }), maps } })
  const paint = (more, textured) => program(paintVertex, paintFragment, { ...paintUniforms, ...more, named: textured ? 1 : 0 }, textured && made.names, textured ? [made.grain] : [])
  const model = (id, name, group, position = [0, 0, 0], more) => project.nodes.push(makeNode('gltf', id, { name, group, model: made.models[id], color: '#ffffff', position, ...more }))
  project.nodes.push(makeNode('box', 'sea', { name: 'Water', group: 'Harbour', color: '#17414a', position: [0, quay.water - 0.1, -30], scale: [100, 0.2, 100], shader: program(seaVertex, seaFragment, { ...seaUniforms }, undefined, [made.grain]) }))
  for (const node of bodies()) {
    const kind = node.id.split('-')[0]
    if (made.models[node.id]) Object.assign(node, { kind: 'gltf', color: '#ffffff', model: made.models[node.id] })
    else if (node.id === 'quay') node.shader = program(quayVertex, quayFragment, { ...quayUniforms }, undefined, [made.grain])
    else if (kind === 'cargo' || kind === 'set') {
      const i = +node.id.split('-')[1]
      node.shader = paint({ brand: (i * 3) % 8, code: i % 8 })
      // They lie in rows on the yard until the script calls them.
      if (kind === 'set') node.position = [-9.9 + (i % 4) * 6.6, box[1] * (0.5 + Math.floor(i / 4) % 3), 27 + Math.floor(i / 12) * 2.7]
    }
    project.nodes.push(node)
  }
  for (const [id, name, position, size, cells] of stacks) project.nodes.push(makeNode('box', id, { name, group: id.startsWith('yard') ? 'Harbour' : 'Ship', position, scale: size, shader: paint({ size, cells }, id === 'fore' || id === 'aft'), ...(id === 'fore' || id === 'aft' ? { body: { type: 'kinematic', friction: 0.55 } } : {}) }))
  for (const i of [0, 1, 2]) model('name-' + i, 'Name of ship ' + (i + 1), 'Ship', [0, 0, 0], i ? { hidden: true } : undefined)
  model('crane', 'Crane', 'Crane')
  model('trolley', 'Trolley', 'Crane', [0, crane.boom, 0])
  model('spreader', 'Spreader', 'Crane', [0, 9, 0])
  for (let i = 0; i < 4; i++) project.nodes.push(makeNode('cylinder', 'rope-' + i, { name: 'Rope ' + (i + 1), group: 'Crane', color: '#3a3d3f', roughness: 0.5, metalness: 0.6, position: [i % 2 ? 1.5 : -1.5, 16.6, i > 1 ? 0.75 : -0.75], scale: [0.05, 12.8, 0.05] }))
  model('wheel', 'Wheel of a truck', 'Trucks', [lane.from, 0.52, lane.z])
  model('furniture', 'Bollards, fenders and lamps', 'Harbour')
  model('moorings', 'Ropes of the ship', 'Ship')
  model('shed', 'Shed', 'Harbour', [0, 0, 68])
  model('shore', 'Far shore', 'Harbour')
  model('tank', 'Tank container', 'Cargo', [16.5, box[1] / 2, 27])
  model('gull', 'Gull', 'Harbour', [-3, 14, -14])
  for (const i of [0, 1]) model('wing-' + i, 'Wing', 'Harbour', [-3, 14, -14])
  if (code) Object.assign(project, { code, language: 'js' })
  return project
}
