/**
 * Bundle Loader - Loads .softn bundles into the builder state
 *
 * What comes out is everything the archive held, in two kinds: the parts the
 * Builder models (UI and logic files, collections and their records, assets,
 * the icon, the declaration) and, as opaque bytes, everything else — the
 * manifest as read, `server/` files, files in groups the Builder does not
 * know, files in no group at all. The second kind used to be dropped on the
 * floor, so a save rewrote the app without its server and without whatever
 * a newer manifest had said. It is kept now and written back as it was.
 *
 * Files are kept at the archive path they were found at. The loader used to
 * prepend `ui/`, `logic/` and so on to any declared path that lacked the
 * folder, which moved files that a legacy manifest named without it; the
 * fallback lookup still exists for those bundles, but a file found at its
 * declared path is not moved (see bundleValidator.resolveEntry).
 */

import { isHostedEditor } from '@softn/editor-shared/hostedEditor';
import { isGeneratedSourceModule } from '@softn/bundle-format/source-modules';
import { editableProject, retainedFiles, type Snapshot } from '@softn/editor-shared/authoring';
import { debug } from './debug';
import { manifestRunsInContainer } from '@softn/bundle-format/engine';
import { MAX_ZIP_INPUT_BYTES, classifyAsset, pageLogicSources, resolveBundlePath } from '@softn/core/authoring';
import { bytesToBase64 } from './base64';
import { countedId } from './ids';
import { ensureFieldIds } from './schemaFields';
import { readBuilderSchema } from './builderSchemaMetadata';
import { heldFromBytes, isUtf8, parseBundle, type BundleManifest } from './bundleExporter';
import { parseSource } from './sourceParser';
import { describeMigrations, migrateElements } from './propMigrations';
import { validateBundle as validateBundleIntegrity, resolveEntry, FILE_GROUPS, type FileGroup } from './bundleValidator';
import { readBundleDeclaration, type PermissionDeclaration } from './permissions';
import { identityOf, parseXdb, type RecordIdentity, type XdbRecordEnvelope } from './xdbFormat';
import { isDesktop, selectDesktopBundle, selectDesktopBundleFile, type DesktopFileHandle } from './desktop';
import type {
  CollectionDef,
  UIFileState,
  LogicFileState,
  UIImport,
  EntityDef,
  SchemaField,
  RelationshipDef,
} from '../types/builder';

/** Divert editable compiled projects before decoding binary entries as pages. */
export class OpenDesigner extends Error {
  constructor(readonly project: Snapshot, readonly retained: Map<string, Uint8Array>) {
    super('Open this project in the visual designer.');
  }
}

export interface LoadedBundle {
  /** A dialog-granted native file, retained only until this workspace closes. */
  sourceHandle?: DesktopFileHandle;
  manifest: BundleManifest;
  /** The manifest.json as it was in the archive, which an untouched export writes back as it came. */
  manifestBytes: Uint8Array;
  /** Each collection's .xdb as it was in the archive, by collection name, for the same. */
  xdbFiles: Map<string, Uint8Array>;
  /** The manifest exactly as parsed, for the export to patch rather than rebuild. */
  rawManifest: Record<string, unknown>;
  uiFiles: Map<string, UIFileState>;
  logicFiles: Map<string, LogicFileState>;
  collections: CollectionDef[];
  entities: EntityDef[];
  relationships: RelationshipDef[];
  seedData: Map<string, Record<string, unknown>[]>;
  /** The identity of each live seed row, aligned with `seedData`, by entity id. */
  recordIdentity: Map<string, RecordIdentity[]>;
  /** Records read with `deleted: true`, verbatim, by entity id. */
  tombstones: Map<string, XdbRecordEnvelope[]>;
  /** Where each collection's .xdb was, by collection name. */
  xdbPaths: Map<string, string>;
  assets: Map<string, Uint8Array>;
  /**
   * Validated entries the Builder does not model: `server/` files, files of
   * unknown groups, files in no group. Written back verbatim; never run.
   */
  extraEntries: Map<string, Uint8Array>;
  /** The archive path of the entry file, and the id of the UI file loaded from it. */
  mainPath: string;
  mainFileId: string;
  warnings: string[];
  /** What the bundle's permission.json declares; nothing when it has none. */
  permissions: PermissionDeclaration;
  /** The manifest's icon as a data URL, when the bundle carries it. */
  iconDataUrl: string | null;
  /** The archive path of the icon, when the manifest named one that exists. */
  iconPath: string | null;
  /** `'web'` when the bundle is a SoftN v2 Web App Container (`@softn/container`), `'ui'` otherwise. */
  projectFormat?: 'ui' | 'web';
}

