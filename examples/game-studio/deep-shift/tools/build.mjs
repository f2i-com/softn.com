import { previewNodes } from './preview.mjs'
import { shiftBackend } from '../backend/build.mjs'
import { soundBank } from './sounds.mjs'
import { createProject, makeNode, validateProject } from '@softn/game'
import { createServer } from 'vite'
import { build } from 'esbuild'
import { unzipSync } from 'fflate'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { art } from './art.mjs'
const root = fileURLToPath(new URL('../', import.meta.url))
process.chdir(root)
mkdirSync('dist', { recursive: true })
const source = 'DeepShift.game.json'
function author() {
  const p = Object.assign(createProject('Deep Shift'), art(), {
    agent: true,
    sounds: soundBank(),
    camera: { position: [18, 36, 30], target: [0, 0, 0], orthoHeight: 19 },
    sharePrimitives: true,
    radius: 80,
  })
  p.nodes.push(
    makeNode('box', 'basalt', {
      name: 'Terrain / Basalt',
      position: [15, -1, -1],
      scale: [64, 1.9, 48],
      color: '#18222d',
    })
  )
  p.nodes.push(...previewNodes())
  return p
}
const p = process.argv.includes('--author') ? author() : JSON.parse(readFileSync(source))
const js = await build({
  entryPoints: ['src/game.js'],
  bundle: true,
  format: 'esm',
  target: 'es2020',
  external: ['three'],
  write: false,
  legalComments: 'none',
  minify: true,
})
p.backend = shiftBackend()
p.code = js.outputFiles[0].text
p.language = 'js'
console.log('Studio nodes', p.nodes.length, 'hook chars', p.code.length)
const project = validateProject(p)
let server, bytes
try {
  process.chdir('../../../apps/softn-game')
  server = await createServer({
    cacheDir: root + 'dist/vite',
    server: { middlewareMode: true, watch: null, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: 'custom',
  })
  const { bundleGame, inspectLevel } = await server.ssrLoadModule('/src/bundle.ts')
  bytes = bundleGame(project)
  if (inspectLevel(bytes) !== p.name) throw Error('Archive name')
} finally {
  await server?.close()
  process.chdir(root)
}
const files = unzipSync(bytes)
const manifest = JSON.parse(new TextDecoder().decode(files['manifest.json']))
if (p.agent && (manifest.agent?.mode !== 'headless' || manifest.agent?.backend !== 'temporary'))
  throw Error('Missing isolated simulation declaration')
for (const name of ['manifest.json', 'game.js', 'sdk.js', 'scene.json', 'main.js'])
  if (!files[name]?.length) throw Error(name)
if (new TextDecoder().decode(files['game.js']) !== p.code) throw Error('Missing hooks')
const packed = JSON.parse(new TextDecoder().decode(files['scene.json']))
for (const n of packed.nodes)
  if (n.model && !files['models/' + (n.model.archiveId ?? n.id) + '.gltf']) throw Error(n.id)
writeFileSync(source, JSON.stringify(project, null, 2) + '\n')
writeFileSync('dist/DeepShift.softn', bytes)
console.log('DeepShift.softn', bytes.length, createHash('sha256').update(bytes).digest('hex'))
