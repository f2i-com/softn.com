import { buildSync } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'

// Studio stores a single script with a global handleRequest function. Keep the
// scenario generator common to the simulation and the save validator.
export function shiftBackend() {
  const result = buildSync({
    absWorkingDir: fileURLToPath(new URL('./', import.meta.url)),
    entryPoints: ['index.js'],
    bundle: true,
    write: false,
    format: 'esm',
    target: 'es2020',
    legalComments: 'none',
  })
  const source = result.outputFiles[0].text
  const code = source.replace(/export\s*\{\s*checksum,\s*handleRequest\s*\};?\s*$/, '')
  if (source === code) throw Error('Missing global handleRequest')
  const schema = readFileSync(new URL('schema.sql', import.meta.url), 'utf8')
  return { language: 'js', code, schema }
}
