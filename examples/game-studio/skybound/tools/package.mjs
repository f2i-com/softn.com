import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zipSync } from 'fflate'

const home = fileURLToPath(new URL('../', import.meta.url))

/** Build the same creator download for a local release and the website.
 * Ignore exports, databases, secrets, dotfiles, symlinks and browser profiles. */
export function skyboundSource() {
  const files = {}
  function add(path) {
    files['skybound/' + path] = readFileSync(resolve(home, path))
  }
  for (const entry of readdirSync(home, { withFileTypes: true })) {
    if (entry.isFile() && /^(?:[\w-]+\.md|(?:manifest|tsconfig|package)\.json|NOTICE|LICEN[CS]E(?:\.txt)?)$/i.test(entry.name)) add(entry.name)
  }
  for (const folder of ['assets', 'backend', 'projects', 'src', 'tests', 'tools']) {
    const root = resolve(home, folder)
    for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.(?:ts|mjs|sql|json|patch|mp3|gltf|png|webp|jpg|md)$/.test(entry.name)) continue
      const path = relative(home, resolve(entry.parentPath, entry.name)).replaceAll('\\', '/')
      if (!path.split('/').some(name => name.startsWith('.') || name === 'node_modules')) add(path)
    }
  }
  for (const name of ['projects/Driftwood.game.json', 'projects/Bellspire.game.json', 'src/game.ts', 'backend/schema.sql']) {
    if (!files['skybound/' + name]) throw new Error('Missing Skybound source file ' + name)
  }
  const ordered = Object.fromEntries(Object.keys(files).sort().map(name => [name, files[name]]))
  return zipSync(ordered, { level: 6, mtime: new Date(2000, 0, 1) })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const bytes = skyboundSource()
  mkdirSync(resolve(home, 'dist'), { recursive: true })
  writeFileSync(resolve(home, 'dist/Skybound-Source.zip'), bytes)
  console.log('Skybound-Source.zip', bytes.length, 'bytes')
}
