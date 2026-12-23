import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

/** The modules in src/ of a game as the one script that a game may have. Names stay as they are. */
export async function bundled(folder) {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('../../' + folder + '/src/game.js', import.meta.url))],
    bundle: true, format: 'esm', target: 'es2020', charset: 'utf8', external: ['three'], write: false, legalComments: 'none',
    minifySyntax: true, minifyWhitespace: true,
  })
  return outputFiles[0].text
}
