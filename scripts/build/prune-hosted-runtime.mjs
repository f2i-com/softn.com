/**
 * Prune unused optional runtime libraries and WASM engines from a concrete
 * standalone hosted SoftN app deployment (`template: false`).
 *
 * Template deployments (and the multi-app /play/ shell) keep every optional
 * library available for dynamic on-demand loading. When packaging one known
 * app into its own standalone deployment, we already have its full client
 * archive and manifest, so unused heavy assets (Three.js + 19 JSM loaders,
 * zxing QR decoder WASM, Torch WASM, AI/GGUF workers, unused ZIPP engine tiers,
 * unused worker-chunks, classic/container runtime halves) can be omitted
 * safely with zero risk to runtime behavior.
 */

import zlib from 'node:zlib';
import { threeAddonChunks } from './on-demand-chunks.mjs';

const MAX_NESTED_ZIP_ENTRIES = 2048;
// A bundler's one script is often over a megabyte. What is over these is not
// passed over in silence: the archive counts as not read, and nothing is pruned.
const MAX_NESTED_ENTRY_BYTES = 4 * 1024 * 1024;
const MAX_NESTED_TOTAL_DECOMPRESSED_BYTES = 24 * 1024 * 1024;
const MAX_NESTED_COMPRESSION_RATIO = 100;

/**
 * Bounded Central Directory ZIP reader for inspecting nested `.softn`/`.zip` archives
 * without risking ZIP bombs, prototype pollution, or unbounded memory usage.
 *
 * Null for what is not a zip archive. `complete` is false when the archive, or
 * a file of it that says what an app needs, was left unread.
 */
function readBoundedNestedZip(raw) {
  const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  if (buf.length < 22) return null;
  const minEocd = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minEocd; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buf.length) {
        eocdOffset = i;
        break;
      }
    }
  }
  if (eocdOffset < 0) return null;
  const unread = { allNames: [], extracted: Object.create(null), complete: false };
  const disk = buf.readUInt16LE(eocdOffset + 4);
  const cdDisk = buf.readUInt16LE(eocdOffset + 6);
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (
    disk !== 0 ||
    cdDisk !== 0 ||
    totalEntries === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff ||
    totalEntries > MAX_NESTED_ZIP_ENTRIES ||
    cdOffset + cdSize > eocdOffset
  ) {
    return unread;
  }

  const allNames = [];
  const extracted = Object.create(null);
  let totalDecompressed = 0;
  let complete = true;
  let pos = cdOffset;
  const cdEnd = cdOffset + cdSize;

  for (let idx = 0; idx < totalEntries && pos + 46 <= cdEnd; idx++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) return unread;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const nextPos = pos + 46 + nameLen + extraLen + commentLen;
    if (nextPos > cdEnd) return unread;
    const rawName = buf.toString('utf8', pos + 46, pos + 46 + nameLen).replace(/\\/g, '/').replace(/^\/+/, '');
    pos = nextPos;

    if (!rawName || rawName.endsWith('/') || rawName.startsWith('__MACOSX/')) continue;
    if (rawName.split('/').some((seg) => seg === '..' || seg === '.')) continue;
    allNames.push(rawName);

    const shouldExtract =
      /(?:^|\/)(?:manifest|permission)\.json$/i.test(rawName) || TEXT_EXT_RE.test(rawName);
    if (!shouldExtract) continue;
    // Until it is read: each `continue` below leaves the file out.
    const readBefore = complete;
    complete = false;
    if (uncompSize > MAX_NESTED_ENTRY_BYTES) continue;
    if (compSize === 0xffffffff || uncompSize === 0xffffffff) continue;
    if (uncompSize > 64 * 1024 && (compSize === 0 || uncompSize / compSize > MAX_NESTED_COMPRESSION_RATIO)) {
      continue;
    }
    if (totalDecompressed + uncompSize > MAX_NESTED_TOTAL_DECOMPRESSED_BYTES) continue;
    if (localOffset + 30 > cdOffset || buf.readUInt32LE(localOffset) !== 0x04034b50) continue;
    const lhNameLen = buf.readUInt16LE(localOffset + 26);
    const lhExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lhNameLen + lhExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > cdOffset) continue;

    try {
      let data;
      if (method === 0) {
        data = buf.subarray(dataStart, dataEnd);
      } else if (method === 8) {
        data = zlib.inflateRawSync(buf.subarray(dataStart, dataEnd), {
          maxOutputLength: MAX_NESTED_ENTRY_BYTES,
        });
      } else {
        continue;
      }
      if (data.length > MAX_NESTED_ENTRY_BYTES) continue;
      if (totalDecompressed + data.length > MAX_NESTED_TOTAL_DECOMPRESSED_BYTES) continue;
      totalDecompressed += data.length;
      extracted[rawName] = data;
      complete = readBefore;
    } catch {
      // Ignore corrupt or over-budget nested entries.
    }
  }

  return { allNames, extracted, complete };
}

const ALLOWLISTED_EXT_RUNTIMES = new Set([
  'zipp-dotnet',
  'zipp-flash',
  'zipp-android',
  'zipp-ios',
  'zipp-bi',
  'zipp-office',
]);
const EXT_BINARY_RUNTIME_MAP = [
  [/\.(?:swf|zbc)$/i, 'zipp-flash'],
  [/\.(?:exe|dll)$/i, 'zipp-dotnet'],
  [/\.(?:apk|dex|jar)$/i, 'zipp-android'],
  [/\.ipa$/i, 'zipp-ios'],
  [/\.(?:xlsx|xlsm|xlsb|xls|mdb|accdb|bas|cls|vba)$/i, 'zipp-office'],
  [/\.(?:pbip\.zip|pbip|pbix|pbit|bi\.json)$/i, 'zipp-bi'],
];

function detectExtRuntimeByFilename(name) {
  for (const [re, id] of EXT_BINARY_RUNTIME_MAP) {
    if (re.test(name)) return id;
  }
  return null;
}

function toUint8Array(data) {
  if (data instanceof Uint8Array) return data;
  if (typeof data === 'string') return Buffer.from(data, 'utf8');
  return null;
}

