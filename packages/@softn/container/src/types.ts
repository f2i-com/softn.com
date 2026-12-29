import type { Capability } from '@softn/bundle-format/capabilities';
import type { ContainerDeviceBridge } from './device-bridge';
import type { ApplicationRuntimeConfig, ExtensionHostOptions } from './runtimes/types';
import type { SoundBytes, SoundOp } from './sound-nodes';

/** How the container executes the bundle. */
export type ContainerMode = 'web' | 'legacy-ui' | 'extension';

/**
 * Tiered ZIPP WASM engine variants, ordered from lightest to richest.
 * Default is `'lite'` (~778 KB Brotli, 1 MiB stack).
 */
export type ZippEngineTier =
  | 'lite'
  | 'javascript'
  | 'typescript'
  | 'python'
  | 'python-torch'
  | 'php'
  | 'rust';

/** Supported embedded backend runtime languages running inside the Backend Worker on ZIPP WASM. */
export type BackendRuntimeKind = 'rust' | 'php' | 'javascript' | 'typescript' | 'python';

/** Declarative URL rewrite rule (can come from `manifest.json` or parsed `.htaccess`). */
export interface RewriteRule {
  match: string;
  to: string;
  flags?: string[];
}

/** Embedded backend configuration (explicit in `manifest.json` or zero-config auto-discovered). */
export interface BackendConfig {
  runtime: BackendRuntimeKind;
  /** Entry script or source file inside the archive (e.g. `"server/src/main.rs"`, `"index.php"`, `"backend/server.js"`). */
  entry: string;
  /** Optional directory prefix containing backend source files (e.g. `"server"`, `"backend"`, `""` for root PHP). */
  root?: string;
  /**
   * Execution model:
   * - `'ssr'`: backend renders HTML pages AND handles API routes (e.g. PHP apps like Sngine)
   * - `'api'`: static/SPA frontend (`index.html`) talks to backend over HTTP/WS API routes (e.g. React + Rust Axum)
   */
  mode?: 'api' | 'ssr';
  /** Path prefixes routed to this backend (default `['/api/', '/ws']` in `'api'` mode, `['/']` in `'ssr'` mode). */
  routes?: string[];
  /**
   * External origins (e.g. `['http://localhost:8080', 'http://127.0.0.1:8080']`) whose frontend
   * `fetch()` / `XHR` / `WebSocket` requests are transparently intercepted and routed to the
   * sandboxed backend with zero external network egress!
   */
  interceptOrigins?: string[];
  /** Environment variables passed to the backend runtime (e.g. `PIT_DB_PATH`, `APP_ENV`). */
  env?: Record<string, string>;
  /** Explicit URL rewrite rules (in addition to any `.htaccess` files in the archive). */
  rewrites?: RewriteRule[];
  /** For PHP: `'sapi'` (shared-nothing per request, default) or `'worker'` (`zipp_handle_requests`). */
  phpMode?: 'sapi' | 'worker';
}

/** Client-safe routing hints kept in a withheld-backend client manifest when `backend` itself is stripped. */
export interface ClientBackendRoutingConfig {
  mode?: 'api' | 'ssr';
  routes?: string[];
  interceptOrigins?: string[];
}

/** One versioned non-destructive SQL migration entry in `manifest.json`. */
export interface DatabaseMigrationConfig {
  /** Monotonically increasing positive integer schema version (e.g. `2`, `3`). */
  version: number;
  /** Archive path to a SQL migration file (e.g. `"backend/migrations/002.sql"`). */
  file?: string;
  /** Optional inline SQL migration script (used when `file` is omitted). */
  sql?: string;
  /** Optional human-readable description of the migration. */
  description?: string;
}

/** SQLite database configuration backed by XDB WASM (`xdb-rs`). */
export interface DatabaseConfig {
  /** Logical database name (e.g. `"app"`, `"pit"`). */
  name: string;
  engine?: 'sqlite';
  /** Archive path or virtual filename (e.g. `"data/app.db"` or `"pit.db"`). */
  file?: string;
  /** Optional SQL DDL/seed script (inline SQL or archive path like `"db/schema.sql"`). */
  seedSql?: string;
  /** Optional JSON seed data (inline object/JSON string or archive path like `"db/seed.json"`). */
  seedJson?: string | Record<string, unknown>;
  /** Whether writes persist to host IndexedDB across reloads (default `true`). */
  persist?: boolean;
  /** Target schema version for versioned non-destructive upgrades. */
  schemaVersion?: number;
  /** Ordered SQL migrations applied during database upgrades. */
  migrations?: DatabaseMigrationConfig[];
}

/** Lossless typed SQL value transported across the guest <-> worker <-> XDB boundary. */
export type SqlValue =
  | null
  | string
  | boolean
  | number
  | { type: 'integer'; value: string }
  | { type: 'decimal'; value: string }
  | { type: 'blob'; hex: string };

/** Value encoding mode for SQLite query/execute results. */
export type SqlValueMode = 'legacy' | 'lossless' | 'typed';

/** Structured column metadata returned by `db.getSchema()`. */
export interface SqlColumnInfo {
  cid: number;
  name: string;
  type: string;
  notNull: boolean;
  defaultValue: SqlValue;
  primaryKey: number;
}

/** Structured foreign key metadata returned by `db.getSchema()`. */
export interface SqlForeignKeyInfo {
  id: number;
  seq: number;
  table: string;
  from: string;
  to: string;
  onUpdate: string;
  onDelete: string;
}

/** Structured index metadata returned by `db.getSchema()`. */
export interface SqlIndexInfo {
  name: string;
  table: string;
  unique: boolean;
  columns: string[];
  sql: string | null;
}

/** Structured table metadata returned by `db.getSchema()`. */
export interface SqlTableSchema {
  name: string;
  sql: string | null;
  columns: SqlColumnInfo[];
  primaryKey: string[];
  foreignKeys: SqlForeignKeyInfo[];
  indexes: SqlIndexInfo[];
}

/** Full structured database schema returned by `db.getSchema()`. */
export interface SqlSchemaMetadata {
  tables: SqlTableSchema[];
  indexes: SqlIndexInfo[];
  views: Array<{ name: string; sql: string | null }>;
  triggers: Array<{ name: string; table: string; sql: string | null }>;
  pageSize: number;
  pageCount: number;
  userVersion: number;
  schemaVersion: number;
}

/** Result of `db.integrityCheck()`. */
export interface SqlIntegrityReport {
  ok: boolean;
  headerValid: boolean;
  pragmaOk: boolean;
  messages: string[];
  foreignKeysChecked: boolean;
  foreignKeyViolations: Array<{ table: string; column: string; referencesTable: string; referencesColumn: string; count: number }>;
}

/** Persistence lifecycle state for a container SQLite database. */
export type SqlitePersistenceState =
  | 'saved'
  | 'saving'
  | 'unsaved-changes'
  | 'storage-limit-reached';

