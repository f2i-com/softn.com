// Build the React demo and SDK, then run prefabs.mjs before packing.
// --reexport rebuilds all game archives from the editable examples in dist.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { strFromU8, unzipSync, zipSync } from 'fflate';
import { gameBackendFiles, studioRenderSettings, validateProject } from '@softn/game';

const root = new URL('./', import.meta.url);
const sdk = '../../packages/@softn/game/';
const fixtures = '../../apps/softn-game/test/fixtures/';
const files = {};
const read = path => readFileSync(new URL(path, root));
const list = path => readdirSync(new URL(path, root)).sort();
const add = (path, key = basename(path)) => { files[key] = read(path); };
const folders = ['dist/', '../maple-shrine/dist/'];

// Use the editor's actual virtual guest, asset splitter and manifest writer.
// Loading the bundle module never runs a project's script.
if (process.argv.includes('--reexport')) {
  const { createServer } = await import('vite');
  const cwd = process.cwd();
  const pending = new Map();
  let server;
  try {
    process.chdir(fileURLToPath(new URL('../../apps/softn-game/', root)));
    server = await createServer({
      server: { middlewareMode: true, hmr: false, watch: null },
      optimizeDeps: { noDiscovery: true, include: [] },
      appType: 'custom',
    });
    const { bundleGame } = await server.ssrLoadModule('/src/bundle.ts');
    for (const folder of folders) {
      for (const file of list(folder).filter(name => name.endsWith('.game.json'))) {
        const project = validateProject(JSON.parse(read(folder + file)));
        const path = new URL(folder + file.replace(/\.game\.json$/, '.softn'), root);
        pending.set(path, bundleGame(project));
      }
    }
  } finally {
    try { await server?.close(); } finally { process.chdir(cwd); }
  }
  for (const [path, bytes] of pending) writeFileSync(path, bytes);
}

for (const name of list('./')) {
  if (/\.(blend|zip|ts|js)$/.test(name)) add(name);
}
for (const name of list(fixtures)) {
  if (/\.(blend|tscn|scn)$/.test(name)) add(fixtures + name);
}
for (const name of list('dist/Prefabs/')) {
  if (name.endsWith('.prefab.json')) add('dist/Prefabs/' + name, 'Prefabs/' + name);
}
for (const folder of folders) {
  for (const name of list(folder)) {
    if (name.endsWith('.png')) add(folder + name, 'Previews/' + name.replace(/-ZIPP\.png$/, '.png'));
    if (/\.(softn|game\.json)$/.test(name)) add(folder + name);
  }
}

add('README.md');
for (const name of ['README.md','browser.mjs','physics.ts','occlusion.ts']) add(sdk+'bench/'+name, 'bench/'+name);
add('prefabs.mjs');
add('level-server.mjs');
for (const name of ['App.tsx', 'build.mjs']) add('../maple-shrine/' + name, 'React/' + name);
const { version } = JSON.parse(read(sdk + 'package.json'));
add(`dist/softn-game-${version}.tgz`);
files['SDK-Guide.md'] = Buffer.from(read(sdk + 'README.md').toString()
  .replaceAll('../../../examples/game-studio/', './')
  .replaceAll('../../../examples/maple-shrine/', './React/')
  .replace('[SoftN v2 Web Container](../../../README.md#softn-v2-web-app-containers)', 'SoftN v2 Web Container'));

let games = 0;
const originals = new Set(list('./').filter(name=>name.endsWith('.game.json')));
let runtime;
for (const name of Object.keys(files).filter(k => k.endsWith('.game.json'))) {
  const project = validateProject(JSON.parse(files[name]));
  if (originals.has(name) && !isDeepStrictEqual(JSON.parse(read(name)),project)) {
    process.stderr.write('Packing an edited copy of '+name+' from dist. It differs from the Studio example.\n');
  }
  const archive = unzipSync(files[name.replace('.game.json', '.softn')]);
  const scene = JSON.parse(strFromU8(archive['scene.json']));
  const backend = gameBackendFiles(project.backend);
  const manifest = JSON.parse(strFromU8(archive['manifest.json']));
  if (scene.backend !== undefined || !isDeepStrictEqual(manifest.backend, backend.manifest.backend) ||
      !isDeepStrictEqual(manifest.databases, backend.manifest.databases) ||
      Object.entries(backend.files).some(([key, text]) => !archive[key] || strFromU8(archive[key]) !== text)) {
    throw new Error('Re-export the backend and database for ' + name);
  }
  const hint = archive['studio-render.json'];
  if (!hint || !isDeepStrictEqual(JSON.parse(strFromU8(hint)),JSON.parse(JSON.stringify(studioRenderSettings(project)))) ||
      !isDeepStrictEqual(scene.physics,project.physics)) {
    throw new Error('Re-export the renderer and physics settings for '+name);
  }
  const streamed=(scene.worldCells ?? []).flatMap(cell=>{
    const part=JSON.parse(strFromU8(archive['world/'+cell.x+'_'+cell.z+'.json']));
    if (JSON.stringify(part.map(n=>n.id))!==JSON.stringify(cell.ids)) throw new Error('Invalid world cell for '+name);
    return part;
  });
  const ids=new Set([...scene.nodes,...streamed].map(n=>n.id));
  if (scene.name !== project.name || scene.nodes.length+streamed.length !== project.nodes.length ||
      project.nodes.some(n=>!ids.has(n.id))) {
    throw new Error('Re-export the scene for ' + name);
  }
  for(const level of project.levels ?? []) {
    const file=archive['levels/'+level.id+'.softn'];
    if(level.url ? !!file : !file || !Buffer.from(file).equals(Buffer.from(level.bundle,'base64')))
      throw new Error('Mismatched destination '+level.id+' in '+name);
  }
  const guest = Buffer.from(archive['sdk.js']);
  if (runtime && !guest.equals(runtime)) throw new Error('Different SDK build in ' + name);
  runtime = guest;
  games++;
}
if (!games || !files['Maple-Shrine-React.softn']) throw new Error('Missing game exports.');
const packed = zipSync(files, { level:7 });
const copy = unzipSync(packed);
for (const [name, bytes] of Object.entries(files)) {
  if (!bytes.equals(copy[name])) throw new Error('Verification failed for ' + name);
}
writeFileSync(new URL('dist/SoftN-Game-Studio-examples.zip', root), packed);
console.log(games, 'editable games plus React.', Object.keys(copy).length, 'files verified.');