const TEXT_EXT_RE = /\.(?:html?|ui|logic|js|mjs|cjs|ts|tsx|mts|jsx|vue|py|json|css|svg)$/i;
const PRIVATE_PREFIX_RE = /^(?:server|backend|private)\//i;

const NEEDS_FULL_JAVASCRIPT_RE =
  /\b(?:Intl|Temporal)\b|\.(?:toLocale(?:String|DateString|TimeString|UpperCase|LowerCase)|localeCompare)\b/;
const USES_THREE_RE =
  /\b(?:THREE\s*\.\s*[A-Z]|GLTFLoader|OrbitControls|OBJLoader|FBXLoader|STLLoader|WebGLRenderer|isWebGLRenderer|Scene3D|SceneAnchor)\b|['"](?:three(?:\/[^'"]*)?|softn-vendor:three)['"]|\.(?:glb|gltf)\b/;
const USES_WEBGL_RE =
  /\b(?:webgl2?|experimental-webgl|WebGLRenderingContext|WebGL2RenderingContext|WebGLRenderer)\b|['"](?:three(?:\/[^'"]*)?|softn-vendor:three|babylonjs|@babylonjs\/core|pixi\.js|regl|twgl\.js|playcanvas)['"]|getContext\s*\(\s*(?!['"]2d['"])/;
const USES_IDB_RE =
  /\b(?:indexedDB|webkitIndexedDB|mozIndexedDB|IDBFactory|IDBKeyRange|IDBDatabase|IDBRequest|IDBTransaction|IDBObjectStore|IDBIndex|IDBCursor|Dexie|localforage|openDB)\b|['"](?:idb|dexie|localforage)['"]/;
const USES_REACT_VENDOR_RE =
  /['"](?:react|react-dom(?:\/client)?|react\/jsx(?:-dev)?-runtime|softn-vendor:react[^'"]*)['"]/;
const USES_WORKER_SCOPE_RE = /\b(?:new\s+Worker|SharedWorker)\s*\(/;
const USES_TORCH_RE = /\b(?:import\s+torch|from\s+torch)\b/;
const USES_AI_RE = /\b(?:softn\.ai|window\.ai|gguf|model-worker|webgpu)\b/i;
const USES_SYNC_RE = /\b(?:softn\.sync|xdb-sync|serverSync|syncServer|Y\.Doc)\b/;
const USES_WASM_RE = /\b(?:softn\.wasm|WasmApp|WebAssembly)\b/i;

const CLASSIC_FEATURE_TAG_PATTERNS = {
  charts: /<(?:LineChart|BarChart|PieChart|AreaChart|RadarChart|GaugeChart)\b/i,
  editors: /<(?:CodeEditor|MarkdownEditor|RichTextEditor)\b/i,
  smart: /<(?:SmartGrid|SmartView|SmartForm|SmartStats|SmartCards|SmartList|SmartTimeline)\b/i,
  media: /<(?:Camera|Microphone|AudioStream|QRCode)\b/i,
  animation: /<(?:AnimatedBox|AnimatedNumber|Marquee|Typewriter|Draggable|SortableList|PanView|Sprite|TileMap)\b/i,
  pickers: /<(?:DatePicker|ColorPicker)\b/i,
  games: /<(?:PixelGrid|PixelCanvas|DPad|Controls)\b/i,
  wasm: /<WasmApp\b/i,
};

const CLASSIC_ONLY_CHUNKS = [
  'UiApplicationSurface',
  'charts',
  'editors',
  'smart',
  'media',
  'qr-reader',
  'animation',
  'pickers',
  'games',
  'controls',
  'feedback',
  'data',
  'display',
  'navigation',
];

function readClientText(bytes) {
  if (typeof bytes === 'string') return bytes;
  return Buffer.from(bytes).toString('utf8');
}

function hasCapability(manifest, permissionsJson, cap) {
  if (Array.isArray(manifest?.capabilities) && manifest.capabilities.includes(cap)) return true;
  const perms = permissionsJson?.permissions ?? manifest?.permissions;
  if (perms && typeof perms === 'object' && perms[cap]) {
    if (perms[cap] === true) return true;
    if (typeof perms[cap] === 'object' && perms[cap].enabled !== false) return true;
  }
  return false;
}

/** Extract inline `<script>` tags and their MIME types from an HTML document. */
function extractInlineScripts(html) {
  const scripts = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1] || '';
    const typeMatch = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const type = (typeMatch?.[1] ?? typeMatch?.[2] ?? typeMatch?.[3] ?? '').trim().toLowerCase();
    scripts.push({ type, code: m[2] || '' });
  }
  return scripts;
}

function isPythonScriptType(type) {
  return type === 'text/python' || type === 'python';
}

function isTsScriptType(type) {
  return (
    type === 'text/typescript' ||
    type === 'module/ts' ||
    type === 'text/tsx' ||
    type === 'module/tsx'
  );
}

function isJsxScriptType(type) {
  return (
    type === 'text/jsx' ||
    type === 'module/jsx' ||
    type === 'text/tsx' ||
    type === 'module/tsx' ||
    type === 'text/babel'
  );
}

/**
 * Conservatively analyze what optional libraries, component features, and WASM
 * engines a concrete `.softn` client archive needs. When uncertain, returns
 * `true` so nothing required is ever pruned.
 *
 * @param {Record<string, any>} manifest
 * @param {Record<string, Uint8Array | Buffer | string>} clientFiles
 * @param {{ remoteHostedBackend?: boolean }} [options]
 */
export function analyzeHostedAppNeeds(manifest, clientFiles, options = {}) {
  const remoteHostedBackend = Boolean(options.remoteHostedBackend);
  const depth = typeof options._depth === 'number' ? options._depth : 0;
  const allClientNames = Object.keys(clientFiles || {});
  const names = allClientNames.filter((n) => !PRIVATE_PREFIX_RE.test(n));
  const mainEntry = typeof manifest?.main === 'string' ? manifest.main.replace(/^\/+/, '') : '';

  let permissionsJson = null;
  if (clientFiles?.['permission.json']) {
    try {
      permissionsJson = JSON.parse(readClientText(clientFiles['permission.json']));
    } catch {
      permissionsJson = null;
    }
  }

  const explicitV2Manifest =
    manifest?.format === 'web' ||
    manifest?.format === 'container' ||
    manifest?.engine === 2 ||
    manifest?.container === true ||
    Boolean(manifest?.backend) ||
    Boolean(manifest?.ssrEntry) ||
    String(manifest?.backend?.mode ?? '').toLowerCase() === 'ssr';
  const LEGACY_SOFTN_MARKUP_RE =
    /<(?:App|logic)\b|<data\b[^>]*>\s*<collection\b|<import\s+[A-Za-z_$][\w$]*\s+from\s*=|^\s*#(?:if|each)\b/im;

  const manifestAppRuntime =
    manifest?.applicationRuntime &&
    typeof manifest.applicationRuntime === 'object' &&
    typeof manifest.applicationRuntime.id === 'string' &&
    ALLOWLISTED_EXT_RUNTIMES.has(manifest.applicationRuntime.id)
      ? manifest.applicationRuntime.id
      : null;
  const applicationRuntimes = new Set();
  if (manifestAppRuntime) applicationRuntimes.add(manifestAppRuntime);
  for (const name of names) {
    const extId = detectExtRuntimeByFilename(name);
    if (extId) applicationRuntimes.add(extId);
  }
  const nestedChildNeeds = [];
  // True once an app inside this one was not read whole: what it needs is not known.
  let unreadNestedApp = false;
  const isNestedApp = (name) => /\.softn$/i.test(name);
  if (depth >= 1) {
    unreadNestedApp = names.some(isNestedApp);
  } else {
    const allNestedArchiveNames = names.filter((n) => /\.(?:softn|zip)$/i.test(n));
    const nestedArchiveNames = allNestedArchiveNames.slice(0, 16);
    unreadNestedApp = allNestedArchiveNames.slice(16).some(isNestedApp);
    for (const nestName of nestedArchiveNames) {
      const raw = toUint8Array(clientFiles[nestName]);
      if (!raw || raw.byteLength < 22) continue;
      if (raw.byteLength > 64 * 1024 * 1024) {
        unreadNestedApp ||= isNestedApp(nestName);
        continue;
      }
      // Must begin with ZIP local file header or EOCD signature.
      if (raw[0] !== 0x50 || raw[1] !== 0x4b) continue;
      const parsedZip = readBoundedNestedZip(raw);
      if (!parsedZip) continue;
      if (!parsedZip.complete) unreadNestedApp ||= isNestedApp(nestName);
      for (const innerName of parsedZip.allNames) {
        const nestedExtId = detectExtRuntimeByFilename(innerName);
        if (nestedExtId) applicationRuntimes.add(nestedExtId);
      }
      // Unwrap optional single top-level wrapper folder when manifest.json sits one level deep.
      let prefix = '';
      if (!parsedZip.extracted['manifest.json']) {
        const topDirs = new Set(parsedZip.allNames.map((n) => (n.includes('/') ? n.slice(0, n.indexOf('/') + 1) : '')));
        if (topDirs.size === 1) {
          const [only] = topDirs;
          if (only && parsedZip.extracted[`${only}manifest.json`]) prefix = only;
        }
      }
      const childFiles = Object.create(null);
      for (const innerName of parsedZip.allNames) {
        const rel = prefix && innerName.startsWith(prefix) ? innerName.slice(prefix.length) : innerName;
        if (!rel) continue;
        childFiles[rel] = parsedZip.extracted[innerName] ?? new Uint8Array(0);
      }
      let childManifest = null;
      if (childFiles['manifest.json'] && childFiles['manifest.json'].length > 0) {
        try {
          childManifest = JSON.parse(Buffer.from(childFiles['manifest.json']).toString('utf8').replace(/^\uFEFF/, ''));
        } catch {
          childManifest = null;
        }
      }
      if (childManifest && typeof childManifest === 'object' && !Array.isArray(childManifest)) {
        const childRt = childManifest?.applicationRuntime?.id;
        if (typeof childRt === 'string' && ALLOWLISTED_EXT_RUNTIMES.has(childRt)) {
          applicationRuntimes.add(childRt);
        }
        // Nested `.softn` apps run locally in the browser container even when the parent uses a remote backend.
        if (nestName.toLowerCase().endsWith('.softn')) {
          nestedChildNeeds.push(
            analyzeHostedAppNeeds(childManifest, childFiles, { remoteHostedBackend: false, _depth: depth + 1 })
          );
        }
      }
    }
  }

  let hasUiPages = /\.ui$/i.test(mainEntry);
  const isStandaloneExtension =
    Boolean(manifestAppRuntime) &&
    !hasUiPages &&
    !/\.html?$/i.test(mainEntry) &&
    !names.some((n) => /\.html?$/i.test(n));
  let hasHtmlPages = /\.html?$/i.test(mainEntry) || (explicitV2Manifest && !isStandaloneExtension);
  let hasPythonVfs = manifest?.runtime === 'python';
  let hasTypeScriptVfs = false;
  let hasJsx = false;
  let hasWasmFile = false;
  let hasGlbOrGltf = false;
  let hasZeroConfigSqlite = false;
  let hasZeroConfigPhp = false;
  let hasZeroConfigRust = false;
  let hasZeroConfigJs = false;
  let hasZeroConfigTs = false;
  let hasZeroConfigPython = false;
  let vfsNeedsFullJs = false;

  const uiTexts = [];
  const htmlPages = [];
  const scriptTexts = [];
  const allTexts = [];

  // Check zero-config browser-local backend/database files across ALL client entries when
  // `!remoteHostedBackend`, matching `packages/@softn/container/src/archive.ts` discovery rules
  // so stray files (e.g. a root `contact.php` beside `index.html`, or a bare `Cargo.toml`)
  // never falsely trigger backend engine reuse and prune needed frontend JS WASM engines.
  const hasExplicitBackend = Boolean(manifest?.backend) || Boolean(manifest?.server);
  if (!remoteHostedBackend) {
    const exactNames = new Set(allClientNames);
    for (const name of allClientNames) {
      const lower = name.toLowerCase();
      if (
        /\.(?:db|sqlite|sqlite3)$/i.test(lower) ||
        lower === 'schema.sql' ||
        lower.endsWith('/schema.sql') ||
        lower === 'seed.sql' ||
        lower.endsWith('/seed.sql') ||
        /^(?:db|database|migrations)\/[^/]+\.(?:json|sql)$/.test(lower)
      ) {
        hasZeroConfigSqlite = true;
      }
    }
    if (!hasExplicitBackend) {
      const rustEntry = ['server/src/main.rs', 'backend/src/main.rs', 'src/main.rs'].find((p) =>
        exactNames.has(p)
      );
      const hasRootHtml = exactNames.has('index.html') || exactNames.has('app.html');
      if (rustEntry) {
        hasZeroConfigRust = true;
      } else if (
        !hasRootHtml &&
        (exactNames.has('index.php') || allClientNames.some((n) => !n.includes('/') && /\.php$/i.test(n)))
      ) {
        hasZeroConfigPhp = true;
      } else {
        const phpBackendEntry =
          ['backend/index.php', 'server/index.php', 'api/index.php'].find((p) => exactNames.has(p)) ??
          allClientNames.find((n) => /^api\/[^/]+\.php$/i.test(n));
        const tsBackendEntry = [
          'backend/server.ts',
          'backend/index.ts',
          'server/index.ts',
          'server/server.ts',
        ].find((p) => exactNames.has(p));
        const jsBackendEntry = [
          'backend/server.js',
          'backend/index.js',
          'server/index.js',
          'server/server.js',
        ].find((p) => exactNames.has(p));
        const pyBackendEntry = ['backend/app.py', 'backend/server.py', 'server/app.py'].find((p) =>
          exactNames.has(p)
        );
        if (phpBackendEntry) hasZeroConfigPhp = true;
        else if (tsBackendEntry) hasZeroConfigTs = true;
        else if (jsBackendEntry) hasZeroConfigJs = true;
        else if (pyBackendEntry) hasZeroConfigPython = true;
      }
    }
  }

  for (const name of names) {
    const lower = name.toLowerCase();
    if (lower.endsWith('.ui')) hasUiPages = true;
    if (lower.endsWith('.html') || lower.endsWith('.htm')) hasHtmlPages = true;
    if (lower.endsWith('.py')) hasPythonVfs = true;
    if (/\.(?:ts|tsx|mts)$/i.test(lower)) hasTypeScriptVfs = true;
    if (/\.(?:jsx|tsx)$/i.test(lower)) hasJsx = true;
    if (lower.endsWith('.wasm')) hasWasmFile = true;
    if (lower.endsWith('.glb') || lower.endsWith('.gltf')) hasGlbOrGltf = true;
    if (/\.(?:db|sqlite|sqlite3)$/i.test(lower) || lower === 'schema.sql' || lower.endsWith('/schema.sql')) {
      hasZeroConfigSqlite = true;
    }

    if (TEXT_EXT_RE.test(lower)) {
      const txt = readClientText(clientFiles[name]);
      allTexts.push(txt);
      if (lower.endsWith('.ui')) {
        uiTexts.push(txt);
        if (NEEDS_FULL_JAVASCRIPT_RE.test(txt)) vfsNeedsFullJs = true;
      }
      if (lower.endsWith('.html') || lower.endsWith('.htm')) {
        htmlPages.push(txt);
        if (!explicitV2Manifest && LEGACY_SOFTN_MARKUP_RE.test(txt)) {
          hasUiPages = true;
          uiTexts.push(txt);
          if (NEEDS_FULL_JAVASCRIPT_RE.test(txt)) vfsNeedsFullJs = true;
        }
      } else if (/\.(?:js|mjs|cjs|jsx|ts|tsx|mts|vue|py|logic)$/i.test(lower)) {
        scriptTexts.push(txt);
        if (/\.(?:js|mjs|cjs|jsx|vue|logic)$/i.test(lower) && NEEDS_FULL_JAVASCRIPT_RE.test(txt)) {
          vfsNeedsFullJs = true;
        }
      }
    }
  }

  // Compute Container v2 engine tiers PER HTML page (matching zipp-loader.ts selectEngineTier),
  // inspecting only inline <script> blocks + VFS script modules so prose words like "Intl"
  // in HTML/JSON/CSS never drop the lite engine!
  const containerTiers = new Set();
  let anyPagePython = hasPythonVfs;
  let anyPageTs = hasTypeScriptVfs;

  const pythonPackages = [
    ...(Array.isArray(manifest?.python?.packages) ? manifest.python.packages : []),
    ...(Array.isArray(manifest?.config?.python?.packages) ? manifest.config.python.packages : []),
    ...(Array.isArray(manifest?.packages) ? manifest.packages : []),
  ];

  if (hasHtmlPages) {
    const pagesToCheck = htmlPages.length > 0 ? htmlPages : [''];
    for (const html of pagesToCheck) {
      let pagePython = hasPythonVfs;
      let pageTs = hasTypeScriptVfs;
      let pageFullJs = vfsNeedsFullJs;
      for (const s of extractInlineScripts(html)) {
        scriptTexts.push(s.code);
        if (isPythonScriptType(s.type)) pagePython = true;
        else if (isTsScriptType(s.type)) pageTs = true;
        if (isJsxScriptType(s.type)) hasJsx = true;
        if (NEEDS_FULL_JAVASCRIPT_RE.test(s.code)) pageFullJs = true;
      }
      if (pagePython) anyPagePython = true;
      if (pageTs) anyPageTs = true;
      if (pagePython) containerTiers.add('python');
      else if (pageTs) containerTiers.add('typescript');
      else if (pageFullJs) containerTiers.add('javascript');
      else containerTiers.add('lite');
    }
  }

  const combinedText = allTexts.join('\n');
  const combinedScripts = scriptTexts.join('\n');
  const combinedUi = uiTexts.join('\n');
  const classicMarkup = [combinedUi, ...htmlPages].join('\n');

  const backendRuntime = String(manifest?.backend?.runtime ?? manifest?.backend?.type ?? manifest?.server?.runtime ?? '').toLowerCase();
  const hasEmbeddedBackend =
    !remoteHostedBackend &&
    (Boolean(manifest?.backend) ||
      Boolean(manifest?.server) ||
      hasZeroConfigPhp ||
      hasZeroConfigRust ||
      hasZeroConfigJs ||
      hasZeroConfigTs ||
      hasZeroConfigPython);
  const usesBrowserPhpBackend =
    !remoteHostedBackend && (backendRuntime === 'php' || hasZeroConfigPhp);
  const usesBrowserRustBackend =
    !remoteHostedBackend && (backendRuntime === 'rust' || hasZeroConfigRust);
  const usesBrowserTsBackend =
    !remoteHostedBackend &&
    (backendRuntime === 'typescript' || backendRuntime === 'ts' || hasZeroConfigTs);
  const usesContainerSqlite =
    hasEmbeddedBackend ||
    /\bsoftn:sqlite\b/i.test(combinedText) ||
    hasCapability(manifest, permissionsJson, 'sqlite-workspace') ||
    (!remoteHostedBackend && (
      (Array.isArray(manifest?.databases) && manifest.databases.length > 0) ||
      hasZeroConfigSqlite ||
      hasCapability(manifest, permissionsJson, 'sqlite')
    ));

  // When a remote hosted backend serves dynamic SSR HTML (templates live on the server and were
  // stripped from clientFiles), keep standard frontend runtime chunks so SSR pages have every
  // container feature they may render, while still dropping browser-side backend WASM engines.
  const isDynamicRemoteSsr =
    remoteHostedBackend &&
    htmlPages.length === 0 &&
    !hasUiPages &&
    (manifest?.backend?.mode === 'ssr' ||
      Boolean(manifest?.ssrEntry) ||
      Boolean(manifest?.backend) ||
      Boolean(manifest?.server));

  const usesThree = isDynamicRemoteSsr || hasGlbOrGltf || USES_THREE_RE.test(combinedText) || /\bsoftn-scene3d\b/i.test(combinedText);
  const usesWebgl = isDynamicRemoteSsr || usesThree || USES_WEBGL_RE.test(combinedScripts) || USES_WEBGL_RE.test(combinedUi);
  const usesQrScanner =
    /<QRReader\b/i.test(classicMarkup) ||
    hasCapability(manifest, permissionsJson, 'qr');
  const usesTorch = pythonPackages.includes('torch') || USES_TORCH_RE.test(combinedScripts);
  const usesAi = hasCapability(manifest, permissionsJson, 'ai') || USES_AI_RE.test(combinedText);
  const usesSync = hasCapability(manifest, permissionsJson, 'sync') || USES_SYNC_RE.test(combinedText);
  const usesWasm = hasWasmFile || USES_WASM_RE.test(combinedText);
  const usesWorkerScope = isDynamicRemoteSsr || USES_WORKER_SCOPE_RE.test(combinedScripts);
  const usesIndexedDb = isDynamicRemoteSsr || usesWorkerScope || USES_IDB_RE.test(combinedScripts);
  const usesReactVendor = isDynamicRemoteSsr || hasJsx || USES_REACT_VENDOR_RE.test(combinedScripts);
  const usesContainerChart = isDynamicRemoteSsr || /<(?:Line|Bar|Pie|Area|Radar)?Chart\b|<Sparkline\b|\bsoftn-chart\b/i.test(combinedText);
  const usesContainerDatagrid = isDynamicRemoteSsr || /<DataGrid\b|\bsoftn-datagrid\b/i.test(combinedText);
  const usesContainerVendors =
    isDynamicRemoteSsr ||
    usesThree ||
    /['"](?:preact(?:\/[^'"]*)?|htm|marked|softn-vendor:(?:preact|htm|marked|three)[^'"]*)['"]/.test(combinedScripts);
  const usesDeviceBridge =
    isDynamicRemoteSsr ||
    ['camera', 'mic', 'qr', 'bluetooth', 'location', 'haptics', 'notifications', 'accel', 'clipboard'].some((cap) =>
      hasCapability(manifest, permissionsJson, cap)
    ) ||
    /\bsoftn\s*\.\s*(?:device|camera|bluetooth|location|haptics|notifications|clipboard)\b/i.test(combinedText);

  // Classic .ui optional component features (QRReader is in its own `qr-reader` chunk)
  const classicFeatures = {};
  for (const [feature, re] of Object.entries(CLASSIC_FEATURE_TAG_PATTERNS)) {
    classicFeatures[feature] = hasUiPages && re.test(combinedUi);
  }

  // When a browser-local PHP or Rust backend engine is loaded, softn-app.ts reuses that
  // already-compiled module for frontend `lite`/`javascript` tiers too!
  // Local JS, Python, or default-runtime backends rely on core's full engine (`hostedContainerOptions`).
  const browserBackendUsesCoreWasm =
    !remoteHostedBackend &&
    hasEmbeddedBackend &&
    !usesBrowserPhpBackend &&
    !usesBrowserRustBackend &&
    !usesBrowserTsBackend;
  const browserBackendReusesFrontendJs = usesBrowserPhpBackend || usesBrowserRustBackend;
  const containerNeedsLiteEngine =
    isDynamicRemoteSsr ||
    (hasHtmlPages && containerTiers.has('lite') && !browserBackendReusesFrontendJs) ||
    (hasUiPages && !anyPagePython && !hasTypeScriptVfs && !vfsNeedsFullJs);
  const containerNeedsTypescriptEngine =
    (hasHtmlPages && containerTiers.has('typescript')) ||
    (hasUiPages && hasTypeScriptVfs) ||
    usesBrowserTsBackend;
  const needsFullCoreWasm =
    isDynamicRemoteSsr ||
    (hasUiPages && (anyPagePython || vfsNeedsFullJs)) ||
    browserBackendUsesCoreWasm ||
    (hasHtmlPages &&
      (containerTiers.has('python') ||
        (containerTiers.has('javascript') && !browserBackendReusesFrontendJs)));

  const result = {
    hasUiPages,
    hasHtmlPages,
    hasPython: anyPagePython,
    hasTypeScript: anyPageTs,
    hasJsx,
    usesThree,
    usesWebgl,
    usesQrScanner,
    usesTorch,
    usesAi,
    usesSync,
    usesWasm,
    usesIndexedDb,
    usesReactVendor,
    usesWorkerScope,
    usesFullJs: containerTiers.has('javascript'),
    usesContainerChart,
    usesContainerDatagrid,
    usesContainerSqlite,
    hasEmbeddedBackend,
    usesBrowserPhpBackend,
    usesBrowserRustBackend,
    usesContainerVendors,
    usesDeviceBridge,
    classicFeatures,
    containerNeedsLiteEngine,
    containerNeedsTypescriptEngine,
    needsFullCoreWasm,
    applicationRuntime: manifestAppRuntime,
    applicationRuntimes: [...applicationRuntimes].sort(),
    unreadNestedApp,
  };

  for (const child of nestedChildNeeds) {
    result.unreadNestedApp = result.unreadNestedApp || child.unreadNestedApp;
    result.hasUiPages = result.hasUiPages || child.hasUiPages;
    result.hasHtmlPages = result.hasHtmlPages || child.hasHtmlPages;
    result.hasPython = result.hasPython || child.hasPython;
    result.hasTypeScript = result.hasTypeScript || child.hasTypeScript;
    result.hasJsx = result.hasJsx || child.hasJsx;
    result.usesThree = result.usesThree || child.usesThree;
    result.usesWebgl = result.usesWebgl || child.usesWebgl;
    result.usesQrScanner = result.usesQrScanner || child.usesQrScanner;
    result.usesTorch = result.usesTorch || child.usesTorch;
    result.usesAi = result.usesAi || child.usesAi;
    result.usesSync = result.usesSync || child.usesSync;
    result.usesWasm = result.usesWasm || child.usesWasm;
    result.usesIndexedDb = result.usesIndexedDb || child.usesIndexedDb;
    result.usesReactVendor = result.usesReactVendor || child.usesReactVendor;
    result.usesWorkerScope = result.usesWorkerScope || child.usesWorkerScope;
    result.usesFullJs = result.usesFullJs || child.usesFullJs;
    result.usesContainerChart = result.usesContainerChart || child.usesContainerChart;
    result.usesContainerDatagrid = result.usesContainerDatagrid || child.usesContainerDatagrid;
    result.usesContainerSqlite = result.usesContainerSqlite || child.usesContainerSqlite;
    result.hasEmbeddedBackend = result.hasEmbeddedBackend || child.hasEmbeddedBackend;
    result.usesBrowserPhpBackend = result.usesBrowserPhpBackend || child.usesBrowserPhpBackend;
    result.usesBrowserRustBackend = result.usesBrowserRustBackend || child.usesBrowserRustBackend;
    result.usesContainerVendors = result.usesContainerVendors || child.usesContainerVendors;
    result.usesDeviceBridge = result.usesDeviceBridge || child.usesDeviceBridge;
    result.containerNeedsLiteEngine = result.containerNeedsLiteEngine || child.containerNeedsLiteEngine;
    result.containerNeedsTypescriptEngine =
      result.containerNeedsTypescriptEngine || child.containerNeedsTypescriptEngine;
    result.needsFullCoreWasm = result.needsFullCoreWasm || child.needsFullCoreWasm;
    for (const feature of Object.keys(result.classicFeatures)) {
      if (child.classicFeatures?.[feature]) result.classicFeatures[feature] = true;
    }
    for (const rt of child.applicationRuntimes ?? []) applicationRuntimes.add(rt);
  }
  result.applicationRuntimes = [...applicationRuntimes].sort();
  return result;
}

function matchesChunk(norm, prefix) {
  if (!norm.startsWith(`assets/${prefix}-`)) return false;
  const rest = norm.slice(7);
  if (rest.includes('/')) return false;
  return /\.(?:js|wasm)(?:\.(?:br|gz))?$/.test(rest);
}

/**
 * Determine whether a single `webroot/`-relative asset path can be safely
 * removed for an app with the given `needs`.
 *
 * @param {string} relPath - Path relative to webroot (forward slashes), e.g. `assets/vendor-three-abc.js`
 * @param {ReturnType<typeof analyzeHostedAppNeeds>} needs
 */
export function shouldPruneWebrootAsset(relPath, needs) {
  const norm = relPath.replace(/\\/g, '/').replace(/^\/+/, '');

  // 0. Inline fallback copies, which no app of a deployment uses. Past them, an
  // app inside this one that was not read whole may need any of the rest.
  if (matchesChunk(norm, 'worker-runtime') || matchesChunk(norm, 'backend-runtime') || matchesChunk(norm, 'zipp_wasm')) {
    return true;
  }
  if (needs.unreadNestedApp) return false;

  // 1. Three.js, Scene3D, and 19 Three JSM addons
  if (!needs.usesThree) {
    if (
      matchesChunk(norm, 'vendor-three') ||
      matchesChunk(norm, 'scene3d') ||
      matchesChunk(norm, 'webgl-scene-host') ||
      matchesChunk(norm, 'three-worker-host') ||
      matchesChunk(norm, 'guest-three-native') ||
      threeAddonChunks.some((addon) => matchesChunk(norm, addon))
    ) {
      return true;
    }
    if (/^assets\/container-runtime\/[^/]+\/vendor\/(?:three|three-webgpu|gltf-loader|scene3d-engine)\.js(?:\.(?:br|gz))?$/.test(norm)) {
      return true;
    }
    if (/^assets\/container-runtime\/[^/]+\/worker-chunks\/(?:three-worker-host|guest-three-native|studio-webgpu)-[^/]+\.js(?:\.(?:br|gz))?$/.test(norm)) {
      return true;
    }
  }

  // 2. WebGL worker proxy
  if (!needs.usesWebgl) {
    if (matchesChunk(norm, 'webgl-worker-host') || matchesChunk(norm, 'guest-webgl')) return true;
    if (/^assets\/container-runtime\/[^/]+\/worker-chunks\/(?:webgl-worker-host|guest-webgl)-[^/]+\.js(?:\.(?:br|gz))?$/.test(norm)) {
      return true;
    }
  }

  // 3. QR Scanner (@yudiel/react-qr-scanner + 919 KB zxing_reader.wasm)
  if (!needs.usesQrScanner) {
    if (
      matchesChunk(norm, 'qr-reader') ||
      matchesChunk(norm, 'vendor-qr-scanner') ||
      matchesChunk(norm, 'zxing_reader')
    ) {
      return true;
    }
  }

  // 4. Python Torch WASM (2.1 MB)
  if (!needs.usesTorch) {
    if (matchesChunk(norm, 'zipp_torch')) return true;
    if (
      /^assets\/core-runtime\/zipp_torch\.wasm(?:\.(?:br|gz))?$/.test(norm) ||
      /^assets\/core-runtime\/zipp_torch-[^/]+\.js(?:\.(?:br|gz))?$/.test(norm) ||
      norm.startsWith('assets/core-runtime/wasm-zipp-torch/')
    ) {
      return true;
    }
  }

  // 5. Local AI / GGUF runtime
  if (!needs.usesAi) {
    if (
      matchesChunk(norm, 'ai-manager') ||
      matchesChunk(norm, 'model-host') ||
      matchesChunk(norm, 'ai-gpu-compute-manager')
    ) {
      return true;
    }
    if (
      norm === 'assets/core-runtime/runtime/model-worker.js' ||
      norm.startsWith('assets/core-runtime/runtime/models/') ||
      norm.startsWith('assets/core-runtime/wasm-gguf/')
    ) {
      return true;
    }
  }

  // 6. Peer / server XDB sync
  if (!needs.usesSync) {
    if (
      matchesChunk(norm, 'xdb-sync') ||
      matchesChunk(norm, 'xdb-server-sync') ||
      matchesChunk(norm, 'vendor-sync')
    ) {
      return true;
    }
  }

  // 7. Guest WASM host
  if (!needs.usesWasm) {
    if (matchesChunk(norm, 'wasm') || matchesChunk(norm, 'wasm-host')) return true;
  }

  // 8. Pure Container v2 or standalone compiled-binary extension app (no legacy .ui pages)
  if (!needs.hasUiPages && (needs.hasHtmlPages || Boolean(needs.applicationRuntime))) {
    if (CLASSIC_ONLY_CHUNKS.some((name) => matchesChunk(norm, name))) return true;
    if (matchesChunk(norm, 'legacy-ui') || matchesChunk(norm, 'guest-legacy-v1')) return true;
    if (/^assets\/container-runtime\/[^/]+\/pkg\/softn_wasm/.test(norm)) return true;
    if (/^assets\/container-runtime\/[^/]+\/worker-chunks\/guest-legacy-v1-[^/]+\.js(?:\.(?:br|gz))?$/.test(norm)) return true;
    if (norm.startsWith('assets/core-runtime/')) {
      const keepTorch =
        needs.usesTorch &&
        (/^assets\/core-runtime\/zipp_torch\.wasm(?:\.(?:br|gz))?$/.test(norm) ||
          /^assets\/core-runtime\/zipp_torch-[^/]+\.js(?:\.(?:br|gz))?$/.test(norm) ||
          norm.startsWith('assets/core-runtime/wasm-zipp-torch/'));
      const keepAi =
        needs.usesAi &&
        (/^assets\/core-runtime\/runtime\/model-worker\.js(?:\.(?:br|gz))?$/.test(norm) ||
          norm.startsWith('assets/core-runtime/runtime/models/') ||
          norm.startsWith('assets/core-runtime/wasm-gguf/'));
      if (!keepTorch && !keepAi) return true;
    }
  }

  // 9. Pure legacy .ui app (compiled natively by softn_wasm into @softn/container — zero React!)
  // Keep container-worker, pkg/softn_wasm*, guest-legacy-v1, and the lite engine; prune unused classic feature chunks and core-runtime workers.
  if (needs.hasUiPages && !needs.hasHtmlPages) {
    for (const [feature, needed] of Object.entries(needs.classicFeatures)) {
      if (!needed && matchesChunk(norm, feature)) return true;
    }
    if (norm.startsWith('assets/core-runtime/')) {
      const keepTorch =
        needs.usesTorch &&
        (norm === 'assets/core-runtime/zipp_torch.wasm' ||
          /^assets\/core-runtime\/zipp_torch-[^/]+\.js$/.test(norm) ||
          norm.startsWith('assets/core-runtime/wasm-zipp-torch/'));
      const keepAi =
        needs.usesAi &&
        (norm === 'assets/core-runtime/runtime/model-worker.js' ||
          norm.startsWith('assets/core-runtime/runtime/models/') ||
          norm.startsWith('assets/core-runtime/wasm-gguf/'));
      if (!keepTorch && !keepAi) return true;
    }
  }

  // 10. Core full ZIPP WASM engine (~7.4 MB) when Container v2 runs on lite, typescript, or reused PHP/Rust engine
  if (!needs.needsFullCoreWasm && matchesChunk(norm, 'zipp_wasm_bg')) {
    return true;
  }

  // 11. Container runtime engines, optional worker-chunks, and unused proprietary extension packs
  if (norm.startsWith('assets/container-runtime/')) {
    const neededExt = new Set(Array.isArray(needs.applicationRuntimes) ? needs.applicationRuntimes : []);
    if (needs.applicationRuntime) neededExt.add(needs.applicationRuntime);
    const extMatch = /\/extensions\/(zipp-[a-z0-9-]+)\//.exec(norm);
    if (extMatch) {
      if (!neededExt.has(extMatch[1])) return true;
    } else if (/\/extensions\//.test(norm) && neededExt.size === 0) {
      return true;
    }
    if (/\/engines\/zipp-javascript-lite\.(?:wasm|glue\.js)(?:\.(?:br|gz))?$/.test(norm) && !needs.containerNeedsLiteEngine) {
      return true;
    }
    if (/\/engines\/zipp-typescript\.(?:wasm|glue\.js)(?:\.(?:br|gz))?$/.test(norm) && !needs.containerNeedsTypescriptEngine) {
      return true;
    }
    if (/\/engines\/zipp-python-base\.glue\.js(?:\.(?:br|gz))?$/.test(norm) && !needs.needsFullCoreWasm) {
      return true;
    }
    if (/\/(?:backend-worker\.js|engines\/xdb-wasm\.(?:wasm|glue\.js))(?:\.(?:br|gz))?$/.test(norm) && !needs.usesContainerSqlite) {
      return true;
    }
    if (/\/engines\/zipp-php\.(?:wasm|glue\.js)(?:\.(?:br|gz))?$/.test(norm) && !needs.usesBrowserPhpBackend) {
      return true;
    }
    if (/\/engines\/zipp-rust\.(?:wasm|glue\.js)(?:\.(?:br|gz))?$/.test(norm) && !needs.usesBrowserRustBackend) {
      return true;
    }
    if (/\/worker-chunks\/guest-indexeddb-[^/]+\.js(?:\.(?:br|gz))?$/.test(norm) && !needs.usesIndexedDb) return true;
    if (/\/worker-chunks\/guest-react-vendor-[^/]+\.js(?:\.(?:br|gz))?$/.test(norm) && !needs.usesReactVendor) return true;
    if (/\/worker-chunks\/jsx-transform-[^/]+\.js(?:\.(?:br|gz))?$/.test(norm) && !needs.hasJsx) return true;
    if (/\/worker-chunks\/guest-worker-scope-[^/]+\.js(?:\.(?:br|gz))?$/.test(norm) && !needs.usesWorkerScope) return true;
    if (/\/worker-chunks\/guest-vendors-[^/]+\.js(?:\.(?:br|gz))?$/.test(norm) && !needs.usesContainerVendors) return true;
    if (/\/worker-chunks\/chart-[^/]+\.js(?:\.(?:br|gz))?$/.test(norm) && !needs.usesContainerChart) return true;
    if (/\/worker-chunks\/datagrid-[^/]+\.js(?:\.(?:br|gz))?$/.test(norm) && !needs.usesContainerDatagrid) return true;
  }

  // 12. Optional UI extension chunks in assets/
  if (!needs.usesContainerChart && matchesChunk(norm, 'chart')) return true;
  if (!needs.usesContainerDatagrid && matchesChunk(norm, 'datagrid')) return true;
  if (!needs.usesIndexedDb && matchesChunk(norm, 'guest-indexeddb')) return true;
  if (!needs.usesReactVendor && matchesChunk(norm, 'guest-react-vendor')) return true;
  if (!needs.hasJsx && matchesChunk(norm, 'jsx-transform')) return true;
  if (!needs.usesWorkerScope && matchesChunk(norm, 'guest-worker-scope')) return true;
  if (!needs.usesContainerVendors && matchesChunk(norm, 'guest-vendors')) return true;
  if (!needs.hasEmbeddedBackend && !needs.usesContainerSqlite && matchesChunk(norm, 'local-backend-transport')) {
    return true;
  }
  if (!needs.usesDeviceBridge && matchesChunk(norm, 'device-bridge')) return true;

  return false;
}

/**
 * Prune unused runtime assets from an archive `entries` map in place.
 * Returns summary stats (`removed`, `savedBytes`, `needs`).
 *
 * @param {Record<string, Buffer | Uint8Array>} entries
 * @param {Record<string, any>} manifest
 * @param {Record<string, Uint8Array | Buffer | string>} clientFiles
 * @param {{ webrootPrefix?: string; remoteHostedBackend?: boolean }} [options]
 */
export function pruneHostedRuntimeEntries(entries, manifest, clientFiles, options = {}) {
  const prefix = options.webrootPrefix ?? 'webroot/';
  const needs = analyzeHostedAppNeeds(manifest, clientFiles, options);
  const removed = [];
  let savedBytes = 0;

  for (const key of Object.keys(entries)) {
    if (!key.startsWith(prefix)) continue;
    const rel = key.slice(prefix.length);
    if (shouldPruneWebrootAsset(rel, needs)) {
      savedBytes += entries[key]?.length ?? 0;
      delete entries[key];
      removed.push(key);
    }
  }

  // Rewrite any kept extensions/catalogue.json so pruned runtime packs are not advertised.
  const neededExt = new Set(Array.isArray(needs.applicationRuntimes) ? needs.applicationRuntimes : []);
  if (needs.applicationRuntime) neededExt.add(needs.applicationRuntime);
  if (neededExt.size > 0) {
    for (const key of Object.keys(entries)) {
      if (!key.startsWith(prefix)) continue;
      if (!/\/extensions\/catalogue\.json$/.test(key)) continue;
      try {
        const parsed = JSON.parse(Buffer.from(entries[key]).toString('utf8'));
        if (parsed && typeof parsed === 'object' && parsed.runtimes && typeof parsed.runtimes === 'object' && !Array.isArray(parsed.runtimes)) {
          const keptRuntimes = {};
          for (const [rtId, item] of Object.entries(parsed.runtimes)) {
            if (neededExt.has(rtId)) keptRuntimes[rtId] = item;
          }
          const oldLen = entries[key]?.length ?? 0;
          const nextBuf = Buffer.from(`${JSON.stringify({ ...parsed, runtimes: keptRuntimes }, null, 2)}\n`, 'utf8');
          entries[key] = nextBuf;
          if (oldLen > nextBuf.length) savedBytes += oldLen - nextBuf.length;
          for (const suffix of ['.br', '.gz']) {
            const twin = `${key}${suffix}`;
            if (Object.prototype.hasOwnProperty.call(entries, twin)) {
              savedBytes += entries[twin]?.length ?? 0;
              delete entries[twin];
              removed.push(twin);
            }
          }
        }
      } catch {
        // Leave unparseable catalogue.json untouched.
      }
    }
  }

  return { removed, savedBytes, needs };
}
