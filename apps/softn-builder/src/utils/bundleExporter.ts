/**
 * Bundle Exporter - Creates .softn ZIP bundles
 *
 * The manifest is the one the bundle came with, patched, not a new one. The
 * export used to rebuild it from six fields: the entry file was chosen by
 * searching the UI paths for "main.ui" (so an app whose entry was `app.ui`
 * and which also had a `not-main.ui` was exported pointing at the wrong
 * file), the window was reset to 1200×800, `config.execution` and every
 * field the Builder did not know were dropped, and the `server` group went
 * with the server files. Now the retained manifest is copied and only what
 * the Builder edits is written over it: name, version, description, theme
 * mode, icon, and the four file groups it rebuilds. `main` is the declared
 * entry, followed through a rename by file id, never guessed.
 *
 * Every .xdb entry is written by utils/xdbFormat.ts, for both export paths.
 *
 * A file the Builder would write as it was read goes back as it came, byte
 * for byte: the manifest, each .xdb, and the byte-order mark at the front of
 * a page or a logic file. An untouched export rewrote them: the same to the
 * runtime, and still a change to a file nobody touched (the .xdb files of
 * four demos gained a `schema` and the Builder's spelling of their records,
 * and a logic file lost its mark).
 */

import { webArchiveEntries } from '@softn/editor-shared/prepareWebSource';
import { zipSync, strToU8 } from 'fflate';
import { isUnsafeEntryName, openBundleArchive } from '@softn/core/authoring';
import { zeroConfigEntry } from '@softn/bundle-format/engine';
import type {
  CanvasElement,
  CollectionDef,
  AssetFile,
  UIFileState,
  LogicFileState,
} from '../types/builder';
import { generateSource } from './sourceGenerator';
import { logicSrcOf } from './logicFiles';
import { isThemeMode } from './themeMode';
import { base64ToBytes, bytesToBase64 } from './base64';
import { debug } from './debug';
import { buildPermissionJson, type PermissionDeclaration } from './permissions';
import { envelopeFor, serializeXdb, type XdbRecordEnvelope } from './xdbFormat';
import { resolveEntry } from './bundleValidator';
import { isDesktop, saveDesktopFile, type BundleFileHandle } from './desktop';
import { isObject, stripSlash } from './values';

export const BUNDLE_FORMAT_VERSION = '1.0';

export interface BundleManifest {
  formatVersion?: string;
  name: string;
  version: string;
  description: string;
  main: string;
  icon?: string;
  files: {
    ui: string[];
    logic: string[];
    xdb: string[];
    assets: string[];
    /** Server-side logic; the Builder carries these through, it does not edit them. */
    server?: string[];
  };
  config: {
    window: {
      title: string;
      width: number;
      height: number;
    };
    theme: {
      mode: 'light' | 'dark' | 'system';
    };
  };
}

/**
 * A collection's .xdb as it was in the archive, and the Builder's writing of
 * the collection as it was read (null until that is known): while the
 * Builder would write that still, the file goes back as it came.
 */
export interface KeptXdb {
  bytes: Uint8Array;
  written: string | null;
}

/** What an opened bundle carried that the export writes back rather than rebuilds. */
export interface RetainedExportSource {
  /** The manifest as read, or null for a project made in the Builder. */
  manifest: Record<string, unknown> | null;
  /** The manifest.json as it was in the archive, written back as it came while the export would write the same. */
  manifestBytes?: Uint8Array | null;
  /** Validated entries the Builder does not model, written back verbatim. */
  extraEntries: Map<string, Uint8Array>;
  /** Where the icon was, when the bundle had one. */
  iconPath: string | null;
  /** Where each collection's .xdb was, by collection name. */
  xdbPaths: Map<string, string>;
  /** Each collection's .xdb as it was in the archive, by collection name. */
  xdbFiles?: ReadonlyMap<string, KeptXdb>;
}

const BYTE_ORDER_MARK = [0xef, 0xbb, 0xbf];

/** Whether text in `bytes` begins with the UTF-8 byte-order mark, which decoding takes away. */
export function startsWithByteOrderMark(bytes: Uint8Array): boolean {
  return BYTE_ORDER_MARK.every((byte, at) => bytes[at] === byte);
}

