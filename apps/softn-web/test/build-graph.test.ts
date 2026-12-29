/**
 * The production build's module graph, read from Vite's manifest.
 *
 * What a visitor downloads before the first document renders is the entry
 * chunk and everything it imports statically — its closure. The claim
 * under test is that no Three.js, model loader or post-processing code is
 * in that closure: registerRuntimeComponents() in UiAppSurface reaches every
 * feature through import(), so each is a dynamic chunk the manifest lists
 * under `dynamicImports` and nowhere under `imports`. The service worker's
 * precache follows the same line — the closure is in it, the features are
 * not — and the sizes are printed so a regression is a number in the CI log
 * rather than a surprise on a phone.
 *
 * Runs against dist/; CI builds before it tests, and locally
 * `npm run build -w @softn/web` first.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { componentGroupChunks, featureChunks } from '../../../scripts/build/on-demand-chunks.mjs';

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
  console.warn(`[build-graph] ${manifestPath} is absent; build @softn/web first — skipped`);
}

const HEAVY = /three|scene3d|gltf|fbx|obj|stl|postprocessing/i;
// The feature entries, as the precache policy names them.
const FEATURES = featureChunks;
// The Three addons Scene3D reaches through its own import() — the model
// loaders, the controls, the room environment, the post-processing set,
// SkeletonUtils and the Meshopt decoder, as docs/engineering/SCENE3D_LOADING.md lists
// them: "fetched on demand, once per page, the first time a scene asks for
// it". Each is a chunk named after its module. The claim under test is that
// none is in the scene3d chunk's STATIC closure — the manifest lists each
// under scene3d's `dynamicImports` and under nothing's `imports` reachable
// from it — so a scene with one glTF and no effects fetches GLTFLoader and
// nothing else. The vendor-three group used to sweep them all into Three's
// own chunk (740 KB against 571 KB for three/build/ alone).
const THREE_ADDONS = [
  'GLTFLoader',
  'OBJLoader',
  'FBXLoader',
  'STLLoader',
  'OrbitControls',
  'RoomEnvironment',
  'RGBELoader',
  'EXRLoader',
  'SkeletonUtils',
  'EffectComposer',
  'RenderPass',
  'UnrealBloomPass',
  'BokehPass',
  'GTAOPass',
  'OutputPass',
  'ShaderPass',
  'meshopt_decoder.module',
];
// What the post-processing chunks share between them (Pass, CopyShader),
// emitted as chunks of their own. Dynamic only by way of the chunks that
// import them; held out of the scene3d closure and the precache like the rest.
const THREE_ADDON_SHARED = ['Pass', 'CopyShader'];
/** Matches a manifest key for a module under three's addons. */
const ADDON_KEY = /three[\\/]examples[\\/]jsm[\\/]|three[\\/]addons[\\/]/;
/** Matches an emitted addon (or shared helper) chunk file by name. */
const ADDON_FILE = new RegExp(
  `/(?:${[...THREE_ADDONS, ...THREE_ADDON_SHARED].join('|')})-[^/]+\\.js$`
);
// Core's on-demand modules that only some apps reach — the AI side (the
// capability report, the local-model host, the compute-shader bridge), the
// peer and server sync runtimes — by the name each chunk starts with.
// vite.config.ts keeps these out of the precache (`onDemandRuntimeChunks`);
// the per-app install fetches the sync one for an app that asked for `sync`
// and the torch loader for an app that declares the torch Python package, and
// the AI ones stay online by design.
const ON_DEMAND_RUNTIME = [
  'ai-manager',
  'model-host',
  'ai-gpu-compute-manager',
  'xdb-sync',
  'xdb-server-sync',
  'zipp_torch',
  'wasm-host',
];
// The editor for a running app (src/edit/), by the module each of its chunks
// starts at: the pane a person opens with Edit, the store their changes are
// kept in (read when an app they have edited opens), and the writer of an
// edited bundle. None is in what the runtime starts with, and none is
// precached: vite.config.ts leaves them out by these names.
const LIVE_EDIT = ['EditPane', 'drafts', 'bundle'];
// The inflate worker imports the archive reader from `@softn/core/bundle`,
// core's own entry for it; through the barrel it measured 1.35 MB. Well
// above the ~10 KB it is, well below what the barrel would make it.
const ZIP_WORKER_CAP = 50_000;
// A narrow web host keeps classic rendering out of Runtime's startup graph.
const CLOSURE_CAP = 430_000;

