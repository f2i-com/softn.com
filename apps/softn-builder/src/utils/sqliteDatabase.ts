/**
 * Builder adapter over `@softn/editor-shared/sqliteDatabase`.
 *
 * Bridges Builder's `projectStore` + `filesStore` (`extraEntries`, `logicFiles`, `assetFiles`)
 * to the shared XDB SQLite 3 WASM session and discovery engine.
 */

import type { LoadedXdbBindings } from '@softn/container';
import {
  SqliteSession as SharedSqliteSession,
  buildNewSqliteDatabase,
  createEmptySqliteBytes,
  detectSqliteDatabases,
  formatSqlLiteral,
  isMutatingSql,
  isReadOnlySql,
  normalizeSqlitePath,
  quoteSqlIdent,
  splitSqlStatements,
  sqliteBytesSignature,
  takenSqliteDatabaseReason,
  upsertSqliteManifest,
  type ProjectSqliteDatabase,
  type SqliteBrowseResult,
  type SqliteColumnInfo,
  type SqliteExecResult,
  type SqliteFileIndex,
  type SqliteForeignKeyInfo,
  type SqliteIndexInfo,
  type SqliteNewColumnSpec,
  type SqliteTableStructure,
  type SqliteTableSummary,
} from '@softn/editor-shared/sqliteDatabase';
import { useFilesStore } from '../stores/filesStore';
import { useProjectStore, type RetainedSource } from '../stores/projectStore';
import type { AssetFile, LogicFileState, ProjectFileNode } from '../types/builder';

export {
  formatSqlLiteral,
  isMutatingSql,
  isReadOnlySql,
  quoteSqlIdent,
  splitSqlStatements,
  sqliteBytesSignature,
  type ProjectSqliteDatabase,
  type SqliteBrowseResult,
  type SqliteColumnInfo,
  type SqliteExecResult,
  type SqliteForeignKeyInfo,
  type SqliteIndexInfo,
  type SqliteNewColumnSpec,
  type SqliteTableStructure,
  type SqliteTableSummary,
};

export function readProjectSqliteTextFile(
  path: string,
  logicFiles: ReadonlyMap<string, LogicFileState>,
  extraEntries: ReadonlyMap<string, Uint8Array>
): string | null {
  const norm = normalizeSqlitePath(path);
  for (const lf of logicFiles.values()) {
    if (normalizeSqlitePath(lf.path) === norm) return lf.content;
  }
  const extra = extraEntries.get(norm);
  if (extra) return new TextDecoder().decode(extra);
  return null;
}

/** The project's assets, each under the path it has now: a rename or a move changes its node alone. */
export function currentAssetFiles(files: {
  assetFiles: ReadonlyMap<string, AssetFile>;
  nodes: ReadonlyMap<string, ProjectFileNode>;
}): Map<string, AssetFile> {
  return new Map([...files.assetFiles].map(([id, asset]) => [id, { ...asset, bundlePath: files.nodes.get(id)?.path ?? asset.bundlePath }]));
}

/** The project's files as the discovery reads them. */
function sqliteIndex(
  source: Pick<RetainedSource, 'manifest' | 'extraEntries'>,
  logicFiles: ReadonlyMap<string, LogicFileState>,
  assetFiles: ReadonlyMap<string, AssetFile>
): SqliteFileIndex {
  const textFiles = new Map<string, string>();
  for (const lf of logicFiles.values()) {
    textFiles.set(normalizeSqlitePath(lf.path), lf.content);
  }
  const binaryFiles = new Map<string, Uint8Array>();
  for (const [p, bytes] of source.extraEntries) {
    binaryFiles.set(normalizeSqlitePath(p), bytes);
  }
  for (const a of assetFiles.values()) {
    const bp = normalizeSqlitePath(a.bundlePath || `assets/${a.name}`);
    if (!binaryFiles.has(bp)) binaryFiles.set(bp, a.data);
  }
  return { manifest: source.manifest, textFiles, binaryFiles };
}

/**
 * Discover every SQLite database declared in `manifest.databases` or bundled
 * as `.db`/`.sqlite`/`.sqlite3` (or inferred from backend `.sql` migrations).
 */
