import { createGameBackend } from '@softn/game'
import { buildSync } from 'esbuild'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export function skyboundBackend() {
  const build = buildSync({
    absWorkingDir: fileURLToPath(new URL('../', import.meta.url)),
    entryPoints: ['backend/index.ts'], bundle: true, target: 'es2020',
    format: 'esm', write: false, legalComments: 'none',
  })
  // The ZIPP backend accepts a global function, not an ES module.
  const source = build.outputFiles[0].text
  const code = source.replace(/export\s*\{\s*handleRequest\s*\};?\s*$/, '')
  if (source === code) throw new Error('Could not expose the ZIPP save handler')
  const schema = readFileSync(new URL('../backend/schema.sql', import.meta.url), 'utf8')
  return { ...createGameBackend('ts'), code, schema }
}
