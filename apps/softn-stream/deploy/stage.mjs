import { join, dirname } from 'node:path';
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('./', import.meta.url));
const app = join(here, '..');
const root = join(app, '../..');
const runtime = join(root, 'packages/@softn/container/dist/runtime');

// Only these built host files enter the image. The operator supplies the
// private archive via a read-only mount, never a Docker build argument.
export async function stageHost(directory) {
  const out = [];
  async function put(name, bytes) {
    const target = join(directory, name);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes, { flag: 'wx' });
    out.push(name);
  }
  for (const name of ['Dockerfile', '.dockerignore', 'seccomp_profile.json']) {
    await put(name, await readFile(join(here, name)));
  }
  for (const name of ['LICENSE', 'NOTICE']) await put(name, await readFile(join(root, name)));
  const hostFiles = ['server.mjs', 'admission.mjs', 'poll.mjs', 'session.mjs', 'media.mjs', 'vp8.mjs', 'input.mjs', 'guest.mjs',
    'public/index.html', 'public/viewer.css', 'public/viewer.js', 'public/input.js', 'public/poll.js'];
  for (const name of hostFiles) await put('host/app/' + name, await readFile(join(app, name)));
  for (const dir of ['', 'engines/', 'vendor/', 'pkg/', 'worker-chunks/']) {
    for (const entry of await readdir(join(runtime, dir), { withFileTypes: true })) {
      if (!entry.isFile() || !/^[\w.-]+\.(?:js|wasm)$/.test(entry.name)) continue;
      await put('host/runtime/' + dir + entry.name, await readFile(join(runtime, dir, entry.name)));
    }
  }
  if (!out.includes('host/runtime/softn.js') || !out.includes('host/runtime/container-worker.js')) {
    throw Error('Build @softn/container before packaging');
  }
  // Keep integrity hashes and versions from the workspace lock. No other
  // workspace packages or development dependencies belong on the server.
  const lock = JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8')).packages;
  const packages = {};
  for (const name of ['playwright', 'playwright-core', 'ws', 'fsevents']) {
    const path = 'node_modules/' + name;
    if (!lock[path]?.integrity) throw Error('Missing lock entry for ' + name);
    packages[path] = { ...lock[path] };
    delete packages[path].dev;
    delete packages[path].devOptional;
  }
  const dependencies = { playwright: packages['node_modules/playwright'].version, ws: packages['node_modules/ws'].version };
  if (dependencies.playwright !== '1.63.0') throw Error('Update and retest the Playwright image pin for this lockfile');
  const pkg = { name: 'softn-stream-host', private: true, type: 'module', dependencies };
  await put('host/package.json', JSON.stringify(pkg, null, 2));
  await put('host/package-lock.json', JSON.stringify({ lockfileVersion: 3, packages: { '': pkg, ...packages } }, null, 2));
  return out;
}
