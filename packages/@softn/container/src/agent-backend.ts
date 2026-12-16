import { VIRTUAL_ORIGIN, type ContainerArchive } from './archive';
import { matchBackendTarget, type BackendRoutingConfig } from './backend-transport';

/** An agent starts with a fresh schema and declarative seeds. A file naming
 * a database in the manifest may be the name to open, never an image to import. */
export function assertAgentBackend(archive: ContainerArchive): void {
  const { backend, databases } = archive.manifest;
  if (!backend) return;
  if (archive.names().some(name => /\.(?:db|sqlite|sqlite3)(?:-wal|-shm|-journal)?$/i.test(name)) ||
      databases?.some(db => db.file && archive.has(db.file))) {
    throw new Error('DENIED');
  }
}

/** Check the worker's request again at the host boundary. Only a canonical
 * virtual pathname on a declared HTTP route can reach this run's own worker. */
export function agentBackendRoute(routing: BackendRoutingConfig | undefined, path: unknown): boolean {
  if (!routing || routing.mode !== 'api' || routing.interceptOrigins.length ||
      typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') ||
      /[?#\\]|%2f|%5c/i.test(path)) return false;
  const target = matchBackendTarget(path, routing);
  return target?.origin === VIRTUAL_ORIGIN && target.path === path;
}
