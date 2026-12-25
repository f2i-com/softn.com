/**
 * What an app will ask the runtime for, read from its files without running it.
 *
 * A host that installs an app for use without a network has to hold, before the network goes,
 * everything the container fetches the first time an app needs it: the engine of each tier a
 * page of the app starts on (a page with TypeScript and a page without are two tiers), the
 * page's side of a 3D scene, the model loader, a `<softn-*>` element's code. The container
 * decides each of those when the page that needs it is shown; this decides them for every
 * page at once, by the same rules.
 */
import { ContainerArchive, studioHostFile } from './archive';
import { embeddedStudioPaths, inspectStudioLevel } from './studio-levels';
import { DIRECT_EXTENSION_BINARY_RE } from './host-policy';
import { prepareHtmlDocument } from './sanitize';
import { selectEngineTier } from './engine-tier';
import type { ExtensionRuntimeId } from './runtimes/types';
import type { ZippEngineTier } from './types';

declare const __SOFTN_INLINE_WORKER__: boolean | undefined;

export interface ContainerRuntimeNeeds {
  /** Every engine tier one of the app's pages or embedded backend starts on, each once. */
  tiers: ZippEngineTier[];
  /** Engine tier of the embedded local backend (`manifest.backend`), if present and not remote-withheld. */
  backendTier?: ZippEngineTier;
  /** A script imports or bundles `three`: the page's side of a 3D scene is loaded when one is drawn. */
  three: boolean;
  /** The app carries a glTF model, which a scene loads with the model loader. */
  models: boolean;
  /** The built-in `<softn-*>` elements its pages or scripts name (`softn-chart`, `softn-datagrid`). */
  extensions: string[];
  /** Whether the app embeds a backend or SQLite database (requires `xdb-wasm.wasm` and `backend-worker.js`). */
  sqlite?: boolean;
  /** Optional lazy Worker subsystem feature names needed by this app (`webgl`, `indexeddb`, `react`, `jsx`, `worker`, `vendors`). */
  workerFeatures?: string[];
  /** Whether the app declares hardware/device capabilities requiring `device-bridge`. */
  device?: boolean;
  /** Whether the app ships WebAssembly modules, which its scripts run with `softn.wasm`. */
  wasm?: boolean;
  /** Whether the app is a legacy SoftN v1 `.ui` bundle compiled on-demand by `pkg/softn_wasm_bg.wasm`. */
  legacyUi?: boolean;
  /** Sibling proprietary ZIPP runtime extension ID required by `manifest.applicationRuntime`, if declared. */
  applicationRuntime?: ExtensionRuntimeId;
  /** All sibling proprietary ZIPP runtime extension IDs required (top-level or embedded inside nested apps/binaries). */
  applicationRuntimes?: ExtensionRuntimeId[];
  /** Optional modules required per extension runtime (e.g. `{ 'zipp-dotnet': ['vb6'], 'zipp-office': ['excel'] }`). */
  extensionOptionalModules?: Partial<Record<ExtensionRuntimeId, string[]>>;
}

/** The `<softn-*>` elements whose code the container carries itself (ui-extensions/registry.ts). */
const BUILT_IN_EXTENSIONS = [
  'softn-chart',
  'softn-datagrid',
  'softn-tilemap',
  'softn-scene3d',
  'softn-pixelcanvas',
  'softn-panview',
  'softn-filechooser',
  'softn-microphone',
] as const;

