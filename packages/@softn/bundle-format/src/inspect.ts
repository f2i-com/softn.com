/**
 * What a bundle says about itself, read before anything is done with it.
 *
 * The directory refuses a bundle it cannot store; the runtime refuses one it
 * cannot open. This runs the same checks first — in Studio and Builder before
 * an export, on the site before an upload — so the report is in front of the
 * author while the file is still theirs to fix. Errors are what the directory
 * or the runtime will refuse; warnings are what will make the listing worse
 * than it needs to be.
 *
 * The site, which does not depend on the engine, imports this module as it
 * is (apps/softn-site/src/lib/inspectBundle.ts). The directory's side of each
 * check is apps/softn-api/lib/bundle.php, in PHP, and can only be kept equal
 * by hand: a limit added there needs its line here. The declaration is read
 * by {@link inspectDeclaration}, which is also what the runtime enforces.
 */

import { isUnsafeEntryName, openBundleArchive } from './zip';
import { inspectDeclaration, CAPABILITIES, STORAGE_POLICIES } from './capabilities';
import { thumbnailMime } from './thumbnail';
import { inspectAgent } from './agent';
import { declaresContainer } from './engine';

export interface BundleReportLine {
  level: 'error' | 'warn';
  /** Of use where the app is listed or published, and no trouble to the app itself. */
  listing?: true;
  text: string;
}

export interface BundleInspection {
  name: string;
  version: string;
  description: string;
  main: string;
  files: number;
  /** Bytes when unpacked. */
  bytes: number;
  capabilities: string[];
  storagePolicies: Record<string, string>;
  execution: string;
  /** The Python packages `config.python.packages` asks the runtime for, e.g. `['torch']`. */
  pythonPackages: string[];
  iconDataUrl: string | null;
  /** A bundled raster thumbnail approved for the directory card. */
  thumbnailDataUrl?: string;
  /** Optional embedded container backend runtime (e.g. 'php', 'js', 'python', 'rust'). */
  backendRuntime?: string | null;
  /** Optional sibling ZIPP runtime extension declaration (e.g. 'zipp-dotnet', 'zipp-flash', 'zipp-android', 'zipp-ios', 'zipp-bi', 'zipp-office'). */
  applicationRuntime?: {
    id: ExtensionRuntimeId;
    adapterApiVersion: number;
    entry: string;
    format?: string;
    runtimeVersion?: string;
    optionalModules?: string[];
    experimental: boolean;
  } | null;
  /** Optional author string read from manifest.author. */
  manifestAuthor?: string;
  /** Optional category / subcategory hints read from manifest.json. */
  manifestCategory?: string;
  manifestSubcategory?: string;
  /** Optional tags read from manifest.tags. */
  manifestTags?: string[];
  /** The first error, for the one line a drop zone shows and a submit button reads. */
  problem: string | null;
  report: BundleReportLine[];
}

/** The directory's own limits, from apps/softn-api/lib/bundle.php. */
const MAX_ENTRIES = 4000;
const MAX_UNCOMPRESSED = 128 * 1024 * 1024;
const MAX_ICON_BYTES = 512 * 1024;
/** The two JSON files are decoded whole by the directory, so it caps them before reading. */
const MAX_MANIFEST_BYTES = 256 * 1024;
const MAX_PERMISSION_BYTES = 64 * 1024;
/** Not limits — sizes past which a bundle is slow to open on a phone. */
const LARGE_FILE_BYTES = 8 * 1024 * 1024;
const LARGE_BUNDLE_BYTES = 48 * 1024 * 1024;

const FILE_GROUPS = ['ui', 'logic', 'server', 'xdb', 'assets'] as const;

/**
 * The Python packages a bundle can ask the runtime for, by the name it imports.
 *
 * A package is opt-in because it is large and most apps never import it:
 * torch is a machine-learning library, and an app that trains or runs a model
 * says so in its manifest rather than every app paying for it. The engine the
 * runtime loads today carries torch built in; a declaration is what lets the
 * runtime choose an engine or load the package for the apps that need it, and
 * it is refused by name when the loaded engine cannot provide it.
 */
export const PYTHON_PACKAGES: readonly string[] = ['torch'];

/** Allowlisted sibling ZIPP runtime extension identifiers (resolved only via host lock). */
export const EXTENSION_RUNTIME_IDS = [
  'zipp-dotnet',
  'zipp-flash',
  'zipp-android',
  'zipp-ios',
  'zipp-bi',
  'zipp-office',
] as const;
export type ExtensionRuntimeId = (typeof EXTENSION_RUNTIME_IDS)[number];

