/**
 * The project as a bundle, from the stores as they stand.
 *
 * Save and the export dialog each built the bundle themselves, in the same
 * twenty lines: flush the canvas into the active file, gather the schema's
 * collections, choose single- or multi-file export. Two copies, and they had
 * already disagreed once (one flushed, one did not). This is the one copy.
 * Everything that wants the bundle — a save, a download, a pre-flight check,
 * a hand-off to the runtime or the directory — asks here.
 *
 * Every store read here happens synchronously, before the first await, so a
 * caller that captures the project's revision and then calls this gets the
 * bundle of that revision (utils/saveProject.ts depends on it).
 */

import { useCanvasStore } from '../stores/canvasStore';
import { useProjectStore } from '../stores/projectStore';
import { currentAssets } from './projectAssets';
import { useSchemaStore } from '../stores/schemaStore';
import { useFilesStore } from '../stores/filesStore';
import { exportBundle, exportMultiFileBundle, type RetainedExportSource } from './bundleExporter';
import { envelopeFor, type XdbRecordEnvelope } from './xdbFormat';
import { debug } from './debug';
import { liveImports } from './pageImports';
import type { CollectionDef } from '../types/builder';
import { withBuilderSchema } from './builderSchemaMetadata';
import { base64ToBytes } from './base64';

/** Bytes and path for a project icon stored as a data URL, or nothing. */
export function decodeIconDataUrl(icon: string | null): { bytes: Uint8Array; path: string } | null {
  if (!icon) return null;
  const m = icon.match(/^data:(image\/(png|jpeg|webp|svg\+xml));base64,(.*)$/s);
  if (!m) return null;
  const ext = m[2] === 'jpeg' ? 'jpg' : m[2] === 'svg+xml' ? 'svg' : m[2];
  try {
    return { bytes: base64ToBytes(m[3]), path: `assets/icon.${ext}` };
  } catch {
    return null;
  }
}

/**
 * The collections a bundle carries: the schema's entities first, then any
 * collection defined by hand that the schema does not already name.
 * References are written by entity name, because ids are minted afresh on
 * every open and would point at nothing after a round trip.
 */
export function gatherCollections(): CollectionDef[] {
  const projectState = useProjectStore.getState();
  const schemaState = useSchemaStore.getState();
  const entityNameById = new Map(schemaState.entities.map((e) => [e.id, e.name]));
  const schemaCollections: CollectionDef[] = schemaState.entities.map((entity) => ({
    name: entity.name,
    alias: entity.alias,
    fields: entity.fields.map((f) =>
      f.refEntity ? { ...f, refEntity: entityNameById.get(f.refEntity) ?? f.refEntity } : f
    ),
    seedData: schemaState.seedData.get(entity.id) || [],
  }));
  const schemaNames = new Set(schemaCollections.map((c) => c.name));
  const manual = projectState.collections.filter((c) => !schemaNames.has(c.name));
  const collections = [...schemaCollections, ...manual];
  // Sessions saved by older editors may already have duplicate names. Refuse
  // to write two collections to one archive path, or two fields to one key.
  const names = new Set<string>();
  for (const collection of collections) {
    if (!collection.name.trim()) throw new Error('Give every collection a name before saving.');
    if (names.has(collection.name)) throw new Error(`Two collections are named "${collection.name}". Rename one in Data before saving.`);
    names.add(collection.name);
    const fields = new Set<string>();
    for (const field of collection.fields ?? []) {
      if (!field.name.trim()) throw new Error(`Give every field in "${collection.name}" a name before saving.`);
      if (fields.has(field.name)) throw new Error(`Collection "${collection.name}" has two fields named "${field.name}". Rename one in Data before saving.`);
      fields.add(field.name);
    }
  }
  return collections;
}

/**
 * The records each schema collection is written with: every live row under
 * the identity it was read or made with, then the tombstones as they were.
 * See utils/xdbFormat.ts for the policy.
 */
export function gatherRecords(now = new Date().toISOString()): Map<string, XdbRecordEnvelope[]> {
  const schemaState = useSchemaStore.getState();
  const records = new Map<string, XdbRecordEnvelope[]>();
  for (const entity of schemaState.entities) {
    const rows = schemaState.seedData.get(entity.id) || [];
    const identity = schemaState.recordIdentity.get(entity.id) || [];
    const live = rows.map((data, i) => envelopeFor(entity.name, data, identity[i], now));
    const tombstones = schemaState.tombstones.get(entity.id) || [];
    records.set(entity.name, [...live, ...tombstones]);
  }
  return records;
}

/**
 * Write the canvas into the file it is editing, so the export carries the
 * latest edit. That is the page the canvas says it holds, which is not the
 * file that is open when a logic file or an asset is open in the middle:
 * the panels still hold the last page then, and what was changed there was
 * written nowhere. A canvas that has not said is taken for the open file's.
 */