export function detectProjectSqliteDatabases(
  source: Pick<RetainedSource, 'manifest' | 'extraEntries'>,
  logicFiles: ReadonlyMap<string, LogicFileState>,
  assetFiles: ReadonlyMap<string, AssetFile>
): ProjectSqliteDatabase[] {
  return detectSqliteDatabases(sqliteIndex(source, logicFiles, assetFiles));
}

/**
 * Builder-compatible subclass of `SqliteSession` preserving `SqliteSession.openDatabase`.
 */
export class SqliteSession extends SharedSqliteSession {
  static async openDatabase(
    db: ProjectSqliteDatabase,
    logicFiles: ReadonlyMap<string, LogicFileState>,
    extraEntries: ReadonlyMap<string, Uint8Array>,
    options: {
      runtimeUrl?: string;
      bindings?: LoadedXdbBindings;
      forceReseed?: boolean;
    } = {}
  ): Promise<SharedSqliteSession> {
    return SharedSqliteSession.open(
      db,
      (path) => readProjectSqliteTextFile(path, logicFiles, extraEntries),
      options
    );
  }
}

/**
 * Persist modified SQLite `.db` binary bytes back where the project keeps the file (its asset, or
 * else `projectStore.source.extraEntries`) and ensure `manifest.databases` references the database
 * file so both Live Preview and `.softn` Export carry the updated database immediately.
 *
 * One place only: an export writes the asset at a path and leaves out an extra entry there, so an
 * asset's change kept as an extra entry was shown here and never exported.
 */
export function persistSqliteBytesToProject(db: ProjectSqliteDatabase, bytes: Uint8Array): void {
  const store = useProjectStore.getState();
  const prevSource = store.source;
  const nextExtra = new Map(prevSource.extraEntries);
  const filePath = normalizeSqlitePath(db.file);
  const files = useFilesStore.getState();
  const assetAt = (path: string): string | undefined =>
    [...currentAssetFiles(files)].find(([, asset]) => normalizeSqlitePath(asset.bundlePath || `assets/${asset.name}`) === path)?.[0];
  const asset = assetAt(filePath);
  if (asset === undefined) {
    nextExtra.set(filePath, new Uint8Array(bytes));
  } else {
    nextExtra.delete(filePath);
    files.replaceAssetFile(asset, new Uint8Array(bytes));
  }
  for (const sidecar of [`${filePath}-wal`, `${filePath}-journal`]) {
    nextExtra.delete(sidecar);
    const held = assetAt(sidecar);
    if (held !== undefined) files.deleteFile(held);
  }

  const baseManifest = upsertSqliteManifest(prevSource.manifest, db, {
    name: store.name || 'Untitled App',
    version: store.version || '1.0.0',
    description: store.description || '',
  });

  store.setSource({
    ...prevSource,
    manifest: baseManifest,
    manifestBytes: null,
    extraEntries: nextExtra,
  });
  store.markDirty();
}

/**
 * Create a brand-new empty SQLite `.db` in the current project. Refused where the project has a
 * database of that name or at that path, which it would be written over.
 */
export async function createProjectSqliteDatabase(
  rawName: string,
  options: { runtimeUrl?: string; bindings?: LoadedXdbBindings } = {}
): Promise<ProjectSqliteDatabase> {
  const { workspaceGeneration } = useProjectStore.getState();
  const bytes = await createEmptySqliteBytes(options);
  // The engine loads first, which can take a while: the project open now may not be the one the
  // database was asked for.
  const project = useProjectStore.getState();
  if (project.workspaceGeneration !== workspaceGeneration) throw new Error('Another project was opened while the database was being made, so it was not added to it.');
  const db = buildNewSqliteDatabase(rawName, bytes);
  const files = useFilesStore.getState();
  const taken = takenSqliteDatabaseReason(db, sqliteIndex(project.source, files.logicFiles, currentAssetFiles(files)));
  if (taken) throw new Error(taken);
  persistSqliteBytesToProject(db, bytes);
  return db;
}
