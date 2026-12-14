import React, { useEffect, useRef, useState } from 'react';
import { sameOriginTarget } from '@softn/bundle-format/handoff';
import { gameProject, LOCAL_APP_ACCEPT } from '../../../shared/playerFile';
import { WEB_HREF } from '../lib/appUrls';
import { navigate } from '../lib/router';
import { dragHasFiles, droppedFiles, stashDroppedBundles } from '../lib/dropped';

type PlayerPrompt =
  | { kind: 'confirm'; file: File }
  | { kind: 'opening'; file: File }
  | { kind: 'error'; message: string };

/** A picker confirms the intent to play. A page-wide drop needs an explicit choice. */
function PlayerDialog({ prompt, close }: { prompt: PlayerPrompt; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState(prompt);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal?.();
    return () => node.close?.();
  }, []);
  useEffect(() => {
    if (state.kind !== 'opening') return;
    let cancelled = false;
    void import('../lib/handoff').then(async ({ playerFileUrl }) => {
      if (cancelled) return;
      const url = await playerFileUrl(state.file, WEB_HREF);
      if (!cancelled) window.location.assign(url);
    }).catch((error) => {
      if (!cancelled) setState({ kind: 'error', message: error instanceof Error ? error.message : 'Open Runtime and choose the file there.' });
    });
    return () => { cancelled = true; };
  }, [state]);
  const title = state.kind === 'error' ? 'Couldn’t open this file' : state.kind === 'confirm' ? 'Play this game locally?' : 'Opening in Runtime…';
  return (
    <dialog ref={dialog} className="drop-anywhere-card" aria-label={title} onCancel={close}
      style={{ margin: 'auto', width: 'min(26rem, 94vw)', overflowWrap: 'anywhere', gap: '1rem' }}>
      <strong>{title}</strong>
      {state.kind === 'error' ? <p role="alert">{state.message}</p> : <>
        <p role="status">{state.file.name}</p>
        <span className="muted">This file stays in your browser.</span>
      </>}
      {state.kind === 'confirm' && sameOriginTarget(WEB_HREF) && (
        <button type="button" className="cta cta-primary" onClick={() => setState({ ...state, kind: 'opening' })}>Play in Runtime</button>
      )}
      {(state.kind === 'error' || (state.kind === 'confirm' && !sameOriginTarget(WEB_HREF))) && (
        <a className="cta cta-primary" href={WEB_HREF}>Choose a file in Runtime</a>
      )}
      <button type="button" className="cta" onClick={close}>{state.kind === 'error' ? 'Close' : 'Cancel'}</button>
    </dialog>
  );
}

export function OpenLocalApp({ className }: { className?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File>();
  // Separate dev servers cannot share IndexedDB. Choose the file on the receiving origin.
  if (!sameOriginTarget(WEB_HREF)) return <a className={className} href={WEB_HREF}>Open a file</a>;
  return <>
    <button type="button" className={className} onClick={() => input.current?.click()}
      title="Run a .softn, .zip or .game.json file in your browser">Open a file</button>
    <input hidden ref={input} type="file" accept={LOCAL_APP_ACCEPT} aria-label="Open a local app or game"
      onChange={(event) => {
        setFile(event.currentTarget.files?.[0]);
        event.currentTarget.value = '';
      }}/>
    {file && <PlayerDialog prompt={{ kind: 'opening', file }} close={() => setFile(undefined)} />}
  </>;
}

/**
 * Drop `.softn` files on any page and they go to the publish page, one, many
 * or a folder of them (opened for the bundles inside, folders within it too).
 * While a file drag is over the window an overlay says so.
 * On the publish page itself the stash is what its zone would have taken,
 * so a drop beside the zone is not the browser opening the file; the zone's
 * own drop stops before it reaches here — which is why the overlay comes
 * down on the way in, not here: it used to stay up, dimming the page, after
 * a file had been dropped on the zone. A drag of anything but files — text,
 * a link — is ignored.
 */
export function DropAnywhere({ onPublishPage }: { onPublishPage: boolean }): React.ReactElement | null {
  const [over, setOver] = useState(false);
  const [prompt, setPrompt] = useState<PlayerPrompt>();

  useEffect(() => {
    // dragenter/dragleave fire for every element the pointer crosses, so the
    // overlay follows a depth count rather than the last event.
    let depth = 0;
    const enter = (e: DragEvent) => {
      if (!dragHasFiles(e.dataTransfer)) return;
      depth += 1;
      setOver(true);
    };
    const move = (e: DragEvent) => {
      if (!dragHasFiles(e.dataTransfer)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const leave = (e: DragEvent) => {
      if (!dragHasFiles(e.dataTransfer)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setOver(false);
    };
    // Any drop ends the drag, and nothing follows it to say the pointer has
    // left. The publish form's zone stops its own drop from reaching `drop`
    // below, so the overlay is taken down on the way in, before a zone can.
    const ended = () => {
      depth = 0;
      setOver(false);
    };
    let request = 0;
    const drop = (e: DragEvent) => {
      if (e.defaultPrevented || !dragHasFiles(e.dataTransfer) || e.target instanceof HTMLInputElement && e.target.type === 'file') return;
      e.preventDefault();
      const id = ++request;
      // A dropped folder is opened for the bundles in it; its entries are
      // taken now, while the drop is being handled.
      void droppedFiles(e.dataTransfer).then((files) => {
        if (id !== request) return;
        if (stashDroppedBundles(files) > 0) {
          if (!onPublishPage) navigate('/publish');
          return;
        }
        const games = files.filter((file) => gameProject.test(file.name));
        if (!onPublishPage && games.length === 1) setPrompt({ kind: 'confirm', file: games[0] });
        else setPrompt({ kind: 'error', message: onPublishPage
          ? 'Choose a .softn or .zip bundle to publish. Export Game Studio projects as .softn first.'
          : games.length > 1 ? 'Drop one .game.json project at a time.'
          : 'Drop a .softn or .zip bundle to publish it, or a .game.json project to play it.' });
      }).catch(() => {
        if (id === request) setPrompt({ kind: 'error', message: 'The browser could not read this drop. Try choosing the file instead.' });
      });
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', move);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', ended, true);
    window.addEventListener('drop', drop);
    return () => {
      request++;
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', move);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', ended, true);
      window.removeEventListener('drop', drop);
      setOver(false);
    };
  }, [onPublishPage]);

  if (prompt) return <PlayerDialog key={prompt.kind === 'confirm' ? prompt.file.name : prompt.kind} prompt={prompt} close={() => setPrompt(undefined)} />;
  if (!over) return null;
  return (
    <div className="drop-anywhere" role="status" aria-live="polite">
      <div className="drop-anywhere-card">
        <strong>Drop .softn or .zip bundles to prepare for publishing</strong>
        <span className="muted">{onPublishPage ? 'Drop one file, several files or a folder.' : 'You can also drop a .game.json project to play it locally.'}</span>
      </div>
    </div>
  );
}