export function flushCanvasToActiveFile(): void {
  if (useProjectStore.getState().projectFormat === 'web') return;
  const filesState = useFilesStore.getState();
  const canvasState = useCanvasStore.getState();
  const pageId = canvasState.pageId ?? filesState.activeFileId;
  if (!pageId) return;
  const node = filesState.nodes.get(pageId);
  if (node?.type === 'file' && node.fileType === 'ui') {
    // With the page's imports as they stand now: one the Builder wrote is
    // among them only while an element of the page uses it.
    const written = canvasState.writtenImports;
    const imports = liveImports(canvasState.elements, canvasState.imports, written);
    filesState.updateUIFile(pageId, canvasState.elements, canvasState.rootId, imports, written);
  }
}

/**
 * The entry file's path: the declared entry followed through a rename by its
 * file id; the declared path when that file is gone but another sits at the
 * path; `ui/main.ui` for a project made here. Never a guess from the names.
 */
function resolveMainPath(): string {
  const projectState = useProjectStore.getState();
  const filesState = useFilesStore.getState();
  const uiPaths = [...filesState.uiFiles.values()].map((f) => (f.path.startsWith('/') ? f.path.slice(1) : f.path));
  const { mainFileId, manifest } = projectState.source;
  if (mainFileId) {
    const file = filesState.uiFiles.get(mainFileId);
    if (file) return file.path.startsWith('/') ? file.path.slice(1) : file.path;
  }
  const declared = manifest && typeof manifest.main === 'string' ? manifest.main : null;
  const frontendRoot =
    manifest && typeof (manifest as { frontendRoot?: unknown }).frontendRoot === 'string'
      ? (manifest as { frontendRoot: string }).frontendRoot.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
      : '';
  if (declared) {
    const stripped = declared.trim().replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
    if (uiPaths.includes(stripped)) return stripped;
    if (frontendRoot && uiPaths.includes(`${frontendRoot}/${stripped}`)) {
      return `${frontendRoot}/${stripped}`;
    }
    throw new Error(
      `The entry file "${declared}" is no longer in the project. Restore it, or rename another UI file to that path, before exporting.`
    );
  }
  if (frontendRoot && uiPaths.includes(`${frontendRoot}/index.html`)) {
    return `${frontendRoot}/index.html`;
  }
  if (uiPaths.includes('ui/main.ui')) return 'ui/main.ui';
  if (uiPaths.includes('index.html')) return 'index.html';
  if (uiPaths.length === 1) return uiPaths[0];
  throw new Error('The project has no ui/main.ui to be its entry file. Create one, or name one main.ui.');
}

export async function buildProjectBundle(): Promise<Uint8Array> {
  flushCanvasToActiveFile();

  const projectState = useProjectStore.getState();
  const canvasState = useCanvasStore.getState();
  const filesState = useFilesStore.getState();
  const collections = gatherCollections();
  const records = gatherRecords();
  const icon = decodeIconDataUrl(projectState.icon);
  const retained = projectState.source;
  const schemaState = useSchemaStore.getState();
  const source: RetainedExportSource = {
    manifest: withBuilderSchema(retained.manifest, schemaState.entities, schemaState.relationships),
    manifestBytes: retained.manifestBytes,
    extraEntries: retained.extraEntries,
    iconPath: retained.iconPath,
    xdbPaths: retained.xdbPaths,
    xdbFiles: retained.xdbFiles,
  };
  // The icon stays where the bundle had it when the format still matches;
  // a new icon of another format takes the default path.
  const iconPath =
    icon && retained.iconPath && retained.iconPath.toLowerCase().endsWith(icon.path.slice(icon.path.lastIndexOf('.')).toLowerCase())
      ? retained.iconPath
      : icon?.path;

  // Count the files rather than asking whether any came from a bundle:
  // `originalSource` is only set for files parsed out of an opened bundle, so a
  // project built from scratch would otherwise export only `ui/main.ui`. A
  // project opened from a bundle always takes the multi-file path, whatever
  // its count, because that is the path that keeps original source and the
  // declared entry.
  const hasMultipleFiles = projectState.projectFormat === 'web'
    || filesState.uiFiles.size + filesState.logicFiles.size > 1 || retained.manifest !== null
    || [...filesState.uiFiles.values()].some((file) => file.originalSource !== undefined);

  const common = {
    name: projectState.name,
    version: projectState.version,
    description: projectState.description,
    themeMode: projectState.themeMode,
    collections,
    records,
    assets: currentAssets(filesState, { assets: projectState.assets, source: retained }),
    permissions: projectState.permissions,
    pythonPackages: projectState.pythonPackages,
    projectFormat: projectState.projectFormat,
    icon: icon?.bytes,
    iconPath,
    source,
  };

  if (hasMultipleFiles) {
    debug('[buildProjectBundle] multi-file export');
    return exportMultiFileBundle({
      ...common,
      uiFiles: filesState.uiFiles,
      logicFiles: filesState.logicFiles,
      main: resolveMainPath(),
    });
  }
  debug('[buildProjectBundle] single-file export');
  return exportBundle({
    ...common,
    elements: canvasState.elements,
    rootId: canvasState.rootId,
    logicSource: projectState.logicSource,
  });
}

/** The file name a bundle of this project downloads as. */
export function bundleFileName(name: string, hosted = false): string {
  return `${name.replace(/\s+/g, '-').toLowerCase() || 'untitled'}.${hosted ? 'zip' : 'softn'}`;
}
