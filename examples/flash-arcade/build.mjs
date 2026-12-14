#!/usr/bin/env node
/**
 * Build deterministic `.softn` bundles for the Flash Arcade multi-game app and
 * four standalone single-SWF demo apps. Pass `--publish` to copy them into
 * `apps/softn-site/public/examples/` so the landing page, Web Runtime, Builder,
 * and Studio can all open them directly via `/examples/<File>.softn`.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

if (process.argv.includes('--compile-games')) {
  await import('./games/build-games.mjs');
  await import('./games/particles.mjs');
}

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const distDir = path.join(here, 'dist');
const publishDir = path.join(repoRoot, 'apps/softn-site/public/examples');
const catalog = JSON.parse(await readFile(path.join(here, 'catalog.json'), 'utf8'));
// fflate writes local calendar fields into the ZIP. Use a fixed local wall time.
const mtime = new Date(2000, 0, 1);
const publish = process.argv.includes('--publish');

const lf = (buf) => Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n'), 'utf8');
const permissionJson = Buffer.from('{"permissions":{}}\n', 'utf8');
const iconSvg = lf(await readFile(path.join(here, 'icon.svg')));

await mkdir(distDir, { recursive: true });
if (publish) await mkdir(publishDir, { recursive: true });

async function emitArchive(fileName, entries) {
  const sorted = {};
  for (const key of Object.keys(entries).sort()) {
    sorted[key] = entries[key];
  }
  const archive = zipSync(sorted, { level: 9, mtime });
  await writeFile(path.join(distDir, fileName), archive);
  if (publish) {
    await writeFile(path.join(publishDir, fileName), archive);
  }
  process.stdout.write(`${fileName} (${archive.byteLength} bytes)\n`);
}

// 1. Flagship multi-game Flash Arcade SoftN v2 container app
const arcadeMeta = catalog.find((item) => item.kind === 'multi');
if (!arcadeMeta) throw new Error('Missing multi-game entry in catalog.json');

const covers = catalog.filter(item => item.kind === 'standalone').map(item => 'art/' + item.id + '.svg');
const arcadeEntries = {
  'manifest.json': Buffer.from(
    JSON.stringify(
      {
        engine: 2,
        name: arcadeMeta.name,
        version: '1.1.0',
        description: arcadeMeta.tagline,
        main: 'index.html',
        icon: 'icon.svg',
        files: {
          ui: ['index.html'],
          logic: ['app.js'],
          assets: ['styles.css', 'icon.svg', ...covers, ...arcadeMeta.games.map((g) => `games/${g}`)],
        },
      },
      null,
      2
    ) + '\n',
    'utf8'
  ),
  'permission.json': permissionJson,
  'icon.svg': iconSvg,
  'index.html': lf(await readFile(path.join(here, 'index.html'))),
  'styles.css': lf(await readFile(path.join(here, 'styles.css'))),
  'app.js': lf(await readFile(path.join(here, 'app.js'))),
};

for (const cover of covers) arcadeEntries[cover] = lf(await readFile(path.join(here, cover)));
for (const swf of arcadeMeta.games) {
  arcadeEntries[`games/${swf}`] = await readFile(path.join(here, 'games', swf));
}

await emitArchive(`${arcadeMeta.file}.softn`, arcadeEntries);

// 2. Standalone single-SWF `.softn` demo apps (canonical `applicationRuntime` manifests)
for (const item of catalog.filter((entry) => entry.kind === 'standalone')) {
  const swfBytes = await readFile(path.join(here, 'games', item.swf));
  const entryPath = `app/${item.swf}`;
  await emitArchive(`${item.file}.softn`, {
    'manifest.json': Buffer.from(
      JSON.stringify(
        {
          engine: 2,
          name: item.name,
          version: '1.1.0',
          description: item.tagline,
          main: entryPath,
          icon: 'icon.svg',
          applicationRuntime: {
            id: 'zipp-flash',
            adapterApiVersion: 1,
            entry: entryPath,
            format: 'swf',
          },
        },
        null,
        2
      ) + '\n',
      'utf8'
    ),
    'permission.json': permissionJson,
    'icon.svg': iconSvg,
    [entryPath]: swfBytes,
  });
}