const TEXT_FILE = /\.(?:html?|m?js|jsx|ts|tsx|mts|vue|py|css|json|svg|txt|md)$/i;
const SCRIPT_FILE = /\.(?:html?|m?js|jsx|ts|tsx|mts|vue)$/i;
const IMPORTS_THREE = /\bfrom\s*['"]three(?:\/[^'"]*)?['"]|\bimport\s*\(\s*['"]three(?:\/[^'"]*)?['"]\s*\)|\bimport\s*['"]three(?:\/[^'"]*)?['"]/;
const MODEL_FILE = /\.(?:glb|gltf)$/i;
const USES_WEBGL = /\b(?:webgl2?|experimental-webgl|WebGLRenderingContext|WebGL2RenderingContext|WebGLRenderer|OrbitControls|GLTFLoader)\b|\bTHREE\s*\.\s*[A-Z]|['"](?:three(?:\/[^'"]*)?|softn-vendor:three|babylonjs|@babylonjs\/core|pixi\.js|regl|twgl\.js|playcanvas)['"]|getContext\s*\(\s*(?!['"]2d['"])/;
const USES_IDB = /\b(?:indexedDB|webkitIndexedDB|mozIndexedDB|IDBKeyRange|IDBDatabase|IDBRequest|IDBTransaction|IDBObjectStore|IDBIndex|IDBCursor|Dexie|localforage|openDB)\b|\bnew\s+(?:Worker|SharedWorker)\s*\(|\bSharedWorker\b|['"](?:idb|dexie|localforage)['"]/;
const USES_REACT = /['"](?:react|react-dom(?:\/client)?|react\/jsx(?:-dev)?-runtime|softn-vendor:react[^'"]*)['"]/;
/** Code that may reach `softn.wasm`, as a member or as its module. */
const USES_WASM = /['"]softn:wasm['"]|\bsoftn\s*(?:\?\.|\.)\s*wasm\b|\bwasm\s*(?:\?\.|\.)\s*(?:load|call|run|read|write|release)/;
const USES_WORKER = /\b(?:new\s+Worker|SharedWorker)\s*\(/;
const USES_VENDORS = /['"](?:preact(?:\/[^'"]*)?|htm|marked|softn-vendor:(?:preact|htm|marked|three)[^'"]*)['"]/;
const DEVICE_CAPS = new Set(['camera', 'bluetooth', 'location', 'haptics', 'notifications']);

export async function containerRuntimeNeeds(
  source: Uint8Array | ArrayBuffer | Record<string, string | Uint8Array>
): Promise<ContainerRuntimeNeeds> {
  const archive = await ContainerArchive.open(source instanceof ArrayBuffer ? new Uint8Array(source) : source);
  try {
    const needs: ContainerRuntimeNeeds = { tiers: [], three: false, models: false, extensions: [] };
    if (archive.manifest.mode === 'extension' && archive.manifest.applicationRuntime) {
      // Sibling runtime extensions use their own verified WASM pack under /runtime/extensions/
      // and do NOT require preloading any ZIPP JavaScript VM engine tier.
      const rtId = archive.manifest.applicationRuntime.id;
      needs.applicationRuntime = rtId;
      needs.applicationRuntimes = [rtId];
      const mods = archive.manifest.applicationRuntime.optionalModules;
      if (Array.isArray(mods) && mods.length > 0) {
        needs.extensionOptionalModules = { [rtId]: [...mods] };
      }
      return needs;
    }
    if (archive.manifest.mode === 'legacy-ui') {
      needs.legacyUi = true;
      const names = archive.names().filter((name) => archive.isFrontendPath(name));
      needs.models = names.some((name) => MODEL_FILE.test(name));
      const uiSources: string[] = [];
      const legacyTextFiles: Record<string, string> = Object.create(null);
      for (const name of names) {
        if (!/\.(?:ui|logic|html?|m?js|jsx|ts|tsx)$/i.test(name)) continue;
        const text = archive.readText(name);
        if (text) {
          uiSources.push(text);
          legacyTextFiles[name] = text;
        }
      }
      const combined = uiSources.join('\n');
      const tiers = new Set<ZippEngineTier>();
      const syntheticScript = [{ id: 0, kind: 'module' as const, language: 'javascript' as const, code: combined, defer: false, async: false, originPath: archive.manifest.main }];
      tiers.add(selectEngineTier(syntheticScript, legacyTextFiles, archive.manifest.pythonPackages));
      if (archive.manifest.backend) {
        const rt = archive.manifest.backend.runtime;
        const bTier: ZippEngineTier =
          rt === 'rust' ? 'rust' : rt === 'php' ? 'php' : rt === 'typescript' ? 'typescript' : rt === 'python' ? 'python' : 'javascript';
        tiers.add(bTier);
        needs.backendTier = bTier;
      }
      if (archive.manifest.backend || (archive.manifest.databases && archive.manifest.databases.length > 0)) {
        needs.sqlite = true;
      }
      needs.tiers = [...tiers];
      const exts: string[] = [];
      if (/<Scene3D\b|softn-scene3d/i.test(combined)) {
        needs.three = true;
        exts.push('softn-scene3d');
      }
      if (/<TileMap\b|softn-tilemap/i.test(combined)) exts.push('softn-tilemap');
      if (/<PixelCanvas\b|softn-pixelcanvas/i.test(combined)) exts.push('softn-pixelcanvas');
      if (/<PanView\b|softn-panview/i.test(combined)) exts.push('softn-panview');
      if (/<FileChooser\b|softn-filechooser/i.test(combined)) exts.push('softn-filechooser');
      if (/<Microphone\b|softn-microphone/i.test(combined)) exts.push('softn-microphone');
      if (/<(?:Line|Bar|Pie|Area|Radar)?Chart\b|<Sparkline\b|softn-chart/i.test(combined)) exts.push('softn-chart');
      if (/<DataGrid\b|softn-datagrid/i.test(combined)) exts.push('softn-datagrid');
      needs.extensions = exts;
      const perms = archive.permissions.permissions;
      if (perms) {
        for (const cap of DEVICE_CAPS) {
          const entry = (perms as Record<string, { enabled?: boolean } | undefined>)[cap];
          if (entry?.enabled) {
            needs.device = true;
            break;
          }
        }
      }
      return needs;
    }

    const campaign = archive.isStudioCampaign;
    const names = archive.names().filter((name) => archive.isFrontendPath(name));
    // Text only, and only what is read as text: a picture is not inflated to be looked through.
    const textFiles: Record<string, string> = Object.create(null);
    for (const name of names) {
      if (!TEXT_FILE.test(name) || (campaign && studioHostFile(name))) continue;
      const text = archive.readText(name);
      if (text !== null) textFiles[name] = text;
    }

    const tiers = new Set<ZippEngineTier>();
    const pages = names.filter((name) => /\.html?$/i.test(name));
    for (const page of pages.length > 0 ? pages : [archive.manifest.main]) {
      const html = textFiles[page] ?? archive.readText(page);
      if (html === null || html === undefined) continue;
      const prepared = prepareHtmlDocument(html, page, archive, archive.permissions, false);
      tiers.add(selectEngineTier(prepared.scripts, textFiles, archive.manifest.pythonPackages));
    }
    if (archive.manifest.backend) {
      const rt = archive.manifest.backend.runtime;
      const bTier: ZippEngineTier =
        rt === 'rust' ? 'rust' : rt === 'php' ? 'php' : rt === 'typescript' ? 'typescript' : rt === 'python' ? 'python' : 'javascript';
      tiers.add(bTier);
      needs.backendTier = bTier;
      if (tiers.size === 1) tiers.add('lite');
    }
    if (archive.manifest.backend || (archive.manifest.databases && archive.manifest.databases.length > 0)) {
      needs.sqlite = true;
    }
    const scripts = Object.entries(textFiles).filter(([name]) => SCRIPT_FILE.test(name));
    if (campaign) {
      // The home page can run on a different tier from its levels. Offline
      // installation inspects the actual embedded scripts, never downloads
      // external levels, and never opens their dormant SDKs or model data.
      const runtime = selectEngineTier([], { 'sdk.js': textFiles['sdk.js'] ?? '' });
      for (const path of embeddedStudioPaths(archive)) {
        try {
          const child = inspectStudioLevel(archive, path);
          if (!child) continue;
          const tier = selectEngineTier([], { [child.script]: child.code });
          tiers.add(tier === 'lite' ? runtime : tier);
          scripts.push([path + '/' + child.script, child.code]);
          if (child.models) needs.models = true;
        } catch {
          // A broken route is reported on selection and must not prevent
          // the rest of the game from being installed.
        }
      }
    }
    needs.tiers = [...tiers];
    const hasBundledThree = (text: string) => text.includes('THREE.WebGLRenderer') && text.includes('isWebGLRenderer');
    needs.three = scripts.some(([, text]) => IMPORTS_THREE.test(text) || hasBundledThree(text));
    needs.models ||= names.some((name) => MODEL_FILE.test(name));
    needs.extensions = BUILT_IN_EXTENSIONS.filter((tag) => scripts.some(([, text]) => text.includes(tag)));

    const workerFeatures: string[] = [];
    if(needs.three && (archive.has('studio-render.json') || (archive.has('sdk.js') && archive.has('scene.json'))))
      workerFeatures.push('webgpu');
    const hasJsx = scripts.some(([name]) => /\.(?:jsx|tsx)$/i.test(name));
    if (needs.three || scripts.some(([, text]) => USES_WEBGL.test(text))) workerFeatures.push('webgl');
    if (scripts.some(([, text]) => USES_IDB.test(text))) workerFeatures.push('indexeddb');
    if (hasJsx) workerFeatures.push('jsx');
    if (hasJsx || scripts.some(([, text]) => USES_REACT.test(text))) workerFeatures.push('react');
    if (scripts.some(([, text]) => USES_WORKER.test(text))) workerFeatures.push('worker');
    if (needs.three || scripts.some(([, text]) => USES_VENDORS.test(text))) workerFeatures.push('vendors');
    if (workerFeatures.length > 0) needs.workerFeatures = workerFeatures;
    if (scripts.some(([, text]) => USES_WASM.test(text))) needs.wasm = true;
    if (archive.requestedCapabilities.some((cap) => DEVICE_CAPS.has(cap))) needs.device = true;

    // Detect embedded sibling extension binaries (e.g. `.swf`, `.exe`, `.apk`, `.ipa`,
    // `.xlsx`, `.accdb`, `.pbip.zip`, `.bi.json`) or nested `.softn` extension bundles inside
    // a web app archive (such as a Flash arcade, Office portal, or analytics dashboard).
    const NESTED_ARCHIVE = /\.(?:softn|zip)$/i;
    const detectedRuntimes = new Set<ExtensionRuntimeId>();
    const detectedModules: Partial<Record<ExtensionRuntimeId, Set<string>>> = {};
    const addMod = (id: ExtensionRuntimeId, mod: string) => {
      let set = detectedModules[id];
      if (!set) {
        set = new Set();
        detectedModules[id] = set;
      }
      set.add(mod);
    };
    const binaryCandidates = names.filter((n) => DIRECT_EXTENSION_BINARY_RE.test(n)).slice(0, 64);
    let inspectFn: ((bytes: Uint8Array, fileName?: string) => import('./runtimes/sniff').BinarySignatureInspection) | null = null;
    const getInspector = async () => {
      if (!inspectFn) {
        inspectFn = (await import('./runtimes/sniff')).inspectGuestBinaryFormat;
      }
      return inspectFn;
    };
    if (binaryCandidates.length > 0) {
      const inspect = await getInspector();
      for (const binName of binaryCandidates) {
        const b = archive.readBytes(binName);
        if (!b || b.byteLength < 8) continue;
        const info = inspect(b, binName);
        if (info.detected && info.runtimeId && !info.encrypted) {
          detectedRuntimes.add(info.runtimeId);
          for (const m of info.optionalModules ?? []) addMod(info.runtimeId, m);
        }
      }
    }
    const nestedCandidates = names.filter((n) => NESTED_ARCHIVE.test(n) && !(campaign && studioHostFile(n))).slice(0, 16);
    for (const nestName of nestedCandidates) {
      const b = archive.readBytes(nestName);
      if (!b || b.byteLength < 22 || b.byteLength > 64 * 1024 * 1024) continue;
      try {
        const child = await ContainerArchive.open(b);
        try {
          if (child.manifest.mode === 'extension' && child.manifest.applicationRuntime) {
            const cid = child.manifest.applicationRuntime.id;
            detectedRuntimes.add(cid);
            for (const m of child.manifest.applicationRuntime.optionalModules ?? []) addMod(cid, m);
          }
        } finally {
          child.dispose();
        }
      } catch {
        // Non-SoftN ZIP (e.g. `.pbip.zip`, `access-bundle.zip`, `vba-project.zip`) — inspect by structural signature.
        const inspect = await getInspector();
        const info = inspect(b, nestName);
        if (info.detected && info.runtimeId && !info.encrypted) {
          detectedRuntimes.add(info.runtimeId);
          for (const m of info.optionalModules ?? []) addMod(info.runtimeId, m);
        }
      }
    }
    if (detectedRuntimes.size > 0) {
      needs.applicationRuntimes = [...detectedRuntimes].sort();
      const modOut: Partial<Record<ExtensionRuntimeId, string[]>> = {};
      for (const [k, s] of Object.entries(detectedModules)) {
        if (s && s.size > 0) {
          modOut[k as ExtensionRuntimeId] = [...s].sort();
        }
      }
      if (Object.keys(modOut).length > 0) needs.extensionOptionalModules = modOut;
    }
    return needs;
  } finally {
    archive.dispose();
  }
}

/**
 * Load, and so let a service worker keep, the parts of the container that are fetched when an
 * app first needs them. Resolves with the names of the ones that did not arrive.
 *
 * `hostThree` is the embedding app's own Three.js, as given to `mountSoftNContainer`; without
 * it the copy in the runtime folder (`vendor/three.js`) is the one a scene would load.
 */
export async function preloadContainerFeatures(
  needs: Pick<ContainerRuntimeNeeds, 'three' | 'models' | 'extensions' | 'sqlite' | 'device' | 'wasm'>,
  options: { runtimeUrl?: string; hostThree?: () => Promise<unknown>; hostGltfLoader?: () => Promise<unknown> } = {}
): Promise<string[]> {
  // An app's sounds are played by a part of its own (softn-app.ts), whatever the app is.
  const wanted: Array<[string, () => Promise<unknown>]> = [['sound', () => import('./audio-host')]];
  const base = (options.runtimeUrl ?? '/runtime/').replace(/\/?$/, '/');
  if (needs.three) {
    wanted.push(['3D scenes', () => import('./vendor/webgl-scene-host')]);
    wanted.push(['Three.js', options.hostThree ?? (() => import(/* @vite-ignore */ `${base}vendor/three.js`))]);
    if (needs.models) {
      const loadGltfFromFolder = () => import(/* @vite-ignore */ `${base}vendor/gltf-loader.js`);
      wanted.push([
        'the model loader',
        options.hostGltfLoader
          ? () => options.hostGltfLoader!().catch(loadGltfFromFolder)
          : () =>
              loadGltfFromFolder().catch((err) => {
                if (typeof __SOFTN_INLINE_WORKER__ === 'undefined' || __SOFTN_INLINE_WORKER__) {
                  return import('three/examples/jsm/loaders/GLTFLoader.js');
                }
                throw err;
              }),
      ]);
    }
  }
  if (needs.sqlite) {
    wanted.push(['local-backend', () => import('./local-backend-transport')]);
  }
  if (needs.wasm) {
    // The chunk of the calls, and the one that starts a module.
    wanted.push(['WebAssembly', () => import('./wasm-apps').then((mod) => mod.preloadWasmHost())]);
  }
  if (needs.device) {
    wanted.push(['device-bridge', () => import('./device-bridge')]);
  }
  let queuedLegacyElements = false;
  for (const tag of needs.extensions) {
    if (tag === 'softn-chart') wanted.push([tag, () => import('./ui-extensions/chart')]);
    else if (tag === 'softn-datagrid') wanted.push([tag, () => import('./ui-extensions/datagrid')]);
    else if (
      tag === 'softn-scene3d' ||
      tag === 'softn-tilemap' ||
      tag === 'softn-pixelcanvas' ||
      tag === 'softn-panview' ||
      tag === 'softn-filechooser' ||
      tag === 'softn-microphone'
    ) {
      if (!queuedLegacyElements) {
        queuedLegacyElements = true;
        wanted.push(['legacy-elements', () => import('./ui-extensions/legacy-elements-impl.js')]);
      }
      if (tag === 'softn-scene3d') {
        wanted.push(['scene3d-engine', () => import(/* @vite-ignore */ `${base}vendor/scene3d-engine.js`)]);
        wanted.push(['Three.js', () => import(/* @vite-ignore */ `${base}vendor/three.js`)]);
        wanted.push(['the model loader', () => import(/* @vite-ignore */ `${base}vendor/gltf-loader.js`)]);
      }
    }
  }
  const missing: string[] = [];
  await Promise.all(
    wanted.map(([name, load]) =>
      load().then(
        () => undefined,
        () => {
          missing.push(name);
        }
      )
    )
  );
  return missing.sort();
}
