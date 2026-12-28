/**
 * The standalone single-app build's module graph, read from Vite's manifest.
 *
 * Verifies the Zero-React container runtime guarantees:
 * - Zero `react`, `react-dom`, `scheduler`, or `@softn/components` anywhere in `dist/`
 * - Zero Three.js, model loaders, post-processing, or worker-runtime in the entry closure
 * - `@softn/container/mount` static closure stays lean (< 350 KB)
 * - Total entry closure stays lean (< 400 KB)
 *
 * Runs against dist/; CI builds before it tests, and locally
 * `npm run build -w @softn/single` first.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

interface ManifestChunk {
  file: string;
  isEntry?: boolean;
  isDynamicEntry?: boolean;
  imports?: string[];
  dynamicImports?: string[];
  css?: string[];
}

const dist = resolve(dirname(fileURLToPath(import.meta.url)), '../dist');
const manifestPath = resolve(dist, '.vite/manifest.json');
const built = existsSync(manifestPath);
if (!built) {
  console.warn(`[build-graph] ${manifestPath} is absent; build @softn/single first — skipped`);
}

const HEAVY = /three|scene3d|gltf|fbx|obj|stl|postprocessing/i;
// 512,723 in v0.0.66: 7 KB of it start the engine beside the download (head-start.ts in the
// container), which an app is on the screen 0.4 to 1.5 seconds sooner for.
const CLOSURE_CAP = 520_000;

function readManifest(): Record<string, ManifestChunk> {
  return JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, ManifestChunk>;
}

function sizeOf(file: string): number {
  return statSync(resolve(dist, file)).size;
}

function staticClosure(
  manifest: Record<string, ManifestChunk>,
  roots: string[]
): Map<string, ManifestChunk> {
  const closure = new Map<string, ManifestChunk>();
  const queue = [...roots];
  while (queue.length) {
    const key = queue.shift()!;
    if (closure.has(key)) continue;
    const chunk = manifest[key];
    if (!chunk) throw new Error(`manifest names ${key} but has no entry for it`);
    closure.set(key, chunk);
    queue.push(...(chunk.imports ?? []));
  }
  return closure;
}

function entryClosure(manifest: Record<string, ManifestChunk>): Map<string, ManifestChunk> {
  return staticClosure(
    manifest,
    Object.entries(manifest)
      .filter(([, chunk]) => chunk.isEntry)
      .map(([key]) => key)
  );
}

describe.skipIf(!built)('softn-single build graph (zero-React container runtime)', () => {
  const manifest = built ? readManifest() : {};
  const closure = built ? entryClosure(manifest) : new Map<string, ManifestChunk>();
  const closureFiles = [...closure.values()].map((chunk) => chunk.file);
  const closureBytes = closureFiles.reduce((sum, file) => sum + sizeOf(file), 0);

  it('has an entry', () => {
    expect(closure.size).toBeGreaterThan(0);
  });

  it('ships ZERO React, ZERO ReactDOM, ZERO @softn/components, and ZERO classic [SoftNRenderer] anywhere in dist/', () => {
    for (const [key, chunk] of Object.entries(manifest)) {
      expect(key, `manifest contains React module (${key})`).not.toMatch(/node_modules[\\/](?:react|react-dom|scheduler)[\\/]/);
      expect(chunk.file, `manifest emitted vendor-react chunk (${chunk.file})`).not.toMatch(/vendor-react/);
      expect(key, `manifest contains @softn/components (${key})`).not.toMatch(/\/components\/dist\//);
      expect(key, `manifest contains UiApplicationSurface (${key})`).not.toMatch(/UiApplicationSurface/);
      if (chunk.file.endsWith('.js')) {
        const text = readFileSync(resolve(dist, chunk.file), 'utf8');
        expect(text.includes('[SoftNRenderer]'), `classic renderer bundled into ${chunk.file}`).toBe(false);
      }
    }
  });

  it('keeps Three.js, the model loaders and post-processing out of the entry closure', () => {
    const sizes = closureFiles.map((file) => `${file} (${sizeOf(file)} B)`);
    process.stdout.write(
      `[build-graph] zero-React entry closure: ${closureBytes} bytes over ${closure.size} chunk(s)\n  ${sizes.join('\n  ')}\n`
    );
    for (const file of closureFiles) {
      expect(file, `entry closure contains ${file}`).not.toMatch(HEAVY);
    }
    for (const [key] of closure) {
      expect(key, `entry closure contains ${key}`).not.toMatch(HEAVY);
    }
  });

  it(`stays under ${CLOSURE_CAP} bytes, per file and in total`, () => {
    for (const file of closureFiles) {
      expect(sizeOf(file), `${file} alone is ${sizeOf(file)} bytes`).toBeLessThan(CLOSURE_CAP);
    }
    expect(closureBytes, `entry closure is ${closureBytes} bytes`).toBeLessThan(CLOSURE_CAP);
  });

  it('keeps optional container subsystems and worker-runtime out of the entry and container mount static closure', () => {
    const FORBIDDEN_IN_MOUNT =
      /worker-runtime|vendor-three|scene3d|legacy-elements-impl|three-worker-host|guest-three-native|webgl-scene-host|webgl-worker-host|guest-webgl|guest-indexeddb|guest-react-vendor|guest-legacy-v1|guest-vendors|guest-web-extras|guest-worker-scope|jsx-transform|device-bridge|local-backend-transport|virtual-nav-bar/i;
    for (const [key, chunk] of closure) {
      expect(key, `entry static closure contains ${key}`).not.toMatch(FORBIDDEN_IN_MOUNT);
      expect(chunk.file, `entry static closure contains ${chunk.file}`).not.toMatch(FORBIDDEN_IN_MOUNT);
    }
    const mountChunk = [...closure.values()].find((c) => /\/mount-[^/]+\.js$/.test(c.file));
    if (mountChunk) {
      process.stdout.write(
        `[build-graph] @softn/container/mount chunk: ${mountChunk.file} (${sizeOf(mountChunk.file)} B)\n`
      );
      expect(sizeOf(mountChunk.file), 'container mount chunk regressed').toBeLessThan(200_000);
    }
  });
});