const EXTENSION_RUNTIME_ALLOWED_KEYS = new Set([
  'id',
  'adapterApiVersion',
  'entry',
  'runtimeVersion',
  'format',
  'optionalModules',
  'args',
  'display',
  'experimentalAcknowledged',
]);

const EXTENSION_RUNTIME_FORMATS = new Set([
  'pe-managed',
  'vb6',
  'swf',
  'zbc',
  'apk',
  'dex',
  'jar',
  'ipa',
  'macho-arm64',
  'pbip-zip',
  'bi-native',
  'pbix',
  'pbit',
  'vba-source',
  'vba-project',
  'vba-project-bin',
  'access-bundle',
  'mdb',
  'accdb',
  'xlsx',
  'xlsm',
  'xlsb',
  'xls',
]);

/**
 * Validate and extract an optional `manifest.applicationRuntime` declaration.
 * Guest manifests may NEVER provide remote adapter URLs or unknown executable hooks.
 */
export function readApplicationRuntime(
  manifest: unknown,
  entries?: ReadonlyMap<string, Uint8Array>
): {
  runtime: NonNullable<BundleInspection['applicationRuntime']> | null;
  errors: string[];
  warnings: string[];
} {
  const raw =
    manifest && typeof manifest === 'object' && !Array.isArray(manifest)
      ? (manifest as { applicationRuntime?: unknown }).applicationRuntime
      : undefined;
  if (raw === undefined) return { runtime: null, errors: [], warnings: [] };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { runtime: null, errors: ['manifest.applicationRuntime must be an object.'], warnings: [] };
  }
  const obj = raw as Record<string, unknown>;
  const errors: string[] = [];
  const warnings: string[] = [];

  for (const key of Object.keys(obj)) {
    if (!EXTENSION_RUNTIME_ALLOWED_KEYS.has(key)) {
      errors.push(`manifest.applicationRuntime contains disallowed field "${key}" (guest archives cannot supply custom adapter URLs or extra hooks).`);
    }
  }

  const id = typeof obj.id === 'string' ? obj.id : '';
  if (!(EXTENSION_RUNTIME_IDS as readonly string[]).includes(id)) {
    errors.push(`manifest.applicationRuntime.id "${String(obj.id ?? '')}" is not an allowlisted runtime (${EXTENSION_RUNTIME_IDS.join(', ')}).`);
  }

  const adapterApiVersion = obj.adapterApiVersion;
  if (adapterApiVersion !== 1) {
    errors.push(`manifest.applicationRuntime.adapterApiVersion must be 1 (got ${JSON.stringify(adapterApiVersion)}).`);
  }

  const rawEntry = typeof obj.entry === 'string' ? obj.entry.trim() : '';
  const entry = rawEntry.replace(/^\/+/, '');
  const hasControlChar = [...rawEntry].some((ch) => {
    const code = ch.charCodeAt(0);
    return code <= 0x1f || code === 0x7f;
  });
  if (!rawEntry) {
    errors.push('manifest.applicationRuntime.entry must name a file inside the bundle.');
  } else if (rawEntry.length > 1024 || hasControlChar) {
    errors.push('manifest.applicationRuntime.entry exceeds max length or contains control characters.');
  } else if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawEntry) || rawEntry.startsWith('//') || rawEntry.startsWith('/')) {
    errors.push(`manifest.applicationRuntime.entry "${rawEntry}" must be a relative path inside the archive, never a URL or absolute path.`);
  } else if (rawEntry.includes('\\') || isUnsafeEntryName(entry)) {
    errors.push(`manifest.applicationRuntime.entry "${rawEntry}" is not a safe normalized archive path.`);
  } else if (entries && !entries.has(entry)) {
    errors.push(`manifest.applicationRuntime.entry "${entry}" is not present in the bundle.`);
  }

  let format: string | undefined;
  if (obj.format !== undefined) {
    if (typeof obj.format !== 'string' || !EXTENSION_RUNTIME_FORMATS.has(obj.format)) {
      errors.push(`manifest.applicationRuntime.format "${String(obj.format)}" is not supported.`);
    } else {
      format = obj.format;
    }
  }

  let runtimeVersion: string | undefined;
  if (obj.runtimeVersion !== undefined) {
    if (typeof obj.runtimeVersion !== 'string' || !/^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/.test(obj.runtimeVersion)) {
      errors.push('manifest.applicationRuntime.runtimeVersion must be a valid SemVer string.');
    } else {
      runtimeVersion = obj.runtimeVersion;
    }
  }

  let optionalModules: string[] | undefined;
  if (obj.optionalModules !== undefined) {
    if (
      !Array.isArray(obj.optionalModules) ||
      obj.optionalModules.length > 16 ||
      obj.optionalModules.some((m) => typeof m !== 'string' || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(m))
    ) {
      errors.push('manifest.applicationRuntime.optionalModules must be an array of at most 16 lowercase module identifiers.');
    } else {
      optionalModules = [...new Set(obj.optionalModules as string[])];
    }
  }

  if (obj.args !== undefined) {
    if (!Array.isArray(obj.args) || obj.args.length > 64 || obj.args.some((a) => typeof a !== 'string' || a.length > 1024)) {
      errors.push('manifest.applicationRuntime.args must be an array of at most 64 short strings.');
    }
  }

  if (obj.experimentalAcknowledged !== undefined && typeof obj.experimentalAcknowledged !== 'boolean') {
    errors.push('manifest.applicationRuntime.experimentalAcknowledged must be a boolean.');
  }

  if (obj.display !== undefined) {
    if (!obj.display || typeof obj.display !== 'object' || Array.isArray(obj.display)) {
      errors.push('manifest.applicationRuntime.display must be an object.');
    } else {
      const d = obj.display as Record<string, unknown>;
      const allowedDisplayKeys = new Set(['width', 'height', 'scale', 'density', 'darkMode', 'fitViewport']);
      for (const dk of Object.keys(d)) {
        if (!allowedDisplayKeys.has(dk)) {
          errors.push(`manifest.applicationRuntime.display contains unknown key "${dk}".`);
        }
      }
      if (d.width !== undefined && (typeof d.width !== 'number' || !Number.isFinite(d.width) || d.width < 1 || d.width > 8192)) {
        errors.push('manifest.applicationRuntime.display.width must be a number between 1 and 8192.');
      }
      if (d.height !== undefined && (typeof d.height !== 'number' || !Number.isFinite(d.height) || d.height < 1 || d.height > 8192)) {
        errors.push('manifest.applicationRuntime.display.height must be a number between 1 and 8192.');
      }
      if (d.scale !== undefined && (typeof d.scale !== 'number' || !Number.isFinite(d.scale) || d.scale <= 0 || d.scale > 8)) {
        errors.push('manifest.applicationRuntime.display.scale must be a number in (0, 8].');
      }
      if (d.density !== undefined && (typeof d.density !== 'number' || !Number.isFinite(d.density) || d.density <= 0 || d.density > 8)) {
        errors.push('manifest.applicationRuntime.display.density must be a number in (0, 8].');
      }
      if (d.darkMode !== undefined && typeof d.darkMode !== 'boolean') {
        errors.push('manifest.applicationRuntime.display.darkMode must be a boolean.');
      }
      if (d.fitViewport !== undefined && typeof d.fitViewport !== 'boolean') {
        errors.push('manifest.applicationRuntime.display.fitViewport must be a boolean.');
      }
    }
  }

  const experimental = id === 'zipp-ios';
  if (errors.length === 0) {
    warnings.push(
      `Uses proprietary ZIPP runtime extension "${id}" (LicenseRef-ZIPP-Runtime-Proprietary v1.0, Website Live Pty Ltd): free for non-commercial development/testing in SoftN & OAIY, up to 30 days internal non-production commercial evaluation; commercial use or any public/production hosting requires an appropriate licence (https://formlogic.com).`
    );
    if (experimental) {
      warnings.push('zipp-ios is an EXPERIMENTAL research runtime supporting only authorised, unencrypted ARM64 binaries.');
    }
  }

  return {
    runtime:
      errors.length === 0
        ? {
            id: id as ExtensionRuntimeId,
            adapterApiVersion: 1,
            entry,
            ...(format ? { format } : {}),
            ...(runtimeVersion ? { runtimeVersion } : {}),
            ...(optionalModules ? { optionalModules } : {}),
            experimental,
          }
        : null,
    errors,
    warnings,
  };
}

