import { createProject, createShader, makeNode } from '@softn/game'
import { oceanFragment, oceanUniforms, oceanVertex } from '../src/ocean.js'

/** The scene as it opens in Game Studio, from what `assets()` has made and the script. */
export function author(made, code = '') {
  const project = createProject('Offshore')
  Object.assign(project, {
    renderer: 'webgl2',
    description: 'Paddle in, stand up and surf a heat of three waves.',
    sounds: made.sounds,
    controls: { stick: true },
    background: '#c3d3dc',
    sun: 5,
    fill: 0.4,
    sunColor: '#fff0d8',
    sunDirection: { elevation: 24, azimuth: 152 },
    shadows: { distance: 40 },
    environment: {
      preset: 'sky', intensity: 0.95, rotation: 0, background: true,
      sky: { style: 'clouds', zenith: '#3f6fa3', horizon: '#c6d6dc', cover: 0.38, drift: 0.5 },
    },
    fog: { color: '#bfd0d9', density: 0.0011 },
    bloom: 0.3,
    occlusion: 0.5,
    lens: { edges: 'temporal', toneMapping: 'aces', exposure: -0.1, contrast: 1.03, saturation: 1, sharpen: 0.25, vignette: 0.2, grain: 0.04, motionBlur: 0, contactShadows: 0.35, contactDistance: 0.3, occlusionRadius: 0.28 },
    camera: { position: [-9, 2.2, 10], target: [6, 1.6, 0], fov: 50 },
    radius: 500,
    speed: 0,
  })
  const terrain = { size: 2, resolution: 64, heights: Array.from({ length: 65 * 65 }, () => 0) }
  project.nodes.push(
    makeNode('terrain', 'ocean', {
      name: 'Ocean', color: '#0a2b31', scale: [100, 1, 100], terrain,
      shader: {
        ...createShader('Program'), accent: '#48b096', speed: 1, strength: 1,
        program: {
          vertex: oceanVertex, fragment: oceanFragment, uniforms: { ...oceanUniforms }, sceneLights: true,
          texture: made.wave, maps: made.maps,
        },
      },
    })
  )
  project.nodes.push(
    makeNode('gltf', 'board', { name: 'Surfboard', model: made.board, position: [0, 1.4, 1.5], rotation: [0, 90, 0], color: '#ffffff' }),
    makeNode('gltf', 'surfer', { name: 'Surfer', model: made.surfer, position: [0, 1.4, 1.5], rotation: [0, 90, 0], color: '#ffffff' })
  )
  project.nodes.push(
    makeNode('gltf', 'headland', { name: 'Headland', model: made.headland, position: [930, -3, 520], color: '#ffffff' }),
    makeNode('gltf', 'island', { name: 'Island', model: made.island, position: [-760, -3, -560], color: '#ffffff' })
  )
  if (code) Object.assign(project, { code, language: 'js' })
  return project
}
