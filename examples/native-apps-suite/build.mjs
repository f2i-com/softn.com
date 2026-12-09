#!/usr/bin/env node
/**
 * Build deterministic `.softn` bundles for the Desktop & Mobile Hub plus
 * standalone `zipp-dotnet`, `zipp-android`, and experimental `zipp-ios` demo apps.
 * Pass `--publish` to copy them into `apps/softn-site/public/examples/`.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const distDir = path.join(here, 'dist');
const publishDir = path.join(repoRoot, 'apps/softn-site/public/examples');
const catalog = JSON.parse(await readFile(path.join(here, 'catalog.json'), 'utf8'));
const mtime = new Date(Date.UTC(2000, 0, 1));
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

// 1. Multi-runtime Desktop & Mobile Hub nesting .NET, Android & experimental iOS via <softn-app>
const multiMeta = catalog.find((item) => item.kind === 'multi');
if (!multiMeta) throw new Error('Missing multi-runtime entry in catalog.json');

const multiEntries = {
  'manifest.json': Buffer.from(
    JSON.stringify(
      {
        engine: 2,
        name: multiMeta.name,
        version: '1.0.0',
        description: multiMeta.tagline,
        main: 'index.html',
        icon: 'icon.svg',
        files: {
          ui: ['index.html'],
          logic: ['app.js'],
          assets: ['styles.css', 'icon.svg', ...multiMeta.files.map((f) => `files/${f}`)],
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

for (const file of multiMeta.files) {
  multiEntries[`files/${file}`] = await readFile(path.join(here, 'files', file));
}

await emitArchive(`${multiMeta.file}.softn`, multiEntries);

// 2. Standalone `.softn` extension containers
for (const item of catalog.filter((entry) => entry.kind === 'standalone')) {
  const payload = await readFile(path.join(here, 'files', item.inputFile));
  const entryPath = `app/${item.inputFile}`;
  const applicationRuntime = {
    id: item.runtimeId,
    adapterApiVersion: 1,
    entry: entryPath,
    format: item.format,
    ...(item.display ? { display: item.display } : {}),
    ...(item.runtimeId === 'zipp-ios' ? { experimentalAcknowledged: true } : {}),
  };

  await emitArchive(`${item.file}.softn`, {
    'manifest.json': Buffer.from(
      JSON.stringify(
        {
          engine: 2,
          name: item.name,
          version: '1.0.0',
          description: item.tagline,
          main: entryPath,
          icon: 'icon.svg',
          applicationRuntime,
        },
        null,
        2
      ) + '\n',
      'utf8'
    ),
    'permission.json': permissionJson,
    'icon.svg': iconSvg,
    [entryPath]: payload,
  });
}