/**
 * Why a database was not saved. `revision-conflict`: it was saved by another tab, replaced by a
 * backup or removed since this one read it. `snapshot-failed`: no image of it could be made. `transaction-open`: what a transaction wrote
 * is not committed yet. `removed`: the app removed it, so there is nothing to save any more.
 * `changes-lost`: a statement used up the limits of the database, which went on from its last save
 * without what was committed since; it is said once. `unreadable`: what the storage has could not
 * be read when the app was opened, so nothing is saved over it before it is opened again.
 */
export type SqlitePersistenceErrorCode =
  | 'quota-exceeded'
  | 'revision-conflict'
  | 'io-error'
  | 'aborted'
  | 'snapshot-failed'
  | 'transaction-open'
  | 'changes-lost'
  | 'unreadable'
  | 'removed';

/** Acknowledged persistence metadata for one SQLite database. */
export interface SqlitePersistenceStatus {
  dbKey: string;
  state: SqlitePersistenceState;
  revision: number;
  checksum?: string;
  schemaVersion?: number;
  byteLength?: number;
  updatedAt?: number;
  error?: string;
  code?: SqlitePersistenceErrorCode;
  /** Nothing is kept of this database after the app is closed: a temporary one, or an app whose storage is off. */
  temporary?: boolean;
}

/** One of the copies the browser's storage has of a database (`listDatabaseVersions`). */
export interface DatabaseVersion {
  /** The database's name in the manifest. */
  name: string;
  /** What this copy is kept under. */
  dbKey: string;
  /** Whether the app opens this one. It is so of two while each is opened by its own name, as an older SoftN did. */
  current: boolean;
  /** It is the same as the current one, or was when the person chose that. */
  setAside: boolean;
  /** Whether its bytes are those that were saved, by the digest that was saved with them. */
  sound: boolean;
  revision: number;
  byteLength: number;
  updatedAt?: number;
}

/**
 * The copies the browser's storage has of the app's databases. There is more than one of a
 * database that an older SoftN saved under two names, or that the app has called something else
 * before. The app goes on with the one it had; which of them is the person's work is theirs to say.
 */
export interface DatabaseVersions {
  /** The names of the databases with copies that differ, which nobody has chosen between. */
  readonly undecided: readonly string[];
  list(): Promise<DatabaseVersion[]>;
  /** The bytes of one of them, as it was saved. */
  export(name: string, dbKey: string): Promise<Uint8Array>;
  /**
   * Go on from one of them: every name of the database means it the next time the app is opened.
   * No copy is removed, and another can be chosen later. Until then, what the app still changes
   * in that database is not saved. It rejects when the app has changes in it that cannot be
   * saved, which the next opening would lose, unless `leaveUnsaved`.
   */
  recover(name: string, dbKey: string, options?: { leaveUnsaved?: boolean }): Promise<void>;
  /**
   * Save nothing more in these, also not when the app is closed: the person goes back to what is
   * saved. Resolves once nothing of them is on its way to the storage. To false when one was saved
   * after all meanwhile: that is what there is to go back to then, and they go on being saved.
   */
  letGo(dbKeys: readonly string[]): Promise<boolean>;
}

/** Consistent snapshot export returned by `db.exportSnapshot()`. */
export interface SqlSnapshotResult {
  bytes: Uint8Array;
  byteLength: number;
  checksum: string;
  revision: number;
  schemaVersion: number;
  consistency: 'committed' | 'immediate';
  pageSize: number;
  pageCount: number;
}

/** Status of versioned schema migrations for a managed database. */
export interface SqlMigrationStatus {
  dbKey: string;
  targetVersion: number;
  currentVersion: number;
  applied: Array<{ version: number; checksum: string; file?: string; appliedAt: string }>;
  lastError?: string;
}

/** Resource budget options for an isolated temporary SQLite workspace. */
export interface SqliteWorkspaceBudget {
  maxDatabases?: number;
  maxMemoryBytes?: number;
  maxSteps?: number;
  maxPageReads?: number;
  maxImportBytes?: number;
}

/** All SQLite RPC operations supported across guest <-> host <-> backend worker. */
export type SqliteOpName =
  | 'open'
  | 'create'
  | 'import_bytes'
  | 'execute'
  | 'query'
  | 'seed_json'
  | 'get_schema'
  | 'export_bytes'
  | 'export_snapshot'
  | 'clone'
  | 'integrity_check'
  | 'flush'
  | 'persistence_status'
  | 'migration_status'
  | 'dispose'
  | 'close'
  | 'workspace_create'
  | 'workspace_create_db'
  | 'workspace_import_bytes'
  | 'workspace_cancel'
  | 'workspace_dispose';

/** Host runtime capability and limit discovery response (`softn:runtime`). */
export interface RuntimeCapabilitiesInfo {
  runtimeVersion: string;
  host: string;
  capabilities: {
    sqliteImport: boolean;
    sqliteExport: boolean;
    sqliteLosslessValues: boolean;
    sqliteTemporaryWorkspaces: boolean;
    sqliteMigrations: boolean;
    bundleGeneration: boolean;
    dynamicAppPreview: boolean;
    applicationDeployment: boolean;
    chunkedFiles: boolean;
  };
  grantedPermissions: Capability[];
  limits: {
    maxDatabaseBytes: number;
    maxTotalDatabaseBytes: number;
    maxPersistedDatabases: number;
    maxBundleBytes: number;
    maxNestedArchiveBytes: number;
    maxWorkspaceDatabases: number;
    maxNestedApps: number;
    maxNestingDepth: number;
    storageQuotaBytes: number;
    idbQuotaBytes: number;
    instructionsPerTurn: number;
  };
}

/** Offer submitted by a guest app via `softn:apps` `offerToHost()`. */
export interface AppDeploymentOffer {
  artifactId?: string;
  bytes: Uint8Array;
  sha256: string;
  size: number;
  name: string;
  operation: 'create' | 'update';
  targetAppId?: string;
  manifest: Record<string, unknown>;
  summary?: {
    frontend?: string;
    backend?: string | null;
    database?: string | null;
    fileCount: number;
    size?: number;
    tables?: number;
    records?: number;
  };
  metadata?: Record<string, unknown>;
}

/** Host response returned to the guest after a deployment confirmation flow. */
export interface AppDeploymentResult {
  ok: boolean;
  status: 'accepted' | 'declined' | 'cancelled' | 'rejected' | 'unsupported' | 'error';
  appId?: string;
  url?: string;
  operation?: 'create' | 'update';
  message?: string;
}

/** Host-provided file picker request (for headless tests or custom hosts). */
export interface HostFilePickOptions {
  accept?: string[];
  multiple?: boolean;
  maxBytes?: number;
}

/** File entry returned to `softn:files` by a custom host picker or browser `<input type="file">`. */
export interface HostPickedFile {
  name: string;
  type: string;
  size: number;
  lastModified: number;
  slice(start: number, end: number): Promise<Uint8Array>;
}