/** The kinds of picture a project's icon may be: what the export writes back as one (buildProjectBundle.ts, decodeIconDataUrl). */
const ICON_TYPES = new Set(['image/svg+xml', 'image/jpeg', 'image/webp', 'image/png']);

/** The icon named by a manifest, as a data URL the project store keeps. */
function readIcon(bytes: Uint8Array, path: string): string | null {
  const { mime } = classifyAsset(path);
  if (!ICON_TYPES.has(mime)) return null;
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

const generateFileId = (): string => countedId('file_');

function declaredPaths(manifest: BundleManifest, group: FileGroup): string[] {
  const groups = (manifest as { files?: Record<string, unknown> }).files;
  const list = groups && !Array.isArray(groups) && typeof groups === 'object' ? groups[group] : undefined;
  return Array.isArray(list) ? list.filter((p): p is string => typeof p === 'string') : [];
}

/**
 * Load a .softn bundle from Uint8Array data
 */
export async function loadBundle(data: Uint8Array): Promise<LoadedBundle> {
  return loadBundleContents(parseBundle(data));
}

export function loadBundleContents({ manifest, manifestBytes, files, dropped, synthesizedManifest }: ReturnType<typeof parseBundle>): LoadedBundle {
  // The manifest as read, before anything here touches the typed view of it.
  const rawManifest = JSON.parse(JSON.stringify(manifest)) as Record<string, unknown>;

  debug(`[bundleLoader] Bundle format ${manifest.formatVersion ?? '(none, legacy)'}`);

  const rawAppRt =
    rawManifest.applicationRuntime &&
    typeof rawManifest.applicationRuntime === 'object' &&
    !Array.isArray(rawManifest.applicationRuntime)
      ? (rawManifest.applicationRuntime as { id?: unknown })
      : null;
  if (rawAppRt) {
    const project = editableProject(rawManifest, path => files.get(path));
    if (project) {
      if (dropped.length) throw new Error('Cannot safely reopen an app with unsafe file paths.');
      throw new OpenDesigner(project, retainedFiles(project, files));
    }
    const rtId = typeof rawAppRt.id === 'string' && rawAppRt.id ? rawAppRt.id : 'extension';
    throw new Error(
      `This bundle runs a compiled binary under ZIPP runtime extension "${rtId}" and cannot be decoded into SoftN Builder's text editor without corrupting the binary. Open it directly in SoftN Web or Desktop instead.`
    );
  }

  // Validate bundle integrity
  const validation = validateBundleIntegrity(manifest, files, dropped);
  if (!validation.valid) {
    throw new Error(
      `Invalid bundle: ${validation.errors.join('; ')}`
    );
  }

  debug('[bundleLoader] Loaded bundle:', manifest.name, 'v' + manifest.version);

  const uiFiles = new Map<string, UIFileState>();
  const logicFiles = new Map<string, LogicFileState>();
  const collections: CollectionDef[] = [];
  const entities: EntityDef[] = [];
  const seedData = new Map<string, Record<string, unknown>[]>();
  const recordIdentity = new Map<string, RecordIdentity[]>();
  const tombstones = new Map<string, XdbRecordEnvelope[]>();
  const xdbPaths = new Map<string, string>();
  const xdbFiles = new Map<string, Uint8Array>();
  const assets = new Map<string, Uint8Array>();
  const warnings: string[] = [
    ...validation.warnings,
    ...dropped.map((name) => `${name} was left out: SoftN takes ".." anywhere in a path, a leading "/" or a drive letter for a way out of the bundle, and opens no such file. The export will not have it.`),
  ];
  /** Every archive path something here has taken; the rest are passthrough. */
  const consumed = new Set<string>();

  const decoder = new TextDecoder();
  /**
   * Whether a file of a web container that need not be opened here stays with the entries the
   * Builder does not model, because it is not UTF-8: opened, it was written back with "�" for
   * every letter it could not read.
   */
  const leftAsItCame = (path: string, bytes: Uint8Array): boolean => {
    if (isUtf8(bytes)) return false;
    const said = `${path} is not UTF-8 text, so it is kept as it came and cannot be edited here. Save it as UTF-8 to edit it.`;
    if (!warnings.includes(said)) warnings.push(said);
    return true;
  };
  /** Any other such file is opened, and keeps its bytes until it is edited (heldFromBytes). */
  const sayHeld = (path: string, bytes: Uint8Array): void => {
    if (!isUtf8(bytes)) warnings.push(`${path} is not UTF-8 text, and "�" stands here for each letter that could not be read. The export has the file as it came, unless you edit it.`);
  };

  const rawFrontendRoot = rawManifest.frontendRoot;
  const frontendRoot =
    typeof rawFrontendRoot === 'string'
      ? rawFrontendRoot.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
      : '';
  const mainEntry =
    resolveEntry(files, manifest.main, 'ui') ??
    (frontendRoot ? resolveEntry(files, `${frontendRoot}/${manifest.main.replace(/^\/+/, '')}`, 'ui') : null);
  if (!mainEntry) throw new Error(`Invalid bundle: entry file "${manifest.main}" is not in the bundle`);
  let mainFileId: string | null = null;

  // The runtime's rule, and no other (@softn/bundle-format's engine.ts): a bundle with no
  // manifest of its own (one was made for it here), or whose manifest says `"engine": 2`.
  // The Builder had a rule of its own (any TypeScript file, a module script in the page), so
  // a SoftN bundle could be opened as a web container and saved with `"engine": 2` stamped
  // on it, after which every runtime ran it on the other engine.
  // And only over a page: `"engine": 2` with a `.ui` entry is the SoftN bundle its entry is.
  const isWebContainer = Boolean(synthesizedManifest) || manifestRunsInContainer(rawManifest);
  const hasContainerBackend =
    Boolean(rawManifest.backend && typeof rawManifest.backend === 'object' && !Array.isArray(rawManifest.backend)) ||
    [...files.keys()].some((k) =>
      k === 'index.php' ||
      k === 'Cargo.toml' ||
      /^(?:server|backend)\/(?:Cargo\.toml|public\/index\.php|index\.php|server\.(?:js|mjs|ts|py)|app\.py|main\.py|src\/main\.rs)$/i.test(k) ||
      (/^(?:server|backend)\/.*\.(?:php|phtml|rs)$/i.test(k) && !/(?:^|\/)(?:vendor|node_modules)\//i.test(k))
    );
  if (isWebContainer) {
    for (const [path, bytes] of files) {
      if (path.startsWith('__softn_generated__/') && isGeneratedSourceModule(path, decoder.decode(bytes))) consumed.add(path);
    }
  }

  // Load UI files. The entry is loaded whether or not `files.ui` lists it:
  // the runtime reads it by `main`, so a bundle that names it only there is
  // a valid bundle everywhere else and opens here too (listed on export).
  const loadUi = (found: NonNullable<ReturnType<typeof resolveEntry>>): void => {
    const source = decoder.decode(found.bytes);
    sayHeld(found.path, found.bytes);
    const fileId = generateFileId();
    if (found.path === mainEntry.path) mainFileId = fileId;

    if (isWebContainer) {
      const rootId = `root_${fileId}`;
      uiFiles.set(fileId, {
        id: fileId,
        path: found.path,
        elements: new Map([
          [
            rootId,
            {
              id: rootId,
              componentType: 'App',
              props: { theme: 'system' },
              children: [],
              parentId: null,
            },
          ],
        ]),
        rootId,
        imports: [],
        originalSource: source,
        ...heldFromBytes(found.bytes),
      });
      return;
    }

    const parsed = parseSource(source);
    // Props an older Builder wrote under names the components never read
    // (propMigrations.ts) become what the components take; each rewrite is
    // reported so the author sees what moved.
    warnings.push(...describeMigrations(found.path, migrateElements(parsed.elements.values())));

    // Convert parsed imports to UIImport format
    const imports: UIImport[] = parsed.imports || [];

    uiFiles.set(fileId, {
      id: fileId,
      path: found.path,
      elements: parsed.elements,
      rootId: parsed.rootId,
      logicSrc: parsed.logicSrc,
      imports,
      originalSource: source, // Preserve original source for preview
      // The verdict on this text, reached in reading it. Left out, it was
      // reached again for the Files row, the canvas, Code and the first
      // edit, each the whole check over: a fifth of a second for a large page.
      sourceFidelity: parsed.fidelity,
      ...heldFromBytes(found.bytes),
    });

    // Collect collections from this file
    for (const col of parsed.collections) {
      if (!collections.some((c) => c.name === col.name)) {
        collections.push(col);
      }
    }
  };
  for (const uiPath of declaredPaths(manifest, 'ui')) {
    const found = resolveEntry(files, uiPath, 'ui');
    if (!found) {
      // Validation refuses this; the guard is for a manifest edited in between.
      warnings.push(`UI file not found: ${uiPath}`);
      continue;
    }
    if (consumed.has(found.path)) continue;
    if (isWebContainer && found.path !== mainEntry.path && leftAsItCame(found.path, found.bytes)) continue;
    consumed.add(found.path);
    if (found.migrated) warnings.push(`UI file "${uiPath}" was found at "${found.path}"; the export will name it there.`);
    loadUi(found);
  }
  if (!mainFileId) {
    if (consumed.has(mainEntry.path)) {
      // Listed under another group: the runtime would still read it as the entry.
      throw new Error(`Invalid bundle: entry file "${manifest.main}" is listed as something other than a UI file`);
    }
    consumed.add(mainEntry.path);
    loadUi(mainEntry);
  }
  // `loadUi` assigned it through the closure; the compiler cannot see that.
  const entryFileId: string | null = mainFileId;
  if (!entryFileId) throw new Error(`Invalid bundle: entry file "${manifest.main}" could not be loaded`);

  if (isWebContainer) {
    for (const [path, bytes] of files) {
      if (consumed.has(path) || path.endsWith('/') || path.startsWith('assets/') || path.startsWith('server/')) continue;
      if (/\.html?$/i.test(path) && !leftAsItCame(path, bytes)) {
        consumed.add(path);
        loadUi({ path, bytes, migrated: false });
      }
    }
  }

  // Load logic files
  for (const logicPath of declaredPaths(manifest, 'logic')) {
    const found = resolveEntry(files, logicPath, 'logic');
    if (!found) {
      warnings.push(`Logic file not found: ${logicPath}`);
      continue;
    }
    if (consumed.has(found.path)) continue;
    if (isWebContainer && leftAsItCame(found.path, found.bytes)) continue;
    consumed.add(found.path);
    sayHeld(found.path, found.bytes);
    if (found.migrated) warnings.push(`Logic file "${logicPath}" was found at "${found.path}"; the export will name it there.`);

    const fileId = generateFileId();
    logicFiles.set(fileId, { id: fileId, path: found.path, content: decoder.decode(found.bytes), ...heldFromBytes(found.bytes) });
  }

  // A logic file a UI file links with `<logic src>` is the app's logic
  // whether or not `files.logic` lists it: the composer reads it by that
  // reference alone. It used to pass through as an opaque entry — the app
  // ran, and its logic could not be opened or edited in the Builder. It is
  // loaded as logic now, and export lists it. A file another group declares
  // (a server file, say) is that group's and is left to it.
  const otherGroups = new Set(
    FILE_GROUPS.filter((group) => group !== 'logic').flatMap((group) => declaredPaths(manifest, group))
  );
  for (const uiFile of uiFiles.values()) {
    // Every `<logic src>` and `<script src>` it has, read as the composer reads them.
    for (const src of pageLogicSources(uiFile.originalSource ?? '')) {
      let path: string;
      try {
        path = resolveBundlePath(uiFile.path, src);
      } catch {
        continue; // An unsafe path; the composer refuses it when the app runs.
      }
      const bytes = files.get(path);
      if (!bytes || consumed.has(path) || otherGroups.has(path)) continue;
      if (isWebContainer && leftAsItCame(path, bytes)) continue;
      consumed.add(path);
      sayHeld(path, bytes);
      // The v2 runtime follows module references without a files index.
      // Keep such manifests index-free, as composeManifest does on export.
      if (!isWebContainer || 'files' in rawManifest) {
        warnings.push(`Logic file "${path}" is linked by ${uiFile.path} but not listed in manifest.json; the export will list it.`);
      }
      const fileId = generateFileId();
      logicFiles.set(fileId, { id: fileId, path, content: decoder.decode(bytes), ...heldFromBytes(bytes) });
    }
  }

  if (isWebContainer || hasContainerBackend) {
    for (const [path, bytes] of files) {
      if (consumed.has(path) || path.endsWith('/') || path === 'manifest.json' || path === 'permission.json') continue;
      if (/\.xdb$/i.test(path)) continue;
      // On classic `.ui` projects with an embedded sandboxed backend, only auto-load files
      // under `backend/` (or declared backend entry / seedSql) so unrelated assets stay untouched.
      if (!isWebContainer) {
        const backendEntry =
          rawManifest && typeof rawManifest.backend === 'object' && rawManifest.backend !== null
            ? String((rawManifest.backend as { entry?: unknown }).entry ?? '')
            : '';
        const isBackendScript =
          path.startsWith('backend/') ||
          (backendEntry !== '' && path === backendEntry) ||
          /\.sql$/i.test(path);
        if (!isBackendScript) continue;
      }
      // Keep FormLogic's classic `server/*.logic` (and `server/` on apps without a container backend)
      // in extraEntries for FormLogic's BackendEditor; for full-stack containers with PHP/Rust/JS/TS/Py
      // backends under `server/` or `backend/`, load all non-vendor backend scripts into editable `logicFiles`.
      if (/^server\/.*\.logic$/i.test(path)) continue;
      if (path.startsWith('server/') && !hasContainerBackend) continue;
      // Keep bulky third-party dependency trees (e.g. PHP Composer vendor/ or node_modules/)
      // in extraEntries so they round-trip into preview & export without crowding the code tree.
      if (/(?:^|\/)(?:vendor|node_modules)\//i.test(path)) continue;
      if (
        /\.(?:m?js|cjs|tsx?|mts|jsx|vue|py|php|phtml|sql|rs|toml|ini|ya?ml|css|json|md|txt)$/i.test(path) ||
        /(?:^|\/)\.htaccess$/i.test(path)
      ) {
        if (leftAsItCame(path, bytes)) continue;
        consumed.add(path);
        const fileId = generateFileId();
        logicFiles.set(fileId, {
          id: fileId,
          path,
          content: decoder.decode(bytes),
          ...heldFromBytes(bytes),
        });
      }
    }
  }

  // Load XDB files. One the Builder cannot read (it does not parse, or it
  // names a collection another has already given) is kept as it came, with
  // the entries it does not model, and goes back into every export listed
  // where it was (bundleExporter.ts, unreadXdbPaths). It was left out with a
  // toast, and every record in it was gone from the export.
  const unreadXdb = new Map<string, Uint8Array>();
  const xdbCandidates = [...declaredPaths(manifest, 'xdb')];
  if (isWebContainer) {
    for (const path of files.keys()) {
      if (/\.xdb$/i.test(path) && !xdbCandidates.includes(path)) xdbCandidates.push(path);
    }
  }
  debug('[bundleLoader] XDB files in manifest:', xdbCandidates);
  for (const xdbPath of xdbCandidates) {
    const found = resolveEntry(files, xdbPath, 'xdb');
    if (!found) {
      warnings.push(`XDB file not found: ${xdbPath}`);
      continue;
    }
    if (consumed.has(found.path)) continue;
    consumed.add(found.path);

    try {
      const fallbackName = found.path.replace(/^xdb\//, '').replace(/\.xdb$/, '');
      const parsed = parseXdb(decoder.decode(found.bytes), fallbackName);
      const collectionName = parsed.collection;
      const records = parsed.records;
      debug(`[bundleLoader] Loaded XDB: ${collectionName} with ${records.length} records`);
      if (parsed.skipped > 0) {
        warnings.push(`XDB file "${xdbPath}": ${parsed.skipped} record(s) without a usable id or data were skipped, as the runtime skips them.`);
      }
      if (xdbPaths.has(collectionName)) {
        unreadXdb.set(found.path, found.bytes);
        warnings.push(`XDB file "${xdbPath}" repeats collection "${collectionName}": the first is the one edited here, and this one is kept as it came and goes back into the export unchanged.`);
        continue;
      }
      xdbPaths.set(collectionName, found.path);
      xdbFiles.set(collectionName, found.bytes);

      // Prefer the schema the bundle recorded; fall back to sniffing the first
      // seed row only for bundles written before it was recorded at all.
      //
      // Inference cannot recover what it never saw: `required` came back false
      // for everything, select options and references were dropped, and a
      // collection with no rows yet came back with no fields — so a save and
      // reopen silently emptied half the work the Data view exists to do.
      const declared = parsed.schema;
      let fields: SchemaField[] = [];
      if (declared && declared.fields.length > 0) {
        fields = ensureFieldIds(declared.fields);
      } else if (!declared && records.length > 0) {
        const sampleData = records[0].data || {};
        for (const [key, value] of Object.entries(sampleData)) {
          fields.push({
            id: `field_${key}`,
            name: key,
            type: inferFieldType(value),
            required: false,
          });
        }
      }

      // Create entity definition
      const entityId = `entity_${collectionName}`;
      entities.push({
        id: entityId,
        name: collectionName,
        alias: declared?.alias || collectionName,
        fields,
        position: { x: 100 + entities.length * 300, y: 100 },
      });

      // Rows for the Data view, and the identity each was read with, in the
      // same order. Tombstones are kept apart, verbatim.
      const flatRecordData = records.map((r) => r.data);
      seedData.set(entityId, flatRecordData);
      recordIdentity.set(entityId, records.map(identityOf));
      if (parsed.tombstones.length > 0) tombstones.set(entityId, parsed.tombstones);

      // Also update collection with seed data
      const fullRecords = [...records, ...parsed.tombstones] as Record<string, unknown>[];
      const existingCol = collections.find((c) => c.name === collectionName);
      if (existingCol) {
        existingCol.fields = fields;
        existingCol.seedData = flatRecordData;
        existingCol.fullRecords = fullRecords; // Keep full records for preview
      } else {
        collections.push({
          name: collectionName,
          alias: declared?.alias || collectionName,
          fields,
          seedData: flatRecordData,
          fullRecords, // Keep full records for preview
        });
      }
    } catch (e) {
      unreadXdb.set(found.path, found.bytes);
      warnings.push(`XDB file "${xdbPath}" could not be read (${e instanceof Error ? e.message : 'unknown error'}): it is kept as it came and goes back into the export unchanged.`);
    }
  }

  // Load assets
  for (const assetPath of declaredPaths(manifest, 'assets')) {
    const found = resolveEntry(files, assetPath, 'assets');
    if (!found) continue;
    if (consumed.has(found.path)) continue;
    if (isWebContainer || hasContainerBackend) {
      // Never pull vendored dependency trees, SQLite database images, or classic server/*.logic
      // into UI assetFiles even if Studio or another tool listed them in manifest.files.assets:
      // keeping them in extraEntries lets SqliteDatabaseAdmin and Dependencies handle them cleanly.
      if (/(?:^|\/)(?:vendor|node_modules)\//i.test(found.path)) continue;
      if (/\.(?:db|sqlite|sqlite3)$/i.test(found.path)) continue;
      if (/^server\/.*\.logic$/i.test(found.path)) continue;
      if (found.path.startsWith('server/') && !hasContainerBackend) continue;
    }
    consumed.add(found.path);
    assets.set(found.path, found.bytes);
  }
  if (isWebContainer) {
    for (const [path, bytes] of files) {
      if (consumed.has(path) || path.endsWith('/') || path === 'manifest.json' || path === 'permission.json') continue;
      if (path.startsWith('server/')) continue;
      if (path === manifest.icon) continue;
      // Keep vendored dependency trees and backend database/source files in extraEntries rather than UI assets
      if (/(?:^|\/)(?:vendor|node_modules)\//i.test(path)) continue;
      if (/\.(?:php|phtml|sql|rs|toml|ini|db|sqlite|sqlite3|htaccess)$/i.test(path)) continue;
      if (classifyAsset(path).binary || path.startsWith('assets/')) {
        consumed.add(path);
        assets.set(path, bytes);
      }
    }
  }

  // The icon, wherever the manifest put it. It is an asset when it is in the
  // assets group; either way the project keeps it as a data URL too.
  let iconDataUrl: string | null = null;
  let iconPath: string | null = null;
  if (typeof manifest.icon === 'string' && manifest.icon) {
    const found = resolveEntry(files, manifest.icon, 'assets');
    if (found) {
      iconDataUrl = readIcon(found.bytes, found.path);
      iconPath = found.path;
      consumed.add(found.path);
    } else {
      warnings.push(`Icon "${manifest.icon}" named by the manifest is not in the bundle.`);
    }
  }

  const permissionEntry = files.get('permission.json');
  // As the runtime reads it: the file, else the manifest's older `permissions` block.
  const permissions = readBundleDeclaration(permissionEntry ? decoder.decode(permissionEntry) : undefined, rawManifest);
  consumed.add('permission.json');
  consumed.add('manifest.json');

  // Everything else passes through as it is: server files, files of groups
  // the Builder does not know, files no group names. Each has already been
  // through the bounded reader's path and checksum checks. Nothing is run.
  const extraEntries = new Map<string, Uint8Array>(unreadXdb);
  for (const [path, bytes] of files) {
    if (consumed.has(path)) continue;
    if (path.endsWith('/')) continue;
    extraEntries.set(path, bytes);
  }
  for (const group of FILE_GROUPS) {
    if (group === 'ui' || group === 'logic' || group === 'xdb' || group === 'assets') continue;
    for (const declared of declaredPaths(manifest, group)) {
      const found = resolveEntry(files, declared, group);
      if (found && !extraEntries.has(found.path) && !consumed.has(found.path)) extraEntries.set(found.path, found.bytes);
    }
  }

  debug('[bundleLoader] Loaded:', uiFiles.size, 'UI files,', logicFiles.size, 'logic files,', extraEntries.size, 'passthrough entries');
  debug(
    '[bundleLoader] Entities:',
    entities.length,
    entities.map((e) => `${e.name}(${e.id})`)
  );

  // Turn the reference names the exporter wrote back into this session's entity
  // ids. Every id here was generated a moment ago, so a reference stored as an
  // id would point at an entity from a previous run — which is to say, nothing.
  // A name that matches nothing is dropped rather than left dangling, so the
  // picker shows "no collection selected" instead of silently pointing nowhere.
  const entityIdByName = new Map(entities.map((e) => [e.name, e.id]));
  for (const entity of entities) {
    entity.fields = entity.fields.map((field) => {
      if (!field.refEntity) return field;
      return { ...field, refEntity: entityIdByName.get(field.refEntity) };
    });
  }

  if (warnings.length > 0) {
    console.warn('[bundleLoader] Warnings:', warnings);
  }

  const diagram = readBuilderSchema(rawManifest, entities);

  return {
    manifest,
    manifestBytes,
    rawManifest,
    uiFiles,
    logicFiles,
    collections,
    entities: diagram.entities,
    relationships: diagram.relationships,
    seedData,
    recordIdentity,
    tombstones,
    xdbPaths,
    xdbFiles,
    assets,
    extraEntries,
    mainPath: mainEntry.path,
    mainFileId: entryFileId,
    warnings,
    permissions,
    iconDataUrl,
    iconPath,
    projectFormat: isWebContainer ? 'web' : 'ui',
  };
}

/**
 * Infer field type from value
 */
function inferFieldType(
  value: unknown
): 'string' | 'number' | 'boolean' | 'date' | 'email' | 'url' {
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'string') {
    // Check for email
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return 'email';
    // Check for URL
    if (/^https?:\/\//.test(value)) return 'url';
    // Check for date
    if (/^\d{4}-\d{2}-\d{2}/.test(value)) return 'date';
  }
  return 'string';
}

/** The bundle in a file a person chose or dropped: a .softn or .zip as it is, a Game Studio project made into one. */
export async function readBundleFile(file: File): Promise<Uint8Array> {
  if (file.size > MAX_ZIP_INPUT_BYTES) throw new Error('This file is too large. The largest that can be opened is 200 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isHostedEditor() || !/\.game\.json$/i.test(file.name)) return bytes;
  const { bundleGame, parseGameProject } = await import('../../../shared/gameStudio');
  return bundleGame(parseGameProject(bytes));
}

/**
 * Prompt user to select a .softn file. Resolves null when the picker was
 * closed without a choice; rejects when the chosen file could not be read.
 */
export async function selectBundleFile(): Promise<Uint8Array | null> {
  if (isDesktop()) return selectDesktopBundle();
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = isHostedEditor() ? '.softn,.zip' : '.softn,.zip,.game.json';

    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }

      try {
        resolve(await readBundleFile(file));
      } catch (e) {
        // A file that cannot be read is a failure to report, not a cancel.
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    };

    input.oncancel = () => {
      resolve(null);
    };

    input.click();
  });
}

/**
 * Load a bundle file and return parsed result
 */
export async function openBundleFile(): Promise<LoadedBundle | null> {
  const selected = isDesktop() ? await selectDesktopBundleFile() : null;
  const data = isDesktop() ? selected?.bytes : await selectBundleFile();
  if (!data) return null;

  try {
    const bundle = await loadBundle(data);
    if (selected) bundle.sourceHandle = selected.handle;
    return bundle;
  } catch (e) {
    if (e instanceof OpenDesigner) throw e;
    console.error('Failed to load bundle:', e);
    throw new Error(`Failed to load bundle: ${e instanceof Error ? e.message : 'Unknown error'}`);
  }
}
