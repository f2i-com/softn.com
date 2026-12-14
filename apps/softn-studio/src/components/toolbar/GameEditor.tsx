import { GameEditorDialog } from '../../../../shared/GameEditorDialog';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand';
import { useAIStore, useVFSStore, useWorkspaceStore } from '../../stores';
import { gameEditorOpen } from '../../stores/gameEditor';
import { confirmLeaveDraft } from '../../lib/handEdit';
import { hasGameFiles } from '../../lib/sourceKinds';
import { Icon } from '../common/Icon';

export function useGameEditorAction() {
  const game = useVFSStore(s => hasGameFiles(s.files));
  const building = useAIStore(s => s.agentState === 'building');
  return {
    game,
    disabled: building,
    title: building ? 'Wait for the agent to finish' : 'Edit the scene in Game Studio',
    open: () => { if (game && !building && confirmLeaveDraft()) gameEditorOpen.setState(true); },
  };
}

export function GameEditorButton() {
  const action = useGameEditorAction();
  if (!action.game) return null;
  return <button type="button" className="st-btn st-btn-sm st-topbar-across" title={action.title}
    aria-label="Open Game Studio" aria-haspopup="dialog" disabled={action.disabled} onClick={action.open}>
    <Icon name="cube" size={16}/><span>Game Studio</span>
  </button>;
}

// Keep the live frame at a stable position in App when a tablet rotates.
// The desktop toolbar and the phone's project menu unmount at that breakpoint.
export function GameEditorHost() {
  const open = useStore(gameEditorOpen);
  return open ? createPortal(<GameEditor close={() => gameEditorOpen.setState(false)} />, document.body) : null;
}

function GameEditor({ close }: { close: () => void }) {
  const { projectId, projectName } = useWorkspaceStore.getState();
  const files = useVFSStore.getState().files;
  return <GameEditorDialog host="studio" name={projectName || 'Agent'} close={close} prepare={async () => {
    const { projectFromFiles, gameFileChanges, validateProject } = await import('../../../../shared/gameStudio');
    const project = projectFromFiles(files);
    return { project, apply(next) {
      const vfs = useVFSStore.getState();
      if (vfs.files !== files || useWorkspaceStore.getState().projectId !== projectId ||
          useAIStore.getState().agentState === 'building') {
        throw new Error('This project changed in Agent. Save a copy from the game menu before closing, then reopen the latest project.');
      }
      const changes = gameFileChanges(files, project, validateProject(next));
      if (changes.length) vfs.applyTransaction(changes, 'user', undefined, 'Edit in Game Studio');
    } };
  }} />;
}