/** Transport-agnostic HTTP request crossing the Frontend <-> Backend boundary (FormLogic-compatible). */
export interface BackendHttpRequest {
  method: string;
  /** Normalized pathname starting with `/` (e.g. `"/api/v1/health"`, `"/signin"`). */
  path: string;
  /** Query string without leading `?`. */
  query?: string;
  headers?: Record<string, string>;
  body?: Uint8Array | string;
  /** Original requested URL (for `Origin` / `Host` / rewrite context). */
  url?: string;
}

/** Transport-agnostic HTTP response from a local WASM backend or remote FormLogic backend. */
export interface BackendHttpResponse {
  status: number;
  statusText?: string;
  headers: Array<[string, string]>;
  body: Uint8Array;
}

export type BackendWsEvent =
  | { type: 'open'; protocol?: string }
  | { type: 'message'; data: string | Uint8Array }
  | { type: 'error'; message?: string }
  | { type: 'close'; code?: number; reason?: string; wasClean?: boolean };

export interface BackendWsHandle {
  send(data: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
}

/** Live startup progress emitted during container & embedded backend boot. */
export interface ContainerBootStatus {
  phase:
    | 'opening'
    | 'awaiting-license'
    | 'loading-sqlite'
    | 'hydrating-db'
    | 'loading-backend-runtime'
    | 'booting-backend'
    | 'backend-ready'
    | 'starting-frontend'
    | 'ready';
  message: string;
  /** Progress percentage `0..100`. */
  percent?: number;
  /** Optional extra detail (e.g., runtime name, database name, migration/seed log). */
  detail?: string;
}

/**
 * Clean Frontend <-> Backend boundary.
 *
 * By default SoftN constructs a `LocalBackendTransport` running the bundled backend
 * inside an isolated Web Worker on ZIPP WASM + XDB SQLite. Later, FormLogic can inject
 * a remote multi-user `BackendTransport` without changing any app code!
 */
export interface BackendTransport {
  readonly kind: 'local-worker' | 'local-inline' | 'remote';
  readonly ready: Promise<void>;
  fetch(req: BackendHttpRequest): Promise<BackendHttpResponse>;
  openWebSocket?(
    path: string,
    protocols: string[],
    onEvent: (event: BackendWsEvent) => void
  ): BackendWsHandle;
  /** Apply JSON seed data dynamically to a named database (local transports). */
  seedDatabase?(dbName: string, seedJson: string | Record<string, unknown>): Promise<Record<string, unknown>>;
  /** Export a named database's live SQLite `.db` bytes (local transports). */
  exportDatabase?(dbName: string): Promise<Uint8Array | null>;
  dispose(): void;
}

/** One entry returned by virtual folder navigation (`listVirtualDirectory`). */
export interface VirtualDirEntry {
  name: string;
  /** Normalized virtual path (e.g. `"modules/sign.php"` or `"modules"`). */
  path: string;
  /** Virtual URL path starting with `/` (e.g. `"/modules/sign.php"` or `"/modules/"`). */
  urlPath: string;
  kind: 'dir' | 'file';
  /** Whether navigating to this entry executes a script or renders a page (`.php`, `.html`, etc.). */
  navigable: boolean;
  /** File extension without dot (lowercase). */
  ext?: string;
  size?: number;
}

/** Network allowlist configuration from `permission.json`. */
export interface NetPermission {
  enabled?: boolean;
  allowed_hosts?: string[];
  allow_http?: boolean;
}

/** Capability map carried by `permission.json`. */
export interface ContainerPermissions {
  permissions?: {
    net?: NetPermission;
    camera?: { enabled?: boolean };
    mic?: { enabled?: boolean; maxSeconds?: number };
    files?: { enabled?: boolean };
    qr?: { enabled?: boolean };
    ai?: { enabled?: boolean };
    gpu?: { enabled?: boolean };
    sync?: { enabled?: boolean; roomCollections?: string[] };
    storage?: { enabled?: boolean; collections?: Record<string, string> };
    accel?: { enabled?: boolean };
    bluetooth?: { enabled?: boolean; services?: string[] };
    location?: { enabled?: boolean; precision?: 'coarse' | 'fine' };
    haptics?: { enabled?: boolean };
    notifications?: { enabled?: boolean };
    'sqlite-workspace'?: { enabled?: boolean };
    'app-preview'?: { enabled?: boolean };
    'app-deploy'?: { enabled?: boolean };
    [key: string]: { enabled?: boolean } | object | undefined;
  };
}

/** Normalized container manifest (explicit `manifest.json` or zero-config inferred). */
export interface ContainerManifest {
  id: string;
  name: string;
  version: string;
  main: string;
  icon?: string;
  mode: ContainerMode;
  inferred: boolean;
  importMap: Record<string, string>;
  pythonPackages?: string[];
  theme?: 'light' | 'dark' | 'auto';
  /** Optional embedded backend configuration (Rust, PHP, JS/TS, Python). */
  backend?: BackendConfig;
  /** Optional sibling proprietary ZIPP runtime extension declaration (`mode === 'extension'`). */
  applicationRuntime?: ApplicationRuntimeConfig;
  /** Client-safe routing hints kept when `backend` is withheld on a remote server. */
  backendRouting?: ClientBackendRoutingConfig;
  /** Optional directory prefix for frontend static files inside a full-stack archive (e.g. `"app/dist"`). */
  frontendRoot?: string;
  /** Optional SQLite databases managed by XDB WASM (`xdb-rs`). */
  databases?: DatabaseConfig[];
  /** Whether the initial HTML document is rendered dynamically by the backend (`GET /`). */
  ssrEntry?: boolean;
  raw?: Record<string, unknown>;
}

/** Standard ES import map structure. */
export interface ImportMapConfig {
  imports?: Record<string, string>;
  scopes?: Record<string, Record<string, string>>;
}

/** One `<script>` extracted from the HTML document in execution order. */
export interface ExtractedScript {
  id: number;
  kind: 'classic' | 'module' | 'python';
  language: 'javascript' | 'typescript' | 'python';
  src?: string;
  code: string;
  originPath: string;
  /** Human-facing source file path for stack/error reporting (e.g. `about.html` for inline scripts). */
  displayFile?: string;
  /** 1-based starting line inside `displayFile` (`1` for external scripts, tag line for inline HTML scripts). */
  startLine?: number;
  /** Run after the page's other scripts, as a browser runs a deferred one: a module, or a classic script by its address with `defer` (neither `async`). */
  defer?: boolean;
}

/**
 * One `<script>` of the page, put in the app's document where it was (inert: run already, or
 * never to be). `a` its attributes, `x` its text when it is not run (a template, JSON), `p` its
 * parent (`'head'`, or the id of a node of the seed, 1 the body), `b` the node it came before
 * (null: last), `r` the id of the `ExtractedScript` it was, when it is run.
 */
export interface PlacedScript {
  a: Array<[string, string]>;
  x?: string;
  p: 'head' | number;
  b: number | null;
  r: number | null;
}

/**
 * One stylesheet of the page's own markup, for the app's side to read (style-reader.ts): the
 * page's document has them, the app's does not.
 */
export interface PageSheet {
  /** The text of a `<style>`. */
  x?: string;
  /** The file of a `<link>`, by its path among the app's. */
  f?: string;
  /** The address of a `<link>`, as it is written. */
  h?: string;
  m?: string;
  /** Not to be read here: another site's (`away`), or one the page may leave out (`other`). */
  k?: 'away' | 'other';
  /** In the body. */
  b?: true;
  /** The id of the first `ExtractedScript` after it. */
  s: number;
}

/** What the page knows of itself that a stylesheet goes by, for the app's side (page-facts.ts). */
export interface PageFacts {
  /** The browser's window, which the page's own `@media` is asked of, and the app's box, which is the app's window. */
  window: [number, number];
  box: [number, number];
  ratio: number;
  /** Each media feature with the values that hold. */
  media: Record<string, string>;
  /** The font size `rem` is of, in px: the site's page's. */
  rem: number;
  /** What the app's page inherits from the site's, by the property. */
  base: Record<string, string>;
  /** The element the pointer is over and all it is in, by their ids in the app's document, the innermost first; none where it is over nothing. */
  over: number[];
  /** Whether a button, a finger or a key is held down in the app. */
  down: boolean;
}

/** What the page tells of its style: all of it when it is asked, and then the facts as they change. */
export interface PageStyle {
  /** The page's own file, by which its addresses go. */
  entry?: string;
  sheets?: PageSheet[];
  /** The elements, by their id, that a sheet or a `<noscript>` was taken out from under. */
  gaps?: number[];
  facts?: PageFacts;
}

/** Seed node passed to the Worker's guest DOM on startup. */
export interface SeedNode {
  /** Assigned integer node ID (0 = html, 1 = body, >=2 = content). */
  i: number;
  /** Element tag name. */
  t?: string;
  /** Static attributes (excluding `on*` handlers, which never stay on the host). */
  a?: Record<string, string>;
  /** Inline `on*` handler sources (`onclick="..."`) to compile inside ZIPP only. */
  h?: Record<string, string>;
  /** Namespace if non-HTML (`'svg'` | `'math'`). */
  ns?: 'svg' | 'math';
  /** Child seed nodes. */
  c?: SeedNode[];
  /** Text node content. */
  x?: string;
  /** Island marker (custom host-managed `<softn-*>` widget). */
  o?: 1;
  /** `<template>` inert content tree. */
  tpl?: SeedNode[];
}

/** Viewport tuple: [width, height, dark(0|1), reducedMotion(0|1), dpr, coarsePointer(0|1)]. */
export type ViewportTuple = [number, number, 0 | 1, 0 | 1, number, 0 | 1];

/** Initial document seed sent from `<softn-app>` to the Worker. */
export interface ShellSeed {
  next: number;
  body: SeedNode[];
  htmlAttrs?: Record<string, string>;
  bodyAttrs?: Record<string, string>;
  title?: string;
  url?: string;
  r?: number[];
  v?: ViewportTuple;
  /** This host draws shadow trees: an element of the app's has `attachShadow`. */
  shadow?: boolean;
}

/** Compact 2D `<canvas>` command tuple replayed on the host `<canvas>`. */
export type Canvas2DCmd =
  | ['prop', string, string | number]
  | ['grad', 'fillStyle' | 'strokeStyle', 'linear' | 'radial' | 'conic', number[], Array<[number, string]>]
  /** A picture painted over and over: its name as drawImage's, how it repeats, and where it is moved to. */
  | ['grad', 'fillStyle' | 'strokeStyle', 'pattern', [string, string, number[]?], []]
  | ['clearRect', number, number, number, number]
  | ['fillRect', number, number, number, number]
  | ['strokeRect', number, number, number, number]
  | ['beginPath']
  | ['closePath']
  | ['moveTo', number, number]
  | ['lineTo', number, number]
  | ['arc', number, number, number, number, number, boolean?]
  | ['arcTo', number, number, number, number, number]
  | ['ellipse', number, number, number, number, number, number, number, boolean?]
  | ['rect', number, number, number, number]
  | ['roundRect', number, number, number, number, number | number[]]
  | ['quadraticCurveTo', number, number, number, number]
  | ['bezierCurveTo', number, number, number, number, number, number]
  | ['fill', string?]
  | ['stroke']
  | ['clip', string?]
  | ['save']
  | ['restore']
  | ['scale', number, number]
  | ['rotate', number]
  | ['translate', number, number]
  | ['transform', number, number, number, number, number, number]
  | ['setTransform', number, number, number, number, number, number]
  | ['resetTransform']
  | ['setLineDash', number[]]
  | ['fillText', string, number, number, number?]
  | ['strokeText', string, number, number, number?]
  | ['putImageData', string, number, number, number, number]
  | ['drawImage', string, number, number, number?, number?, number?, number?, number?, number?];

/** Split-realm Three.js scene operations sent from Worker `import * as THREE from 'three'` to host WebGL2. */
export type ThreeSceneOp =
  | ['init', { antialias?: boolean; alpha?: boolean; clearColor?: number | string; clearAlpha?: number }]
  | ['clearColor', number | string, number]
  | ['resize', number, number, number]
  | ['camera', number, 'perspective' | 'orthographic', number[]]
  | ['lookAt', number, [number, number, number]]
  | ['mesh', number, { geo: [string, ...number[]]; mat: Record<string, unknown> }]
  | ['light', number, string, { color?: number | string; intensity?: number; pos?: [number, number, number] }]
  | ['group', number]
  | ['gltf', number, string]
  | ['add', number, number]
  | ['remove', number, number]
  | ['xform', number, [number, number, number], [number, number, number], [number, number, number]]
  | ['mat', number, Record<string, unknown>]
  | ['dispose', number]
  | ['render', number, number];

/** The element, what is asked of it, a count that goes up with each asking, and with what. */
export type MediaOp = ['media', number, string, number, unknown];

/** Batched DOM / Canvas / Scene mutation tuple emitted by the Worker at the end of a turn. */
export type ShellOp =
  | ['e', number, string, Record<string, string>, ('svg' | 'math')?]
  /** A shadow root the script attached: the element it is attached to, and the root's own id. */
  | ['sr', number, number]
  | ['x', number, string]
  | ['m', number]
  | ['a', number, string, string | null]
  | ['c', number, number[]]
  | ['p', number, string, unknown]
  | ['l', string]
  | ['t', string]
  | ['n', string]
  /** A blob the script made an address for: its id, its type, its bytes in base64 (or in pieces, for a part of a picked file); and one let go. */
  | ['blob', string, string, string | Array<{ base64: string; skip?: number; take?: number }>]
  | ['unblob', string]
  /** An image that is not on the page, for the host to load and say when it has: a token to answer by, and the address. */
  | ['img', string, string, string?]
  /** An animation of an element (`element.animate`): its key, the element, its keyframes and its timing; and what the script then asks of it. */
  | ['anim', string, number, unknown, unknown]
  | ['anim-ctl', string, string]
  /** A canvas's picture asked for as a file: a token to answer by, the canvas, the kind of picture and its quality (-1 for the browser's own). */
  | ['canvas-blob', string, number, string, number]
  /** A file the script asks to save: the id of a blob it made an address for, and the name it gives the file. */
  | ['save', string, string]
  /** The script asks to print the app's page (`window.print()`). */
  | ['print']
  /** A canvas's drawing since the last turn; 'mirrored' when the Worker has drawn it on its own copy already (the app read the canvas back). */
  | ['k2d', number, number, number, Canvas2DCmd[], 'mirrored'?]
  /** A canvas's size set by the app: it is cleared, even at the size it had, in its place among what was drawn. */
  | ['k2dreset', number, number, number, 'mirrored'?]
  /** A canvas the app can no longer reach: what the page and the Worker keep for it is let go of. */
  | ['k2dgone', number]
  | ['3d', number, ThreeSceneOp[]]
  /** The mouse asked for or let go of, the gamepads asked for, a rumble: what is asked, and with what (page-input.ts). */
  | ['input', string, ...unknown[]]
  /** What is asked of an `<audio>` or a `<video>`, or that they are to be followed (page-media.ts). */
  | MediaOp
  /** What is asked of the app's Web Audio: a context, a node, a value, a start (sound-graph.ts). */
  | SoundOp;

/** A file an app asks to save. */
export interface SaveRequest {
  /** The name the file is saved under: the app's, with what a file name cannot hold taken out. */
  name: string;
  /** The type the app gave the blob. */
  type: string;
  size: number;
  bytes: Uint8Array;
}

/** Measured bounding rect tuple: [id, x, y, width, height], plus optional scrollWidth, scrollHeight, offsetLeft, offsetTop, and offsetWidth, offsetHeight where a transform draws it at another size. */
export type MeasuredBoxTuple = [number, number, number, number, number, number?, number?, number?, number?, number?, number?];

/** Resource & execution limits applied to each container Worker. */
export interface ContainerLimits {
  /** Max VM bytecode instructions per turn (default 100,000,000). */
  instructionsPerTurn?: number;
  /** Wall-clock timeout in ms before terminating a hung Worker turn (default 15,000). */
  turnTimeoutMs?: number;
  /** What the app may keep, its localStorage and its records together, in bytes (default 5 MB: half of what a browser gives the page). */
  storageQuotaBytes?: number;
  /**
   * What the app's IndexedDB databases may take, in bytes, where the page keeps them in its own
   * IndexedDB (default 64 MB). Where the page has none, they are kept in its localStorage and
   * counted in `storageQuotaBytes` with the rest.
   */
  idbQuotaBytes?: number;
  /** Max persisted SQLite databases per app (default 8, capped at platform ceiling 32). */
  sqliteMaxDatabases?: number;
  /** Max single persisted SQLite database size in bytes (default 64 MiB, capped at 256 MiB). */
  sqliteMaxDatabaseBytes?: number;
  /** Max total persisted SQLite bytes across all DBs (default 64 MiB, capped at 256 MiB). */
  sqliteMaxTotalBytes?: number;
  /** Max generated/registered `.softn` bundle size in bytes (default 64 MiB, capped at 128 MiB). */
  maxBundleBytes?: number;
  /** Max temporary databases open per SQLite workspace (default 8, capped at 16). */
  maxWorkspaceDatabases?: number;
}

/** A ZIPP engine as a host can hand it over: bytes, a compiled module, or an address to fetch. */
export type ZippEngineSource = BufferSource | WebAssembly.Module | string;

/** An engine, or a function that answers one when its tier is first needed. */
export type ZippEngineSupplier = ZippEngineSource | (() => ZippEngineSource | Promise<ZippEngineSource>);

/** Extracted per-page SEO metadata from a guest HTML document's `<head>` and `<html>`. */
export interface ContainerPageMeta {
  title?: string;
  description?: string;
  robots?: string;
  lang?: string;
}

/** Request forwarded from a container Worker to an embedding host's native `netFetchHandler`. */
export interface ContainerNetFetchRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  bodyBase64?: string;
}

