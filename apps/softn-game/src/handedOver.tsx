import type { ReactNode } from 'react';
import { describeHandoffFailure, handoffIdFrom, HANDOFF_PARAM, takeBundleHandoff } from '@softn/bundle-format/handoff';
import { createGrove, type GameProject } from '@softn/game';
import { draftFiles, loadFiles } from './fileStore';
import { projectJson } from './projectFile';
import { download, workspaceKey } from './projectState';

/** The scene kept in this browser, when it is one somebody made: the one a first visit starts with is not asked about. */
export function sceneHere(): GameProject | undefined {
  try {
    const project = JSON.parse(localStorage.getItem(workspaceKey) ?? 'null')?.project as GameProject | undefined;
    return project && JSON.stringify(project) !== JSON.stringify(createGrove()) ? project : undefined;
  } catch {
    // A draft that cannot be read is the editor's to report, and is set aside by it.
    return undefined;
  }
}

/**
 * Open a copy of a game another SoftN page has sent, "Change it, In 3D" in Runtime. Game Studio keeps
 * one scene in this browser, so one that is there is named, and stays unless the person says so.
 */
export async function openHandedOver(show: (page: ReactNode) => void, edit: (file?: File) => void) {
  const { id } = handoffIdFrom(location.search, 'game');
  // The copy can be taken once. The address is not one to come back to.
  const address = new URL(location.href);
  address.searchParams.delete('open');
  address.searchParams.delete(HANDOFF_PARAM);
  history.replaceState(history.state, '', address);
  show(<div className="starter-status" role="status">Opening the game…</div>);
  const taken = await takeBundleHandoff(id, 'game');
  if (!taken.ok) {
    show(<div className="starter-status editor-failure" role="alert">
      <p>{describeHandoffFailure(taken.reason, 'game')}</p>
      <div className="actions"><button className="play" onClick={() => edit()}>Open Game Studio</button></div>
    </div>);
    return;
  }
  const name = taken.handoff.name.replace(/\.softn$/i, '') || 'Game';
  const open = () => edit(new File([taken.handoff.bytes as BlobPart], name + '.softn', { type: 'application/zip' }));
  const here = sceneHere();
  const saveHere = async () => {
    await loadFiles(localStorage.getItem(workspaceKey));
    try { download(here!.name + '.game.json', projectJson(draftFiles(here) as GameProject)); }
    // The scene without them is still the scene.
    catch { download(here!.name + '.game.json', JSON.stringify({ ...here, files: undefined, preload: undefined })); }
  };
  if (!here) { open(); return; }
  show(<div className="starter-status editor-failure" role="group" aria-label={'Open ' + name}>
    <p>Game Studio keeps one scene in this browser, and {here.name} is in it.</p>
    <p>Save {here.name} to a file first if you want to come back to it.</p>
    <div className="actions">
      <button onClick={() => void saveHere()}>Save {here.name}</button>
      <button className="play" onClick={open}>Open {name} in its place</button>
      <button onClick={() => edit()}>Keep {here.name}</button>
    </div>
  </div>);
}
