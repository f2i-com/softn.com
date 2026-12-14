import { isHostedEditor } from '@softn/editor-shared/hostedEditor';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import type { VFSFile } from '../../types/studio';
import { prepareHandoff, type HandoffOutcome } from '../handoff';

export type PendingPlayerFiles = Map<string, VFSFile>;

// A single-use player address stays out of saved conversations and model input.
// Replacing the files (including editing, undo and reopening) drops the offer.
const games = new WeakMap<PendingPlayerFiles, { runId: string; name: string; outcome: HandoffOutcome }>();

export async function stageAgentGame(runId: string, files: PendingPlayerFiles) {
  const { projectName: name, errors } = useWorkspaceStore.getState();
  if (isHostedEditor()) return;
  let outcome: HandoffOutcome;
  try {
    outcome = errors.some(e => e.level === 'error')
      ? { ok: false, message: 'Resolve the errors in Problems, then choose Run to play.' }
      : await prepareHandoff('runtime', files, name);
  } catch {
    outcome = { ok: false, message: 'Could not prepare this game. Choose Run to retry or export the bundle.' };
  }
  games.set(files, { runId, name, outcome });
}

export function playerOffer(runId: string, files: PendingPlayerFiles, name: string) {
  const offer = games.get(files);
  if (offer?.runId !== runId || offer.name !== name) return null;
  return offer.outcome;
}

export function dismissPlayerOffer(files: PendingPlayerFiles) {
  games.delete(files);
}
