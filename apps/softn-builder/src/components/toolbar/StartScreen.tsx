/**
 * What a Builder with nothing in it asks first: what do you want to build?
 *
 * A first visit opened on eighteen lines of index.html, with no picture of
 * the app and nothing said about what else there is. This is drawn in the
 * work area in its place: three finished apps to change, a page laid out by
 * dragging, a 3D game, or a file of one's own, which can also be dropped
 * anywhere on it. The New dialog has the same choices with their settings.
 *
 * It is shown on a visit that has nothing to open, and after Close project.
 * The workspace under it is a whole one already (utils/newProject.ts,
 * startBlankProject), which "Start with an empty page" goes to.
 */

import React, { useEffect, useRef, useState } from 'react';
import { useDrop } from 'react-dnd';
import { NativeTypes } from 'react-dnd-html5-backend';
import { STARTER_APPS, type StarterApp } from '@softn/editor-shared/webStarters';
import shrine from '../../../../softn-game/src/previews/Maple-Shrine.jpg';
import { useInstallPrompt } from './useInstallPrompt';
import { LayoutThumbnail } from './LayoutThumbnail';
import '../../styles/start.css';

interface StartScreenProps {
  onApp: (app: StarterApp) => Promise<void> | void;
  onDrag: () => void;
  /** Where Game Studio is offered. */
  onGame?: () => Promise<void> | void;
  onOpen: () => Promise<void> | void;
  onDropFile?: (file: File) => Promise<void> | void;
  onBlank: () => void;
  onMore: () => void;
  /** Work kept in this browser that is not open: a link was followed over it, or the project opened since was closed. */
  earlier?: { name: string; onContinue: () => void } | null;
}

export function StartScreen({ onApp, onDrag, onGame, onOpen, onDropFile, onBlank, onMore, earlier }: StartScreenProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const { canInstall, promptInstall } = useInstallPrompt();
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);

  const [{ over }, dropArea] = useDrop(() => ({
    accept: NativeTypes.FILE,
    canDrop: () => onDropFile !== undefined,
    drop: (item: { files: File[] }) => {
      const [file] = item.files;
      if (file) void onDropFile?.(file);
    },
    collect: (monitor) => ({ over: monitor.isOver() && monitor.canDrop() }),
  }), [onDropFile]);

  /** One choice at a time: the one pressed says it is opening until its project is here. */
  const choose = (id: string, action: () => Promise<void> | void) => async () => {
    if (busy) return;
    setBusy(id);
    try {
      await action();
    } finally {
      if (here.current) setBusy(null);
    }
  };
  const state = (id: string) => ({ 'aria-busy': busy === id || undefined, 'aria-disabled': busy !== null || undefined });

  return (
    <div ref={dropArea as unknown as React.Ref<HTMLDivElement>} className="bl-start" data-start-screen="" data-drop={over ? '' : undefined}>
      <div className="bl-start-page">
        <h1>What do you want to build?</h1>
        {earlier && (
          <p className="bl-start-earlier">
            Your work on <strong>{earlier.name}</strong> is still in this browser.{' '}
            <button type="button" className="bl-link" onClick={earlier.onContinue}>Continue with it</button>
          </p>
        )}

        <section aria-labelledby="bl-start-web">
          <h2 id="bl-start-web">A web app</h2>
          <p className="bl-start-note">Start from one that works, and make it yours.</p>
          <div className="bl-start-apps">
            {STARTER_APPS.map((starter) => (
              <button key={starter.id} type="button" className="bl-start-card" data-start={starter.id}
                {...state(starter.id)} onClick={choose(starter.id, () => onApp(starter))}>
                <img src={starter.picture} alt="" width={620} height={465} decoding="async" />
                <span className="bl-start-words">
                  <strong>{starter.name}</strong>
                  <span>{busy === starter.id ? 'Opening…' : `${starter.kind} · ${starter.tag}`}</span>
                </span>
              </button>
            ))}
          </div>
        </section>

        <section aria-labelledby="bl-start-other">
          <h2 id="bl-start-other">Something else</h2>
          <div className="bl-start-others">
            <button type="button" className="bl-start-row" data-start="drag" {...state('drag')} onClick={choose('drag', onDrag)}>
              <span className="bl-start-picture"><LayoutThumbnail template="dashboard" /></span>
              <span className="bl-start-words">
                <strong>A page I can design by dragging</strong>
                <span>Buttons, lists and charts</span>
              </span>
            </button>
            {onGame && (
              <button type="button" className="bl-start-row" data-start="game" {...state('game')} onClick={choose('game', onGame)}>
                <span className="bl-start-picture"><img src={shrine} alt="" decoding="async" /></span>
                <span className="bl-start-words">
                  <strong>A 3D game</strong>
                  <span>{busy === 'game' ? 'Opening…' : 'A small level to change'}</span>
                </span>
              </button>
            )}
            <button type="button" className="bl-start-row" data-start="open" {...state('open')} onClick={choose('open', onOpen)}>
              <span className="bl-start-picture">
                <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M21 18.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5v-13A1.5 1.5 0 0 1 4.5 4h4.6L11.4 7h8.1A1.5 1.5 0 0 1 21 8.5z" />
                  <path d="M12 10v6M9.5 13.5 12 16l2.5-2.5" />
                </svg>
              </span>
              <span className="bl-start-words">
                <strong>Open a file</strong>
                <span>{over ? 'Drop it here' : <>Choose <span className="bl-start-drop">or drop </span>a .softn file</>}</span>
              </span>
            </button>
          </div>
        </section>

        <p className="bl-start-foot">
          <button type="button" className="bl-link" data-start="blank" onClick={onBlank}>Start with an empty page</button>
          <button type="button" className="bl-link" data-start="more" onClick={onMore}>More choices</button>
          {canInstall && <button type="button" className="bl-link" onClick={() => void promptInstall()}>Install Builder as an app</button>}
        </p>
      </div>
    </div>
  );
}
