import { parseManifest } from '@softn/editor-shared/formlogicBackend';
import { useProjectStore } from '../stores/projectStore';
import { useFilesStore } from '../stores/filesStore';

/** Private sources travel in the full project but stay outside the frontend file tree. */
export function readBuilderBackendFiles(
  project: Pick<ReturnType<typeof useProjectStore.getState>, 'source' | 'projectFormat'> = useProjectStore.getState(),
): Record<string, string> {
  const files: Record<string, string> = Object.create(null);
  for (const [path, data] of project.source.extraEntries) {
    if (/^server\/.*\.(logic|sql)$/i.test(path)) files[path] = new TextDecoder('utf-8', { fatal: true }).decode(data);
  }
  const manifest = project.source.manifest ?? (project.projectFormat === 'web' ? { formatVersion: 2, engine: 2 } : { formatVersion: '1.0' });
  files['manifest.json'] = JSON.stringify(manifest, null, 2) + '\n';
  return files;
}

export function applyBuilderBackendFiles(changes: Record<string, string>): void {
  const project = useProjectStore.getState();
  const source = project.source;
  const extraEntries = new Map(source.extraEntries);
  let manifest = source.manifest;
  const nodes = [...useFilesStore.getState().nodes.values()];
  for (const [path, text] of Object.entries(changes)) {
    if (path === 'manifest.json') manifest = parseManifest(text);
    else {
      if (!/^server\/(?:[\w.-]+\/)*[\w.-]+\.(logic|sql)$/.test(path) || path.includes('..')) throw new Error('Choose a server source or migration file.');
      if (nodes.some(n => n.path.replace(/^\//, '').toLowerCase() === path.toLowerCase())) throw new Error(`A project file already uses ${path}.`);
      extraEntries.set(path, new TextEncoder().encode(text));
    }
  }
  project.setSource({ ...source, manifest, extraEntries });
  project.markDirty();
}

const bare = (path: string): string => path.replace(/^\/+/, '');

/** Every text of the project by its path in the bundle, with the manifest: what the app's own backend is made of. */
export function readBuilderApiFiles(): Record<string, string> {
  const { source, projectFormat, name } = useProjectStore.getState();
  const files: Record<string, string> = Object.create(null);
  for (const [path, data] of source.extraEntries) {
    if (/\.(?:sql|json|[cm]?[jt]s|logic)$/i.test(path)) files[path] = new TextDecoder().decode(data);
  }
  for (const file of useFilesStore.getState().logicFiles.values()) files[bare(file.path)] = file.content;
  const manifest = source.manifest ?? (projectFormat === 'web' ? { name, formatVersion: 2, engine: 2, main: 'index.html' } : { name, formatVersion: '1.0' });
  files['manifest.json'] = `${JSON.stringify(manifest, null, 2)}\n`;
  return files;
}

export function readBuilderBinaryFiles(): Record<string, Uint8Array> {
  const files: Record<string, Uint8Array> = {};
  for (const [path, data] of useProjectStore.getState().source.extraEntries) if (/\.(?:db|sqlite3?)$/i.test(path)) files[path] = data;
  return files;
}

/** Writes them where the tree shows them. What the project cannot take is found out before any is written. */
export function applyBuilderApiFiles(changes: Record<string, string>, removed: string[]): void {
  const store = useFilesStore.getState();
  const byPath = new Map([...store.logicFiles.values()].map((file) => [bare(file.path), file.id]));
  const taken = new Set([...store.nodes.values()].map((node) => bare(node.path).toLowerCase()));
  const paths = Object.keys(changes).filter((path) => path !== 'manifest.json');
  for (const path of paths) if (!byPath.has(path) && taken.has(path.toLowerCase())) throw new Error(`The project uses ${path} for something else.`);
  for (const path of removed) {
    const id = byPath.get(path);
    const refused = id ? store.deletionRefusedReason(id) : null;
    if (refused) throw new Error(refused);
  }
  const manifest = changes['manifest.json'] === undefined ? undefined : parseManifest(changes['manifest.json']);
  const active = store.activeFileId;
  for (const path of paths) {
    let id = byPath.get(path);
    if (id === undefined) {
      const slash = path.lastIndexOf('/');
      id = store.createFile(slash < 0 ? '' : path.slice(0, slash), path.slice(slash + 1), 'logic');
      store.closeFile(id);
    }
    store.updateLogicFile(id, changes[path]);
  }
  for (const path of removed) if (byPath.has(path)) store.deleteFile(byPath.get(path)!);
  if (active && useFilesStore.getState().nodes.has(active)) store.setActiveFile(active);
  const project = useProjectStore.getState();
  if (manifest) project.setSource({ ...project.source, manifest });
  project.markDirty();
}