/** Response returned by an embedding host's `netFetchHandler` to the container Worker. */
export interface ContainerNetFetchResponse {
  ok: boolean;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  base64?: string;
  body?: string;
}

/** A part of the runtime a Worker loads only for the apps that use it. */
export type ContainerPart = 'extras' | 'legacy' | 'webgl' | 'three' | 'webgpu' | 'idb' | 'jsx' | 'react' | 'vendors';

/**
 * What a host knows an app will ask the runtime for before it has the app's files: said to
 * `startContainerAhead` (head-start.ts). None of it decides anything about the app.
 */
export interface ContainerNeeds {
  /** The engine its pages' scripts run on; absent when they have none. */
  engine?: ZippEngineTier;
  /** The engine of the backend it brings along, when that runs here. */
  backend?: ZippEngineTier;
  /** It has a database here (one its backend opens is said by `backend`). */
  sqlite?: boolean;
  parts?: readonly ContainerPart[];
}

/** What `startContainerAhead` began. One mount takes it, and lets go of what it had no use for. */
export interface ContainerHeadStart {
  takeWorker(url: string): Worker | null;
  takeBackendWorker(url: string): Worker | null;
  dispose(): void;
}

/** Configuration for mounting a SoftN v2 container. */
export interface SoftNContainerOptions {
  /** What `startContainerAhead` began for this app; the mount disposes of the rest. */
  headStart?: ContainerHeadStart;
  /** `.softn` ZIP bytes, URL to a `.softn` archive, or unpacked file map. */
  source: Uint8Array | ArrayBuffer | string | Record<string, string | Uint8Array>;
  /** Optional pre-verified SHA-256 hex digest of `source` bytes (skips redundant full-bundle hashing). */
  precomputedDigest?: string;
  /** Base URL where `/runtime/` assets (`engines/`, `vendor/`, `ui/`, `compat/`) are served. */
  runtimeUrl?: string;
  /** Dedicated-worker entry in the host's service-worker scope when its runtime files are shared. */
  workerUrl?: string;
  /** Dedicated backend-worker entry in the host's service-worker scope when its runtime files are shared. */
  backendWorkerUrl?: string;
  /**
   * Optional host-mediated external HTTP/HTTPS fetch handler (e.g. Tauri desktop native `net_fetch`
   * when strict WebView `connect-src` CSP blocks direct Worker `fetch()`).
   */
  netFetchHandler?: (req: ContainerNetFetchRequest) => Promise<ContainerNetFetchResponse>;
  /**
   * A tier's engine from the host instead of from `runtimeUrl`'s `engines/` folder: its bytes, a
   * compiled module, an address, or a function that answers one of those. A function is asked
   * only when an app needs that tier, so a host whose page already runs ZIPP's JavaScript and
   * Python engine can offer it for the Python tiers and ship no second copy of it.
   */
  engineWasm?: Partial<Record<ZippEngineTier, ZippEngineSupplier>>;
  /**
   * Optional host-supplied `BackendTransport` (e.g. for FormLogic multi-user remote backends).
   * When provided, replaces the local in-browser Backend Worker while preserving the exact
   * frontend routing, cookie, and virtual navigation contract.
   */
  backendTransport?: BackendTransport;
  /**
   * Optional remote multi-user backend base URL (e.g. `"/api"` or `"https://host.example/app"`).
   * When provided without an explicit `backendTransport`, SoftN constructs a
   * `RemoteBackendTransport` forwarding matching backend/API/WebSocket calls to this server
   * instead of booting an in-browser backend worker.
   */
  backendUrl?: string;
  /** Optional static headers attached to every request sent through `backendUrl`. */
  backendHeaders?: Record<string, string>;
  /** Optional explicit XDB SQLite WASM module/bytes/URL supplier (overrides `runtimeUrl/engines/xdb-wasm.wasm`). */
  xdbWasm?: ZippEngineSupplier;
  /** Optional explicit XDB glue JS URL/path override. */
  xdbGlueUrl?: string;
  /** Optional JSON seed overrides keyed by database name (applied on first boot via XDB `seed_json`). */
  databaseSeeds?: Record<string, string | Record<string, unknown>>;
  /** Initial virtual URL path to load (default `'/'` for SSR/backend apps or `manifest.main` for static apps). */
  initialPath?: string;
  /** Show an isolated virtual folder & script navigation bar in the container frame (default `false`). */
  virtualNav?: boolean;
  /** Optional custom vendor ESM module map (`specifier -> ESM source or URL`). */
  vendorModules?: Record<string, string>;
  /**
   * The embedding page's own Three.js, for a host that bundles one: asked for when an app
   * first draws a 3D scene, instead of the copy in the runtime folder (`vendor/three.js`),
   * which such a host need not ship.
   */
  hostThree?: () => Promise<unknown>;
  /**
   * Optional companion to `hostThree`: loads the host's bundled `GLTFLoader` module
   * compiled against the same `three` instance. When omitted, the container loads
   * `${runtimeUrl}vendor/gltf-loader.js` instead.
   */
  hostGltfLoader?: () => Promise<unknown>;
  /**
   * What happens when the app asks to save a file to the person's disk (a link with
   * `download` to a blob it made). `'ask'` (the default): a bar drawn by the container, above
   * the app, names the app and the file, and the file is saved if the person says so.
   * `'deny'`: nothing is ever saved. Either way only after a click or a key of the person's
   * in the app just before, and one file for each.
   */
  downloads?: 'ask' | 'deny';
  /**
   * For a host that asks the person itself: called in place of the container's bar, with
   * the file as the app made it. The file is saved when this answers true.
   */
  onSaveRequest?: (file: SaveRequest) => boolean | Promise<boolean>;
  /**
   * What happens when the app asks to print (`window.print()`). `'allow'` (the default): the
   * browser's own print dialog, with the app's page by itself, all of it, and nothing of the
   * embedding page. `'deny'`: nothing. Either way only after a click or a key of the person's
   * in the app just before. A frame has to be sandboxed with `allow-modals` for the browser to
   * show the dialog.
   */
  printing?: 'allow' | 'deny';
  /**
   * Whether the app's page may hold frames (`<iframe src="https://…">`), such as a video
   * player. `'allow'`: of a site the app declared in `permission.json` (`net`,
   * `allowed_hosts`) and the person allowed, over `https:`, sandboxed by the container, shown
   * without the person's cookies for that site (`credentialless`), and never of the
   * embedding page's own site. `'deny'` (the default): an `<iframe>` is not made at all, as
   * before there were any. A frame is another site's document in the host's page, so a host
   * turns it on; one that does should also keep its own pages from being framed by others
   * (`frame-ancestors`), which is what stops a framed site sending the frame to a sibling
   * origin of the host's. An app that declares no `net` has none either way.
   */
  frames?: 'allow' | 'deny';
  /**
   * Whether the app's own sign-in fields may be filled with a login the browser has saved for
   * the embedding site. `'deny'` (the default): the app is drawn in the site's origin, so a
   * password manager cannot tell its password field from the site's, and any app would be
   * given whatever login is saved there. Each password field is marked `new-password`, and
   * `username`, `current-password` and `webauthn` are taken out of `autocomplete`.
   * `'allow'`: for a page that serves one app on a domain of its own, where the logins saved
   * for the site are that app's. An app nested in it is never given one.
   */
  savedLogins?: 'allow' | 'deny';
  /**
   * The app is the whole page: a runtime's tab, a page that shows one app, a window of its own.
   * A key pressed with nothing in focus is then the app's, and a gamepad reaches it, before
   * the person has clicked in it. Left out, as on a page the app is a part of, both wait for
   * a click or a touch in the app, or for Tab into it.
   */
  wholePage?: boolean;
  /**
   * Whether the app may nest apps of its own (`<softn-app src="widgets/clock.softn">`, an
   * archive among its own files). `'allow'` (the default): each runs in a Worker and a VM of
   * its own and is allowed no more than the app it is nested in was (of what it asks for
   * itself). It keeps nothing between visits: what it stores lasts as long as the page, and
   * is a share of what an app may keep. A file it asks to save is asked about where the
   * app's own are. Apps nest three deep, eight to a page and sixteen under one app.
   * `'deny'`: none.
   */
  nestedApps?: 'allow' | 'deny';
  /**
   * Whether the app may preview dynamically generated `.softn` bundles via `softn:apps`
   * (host-validated artifact registry). Requires the `app-preview` permission and respects
   * all nested app isolation, depth, and worker budgets. Defaults to `'allow'` when `nestedApps` is `'allow'`.
   */
  dynamicPreviews?: 'allow' | 'deny';
  /** Host identifier reported to `softn:runtime` `capabilities()` (e.g. `'formlogic'`, `'softn-web'`). */
  hostName?: string;
  /** Called whenever a persisted SQLite database changes persistence state (`saving`, `saved`, `unsaved-changes`, `storage-limit-reached`). */
  onPersistenceChange?: (status: SqlitePersistenceStatus) => void;
  /** Trusted host handler for `softn:apps` `offerToHost()` deployment confirmation & installation. */
  onOfferApp?: (offer: AppDeploymentOffer) => Promise<AppDeploymentResult> | AppDeploymentResult;
  /** Optional host file picker override for `softn:files` `pick()` (used by headless tests and native shells). */
  onPickFiles?: (options: HostFilePickOptions) => Promise<HostPickedFile[] | null>;
  /** Permission mode: `'prompt'` shows non-blocking consent bar; `'preapproved'` grants declared permissions; `'deny'` denies all. */
  permissionMode?: 'prompt' | 'preapproved' | 'deny';
  /** Override `permission.json` from host deployment configuration. */
  permissionsOverride?: ContainerPermissions;
  /**
   * What the person has already allowed, for a host that asks them itself (`permissionMode:
   * 'deny'`): in place before the app's first script runs. A grant handed over only after the
   * mount resolves comes after the page's start-up scripts, so a `fetch` on load was refused
   * for a visitor who had allowed it on every earlier visit. Not `'preapproved'`, which grants
   * whatever the archive itself asks for.
   */
  initialGrantedCapabilities?: readonly Capability[];
  /** Stable container storage identity override. */
  appId?: string;
  /**
   * The key prefix the app's kept data goes under in the embedding page's localStorage,
   * instead of `softn-v2:<appId>:`. For a host that keeps each app's data under a prefix of
   * its own and lists, moves and removes it by that prefix: the container's is then with it.
   */
  storagePrefix?: string;
  /** App-scoped storage supplied by an embedding host, including opaque-origin frames. */
  storage?: Storage;
  /** Dispatch a named action to this app's backend. The host authorizes each action. */
  backendCall?: (action: string, input: Record<string, unknown>) => Promise<unknown>;
  /** Whether the host attached a server-backed directory `softnStorage` endpoint via `backendCall`. */
  hasDirectoryStorage?: boolean;
  /**
   * Optional cross-platform hardware & device bridge (`softn:camera`, `softn:bluetooth`,
   * `softn:location`, `softn:haptics`, `softn:notifications`, `softn:device`).
   * Defaults to `createWebDeviceBridge()` in browser environments; mobile/desktop hosts
   * inject native adapters here.
   */
  deviceBridge?: ContainerDeviceBridge;
  /** Theme preference (`'light' | 'dark' | 'auto'`). */
  theme?: 'light' | 'dark' | 'auto';
  /** Execution mode: `'worker'` (default in browser) or `'inline'` (used in Node/JSDOM tests where Web Workers are unavailable). */
  isolation?: 'worker' | 'inline';
  /**
   * Whether guest `localStorage` and `softn:db` writes persist to host `localStorage` (default
   * `true`; set `false` for ephemeral editor previews). Without it, what the app keeps
   * (localStorage, sessionStorage, IndexedDB, records) lasts as long as the mount, across the
   * app's pages, and nothing of it is written to the page's storage.
   */
  persistStorage?: boolean;
  /**
   * Persist prepared Game Studio model buffers and built-in shader variant plans in the bounded
   * browser cache. Defaults to the app's storage scope when persistStorage
   * is enabled. A host can opt out with false, or provide a stable preview
   * scope without enabling game storage. Nested apps always bypass it.
   */
  modelCacheScope?: string | false;
  /** Resource limits. */
  limits?: ContainerLimits;
  /**
   * Optional on-demand bridge for SoftN's `.ui` interface language (`mode === 'legacy-ui'`).
   * Loaded only when an archive declares `.ui` pages instead of a Web Container HTML entry.
   */
  legacyUiBridge?: (
    mountTarget: HTMLElement,
    archive: {
      readonly manifest: ContainerManifest;
      readonly permissions: ContainerPermissions;
      readonly digest: string;
      names(): string[];
      readText(path: string): string | null;
      readBytes(path: string): Uint8Array | null;
    }
  ) => Promise<{ dispose(): void }>;
  /** Optional host policy, licensing & entitlement configuration for sibling ZIPP runtime extensions (`mode === 'extension'`). */
  extensionRuntime?: ExtensionHostOptions;
  /** Optional AbortSignal to cancel an in-flight mount (e.g. while downloading an archive or awaiting extension licence acceptance). */
  signal?: AbortSignal;
  /** Console callback for guest `console.*` output. */
  onConsole?: (level: 'log' | 'info' | 'warn' | 'error', text: string) => void;
  /** Title change callback (`document.title = ...`). */
  onTitleChange?: (title: string) => void;
  /** Error callback. */
  onError?: (error: Error) => void;
  /** Live startup progress callback (opening archive, loading SQLite/backend WASM, migrations, starting UI). */
  onStatus?: (status: ContainerBootStatus) => void;
  /** Open this HTML file in the archive, or the main page if the file no longer exists. */
  initialPage?: string;
  /** The HTML page that finished opening, including the first one. */
  onPageChange?: (path: string, manifest: ContainerManifest) => void;
  /** Virtual URL path updates (`'/'`, `'/about.html'`, `'/blog/post.html'`) for host URL bar sync. */
  onRouteChange?: (urlPath: string, pushHistory: boolean) => void;
  /** Per-page SEO metadata extracted from the active HTML page (`title`, `description`, `robots`, `lang`). */
  onPageMetaChange?: (meta: ContainerPageMeta) => void;
  /** Let an embedding host present a link out of the app clicked by the user: a web address, a mail address (`mailto:`) or a phone number (`tel:`). */
  onExternalLink?: (href: string) => void;
  /** Ready callback once initial scripts + `DOMContentLoaded` complete. */
  onReady?: (info: { manifest: ContainerManifest; engineTier: ZippEngineTier; capabilitiesRequested: Capability[] }) => void;
}

