import { useEffect, useRef, useState } from 'react';
import type { GameProject } from '@softn/game';
import './game-editor-dialog.css';

export interface GameEditSession {
  project: GameProject;
  apply: (project: GameProject) => void | Promise<void>;
}

interface Props {
  host: 'builder' | 'studio';
  name: string;
  prepare: () => Promise<GameEditSession>;
  close: () => void;
}

/** The editor receives a validated copy over a private port. Only an explicit
 * Apply requests a snapshot. The host owns the transaction and conflict check. */
export function GameEditorDialog({ host, name, prepare, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const port = useRef<MessagePort>();
  const collecting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState('');
  const [session] = useState(() => {
    const url = new URL('/game/?' + host, window.location.origin);
    if (import.meta.env.DEV && url.port === (host === 'studio' ? '1423' : '1422')) url.port = '1425';
    return { url, prepare, name };
  });

  useEffect(() => {
    const box = dialog.current!;
    box.showModal();
    return () => { port.current?.close(); port.current = undefined; box.close(); };
  }, []);
  useEffect(() => {
    if (ready || error) return;
    const timer = setTimeout(() => setError('Game Studio did not start. Check that the editor is available at ' + session.url.href), 20000);
    return () => clearTimeout(timer);
  }, [ready, error, session]);
  useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(() => {
      if (!collecting.current) return;
      collecting.current = false;
      setBusy(false);
      setError('Game Studio did not respond. Try applying your changes again.');
    }, 20000);
    return () => clearTimeout(timer);
  }, [busy]);
  useEffect(() => {
    if (!changed) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changed]);

  async function connect(frame: HTMLIFrameElement) {
    const { port1, port2 } = new MessageChannel();
    port.current?.close();
    port.current = port1;
    setReady(false);
    setError('');
    collecting.current = false;
    setBusy(false);
    try {
      const { project, apply } = await session.prepare();
      if (!frame.isConnected || port.current !== port1) return;
      let connected = false;
      port1.onmessage = async ({ data }) => {
        if (port.current !== port1) return;
        if (data?.type === 'status') {
          if (!connected) setError('');
          connected = true;
          setReady(true);
          setChanged(!!data.changed);
        } else if (data?.type === 'error') {
          collecting.current = false;
          setBusy(false);
          setError(String(data.message));
        } else if (data?.type === 'snapshot' && collecting.current) {
          collecting.current = false;
          try {
            await apply(data.project);
            if (port.current === port1) close();
          } catch (reason) {
            setBusy(false);
            setError(reason instanceof Error ? reason.message : String(reason));
          }
        }
      };
      frame.contentWindow!.postMessage({ type: 'softn:edit-game', project }, session.url.origin, [port2]);
    } catch (reason) {
      if (port.current === port1) setError(reason instanceof Error ? reason.message : String(reason));
    }
  }
  const dismiss = () => {
    if (!busy && (!changed || window.confirm('Discard unapplied Game Studio changes?'))) close();
  };
  const collect = () => {
    if (!ready || busy || !port.current) return;
    setError('');
    collecting.current = true;
    setBusy(true);
    port.current.postMessage('collect');
  };
  return <dialog ref={dialog} className="sn-game-editor" aria-label="Game Studio"
    onCancel={event => { event.preventDefault(); dismiss(); }}>
    <div className="sn-game-actions">
      <span className="sn-game-title">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <path d="m12 2 9 5v10l-9 5-9-5V7l9-5Zm-9 5 9 5 9-5m-9 5v10"/>
        </svg>
        <strong>{session.name}</strong>
      </span>
      <span role="status">{busy ? 'Applying…' : !ready ? 'Opening game…' : changed ? 'Unapplied changes' : 'Editing a copy'}</span>
      <button disabled={busy} type="button" onClick={dismiss}>{changed ? 'Discard' : 'Close'}</button>
      <button className="sn-game-apply" disabled={!ready || !changed || busy} type="button" onClick={collect}>Apply changes</button>
    </div>
    {error && <div role="alert" className="sn-game-error">{error}</div>}
    <iframe src={session.url.href} title="Game Studio editor" onLoad={e => void connect(e.currentTarget)} />
  </dialog>;
}
