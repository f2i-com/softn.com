// npm run games:build -- dune-rally : bundles src/ of a game into the script that Game Studio opens,
// such as Dune-Rally.js, and packs dist/Dune-Rally.softn, the game to play.
import { validateProject } from '@softn/game'
import { unzipSync } from 'fflate'
import { createHash } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { bundled } from './script.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url)), cache = root + 'dist/vite'
for (const folder of process.argv.slice(2)) {
  const [{ assets }, { author }] = await Promise.all(['assets', 'project'].map((name) => import('../../' + folder + '/tools/' + name + '.mjs')))
  const code = await bundled(folder), project = validateProject(author(assets(), code)), name = project.name.replaceAll(' ', '-'), to = root + folder + '/'
  mkdirSync(to + 'dist', { recursive: true })
  const was = process.cwd()
  process.chdir(root + '../../apps/softn-game')
  const server = await createServer({ cacheDir: cache, server: { middlewareMode: true, watch: null, hmr: false }, optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom', logLevel: 'error' })
  try {
    const { bundleGame, inspectLevel } = await server.ssrLoadModule('/src/bundle.ts')
    const bytes = bundleGame(project)
    if (inspectLevel(bytes) !== project.name) throw new Error('The archive has another name.')
    const files = unzipSync(bytes)
    for (const file of ['manifest.json', 'game.js', 'scene.json']) if (!files[file]?.length) throw new Error('Missing ' + file)
    writeFileSync(to + name + '.js', code)
    writeFileSync(to + 'dist/' + name + '.game.json', JSON.stringify(project) + '\n')
    writeFileSync(to + 'dist/' + name + '.softn', bytes)
    console.log(name + ': script', code.length, 'characters; project', Math.round(JSON.stringify(project).length / 1024), 'KB; ' + name + '.softn', Math.round(bytes.length / 1024), 'KB', createHash('sha256').update(bytes).digest('hex').slice(0, 12))
  } finally {
    await server.close()
    process.chdir(was)
    rmSync(cache, { recursive: true, force: true })
  }
}
