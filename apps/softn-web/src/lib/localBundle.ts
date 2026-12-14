import { gameProject, readPlayerFile } from '../../../shared/playerFile';
export { LOCAL_APP_ACCEPT, isLocalApp } from '../../../shared/playerFile';

export function localArchiveName(name: string): string {
  return name.replace(gameProject, '.softn');
}

export async function readLocalBundle(file: File): Promise<Uint8Array> {
  return localBundleBytes(file.name, await readPlayerFile(file));
}

/** Site handoffs carry original files. Editor handoffs are already archives. */
export async function localBundleBytes(fileName: string, bytes: Uint8Array): Promise<Uint8Array> {
  if (!gameProject.test(fileName)) return bytes;
  const { packGameProject } = await import('./gameProject');
  return packGameProject(bytes);
}