/** Whether `bytes` are UTF-8 text. Read as if they were, each letter that is not one becomes "�", and is written so. */
export function isUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/** What a file keeps of its bytes that its text does not say: a byte-order mark, and bytes that are no UTF-8. */
export function heldFromBytes(bytes: Uint8Array): Pick<LogicFileState, 'bom' | 'notUtf8'> {
  return {
    ...(startsWithByteOrderMark(bytes) ? { bom: true } : {}),
    ...(isUtf8(bytes) ? {} : { notUtf8: bytesToBase64(bytes) }),
  };
}

/** `text` as the bytes of a file, with the byte-order mark the file had: or the bytes it was read from, when they were not UTF-8 and it is still what they read as. */
function fileBytes(text: string, { bom, notUtf8 }: Pick<LogicFileState, 'bom' | 'notUtf8'>): Uint8Array {
  if (notUtf8 !== undefined) {
    const read = base64ToBytes(notUtf8);
    if (new TextDecoder().decode(read) === text) return read;
  }
  const body = strToU8(text);
  if (!bom) return body;
  const bytes = new Uint8Array(BYTE_ORDER_MARK.length + body.length);
  bytes.set(BYTE_ORDER_MARK);
  bytes.set(body, BYTE_ORDER_MARK.length);
  return bytes;
}

/** The manifest's bytes: as it came, where the export writes what was read; else written anew. */
function manifestBytes(manifest: Record<string, unknown>, source?: RetainedExportSource): Uint8Array {
  const written = JSON.stringify(manifest, null, 2);
  const read = source?.manifestBytes;
  if (read) {
    try {
      if (JSON.stringify(JSON.parse(new TextDecoder().decode(read)), null, 2) === written) return read;
    } catch {
      // Not readable as it was: written anew.
    }
  }
  return strToU8(written);
}

/** The text of a collection's .xdb, as the Builder writes it. */
export function xdbText(collection: CollectionDef, records: XdbRecordEnvelope[] | undefined): string {
  return serializeXdb({
    name: collection.name,
    schema: { alias: collection.alias ?? collection.name, fields: collection.fields ?? [] },
    records: records ?? (collection.seedData || []).map((data) => envelopeFor(collection.name, data, undefined)),
  });
}

interface SharedOptions {
  name: string;
  version: string;
  description: string;
  themeMode: 'light' | 'dark' | 'system';
  collections: CollectionDef[];
  /**
   * The records each collection is written with, by collection name. A
   * collection without an entry is written from its `seedData` with fresh
   * identity, which is right only for a collection that never had any.
   */
  records?: Map<string, XdbRecordEnvelope[]>;
  assets: AssetFile[];
  icon?: Uint8Array;
  /** Where the icon goes in the archive; `assets/icon.png` when not said. */
  iconPath?: string;
  /** What the app declares it needs; nothing declared writes no permission.json. */
  permissions?: PermissionDeclaration;
  /**
   * The Python packages the app asks for, written as `config.python.packages`
   * (removed when empty). Absent: whatever the retained manifest said stays.
   */
  pythonPackages?: string[];
  /** Project runtime format (`'web'` for SoftN v2 Web App Containers, `'ui'` for legacy `.ui` bundles). */
  projectFormat?: 'ui' | 'web';
  /** What the opened bundle carried; absent for a project made here. */
  source?: RetainedExportSource;
}

export interface BundleOptions extends SharedOptions {
  elements: Map<string, CanvasElement>;
  rootId: string;
  logicSource: string;
  /** The entry file's path; `ui/main.ui` when not said. */
  main?: string;
}

export interface MultiBundleOptions extends SharedOptions {
  uiFiles: Map<string, UIFileState>;
  logicFiles: Map<string, LogicFileState>;
  /**
   * The entry file's path: the declared entry followed through renames, or
   * `ui/main.ui` for a project made here — the caller knows which. When not
   * said, `ui/main.ui` if the project has it, else the only UI file if there
   * is one; never a search of the names. A path that is not a UI file of
   * the project is refused rather than replaced.
   */
  main?: string;
}