/** Messages posted from Host (`<softn-app>`) to Worker (`container-worker.js`). */
export type HostToWorkerMsg =
  /** Load these parts of the runtime now, for an app that is still on its way (worker-prepare.ts). */
  | { type: 'prepare'; runtimeUrl: string; bindings: string[]; parts: ContainerPart[] }
  | { type: 'agent-command'; seq: number; operation: 'perform' | 'advance' | 'reset'; command: import('@softn/bundle-format/agent').AgentCommand }
  | { type: 'agent-cancel'; seq: number }
  | {
      type: 'init';
      /** Issued only by a dedicated, disposable host mount. Never inferred by the worker. */
      agent?: { mode: 'headless' | 'app'; digest: string; seed?: number; run: number };
      appId: string;
      /** Host-selected identity for the renderer, never supplied by the archive. */
      modelCacheScope?: string;
      manifest: ContainerManifest;
      seed: ShellSeed;
      scripts: ExtractedScript[];
      /** The page's scripts, for the app's document (each where it was). */
      placed?: PlacedScript[];
      /** The sizes of the elements the page was drawn with, for an app whose code reads sizes. */
      boxes?: MeasuredBoxTuple[];
      /** Whether the page itself has `crypto.subtle`, and does the app's calls where its Worker has none. */
      subtle?: boolean;
      /** The languages the person reads, as the page is told them (a Worker may be told others). */
      languages?: string[];
      textFiles: Record<string, string>;
      /** Every other file of the app, as its bytes; the Worker writes one out as base64 when a script reads it. */
      binaryFiles: Record<string, Uint8Array>;
      runtimeUrl: string;
      engineTier: ZippEngineTier;
      /** The engine to run: a compiled module or bytes; an address only for a session in the page itself. */
      engineModule?: WebAssembly.Module | Uint8Array | string;
      torchModule?: WebAssembly.Module | Uint8Array;
      vendorModules?: Record<string, string>;
      grantedCapabilities: Capability[];
      permissions: ContainerPermissions;
      initialStorage: Record<string, string>;
      initialSessionStorage?: Record<string, string>;
      initialDbRecords: Record<string, unknown[]>;
      /** What the app's IndexedDB databases were kept as: each a text, by a name of the app's side's own making. */
      initialIdb?: Record<string, string>;
      /** Whether they are kept apart from the app's localStorage (in the page's IndexedDB), held to `idbQuotaBytes` rather than counted in `storageQuotaBytes`. */
      idbApart?: boolean;
      /** Full-stack backend routing metadata (frontend worker routes matching URLs via host `BackendTransport`). */
      backendRouting?: {
        enabled: boolean;
        mode: 'api' | 'ssr';
        routes: string[];
        interceptOrigins: string[];
      };
      /** Whether frontend `softn:sqlite` host RPC is enabled (when container declares `databases`). */
      hasSqlite?: boolean;
      /** Whether isolated temporary SQLite workspaces are available via `softn:sqlite`. */
      hasSqliteWorkspace?: boolean;
      /** Whether a server-backed directory `softnStorage` bridge is available via `softn.backend.call`. */
      hasDirectoryStorage?: boolean;
      /** Whether external `fetch()` requests should route through the host's `net.fetch` bridge. */
      hasHostNetFetch?: boolean;
      /** Explicit embedding page origin (needed for CSWSH checks when the worker runs in an opaque origin). */
      embeddingOrigin?: string;
      /** Host-reported runtime capability & limit contract for `softn:runtime`. */
      runtimeCapabilities?: RuntimeCapabilitiesInfo;
      limits: Required<ContainerLimits>;
    }
  | {
      type: 'event';
      turnId: number;
      nodeId: number;
      eventType: string;
      props: Record<string, unknown>;
      syncChanges?: unknown[];
    }
  | {
      type: 'sync';
      changes: unknown[];
    }
  | {
      type: 'raf';
      timestamp: number;
    }
  | {
      type: 'permissions-updated';
      grantedCapabilities: Capability[];
    }
  /** The answer to `page-style-wanted`, and then what changed of the facts. */
  | ({ type: 'page-style' } & PageStyle)
  | {
      type: 'host-reply';
      requestId: number;
      ok: boolean;
      result?: unknown;
      error?: string;
    }
  /** Live push event from a backend-routed WebSocket (`BackendTransport.openWebSocket`). */
  | { type: 'ws-event'; id: string; event: BackendWsEvent }
  /** What another tab keeps for the same app changed: a key of its localStorage, or a part of an IndexedDB database (null: removed). */
  | { type: 'storage-changed'; area: 'ls' | 'idb'; key: string; value: string | null }
  /** This tab holds an IndexedDB database it asked for (`idb-hold`): its parts that changed since, as kept now (null: removed). */
  | { type: 'idb-held'; id: number; parts: Record<string, string | null> }
  /** Parts of the app's IndexedDB another tab (or the same app elsewhere in this page) kept, together: taken in in one turn. */
  | { type: 'idb-changed'; parts: Record<string, string | null> }
  /** Records of the app's (`softn:db`) another tab kept, and the ids of those it removed with the `updated_at` they had. */
  | { type: 'db-changed'; collections: Record<string, { records: unknown[]; removed: Array<[id: string, updatedAt: string]> }> }
  /** Whether the page kept the parts of the app's IndexedDB written in a batch (`idb-writes`): a transaction is complete only once they are. */
  | { type: 'idb-kept'; id: number; ok: boolean }
  /** The app is not on screen (`pause`) or is again (`resume`): its timers wait meanwhile. */
  | { type: 'pause' }
  | { type: 'resume' }
  /** Samples of a sound file the page read, or of a rendering, for an app that reads them: before the event that says they are there. */
  | { type: 'sound-samples'; id: number; channels: Array<Float32Array<ArrayBuffer>> }
  | {
      type: 'dispose';
    };