function readManifest(): Record<string, ManifestChunk> {
  return JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, ManifestChunk>;
}

function sizeOf(file: string): number {
  return statSync(resolve(dist, file)).size;
}

/** Every chunk reachable from `roots` over static imports only. */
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

/** Every chunk reachable from the entries over static imports only. */
function entryClosure(manifest: Record<string, ManifestChunk>): Map<string, ManifestChunk> {
  return staticClosure(
    manifest,
    Object.entries(manifest)
      .filter(([, chunk]) => chunk.isEntry)
      .map(([key]) => key)
  );
}

describe.skipIf(!built)('softn-web build graph', () => {
  const manifest = built ? readManifest() : {};
  const closure = built ? entryClosure(manifest) : new Map<string, ManifestChunk>();
  const closureFiles = [...closure.values()].map((chunk) => chunk.file);
  const closureBytes = closureFiles.reduce((sum, file) => sum + sizeOf(file), 0);

  it('has an entry', () => {
    expect(closure.size).toBeGreaterThan(0);
  });

  it('loads the directory and examples independently of direct launches', () => {
    for (const component of ['DirectoryShelf', 'StarterShelf']) {
      const path = 'src/components/' + component + '.tsx';
      expect(manifest[path]?.isDynamicEntry, component).toBe(true);
      expect(closure.has(path), component).toBe(false);
    }
  });

  it('keeps Three.js, the model loaders and post-processing out of the entry closure', () => {
    const sizes = closureFiles.map((file) => `${file} (${sizeOf(file)} B)`);
    process.stdout.write(
      `[build-graph] entry closure: ${closureBytes} bytes over ${closure.size} chunk(s)\n  ${sizes.join('\n  ')}\n`
    );
    for (const file of closureFiles) {
      expect(file, `entry closure contains ${file}`).not.toMatch(HEAVY);
    }
    for (const [key] of closure) {
      expect(key, `entry closure contains ${key}`).not.toMatch(HEAVY);
    }
  });

  it('keeps the .ui renderer and all @softn/components entries out of the container-first entry closure', () => {
    for (const [key, chunk] of closure) {
      expect(key, `entry closure imports @softn/components (${key})`).not.toMatch(/\/components\/dist\//);
      expect(key, `entry closure imports UiAppSurface (${key})`).not.toMatch(/UiAppSurface/);
      expect(chunk.file, `entry closure contains UiAppSurface (${chunk.file})`).not.toMatch(/\/UiAppSurface-/);
    }
    const uiSurfaceKey = Object.keys(manifest).find((k) => /UiAppSurface\.tsx$/.test(k));
    expect(uiSurfaceKey, 'UiAppSurface is a dynamic chunk of its own').toBeDefined();
    expect(manifest[uiSurfaceKey!].isDynamicEntry).toBe(true);
  });

  it(`stays under ${CLOSURE_CAP} bytes, per file and in total`, () => {
    for (const file of closureFiles) {
      expect(sizeOf(file), `${file} alone is ${sizeOf(file)} bytes`).toBeLessThan(CLOSURE_CAP);
    }
    expect(closureBytes, `entry closure is ${closureBytes} bytes`).toBeLessThan(CLOSURE_CAP);
  });

  it('reaches every feature, Scene3D included, only through a dynamic import', () => {
    const dynamicTargets = new Set(
      Object.values(manifest).flatMap((chunk) => chunk.dynamicImports ?? [])
    );
    const staticTargets = new Set(Object.values(manifest).flatMap((chunk) => chunk.imports ?? []));
    const featureChunks: string[] = [];
    for (const feature of FEATURES) {
      const key = Object.keys(manifest).find((k) => k.endsWith(`/components/dist/${feature}.js`));
      expect(key, `no chunk for the ${feature} feature`).toBeDefined();
      const chunk = manifest[key!];
      expect(chunk.isDynamicEntry, `${feature} is not a dynamic entry`).toBe(true);
      expect(dynamicTargets.has(key!), `${feature} is not dynamically imported`).toBe(true);
      expect(staticTargets.has(key!), `${feature} is statically imported`).toBe(false);
      expect(closure.has(key!), `${feature} is in the entry closure`).toBe(false);
      featureChunks.push(`${chunk.file} (${sizeOf(chunk.file)} B)`);
    }
    const three = Object.entries(manifest).find(([, chunk]) => /vendor-three/.test(chunk.file));
    expect(three, 'no vendor-three chunk').toBeDefined();
    expect(closure.has(three![0])).toBe(false);
    featureChunks.push(`${three![1].file} (${sizeOf(three![1].file)} B)`);
    process.stdout.write(
      `[build-graph] dynamic feature chunks:\n  ${featureChunks.join('\n  ')}\n`
    );
  });

  it('keeps the editor for a running app out of the entry closure and out of the precache: it is fetched on Edit', () => {
    const precached = precachedUrls();
    const sizes: string[] = [];
    for (const name of LIVE_EDIT) {
      // By the name it is emitted under, which is the name the precache leaves out.
      const found = Object.entries(manifest).filter(([, chunk]) => new RegExp(`/${name}-[^/]+\\.js$`).test(chunk.file));
      expect(found.length, `no chunk is emitted as ${name}-*.js`).toBe(1);
      const [key, chunk] = found[0];
      expect(closure.has(key), `${name} is in the entry closure`).toBe(false);
      // What the runtime starts with reaches it by import() or not at all.
      for (const [from, starter] of closure) {
        expect(starter.imports ?? [], `${from} imports ${name} statically`).not.toContain(key);
      }
      for (const file of [chunk.file, ...(chunk.css ?? [])]) {
        expect(precached.has(file), `${file} is precached`).toBe(false);
        // Kept by the worker once fetched, its stylesheet as well as its
        // script: an import whose stylesheet does not arrive fails, so
        // without it Edit opened offline only by the browser's own cache.
        expect(keptOnceFetched(file), `${file} is not kept by the service worker once fetched`).toBe('CacheFirst');
        sizes.push(`${file} (${sizeOf(file)} B)`);
      }
    }
    // The editor's stylesheet is one of them: there is one, and the route that keeps it names nothing else.
    const sheets = LIVE_EDIT.flatMap((name) => Object.values(manifest).filter((chunk) => new RegExp(`/${name}-[^/]+\\.js$`).test(chunk.file)).flatMap((chunk) => chunk.css ?? []));
    expect(sheets.length, 'the editor has no stylesheet of its own').toBeGreaterThan(0);
    expect(keptOnceFetched('assets/index-AbCd1234.css'), 'the shell’s stylesheet is the precache’s to answer for').toBeUndefined();
    // Nothing of the editor's own is in what the runtime starts with: not its
    // pane, not its session, not what changes an element's source, not its
    // store, not the table of component props. Each is found by words only
    // it has.
    const EDITOR_WORDS = ['softn-edit-bar', 'Discard my changes', 'This makes your own copy', 'reads as you typed it', 'alertStyle'];
    const started = closureFiles.map((file) => readFileSync(resolve(dist, file), 'utf8')).join('\n');
    for (const only of [...EDITOR_WORDS, 'softn-web-edits']) {
      expect(started.includes(only), `the entry closure carries the editor's "${only}"`).toBe(false);
    }
    // And the editor's chunk does carry them, so the words above are the right ones to look for.
    const pane = Object.entries(manifest).find(([key]) => /src\/edit\/EditPane\.tsx$/.test(key))![1];
    const paneClosure = [...staticClosure(manifest, [Object.keys(manifest).find((k) => /src\/edit\/EditPane\.tsx$/.test(k))!]).values()]
      .filter((chunk) => !closureFiles.includes(chunk.file))
      .map((chunk) => chunk.file);
    const editor = paneClosure.map((file) => readFileSync(resolve(dist, file), 'utf8')).join('\n');
    for (const only of EDITOR_WORDS) {
      expect(editor.includes(only), `the editor's chunks have no "${only}"`).toBe(true);
    }
    // Nothing the pane needs beyond what the runtime starts with is precached
    // either: a chunk it split off another's would be, under a name of no one's. What copies an
    // app's data is not the editor's alone: an update opened without a network goes on with it.
    const copying = Object.keys(manifest).find((key) => /\/carryData-[^/]+\.js$/.test(manifest[key].file))!;
    expect(closure.has(copying), 'the copying of data is in the entry closure').toBe(false);
    const copyingToo = [...staticClosure(manifest, [copying]).values()].map((chunk) => chunk.file);
    for (const file of copyingToo) expect(precached.has(file), `an update cannot go on with its data offline: ${file}`).toBe(true);
    for (const file of paneClosure) if (!copyingToo.includes(file)) expect(precached.has(file), `${file}, which only the editor needs, is precached`).toBe(false);
    const editorBytes = paneClosure.reduce((sum, file) => sum + sizeOf(file), 0);
    process.stdout.write(
      `[build-graph] live-edit chunks (on Edit, not precached):\n  ${sizes.join('\n  ')}\n` +
        `[build-graph] fetched on Edit beyond the entry closure: ${editorBytes} bytes over ${paneClosure.length} chunk(s) (${pane.file} and what only it needs)\n  ${paneClosure.map((file) => `${file} (${sizeOf(file)} B)`).join('\n  ')}\n`
    );
  });

  it('leaves every classic component group to the per-app installer', () => {
    const precached = precachedUrls();
    const dynamicTargets = new Set(Object.values(manifest).flatMap((chunk) => chunk.dynamicImports ?? []));
    const staticTargets = new Set(Object.values(manifest).flatMap((chunk) => chunk.imports ?? []));
    const groups: string[] = [];
    for (const group of componentGroupChunks) {
      const key = Object.keys(manifest).find((k) => k.endsWith(`/components/dist/${group}.js`));
      expect(key, `no chunk for the ${group} group`).toBeDefined();
      const chunk = manifest[key!];
      expect(chunk.isDynamicEntry, `${group} is not a dynamic entry`).toBe(true);
      expect(dynamicTargets.has(key!), `${group} is not dynamically imported`).toBe(true);
      expect(staticTargets.has(key!), `${group} is statically imported`).toBe(false);
      expect(closure.has(key!), `${group} is in the entry closure`).toBe(false);
      expect(precached.has(chunk.file), `${chunk.file} (${group}) is precached`).toBe(false);
      groups.push(`${chunk.file} (${sizeOf(chunk.file)} B)`);
    }
    process.stdout.write(`[build-graph] classic component chunks (installed per app):\n  ${groups.join('\n  ')}\n`);
  });

  it("keeps every Three addon out of the scene3d chunk's static closure and reaches it by dynamic import", () => {
    const scene3dKey = Object.keys(manifest).find((k) => k.endsWith('/components/dist/scene3d.js'));
    expect(scene3dKey, 'no chunk for the scene3d feature').toBeDefined();
    const sceneClosure = staticClosure(manifest, [scene3dKey!]);
    for (const [key, chunk] of sceneClosure) {
      expect(key, `scene3d's static closure contains ${key}`).not.toMatch(ADDON_KEY);
      expect(chunk.file, `scene3d's static closure contains ${chunk.file}`).not.toMatch(ADDON_FILE);
    }
    // Three itself is the one static import: every scene needs the renderer,
    // the geometries and the materials.
    const three = Object.entries(manifest).find(([, chunk]) => /vendor-three/.test(chunk.file));
    expect(three, 'no vendor-three chunk').toBeDefined();
    expect(sceneClosure.has(three![0]), 'scene3d does not import vendor-three statically').toBe(true);

    const dynamic = new Set(manifest[scene3dKey!].dynamicImports ?? []);
    const addons: string[] = [];
    for (const addon of THREE_ADDONS) {
      const key = Object.keys(manifest).find((k) => ADDON_KEY.test(k) && k.endsWith(`/${addon}.js`));
      expect(key, `no chunk for the ${addon} addon`).toBeDefined();
      expect(dynamic.has(key!), `${addon} is not dynamically imported by scene3d`).toBe(true);
      expect(closure.has(key!), `${addon} is in the entry closure`).toBe(false);
      addons.push(`${manifest[key!].file} (${sizeOf(manifest[key!].file)} B)`);
    }
    const sceneBytes = [...sceneClosure.values()].reduce((sum, chunk) => sum + sizeOf(chunk.file), 0);
    process.stdout.write(
      `[build-graph] scene3d static closure: ${sceneBytes} bytes over ${sceneClosure.size} chunk(s)\n` +
        `[build-graph] Three addon chunks (dynamic from scene3d):\n  ${addons.join('\n  ')}\n`
    );
  });

  /** How the built worker answers for a file it did not precache, once it has been fetched: the handler of its first runtime route that matches, or none. */
  function keptOnceFetched(file: string): string | undefined {
    const sw = readFileSync(resolve(dist, 'sw.js'), 'utf8');
    const written = /^self\.__SOFTN_SW__=(\{.*\});$/m.exec(sw);
    expect(written, 'sw.js has no route list').not.toBeNull();
    const { routes } = JSON.parse(written![1]) as { routes: Array<{ pattern: string; flags: string; handler: string }> };
    return routes.find((route) => new RegExp(route.pattern, route.flags).test(`/${file}`))?.handler;
  }

  /**
   * The files sw.js precaches, as scripts/build/pwa.mjs writes them ahead of the worker (one
   * JSON line), each by its name in this build. A build made for the site (the last
   * `build:site` leaves one here) lists what it built at its address in the site's one
   * folder of built files (scripts/build/shared-assets.mjs): the same files, so the same
   * policy, read here under the names the build's own manifest uses.
   */
  function precachedUrls(): Set<string> {
    const sw = readFileSync(resolve(dist, 'sw.js'), 'utf8');
    const list = /^self\.__SOFTN_PRECACHE=(\[.*\]);$/m.exec(sw);
    expect(list, 'sw.js has no precache list').not.toBeNull();
    const shared = '/shared/assets/';
    const precached = new Set(
      (JSON.parse(list![1]) as Array<{ url: string }>).map((entry) => (entry.url.startsWith(shared) ? `assets/${entry.url.slice(shared.length)}` : entry.url))
    );
    expect(precached.size).toBeGreaterThan(0);
    return precached;
  }

  it('omits the Node/Vitest inline worker-runtime fallback from browser builds', () => {
    const matches = Object.entries(manifest).filter(([key]) => /\/container\/dist\/worker-runtime-[^/]+\.js$/.test(key));
    expect(matches).toHaveLength(0);
  });

  it('keeps the full WASM engine out of shell installs and caches it on demand in either deployment', () => {
    const engines = readdirSync(resolve(dist, 'assets')).filter((file) => /^zipp_wasm_bg-[\w-]+\.wasm$/.test(file));
    expect(engines).toHaveLength(1);
    const file = `assets/${engines[0]}`;
    expect(precachedUrls().has(file)).toBe(false);
    expect(keptOnceFetched(file)).toBe('CacheFirst');
    expect(keptOnceFetched(`shared/${file}`)).toBe('CacheFirst');
  });

  it('keeps shared-site classic worker entries with classic scripts and the archive worker with the shell', () => {
    const config = JSON.parse(/^self\.__SOFTN_SW__=(.+);$/m.exec(readFileSync(resolve(dist, 'sw.js'), 'utf8'))![1]);
    if (!config.fullEngine.startsWith('/')) return; // A standalone build already has its workers in scope.
    const precached = precachedUrls();
    for (const name of ['model', 'sandbox', 'script']) {
      const file = `workers/${name}-worker.js`;
      expect(config.classicAssets.script).toContain(file);
      expect(precached.has(file)).toBe(false);
    }
    expect([...precached]).toContainEqual(expect.stringMatching(/^workers\/zipWorker-[\w-]+\.js$/));
  });

  it('installs a web app for offline use with none of the classic renderer’s files', () => {
    const config = JSON.parse(/^self\.__SOFTN_SW__=(.+);$/m.exec(readFileSync(resolve(dist, 'sw.js'), 'utf8'))![1]);
    const classic = new Set((config.classicAssets.renderer as string[]).map((file) => file.replace(/^\/shared\//, '')));
    expect(classic.size).toBeGreaterThan(0);
    const install = staticClosure(manifest, ['src/lib/containerOfflineInstall.ts']);
    expect([...install.values()].map((chunk) => chunk.file).filter((file) => classic.has(file))).toEqual([]);
  });

  it('precaches the entry closure and not the feature chunks', () => {
    const precached = precachedUrls();

    const shell = [...closureFiles, ...[...closure.values()].flatMap((chunk) => chunk.css ?? [])];
    for (const file of shell) {
      expect(precached.has(file), `${file} is not precached`).toBe(true);
    }
    for (const url of precached) {
      expect(url, `${url} is precached`).not.toMatch(/\/vendor-three-/);
      expect(url, `${url} is precached`).not.toMatch(ADDON_FILE);
      for (const feature of FEATURES) {
        expect(url, `${url} is precached`).not.toMatch(new RegExp(`/${feature}-[^/]+\\.js$`));
      }
    }
    // Each addon ignore pattern names something the build emitted, so the
    // list in vite.config.ts cannot go stale silently either.
    const assets = readdirSync(resolve(dist, 'assets'));
    for (const name of [...THREE_ADDONS, ...THREE_ADDON_SHARED]) {
      expect(
        assets.some((file) => file.startsWith(`${name}-`) && file.endsWith('.js')),
        `no ${name} chunk was emitted`
      ).toBe(true);
    }
    const precachedJs = [...precached].filter((url) => url.endsWith('.js'));
    process.stdout.write(
      `[build-graph] precached scripts: ${precachedJs.length}\n  ${precachedJs.join('\n  ')}\n`
    );
  });

  it('leaves the on-demand runtime chunks to the runtime cache and keeps the inflate worker precached', () => {
    const precached = precachedUrls();
    const assets = readdirSync(resolve(dist, 'assets')).filter((file) => file.endsWith('.js'));

    // Each on-demand module is emitted — the ignore patterns are not
    // vacuous — and none of it is in the precache.
    const onDemand: string[] = [];
    for (const name of ON_DEMAND_RUNTIME) {
      const files = assets.filter((file) => file.startsWith(`${name}-`));
      expect(files.length, `no ${name} chunk was emitted`).toBeGreaterThan(0);
      for (const file of files) {
        expect(precached.has(`assets/${file}`), `assets/${file} is precached`).toBe(false);
        onDemand.push(`assets/${file} (${sizeOf(`assets/${file}`)} B)`);
      }
    }

    // XDB's lazy loader and the classic document shell are installed per app.
    for (const name of ['xdb', 'shell-source']) {
      const files = assets.filter((file) => file.startsWith(name + '-') && !ON_DEMAND_RUNTIME.some((prefix) => file.startsWith(prefix + '-')));
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) expect(precached.has('assets/' + file)).toBe(false);
    }
    const worker = assets.find((file) => /^zipWorker-[^/]+\.js$/.test(file));
    expect(worker, 'no zipWorker chunk was emitted').toBeDefined();
    expect(precached.has(`assets/${worker}`), `assets/${worker} is not precached`).toBe(true);
    expect(sizeOf(`assets/${worker}`), `the inflate worker is ${sizeOf(`assets/${worker}`)} bytes`).toBeLessThan(ZIP_WORKER_CAP);

    process.stdout.write(
      `[build-graph] on-demand runtime chunks (runtime-cached, not precached):\n  ${onDemand.join('\n  ')}\n` +
        `[build-graph] inflate worker: assets/${worker} (${sizeOf(`assets/${worker}`)} B)\n`
    );
  });
});
