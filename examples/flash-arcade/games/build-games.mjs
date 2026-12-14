/**
 * Regenerate the original arcade SWFs with the compiler from Flash Studio.
 * From a checkout with the sibling zipp-flash built, run
 *     node examples/flash-arcade/games/build-games.mjs
 * Set ZIPP_FLASH_WEB to the directory containing pkg-decompiler if elsewhere.
 * The generated games contain only vector art and AVM1, no host scripts.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeGame } from './art.mjs';
import { makeClock } from './clock.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const web = process.env.ZIPP_FLASH_WEB || path.resolve(here, '../../../../zipp-flash/web');
const compiler = path.join(web, 'pkg-decompiler', 'zipp_flash_decompiler_wasm');
const { initSync, compileAuthoringProjectWithReport } = await import(pathToFileURL(compiler + '.js'));
initSync({ module: await readFile(compiler + '_bg.wasm') });
const source = async file => (await readFile(path.join(here, file), 'utf8')).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
const destination = process.env.FLASH_GAMES_OUT || here;
await mkdir(destination, { recursive: true });
for (const [stem, title] of [['brick_breaker', 'Brick Breaker'], ['starfield_shooter', 'Starfield Shooter'], ['vector_clock', 'Vector Clock']]) {
  const as = await source(stem + '.as');
  const project = stem === 'vector_clock' ? makeClock(as) : makeGame(stem, title, as + '\n' + await source('arcade.as'));
  const json = JSON.stringify(project);
  const { swfBase64, warnings, scriptCount } = JSON.parse(compileAuthoringProjectWithReport(json));
  if (!scriptCount || warnings.length) throw new Error(stem + ': ' + warnings.join('\n'));
  const swf = Buffer.from(swfBase64, 'base64');
  const target = path.join(destination, stem + '.swf');
  if (process.argv.includes('--check')) {
    if (!(await readFile(target)).equals(swf)) throw new Error(stem + ': SWF is out of date');
  } else {
    await writeFile(target, swf);
  }
  console.log(title, swf.length, 'bytes');
}