/** The entry file when the caller did not say: the conventional one, or the only one. */
function defaultMain(uiPaths: string[]): string {
  if (uiPaths.includes('ui/main.ui')) return 'ui/main.ui';
  if (uiPaths.includes('index.html')) return 'index.html';
  if (uiPaths.length === 1) return uiPaths[0];
  throw new Error('The project has no ui/main.ui to be its entry file. Create one, or name one main.ui.');
}

/**
 * The .xdb files the retained manifest lists that the Builder could not read
 * when the bundle was opened (one that did not parse, or that repeated a
 * collection): the loader keeps each among the entries it does not model, as
 * it came (bundleLoader.ts). Their archive paths, in the manifest's order.
 */
export function unreadXdbPaths(source: RetainedExportSource | undefined): string[] {
  const paths: string[] = [];
  for (const path of declaredXdb(source)) {
    const found = source ? resolveEntry(source.extraEntries, path, 'xdb') : undefined;
    if (found && !paths.includes(found.path)) paths.push(found.path);
  }
  return paths;
}

/** The .xdb paths the retained manifest lists, as written. */
function declaredXdb(source: RetainedExportSource | undefined): string[] {
  const files = source?.manifest && isObject(source.manifest.files) ? source.manifest.files : {};
  return Array.isArray(files.xdb) ? files.xdb.filter((path): path is string => typeof path === 'string') : [];
}

/**
 * Archive paths of .xdb files in the order the retained manifest lists them,
 * and those it does not list after them, in the order given. Kept files and
 * written ones are listed together, so a file kept as it came keeps its
 * place, and an untouched export writes the manifest back as it came.
 */
function inDeclaredOrder(paths: string[], source: RetainedExportSource | undefined): string[] {
  const declared = declaredXdb(source);
  const place = (path: string) => {
    const found = declared.findIndex((name) => resolveEntry(new Map([[path, new Uint8Array(0)]]), name, 'xdb') !== undefined);
    return found < 0 ? declared.length : found;
  };
  return paths
    .map((path, given) => ({ path, given, place: place(path) }))
    .sort((a, b) => a.place - b.place || a.given - b.given)
    .map((entry) => entry.path);
}

/** Where a collection's .xdb goes: where it was, or `xdb/<name>.xdb`. */
function xdbPathFor(name: string, source?: RetainedExportSource): string {
  return source?.xdbPaths.get(name) ?? `xdb/${name}.xdb`;
}

/**
 * The manifest's logic list as export writes it: the helpers the retained
 * manifest declared, in their order, while they are still in the project,
 * then every other logic file. Helper initialization order is meaningful, so
 * a rename or rebuild must not reorder still-declared helpers. The preview
 * composes with this same list, so a helper runs there when and only when it
 * runs in the exported app.
 */
export function exportedLogicPaths(retainedManifest: Record<string, unknown> | null, logicPaths: readonly string[]): string[] {
  const files = retainedManifest && isObject(retainedManifest.files) ? retainedManifest.files : {};
  const declared = Array.isArray(files.logic)
    ? files.logic.filter((path): path is string => typeof path === 'string' && logicPaths.includes(path))
    : [];
  return [...new Set([...declared, ...logicPaths])];
}

/**
 * `config` with `python.packages` set to `packages`, or without it when there
 * are none — and without `python` at all when nothing else is left in it.
 * Anything else the retained `config.python` carried is kept.
 */
export function withPythonPackages(config: Record<string, unknown>, packages: readonly string[]): Record<string, unknown> {
  const next = { ...config };
  const python = isObject(next.python) ? { ...next.python } : {};
  if (packages.length > 0) python.packages = [...packages];
  else delete python.packages;
  if (Object.keys(python).length > 0) next.python = python;
  else delete next.python;
  return next;
}

/**
 * The manifest the preview gives the composer: the retained one (or none)
 * with what export would change in it that the composer reads — the logic
 * list, and the Python packages. The composer reads `manifest.json` from the
 * files it is given, and refuses an `import torch` it does not declare.
 */
export function previewManifest(
  retainedManifest: Record<string, unknown> | null,
  logicPaths: readonly string[],
  pythonPackages: readonly string[] | undefined
): Record<string, unknown> {
  const manifest: Record<string, unknown> = retainedManifest
    ? (JSON.parse(JSON.stringify(retainedManifest)) as Record<string, unknown>)
    : { formatVersion: BUNDLE_FORMAT_VERSION };
  const files = isObject(manifest.files) ? { ...manifest.files } : {};
  files.logic = exportedLogicPaths(retainedManifest, logicPaths);
  manifest.files = files;
  if (pythonPackages !== undefined) {
    manifest.config = withPythonPackages(isObject(manifest.config) ? manifest.config : {}, pythonPackages);
  }
  return manifest;
}

