/**
 * `@softn/container/backend` — Slim entry for embedded sandboxed backends and
 * XDB SQLite WASM inspection/persistence without pulling `<softn-app>` DOM mount,
 * Worker runtime, JSX/ESM transpilers, or UI extensions.
 */

export { ContainerArchive } from './archive';
export { containerDiagnostics, type ContainerDiagnostics } from './diagnostics';
export {
  VirtualCookieJar,
  RemoteBackendTransport,
  buildBackendRoutingConfig,
  matchBackendTarget,
  parseCookieHeader,
  statusTextFor,
  type BackendRoutingConfig,
  type ParsedBackendTarget,
} from './backend-transport';
export {
  LocalBackendTransport,
  clearBackendPersistedBlobs,
  SqlitePersistenceError,
  type LocalBackendTransportOptions,
  type PersistedSqliteMeta,
  type PersistedSqliteRecord,
} from './local-backend-transport';
export {
  PLATFORM_MAX_PERSISTED_SQLITE_DBS,
  PLATFORM_MAX_SINGLE_SQLITE_BYTES,
  PLATFORM_MAX_TOTAL_PERSISTED_SQLITE_BYTES,
} from './sqlite-limits';
export {
  loadXdbWasm,
  XdbSqlManager,
  normalizeDbKey,
  ZIPP_SQL_CAPABILITIES,
  type LoadedXdbBindings,
  type XdbWasmConnection,
  type XdbBudgetHooks,
  type XdbSqlManagerOptions,
} from './xdb-sql-bridge';
export type {
  BackendConfig,
  BackendHttpRequest,
  BackendHttpResponse,
  BackendTransport,
  BackendWsEvent,
  BackendWsHandle,
  DatabaseConfig,
  SqliteOpName,
  SqlitePersistenceState,
  SqlitePersistenceStatus,
} from './types';
