// npm run games:offshore : bundles src/ into Offshore.js, the script that Game Studio opens, and
// packs dist/Offshore.softn, the game to play.
import { validateProject } from '@softn/game'
import { unzipSync } from 'fflate'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { assets } from './assets.mjs'
import { author } from './project.mjs'
import { bundled } from './script.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const code = await bundled()
const project = author(assets(), code)
validateProject(project)
mkdirSync(root + 'dist', { recursive: true })
process.chdir(root + '../../../apps/softn-game')
const server = await createServer({
  cacheDir: root + 'dist/vite', server: { middlewareMode: true, watch: null, hmr: false }, optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom', logLevel: 'error',
})
try {
  const { bundleGame, inspectLevel } = await server.ssrLoadModule('/src/bundle.ts')
  const bytes = bundleGame(project)
  if (inspectLevel(bytes) !== project.name) throw new Error('The archive has another name.')
  const files = unzipSync(bytes)
  for (const name of ['manifest.json', 'game.js', 'scene.json']) if (!files[name]?.length) throw new Error('Missing ' + name)
  writeFileSync(root + 'Offshore.js', code)
  writeFileSync(root + 'dist/Offshore.game.json', JSON.stringify(project) + '\n')
  writeFileSync(root + 'dist/Offshore.softn', bytes)
  console.log('script', project.code.length, 'characters; project', Math.round(JSON.stringify(project).length / 1024), 'KB; Offshore.softn', Math.round(bytes.length / 1024), 'KB', createHash('sha256').update(bytes).digest('hex').slice(0, 12))
} finally {
  await server.close()
}