/**
 * The manifest to write: the retained one with the Builder's edits over it,
 * or a fresh one for a project that never had a manifest. Whatever the
 * retained manifest carried that the Builder does not edit — window and
 * runtime settings, `files.server`, fields from a newer format — is kept
 * exactly, in its place.
 */
function composeManifest(
  options: SharedOptions,
  groups: { ui: string[]; logic: string[]; xdb: string[]; assets: string[] },
  main: string,
  iconPath: string | null
): Record<string, unknown> {
  const retained = options.source?.manifest;
  const isWeb = options.projectFormat === 'web' || retained?.engine === 2 || retained?.container === true;
  const manifest: Record<string, unknown> = retained
    ? (JSON.parse(JSON.stringify(retained)) as Record<string, unknown>)
    : isWeb
      ? { formatVersion: 2, engine: 2 }
      : { formatVersion: BUNDLE_FORMAT_VERSION };
  if (isWeb && manifest.engine === undefined) {
    manifest.engine = 2;
  }

  manifest.name = options.name;
  manifest.version = options.version;
  if (!retained || 'description' in retained || options.description !== '') {
    manifest.description = options.description;
  }
  manifest.main = main;
  if (iconPath) manifest.icon = iconPath;
  else delete manifest.icon;

  // Web containers (`engine: 2`) do not require a `files` index in manifest.json.
  // If an opened v2 manifest omitted `files`, keep it omitted so untouched exports
  // round-trip byte-for-byte.
  if (!retained || !isWeb || 'files' in retained) {
    const files = isObject(manifest.files) ? { ...manifest.files } : {};
    // Each group is the project's list. A group with nothing in it is written
    // for a project made here, and for a manifest that had the group; a
    // manifest that listed no `xdb` or no `assets` is not given an empty one.
    const had = isObject(retained?.files) ? retained.files : null;
    const group = (name: string, paths: string[]): void => {
      if (!retained || paths.length > 0 || (had !== null && name in had)) files[name] = paths;
      else delete files[name];
    };
    group('ui', groups.ui);
    group('logic', exportedLogicPaths(retained ?? null, groups.logic));
    group('xdb', groups.xdb);
    group('assets', groups.assets);
    manifest.files = files;
  }

  const config = isObject(manifest.config) ? { ...manifest.config } : {};
  if (!retained && isWeb && config.execution === undefined) {
    config.execution = 'worker';
  }
  const previousName = typeof retained?.name === 'string' ? retained.name : null;
  // A project made here starts with a window, as the Builder's own projects
  // always have. A manifest that came with none leaves with none: the
  // Builder has no control that sets one, and `{ title, width: 1200, height:
  // 800 }` was written into every bundle that passed through, a setting
  // nobody chose.
  if (!retained || isObject(config.window)) {
    const window = isObject(config.window) ? { ...config.window } : { title: options.name, width: 1200, height: 800 };
    // The window title tracked the app's name when it was the same; a title
    // set to something else is a setting the Builder has no control for.
    if (previousName !== null && window.title === previousName) window.title = options.name;
    config.window = window;
  }
  // The theme is declared when a person chose a side, when the manifest
  // declared one of the three words, and in a project that never had a
  // manifest, where the field shows what it starts as. A manifest that came
  // with no word, or with one the Builder does not know, is a project that
  // follows the device ("system" in the field): while it still does, the
  // manifest is left saying what it said. The mode was always written, and
  // read as "light" where there was none, so an untouched export pinned an
  // app that followed its visitor's device (utils/themeMode.ts).
  const declared = isObject(config.theme) ? config.theme.mode : undefined;
  if (!retained || options.themeMode !== 'system' || isThemeMode(declared)) {
    config.theme = { ...(isObject(config.theme) ? config.theme : {}), mode: options.themeMode };
  }
  const written = options.pythonPackages !== undefined ? withPythonPackages(config, options.pythonPackages) : config;
  // Nor is an empty `config` written into a manifest that had none.
  if (Object.keys(written).length > 0 || (retained !== null && retained !== undefined && 'config' in retained)) manifest.config = written;
  else delete manifest.config;

  return manifest;
}