/**
 * Read `config.python.packages` out of a parsed manifest: the packages it
 * declares, and what is wrong with the declaration. Anything but a list of
 * names this runtime offers is a problem, because a misspelt `"pytorch"` that
 * was quietly ignored would surface only when the app's first `import torch`
 * was refused.
 */
export function readPythonPackages(manifest: unknown): { packages: string[]; problems: string[] } {
  const config = manifest && typeof manifest === 'object' ? (manifest as { config?: unknown }).config : undefined;
  const python = config && typeof config === 'object' ? (config as { python?: unknown }).python : undefined;
  if (python === undefined) return { packages: [], problems: [] };
  if (!python || typeof python !== 'object' || Array.isArray(python)) {
    return { packages: [], problems: ['manifest.json config.python must be an object, such as { "packages": ["torch"] }.'] };
  }
  const declared = (python as { packages?: unknown }).packages;
  if (declared === undefined) return { packages: [], problems: [] };
  if (!Array.isArray(declared)) {
    return { packages: [], problems: ['manifest.json config.python.packages must be a list of package names, such as ["torch"].'] };
  }
  const packages: string[] = [];
  const problems: string[] = [];
  for (const name of declared) {
    if (typeof name !== 'string' || !PYTHON_PACKAGES.includes(name)) {
      problems.push(`manifest.json config.python.packages names ${JSON.stringify(name)}; the runtime offers ${PYTHON_PACKAGES.join(', ')}.`);
    } else if (!packages.includes(name)) {
      packages.push(name);
    }
  }
  return { packages, problems };
}

