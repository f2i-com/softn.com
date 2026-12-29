/**
 * Makes the four apps' .softn files: `node examples/connected-apps/pack.mjs [folder]` (dist/ here).
 * Each is its own folder with shared/ in it; what is in connections.json goes into its manifest.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { zipSync } from 'fflate';

const here = path.dirname(fileURLToPath(import.meta.url));
export const APPS = ['customers', 'inventory', 'invoicing', 'appointments'];

export function filesOf(app) {
  const files = {};
  for (const folder of ['shared', app]) {
    for (const file of readdirSync(path.join(here, folder))) files[file] = readFileSync(path.join(here, folder, file), 'utf8');
  }
  const { 'connections.json': connections, ...rest } = files;
  const manifest = {
    name: app[0].toUpperCase() + app.slice(1), version: '1.0.0', engine: 2, main: 'index.html',
    description: 'One of four small apps that work together (examples/connected-apps).',
    backend: { runtime: 'javascript', entry: 'backend.js', mode: 'api', routes: ['/api/'] },
    databases: [{ name: app, engine: 'sqlite', file: `${app}.db`, persist: true, seedSql: 'schema.sql' }],
    connections: JSON.parse(connections),
  };
  return { ...rest, 'manifest.json': `${JSON.stringify(manifest, null, 2)}\n` };
}
export const pack = (files) => zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, new TextEncoder().encode(text)])), { mtime: new Date('2026-01-01T00:00:00') });

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const out = path.resolve(process.argv[2] ?? path.join(here, 'dist'));
  mkdirSync(out, { recursive: true });
  for (const app of APPS) writeFileSync(path.join(out, `${app}.softn`), pack(filesOf(app)));
  console.log(`${APPS.length} apps in ${out}`);
}