/**
 * The archive entries every export shares: the declaration, the icon at its
 * own path, the assets, the .xdb entries and the passthrough entries. The
 * icon is listed among the assets once. Returns the assets group.
 */
function addSharedEntries(
  files: Record<string, Uint8Array>,
  options: SharedOptions
): { assets: string[]; xdb: string[]; iconPath: string | null } {
  const assets: string[] = [];
  for (const asset of options.assets) {
    const path = asset.bundlePath || `assets/${asset.name}`;
    if (path.startsWith('/') || path.includes('\\') || path.split('/').includes('..') || /^[A-Za-z]:/.test(path)) {
      throw new Error(`Invalid asset path: ${path}`);
    }
    files[path] = asset.data;
    assets.push(path);
  }

  let iconPath: string | null = null;
  if (options.icon) {
    iconPath = options.iconPath || 'assets/icon.png';
    files[iconPath] = options.icon;
    // Listed among the assets when it lives there, once.
    if (iconPath.startsWith('assets/') && !assets.includes(iconPath)) assets.push(iconPath);
  }

  // A file that came empty is still a file, and goes back as one.
  const permission = options.permissions ? buildPermissionJson(options.permissions) : null;
  if (permission !== null) files['permission.json'] = strToU8(permission);

  // Generate XDB entries, one serializer for both export paths.
  const xdb: string[] = [];
  const unread = unreadXdbPaths(options.source);
  for (const col of options.collections) {
    const path = xdbPathFor(col.name, options.source);
    // Written there, the collection would take the place of a file kept as it came, and what is
    // in that file would be gone from the app without a word: the export is refused instead.
    if (unread.includes(path)) {
      throw new Error(`${path} could not be read when the project was opened, and is kept as it came; the collection "${col.name}" would be written over it. Give the collection another name.`);
    }
    const text = xdbText(col, options.records?.get(col.name));
    const kept = options.source?.xdbFiles?.get(col.name);
    files[path] = kept && kept.written === text ? kept.bytes : strToU8(text);
    xdb.push(path);
  }
  // Listed where they were among the collections the Builder writes, and written below with the
  // other entries kept as they came. A project with none lists its collections as it always has.
  const listed = unread.length > 0 ? inDeclaredOrder([...xdb, ...unread], options.source) : xdb;

  // What the Builder does not model goes back as it came, unless the Builder
  // now has a file of its own at that path.
  for (const [path, bytes] of options.source?.extraEntries ?? []) {
    if (path in files) continue;
    files[path] = bytes;
  }

  return { assets, xdb: listed, iconPath };
}

/**
 * The archive of the entries. They are collected on objects with no prototype,
 * where a path is only ever a key: on a plain one, a file named `__proto__`
 * replaced the object's prototype with its bytes, and the archive had an entry
 * for each byte. fflate collects them again on a plain object of its own, so a
 * file of that name at the root is refused, by name.
 */
function zip(files: Record<string, Uint8Array>): Uint8Array {
  if (Object.hasOwn(files, '__proto__')) {
    throw new Error('Export refused: a file at the bundle\'s root may not be named "__proto__". Rename it.');
  }
  // What a reader would drop is not written: `assets/version..png` was, and every reader left it
  // out (isUnsafeEntryName, theirs), so the export lost the file with nothing said. The
  // pre-flight builds through here, so Export is held back with this as the reason.
  for (const path of Object.keys(files)) {
    if (path.includes('\\') || isUnsafeEntryName(path)) {
      throw new Error(path.includes('..')
        ? `Export refused: "${path}" has two dots in a row, which SoftN takes for a way out of the bundle wherever it opens one, and leaves the file out. Rename it.`
        : `Export refused: "${path}" cannot name a file in a bundle. Rename it.`);
    }
  }
  // Text and code are deflated as small as deflate makes them. What is
  // compressed already (a WebP, a film, a font, an archive) is stored as it
  // is: deflating it again was the longest part of an export and made it no
  // smaller. Everything else is deflated as before. Every reader takes both
  // kinds of entry (@softn/bundle-format's zip.ts). No comment is written:
  // fflate put the one this passed into every entry of the directory, and no
  // reader reads one.
  const entries: Record<string, [Uint8Array, { level: 0 | 6 | 9 }]> = Object.create(null);
  for (const [path, bytes] of Object.entries(files)) {
    entries[path] = [bytes, { level: STORED_AS_IS.test(path) ? 0 : TEXT.test(path) ? 9 : 6 }];
  }
  // ZIP timestamps otherwise change a linked level's SHA-256 on every save.
  // Match Game Studio's stable date for reproducible exports.
  return zipSync(entries, { mtime: new Date(2000, 0, 1) });
}