/** Messages posted from Worker (`container-worker.js`) to Host (`<softn-app>`). */
export type WorkerToHostMsg =
  | { type: 'agent-report'; json: string }
  /** The app reads its elements' computed style: it is to be told the page's own stylesheets, and what they go by. */
  | { type: 'page-style-wanted' }
  | { type: 'ready' }
  | { type: 'ops'; ops: ShellOp[]; turnId?: number; eventBits?: number; wantsRaf?: boolean; rafReply?: boolean }
  /** Zero-copy GPU WebGL/WebGL2 frame rendered on an OffscreenCanvas in the container Worker. */
  | { type: 'webgl-frame'; canvasId: number; bitmap: ImageBitmap; width: number; height: number }
  /** Fire-and-forget gapless `<AudioStream>` PCM push/update/close command to HostAudioController. */
  | { type: 'audio-stream'; streamId: string; cmd: 'push' | 'update' | 'close'; payload: Record<string, unknown> }
  /** Samples and files of the app's Web Audio, before the turn that uses them. */
  | { type: 'sound-bytes'; data: SoundBytes }
  | { type: 'session-route'; urlPath: string }
  | { type: 'session-storage-write'; op: 'set' | 'remove' | 'clear'; key?: string; value?: string }
  | { type: 'console'; level: 'log' | 'info' | 'warn' | 'error'; text: string }
  | { type: 'storage-write'; op: 'set' | 'remove' | 'clear'; key?: string; value?: string }
  /** The records of a collection to keep; `id` is the one the write created, changed or (when it is not among them) removed. */
  | { type: 'db-write'; collection: string; id: string; records: unknown[] }
  /**
   * Parts of the app's IndexedDB databases to keep (each its text), or to let go of (null):
   * all a turn wrote, kept together (a transaction is kept whole or not at all).
   */
  | { type: 'idb-writes'; id: number; parts: Record<string, string | null> }
  /**
   * The app's side is to write to a database (a transaction that writes, an upgrade, a
   * deletion): this tab is to hold it, and be told what other tabs kept in it, first. Let go
   * of (`idb-release`) once nothing here writes to it; what was written meanwhile is kept then.
   */
  | { type: 'idb-hold'; id: number; name: string }
  | { type: 'idb-release'; name: string }
  | { type: 'host-request'; requestId: number; kind: string; payload: Record<string, unknown> }
  | {
      type: 'error';
      message: string;
      phase: string;
      fatal: boolean;
      file?: string;
      line?: number;
      column?: number;
      stack?: string;
      snippet?: string;
    };

/** Structured error emitted by `@softn/container` with mapped source file, line, column, and code frame. */
export class SoftNContainerError extends Error {
  readonly phase: string;
  readonly file?: string;
  readonly line?: number;
  readonly column?: number;
  readonly snippet?: string;
  readonly guestStack?: string;

  constructor(
    message: string,
    details: { phase: string; file?: string; line?: number; column?: number; snippet?: string; stack?: string },
  ) {
    super(message);
    this.name = 'SoftNContainerError';
    this.phase = details.phase;
    this.file = details.file;
    this.line = details.line;
    this.column = details.column;
    this.snippet = details.snippet;
    this.guestStack = details.stack;
  }
}