function fmt(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

/**
 * What a bundle with no permission.json asks for in the older `permissions`
 * block of its manifest, as the runtime grants it (extractPermissions in
 * core's bundle/manifest.ts) and the directory lists it (legacyCapabilities in
 * apps/softn-api/lib/bundle.php): `network` is net and `filesystem` is files,
 * each when JavaScript counts its value as true. The block's other names
 * gated nothing.
 */
function legacyCapabilities(legacy: unknown): string[] {
  if (!legacy || typeof legacy !== 'object' || Array.isArray(legacy)) return [];
  const block = legacy as Record<string, unknown>;
  const capabilities: string[] = [];
  if (block.network) capabilities.push('net');
  if (block.filesystem) capabilities.push('files');
  return capabilities;
}

function unpackedTooLarge(total: number): string {
  return `The bundle unpacks to ${fmt(total)}; the directory takes at most 128 MB.`;
}

export function unwrapSingleContainerRoot(entries: Map<string, Uint8Array>): Map<string, Uint8Array> {
  // A project's own `ui/` folder at the top is no folder the bundle was zipped in, as the
  // runtime (runtime-shell containerBundle.ts) and the directory (bundle.php) read it: taken for
  // one, a bundle they refuse for its missing manifest was said here to have nothing wrong.
  if (entries.has('manifest.json') || entries.has('index.html') || entries.has('app.html') || entries.has('ui/main.ui')) {
    return entries;
  }
  const filePaths = [...entries.keys()].filter((k) => !k.endsWith('/'));
  if (filePaths.length === 0) return entries;
  const firstSlash = filePaths[0].indexOf('/');
  if (firstSlash <= 0) return entries;
  const prefix = filePaths[0].slice(0, firstSlash + 1);
  if (!filePaths.every((p) => p.startsWith(prefix) && p.length > prefix.length)) return entries;
  if (
    !entries.has(`${prefix}manifest.json`) &&
    !entries.has(`${prefix}index.html`) &&
    !entries.has(`${prefix}app.html`)
  ) {
    return entries;
  }
  const unwrapped = new Map<string, Uint8Array>();
  for (const [k, v] of entries) {
    if (k.startsWith(prefix) && k.length > prefix.length) {
      unwrapped.set(k.slice(prefix.length), v);
    }
  }
  return unwrapped;
}

function discoverHtmlEntry(entries: Map<string, Uint8Array>): string | null {
  if (entries.has('index.html')) return 'index.html';
  if (entries.has('app.html')) return 'app.html';
  const rootHtml = [...entries.keys()]
    .filter((k) => !k.includes('/') && /\.html?$/i.test(k))
    .sort();
  return rootHtml[0] ?? null;
}

function inferHtmlTitle(html: string): string {
  const head = html.slice(0, 64 * 1024);
  const m = /<title[^<>]*>([\s\S]*?)<\/title>/i.exec(head);
  if (!m) return '';
  return m[1].replace(/<[^<>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 64);
}

function discoverHtmlIcon(entries: Map<string, Uint8Array>, html: string): string | undefined {
  const head = html.slice(0, 64 * 1024);
  const linkMatch = /<link\b[^<>]*rel\s*=\s*["'](?:shortcut\s+)?icon["'][^<>]*>/i.exec(head);
  if (linkMatch) {
    const hrefMatch = /\bhref\s*=\s*["']([^"']+)["']/i.exec(linkMatch[0]);
    const clean = hrefMatch?.[1]?.replace(/^\.?\/+/, '').split(/[?#]/)[0];
    if (clean && entries.has(clean)) return clean;
  }
  for (const candidate of ['favicon.svg', 'favicon.png', 'assets/icon.svg', 'assets/icon.png', 'icon.svg', 'icon.png']) {
    if (entries.has(candidate)) return candidate;
  }
  return undefined;
}

/** Inspect bundle bytes. Never throws: an archive that will not open is a report with one error. */
export function inspectBundle(bytes: Uint8Array): BundleInspection {
  let entries: Map<string, Uint8Array>;
  let unsafe: string[];
  let backslashed: string[];
  let notUtf8: string[];
  try {
    const archive = openBundleArchive(bytes);
    // The directory's two limits on the archive as a whole are read off its
    // index, before anything is inflated. The reader's own limits are several
    // times the directory's (500 MB against 128), so unpacking first spent up
    // to 500 MB of this tab to learn what the index already said. The count
    // is of records, folders included, because that is what the directory
    // counts.
    const names = archive.names();
    const declared = names.reduce((n, name) => n + (archive.declaredSize(name) ?? 0), 0);
    const over: string[] = [];
    if (archive.recordCount() > MAX_ENTRIES) {
      over.push(`The bundle has ${archive.recordCount()} entries, folders included; the directory takes at most ${MAX_ENTRIES}.`);
    }
    if (declared > MAX_UNCOMPRESSED) over.push(unpackedTooLarge(declared));
    if (over.length > 0) {
      const report = over.map((text): BundleReportLine => ({ level: 'error', text }));
      return { ...nothingRead(), files: names.length, bytes: declared, report, problem: report[0].text };
    }
    entries = archive.readAll();
    unsafe = archive.unsafeNames();
    backslashed = archive.backslashNames();
    notUtf8 = archive.nonUtf8Names();
  } catch (err) {
    if (err instanceof Error && /too large/i.test(err.message)) {
      const report: BundleReportLine[] = [{ level: 'error', text: err.message }];
      return { ...nothingRead(), report, problem: err.message };
    }
    return inspectEntries(null);
  }
  const inspection = inspectEntries(entries);
  if (unsafe.length === 0 && backslashed.length === 0 && notUtf8.length === 0) return inspection;
  // The archive reader drops escape attempts so the runtime can open the rest,
  // and reads a backslash as a slash; the inspector refuses the bundle
  // instead, as the directory always has.
  const report = [
    ...unsafe.map((p): BundleReportLine => ({ level: 'error', text: `The bundle has a file with an unsafe path: ${p}` })),
    ...backslashed.map((p): BundleReportLine => ({
      level: 'error',
      text: `The bundle has a file whose path is written with backslashes: ${p}. The directory refuses those; zip the bundle with forward slashes.`,
    })),
    // The directory's words, once however many names: the name itself cannot be shown as written.
    ...(notUtf8.length > 0
      ? [{ level: 'error' as const, text: 'The bundle has an entry whose name is not UTF-8 text. Zip it with a tool that writes UTF-8 names.' }]
      : []),
    ...inspection.report,
  ];
  return { ...inspection, report, problem: report.find((l) => l.level === 'error')?.text ?? null };
}

/** An inspection that learned nothing about the bundle, for a report to be laid over. */
function nothingRead(): Omit<BundleInspection, 'report' | 'problem'> {
  return {
    name: '',
    version: '',
    description: '',
    main: '',
    files: 0,
    bytes: 0,
    capabilities: [],
    storagePolicies: {},
    execution: 'main',
    pythonPackages: [],
    iconDataUrl: null,
  };
}

/**
 * Inspect a bundle's files by path. This is the whole check; `inspectBundle`
 * is it after unzipping. Studio and Builder call this on the files they hold
 * rather than zipping first.
 */
export function inspectEntries(entries: Map<string, Uint8Array> | null): BundleInspection {
  const report: BundleReportLine[] = [];
  const error = (text: string) => report.push({ level: 'error', text });
  const warn = (text: string) => report.push({ level: 'warn', text });
  const listing = (text: string) => report.push({ level: 'warn', text, listing: true });
  const finish = (partial: Partial<BundleInspection>): BundleInspection => ({
    ...nothingRead(),
    ...partial,
    report,
    problem: report.find((l) => l.level === 'error')?.text ?? null,
  });

  if (!entries) {
    error('That file is not a .softn bundle (it does not open as an archive).');
    return finish({});
  }
  const rawPaths = [...entries.keys()].filter((k) => !k.endsWith('/'));
  const total = rawPaths.reduce((n, k) => n + entries.get(k)!.length, 0);
  if (rawPaths.length === 0) error('The bundle is empty.');
  if (rawPaths.length > MAX_ENTRIES) error(`The bundle has ${rawPaths.length} files; the directory takes at most ${MAX_ENTRIES}.`);
  if (total > MAX_UNCOMPRESSED) error(unpackedTooLarge(total));
  for (const p of rawPaths) {
    if (p.includes('\\') || isUnsafeEntryName(p)) error(`The bundle has a file with an unsafe path: ${p}`);
  }

  const resolved = unwrapSingleContainerRoot(entries);
  const paths = [...resolved.keys()].filter((k) => !k.endsWith('/'));

  const decoder = new TextDecoder();
  const manifestBytes = resolved.get('manifest.json');
  let manifest: {
    agent?: unknown;
    name?: unknown;
    version?: unknown;
    description?: unknown;
    main?: unknown;
    icon?: unknown;
    thumbnail?: unknown;
    frontendRoot?: unknown;
    engine?: unknown;
    container?: unknown;
    backend?: unknown;
    applicationRuntime?: unknown;
    author?: unknown;
    category?: unknown;
    subcategory?: unknown;
    tags?: unknown;
    config?: { execution?: unknown; python?: unknown };
    files?: Record<string, unknown>;
    permissions?: unknown;
  };
  let inferredContainer = false;
  if (!manifestBytes) {
    const htmlEntry = discoverHtmlEntry(resolved);
    if (!htmlEntry) {
      error('The bundle has no manifest.json.');
      return finish({ files: rawPaths.length, bytes: total });
    }
    inferredContainer = true;
    const htmlSource = decoder.decode(resolved.get(htmlEntry)!);
    const title = inferHtmlTitle(htmlSource) || 'Web App';
    const icon = discoverHtmlIcon(resolved, htmlSource);
    manifest = {
      name: title,
      version: '1.0.0',
      description: '',
      main: htmlEntry,
      ...(icon ? { icon } : {}),
      config: { execution: 'worker' },
    };
    warn(`No manifest.json: inferred entry ${htmlEntry} and default container metadata.`);
  } else {
    if (manifestBytes.length > MAX_MANIFEST_BYTES) {
      error(`The manifest.json is larger than ${fmt(MAX_MANIFEST_BYTES)}; the directory will refuse the bundle.`);
    }
    try {
      manifest = JSON.parse(decoder.decode(manifestBytes).replace(/^\uFEFF/, ''));
    } catch {
      error('The manifest.json is not valid JSON.');
      return finish({ files: rawPaths.length, bytes: total });
    }
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
      error('The manifest.json is not a JSON object.');
      return finish({ files: rawPaths.length, bytes: total });
    }
  }

  // A future protocol version must never prevent ordinary launch.
  const agentCheck = inspectAgent(manifest.agent);
  if (agentCheck.reason) warn(agentCheck.reason);
  const appRuntimeCheck = readApplicationRuntime(manifest, resolved);
  for (const err of appRuntimeCheck.errors) error(err);
  for (const w of appRuntimeCheck.warnings) warn(w);

  const name = typeof manifest.name === 'string' ? manifest.name.trim() : '';
  const version = typeof manifest.version === 'string' ? manifest.version.trim() : '';
  const description = typeof manifest.description === 'string' ? manifest.description.trim() : '';
  let main =
    typeof manifest.main === 'string' && manifest.main
      ? manifest.main
      : appRuntimeCheck.runtime?.entry ?? '';
  if (!name) error('The manifest has no name.');
  else if (name.length > 64) error(`The name is ${name.length} characters; the directory keeps 64.`);
  if (!version) error('The manifest has no version.');
  // The folder a v2 bundle's site is in: an entry or an icon written from it is found there,
  // as the directory finds it (bundle.php tries `frontendRoot/main` and `frontendRoot/icon`).
  const rawFrontendRoot = typeof manifest.frontendRoot === 'string' ? manifest.frontendRoot.trim() : '';
  let frontendRoot = '';
  if (manifest.frontendRoot !== undefined && manifest.frontendRoot !== null) {
    if (typeof manifest.frontendRoot !== 'string') {
      error('manifest.frontendRoot must be a string path.');
    } else if (rawFrontendRoot) {
      const stripped = rawFrontendRoot.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      if (rawFrontendRoot.includes('\\') || rawFrontendRoot.startsWith('/') || isUnsafeEntryName(stripped)) {
        error(`manifest.frontendRoot is not a safe relative folder path: ${rawFrontendRoot}`);
      } else {
        frontendRoot = stripped;
      }
    }
  }
  const fromRoot = (path: string): string | null => (frontendRoot !== '' ? `${frontendRoot}/${path.replace(/^\/+/, '')}` : null);
  // One of the web container that names no entry has its page, or its backend's, as the directory
  // takes it (bundle.php): refused here, an app the directory lists could not be sent to it.
  if (!main && manifest.applicationRuntime === undefined && declaresContainer(manifest)) {
    const backendEntry = (manifest.backend as { entry?: unknown } | null | undefined)?.entry;
    main =
      [fromRoot('index.html'), 'index.html'].find((path) => path !== null && resolved.has(path)) ??
      (typeof backendEntry === 'string' ? backendEntry : '');
  }
  if (!main && manifest.applicationRuntime === undefined) error('The manifest names no entry file (main).');
  else if (main && !resolved.has(main) && !resolved.has(fromRoot(main) ?? '')) error(`The manifest's entry file is not in the bundle: ${main}`);
  if (!description) listing('No description in the bundle. You can add one to the listing.');

  // Files the manifest promises must be there; the runtime resolves them by
  // these paths, and the directory checks the archive against them.
  if (manifest.files && typeof manifest.files === 'object' && !Array.isArray(manifest.files)) {
    for (const group of FILE_GROUPS) {
      const list = manifest.files[group];
      if (list === undefined) continue;
      if (!Array.isArray(list)) {
        error(`manifest.files.${group} must be a list of paths.`);
        continue;
      }
      for (const item of list) {
        if (typeof item !== 'string') error(`manifest.files.${group} has an entry that is not a path.`);
        else if (!resolved.has(item)) error(`manifest.files.${group} lists ${item}, but the bundle has no such file.`);
      }
    }
    for (const key of Object.keys(manifest.files)) {
      if (!(FILE_GROUPS as readonly string[]).includes(key)) warn(`manifest.files.${key} is not a group the runtime reads (${FILE_GROUPS.join(', ')}).`);
    }
  } else if (manifest.files !== undefined) {
    error('manifest.files must be an object of file groups.');
  }

  let execution = inferredContainer || manifest.engine === 2 || manifest.container === true ? 'worker' : 'main';
  const declaredExecution = manifest.config?.execution;
  if (declaredExecution === 'worker') execution = 'worker';
  else if (declaredExecution === 'main') execution = 'main';
  else if (declaredExecution !== undefined) {
    warn(`config.execution is "${String(declaredExecution)}"; the runtime knows "main" and "worker" and will use main.`);
  }
  const { packages: pythonPackages, problems: pythonPackageProblems } = readPythonPackages(manifest);
  for (const problem of pythonPackageProblems) error(problem);

  // The declaration, read the way the directory reads it: a name the runtime
  // does not have, or an entry it cannot read, is refused at publication.
  let capabilities: string[] = [];
  let storagePolicies: Record<string, string> = {};
  const perm = resolved.get('permission.json');
  if (perm) {
    if (perm.length > MAX_PERMISSION_BYTES) {
      error(`The permission.json is larger than ${fmt(MAX_PERMISSION_BYTES)}; the directory will refuse the bundle.`);
    }
    let declaration: unknown = null;
    let parsed = false;
    try {
      declaration = JSON.parse(decoder.decode(perm));
      parsed = true;
    } catch {
      error('The permission.json is not valid JSON; the directory will refuse the bundle.');
    }
    if (parsed) {
      const d = inspectDeclaration(declaration);
      capabilities = d.requested;
      storagePolicies = d.storagePolicies;
      if (d.unknown.length > 0) {
        error(`permission.json names capabilities the runtime does not have: ${d.unknown.join(', ')}. The capabilities are ${CAPABILITIES.join(', ')}.`);
      }
      for (const m of d.malformed) {
        if (m.startsWith('storage.collections')) {
          error(`permission.json: ${m} is not a collection name with one of the policies ${STORAGE_POLICIES.join(', ')}.`);
        } else {
          error(`permission.json: "${m}" must be an object with a boolean "enabled".`);
        }
      }
      // Server storage with no policy is public: anyone running the app can
      // change or remove any record, a leaderboard included. That is a fine
      // choice made on purpose and a surprise made by default, so the author
      // hears it here, at the one moment they are around to decide. (A
      // malformed declaration is refused above and needs no second warning.)
      if (
        capabilities.includes('storage') &&
        Object.keys(storagePolicies).length === 0 &&
        !d.malformed.some((m) => m.startsWith('storage.collections'))
      ) {
        warn(
          'Server storage is enabled with no collection policies, so every collection is public: anyone running the app can change or remove any record, including other players\' scores. ' +
            'To keep records as they were added, declare "collections" under "storage" in permission.json — for example { "scores": "append-only" }.'
        );
      }
    }
  } else {
    capabilities = legacyCapabilities(manifest.permissions);
    if (capabilities.length > 0) {
      warn(
        `No permission.json: the manifest's older "permissions" block asks for ${capabilities.join(', ')}, which the runtime grants. ` +
          'Move them to a permission.json to declare them the current way.'
      );
    } else {
      listing('No permission.json: the app declares nothing and gets no capability. Fine for an app that needs none.');
    }
  }

  let thumbnailDataUrl: string | undefined;
  if (manifest.thumbnail !== undefined) {
    const path = manifest.thumbnail;
    if (typeof path !== 'string' || isUnsafeEntryName(path) || /[\\:?#\p{Cc}]/u.test(path)) {
      error('manifest.thumbnail must be a relative path from the bundle root.');
    } else {
      const bytes = resolved.get(path);
      const mime = bytes && thumbnailMime(bytes);
      if (!bytes) error('manifest.thumbnail names a missing file.');
      else if (!mime) error('Use a PNG, JPEG, GIF or WebP thumbnail up to 2 MiB, 8,192 pixels per side and 16 megapixels.');
      else thumbnailDataUrl = 'data:' + mime + ';base64,' + toBase64(bytes);
    }
  }
  let iconDataUrl: string | null = null;
  const iconToDataUrl = (filePath: string, bytes: Uint8Array): string | null => {
    const ext = filePath.split('.').pop()?.toLowerCase();
    const mime = ext === 'svg' ? 'image/svg+xml' : ext === 'png' ? 'image/png' : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : null;
    return mime ? `data:${mime};base64,${toBase64(bytes)}` : null;
  };
  if (typeof manifest.icon === 'string' && manifest.icon) {
    const icon = resolved.get(manifest.icon) ?? (fromRoot(manifest.icon) !== null ? resolved.get(fromRoot(manifest.icon)!) : undefined);
    if (!icon) warn(`The manifest names an icon the bundle does not have: ${manifest.icon}. The card will show an initial.`);
    else if (icon.length > MAX_ICON_BYTES) warn(`The icon is ${fmt(icon.length)}; the directory shows icons up to ${fmt(MAX_ICON_BYTES)}, so the card will show an initial.`);
    else {
      iconDataUrl = iconToDataUrl(manifest.icon, icon);
      if (!iconDataUrl) warn(`The icon ${manifest.icon} is not a PNG, JPEG, WebP or SVG, so the directory will not show it.`);
    }
  } else {
    for (const candidate of ['icon.svg', 'icon.png', 'icon.webp', 'assets/icon.svg', 'assets/icon.png', 'assets/icon.webp', 'favicon.svg', 'favicon.png']) {
      const bytes = resolved.get(candidate);
      if (bytes && bytes.length > 0 && bytes.length <= MAX_ICON_BYTES) {
        iconDataUrl = iconToDataUrl(candidate, bytes);
        if (iconDataUrl) break;
      }
    }
    if (!thumbnailDataUrl && !iconDataUrl) listing('No icon in the bundle. Without a thumbnail the card uses the first letter of the name.');
  }

  const backendObj = manifest.backend && typeof manifest.backend === 'object' ? (manifest.backend as Record<string, unknown>) : null;
  const backendRuntime = typeof backendObj?.runtime === 'string' && backendObj.runtime.trim() ? backendObj.runtime.trim().toLowerCase() : null;
  const rawAuthor = manifest.author;
  const manifestAuthor =
    typeof rawAuthor === 'string'
      ? rawAuthor.trim() || undefined
      : rawAuthor && typeof rawAuthor === 'object' && typeof (rawAuthor as { name?: unknown }).name === 'string'
        ? (rawAuthor as { name: string }).name.trim() || undefined
        : undefined;
  const manifestCategory = typeof manifest.category === 'string' && manifest.category.trim() ? manifest.category.trim() : undefined;
  const manifestSubcategory = typeof manifest.subcategory === 'string' && manifest.subcategory.trim() ? manifest.subcategory.trim() : undefined;
  const manifestTags = Array.isArray(manifest.tags)
    ? manifest.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).map((t) => t.trim()).slice(0, 8)
    : undefined;

  // Size is not a rule, but it is a wait on a phone before the first frame.
  const large = paths.filter((p) => resolved.get(p)!.length > LARGE_FILE_BYTES);
  for (const p of large.slice(0, 5)) warn(`${p} is ${fmt(resolved.get(p)!.length)}; every visitor downloads it before the app opens.`);
  if (large.length > 5) warn(`${large.length - 5} more files are over ${fmt(LARGE_FILE_BYTES)}.`);
  if (total > LARGE_BUNDLE_BYTES && total <= MAX_UNCOMPRESSED) warn(`The bundle unpacks to ${fmt(total)}. Say so in the description, and consider what a phone on mobile data will make of it.`);

  return finish({
    name,
    version,
    description,
    main,
    files: paths.length,
    bytes: total,
    capabilities,
    storagePolicies,
    execution,
    pythonPackages,
    iconDataUrl,
    ...(thumbnailDataUrl && { thumbnailDataUrl }),
    backendRuntime,
    applicationRuntime: appRuntimeCheck.runtime,
    manifestAuthor,
    manifestCategory,
    manifestSubcategory,
    manifestTags,
  });
}