/**
 * Kinds of file deflate cannot make smaller: their bytes are compressed
 * already. Measured over the bundles the repository ships, a WebP gained
 * nothing; an MP3 still gained 1.5%, a PNG 3% and a JPEG 14%, so those are
 * deflated.
 */
const STORED_AS_IS = /\.(?:webp|avif|heic|heif|jxl|woff2?|zip|gz|tgz|br|xz|bz2|7z|softn|mp4|m4v|mov|webm|ogv|ogg|oga|opus|m4a|aac|flac|ktx2)$/i;

/** Text and code, which deflate's slowest and smallest setting costs no more time on than its usual one. */
const TEXT = /(?:\.(?:ui|logic|[cm]?js|jsx|tsx?|mts|vue|py|php|phtml|rs|toml|ini|ya?ml|css|json|xdb|md|txt|html?|svg|xml|csv|sql)|(?:^|\/)\.htaccess)$/i;

/**
 * Export a .softn bundle as a ZIP file
 */
export async function exportBundle(options: BundleOptions): Promise<Uint8Array> {
  const files: Record<string, Uint8Array> = Object.create(null);
  const main = options.main ?? 'ui/main.ui';
  const hasLogic = options.logicSource.trim().length > 0;

  // Generate main.ui from canvas
  const uiSource = generateSource(
    options.elements,
    options.rootId,
    '', // Logic is in separate file
    options.collections
  );
  // Link that separate file. The loader inlines logic solely by rewriting a
  // `<logic src>` tag, so without one the bundle carries its logic and never
  // runs it — bindings read undefined and handlers do nothing.
  files[main] = strToU8(hasLogic ? `<logic src="../logic/main.logic" />\n${uiSource}` : uiSource);

  // Generate logic file
  if (hasLogic) {
    files['logic/main.logic'] = strToU8(options.logicSource);
  }

  const shared = addSharedEntries(files, options);
  const manifest = composeManifest(
    options,
    { ui: [main], logic: hasLogic ? ['logic/main.logic'] : [], xdb: shared.xdb, assets: shared.assets },
    main,
    shared.iconPath
  );
  files['manifest.json'] = manifestBytes(manifest, options.source);

  return zip(files);
}

/**
 * Export a multi-file .softn bundle from filesStore data
 * Uses originalSource when available (preserves imports like <logic src="./main.logic" />)
 */
