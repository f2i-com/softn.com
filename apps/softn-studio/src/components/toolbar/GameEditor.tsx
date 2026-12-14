import { useEffect, useRef, useState } from 'react';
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
  const dialog = useRef<HTMLDialogElement>(null);
  const port = useRef<MessagePort>();
  const [ready, setReady] = useState(false);
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState('');
  const [session] = useState(() => {
    const url = new URL('/game/?studio', window.location.origin);
    if (import.meta.env.DEV && url.port === '1423') url.port = '1425';
    const { projectId: id, projectName: name } = useWorkspaceStore.getState();
    return { url, files: useVFSStore.getState().files, id, name };
  });

  useEffect(() => {
    const box = dialog.current!;
    box.showModal();
    return () => { port.current?.close(); box.close(); };
  }, []);
  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(() => setError(current => current || 'Game Studio did not start. Check that the game editor is available at ' + session.url.href), 20000);
    return () => clearTimeout(timer);
  }, [ready, session]);
  useEffect(() => {
    if (!changed) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changed]);

  async function connect(frame: HTMLIFrameElement) {
    try {
      const { projectFromFiles, gameFileChanges, validateProject } = await import('../../../../shared/gameStudio');
      if (!frame.isConnected) return;
      const before = projectFromFiles(session.files);
      let connected = false;
      const { port1, port2 } = new MessageChannel();
      port.current?.close();
      port.current = port1;
      port1.onmessage = ({ data }) => {
        if (data?.type === 'status') {
          if (!connected) setError('');
          connected = true;
          setReady(true);
          setChanged(data.changed);
        } else if (data?.type === 'error') {
          setError(data.message);
        } else if (data?.type === 'snapshot') {
          try {
            const vfs = useVFSStore.getState();
            if (vfs.files !== session.files || useWorkspaceStore.getState().projectId !== session.id ||
                useAIStore.getState().agentState === 'building') {
              throw new Error('This project changed in Agent. Save a copy from the game menu before closing, then reopen the latest project.');
            }
            const changes = gameFileChanges(session.files, before, validateProject(data.project));
            if (changes.length) vfs.applyTransaction(changes, 'user', undefined, 'Edit in Game Studio');
            close();
          } catch (reason) { setError(String(reason)); }
        }
      };
      frame.contentWindow!.postMessage({ type: 'softn:edit-game', project: before }, session.url.origin, [port2]);
    } catch (reason) { setError(String(reason)); }
  }
  const dismiss = () => { if (!changed || window.confirm('Discard unapplied Game Studio changes?')) close(); };
  return <dialog ref={dialog} className="st-game-editor" aria-label="Game Studio"
    onCancel={event => { event.preventDefault(); dismiss(); }}>
    <div className="st-game-actions">
      <span className="st-game-title"><Icon name="cube" size={18}/><strong>{session.name || 'Agent'}</strong></span>
      <span role="status">{!ready ? 'Opening game…' : changed ? 'Unapplied changes' : 'Editing a copy'}</span>
      <button className="st-btn st-btn-sm" type="button" onClick={dismiss}>{changed ? 'Discard' : 'Close'}</button>
      <button className="st-btn st-btn-sm st-btn-primary" disabled={!ready || !changed}
        type="button" onClick={() => port.current?.postMessage('collect')}>Apply changes</button>
    </div>
    {error && <div role="alert" className="st-game-error">{error}</div>}
    <iframe src={session.url.href} title="Game Studio editor" onLoad={e => void connect(e.currentTarget)} />
  </dialog>;
}