export async function exportMultiFileBundle(options: MultiBundleOptions): Promise<Uint8Array> {
  const files: Record<string, Uint8Array> = Object.create(null);

  // Collect all file paths
  const uiPaths: string[] = [];
  const logicPaths: string[] = [];

  // Add UI files
  for (const [, uiFile] of options.uiFiles) {
    const path = stripSlash(uiFile.path);
    uiPaths.push(path);

    // Use originalSource if available, otherwise generate from elements
    let source: string;
    if (uiFile.originalSource !== undefined) {
      source = uiFile.originalSource;
    } else {
      // The file's <logic src> is written with it: that tag is the only
      // thing that links logic to markup — the loader inlines by rewriting it,
      // with no manifest fallback. Without it the bundle ships its logic and
      // never runs it: bindings read undefined and handlers do nothing. The
      // tag names the file this UI file links, whatever its name and
      // language; it used to be `../logic/main.logic` or nothing, so a
      // Python entry file was exported with no logic at all.
      source = generateSource(uiFile.elements, uiFile.rootId, '', options.collections, {
        logicSrc: logicSrcOf(uiFile, options.logicFiles),
        // And the pages it uses: a page with no source has nowhere else to keep them.
        imports: uiFile.imports,
      });
    }

    files[path] = fileBytes(source, uiFile);
    debug('[exportMultiFileBundle] Added UI file:', path, 'length:', source.length);
  }

  const main = options.main !== undefined ? stripSlash(options.main) : defaultMain(uiPaths);
  if (!uiPaths.includes(main)) {
    throw new Error(
      `The entry file "${main}" is not a UI file of this project (it has ${uiPaths.join(', ') || 'none'}). Restore it, or open the project's manifest to change main.`
    );
  }

  // Add logic files (and for v2 web containers, stylesheets/JSON/docs edited as text files)
  const textAssetPaths: string[] = [];
  const isWebExport = options.projectFormat === 'web' || options.source?.manifest?.engine === 2 || options.source?.manifest?.container === true;
  for (const [, logicFile] of options.logicFiles) {
    const path = stripSlash(logicFile.path);
    files[path] = fileBytes(logicFile.content, logicFile);
    if (isWebExport && !/\.(?:m?js|cjs|tsx?|mts|jsx|vue|py|logic)$/i.test(path)) {
      textAssetPaths.push(path);
    } else {
      logicPaths.push(path);
    }
    debug(
      '[exportMultiFileBundle] Added logic file:',
      path,
      'length:',
      logicFile.content.length
    );
  }

  const shared = addSharedEntries(files, options);
  const allAssets = [...shared.assets];
  for (const p of textAssetPaths) {
    if (!allAssets.includes(p)) allAssets.push(p);
  }
  const manifest = composeManifest(
    options,
    { ui: uiPaths, logic: logicPaths, xdb: shared.xdb, assets: allAssets },
    main,
    shared.iconPath
  );
  files['manifest.json'] = manifestBytes(manifest, options.source);

  debug('[exportMultiFileBundle] Creating bundle with', Object.keys(files).length, 'files');

  return zip(isWebExport ? await webArchiveEntries(files) : files);
}

interface ParsedBundle {
  manifest: BundleManifest;
  /** The manifest.json as it was in the archive. */
  manifestBytes: Uint8Array;
  files: Map<string, Uint8Array>;
  /** Entries the reader left out, their names taken for ways out of the bundle. */
  dropped: string[];
  /** True when `manifest.json` was synthesized from a zero-config HTML container. */
  synthesizedManifest?: boolean;
}

/** Parse a .softn bundle from ZIP data. */
export function parseBundle(data: Uint8Array): ParsedBundle {
  // Validated read, shared with softn-web and softn-loader.
  //
  // This used to be a bare `unzipSync`: no size limits, no entry cap, no CRC
  // check, no path filtering. Opening a hostile .softn in the builder therefore
  // bypassed every defence the other two readers had — including the one that
  // catches an archive understating a file's size, which hands this reader a
  // truncated file while every other reader sees the whole one.
  const archive = openBundleArchive(data);
  // What it left out is said when the project opens: saved again, the project has it no more.
  return parseBundleFiles(archive.readAll(), archive.unsafeNames());
}

/** Read a validated archive's entries or files produced by a local starter. */
export function parseBundleFiles(files: Map<string, Uint8Array>, dropped: string[] = []): ParsedBundle {
  // Unwrap a single top-level wrapper folder (e.g. `dist/index.html` -> `index.html`),
  // never stripping `ui/` when a classic SoftN bundle has `ui/main.ui`.
  if (!files.has('manifest.json') && !files.has('index.html') && !files.has('app.html') && !files.has('ui/main.ui') && files.size > 0) {
    let singlePrefix: string | null = null;
    let uniform = true;
    for (const key of files.keys()) {
      if (key.endsWith('/')) continue;
      const slash = key.indexOf('/');
      if (slash <= 0) {
        uniform = false;
        break;
      }
      const prefix = key.slice(0, slash + 1);
      if (singlePrefix === null) singlePrefix = prefix;
      else if (singlePrefix !== prefix) {
        uniform = false;
        break;
      }
    }
    if (uniform && singlePrefix && (files.has(`${singlePrefix}manifest.json`) || files.has(`${singlePrefix}index.html`) || files.has(`${singlePrefix}app.html`))) {
      const unwrapped = new Map<string, Uint8Array>();
      for (const [k, v] of files) {
        if (k.startsWith(singlePrefix) && k.length > singlePrefix.length) {
          unwrapped.set(k.slice(singlePrefix.length), v);
        }
      }
      files = unwrapped;
    }
  }

  // Debug: log all paths in the bundle
  debug('[parseBundle] Files in bundle:', Array.from(files.keys()));

  // The manifest at the root, the one every runtime and the directory read.
  const manifestData = files.get('manifest.json');
  if (!manifestData) {
    // The page every other reader of a manifest-less archive opens (@softn/bundle-format's
    // zeroConfigEntry): index.html, else app.html, else the first page at the root by name.
    // The Builder took a lone page only, and refused a site with two that the runtime opens.
    const htmlEntry = zeroConfigEntry(files.keys());
    if (!htmlEntry) {
      throw new Error('Invalid bundle: missing manifest.json');
    }
    const htmlText = new TextDecoder().decode(files.get(htmlEntry)!);
    const titleMatch = htmlText.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const inferredName = (titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '') || 'Web App';
    const inferred = {
      formatVersion: 2,
      engine: 2,
      name: inferredName.slice(0, 64),
      version: '1.0.0',
      description: '',
      main: htmlEntry,
      config: { execution: 'worker' },
    };
    const inferredBytes = strToU8(JSON.stringify(inferred, null, 2));
    return {
      manifest: inferred as unknown as BundleManifest,
      manifestBytes: inferredBytes,
      files,
      dropped,
      synthesizedManifest: true,
    };
  }

  let manifest: unknown;
  try {
    manifest = JSON.parse(new TextDecoder().decode(manifestData));
  } catch (e) {
    throw new Error(`Invalid bundle: manifest.json is not valid JSON (${e instanceof Error ? e.message : String(e)})`);
  }
  if (!isObject(manifest)) {
    throw new Error('Invalid bundle: manifest.json is not a JSON object');
  }

  return { manifest: manifest as unknown as BundleManifest, manifestBytes: manifestData, files, dropped };
}

/**
 * Write a bundle where Export writes it: the browser's downloads, or on the
 * desktop a place asked for every time. The desktop's answer is handed
 * back as the file it wrote; a download has none to hand back.
 */
export async function exportBundleToFile(
  bundleData: Uint8Array,
  fileName: string,
): Promise<BundleFileHandle | null> {
  if (isDesktop()) return saveDesktopFile(bundleData, fileName, undefined, 'export');
  const blob = new Blob([new Uint8Array(bundleData)], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return null;
}

/**
 * Save bundle data to a file using File System Access API (native save dialog),
 * or fall back to a blob download for unsupported browsers.
 *
 * When `existingHandle` is provided, writes directly to that file (re-save).
 * Returns the file handle for subsequent saves, or null if blob fallback was used.
 */
export async function saveBundleToFile(
  bundleData: Uint8Array,
  suggestedName: string,
  existingHandle?: BundleFileHandle | null,
): Promise<BundleFileHandle | null> {
  if (isDesktop()) {
    return saveDesktopFile(bundleData, `${suggestedName}.softn`,
      existingHandle?.kind === 'desktop-file' ? existingHandle : undefined);
  }
  if (existingHandle?.kind === 'desktop-file') throw new Error('Open this file again before saving it in the browser.');
  const blob = new Blob([new Uint8Array(bundleData)], { type: 'application/zip' });

  // If we have an existing handle, write directly (re-save)
  if (existingHandle) {
    const writable = await existingHandle.createWritable();
    try {
      await writable.write(blob);
      await writable.close();
    } catch (err) {
      await writable.abort();
      throw err;
    }
    return existingHandle;
  }

  // Try File System Access API for native "Save As" dialog
  if ('showSaveFilePicker' in window) {
    const handle = await window.showSaveFilePicker!({
      suggestedName: `${suggestedName}.softn`,
      types: [{
        description: 'SoftN Bundle',
        accept: { 'application/zip': ['.softn'] },
      }],
    });
    const writable = await handle.createWritable();
    try {
      await writable.write(blob);
      await writable.close();
    } catch (err) {
      await writable.abort();
      throw err;
    }
    return handle;
  }

  // Fallback: blob download
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${suggestedName}.softn`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return null;
}
